const http = require('http');
const https = require('https');
const tls = require('tls');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = Number(process.env.PORT) || 3000;
const HOST = '127.0.0.1';
const ROOT = __dirname;
const PUBLIC = path.join(ROOT, 'public');
const DATA_DIR = path.join(ROOT, 'data');
const DB_PATH = path.join(DATA_DIR, 'db.json');
if (typeof tls.getCACertificates === 'function') {
  const systemCerts = tls.getCACertificates('system');
  if (systemCerts.length) https.globalAgent.options.ca = tls.getCACertificates('default').concat(systemCerts);
}
const CURRENCIES = new Set(['COP', 'MXN', 'USD', 'EUR', 'PEN', 'ARS', 'CLP']);
const PATCH_EXTRA = 2;
const VALVE_EXTRA = 2;
const SHEET_URL = 'https://script.google.com/macros/s/AKfycbxH0jHhTYSbOi_n6Rqgu4AWC5JpejWLHjY2ieU3s8CBpJne_mwO3uJXQvK_dRyQGF33/exec';
const SECTION_DEFS = [
  {
    id: 'reparacion',
    name: 'Reparación',
    kind: 'rims',
    rims: ['14', '15', '16', '17', '18', '19', '20'],
    prices: { 14: 5, 15: 5, 16: 6, 17: 7, 18: 8, 19: 9, 20: 10 },
    extras: [{ id: 'valvula', name: 'Válvulas', price: 5 }],
  },
  {
    id: 'balances',
    name: 'Balances',
    kind: 'rims',
    rims: ['14', '15', '16', '17', '18', '20'],
    prices: { 14: 4, 15: 4, 16: 5, 17: 5, 18: 5, 20: 5 },
  },
  {
    id: 'rotacion',
    name: 'Rotación',
    kind: 'rims',
    rims: ['14', '15', '16', '17', '18', '20'],
    prices: { 14: 3, 15: 3, 16: 4, 17: 4, 18: 4, 20: 4 },
  },
  {
    id: 'cambio',
    name: 'Cambio de llantas',
    kind: 'rims',
    rims: ['14', '15', '16', '17', '18', '19', '20'],
    prices: { 14: 3, 15: 3, 16: 4, 17: 4, 18: 4, 19: 5, 20: 5 },
  },
  {
    id: 'lujo',
    name: 'Rines de lujo',
    kind: 'rims',
    rims: ['14', '15', '16', '17', '18', '19', '20'],
    prices: { 14: 7, 15: 7, 16: 10, 17: 10, 18: 10, 19: 10, 20: 10 },
  },
  { id: 'venta_llanta', name: 'Venta de llanta', kind: 'list' },
];

const sessions = new Map();
const attempts = new Map();
let db = null;
let saveQueue = Promise.resolve();

