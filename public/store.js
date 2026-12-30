/* En GitHub Pages y en Vercel no hay servidor. El inventario compartido vive en Google
   y cada navegador guarda una copia para poder abrir la app. */
(function () {
  const host = location.hostname;
  const browserStore = host === 'github.io' || host.endsWith('.github.io');
  if (!browserStore) return;

  let SUCURSAL = 'Tumba Muerto';
  try { SUCURSAL = localStorage.getItem('go-sucursal-sitio') || SUCURSAL; } catch {}
  const PRINCIPAL = SUCURSAL === 'Tumba Muerto';
  const SUF = PRINCIPAL ? '' : '-' + SUCURSAL.replace(/ /g, '');
  const DB_KEY = 'go-services-db' + SUF;
  const SID_KEY = 'go-services-sid' + SUF;
  const ADOPTED_KEY = 'go-shared-adopted' + SUF;
  const DIRTY_KEY = 'go-shared-dirty' + SUF;
  const nativeFetch = window.fetch.bind(window);
  const PATCH_EXTRA = 2;
  const VALVE_EXTRA = 2;
  const SHEET_URL = 'https://script.google.com/macros/s/AKfycbxH0jHhTYSbOi_n6Rqgu4AWC5JpejWLHjY2ieU3s8CBpJne_mwO3uJXQvK_dRyQGF33/exec';
  const CURRENCIES = new Set(['COP', 'MXN', 'USD', 'EUR', 'PEN', 'ARS', 'CLP']);
  const SECTION_DEFS = [
    { id: 'reparacion', name: 'Reparación', kind: 'rims', rims: ['14', '15', '16', '17', '18', '19', '20'], prices: { 14: 5, 15: 5, 16: 6, 17: 7, 18: 8, 19: 9, 20: 10 }, extras: [{ id: 'valvula', name: 'Válvulas', price: 5 }] },
    { id: 'balances', name: 'Balances', kind: 'rims', rims: ['14', '15', '16', '17', '18', '20'], prices: { 14: 4, 15: 4, 16: 5, 17: 5, 18: 5, 20: 5 } },
    { id: 'rotacion', name: 'Rotación', kind: 'rims', rims: ['14', '15', '16', '17', '18', '20'], prices: { 14: 3, 15: 3, 16: 4, 17: 4, 18: 4, 20: 4 } },
    { id: 'cambio', name: 'Cambio de llantas', kind: 'rims', rims: ['14', '15', '16', '17', '18', '19', '20'], prices: { 14: 3, 15: 3, 16: 4, 17: 4, 18: 4, 19: 5, 20: 5 } },
    { id: 'lujo', name: 'Rines de lujo', kind: 'rims', rims: ['14', '15', '16', '17', '18', '19', '20'], prices: { 14: 7, 15: 7, 16: 10, 17: 10, 18: 10, 19: 10, 20: 10 } },
    { id: 'venta_llanta', name: 'Venta de llanta', kind: 'list' },
  ];

  let db = null;

  function uid(prefix) {
    const bytes = crypto.getRandomValues(new Uint8Array(6));
    return `${prefix}_${[...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
  }

  function hex(bytes) {
    return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  function fromHex(value) {
    const out = new Uint8Array(value.length / 2);
    for (let i = 0; i < out.length; i += 1) out[i] = parseInt(value.slice(i * 2, i * 2 + 2), 16);
    return out;
  }

  async function pbkdf2(password, salt) {
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' }, key, 256);
    return new Uint8Array(bits);
  }

  async function hashPassword(password) {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const hash = await pbkdf2(password, salt);
    return `pbkdf2:${hex(salt)}:${hex(hash)}`;
  }

  async function verifyPassword(password, stored) {
    const [kind, saltHex, hashHex] = String(stored || '').split(':');
    if (kind !== 'pbkdf2' || !saltHex || !hashHex) return false;
    const hash = await pbkdf2(password, fromHex(saltHex));
    const left = fromHex(hashHex);
    if (left.length !== hash.length) return false;
    let diff = 0;
    for (let i = 0; i < left.length; i += 1) diff |= left[i] ^ hash[i];
    return diff === 0;
  }

  function fail(status, message) {
    const error = new Error(message);
    error.status = status;
    throw error;
  }

  function today() {
    const d = new Date();
    const z = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
  }

  function roundMoney(n) {
    return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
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

  // Una venta de "Otros" sin valor, pero con pago anotado, vale lo que se cobró.
  function fillPaidTotal(sale) {
    if (!sale || Number(sale.total) > 0 || Number(sale.discount) > 0) return sale;
    const paid = roundMoney((sale.payments || []).reduce((sum, pay) => sum + (Number(pay && pay.amount) || 0), 0));
    if (!(paid > 0)) return sale;
    sale.total = paid;
    sale.unitPrice = paid;
    const line = (sale.lines || []).find((item) => item && item.sectionId === 'otros' && !(Number(item.price) > 0));
    if (line) line.price = paid;
    if (sale.payMode === 'porcentaje') {
      sale.commissionBase = roundMoney(Math.max(0, paid - (Number(sale.tireAmount) || 0)));
      sale.commissionAmount = roundMoney(sale.commissionBase * (Number(sale.commissionPercent) || 0) / 100);
    }
    return sale;
  }

  function cleanText(value, max) {
    return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
  }

  function cleanNumber(value, { min = 0, max = 1000000000, label }) {
    const n = Number(String(value ?? '').trim().replace(/\s/g, '').replace(',', '.'));
    if (!Number.isFinite(n) || n < min || n > max) fail(400, `${label} no es válido.`);
    return Math.round(n * 100) / 100;
  }

  function nightMoney(value, label) {
    if (value === undefined || value === null || String(value).trim() === '' || Number(value) === 0) return 0;
    return cleanNumber(value, { min: 0.01, label });
  }

  function requireOneNight(quota, salary) {
    if ((quota > 0) === (salary > 0)) fail(400, 'Elige la cuota o el salario, una sola.');
  }

  function cleanDate(value) {
    const date = String(value || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) fail(400, 'La fecha no es válida.');
    return date;
  }

  function cleanImage(image) {
    if (!image) return '';
    if (typeof image !== 'string' || image.length > 2000000) fail(400, 'La imagen es demasiado grande. Usa una de menos de 1.5 MB.');
    if (!/^data:image\/(png|jpe?g|webp|gif);base64,[a-z0-9+/=\s]+$/i.test(image)) fail(400, 'Usa una imagen JPG, PNG, WebP o GIF.');
    return image;
  }

  function cleanUsername(value) {
    const username = cleanText(value, 20).toLowerCase();
    if (!/^[a-z0-9._-]{3,20}$/.test(username)) fail(400, 'El usuario debe tener de 3 a 20 letras o números, sin espacios.');
    return username;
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
            prices[rim] = cleanNumber(current.prices ? current.prices[rim] : def.prices[rim], { min: 0, label: `El precio del Rin ${rim}` });
          });
          return {
            id: def.id,
            name: def.name,
            kind: 'rims',
            rims: def.rims.slice(),
            prices,
            extras: (def.extras || []).map((extra) => {
              const saved = (current.extras || []).find((item) => item.id === extra.id) || {};
              return { id: extra.id, name: extra.name, price: cleanNumber(saved.price ?? extra.price, { min: 0, label: `El precio de ${extra.name}` }) };
            }),
          };
        }
        const items = Array.isArray(current.items) ? current.items.slice(0, 40) : [];
        return {
          id: def.id,
          name: def.name,
          kind: 'list',
          items: items.map((item, index) => {
            const name = cleanText(item?.name, 80);
            if (!name) return null;
            let id = String(item?.id || '').trim();
            if (!/^[a-z0-9_-]{1,40}$/i.test(id) || seen.has(id)) id = `llanta_${index + 1}_${hex(crypto.getRandomValues(new Uint8Array(3)))}`;
            seen.add(id);
            return { id, name, price: cleanNumber(item?.price || 0, { min: 0, label: `El precio de ${name}` }), stock: storedStock(item?.stock) };
          }).filter(Boolean),
        };
      }),
    };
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

  async function seed() {
    const now = new Date().toISOString();
    const gerente = { id: uid('usr'), name: 'Gerente', username: 'gerente', passwordHash: await hashPassword('gerente123'), role: 'gerente', commissionPercent: 0, hourlyRate: 0, active: true, demo: false, createdAt: now };
    const ana = { id: uid('usr'), name: 'Ana Gómez', username: 'ana', passwordHash: await hashPassword('ana123'), role: 'empleado', commissionPercent: 10, hourlyRate: 0, active: true, demo: true, createdAt: now };
    const luis = { id: uid('usr'), name: 'Luis Pérez', username: 'luis', passwordHash: await hashPassword('luis123'), role: 'empleado', commissionPercent: 8, hourlyRate: 0, active: true, demo: true, createdAt: now };
    db = {
      settings: { businessName: 'Mi negocio', currency: 'USD', demo: false, commissionRate: 30, catalog: blankCatalog() },
      users: [gerente, ana, luis],
      products: [],
      shifts: [],
      nightDuties: [],
      sales: [],
      payments: [],
      movements: [],
      revision: 0,
    };
    remember();
  }

  function remember() {
    try { localStorage.setItem(DB_KEY, JSON.stringify(db)); } catch { /* este navegador no dejó guardar */ }
  }

  function readLocal() {
    try {
      const data = JSON.parse(localStorage.getItem(DB_KEY) || '');
      if (!data || !Array.isArray(data.users) || !data.users.length) return null;
      return data;
    } catch {
      return null;
    }
  }

  function richness(data) {
    if (!data || !Array.isArray(data.users)) return 0;
    const sections = data.settings?.catalog?.sections || [];
    const tires = sections.find((section) => section.id === 'venta_llanta');
    return (data.sales || []).length * 20 + (tires?.items || []).length * 5 + (data.products || []).length + data.users.length;
  }

  function applyKept(target, kept) {
    target.deletedUsers ||= [];
    (kept || []).forEach((item) => {
      if (!item?.id) return;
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
      if (!item?.id) return;
      if (!base.deletedUsers.some((found) => found.id === item.id)) base.deletedUsers.push({ id: item.id, username: item.username || '' });
    });
    base.users = (base.users || []).filter((user) => user && !userDeleted(base.deletedUsers, user));
    (extra.users || []).forEach((user) => {
      if (!user?.username || userDeleted(base.deletedUsers, user)) return;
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
        if (!item?.id || ids.has(item.id)) return;
        base[key].push(item);
        ids.add(item.id);
      });
    });
    const section = (base.settings?.catalog?.sections || []).find((item) => item.id === 'venta_llanta');
    const extraSection = (extra.settings?.catalog?.sections || []).find((item) => item.id === 'venta_llanta');
    if (!section || !extraSection) return;
    section.items ||= [];
    const names = new Set(section.items.map((item) => String(item.name || '').trim().toLowerCase()));
    (extraSection.items || []).forEach((item) => {
      const name = String(item?.name || '').trim().toLowerCase();
      if (!name || names.has(name)) return;
      section.items.push(item);
      names.add(name);
    });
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
    (data.products || []).forEach((product) => {
      ['name', 'description', 'category', 'note'].forEach((key) => renameField(product, key));
    });
    (data.movements || []).forEach((item) => {
      ['productName', 'note'].forEach((key) => renameField(item, key));
    });
    (data.sales || []).forEach((sale) => {
      ['serviceName', 'productName', 'description'].forEach((key) => renameField(sale, key));
      (sale.lines || []).forEach((line) => renameField(line, 'title'));
    });
    (data.settings?.catalog?.sections || []).forEach((section) => renameField(section, 'name'));
  }

  function prepare(data) {
    data.settings ||= {};
    const previousList = data.settings.catalog?.priceList;
    data.settings.catalog = normalizeCatalog(data.settings.catalog);
    if (previousList !== 2) {
      const def = SECTION_DEFS.find((section) => section.id === 'reparacion');
      const repair = data.settings.catalog.sections.find((section) => section.id === 'reparacion');
      if (def && repair) {
        repair.rims = def.rims.slice();
        repair.prices = Object.fromEntries(def.rims.map((rim) => [rim, def.prices[rim]]));
      }
      data.settings.catalog.priceList = 2;
    }
    data.deletedUsers ||= [];
    data.users = (data.users || []).filter((user) => user && !data.deletedUsers.some((item) => item && item.id === user.id));
    data.products ||= [];
    data.shifts ||= [];
    if (!(Number(data.settings.nightAbsentPay) > 0)) data.settings.nightAbsentPay = 20;
    data.nightDuties ||= [];
    data.sales ||= [];
    data.sales.forEach(fillPaidTotal);
    data.sheetMonths ||= {};
    data.sheetDays ||= {};
    data.archivedPay ||= {};
    data.payments ||= [];
    data.movements ||= [];
    data.revision = Number(data.revision) || 0;
    renameStoredRims(data);
    return data;
  }

  async function scriptCall(payload) {
    const response = await nativeFetch(SHEET_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(PRINCIPAL ? payload : { ...payload, action: payload.action + 'Sucursal', branch: SUCURSAL }),
    });
    const text = await response.text();
    try { return JSON.parse(text); } catch { return {}; }
  }

  let pushQueue = Promise.resolve();
  let syncedAt = 0;

  function save() {
    remember();
    try { localStorage.setItem(DIRTY_KEY, '1'); } catch { /* sigue en memoria */ }
    const run = pushQueue.then(() => pushShared());
    pushQueue = run.catch(() => {});
    return run;
  }

  function notify() {
    try { window.dispatchEvent(new CustomEvent('go-db-updated')); } catch { /* la copia igual quedó guardada */ }
  }

  async function pushShared() {
    const revision = Number(db.revision) || 0;
    let data;
    try {
      data = await scriptCall({ action: 'save', revision, db: JSON.parse(JSON.stringify(db)) });
    } catch {
      return false;
    }
    if (data.conflict && data.db && Array.isArray(data.db.users)) {
      const remote = prepare(data.db);
      if ((Number(db.revision) || 0) <= (Number(remote.revision) || 0)) {
        mergeMissing(db, remote);
        db.revision = Number(remote.revision) || 0;
      }
      try {
        data = await scriptCall({ action: 'save', revision: Number(db.revision) || 0, db: JSON.parse(JSON.stringify(db)) });
      } catch {
        return false;
      }
      if (data.conflict && data.db && Array.isArray(data.db.users)) {
        const ours = JSON.parse(JSON.stringify(db));
        const remote = prepare(data.db);
        mergeMissing(remote, ours);
        db = remote;
        try {
          data = await scriptCall({ action: 'save', revision: Number(db.revision) || 0, db: JSON.parse(JSON.stringify(db)) });
        } catch {
          return false;
        }
      }
    }
    if (!data.ok || typeof data.revision !== 'number') return false;
    db.revision = data.revision;
    try { localStorage.removeItem(DIRTY_KEY); } catch { /* ya se subió */ }
    remember();
    syncedAt = Date.now();
    return true;
  }

  let reconciling = false;

  function pullLatest() {
    if (reconciling || Date.now() - syncedAt < 8000) return;
    reconciling = true;
    const run = pushQueue.then(async () => {
      try { await reconcileNow(); } finally { reconciling = false; }
    });
    pushQueue = run.catch(() => {});
  }

  async function reconcileNow() {
    let remote = null;
    try {
      const data = await scriptCall({ action: 'load' });
      if (data.ok && data.db && Array.isArray(data.db.users) && data.db.users.length) remote = data.db;
    } catch {
      syncedAt = Date.now();
      return;
    }
    syncedAt = Date.now();
    const local = db && Array.isArray(db.users) && db.users.length ? db : null;
    if (!remote) {
      if (local && !(Number(local.revision) > 0)) save();
      return;
    }
    let dirty = false;
    try { dirty = localStorage.getItem(DIRTY_KEY) === '1'; } catch { dirty = false; }
    let adopted = false;
    try { adopted = localStorage.getItem(ADOPTED_KEY) === '1'; } catch { adopted = false; }
    try { localStorage.setItem(ADOPTED_KEY, '1'); } catch { /* la próxima apertura vuelve a unir */ }

    if (!local) {
      db = prepare(remote);
      remember();
      notify();
      return;
    }
    if (dirty && (Number(local.revision) || 0) >= (Number(remote.revision) || 0)) {
      save();
      return;
    }
    if (!adopted) {
      const useLocal = richness(local) > richness(remote);
      db = prepare(useLocal ? local : remote);
      mergeMissing(db, useLocal ? remote : local);
      save();
      notify();
      return;
    }
    if ((Number(remote.revision) || 0) > (Number(local.revision) || 0)) {
      if (dirty) {
        mergeMissing(db, remote);
        db.revision = Number(remote.revision) || 0;
        save();
      } else {
        const kept = (db.deletedUsers || []).slice();
        db = prepare(remote);
        if (applyKept(db, kept)) save();
        else remember();
      }
      notify();
    }
  }

  async function load() {
    const local = readLocal();
    if (local) {
      db = prepare(local);
      pullLatest();
      return;
    }
    const run = pushQueue.then(() => reconcileNow());
    pushQueue = run.catch(() => {});
    await run;
    if (!db || !Array.isArray(db.users) || !db.users.length) { if (!PRINCIPAL) fail(503, 'No se pudo cargar la sucursal. Revisa el internet y recarga.'); await seed(); }
  }

  function payloadFor(user) {
    const isManager = user.role === 'gerente';
    const employees = db.users.filter((item) => item.role === 'empleado').map(publicUser);
    return {
      user: publicUser(user),
      settings: {
        businessName: db.settings.businessName || 'Mi negocio',
        currency: db.settings.currency || 'USD',
        demo: Boolean(db.settings.demo),
        commissionRate: 30,
        services: db.settings.services || [],
        catalog: db.settings.catalog,
        nightAbsentPay: Number(db.settings.nightAbsentPay) > 0 ? Number(db.settings.nightAbsentPay) : 20,
        sheetUrl: '',
      },
      products: db.products,
      employees,
      shifts: db.shifts.filter((item) => isManager || item.employeeId === user.id),
      nightDuties: (db.nightDuties || []).filter((item) => isManager || item.employeeId === user.id || item.coverEmployeeId === user.id),
      sales: db.sales.filter((item) => isManager || item.employeeId === user.id).map(fillPaidTotal),
      sheetMonths: db.sheetMonths || {},
      sheetDays: db.sheetDays || {},
      archivedPay: db.archivedPay || {},
      payments: db.payments.filter((item) => isManager || item.employeeId === user.id),
      movements: db.movements.filter((item) => isManager || item.userId === user.id).slice(-80).reverse(),
    };
  }

  function currentUser() {
    const userId = sessionStorage.getItem(SID_KEY);
    if (!userId) return null;
    const user = db.users.find((item) => item.id === userId);
    if (!user || user.active === false) return null;
    return user;
  }

  function requireUser(role) {
    const user = currentUser();
    if (!user) fail(401, 'Inicia sesión para continuar.');
    if (role && user.role !== role) fail(403, 'No tienes permiso para esto.');
    return user;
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
    if (!(nightSold(duty.employeeId, duty.date) <= 0 && duty.date < today())) fail(400, 'Ese pago se anota cuando la persona no fue.');
    const cover = findEmployee(chosen);
    if (cover.id === duty.employeeId) fail(400, 'Elige a otra persona, del día.');
    if (cover.active === false) fail(400, 'Ese empleado está inactivo.');
    const fallback = Number(db.settings.nightAbsentPay) > 0 ? Number(db.settings.nightAbsentPay) : 20;
    duty.coverEmployeeId = cover.id;
    duty.coverEmployeeName = cover.name;
    duty.coverAmount = cleanNumber(body.coverAmount === undefined || body.coverAmount === '' ? fallback : body.coverAmount, { min: 0.01, label: 'El monto' });
  }

  function findEmployee(id) {
    const employee = db.users.find((item) => item.id === id && item.role === 'empleado');
    if (!employee) fail(404, 'No se encontró el empleado.');
    return employee;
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
    if (db.users.some((item) => item.username === username && item.id !== exceptId)) fail(400, 'Ese usuario ya existe.');
  }

  function productCategory(body) {
    if (body.kind === 'llanta') return 'Llantas';
    const category = cleanText(body.category, 40);
    if (body.kind === 'otra' && !category) fail(400, 'Escribe qué es el producto.');
    return category;
  }

  function productFromBody(body) {
    const name = cleanText(body.name, 80);
    if (!name) fail(400, 'Escribe el nombre del producto.');
    return {
      name,
      description: cleanText(body.description, 500),
      category: productCategory(body),
      price: cleanNumber(body.price, { min: 0, label: 'El precio' }),
      stock: cleanNumber(body.stock, { min: 0, max: 1000000, label: 'La existencia' }),
      minStock: cleanNumber(body.minStock, { min: 0, max: 1000000, label: 'El mínimo' }),
      note: cleanText(body.note, 200),
      image: cleanImage(body.image),
    };
  }

  function countExtra(value, label) {
    const raw = String(value ?? '0').trim();
    if (raw === '') return 0;
    if (!/^\d+$/.test(raw)) fail(400, `${label} no son válidos.`);
    const count = Number(raw);
    if (count > 30) fail(400, `${label} no son válidos.`);
    return count;
  }

  async function employeeFromBody(body, { creating, current }) {
    const name = cleanText(body.name, 60);
    if (!name) fail(400, 'Escribe el nombre del empleado.');
    const password = String(body.password || '');
    if (creating && password.length < 4) fail(400, 'La contraseña debe tener al menos 4 caracteres.');
    if (password && (password.length < 4 || password.length > 72)) fail(400, 'La contraseña debe tener al menos 4 caracteres.');
    let payMode = body.payMode === 'salario' || body.payMode === 'porcentaje' || body.payMode === 'otros' || body.payMode === 'otro' ? body.payMode : '';
    if (!payMode) {
      const markedPercent = isOn(body.payPercent);
      const markedSalary = isOn(body.paySalary);
      if (markedPercent === markedSalary) fail(400, 'Elige porcentaje, salario, que él te pague, u otros.');
      payMode = markedPercent ? 'porcentaje' : 'salario';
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
    if (payMode === 'otro' && otherNote.length < 2) fail(400, 'Escribe qué es ese pago.');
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
      passwordHash: password ? await hashPassword(password) : current.passwordHash,
      passwordSetAt: password ? new Date().toISOString() : (current && current.passwordSetAt) || '',
    };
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
    if (!Number.isFinite(count) || count < 1 || count > 30) fail(400, 'La cantidad de llantas tiene que ser un entero de 1 a 30.');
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
        if (stock < qty) fail(400, `No quedan suficientes ${product.name}. Hay ${stock}.`);
        return;
      }
      const item = (section?.items || []).find((entry) => entry.id === id);
      if (!item) fail(400, 'Elige la llanta.');
      const stock = countedStock(item);
      if (stock === null) return;
      if (stock < qty) fail(400, `No quedan suficientes ${item.name}. Hay ${stock}.`);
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
      if (!description) fail(400, 'Describe lo que se vendió.');
      const price = String(line.customPrice ?? '').trim() === ''
        ? 0
        : cleanNumber(line.customPrice, { min: 0, label: 'El valor del trabajo' });
      return { sectionId, title: `Otros · ${description}`, price, rim: '', description, itemId: '', qty: 1 };
    }
    const section = (catalog.sections || []).find((item) => item.id === sectionId);
    if (!section) fail(400, 'Elige una sección.');
    if (section.kind === 'rims') {
      const rim = String(line.rim || '');
      const extraOption = (section.extras || []).find((item) => item.id === rim);
      if (extraOption) return { sectionId, title: `${section.name} · ${extraOption.name}`, price: Number(extraOption.price) || 0, rim, description: '', itemId: '', qty: 1 };
      if ((section.rims || []).includes(rim)) return { sectionId, title: `${section.name} · Rin ${rim}`, price: Number(section.prices[rim]) || 0, rim, description: '', itemId: '', qty: 1 };
      fail(400, 'Elige el Rin.');
    }
    let item = (section.items || []).find((entry) => entry.id === String(line.itemId || ''));
    if (!item && sectionId === 'venta_llanta') {
      const product = tireProductById(String(line.itemId || ''));
      if (product) item = { id: product.id, name: product.name, price: product.price };
    }
    if (!item) fail(400, 'Elige la llanta.');
    const qty = lineUnits(line);
    const unit = Number(item.price) || 0;
    const title = qty > 1 ? `Venta de llanta · ${item.name} × ${qty}` : `Venta de llanta · ${item.name}`;
    return { sectionId, title, price: roundMoney(unit * qty), rim: '', description: '', itemId: item.id, qty };
  }

  function sheetRows(sales) {
    return sales.map((sale) => {
      const parts = String(sale.date || '').split('-').map(Number);
      const weekday = parts[0] && parts[1] && parts[2]
        ? ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'][new Date(parts[0], parts[1] - 1, parts[2]).getDay()]
        : '';
      return {
        id: sale.id,
        branch: sale.branch || 'Tumba Muerto',
        date: sale.date,
        weekday,
        time: sale.createdAt ? new Date(sale.createdAt).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' }) : '',
        employeeName: sale.employeeName || '',
        serviceName: sayRin(sale.serviceName || ''),
        rim: String(sale.rim || '').split(',').map((item) => item.trim()).filter(Boolean).map((item) => (
          /^\d+$/.test(item) ? `Rin ${item}` : (item === 'valvula' ? 'Válvulas' : '')
        )).filter(Boolean).join(', '),
        extraPatches: sale.extraPatches || 0,
        extraValves: sale.extraValves || 0,
        carModel: sale.carModel || '',
        description: sale.description || '',
        payment: (sale.payments || []).map((item) => `${PAY_LABEL[item.method] || item.method} ${item.amount}`).join(' + '),
        total: sale.total || 0,
        commissionAmount: sale.commissionAmount || 0,
        voided: Boolean(sale.voided),
        shift: sale.shift === 'noche' ? 'Noche' : (sale.shift === 'dia' ? 'Día' : ''),
        discount: sale.discount || 0,
        tip: sale.tip || 0,
      };
    });
  }

  async function pushSales(sales) {
    if (!sales.length) return true;
    try {
      const response = await nativeFetch(SHEET_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ sales: sheetRows(sales) }),
      });
      const text = await response.text();
      return response.ok && /"ok"\s*:\s*true/.test(text);
    } catch {
      return false;
    }
  }

  async function archiveOldSales() {
    const pending = db.sales.filter((sale) => !sale.sheetSynced);
    if (pending.length) {
      const ok = await pushSales(pending);
      if (!ok) return;
      pending.forEach((sale) => { sale.sheetSynced = true; });
    }
    const month = today().slice(0, 7);
    const kept = [];
    db.archivedPay ||= {};
    db.sales.forEach((sale) => {
      if (!sale.sheetSynced || String(sale.date || '').slice(0, 7) === month) {
        kept.push(sale);
        return;
      }
      if (!sale.voided) {
        const key = String(sale.date || '').slice(0, 7);
        const box = db.archivedPay[key] || { yappy: 0, efectivo: 0 };
        (sale.payments || []).forEach((pay) => {
          const method = pay.method === 'yape' ? 'yappy' : pay.method;
          if (method === 'yappy' || method === 'efectivo') box[method] = Math.round((box[method] + (Number(pay.amount) || 0)) * 100) / 100;
        });
        db.archivedPay[key] = box;
      }
    });
    db.sales = kept;
    try {
      const totals = await scriptCall({ action: 'totales' });
      if (totals && totals.ok && totals.months) {
        db.sheetMonths = totals.months;
        db.sheetDays = totals.days || {};
        alignRegisteredPay();
      }
    } catch { /* el mes sigue sumando con las ventas que quedan */ }
    await save();
  }

  async function handle(pathname, method, body) {
    if (!(method === 'POST' && pathname === '/api/login')) pullLatest();
    if (method === 'POST' && pathname === '/api/login') {
      const username = cleanText(body.username, 40).toLowerCase();
      const password = String(body.password || '');
      let user = (db.users || []).find((item) => String(item.username || '').toLowerCase() === username);
      if (user && user.active !== false && await verifyPassword(password, user.passwordHash)) {
        sessionStorage.setItem(SID_KEY, user.id);
        return payloadFor(user);
      }
      let remoteUser = null;
      try {
        const data = await scriptCall({ action: 'load' });
        const remoteUsers = data && data.ok && data.db && Array.isArray(data.db.users) ? data.db.users : [];
        remoteUser = remoteUsers.find((item) => String(item.username || '').toLowerCase() === username) || null;
        if (remoteUser && !user) {
          db.users.push(remoteUser);
          user = remoteUser;
        }
      } catch { /* este teléfono sigue con su copia */ }
      const remoteOk = Boolean(remoteUser && remoteUser.active !== false && await verifyPassword(password, remoteUser.passwordHash));
      if (!remoteOk || !user || user.active === false) fail(401, 'Usuario o contraseña incorrectos.');
      user.passwordHash = remoteUser.passwordHash;
      if (remoteUser.passwordSetAt) user.passwordSetAt = remoteUser.passwordSetAt;
      remember();
      sessionStorage.setItem(SID_KEY, user.id);
      return payloadFor(user);
    }

    if (method === 'POST' && pathname === '/api/logout') {
      sessionStorage.removeItem(SID_KEY);
      return { ok: true };
    }

    if (method === 'GET' && pathname === '/api/bootstrap') {
      try {
        // Espera la copia más reciente para que los totales no salgan de datos viejos.
        const [totals] = await Promise.all([
          scriptCall({ action: 'totales' }).catch(() => null),
          reconciling ? pushQueue : null,
        ]);
        if (totals && totals.ok && totals.months) {
          db.sheetMonths = totals.months;
          db.sheetDays = totals.days || {};
          alignRegisteredPay();
          remember();
        }
      } catch { /* la hoja no contestó; se queda lo último */ }
      archiveOldSales().catch(() => {});
      return payloadFor(requireUser());
    }

    if (method === 'PUT' && pathname === '/api/me') {
      const user = requireUser();
      const name = cleanText(body.name, 60);
      const username = cleanUsername(body.username);
      if (!name) fail(400, 'Escribe tu nombre.');
      uniqueUsername(username, user.id);
      user.name = name;
      user.username = username;
      await save();
      return payloadFor(user);
    }

    if (method === 'POST' && pathname === '/api/me/password') {
      const user = requireUser();
      const next = String(body.newPassword || '');
      if (!(await verifyPassword(String(body.currentPassword || ''), user.passwordHash))) fail(400, 'La contraseña actual no coincide.');
      if (next.length < 4 || next.length > 72) fail(400, 'La nueva contraseña debe tener al menos 4 caracteres.');
      user.passwordHash = await hashPassword(next);
      await save();
      return { ok: true };
    }

    if (method === 'PUT' && pathname === '/api/settings') {
      const user = requireUser();
      if (Array.isArray(body.tires)) {
        replaceTires(body.tires);
        await save();
        return payloadFor(user);
      }
      if (user.role !== 'gerente') fail(403, 'No tienes permiso para esto.');
      if ('businessName' in body) db.settings.businessName = cleanText(body.businessName, 60) || 'Mi negocio';
      if ('currency' in body) {
        if (!CURRENCIES.has(body.currency)) fail(400, 'Esa moneda no está disponible.');
        db.settings.currency = body.currency;
      }
      if ('demo' in body) db.settings.demo = Boolean(body.demo);
      if (body.catalog) db.settings.catalog = catalogFromBody(body.catalog);
      if ('nightAbsentPay' in body) db.settings.nightAbsentPay = cleanNumber(body.nightAbsentPay, { min: 0.01, label: 'El monto' });
      await save();
      return payloadFor(user);
    }

    if (method === 'POST' && pathname === '/api/demo/clear') {
      const user = requireUser('gerente');
      db.users = db.users.filter((item) => !item.demo);
      db.products = db.products.filter((item) => !item.demo);
      db.sales = db.sales.filter((item) => !item.demo);
      db.payments = db.payments.filter((item) => !item.demo);
      db.movements = db.movements.filter((item) => !item.demo);
      db.settings.demo = false;
      await save();
      return payloadFor(user);
    }

    if (method === 'POST' && pathname === '/api/products') {
      const user = requireUser();
      const product = productFromBody(body);
      product.id = uid('prd');
      product.demo = false;
      touchProduct(product, user);
      db.products.push(product);
      addMovement({ type: 'alta', productId: product.id, productName: product.name, userId: user.id, userName: user.name, previous: 0, next: product.stock, quantity: product.stock, note: product.note || '' });
      await save();
      return payloadFor(user);
    }

    const productStock = pathname.match(/^\/api\/products\/([^/]+)\/stock$/);
    if (method === 'PUT' && productStock) {
      const user = requireUser();
      const product = db.products.find((item) => item.id === decodeURIComponent(productStock[1]));
      if (!product) fail(404, 'Ese producto ya no está en el inventario.');
      let stock;
      if (body.delta !== undefined && body.delta !== null && body.delta !== '') {
        const delta = cleanNumber(body.delta, { min: -1000000, max: 1000000, label: 'El cambio' });
        stock = roundMoney(product.stock + delta);
        if (stock < 0) fail(400, 'No hay existencias para quitar.');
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
        addMovement({ type: 'ajuste', productId: product.id, productName: product.name, userId: user.id, userName: user.name, previous, next: stock, quantity: stock, note: body.updateNote ? product.note : '' });
      }
      await save();
      return payloadFor(user);
    }

    const productId = pathname.match(/^\/api\/products\/([^/]+)$/);
    if (productId && (method === 'PUT' || method === 'DELETE')) {
      const user = requireUser();
      const id = decodeURIComponent(productId[1]);
      const index = db.products.findIndex((item) => item.id === id);
      if (index < 0) fail(404, 'Ese producto ya no está en el inventario.');
      if (method === 'DELETE') {
        const [removed] = db.products.splice(index, 1);
        addMovement({ type: 'baja', productId: removed.id, productName: removed.name, userId: user.id, userName: user.name, previous: removed.stock, next: 0, quantity: 0, note: '' });
      } else {
        const previous = db.products[index];
        const next = productFromBody(body);
        next.id = previous.id;
        next.demo = false;
        touchProduct(next, user);
        db.products[index] = next;
        addMovement({ type: previous.stock !== next.stock ? 'ajuste' : 'edicion', productId: next.id, productName: next.name, userId: user.id, userName: user.name, previous: previous.stock, next: next.stock, quantity: next.stock, note: next.note || '' });
      }
      await save();
      return payloadFor(user);
    }

    if (method === 'POST' && pathname === '/api/employees') {
      const user = requireUser('gerente');
      const employee = await employeeFromBody(body, { creating: true });
      uniqueUsername(employee.username);
      employee.id = uid('usr');
      employee.role = 'empleado';
      employee.demo = false;
      employee.createdAt = new Date().toISOString();
      db.users.push(employee);
      const saved = await save();
      if (saved === false) {
        db.users = db.users.filter((item) => item.id !== employee.id);
        remember();
        fail(400, 'No se pudo guardar la cuenta. Inténtalo de nuevo.');
      }
      return payloadFor(user);
    }

    const employeeId = pathname.match(/^\/api\/employees\/([^/]+)$/);
    if (method === 'DELETE' && employeeId) {
      const user = requireUser('gerente');
      const employee = findEmployee(decodeURIComponent(employeeId[1]));
      db.deletedUsers ||= [];
      if (!db.deletedUsers.some((item) => item.id === employee.id)) db.deletedUsers.push({ id: employee.id, username: employee.username });
      db.users = db.users.filter((item) => item.id !== employee.id);
      await save();
      return payloadFor(user);
    }

    if (method === 'PUT' && employeeId) {
      const user = requireUser('gerente');
      const employee = findEmployee(decodeURIComponent(employeeId[1]));
      const next = await employeeFromBody(body, { creating: false, current: employee });
      uniqueUsername(next.username, employee.id);
      Object.assign(employee, {
        name: next.name,
        username: next.username,
        payMode: next.payMode,
        payPercent: next.payPercent,
        paySalary: next.paySalary,
        payAbsent: next.payAbsent,
        absentPay: next.absentPay,
        dailySalary: next.dailySalary,
        otherAmount: next.otherAmount,
        otherNote: next.otherNote,
        otherPay: next.otherPay,
        commissionPercent: next.commissionPercent,
        hourlyRate: next.hourlyRate,
        active: next.active,
        passwordHash: next.passwordHash,
        passwordSetAt: next.passwordSetAt,
      });
      const saved = await save();
      if (saved === false) fail(400, 'No se pudo guardar la cuenta. Inténtalo de nuevo.');
      return payloadFor(user);
    }

    if (method === 'POST' && pathname === '/api/sales') {
      const run = pushQueue.then(async () => {
      const user = requireUser();
      const employee = findEmployee(body.employeeId || (user.role === 'empleado' ? user.id : ''));
      if (employee.active === false) fail(400, 'Ese empleado está inactivo.');
      const carModel = cleanText(body.carModel, 80);
      if (!carModel) fail(400, 'Escribe el modelo del carro.');
      const shift = body.shift === 'noche' ? 'noche' : body.shift === 'dia' ? 'dia' : '';
      if (!shift) fail(400, 'Elige el turno del día o de la noche.');
      const incoming = Array.isArray(body.lines) && body.lines.length
        ? body.lines
        : [{ sectionId: body.sectionId, rim: body.rim, itemId: body.itemId, customPrice: body.customPrice, description: body.description }];
      if (incoming.length > 8) fail(400, 'En un mismo carro se pueden anotar hasta 8 servicios.');
      const catalog = normalizeCatalog(db.settings.catalog);
      const resolved = incoming.map((line) => linePrice(catalog, line));
      if (resolved.some((line) => line.sectionId !== 'otros' && !(line.price > 0))) fail(400, 'Esa opción todavía no tiene precio.');
      const extraPatches = countExtra(body.extraPatches, 'Los parches');
      const extraValves = countExtra(body.extraValves, 'Las válvulas');
      const bits = [];
      if (extraPatches > 0) bits.push(`${extraPatches} parche${extraPatches === 1 ? '' : 's'}`);
      if (extraValves > 0) bits.push(`${extraValves} válvula${extraValves === 1 ? '' : 's'}`);
      const subtotal = roundMoney(resolved.reduce((sum, line) => sum + line.price, 0) + extraPatches * PATCH_EXTRA + extraValves * VALVE_EXTRA);
      const discount = String(body.discount ?? '').trim() === '' ? 0 : cleanNumber(body.discount, { min: 0, label: 'El descuento' });
      if (discount - subtotal > 0.009) fail(400, 'El descuento no puede pasar el precio del servicio.');
      const tip = String(body.tip ?? '').trim() === '' ? 0 : cleanNumber(body.tip, { min: 0, label: 'La propina' });
      let charged = roundMoney(subtotal - discount);
      const methods = new Set(['yappy', 'efectivo', 'transferencia']);
      const payments = Array.isArray(body.payments) ? body.payments : [];
      if (charged > 0 && (payments.length < 1 || payments.length > 2)) fail(400, 'Elige uno o dos métodos de pago.');
      if (charged === 0 && payments.length > 2) fail(400, 'Elige uno o dos métodos de pago.');
      const cleanPayments = payments.map((item) => {
        const methodName = payMethod(item.method);
        if (!methods.has(methodName)) fail(400, 'Ese método de pago no está disponible.');
        return { method: methodName, amount: cleanNumber(item.amount, { min: 0.01, label: 'El monto' }) };
      });
      if (new Set(cleanPayments.map((item) => item.method)).size !== cleanPayments.length) fail(400, 'No repitas el mismo método de pago.');
      const paid = roundMoney(cleanPayments.reduce((sum, item) => sum + item.amount, 0));
      if (charged > 0 && Math.abs(paid - charged) > 0.009) fail(400, 'Los montos deben sumar el precio del servicio, ya con el descuento.');
      if (charged === 0 && paid > 0) {
        const unpriced = resolved.find((line) => line.sectionId === 'otros' && !(line.price > 0));
        if (subtotal > 0 || !unpriced) fail(400, 'El descuento dejó el servicio en cero. Quita el pago o baja el descuento.');
        unpriced.price = paid;
        charged = paid;
      }
      const total = charged;
      const payMode = earnsPercent(employee) ? 'porcentaje' : (employee.payMode === 'otros' ? 'otros' : 'salario');
      const percent = payMode === 'porcentaje' ? Number(employee.commissionPercent) || 0 : 0;
      const tireAmount = tireMerchandise(resolved);
      const commissionBase = payMode === 'porcentaje' ? roundMoney(Math.max(0, total - tireAmount)) : 0;
      let serviceName = resolved.map((line) => line.title).join(' + ');
      let description = resolved.map((line) => line.description).filter(Boolean).join('. ');
      if (bits.length) {
        serviceName = `${serviceName} · ${bits.join(' · ')}`;
        description = [description, bits.join(', ')].filter(Boolean).join('. ');
      }
      description = [description, discount ? `Descuento ${discount}` : '', tip ? `Propina ${tip}` : '', tireAmount > 0 && payMode === 'porcentaje' ? 'La llanta queda aparte del porcentaje' : ''].filter(Boolean).join('. ');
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
        branch: SUCURSAL,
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
      addMovement({ type: 'venta', productId: '', productName: serviceName, userId: user.id, userName: user.name, previous: 0, next: 0, quantity: 1, note: carModel });
      remember();
      try { localStorage.setItem(DIRTY_KEY, '1'); } catch { /* sigue en memoria */ }
      await pushShared();
      if (!db.sales.some((item) => item.id === sale.id)) db.sales.push(sale);
      let sheetSaved = false;
      const pending = db.sales.filter((item) => !item.sheetSynced);
      const accepted = await pushSales(pending);
      if (accepted) {
        pending.forEach((item) => { item.sheetSynced = true; });
        try {
          const totals = await scriptCall({ action: 'totales' });
          if (totals && totals.ok && totals.months) {
            db.sheetMonths = totals.months;
            db.sheetDays = totals.days || {};
            alignRegisteredPay();
          }
        } catch { /* la hoja guardó la venta; el total se actualiza al abrir de nuevo */ }
        remember();
        await pushShared();
        sheetSaved = true;
      }
      const data = payloadFor(user);
      data.sheetSaved = sheetSaved;
      return data;
      });
      pushQueue = run.catch(() => {});
      return run;
    }

    const deleteSale = pathname.match(/^\/api\/sales\/([^/]+)$/);
    if (method === 'DELETE' && deleteSale) {
      const user = requireUser();
      const sale = db.sales.find((item) => item.id === decodeURIComponent(deleteSale[1]));
      if (!sale) fail(404, 'No se encontró esa venta.');
      if (user.role !== 'gerente' && sale.employeeId !== user.id) fail(403, 'No tienes permiso para esto.');
      restoreTireStock(sale);
      db.sales = db.sales.filter((item) => item.id !== sale.id);
      await save();
      return payloadFor(user);
    }

    const voidSale = pathname.match(/^\/api\/sales\/([^/]+)\/void$/);
    if (method === 'POST' && voidSale) {
      const user = requireUser();
      const sale = db.sales.find((item) => item.id === decodeURIComponent(voidSale[1]));
      if (!sale || sale.voided) fail(404, 'No se encontró esa venta.');
      if (user.role !== 'gerente' && !(sale.employeeId === user.id && sale.date === today())) fail(403, 'Solo puedes anular una venta tuya del día.');
      restoreTireStock(sale);
      sale.voided = true;
      await save();
      return payloadFor(user);
    }

    if (method === 'POST' && pathname === '/api/payments') {
      const user = requireUser('gerente');
      const employee = findEmployee(body.employeeId);
      db.payments.push({
        id: uid('pag'),
        employeeId: employee.id,
        amount: cleanNumber(body.amount, { min: 0.01, label: 'El pago' }),
        date: cleanDate(body.date || today()),
        notes: cleanText(body.notes, 200),
        createdAt: new Date().toISOString(),
        demo: false,
      });
      await save();
      return payloadFor(user);
    }

    const paymentId = pathname.match(/^\/api\/payments\/([^/]+)$/);
    if (method === 'DELETE' && paymentId) {
      requireUser('gerente');
      const id = decodeURIComponent(paymentId[1]);
      if (!db.payments.some((item) => item.id === id)) fail(404, 'No se encontró ese pago.');
      db.payments = db.payments.filter((item) => item.id !== id);
      await save();
      return payloadFor(requireUser('gerente'));
    }

    if (method === 'POST' && pathname === '/api/night-duties') {
      requireUser('gerente');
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
        db.nightDuties.push({
          id: uid('noc'),
          employeeId: employee.id,
          employeeName: employee.name,
          date,
          quota,
          salary,
          note: cleanText(body.note, 200),
          createdAt: new Date().toISOString(),
        });
      }
      await save();
      return payloadFor(requireUser('gerente'));
    }

    const nightDuty = pathname.match(/^\/api\/night-duties\/([^/]+)$/);
    if (nightDuty && (method === 'PUT' || method === 'DELETE')) {
      const user = requireUser();
      db.nightDuties ||= [];
      const duty = db.nightDuties.find((item) => item.id === decodeURIComponent(nightDuty[1]));
      if (!duty) fail(404, 'No se encontró esa noche.');
      if (method === 'DELETE') {
        if (user.role !== 'gerente') fail(403, 'No tienes permiso para esto.');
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
        fail(403, 'No tienes permiso para esto.');
      }
      await save();
      return payloadFor(user);
    }

    fail(404, 'No se encontró lo que buscabas.');
  }

  let ready = null;
  let turn = Promise.resolve();

  window.fetch = function (input, init) {
    const raw = typeof input === 'string' ? input : String(input && input.url || '');
    let pathname = raw;
    try { pathname = new URL(raw, location.origin).pathname; } catch { /* ruta relativa */ }
    if (!pathname.startsWith('/api/')) return nativeFetch(input, init);
    const method = (init && init.method) || 'GET';
    let body = {};
    if (init && init.body) {
      try { body = JSON.parse(init.body); } catch { body = {}; }
    }
    const job = turn.then(async () => {
      ready ||= load();
      await ready;
      return handle(pathname, method, body);
    });
    turn = job.catch(() => {});
    return job.then((data) => new Response(JSON.stringify(data), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })).catch((error) => new Response(JSON.stringify({ error: error.message || 'No se pudo completar.' }), {
      status: error.status || 500,
      headers: { 'Content-Type': 'application/json' },
    }));
  };
})();