function uid(prefix) {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

function pbkdf2Hash(password, salt) {
  return crypto.pbkdf2Sync(String(password), salt, 100000, 32, 'sha256');
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  return `pbkdf2:${salt.toString('hex')}:${pbkdf2Hash(password, salt).toString('hex')}`;
}

function verifyPassword(password, stored) {
  const parts = String(stored || '').split(':');
  if (parts[0] === 'pbkdf2') {
    const salt = parts[1];
    const hash = parts[2];
    if (!salt || !hash) return false;
    const verify = pbkdf2Hash(password, Buffer.from(salt, 'hex'));
    const left = Buffer.from(hash, 'hex');
    if (left.length !== verify.length) return false;
    return crypto.timingSafeEqual(left, verify);
  }
  const [salt, hash] = parts;
  if (!salt || !hash) return false;
  const verify = crypto.scryptSync(String(password), salt, 32);
  const left = Buffer.from(hash, 'hex');
  if (left.length !== verify.length) return false;
  return crypto.timingSafeEqual(left, verify);
}

function httpError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function today() {
  const d = new Date();
  const z = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
}

function daysAgo(n) {
  const d = new Date();
  d.setDate(d.getDate() - n);
  const z = (x) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
}

function roundMoney(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

function sayRin(value) {
  return String(value ?? '')
    .replace(/rims/gi, (word) => (word[0] === 'r' ? 'rines' : 'Rines'))
    .replace(/rim(?=\d|\b)/gi, (word) => (word[0] === 'r' ? 'rin' : 'Rin'));
}

function renameField(object, key) {
  if (!object || typeof object[key] !== 'string') return false;
  const next = sayRin(object[key]);
  if (next === object[key]) return false;
  object[key] = next;
  return true;
}

function renameStoredRims(data) {
  let changed = false;
  (data.products || []).forEach((product) => {
    ['name', 'description', 'category', 'note'].forEach((key) => { if (renameField(product, key)) changed = true; });
  });
  (data.movements || []).forEach((item) => {
    ['productName', 'note'].forEach((key) => { if (renameField(item, key)) changed = true; });
  });
  (data.sales || []).forEach((sale) => {
    ['serviceName', 'productName', 'description'].forEach((key) => { if (renameField(sale, key)) changed = true; });
    (sale.lines || []).forEach((line) => { if (renameField(line, 'title')) changed = true; });
  });
  (data.settings?.catalog?.sections || []).forEach((section) => { if (renameField(section, 'name')) changed = true; });
  return changed;
}

function cleanText(value, max) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function cleanNumber(value, { min = 0, max = 1000000000, decimals = 2, label }) {
  const n = Number(String(value ?? '').trim().replace(/\s/g, '').replace(',', '.'));
  if (!Number.isFinite(n) || n < min || n > max) {
    throw httpError(400, `${label} no es válido.`);
  }
  const factor = 10 ** decimals;
  return Math.round(n * factor) / factor;
}

function nightMoney(value, label) {
  if (value === undefined || value === null || String(value).trim() === '' || Number(value) === 0) return 0;
  return cleanNumber(value, { min: 0.01, max: 1000000000, label });
}

function requireOneNight(quota, salary) {
  if ((quota > 0) === (salary > 0)) throw httpError(400, 'Elige la cuota o el salario, una sola.');
}

function cleanDate(value) {
  const date = String(value || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw httpError(400, 'La fecha no es válida.');
  return date;
}

function cleanImage(image) {
  if (!image) return '';
  if (typeof image !== 'string' || image.length > 2000000) {
    throw httpError(400, 'La imagen es demasiado grande. Usa una de menos de 1.5 MB.');
  }
  if (!/^data:image\/(png|jpe?g|webp|gif);base64,[a-z0-9+/=\s]+$/i.test(image)) {
    throw httpError(400, 'Usa una imagen JPG, PNG, WebP o GIF.');
  }
  return image;
}

function isOn(value) {
  return value === true || value === 'true' || value === 'on' || value === 1 || value === '1';
}

function payChoices(user) {
  if (user && user.payMode === 'otro') return { payPercent: false, paySalary: false, payAbsent: false, other: false, custom: true };
  if (user && user.payMode === 'otros') return { payPercent: false, paySalary: false, payAbsent: false, other: true, custom: false };
  if (user && (user.payPercent === true || user.payPercent === false || user.paySalary === true || user.paySalary === false || user.payAbsent === true)) {
    return { payPercent: user.payPercent === true, paySalary: user.paySalary === true, payAbsent: user.payAbsent === true, other: false, custom: false };
  }
  return {
    payPercent: !user || (user.payMode !== 'salario' && user.payMode !== 'ausente' && user.payMode !== 'otros' && user.payMode !== 'otro'),
    paySalary: Boolean(user && user.payMode === 'salario'),
    payAbsent: false,
    other: false,
    custom: false,
  };
}

function earnsPercent(employee) {
  return payChoices(employee).payPercent;
}

function publicUser(user) {
  const choices = payChoices(user);
  const payMode = choices.custom ? 'otro' : choices.other ? 'otros' : choices.payPercent ? 'porcentaje' : choices.paySalary ? 'salario' : 'ausente';
  return {
    id: user.id,
    name: user.name,
    username: user.username,
    role: user.role,
    payMode,
    payPercent: choices.payPercent,
    paySalary: choices.paySalary,
    payAbsent: choices.payAbsent,
    absentPay: Number(user.absentPay) || 0,
    dailySalary: user.dailySalary || 0,
    otherAmount: user.otherAmount || 0,
    otherNote: user.otherNote || '',
    otherPay: user.otherPay || 0,
    commissionPercent: user.commissionPercent || 0,
    hourlyRate: user.hourlyRate || 0,
    active: user.active !== false,
  };
}

function seed() {
  const now = new Date().toISOString();
  const gerente = {
    id: uid('usr'),
    name: 'Gerente',
    username: 'gerente',
    passwordHash: hashPassword('gerente123'),
    role: 'gerente',
    commissionPercent: 0,
    hourlyRate: 0,
    active: true,
    demo: false,
    createdAt: now,
  };
  const ana = {
    id: uid('usr'),
    name: 'Ana Gómez',
    username: 'ana',
    passwordHash: hashPassword('ana123'),
    role: 'empleado',
    commissionPercent: 10,
    hourlyRate: 0,
    active: true,
    demo: true,
    createdAt: now,
  };
  const luis = {
    id: uid('usr'),
    name: 'Luis Pérez',
    username: 'luis',
    passwordHash: hashPassword('luis123'),
    role: 'empleado',
    commissionPercent: 8,
    hourlyRate: 0,
    active: true,
    demo: true,
    createdAt: now,
  };

  const products = [
    ['Café molido 500 g', 'Bolsa de café para venta al detal.', 'Abarrotes', 18500, 12, 4, ''],
    ['Aceite vegetal 1 L', 'Botella de aceite para cocina.', 'Abarrotes', 14200, 2, 4, 'Quedan dos botellas en el estante.'],
    ['Arroz 1 kg', 'Bolsa de arroz.', 'Abarrotes', 4800, 0, 6, 'Se acabó. Hay que pedir más.'],
    ['Jabón de baño', 'Barra de jabón.', 'Aseo', 3500, 18, 6, ''],
    ['Azúcar 1 kg', 'Bolsa de azúcar.', 'Abarrotes', 4200, 3, 5, 'Queda poco en la bodega.'],
    ['Leche entera 1 L', 'Caja de leche refrigerada.', 'Lácteos', 3900, 9, 6, ''],
  ].map(([name, description, category, price, stock, minStock, note]) => ({
    id: uid('prd'),
    name,
    description,
    category,
    price,
    stock,
    minStock,
    note,
    image: '',
    updatedAt: now,
    updatedByName: 'Ana Gómez',
    demo: true,
  }));

  const byName = Object.fromEntries(products.map((product) => [product.name, product]));

  function sale(employee, product, quantity, days) {
    const total = roundMoney(product.price * quantity);
    const commissionAmount = roundMoney(total * employee.commissionPercent / 100);
    return {
      id: uid('ven'),
      employeeId: employee.id,
      employeeName: employee.name,
      productId: product.id,
      productName: product.name,
      quantity,
      unitPrice: product.price,
      total,
      commissionPercent: employee.commissionPercent,
      commissionAmount,
      date: daysAgo(days),
      createdAt: now,
      voided: false,
      demo: true,
    };
  }

  const sales = [
    sale(ana, byName['Café molido 500 g'], 2, 1),
    sale(ana, byName['Leche entera 1 L'], 4, 2),
    sale(ana, byName['Azúcar 1 kg'], 2, 4),
    sale(luis, byName['Jabón de baño'], 3, 1),
    sale(luis, byName['Aceite vegetal 1 L'], 1, 3),
    sale(luis, byName['Café molido 500 g'], 1, 5),
  ];

  const shifts = [
    [ana, 1, 8, 'Turno de la mañana'],
    [ana, 2, 7.5, 'Cerró la tienda'],
    [ana, 4, 8, 'Recibió pedido'],
    [luis, 1, 8, 'Turno de la tarde'],
    [luis, 3, 6, 'Media jornada'],
    [luis, 5, 8, 'Acomodó estantes'],
  ].map(([employee, days, hours, notes]) => ({
    id: uid('tur'),
    employeeId: employee.id,
    date: daysAgo(days),
    hours,
    notes,
    createdAt: now,
    demo: true,
  }));

  const payments = [{
    id: uid('pag'),
    employeeId: ana.id,
    amount: 5000,
    date: daysAgo(1),
    notes: 'Abono de comisión',
    createdAt: now,
    demo: true,
  }];

  const movements = [
    {
      id: uid('mov'),
      type: 'ajuste',
      productId: byName['Arroz 1 kg'].id,
      productName: 'Arroz 1 kg',
      userId: ana.id,
      userName: ana.name,
      previous: 3,
      next: 0,
      quantity: 0,
      note: 'Se acabó. Hay que pedir más.',
      createdAt: now,
      demo: true,
    },
    {
      id: uid('mov'),
      type: 'ajuste',
      productId: byName['Aceite vegetal 1 L'].id,
      productName: 'Aceite vegetal 1 L',
      userId: luis.id,
      userName: luis.name,
      previous: 6,
      next: 2,
      quantity: 0,
      note: 'Quedan dos botellas en el estante.',
      createdAt: now,
      demo: true,
    },
  ];

  return {
    settings: {
      businessName: 'Mi negocio',
      currency: 'USD',
      demo: true,
      commissionRate: 30,
      services: defaultServices(),
      catalog: blankCatalog(),
    },
    users: [gerente, ana, luis],
    products,
    shifts,
    sales,
    payments,
    movements,
  };
}

function ensure() {
  db.settings ||= { businessName: 'Mi negocio', currency: 'USD', demo: false };
  if (!Array.isArray(db.settings.services) || db.settings.services.length !== 4) {
    db.settings.services = defaultServices();
  }
  const hadCatalog = Boolean(db.settings.catalog && Array.isArray(db.settings.catalog.sections));
  const listVersion = hadCatalog ? db.settings.catalog.priceList : 0;
  const applyList = !hadCatalog || (listVersion !== 1 && listVersion !== 2);
  if (applyList) {
    const previous = hadCatalog
      ? (db.settings.catalog.sections.find((section) => section.id === 'venta_llanta')?.items || [])
      : (db.settings.services || []).filter((item) => String(item.name || '').trim());
    db.settings.catalog = blankCatalog();
    const tires = db.settings.catalog.sections.find((section) => section.id === 'venta_llanta');
    tires.items = previous.map((item, index) => ({
      id: String(item.id || `llanta_${index + 1}`).replace(/[^a-z0-9_-]/gi, '').slice(0, 40) || `llanta_${index + 1}`,
      name: cleanText(item.name, 80),
      price: Number(item.price) > 0 ? Number(item.price) : 0,
    })).filter((item) => item.name);
    if (!hadCatalog) db.settings.currency = 'USD';
  } else {
    const previousList = db.settings.catalog.priceList;
    db.settings.catalog = normalizeCatalog(db.settings.catalog);
    if (previousList !== 2) {
      const def = SECTION_DEFS.find((section) => section.id === 'reparacion');
      const repair = db.settings.catalog.sections.find((section) => section.id === 'reparacion');
      if (def && repair) {
        repair.rims = def.rims.slice();
        repair.prices = Object.fromEntries(def.rims.map((rim) => [rim, def.prices[rim]]));
      }
      db.settings.catalog.priceList = 2;
      persistSync();
    }
  }
  db.settings.commissionRate = commissionRate();
  if (!(Number(db.settings.nightAbsentPay) > 0)) db.settings.nightAbsentPay = 20;
  if (applyList) persistSync();
  db.users ||= [];
  db.deletedUsers ||= [];
  db.users = db.users.filter((user) => user && !db.deletedUsers.some((item) => item && item.id === user.id));
  db.products ||= [];
  db.shifts ||= [];
  db.nightDuties ||= [];
  db.sales ||= [];
  db.sheetMonths ||= {};
  db.sheetDays ||= {};
  db.archivedPay ||= {};
  db.payments ||= [];
  db.movements ||= [];
  if (renameStoredRims(db)) persistSync();
}

function load() {
  try {
    db = JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
    ensure();
  } catch (error) {
    if (error.code !== 'ENOENT') {
      const backup = `${DB_PATH}.bak`;
      try { fs.copyFileSync(DB_PATH, backup); } catch { /* el archivo original se conserva si no se puede copiar */ }
      console.error('No se pudo leer la base. Se creó una nueva. La anterior quedó junto a data/db.json si se pudo copiar.');
    }
    db = seed();
    persistSync();
  }
}

function persistSync() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = `${DB_PATH}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  try {
    fs.renameSync(tmp, DB_PATH);
  } catch {
    fs.copyFileSync(tmp, DB_PATH);
    fs.unlinkSync(tmp);
  }
}

const ADOPTED_PATH = path.join(DATA_DIR, 'shared-adopted');

function richness(data) {
  if (!data || !Array.isArray(data.users)) return 0;
  const sections = data.settings?.catalog?.sections || [];
  const tires = sections.find((section) => section.id === 'venta_llanta');
  return (data.sales || []).length * 20 + ((tires && tires.items) || []).length * 5 + (data.products || []).length + data.users.length;
}

function applyKept(target, kept) {
  target.deletedUsers ||= [];
  (kept || []).forEach((item) => {
    if (!item || !item.id) return;
    if (!target.deletedUsers.some((found) => found.id === item.id)) target.deletedUsers.push({ id: item.id, username: item.username || '' });
  });
  const before = (target.users || []).length;
  target.users = (target.users || []).filter((user) => user && !userDeleted(target.deletedUsers, user));
  return target.users.length !== before;
}

function userDeleted(list, user) {
  if (!user) return false;
  return (list || []).some((item) => item && item.id && user.id && item.id === user.id);
}

function mergeMissing(base, extra) {
  if (!extra) return;
  base.deletedUsers ||= [];
  (extra.deletedUsers || []).forEach((item) => {
    if (!item || !item.id) return;
    if (!base.deletedUsers.some((found) => found.id === item.id)) base.deletedUsers.push({ id: item.id, username: item.username || '' });
  });
  base.users = (base.users || []).filter((user) => user && !userDeleted(base.deletedUsers, user));
  (extra.users || []).forEach((user) => {
    if (!user || !user.username || userDeleted(base.deletedUsers, user)) return;
    const found = base.users.find((item) => item.username === user.username);
    if (!found) {
      base.users.push(user);
      return;
    }
    const next = String(user.passwordHash || '');
    const incomingAt = Date.parse(user.passwordSetAt || '') || 0;
    const foundAt = Date.parse(found.passwordSetAt || '') || 0;
    if (next.startsWith('pbkdf2:') && (!String(found.passwordHash || '').startsWith('pbkdf2:') || incomingAt > foundAt)) {
      found.passwordHash = next;
      if (user.passwordSetAt) found.passwordSetAt = user.passwordSetAt;
    }
  });
  ['products', 'sales', 'payments', 'shifts', 'nightDuties'].forEach((key) => {
    base[key] ||= [];
    const ids = new Set(base[key].map((item) => item && item.id));
    (extra[key] || []).forEach((item) => {
      if (!item || !item.id || ids.has(item.id)) return;
      base[key].push(item);
      ids.add(item.id);
    });
  });
  const sections = base.settings?.catalog?.sections || [];
  const section = sections.find((item) => item.id === 'venta_llanta');
  const extraSection = (extra.settings?.catalog?.sections || []).find((item) => item.id === 'venta_llanta');
  if (!section || !extraSection) return;
  section.items ||= [];
  const names = new Set(section.items.map((item) => String(item.name || '').trim().toLowerCase()));
  (extraSection.items || []).forEach((item) => {
    const name = String(item && item.name || '').trim().toLowerCase();
    if (!name || names.has(name)) return;
    section.items.push(item);
    names.add(name);
  });
}

function enqueue(task) {
  const run = saveQueue.then(task);
  saveQueue = run.catch((error) => console.error(error && error.message ? error.message : error));
  return run;
}

async function scriptData(payload) {
  const response = await requestText(SHEET_URL, 'POST', JSON.stringify(payload), 5, 35000);
  let data = {};
  try { data = JSON.parse(response.body || '{}'); } catch { data = {}; }
  if ((response.status || 0) < 200 || response.status >= 300) throw new Error('Google no respondió.');
  return data;
}

async function loadRemote() {
  const data = await scriptData({ action: 'load' });
  if (!data.ok || !data.db || !Array.isArray(data.db.users) || !data.db.users.length) return null;
  return data.db;
}

async function pushShared() {
  const revision = Number(db.revision) || 0;
  let data;
  try {
    data = await scriptData({ action: 'save', revision, db: JSON.parse(JSON.stringify(db)) });
  } catch (error) {
    console.error(error.message);
    return false;
  }
  if (data.conflict && data.db && Array.isArray(data.db.users)) {
    const remote = data.db;
    if ((Number(db.revision) || 0) <= (Number(remote.revision) || 0)) {
      mergeMissing(db, remote);
      db.revision = Number(remote.revision) || 0;
    }
    try {
      data = await scriptData({ action: 'save', revision: Number(db.revision) || 0, db: JSON.parse(JSON.stringify(db)) });
    } catch (error) {
      console.error(error.message);
      return false;
    }
    if (data.conflict && data.db && Array.isArray(data.db.users)) {
      const ours = JSON.parse(JSON.stringify(db));
      const latest = data.db;
      mergeMissing(latest, ours);
      db = latest;
      ensure();
      try {
        data = await scriptData({ action: 'save', revision: Number(db.revision) || 0, db: JSON.parse(JSON.stringify(db)) });
      } catch (error) {
        console.error(error.message);
        return false;
      }
    }
  }
  if (!data.ok || typeof data.revision !== 'number') return false;
  db.revision = data.revision;
  persistSync();
  return true;
}

async function pullShared() {
  return enqueue(async () => {
    let remote = null;
    try { remote = await loadRemote(); } catch (error) { console.error(error.message); return; }
    if (pendingPush > 0 || !remote) return;
    if ((Number(remote.revision) || 0) > (Number(db.revision) || 0)) {
      const kept = (db.deletedUsers || []).slice();
      db = remote;
      ensure();
      if (applyKept(db, kept)) await pushShared();
      persistSync();
    }
  });
}

function markAdopted() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(ADOPTED_PATH, new Date().toISOString());
  } catch { /* la próxima apertura vuelve a unir las copias */ }
}

async function syncOnStart() {
  let remote = null;
  try { remote = await loadRemote(); } catch (error) { console.error(error.message); return; }
  if (!remote) {
    await pushShared();
    if ((Number(db.revision) || 0) > 0) markAdopted();
    return;
  }
  if (!fs.existsSync(ADOPTED_PATH)) {
    const localCopy = JSON.parse(JSON.stringify(db));
    if (richness(localCopy) > richness(remote)) {
      mergeMissing(db, remote);
    } else {
      db = remote;
      ensure();
      mergeMissing(db, localCopy);
    }
    markAdopted();
    persistSync();
    await pushShared();
    return;
  }
  if ((Number(remote.revision) || 0) > (Number(db.revision) || 0)) {
    const kept = (db.deletedUsers || []).slice();
    db = remote;
    ensure();
    persistSync();
    if (applyKept(db, kept)) {
      persistSync();
      await pushShared();
    }
  }
}

function persist() {
  persistSync();
  pendingPush += 1;
  return enqueue(async () => {
    try { return await pushShared(); } finally { pendingPush -= 1; }
  });
}

function defaultServices() {
  return [1, 2, 3, 4].map((n) => ({ id: `srv_${n}`, name: '', price: 0 }));
}

function blankCatalog() {
  return {
    patchExtra: PATCH_EXTRA,
    priceList: 2,
    sections: SECTION_DEFS.map((def) => {
      if (def.kind === 'rims') {
        return {
          id: def.id,
          name: def.name,
          kind: 'rims',
          rims: def.rims.slice(),
          prices: Object.fromEntries(def.rims.map((rim) => [rim, def.prices[rim]])),
          extras: (def.extras || []).map((extra) => ({ ...extra })),
        };
      }
      return { id: def.id, name: def.name, kind: 'list', items: [] };
    }),
  };
}

function normalizeCatalog(raw) {
  const catalog = blankCatalog();
  const previous = new Map(Array.isArray(raw?.sections) ? raw.sections.map((section) => [section.id, section]) : []);
  catalog.sections = catalog.sections.map((section) => {
    const current = previous.get(section.id);
    if (!current) return section;
    if (section.kind === 'rims') {
      const prices = { ...section.prices };
      section.rims.forEach((rim) => {
        const value = Number(current.prices?.[rim]);
        if (Number.isFinite(value) && value >= 0) prices[rim] = value;
      });
      const extras = section.extras.map((extra) => {
        const saved = (current.extras || []).find((item) => item.id === extra.id);
        const value = Number(saved?.price);
        return { ...extra, price: Number.isFinite(value) && value >= 0 ? value : extra.price };
      });
      return { ...section, prices, extras };
    }
    if (section.kind === 'list') {
      const items = Array.isArray(current.items) ? current.items : [];
      const seen = new Set();
      return {
        ...section,
        items: items.map((item, index) => {
          let id = String(item.id || `llanta_${index + 1}`).replace(/[^a-z0-9_-]/gi, '').slice(0, 40) || `llanta_${index + 1}`;
          if (seen.has(id)) id = `${id.slice(0, 34)}_${index}`;
          seen.add(id);
          return {
            id,
            name: cleanText(item.name, 80),
            price: Number(item.price) > 0 ? Number(item.price) : 0,
            stock: storedStock(item.stock),
          };
        }).filter((item) => item.name).slice(0, 40),
      };
    }
    return section;
  });
  return catalog;
}

function catalogFromBody(body) {
  const incoming = new Map(Array.isArray(body?.sections) ? body.sections.map((section) => [section.id, section]) : []);
  const seen = new Set();
  return {
    patchExtra: PATCH_EXTRA,
    priceList: 2,
    sections: SECTION_DEFS.map((def) => {
      const current = incoming.get(def.id) || {};
      if (def.kind === 'rims') {
        const prices = {};
        def.rims.forEach((rim) => {
          const raw = current.prices ? current.prices[rim] : def.prices[rim];
          prices[rim] = cleanNumber(raw || 0, { min: 0, max: 1000000000, label: `El precio del Rin ${rim}` });
        });
        const extras = (def.extras || []).map((extra) => {
          const saved = (current.extras || []).find((item) => item.id === extra.id) || {};
          return {
            id: extra.id,
            name: extra.name,
            price: cleanNumber(saved.price ?? extra.price, { min: 0, max: 1000000000, label: `El precio de ${extra.name}` }),
          };
        });
        return {
          id: def.id,
          name: def.name,
          kind: 'rims',
          rims: def.rims.slice(),
          prices,
          extras,
        };
      }
      if (def.kind === 'list') {
        const items = Array.isArray(current.items) ? current.items.slice(0, 40) : [];
        return {
          ...def,
          items: items.map((item, index) => {
            const name = cleanText(item?.name, 80);
            if (!name) return null;
            let id = String(item?.id || '').trim();
            if (!/^[a-z0-9_-]{1,40}$/i.test(id) || seen.has(id)) id = `llanta_${index + 1}_${crypto.randomBytes(3).toString('hex')}`;
            seen.add(id);
            return {
              id,
              name,
              price: cleanNumber(item?.price || 0, { min: 0, max: 1000000000, label: `El precio de ${name}` }),
              stock: storedStock(item?.stock),
            };
          }).filter(Boolean),
        };
      }
      return { id: def.id, name: def.name, kind: def.kind };
    }),
  };
}

function commissionRate() {
  return 30;
}

function replaceTires(items) {
  const parsed = catalogFromBody({ sections: [{ id: 'venta_llanta', items: Array.isArray(items) ? items : [] }] });
  const nextItems = parsed.sections.find((section) => section.id === 'venta_llanta').items;
  const catalog = normalizeCatalog(db.settings.catalog);
  const section = catalog.sections.find((item) => item.id === 'venta_llanta');
  section.items = nextItems;
  section.items.forEach((item) => {
    const stock = item.stock === null || item.stock === undefined ? null : item.stock;
    let product = productNamed(item.name);
    if (!product) {
      product = {
        id: uid('prd'),
        name: item.name,
        description: '',
        category: 'Llantas',
        price: Number(item.price) || 0,
        stock: stock === null ? 0 : stock,
        minStock: 1,
        note: '',
        image: '',
        active: true,
        demo: false,
        createdAt: new Date().toISOString(),
      };
      db.products.push(product);
      item.stock = product.stock;
      return;
    }
    product.price = Number(item.price) || product.price;
    if (!product.category) product.category = 'Llantas';
    if (stock === null) item.stock = storedStock(product.stock);
    else product.stock = stock;
  });
  db.settings.catalog = catalog;
}

function payloadFor(user) {
  const isManager = user.role === 'gerente';
  const employees = db.users.filter((item) => item.role === 'empleado').map(publicUser);
  return {
    user: publicUser(user),
    settings: {
      businessName: db.settings.businessName || 'Mi negocio',
      currency: db.settings.currency || 'COP',
      demo: Boolean(db.settings.demo),
      commissionRate: commissionRate(),
      services: db.settings.services,
      catalog: db.settings.catalog,
      nightAbsentPay: Number(db.settings.nightAbsentPay) > 0 ? Number(db.settings.nightAbsentPay) : 20,
        sheetUrl: '',
    },
    products: db.products,
    employees,
    shifts: db.shifts.filter((item) => isManager || item.employeeId === user.id),
    nightDuties: (db.nightDuties || []).filter((item) => isManager || item.employeeId === user.id || item.coverEmployeeId === user.id),
    sales: db.sales.filter((item) => isManager || item.employeeId === user.id),
    sheetMonths: db.sheetMonths || {},
    sheetDays: db.sheetDays || {},
    archivedPay: db.archivedPay || {},
    payments: db.payments.filter((item) => isManager || item.employeeId === user.id),
    movements: db.movements.filter((item) => isManager || item.userId === user.id).slice(-80).reverse(),
  };
}

function currentUser(req) {
  const cookie = String(req.headers.cookie || '');
  const sid = cookie.split(';').map((part) => part.trim()).find((part) => part.startsWith('sid='));
  if (!sid) return null;
  const session = sessions.get(decodeURIComponent(sid.slice(4)));
  if (!session) return null;
  const user = db.users.find((item) => item.id === session.userId);
  if (!user || user.active === false) return null;
  return user;
}

function requireUser(req, role) {
  const user = currentUser(req);
  if (!user) throw httpError(401, 'Inicia sesión para continuar.');
  if (role && user.role !== role) throw httpError(403, 'No tienes permiso para esto.');
  return user;
}

function checkOrigin(req) {
  if (req.method === 'GET' || req.method === 'HEAD') return;
  const origin = req.headers.origin;
  if (!origin) return;
  if (origin !== `http://${req.headers.host}`) throw httpError(403, 'Origen no permitido.');
}

function clientIp(req) {
  return req.socket.remoteAddress || 'local';
}

function tooMany(ip) {
  const row = attempts.get(ip);
  if (!row) return false;
  if (Date.now() > row.until) {
    attempts.delete(ip);
    return false;
  }
  return row.count >= 8;
}

function markFailure(ip) {
  const row = attempts.get(ip) || { count: 0, until: Date.now() + 60000 };
  if (Date.now() > row.until) {
    row.count = 0;
    row.until = Date.now() + 60000;
  }
  row.count += 1;
  attempts.set(ip, row);
}

function nightSold(employeeId, date) {
  return roundMoney((db.sales || []).filter((sale) => !sale.voided && sale.employeeId === employeeId && sale.date === date && sale.shift === 'noche').reduce((sum, sale) => sum + Number(sale.total || 0), 0));
}

function applyNightCover(duty, body) {
  const chosen = cleanText(body.coverEmployeeId, 40);
  if (!chosen) {
    duty.coverEmployeeId = '';
    duty.coverEmployeeName = '';
    duty.coverAmount = 0;
    return;
  }
  if (!(nightSold(duty.employeeId, duty.date) <= 0 && duty.date < today())) {
    throw httpError(400, 'Ese pago se anota cuando la persona no fue.');
  }
  const cover = findEmployee(chosen);
  if (cover.id === duty.employeeId) throw httpError(400, 'Elige a otra persona, del día.');
  if (cover.active === false) throw httpError(400, 'Ese empleado está inactivo.');
  const fallback = Number(db.settings.nightAbsentPay) > 0 ? Number(db.settings.nightAbsentPay) : 20;
  duty.coverEmployeeId = cover.id;
  duty.coverEmployeeName = cover.name;
  duty.coverAmount = cleanNumber(body.coverAmount === undefined || body.coverAmount === '' ? fallback : body.coverAmount, { min: 0.01, max: 1000000000, label: 'El monto' });
}

function findEmployee(id, { required = true } = {}) {
  const employee = db.users.find((item) => item.id === id && item.role === 'empleado');
  if (!employee && required) throw httpError(404, 'No se encontró el empleado.');
  return employee || null;
}

function findProduct(id) {
  const product = db.products.find((item) => item.id === id);
  if (!product) throw httpError(404, 'Ese producto ya no está en el inventario.');
  return product;
}

function addMovement(entry) {
  db.movements.push({ id: uid('mov'), createdAt: new Date().toISOString(), ...entry });
  if (db.movements.length > 400) db.movements = db.movements.slice(-400);
}

function touchProduct(product, user) {
  product.updatedAt = new Date().toISOString();
  product.updatedByName = user.name;
}

function uniqueUsername(username, exceptId) {
  const taken = db.users.some((item) => item.username === username && item.id !== exceptId);
  if (taken) throw httpError(400, 'Ese usuario ya existe.');
}

function cleanUsername(value) {
  const username = cleanText(value, 20).toLowerCase();
  if (!/^[a-z0-9._-]{3,20}$/.test(username)) {
    throw httpError(400, 'El usuario debe tener de 3 a 20 letras o números, sin espacios.');
  }
  return username;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 8000000) {
        reject(httpError(413, 'Los datos son demasiado grandes.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(httpError(400, 'No se pudieron leer los datos.'));
      }
    });
    req.on('error', reject);
  });
}

function extraCount(value, label) {
  const raw = String(value ?? '0').trim();
  if (raw === '') return 0;
  if (!/^\d+$/.test(raw)) throw httpError(400, `${label} no son válidos.`);
  const count = Number(raw);
  if (count > 30) throw httpError(400, `${label} no son válidos.`);
  return count;
}

function withAddons(serviceName, description, catalogPrice, extraPatches, extraValves) {
  const bits = [];
  if (extraPatches > 0) bits.push(`${extraPatches} parche${extraPatches === 1 ? '' : 's'}`);
  if (extraValves > 0) bits.push(`${extraValves} válvula${extraValves === 1 ? '' : 's'}`);
  const addons = roundMoney(extraPatches * PATCH_EXTRA + extraValves * VALVE_EXTRA);
  return {
    serviceName: bits.length ? `${serviceName} · ${bits.join(' · ')}` : serviceName,
    description: [description, bits.join(', ')].filter(Boolean).join('. '),
    catalogPrice: roundMoney(Number(catalogPrice) + addons),
  };
}

function requestText(url, method, body, redirects, timeoutMs) {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const req = https.request({
      method,
      hostname: target.hostname,
      path: `${target.pathname}${target.search}`,
      headers: body ? { 'Content-Type': 'text/plain;charset=utf-8', 'Content-Length': Buffer.byteLength(body) } : {},
    }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirects > 0) {
        res.resume();
        resolve(requestText(new URL(res.headers.location, url).toString(), 'GET', null, redirects - 1, timeoutMs));
        return;
      }
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode || 0, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.setTimeout(timeoutMs || 12000, () => req.destroy(new Error('Google no respondió.')));
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

const PAY_LABEL = { yappy: 'Yappy', yape: 'Yappy', efectivo: 'Efectivo', transferencia: 'Transferencia' };

function payMethod(value) {
  const method = String(value || '');
  return method === 'yape' ? 'yappy' : method;
}

function storedStock(value) {
  if (value === undefined || value === null || value === '') return null;
  const count = Math.floor(Number(value));
  if (!Number.isFinite(count) || count < 0) return 0;
  return Math.min(1000000, count);
}

function tireMerchandise(resolved) {
  return roundMoney((resolved || []).reduce((sum, line) => sum + (line.sectionId === 'venta_llanta' ? Number(line.price) || 0 : 0), 0));
}

function lineUnits(line) {
  if (String(line?.sectionId || '') !== 'venta_llanta') return 1;
  const count = Math.floor(Number(line?.qty ?? line?.quantity ?? 1));
  if (!Number.isFinite(count) || count < 1 || count > 30) throw httpError(400, 'La cantidad de llantas tiene que ser un entero de 1 a 30.');
  return count;
}

function namesMatch(a, b) {
  return String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
}

function productNamed(name) {
  return (db.products || []).find((product) => namesMatch(product.name, name)) || null;
}

function isTireCategory(value) {
  return String(value || '').trim().toLowerCase() === 'llantas';
}

function tireProductById(id) {
  return (db.products || []).find((product) => product.id === id && isTireCategory(product.category)) || null;
}

function countedStock(item) {
  if (!item) return null;
  if (item.stock !== null && item.stock !== undefined) return Math.floor(Number(item.stock) || 0);
  const product = productNamed(item.name);
  if (!product) return null;
  return Math.floor(Number(product.stock) || 0);
}

function writeTireStock(item, next) {
  item.stock = next;
  const product = productNamed(item.name);
  if (product) product.stock = next;
}

function applyTireStock(catalog, resolved) {
  const section = (catalog.sections || []).find((item) => item.id === 'venta_llanta');
  const need = new Map();
  resolved.forEach((line) => {
    if (line.sectionId !== 'venta_llanta' || !line.itemId) return;
    need.set(line.itemId, (need.get(line.itemId) || 0) + line.qty);
  });
  need.forEach((qty, id) => {
    const product = tireProductById(id);
    if (product) {
      const stock = Math.floor(Number(product.stock) || 0);
      if (stock < qty) throw httpError(400, `No quedan suficientes ${product.name}. Hay ${stock}.`);
      return;
    }
    const item = (section?.items || []).find((entry) => entry.id === id);
    if (!item) throw httpError(400, 'Elige la llanta.');
    const stock = countedStock(item);
    if (stock === null) return;
    if (stock < qty) throw httpError(400, `No quedan suficientes ${item.name}. Hay ${stock}.`);
  });
  const counted = new Set();
  need.forEach((qty, id) => {
    const product = tireProductById(id);
    if (product) {
      const stock = Math.floor(Number(product.stock) || 0);
      product.stock = stock - qty;
      const named = (section?.items || []).find((entry) => namesMatch(entry.name, product.name));
      if (named) named.stock = product.stock;
      counted.add(id);
      return;
    }
    const item = section.items.find((entry) => entry.id === id);
    const stock = countedStock(item);
    if (stock === null) return;
    writeTireStock(item, stock - qty);
    counted.add(id);
  });
  resolved.forEach((line) => {
    if (line.sectionId === 'venta_llanta' && counted.has(line.itemId)) line.counted = true;
  });
}

function restoreTireStock(sale) {
  if (!sale || sale.voided) return;
  const catalog = normalizeCatalog(db.settings.catalog);
  const section = catalog.sections.find((item) => item.id === 'venta_llanta');
  if (!section) return;
  (sale.lines || []).forEach((line) => {
    if (!line.counted || line.sectionId !== 'venta_llanta' || !line.itemId) return;
    const qty = Math.floor(Number(line.qty) || 0) || 1;
    const product = tireProductById(line.itemId);
    if (product) {
      product.stock = Math.min(1000000, Math.floor(Number(product.stock) || 0) + qty);
      const named = (section?.items || []).find((entry) => namesMatch(entry.name, product.name));
      if (named) named.stock = product.stock;
      return;
    }
    const item = (section?.items || []).find((entry) => entry.id === line.itemId);
    if (!item) return;
    const stock = countedStock(item);
    writeTireStock(item, Math.min(1000000, (stock || 0) + qty));
  });
  db.settings.catalog = catalog;
}

function linePrice(catalog, line) {
  const sectionId = String(line?.sectionId || '');
  if (sectionId === 'otros') {
    const description = cleanText(line.description, 300);
    if (!description) throw httpError(400, 'Describe lo que se vendió.');
    const price = String(line.customPrice ?? '').trim() === ''
      ? 0
      : cleanNumber(line.customPrice, { min: 0, max: 1000000000, label: 'El valor del trabajo' });
    return { sectionId, title: `Otros · ${description}`, price, rim: '', description, itemId: '', qty: 1 };
  }
  const section = catalog.sections.find((item) => item.id === sectionId);
  if (!section) throw httpError(400, 'Elige una sección.');
  if (section.kind === 'rims') {
    const rim = String(line.rim || '');
    const extraOption = (section.extras || []).find((item) => item.id === rim);
    if (extraOption) {
      return { sectionId, title: `${section.name} · ${extraOption.name}`, price: Number(extraOption.price) || 0, rim, description: '', itemId: '', qty: 1 };
    }
    if ((section.rims || []).includes(rim)) {
      return { sectionId, title: `${section.name} · Rin ${rim}`, price: Number(section.prices[rim]) || 0, rim, description: '', itemId: '', qty: 1 };
    }
    throw httpError(400, 'Elige el Rin.');
  }
  let item = (section.items || []).find((entry) => entry.id === String(line.itemId || ''));
  if (!item && sectionId === 'venta_llanta') {
    const product = tireProductById(String(line.itemId || ''));
    if (product) item = { id: product.id, name: product.name, price: product.price };
  }
  if (!item) throw httpError(400, 'Elige la llanta.');
  const qty = lineUnits(line);
  const unit = Number(item.price) || 0;
  const title = qty > 1 ? `Venta de llanta · ${item.name} × ${qty}` : `Venta de llanta · ${item.name}`;
  return { sectionId, title, price: roundMoney(unit * qty), rim: '', description: '', itemId: item.id, qty };
}

function sheetSale(sale) {
  const time = sale.createdAt ? new Date(sale.createdAt).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' }) : '';
  const payment = Array.isArray(sale.payments) ? sale.payments.map((item) => `${PAY_LABEL[item.method] || item.method} ${item.amount}`).join(' + ') : '';
  const rim = String(sale.rim || '').split(',').map((item) => item.trim()).filter(Boolean).map((item) => (
    /^\d+$/.test(item) ? `Rin ${item}` : (item === 'valvula' ? 'Válvulas' : '')
  )).filter(Boolean).join(', ');
  const parts = String(sale.date || '').split('-').map(Number);
  const weekday = parts[0] && parts[1] && parts[2]
    ? ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'][new Date(parts[0], parts[1] - 1, parts[2]).getDay()]
    : '';
  return {
    id: sale.id,
    branch: sale.branch || 'Tumba Muerto',
    date: sale.date,
    weekday,
    time,
    employeeName: sale.employeeName || '',
    serviceName: sayRin(sale.serviceName || ''),
    rim,
    extraPatches: sale.extraPatches || 0,
    extraValves: sale.extraValves || 0,
    carModel: sale.carModel || '',
    description: sale.description || '',
    payment,
    total: sale.total || 0,
    commissionAmount: sale.commissionAmount || 0,
    voided: Boolean(sale.voided),
    shift: sale.shift === 'noche' ? 'Noche' : (sale.shift === 'dia' ? 'Día' : ''),
    discount: sale.discount || 0,
    tip: sale.tip || 0,
  };
}

let archiving = null;
let pendingPush = 0;

function archiveOldSales() {
  if (archiving) return archiving;
  archiving = archiveOldSalesNow().finally(() => { archiving = null; });
  return archiving;
}

function sheetAccepted(response) {
  return response.status >= 200 && response.status < 300 && /"ok"\s*:\s*true/.test(response.body);
}

async function pushSales(sales) {
  if (!sales.length) return true;
  const response = await requestText(SHEET_URL, 'POST', JSON.stringify({ sales: sales.map(sheetSale) }), 5);
  return sheetAccepted(response);
}

function rememberSale(sale) {
  if (!sale || sale.voided) return;
  const month = String(sale.date || '').slice(0, 7);
  if (!/^\d{4}-\d{2}$/.test(month)) return;
  db.archivedPay ||= {};
  const box = db.archivedPay[month] || { yappy: 0, efectivo: 0 };
  (sale.payments || []).forEach((pay) => {
    const method = pay.method === 'yape' ? 'yappy' : pay.method;
    if (method !== 'yappy' && method !== 'efectivo') return;
    box[method] = Math.round((box[method] + (Number(pay.amount) || 0)) * 100) / 100;
  });
  db.archivedPay[month] = box;
}

function paymentBox(sales) {
  const box = { yappy: 0, efectivo: 0 };
  (sales || []).forEach((sale) => {
    if (!sale || sale.voided) return;
    (sale.payments || []).forEach((pay) => {
      const method = pay.method === 'yape' ? 'yappy' : pay.method;
      if (method !== 'yappy' && method !== 'efectivo') return;
      box[method] = roundMoney(box[method] + (Number(pay.amount) || 0));
    });
  });
  return box;
}

function alignRegisteredPay() {
  db.sheetMonths ||= {};
  db.sheetDays ||= {};
  const dates = [...new Set((db.sales || []).map((sale) => sale && sale.date).filter((date) => /^\d{4}-\d{2}-\d{2}$/.test(String(date || ''))))];
  dates.forEach((date) => {
    const month = date.slice(0, 7);
    const next = paymentBox((db.sales || []).filter((sale) => sale.date === date));
    const previous = db.sheetDays[date] || { yappy: 0, efectivo: 0 };
    db.sheetDays[date] = next;
    const saved = db.sheetMonths[month] || { yappy: 0, efectivo: 0 };
    db.sheetMonths[month] = {
      yappy: roundMoney((Number(saved.yappy) || 0) - (Number(previous.yappy) || 0) + next.yappy),
      efectivo: roundMoney((Number(saved.efectivo) || 0) - (Number(previous.efectivo) || 0) + next.efectivo),
    };
  });
}

async function pullSheetPay() {
  const data = await scriptData({ action: 'totales' });
  if (!data || !data.ok || !data.months) return false;
  db.sheetMonths = data.months;
  db.sheetDays = data.days || {};
  alignRegisteredPay();
  persistSync();
  return true;
}

async function archiveOldSalesNow() {
  const pending = db.sales.filter((sale) => !sale.sheetSynced);
  let changed = false;
  if (pending.length) {
    const ok = await pushSales(pending);
    if (!ok) throw new Error('No se pudieron guardar las ventas en Google Sheets.');
    pending.forEach((sale) => { sale.sheetSynced = true; });
    changed = true;
  }
  const month = today().slice(0, 7);
  const kept = [];
  db.sales.forEach((sale) => {
    const keep = !sale.sheetSynced || String(sale.date || '').slice(0, 7) === month;
    if (keep) kept.push(sale);
    else {
      rememberSale(sale);
      changed = true;
    }
  });
  if (kept.length !== db.sales.length) db.sales = kept;
  if (changed) await persist();
  await pullSheetPay().catch((error) => console.error(error.message));
}

async function handleApi(req, res, pathname) {
  checkOrigin(req);
  const body = req.method === 'GET' || req.method === 'HEAD' ? {} : await readBody(req);

  if (req.method === 'POST' && pathname === '/api/login') {
    const ip = clientIp(req);
    if (tooMany(ip)) throw httpError(429, 'Demasiados intentos. Espera un minuto.');
    await pullShared().catch(() => {});
    const username = cleanText(body.username, 40).toLowerCase();
    const password = String(body.password || '');
    const user = db.users.find((item) => String(item.username || '').toLowerCase() === username);
    if (!user || user.active === false || !verifyPassword(password, user.passwordHash)) {
      markFailure(ip);
      throw httpError(401, 'Usuario o contraseña incorrectos.');
    }
    attempts.delete(ip);
    const sid = crypto.randomBytes(24).toString('hex');
    sessions.set(sid, { userId: user.id });
    return send(res, 200, payloadFor(user), {
      'Set-Cookie': `sid=${sid}; HttpOnly; SameSite=Lax; Path=/; Max-Age=1209600`,
    });
  }

  if (req.method === 'POST' && pathname === '/api/logout') {
    const user = currentUser(req);
    const cookie = String(req.headers.cookie || '');
    const sid = cookie.split(';').map((part) => part.trim()).find((part) => part.startsWith('sid='));
    if (sid) sessions.delete(decodeURIComponent(sid.slice(4)));
    return send(res, 200, { ok: true, user: user ? publicUser(user) : null }, {
      'Set-Cookie': 'sid=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0',
    });
  }

  if (req.method === 'GET' && pathname === '/api/bootstrap') {
    const user = requireUser(req);
    archiveOldSales().catch((error) => console.error(error.message));
    await Promise.race([
      pullSheetPay().catch((error) => console.error(error.message)),
      new Promise((resolve) => setTimeout(resolve, 20000)),
    ]);
    return send(res, 200, payloadFor(user));
  }

  if (req.method === 'PUT' && pathname === '/api/me') {
    const user = requireUser(req);
    const name = cleanText(body.name, 60);
    const username = cleanUsername(body.username);
    if (!name) throw httpError(400, 'Escribe tu nombre.');
    uniqueUsername(username, user.id);
    user.name = name;
    user.username = username;
    await persist();
    return send(res, 200, payloadFor(user));
  }

  if (req.method === 'POST' && pathname === '/api/me/password') {
    const user = requireUser(req);
    const next = String(body.newPassword || '');
    if (!verifyPassword(String(body.currentPassword || ''), user.passwordHash)) {
      throw httpError(400, 'La contraseña actual no coincide.');
    }
    if (next.length < 4 || next.length > 72) throw httpError(400, 'La nueva contraseña debe tener al menos 4 caracteres.');
    user.passwordHash = hashPassword(next);
    await persist();
    return send(res, 200, { ok: true });
  }

  if (req.method === 'PUT' && pathname === '/api/settings') {
    const user = requireUser(req);
    if (Array.isArray(body.tires)) {
      replaceTires(body.tires);
      await persist();
      return send(res, 200, payloadFor(user));
    }
    if (user.role !== 'gerente') throw httpError(403, 'No tienes permiso para esto.');
    if ('businessName' in body) {
      db.settings.businessName = cleanText(body.businessName, 60) || 'Mi negocio';
    }
    if ('currency' in body) {
      if (!CURRENCIES.has(body.currency)) throw httpError(400, 'Esa moneda no está disponible.');
      db.settings.currency = body.currency;
    }
    if ('demo' in body) db.settings.demo = Boolean(body.demo);
    if (body.catalog) db.settings.catalog = catalogFromBody(body.catalog);
    if ('nightAbsentPay' in body) db.settings.nightAbsentPay = cleanNumber(body.nightAbsentPay, { min: 0.01, max: 1000000000, label: 'El monto' });
    await persist();
    return send(res, 200, payloadFor(user));
  }

  if (req.method === 'POST' && pathname === '/api/demo/clear') {
    const user = requireUser(req, 'gerente');
    db.users = db.users.filter((item) => !item.demo);
    db.products = db.products.filter((item) => !item.demo);
    db.shifts = db.shifts.filter((item) => !item.demo);
    db.sales = db.sales.filter((item) => !item.demo);
    db.payments = db.payments.filter((item) => !item.demo);
    db.movements = db.movements.filter((item) => !item.demo);
    db.settings.demo = false;
    await persist();
    return send(res, 200, payloadFor(user));
  }

  if (req.method === 'POST' && pathname === '/api/products') {
    const user = requireUser(req);
    const product = productFromBody(body);
    product.id = uid('prd');
    product.demo = false;
    touchProduct(product, user);
    db.products.push(product);
    addMovement({
      type: 'alta',
      productId: product.id,
      productName: product.name,
      userId: user.id,
      userName: user.name,
      previous: 0,
      next: product.stock,
      quantity: product.stock,
      note: product.note || '',
    });
    await persist();
    return send(res, 200, payloadFor(user));
  }

  const productStock = pathname.match(/^\/api\/products\/([^/]+)\/stock$/);
  if (req.method === 'PUT' && productStock) {
    const user = requireUser(req);
    const product = findProduct(decodeURIComponent(productStock[1]));
    let stock;
    if (body.delta !== undefined && body.delta !== null && body.delta !== '') {
      const delta = cleanNumber(body.delta, { min: -1000000, max: 1000000, label: 'El cambio' });
      stock = roundMoney(product.stock + delta);
      if (stock < 0) throw httpError(400, 'No hay existencias para quitar.');
    } else {
      stock = cleanNumber(body.stock, { min: 0, max: 1000000, label: 'La existencia' });
    }
    const previous = product.stock;
    product.stock = stock;
    const tireCatalog = normalizeCatalog(db.settings.catalog);
    const tireSection = tireCatalog.sections.find((item) => item.id === 'venta_llanta');
    const tireItem = (tireSection?.items || []).find((item) => namesMatch(item.name, product.name));
    if (tireItem) {
      tireItem.stock = storedStock(stock);
      db.settings.catalog = tireCatalog;
    }
    if (body.updateNote) product.note = cleanText(body.note, 200);
    touchProduct(product, user);
    if (previous !== stock || body.updateNote) {
      addMovement({
        type: 'ajuste',
        productId: product.id,
        productName: product.name,
        userId: user.id,
        userName: user.name,
        previous,
        next: stock,
        quantity: stock,
        note: body.updateNote ? product.note : '',
      });
    }
    await persist();
    return send(res, 200, payloadFor(user));
  }

  const productId = pathname.match(/^\/api\/products\/([^/]+)$/);
  if (productId && (req.method === 'PUT' || req.method === 'DELETE')) {
    const user = requireUser(req);
    const id = decodeURIComponent(productId[1]);
    const index = db.products.findIndex((item) => item.id === id);
    if (index < 0) throw httpError(404, 'Ese producto ya no está en el inventario.');
    if (req.method === 'DELETE') {
      const [removed] = db.products.splice(index, 1);
      addMovement({
        type: 'baja',
        productId: removed.id,
        productName: removed.name,
        userId: user.id,
        userName: user.name,
        previous: removed.stock,
        next: 0,
        quantity: 0,
        note: '',
      });
    } else {
      const previous = db.products[index];
      const next = productFromBody(body);
      next.id = previous.id;
      next.demo = false;
      touchProduct(next, user);
      const changed = ['name', 'description', 'category', 'price', 'stock', 'minStock', 'note', 'image']
        .some((key) => previous[key] !== next[key]);
      db.products[index] = next;
      if (changed) {
        addMovement({
          type: previous.stock !== next.stock ? 'ajuste' : 'edicion',
          productId: next.id,
          productName: next.name,
          userId: user.id,
          userName: user.name,
          previous: previous.stock,
          next: next.stock,
          quantity: next.stock,
          note: next.note || '',
        });
      }
    }
    await persist();
    return send(res, 200, payloadFor(user));
  }

  if (req.method === 'POST' && pathname === '/api/employees') {
    const user = requireUser(req, 'gerente');
    const employee = employeeFromBody(body, { creating: true });
    uniqueUsername(employee.username);
    employee.id = uid('usr');
    employee.role = 'empleado';
    employee.demo = false;
    employee.createdAt = new Date().toISOString();
    db.users.push(employee);
    const saved = await persist();
    if (saved === false) {
      db.users = db.users.filter((item) => item.id !== employee.id);
      persistSync();
      throw httpError(400, 'No se pudo guardar la cuenta. Inténtalo de nuevo.');
    }
    return send(res, 200, payloadFor(user));
  }

  const employeeId = pathname.match(/^\/api\/employees\/([^/]+)$/);
  if (req.method === 'DELETE' && employeeId) {
    requireUser(req, 'gerente');
    const id = decodeURIComponent(employeeId[1]);
    const employee = findEmployee(id);
    db.deletedUsers ||= [];
    if (!db.deletedUsers.some((item) => item.id === employee.id)) db.deletedUsers.push({ id: employee.id, username: employee.username });
    db.users = db.users.filter((item) => item.id !== employee.id);
    for (const [sid, session] of sessions) {
      if (session.userId === employee.id) sessions.delete(sid);
    }
    await persist();
    return send(res, 200, payloadFor(requireUser(req, 'gerente')));
  }

  if (req.method === 'PUT' && employeeId) {
    const user = requireUser(req, 'gerente');
    const employee = findEmployee(decodeURIComponent(employeeId[1]));
    const next = employeeFromBody(body, { creating: false, current: employee });
    uniqueUsername(next.username, employee.id);
    employee.name = next.name;
    employee.username = next.username;
    employee.commissionPercent = next.commissionPercent;
    employee.hourlyRate = next.hourlyRate;
    employee.payMode = next.payMode;
    employee.payPercent = next.payPercent;
    employee.paySalary = next.paySalary;
    employee.payAbsent = next.payAbsent;
    employee.absentPay = next.absentPay;
    employee.dailySalary = next.dailySalary;
    employee.otherAmount = next.otherAmount;
    employee.otherNote = next.otherNote;
    employee.otherPay = next.otherPay;
    employee.active = next.active;
    if (next.passwordHash) employee.passwordHash = next.passwordHash;
    if (next.passwordSetAt) employee.passwordSetAt = next.passwordSetAt;
    const saved = await persist();
    if (saved === false) throw httpError(400, 'No se pudo guardar la cuenta. Inténtalo de nuevo.');
    return send(res, 200, payloadFor(user));
  }

  if (req.method === 'POST' && pathname === '/api/shifts') {
    const user = requireUser(req);
    const employee = user.role === 'empleado' ? user : findEmployee(body.employeeId);
    const shift = {
      id: uid('tur'),
      employeeId: employee.id,
      date: cleanDate(body.date || today()),
      hours: cleanNumber(body.hours, { min: 0.25, max: 24, label: 'Las horas' }),
      notes: cleanText(body.notes, 200),
      createdAt: new Date().toISOString(),
      demo: false,
    };
    db.shifts.push(shift);
    await persist();
    return send(res, 200, payloadFor(user));
  }

  const shiftId = pathname.match(/^\/api\/shifts\/([^/]+)$/);
  if (req.method === 'DELETE' && shiftId) {
    const user = requireUser(req);
    const id = decodeURIComponent(shiftId[1]);
    const shift = db.shifts.find((item) => item.id === id);
    if (!shift) throw httpError(404, 'No se encontró esa jornada.');
    if (user.role !== 'gerente' && shift.employeeId !== user.id) throw httpError(403, 'No tienes permiso para esto.');
    db.shifts = db.shifts.filter((item) => item.id !== id);
    await persist();
    return send(res, 200, payloadFor(user));
  }

  if (req.method === 'POST' && pathname === '/api/night-duties') {
    const user = requireUser(req, 'gerente');
    const employee = findEmployee(body.employeeId);
    const date = cleanDate(body.date || today());
    const quota = nightMoney(body.quota, 'La cuota');
    const salary = nightMoney(body.salary, 'El salario de la noche');
    requireOneNight(quota, salary);
    db.nightDuties ||= [];
    let duty = db.nightDuties.find((item) => item.employeeId === employee.id && item.date === date);
    if (duty) {
      duty.quota = quota;
      duty.salary = salary;
      duty.employeeName = employee.name;
    } else {
      duty = {
        id: uid('noc'),
        employeeId: employee.id,
        employeeName: employee.name,
        date,
        quota,
        salary,
        note: cleanText(body.note, 200),
        createdAt: new Date().toISOString(),
      };
      db.nightDuties.push(duty);
    }
    await persist();
    return send(res, 200, payloadFor(user));
  }

  const nightDuty = pathname.match(/^\/api\/night-duties\/([^/]+)$/);
  if (nightDuty && (req.method === 'PUT' || req.method === 'DELETE')) {
    const user = requireUser(req);
    const duty = (db.nightDuties || []).find((item) => item.id === decodeURIComponent(nightDuty[1]));
    if (!duty) throw httpError(404, 'No se encontró esa noche.');
    if (req.method === 'DELETE') {
      if (user.role !== 'gerente') throw httpError(403, 'No tienes permiso para esto.');
      db.nightDuties = db.nightDuties.filter((item) => item.id !== duty.id);
    } else if (user.role === 'gerente') {
      if ('quota' in body) duty.quota = nightMoney(body.quota, 'La cuota');
      if ('salary' in body) duty.salary = nightMoney(body.salary, 'El salario de la noche');
      if ('quota' in body || 'salary' in body) requireOneNight(Number(duty.quota) || 0, Number(duty.salary) || 0);
      if ('note' in body) duty.note = cleanText(body.note, 200);
      if ('coverEmployeeId' in body) applyNightCover(duty, body);
      const employee = db.users.find((item) => item.id === duty.employeeId);
      if (employee) duty.employeeName = employee.name;
    } else if (duty.employeeId === user.id) {
      duty.note = cleanText(body.note, 200);
    } else {
      throw httpError(403, 'No tienes permiso para esto.');
    }
    await persist();
    return send(res, 200, payloadFor(user));
  }

  if (req.method === 'POST' && pathname === '/api/sales') {
    const data = await enqueue(async () => {
    const user = requireUser(req);
    const employee = findEmployee(body.employeeId || (user.role === 'empleado' ? user.id : ''));
    if (employee.active === false) throw httpError(400, 'Ese empleado está inactivo.');
    const carModel = cleanText(body.carModel, 80);
    if (!carModel) throw httpError(400, 'Escribe el modelo del carro.');
    const shift = body.shift === 'noche' ? 'noche' : body.shift === 'dia' ? 'dia' : '';
    if (!shift) throw httpError(400, 'Elige el turno del día o de la noche.');
    const incoming = Array.isArray(body.lines) && body.lines.length
      ? body.lines
      : [{ sectionId: body.sectionId, rim: body.rim, itemId: body.itemId, customPrice: body.customPrice, description: body.description }];
    if (incoming.length > 8) throw httpError(400, 'En un mismo carro se pueden anotar hasta 8 servicios.');
    const catalog = normalizeCatalog(db.settings.catalog);
    const resolved = incoming.map((line) => linePrice(catalog, line));
    if (resolved.some((line) => line.sectionId !== 'otros' && !(line.price > 0))) {
      throw httpError(400, 'Esa opción todavía no tiene precio.');
    }
    const extraPatches = extraCount(body.extraPatches, 'Los parches');
    const extraValves = extraCount(body.extraValves, 'Las válvulas');
    const names = resolved.map((line) => line.title).join(' + ');
    const notes = resolved.map((line) => line.description).filter(Boolean).join('. ');
    const priced = withAddons(names, notes, resolved.reduce((sum, line) => sum + line.price, 0), extraPatches, extraValves);
    const discount = String(body.discount ?? '').trim() === ''
      ? 0
      : cleanNumber(body.discount, { min: 0, max: 1000000000, label: 'El descuento' });
    if (discount - priced.catalogPrice > 0.009) throw httpError(400, 'El descuento no puede pasar el precio del servicio.');
    const tip = String(body.tip ?? '').trim() === ''
      ? 0
      : cleanNumber(body.tip, { min: 0, max: 1000000000, label: 'La propina' });
    const charged = roundMoney(priced.catalogPrice - discount);
    const methods = new Set(['yappy', 'efectivo', 'transferencia']);
    const payments = Array.isArray(body.payments) ? body.payments : [];
    if (charged > 0 && (payments.length < 1 || payments.length > 2)) throw httpError(400, 'Elige uno o dos métodos de pago.');
    if (charged === 0 && payments.length > 2) throw httpError(400, 'Elige uno o dos métodos de pago.');
    const cleanPayments = payments.map((item) => {
      const method = payMethod(item.method);
      if (!methods.has(method)) throw httpError(400, 'Ese método de pago no está disponible.');
      return { method, amount: cleanNumber(item.amount, { min: 0.01, max: 1000000000, label: 'El monto' }) };
    });
    if (new Set(cleanPayments.map((item) => item.method)).size !== cleanPayments.length) {
      throw httpError(400, 'No repitas el mismo método de pago.');
    }
    const paid = roundMoney(cleanPayments.reduce((sum, item) => sum + item.amount, 0));
    if (charged > 0 && Math.abs(paid - charged) > 0.009) {
      throw httpError(400, 'Los montos deben sumar el precio del servicio, ya con el descuento.');
    }
    const total = charged;
    const payMode = earnsPercent(employee) ? 'porcentaje' : (employee.payMode === 'otros' ? 'otros' : 'salario');
    const percent = payMode === 'porcentaje' ? Number(employee.commissionPercent) || 0 : 0;
    const tireAmount = tireMerchandise(resolved);
    const commissionBase = payMode === 'porcentaje' ? roundMoney(Math.max(0, total - tireAmount)) : 0;
    const serviceName = priced.serviceName;
    const description = [priced.description, discount ? `Descuento ${discount}` : '', tip ? `Propina ${tip}` : '', tireAmount > 0 && payMode === 'porcentaje' ? 'La llanta queda aparte del porcentaje' : ''].filter(Boolean).join('. ');
    applyTireStock(catalog, resolved);
    db.settings.catalog = catalog;
    const sale = {
      id: uid('ven'),
      employeeId: employee.id,
      employeeName: employee.name,
      sectionId: resolved[0].sectionId,
      lines: resolved.map((line) => ({ sectionId: line.sectionId, title: line.title, price: line.price, rim: line.rim, itemId: line.itemId || '', qty: line.qty || 1, counted: Boolean(line.counted) })),
      serviceName,
      rim: resolved.map((line) => line.rim).filter((item) => /^\d+$/.test(item)).join(', '),
      extraPatches,
      extraValves,
      description,
      carModel,
      shift,
      branch: cleanText(body.branch, 30) || 'Tumba Muerto',
      discount,
      tip,
      payments: cleanPayments,
      productId: null,
      productName: serviceName,
      quantity: 1,
      unitPrice: total,
      total,
      payMode,
      commissionPercent: percent,
      tireAmount,
      commissionBase,
      commissionAmount: roundMoney(commissionBase * percent / 100),
      date: today(),
      createdAt: new Date().toISOString(),
      voided: false,
      demo: false,
    };
    db.sales.push(sale);
    addMovement({
      type: 'venta',
      productId: '',
      productName: serviceName,
      userId: user.id,
      userName: user.name,
      previous: 0,
      next: 0,
      quantity: 1,
      note: carModel,
    });
    persist();
    let sheetSaved = false;
    try {
      await archiveOldSalesNow();
      sheetSaved = true;
    } catch (error) {
      console.error(error.message);
    }
    const ready = payloadFor(user);
    ready.sheetSaved = sheetSaved;
    return ready;
    });
    return send(res, 200, data);
  }

  const deleteSale = pathname.match(/^\/api\/sales\/([^/]+)$/);
  if (req.method === 'DELETE' && deleteSale) {
    const user = requireUser(req);
    const sale = db.sales.find((item) => item.id === decodeURIComponent(deleteSale[1]));
    if (!sale) throw httpError(404, 'No se encontró esa venta.');
    if (user.role !== 'gerente' && sale.employeeId !== user.id) throw httpError(403, 'No tienes permiso para esto.');
    restoreTireStock(sale);
    db.sales = db.sales.filter((item) => item.id !== sale.id);
    await persist();
    return send(res, 200, payloadFor(user));
  }

  const voidSale = pathname.match(/^\/api\/sales\/([^/]+)\/void$/);
  if (req.method === 'POST' && voidSale) {
    const user = requireUser(req);
    const sale = db.sales.find((item) => item.id === decodeURIComponent(voidSale[1]));
    if (!sale || sale.voided) throw httpError(404, 'No se encontró esa venta.');
    const ownToday = sale.employeeId === user.id && sale.date === today();
    if (user.role !== 'gerente' && !ownToday) throw httpError(403, 'Solo puedes anular una venta tuya del día.');
    restoreTireStock(sale);
    sale.voided = true;
    const product = db.products.find((item) => item.id === sale.productId);
    if (product) {
      const previous = product.stock;
      product.stock = roundMoney(product.stock + sale.quantity);
      touchProduct(product, user);
      addMovement({
        type: 'anulacion',
        productId: product.id,
        productName: product.name,
        userId: user.id,
        userName: user.name,
        previous,
        next: product.stock,
        quantity: sale.quantity,
        note: 'Venta anulada',
      });
    }
    await persist();
    return send(res, 200, payloadFor(user));
  }

  if (req.method === 'POST' && pathname === '/api/payments') {
    const user = requireUser(req, 'gerente');
    const employee = findEmployee(body.employeeId);
    const payment = {
      id: uid('pag'),
      employeeId: employee.id,
      amount: cleanNumber(body.amount, { min: 0.01, max: 1000000000, label: 'El pago' }),
      date: cleanDate(body.date || today()),
      notes: cleanText(body.notes, 200),
      createdAt: new Date().toISOString(),
      demo: false,
    };
    db.payments.push(payment);
    await persist();
    return send(res, 200, payloadFor(user));
  }

  const paymentId = pathname.match(/^\/api\/payments\/([^/]+)$/);
  if (req.method === 'DELETE' && paymentId) {
    const user = requireUser(req, 'gerente');
    const id = decodeURIComponent(paymentId[1]);
    if (!db.payments.some((item) => item.id === id)) throw httpError(404, 'No se encontró ese pago.');
    db.payments = db.payments.filter((item) => item.id !== id);
    await persist();
    return send(res, 200, payloadFor(user));
  }

  throw httpError(404, 'No se encontró lo que buscabas.');
}

function productCategory(body) {
  if (body.kind === 'llanta') return 'Llantas';
  const category = cleanText(body.category, 40);
  if (body.kind === 'otra' && !category) throw httpError(400, 'Escribe qué es el producto.');
  return category;
}

function productFromBody(body) {
  const name = cleanText(body.name, 80);
  if (!name) throw httpError(400, 'Escribe el nombre del producto.');
  return {
    name,
    description: cleanText(body.description, 500),
    category: productCategory(body),
    price: cleanNumber(body.price, { min: 0, max: 1000000000, label: 'El precio' }),
    stock: cleanNumber(body.stock, { min: 0, max: 1000000, label: 'La existencia' }),
    minStock: cleanNumber(body.minStock, { min: 0, max: 1000000, label: 'El mínimo' }),
    note: cleanText(body.note, 200),
    image: cleanImage(body.image),
  };
}

function employeeFromBody(body, { creating, current }) {
  const name = cleanText(body.name, 60);
  if (!name) throw httpError(400, 'Escribe el nombre del empleado.');
  const password = String(body.password || '');
  if (creating && password.length < 4) throw httpError(400, 'La contraseña debe tener al menos 4 caracteres.');
  if (password && (password.length < 4 || password.length > 72)) {
    throw httpError(400, 'La contraseña debe tener al menos 4 caracteres.');
  }
  let payMode = body.payMode === 'salario' || body.payMode === 'porcentaje' || body.payMode === 'otros' || body.payMode === 'otro' ? body.payMode : '';
  if (!payMode) {
    const payPercent = isOn(body.payPercent);
    const paySalary = isOn(body.paySalary);
    if (payPercent === paySalary) throw httpError(400, 'Elige porcentaje, salario, que él te pague, u otros.');
    payMode = payPercent ? 'porcentaje' : 'salario';
  }
  const payPercent = payMode === 'porcentaje';
  const paySalary = payMode === 'salario';
  const dailySalary = paySalary
    ? cleanNumber(body.dailySalary, { min: 0.01, max: 100000000, label: 'El salario del día' })
    : 0;
  const otherAmount = payMode === 'otros'
    ? cleanNumber(body.otherAmount, { min: 0.01, max: 100000000, label: 'El monto' })
    : 0;
  const otherNote = payMode === 'otro' ? cleanText(body.otherNote, 80) : '';
  if (payMode === 'otro' && otherNote.length < 2) throw httpError(400, 'Escribe qué es ese pago.');
  const otherPay = payMode === 'otro'
    ? cleanNumber(body.otherPay, { min: 0.01, max: 100000000, label: 'El monto' })
    : 0;
  const commissionPercent = payPercent
    ? cleanNumber(body.commissionPercent, { min: 0, max: 100, label: 'El porcentaje' })
    : 0;
  const payAbsent = false;
  const absentPay = 0;
  return {
    name,
    username: cleanUsername(body.username),
    payMode,
    payPercent,
    paySalary,
    payAbsent,
    absentPay,
    dailySalary,
    otherAmount,
    otherNote,
    otherPay,
    commissionPercent,
    hourlyRate: 0,
    active: body.active !== false && body.active !== 'false',
    passwordHash: password ? hashPassword(password) : current ? current.passwordHash : '',
    passwordSetAt: password ? new Date().toISOString() : (current && current.passwordSetAt) || '',
  };
}

function send(res, status, body, extra = {}) {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extra,
  });
  res.end(data);
}

function sendFile(res, filePath) {
  const types = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.svg': 'image/svg+xml',
  };
  fs.readFile(filePath, (error, data) => {
    if (error) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('No encontrado');
      return;
    }
    res.writeHead(200, {
      'Content-Type': types[path.extname(filePath)] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(data);
  });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);
    const pathname = decodeURIComponent(url.pathname);
    if (pathname === '/favicon.ico') {
      res.writeHead(204);
      res.end();
      return;
    }
    if (pathname.startsWith('/api/')) {
      await handleApi(req, res, pathname);
      return;
    }
    const root = path.resolve(PUBLIC);
    const requested = pathname === '/' ? '/index.html' : pathname;
    const filePath = path.resolve(root, `.${requested}`);
    if (!filePath.toLowerCase().startsWith(root.toLowerCase())) {
      res.writeHead(403);
      res.end('No permitido');
      return;
    }
    sendFile(res, filePath);
  } catch (error) {
    const status = error.status || 500;
    if (status === 500) console.error(error);
    if (!res.headersSent) send(res, status, { error: status === 500 ? 'Ocurrió un error.' : error.message });
  }
});

load();
enqueue(() => syncOnStart());
setInterval(() => { pullShared().catch(() => {}); }, 8000);
server.listen(PORT, HOST, () => {
  console.log(`Inventario listo en http://localhost:${PORT}`);
  console.log('Deja esta ventana abierta mientras usas el sitio.');
});
server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    console.error(`El puerto ${PORT} ya está en uso. Cierra la otra ventana del inventario e inténtalo de nuevo.`);
  } else {
    console.error(error);
  }
  process.exit(1);
});
