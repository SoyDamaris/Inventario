document.addEventListener('wheel', (event) => {
  if (event.ctrlKey) event.preventDefault();
}, { passive: false });
document.addEventListener('keydown', (event) => {
  if (!(event.ctrlKey || event.metaKey)) return;
  if (event.key === '+' || event.key === '-' || event.key === '=' || event.key === '_' || event.key === '0') event.preventDefault();
});
function blockPinch(event) {
  if (event.touches && event.touches.length > 1) event.preventDefault();
  if (event.scale && event.scale !== 1) event.preventDefault();
}
document.addEventListener('touchstart', blockPinch, { passive: false });
document.addEventListener('touchmove', blockPinch, { passive: false });
['gesturestart', 'gesturechange', 'gestureend'].forEach((name) => {
  document.addEventListener(name, (event) => event.preventDefault(), { passive: false });
});

const state = {
  booting: true,
  user: null,
  settings: { businessName: 'Mi negocio', currency: 'COP', demo: false },
  products: [],
  employees: [],
  shifts: [],
  nightDuties: [],
  sales: [],
  payments: [],
  movements: [],
  view: 'inicio',
  filter: 'todos',
  category: 'todas',
  sort: 'categoria',
  query: '',
  day: todayISO(),
  openEmployee: null,
  expandedId: null,
  modal: null,
  saleDraft: { lines: [], extraPatches: '0', extraValves: '0', carModel: '', shift: 'dia', discount: '', tip: '', methods: [], amounts: { yappy: '', efectivo: '', transferencia: '' }, employeeId: '' },
  catalogDraft: null,
  loginUser: '',
  loginError: '',
};

let draftImage = '';
let toastTimer = 0;

function todayISO() {
  const d = new Date();
  const z = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
}

function sayRin(value) {
  return String(value ?? '')
    .replace(/rims/gi, (word) => (word[0] === 'r' ? 'rines' : 'Rines'))
    .replace(/rim(?=\d|\b)/gi, (word) => (word[0] === 'r' ? 'rin' : 'Rin'));
}

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[char]));
}

function parseQty(value) {
  return Number(String(value ?? '').trim().replace(/\s/g, '').replace(',', '.'));
}

function roundMoney(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

function money(n) {
  const currency = state.settings.currency || 'COP';
  const value = Number(n) || 0;
  const whole = currency === 'COP' || currency === 'CLP';
  const hasCents = Math.abs(value - Math.round(value)) > 0.001;
  const digits = whole && !hasCents ? 0 : 2;
  try {
    return new Intl.NumberFormat('es-CO', {
      style: 'currency',
      currency,
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    }).format(value);
  } catch {
    return `$ ${value.toFixed(digits)}`;
  }
}

function qty(n) {
  return new Intl.NumberFormat('es-CO', { maximumFractionDigits: 2 }).format(Number(n) || 0);
}

function hoursLabel(n) {
  return `${qty(n)} h`;
}

function percentLabel(n) {
  return `${qty(n)}%`;
}

function formatDate(value) {
  const [y, m, d] = String(value || '').slice(0, 10).split('-');
  if (!y || !m || !d) return '';
  return `${d}/${m}/${y}`;
}

function formatWhen(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('es', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
}

function monthName(value) {
  if (value === 'all') return 'Todo el historial';
  const [y, m] = String(value).split('-');
  const label = new Date(Number(y), Number(m) - 1, 1).toLocaleDateString('es', { month: 'long', year: 'numeric' });
  return label.charAt(0).toUpperCase() + label.slice(1);
}

function monthOptions() {
  const now = new Date();
  const options = [];
  for (let i = 0; i < 8; i += 1) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const value = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    options.push({ value, label: monthName(value) });
  }
  options.push({ value: 'all', label: 'Todo el historial' });
  return options;
}

function initials(name) {
  const skip = new Set(['de', 'del', 'la', 'el', 'los', 'las', 'y', 'e', 'en', 'con', 'para', 'por', 'un', 'una', 'kg', 'g', 'gr', 'ml', 'l', 'lt', 'und', 'oz', 'lb']);
  const parts = String(name || '?').trim().split(/\s+/).filter((part) => (
    /\p{L}/u.test(part[0] || '') && !skip.has(part.toLowerCase())
  ));
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return (parts[0] || '?').slice(0, 2).toUpperCase();
}

function tint(name) {
  let hue = 0;
  for (const char of String(name || 'N')) hue = (hue * 31 + char.charCodeAt(0)) % 360;
  return `hsl(${hue} 32% 32%)`;
}

function safeImage(src) {
  if (typeof src !== 'string') return '';
  return /^data:image\/(png|jpeg|jpg|webp|gif);base64,[a-z0-9+/=\r\n]+$/i.test(src) ? src : '';
}

function statusOf(product) {
  if (Number(product.stock) <= 0) return { key: 'agotado', label: 'Agotado', rank: 0 };
  if (Number(product.stock) <= Number(product.minStock)) return { key: 'bajo', label: 'Queda poco', rank: 1 };
  return { key: 'ok', label: 'Disponible', rank: 2 };
}

function icon(name) {
  const paths = {
    home: '<path d="M4 11.5 12 4l8 7.5"/><path d="M6.5 10.5V20h11V10.5"/>',
    box: '<path d="M3 8l9-4 9 4-9 4-9-4Z"/><path d="M3 8v8l9 4 9-4V8"/><path d="M12 12v8"/>',
    users: '<path d="M9 12a3 3 0 1 0-3-3 3 3 0 0 0 3 3Z"/><path d="M3.5 19a5.5 5.5 0 0 1 11 0"/><path d="M16 11.5a2.5 2.5 0 1 0-2-4"/><path d="M16.5 14.2A5 5 0 0 1 21 19"/>',
    card: '<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M3 10h18"/>',
    clock: '<circle cx="12" cy="12" r="8"/><path d="M12 8v5l3 2"/>',
    coin: '<circle cx="12" cy="12" r="8"/><path d="M12 7.5v9"/><path d="M9.5 9.5c.8-1 4.2-1.2 4.2.8s-4.4.9-4.4 2.6 3.8 1.5 4.6.8"/>',
    receipt: '<path d="M6 3h12v18l-2-1.5L14 21l-2-1.5L10 21l-2-1.5L6 21Z"/><path d="M9 8h6M9 12h6"/>',
  };
  return `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${paths[name] || ''}</svg>`;
}

function photo(product, size) {
  const src = safeImage(product.image);
  const style = src ? '' : ` style="background:${tint(product.name)}"`;
  const inner = src ? `<img alt="${esc(sayRin(product.name))}" src="${src}">` : `<span>${esc(initials(sayRin(product.name)))}</span>`;
  return `<div class="photo ${size || ''}"${style}>${inner}</div>`;
}

function payFlags(emp) {
  if (!emp) return { percent: false, salary: false, other: false, custom: false, absent: false };
  if (emp.payMode === 'otro') return { percent: false, salary: false, other: false, custom: true, absent: false };
  if (emp.payMode === 'otros') return { percent: false, salary: false, other: true, custom: false, absent: false };
  if (emp.payPercent === true || emp.payPercent === false || emp.paySalary === true || emp.paySalary === false || emp.payAbsent === true) {
    return { percent: emp.payPercent === true, salary: emp.paySalary === true, other: false, custom: false, absent: emp.payAbsent === true };
  }
  return {
    percent: emp.payMode !== 'salario' && emp.payMode !== 'ausente' && emp.payMode !== 'otros' && emp.payMode !== 'otro',
    salary: emp.payMode === 'salario',
    other: false,
    custom: false,
    absent: false,
  };
}

function payModeOf(emp) {
  const flags = payFlags(emp);
  if (flags.custom) return 'otro';
  if (flags.other) return 'otros';
  if (flags.percent && flags.salary) return 'ambos';
  if (flags.salary) return 'salario';
  if (flags.percent) return 'porcentaje';
  return 'ausente';
}

function payLabel(emp) {
  const flags = payFlags(emp);
  if (flags.custom) return `${emp.otherNote || 'Otros'} · ${money(emp.otherPay || 0)} por día`;
  if (flags.other) return `Él paga ${money(emp.otherAmount || 0)} al negocio por día`;
  const parts = [];
  if (flags.percent) parts.push(`${percentLabel(emp.commissionPercent)} de las ventas`);
  if (flags.salary) parts.push(`Salario ${money(emp.dailySalary || 0)} por día`);
  return parts.join(' · ') || 'Sin forma de pago';
}

function tireAmountOf(sale) {
  if (sale && sale.tireAmount !== undefined && sale.tireAmount !== null && sale.tireAmount !== '') return roundMoney(Number(sale.tireAmount) || 0);
  return roundMoney((sale?.lines || []).reduce((sum, line) => sum + (line.sectionId === 'venta_llanta' ? Number(line.price) || 0 : 0), 0));
}

function tireAside(sale) {
  const amount = tireAmountOf(sale);
  if (!(amount > 0) || sale.payMode === 'salario' || sale.voided) return '';
  return ` <small>Llanta ${money(amount)} aparte</small>`;
}

function sumEmployee(emp, day) {
  const inDay = (date) => day === 'all' || String(date || '') === day;
  const allSales = state.sales.filter((item) => item.employeeId === emp.id && inDay(item.date));
  const sales = allSales.filter((item) => !item.voided);
  const payments = state.payments.filter((item) => item.employeeId === emp.id && inDay(item.date));
  const salesTotal = roundMoney(sales.reduce((total, item) => total + Number(item.total), 0));
  const paid = roundMoney(payments.reduce((total, item) => total + Number(item.amount), 0));
  const tips = roundMoney(sales.reduce((total, item) => total + (Number(item.tip) || 0), 0));
  const tires = roundMoney(sales.reduce((total, item) => total + tireAmountOf(item), 0));
  const cover = coverPayOf(emp.id, day);
  const nightSalary = nightSalaryOf(emp.id, day);
  const flags = payFlags(emp);
  const mode = payModeOf(emp);
  let earned = 0;
  let commission = 0;
  let salary = 0;
  let other = 0;
  let custom = 0;
  if (flags.salary) {
    const dates = new Set(sales.map((item) => item.date));
    if (day === 'all') dates.add(todayISO());
    salary = roundMoney((day === 'all' ? dates.size : 1) * Number(emp.dailySalary || 0));
    earned += salary;
  }
  if (flags.custom) {
    const dates = new Set(sales.map((item) => item.date));
    if (day === 'all') dates.add(todayISO());
    custom = roundMoney((day === 'all' ? dates.size : 1) * Number(emp.otherPay || 0));
    earned += custom;
  }
  if (flags.other) {
    const dates = new Set(sales.map((item) => item.date));
    if (day === 'all') dates.add(todayISO());
    other = roundMoney((day === 'all' ? dates.size : 1) * Number(emp.otherAmount || 0));
  }
  if (flags.percent) {
    commission = roundMoney(sales.reduce((total, item) => total + Number(item.commissionAmount || 0), 0));
    earned += commission;
  }
  const base = roundMoney(earned);
  earned = roundMoney(base + tips + cover + nightSalary);
  return {
    salesTotal, commission, tips, tires, cover, salary, other, custom, nightSalary, paid, earned, base, mode,
    owed: roundMoney(earned - paid),
    sales, allSales, payments,
  };
}

function totalOwed() {
  return state.employees.reduce((total, emp) => total + Math.max(0, sumEmployee(emp, 'all').owed), 0);
}

function owedText(owed) {
  if (owed < -0.004) return `Pagado de más ${money(Math.abs(owed))}`;
  return `Por pagar ${money(Math.max(0, owed))}`;
}

function movementText(item) {
  const who = esc(item.userName || 'Alguien');
  const name = esc(sayRin(item.productName || 'un producto'));
  if (item.type === 'venta') return `${who} vendió ${qty(item.quantity)} de ${name}`;
  if (item.type === 'ajuste') {
    const note = item.note ? ` ${esc(sayRin(item.note))}` : '';
    return `${who} ajustó ${name}: ${qty(item.previous)} → ${qty(item.next)}.${note}`;
  }
  if (item.type === 'alta') return `${who} agregó ${name}`;
  if (item.type === 'baja') return `${who} quitó ${name} del inventario`;
  if (item.type === 'anulacion') return `${who} anuló una venta de ${name}`;
  return `${who} actualizó ${name}`;
}

function fold(value) {
  return String(value || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

function categoryName(product) {
  return sayRin(String(product.category || '').trim()) || 'Sin categoría';
}

function compareName(a, b) {
  return a.name.localeCompare(b.name, 'es', { sensitivity: 'base' });
}

function matchingProducts() {
  const q = fold(state.query.trim());
  return state.products.filter((product) => {
    if (state.filter !== 'todos' && statusOf(product).key !== state.filter) return false;
    if (state.category !== 'todas' && categoryName(product) !== state.category) return false;
    if (!q) return true;
    return fold(`${product.name} ${product.description} ${product.category} ${product.note}`).includes(q);
  });
}

function productGroups(products) {
  if (state.sort === 'nombre') {
    return [{ title: 'De la A a la Z', items: [...products].sort(compareName) }];
  }
  if (state.sort === 'estado') {
    return [
      ['agotado', 'Agotados'],
      ['bajo', 'Queda poco'],
      ['ok', 'Disponibles'],
    ].map(([key, title]) => ({
      title,
      items: products.filter((product) => statusOf(product).key === key).sort(compareName),
    })).filter((group) => group.items.length);
  }
  const titles = [...new Set(products.map(categoryName))].sort((a, b) => {
    if (a === 'Sin categoría') return 1;
    if (b === 'Sin categoría') return -1;
    return a.localeCompare(b, 'es', { sensitivity: 'base' });
  });
  return titles.map((title) => ({
    title,
    items: products.filter((product) => categoryName(product) === title).sort(compareName),
  }));
}

function allowedViews() {
  return state.user.role === 'gerente'
    ? [['inicio', 'Inicio', 'home'], ['inventario', 'Inventario', 'box'], ['ventas', 'Registro de ventas', 'receipt'], ['noche', 'Noche', 'clock'], ['equipo', 'Equipo y pagos', 'users'], ['cuentas', 'Cuentas', 'card']]
    : [['inventario', 'Inventario', 'box'], ['ventas', 'Registro de ventas', 'receipt'], ['noche', 'Noche', 'clock'], ['comisiones', 'Mis comisiones', 'coin']];
}

function currentView() {
  const views = allowedViews().map(([id]) => id);
  return views.includes(state.view) ? state.view : views[0];
}

function pageTitle() {
  const found = allowedViews().find(([id]) => id === currentView());
  return found ? found[1] : 'Inventario';
}

async function api(path, options = {}) {
  let response;
  try {
    response = await fetch(path, {
      method: options.method || 'GET',
      headers: options.body ? { 'Content-Type': 'application/json' } : undefined,
      body: options.body ? JSON.stringify(options.body) : undefined,
      credentials: 'same-origin',
    });
  } catch {
    const error = new Error('No se pudo conectar. Abre el inventario con iniciar.bat y recarga la página.');
    error.status = 0;
    throw error;
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error || 'No se pudo completar.');
    error.status = response.status;
    throw error;
  }
  return data;
}

// Una venta de "Otros" sin valor, pero con pago anotado, vale lo que se cobró.
function withPaidTotal(sale) {
  if (!sale || Number(sale.total) > 0 || Number(sale.discount) > 0) return sale;
  const paid = roundMoney((sale.payments || []).reduce((sum, pay) => sum + (Number(pay && pay.amount) || 0), 0));
  if (!(paid > 0)) return sale;
  const fixed = { ...sale, total: paid, unitPrice: paid };
  if (sale.payMode === 'porcentaje') {
    fixed.commissionBase = roundMoney(Math.max(0, paid - tireAmountOf(sale)));
    fixed.commissionAmount = roundMoney(fixed.commissionBase * (Number(sale.commissionPercent) || 0) / 100);
  }
  return fixed;
}

function apply(data) {
  state.user = data.user;
  state.settings = data.settings;
  state.products = data.products || [];
  state.employees = data.employees || [];
  state.shifts = data.shifts || [];
  state.nightDuties = data.nightDuties || [];
  state.sales = (data.sales || []).map(withPaidTotal);
  state.payments = data.payments || [];
  state.movements = data.movements || [];
  state.sheetMonths = data.sheetMonths || {};
  state.sheetDays = data.sheetDays || {};
  state.archivedPay = data.archivedPay || {};
  state.catalogDraft = null;
}

function resetSession() {
  state.user = null;
  state.products = [];
  state.employees = [];
  state.shifts = [];
  state.nightDuties = [];
  state.sales = [];
  state.payments = [];
  state.movements = [];
  state.modal = null;
}

async function refresh() {
  apply(await api('/api/bootstrap'));
  state.modal = null;
  render();
}

function showToast(text, kind = 'ok') {
  state.toast = { text, kind };
  document.querySelector('.toast')?.remove();
  document.body.insertAdjacentHTML('beforeend', `<div class="toast ${kind === 'err' ? 'err' : ''}" role="status">${esc(text)}</div>`);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => document.querySelector('.toast')?.remove(), 3400);
}

function handleError(error) {
  if (error.status === 401 && state.user) {
    resetSession();
    render();
  }
  const formError = document.querySelector('[data-form-error]');
  if (formError && state.modal) {
    formError.hidden = false;
    formError.textContent = error.message;
  }
  showToast(error.message || 'Ocurrió un error', 'err');
}

function loginView() {
  return `<section class="login">
    <div class="login-hero">
      <div>
        <span class="logo-plate"><img class="logo logo-hero" src="logo.png" alt="GO Services"></span>
        <p class="kicker">GO Services</p>
        <h1>Inventario claro para la gerencia y el equipo.</h1>
        <p>Tú ves lo que hay, lo que se acabó y la comisión. Tus empleados actualizan las existencias desde su propia entrada.</p>
        <ul class="points">
          <li>Productos con foto, descripción y estado: disponible, queda poco o agotado.</li>
          <li>Una pantalla de gerencia y otra de empleados.</li>
          <li>Cada empleado se paga con un porcentaje, con un salario por día, o de otra forma.</li>
        </ul>
      </div>
    </div>
    <div class="login-panel">
      <form class="login-card" data-action="login">
        <p class="kicker">Entrada</p>
        <h2>Iniciar sesión</h2>
        <p class="muted">La cuenta decide si entras como gerencia o como empleado.</p>
        ${selectorSucursal()}
        <label class="field"><span>Usuario</span><input id="username" name="username" autocomplete="username" value="${esc(state.loginUser)}" required></label>
        <label class="field"><span>Contraseña</span>
          <span class="secret"><input id="login-password" name="password" type="password" autocomplete="current-password" required><button class="btn ghost small" type="button" data-action="toggle-password">Ver</button></span>
        </label>
        ${state.loginError ? `<p class="form-error">${esc(state.loginError)}</p>` : ''}
        <button class="btn" type="submit">Entrar</button>
      </form>
    </div>
  </section>`;
}

function shell() {
  const nav = allowedViews().map(([id, label, glyph]) => (
    `<button type="button" class="${currentView() === id ? 'on' : ''}" data-action="go" data-view="${id}">${icon(glyph)}${label}</button>`
  )).join('');
  return `<div class="app">
    <aside class="sidebar">
      <div class="brand"><span class="logo-plate"><img class="logo" src="logo.png" alt="GO Services"></span><span><strong>${esc(state.settings.businessName)}</strong><small>${state.user.role === 'gerente' ? 'Gerencia' : 'Empleado'} · ${sucursal}</small></span></div>
      <nav class="nav">${nav}</nav>
      <div class="sidefoot">
        <div><strong>${esc(state.user.name)}</strong><small>@${esc(state.user.username)}</small></div>
        <button class="btn ghost small" type="button" data-action="my-account">Mi cuenta</button>
        <button class="btn ghost small" type="button" data-action="logout">Cerrar sesión</button>
      </div>
    </aside>
    <section class="main">
      <header class="topbar">
        <div>
          <p class="kicker">${state.user.role === 'gerente' ? 'Gerencia' : 'Empleado'}</p>
          <h1>${esc(pageTitle())}</h1>
        </div>
        ${currentView() === 'inventario' ? `<input id="search" class="search" placeholder="Buscar por nombre, categoría o nota" value="${esc(state.query)}">` : ''}
      </header>
      <div class="content">${content()}</div>
    </section>
    ${modalHtml()}
  </div>`;
}

function content() {
  const view = currentView();
  if (view === 'inicio') return homeManager();
  if (view === 'inventario') return inventory();
  if (view === 'ventas') return salesRegister();
  if (view === 'noche') return nightPage();
  if (view === 'equipo') return team();
  if (view === 'cuentas') return accounts();
  if (view === 'llantas') return tirePage();
  return commissionsPage();
}

function demoBanner() {
  if (!state.settings.demo || state.user.role !== 'gerente') return '';
  return `<div class="banner">
    <p><strong>Datos de ejemplo.</strong> Recórrelos para ver cómo queda. Cuando quieras, bórralos y carga tu inventario.</p>
    <div>
      <button class="btn small" type="button" data-action="clear-demo">Borrar ejemplos</button>
      <button class="btn ghost small" type="button" data-action="dismiss-demo">Ocultar aviso</button>
    </div>
  </div>`;
}

function homeManager() {
  const counts = { agotado: 0, bajo: 0, ok: 0 };
  state.products.forEach((product) => { counts[statusOf(product).key] += 1; });
  const alerts = state.products
    .filter((product) => statusOf(product).key !== 'ok')
    .sort((a, b) => statusOf(a).rank - statusOf(b).rank || a.name.localeCompare(b.name, 'es'))
    .slice(0, 6);
  const date = new Date().toLocaleDateString('es', { weekday: 'long', day: 'numeric', month: 'long' });
  const people = state.employees.length
    ? state.employees.map((emp) => {
      const day = sumEmployee(emp, todayISO());
      const flags = payFlags(emp);
      const bits = [];
      if (flags.salary) bits.push(`Salario del día · ${money(day.salary)}`);
      if (flags.percent) bits.push(`${percentLabel(emp.commissionPercent)} del día · ${money(day.commission)}`);
      if (flags.custom) bits.push(`${emp.otherNote || 'Otros'} · ${money(day.custom)}`);
      if (flags.other) bits.push(`Él paga ${money(day.other)} al negocio`);
      if (day.nightSalary > 0) bits.push(`Salario de la noche · ${money(day.nightSalary)}`);
      if (day.cover > 0) bits.push(`noche ${money(day.cover)}`);
      const dayPay = bits.join(' · ') || 'Sin pago de este día';
      return `<button class="person" type="button" data-action="open-and-go" data-id="${esc(emp.id)}">
        <span class="avatar" style="background:${tint(emp.name)}">${esc(initials(emp.name))}</span>
        <span><strong>${esc(emp.name)}</strong>${nightNote(emp, todayISO())}<small>${dayPay}</small></span>
        <em>${money(day.salesTotal)} en ventas</em>
      </button>`;
    }).join('')
    : `<div class="empty">Todavía no hay empleados. Crea sus cuentas para ver la comisión y lo que falta por pagar.</div>`;
  return `${demoBanner()}
    <p class="date">${esc(date)}</p>
    ${paySplit(todayISO())}
    ${earningsBoard(todayISO())}
    <div class="stats">
      <button class="stat accent" type="button" data-action="go" data-view="equipo"><span>Pago de hoy</span><strong>${money(roundMoney(state.employees.reduce((total, emp) => total + sumEmployee(emp, todayISO()).earned, 0)))}</strong></button>
      <button class="stat" type="button" data-action="go-filter" data-filter="agotado"><span>Agotados</span><strong>${counts.agotado}</strong></button>
      <button class="stat" type="button" data-action="go-filter" data-filter="bajo"><span>Queda poco</span><strong>${counts.bajo}</strong></button>
      <button class="stat" type="button" data-action="go-filter" data-filter="ok"><span>Disponibles</span><strong>${counts.ok}</strong></button>
    </div>
    <div class="section-head"><h2>Hay que reponer</h2><button class="btn ghost small" type="button" data-action="go" data-view="inventario">Ver inventario</button></div>
    ${alerts.length ? `<div class="alerts">${alerts.map(alertRow).join('')}</div>` : '<div class="empty">Nada agotado. El inventario está al día.</div>'}
    <div class="section-head"><h2>Equipo de hoy</h2><button class="btn ghost small" type="button" data-action="go" data-view="equipo">Ver pagos</button></div>
    <div class="people">${people}</div>
    <div class="section-head"><h2>Últimos cambios</h2></div>
    ${movementList(state.movements)}`;
}

function alertRow(product) {
  const status = statusOf(product);
  return `<button class="alert" type="button" data-action="go-filter" data-filter="${status.key}">
    ${photo(product, 'sm')}
    <span><strong>${esc(sayRin(product.name))}</strong><small>${esc(sayRin(product.note || product.description || 'Sin nota'))}</small></span>
    <em class="badge ${status.key}">${status.label} · ${qty(product.stock)}</em>
  </button>`;
}

function movementList(items) {
  if (!items.length) return '<div class="empty">Todavía no hay movimientos.</div>';
  return `<ul class="log">${items.slice(0, 8).map((item) => `<li><span>${movementText(item)}</span><time>${esc(formatWhen(item.createdAt))}</time></li>`).join('')}</ul>`;
}

function inventoryRows(products) {
  const list = [...products];
  if (state.sort === 'nombre') return list.sort(compareName);
  if (state.sort === 'estado') {
    const rank = { agotado: 0, bajo: 1, ok: 2 };
    return list.sort((a, b) => rank[statusOf(a).key] - rank[statusOf(b).key] || compareName(a, b));
  }
  return list.sort((a, b) => categoryName(a).localeCompare(categoryName(b), 'es', { sensitivity: 'base' }) || compareName(a, b));
}

function inventory() {
  const products = inventoryRows(matchingProducts());
  const counts = { todos: state.products.length, ok: 0, bajo: 0, agotado: 0 };
  state.products.forEach((product) => { counts[statusOf(product).key] += 1; });
  const chips = [['todos', 'Todos'], ['ok', 'Disponibles'], ['bajo', 'Queda poco'], ['agotado', 'Agotados']]
    .map(([key, label]) => `<button class="chip ${state.filter === key ? 'on' : ''}" type="button" data-action="filter" data-filter="${key}">${label} <span>${counts[key]}</span></button>`)
    .join('');
  const categories = ['todas', ...[...new Set(state.products.map(categoryName))].sort((a, b) => a.localeCompare(b, 'es', { sensitivity: 'base' }))];
  const categoryChips = categories.map((name) => {
    const count = name === 'todas' ? state.products.length : state.products.filter((product) => categoryName(product) === name).length;
    return `<button class="chip ${state.category === name ? 'on' : ''}" type="button" data-action="category" data-category="${esc(name)}">${esc(name === 'todas' ? 'Todas las categorías' : name)} <span>${count}</span></button>`;
  }).join('');
  const sortOptions = [
    ['categoria', 'Por categoría'],
    ['nombre', 'De la A a la Z'],
    ['estado', 'Primero lo agotado'],
  ].map(([value, label]) => `<option value="${value}" ${state.sort === value ? 'selected' : ''}>${label}</option>`).join('');
  const query = state.query.trim();
  const summary = query
    ? `${products.length} resultado${products.length === 1 ? '' : 's'} para “${esc(query)}”.`
    : `${products.length} producto${products.length === 1 ? '' : 's'} en la tabla.`;
  const rows = products.map((product) => {
    const status = statusOf(product);
    return `<tr>
      <td data-label="Producto"><strong>${esc(sayRin(product.name))}</strong></td>
      <td data-label="Categoría">${esc(categoryName(product))}</td>
      <td data-label="Precio">${money(product.price)}</td>
      <td data-label="Existencia">
        <form data-action="save-stock" data-id="${esc(product.id)}">
          <div class="stock-cell">
            <input name="stock" inputmode="decimal" value="${esc(product.stock)}" aria-label="Existencia de ${esc(sayRin(product.name))}">
            <button class="btn small" type="submit">Guardar</button>
          </div>
          <input type="hidden" name="note" value="${esc(product.note || '')}">
        </form>
      </td>
      <td data-label="Estado"><span class="badge ${status.key}">${status.label}</span></td>
      <td data-label="Nota">${esc(sayRin(product.note || product.description || '—'))}</td>
      <td class="actions" data-label="Acciones">
        <button class="btn ghost small" type="button" data-action="edit-product" data-id="${esc(product.id)}">Editar</button>
        <button class="btn danger small" type="button" data-action="delete-product" data-id="${esc(product.id)}">Quitar</button>
      </td>
    </tr>`;
  }).join('');
  const table = products.length ? `<div class="table-wrap"><table class="sheet">
    <thead><tr><th>Producto</th><th>Categoría</th><th>Precio</th><th>Existencia</th><th>Estado</th><th>Nota</th><th></th></tr></thead>
    <tbody>${rows}</tbody>
  </table></div>` : `<div class="empty">${state.products.length ? 'No hay productos con esa búsqueda o ese filtro.' : 'Todavía no hay productos. Agrega el primero.'}</div>`;
  return `${state.user.role === 'gerente' ? '' : employeeStrip()}
    <p class="lead">Al agregar un producto elige si es una llanta o es otra cosa. Las llantas aparecen en Registro de ventas y, al venderse, se descuentan de aquí.</p>
    <div class="toolbar">
      <div class="chips">${chips}</div>
      <label class="sort">Orden<select id="sort" aria-label="Orden">${sortOptions}</select></label>
      <button class="btn" type="button" data-action="new-product">Nuevo producto</button>
      <button class="btn ghost" type="button" data-action="export-inventory">Exportar</button>
    </div>
    <div class="chips categories">${categoryChips}</div>
    <p class="result-count">${summary}</p>
    ${table}`;
}

function employeeStrip() {
  const day = sumEmployee(state.user, state.day);
  const flags = payFlags(state.user);
  return `<section class="strip">
    ${flags.salary ? `<div><span>Salario de este día</span><strong>${money(day.salary)}</strong></div>` : ''}
    ${flags.custom ? `<div><span>${esc(state.user.otherNote || 'Otros')}</span><strong>${money(day.custom)}</strong></div>` : ''}
    ${flags.other ? `<div><span>Pagas al negocio</span><strong>${money(day.other)}</strong></div>` : ''}
    ${flags.percent ? `<div><span>Porcentaje de este día</span><strong>${money(day.commission)}</strong></div>` : ''}
    ${day.nightSalary > 0 ? `<div><span>Salario de la noche</span><strong>${money(day.nightSalary)}</strong></div>` : ''}
    <div><span>Propinas</span><strong>${money(day.tips)}</strong></div>
    ${day.cover > 0 ? `<div><span>Por la noche que no fue</span><strong>${money(day.cover)}</strong></div>` : ''}
    <div><span>Ventas de este día</span><strong>${money(day.salesTotal)}</strong></div>
  </section>`;
}

function productCard(product) {
  const status = statusOf(product);
  const manager = state.user.role === 'gerente';
  const description = sayRin(product.description || '');
  const long = description.length > 110;
  const open = state.expandedId === product.id;
  const shown = !description ? '' : (open || !long ? description : `${description.slice(0, 110)}…`);
  return `<article class="card ${status.key}">
    <div class="card-id">
      ${photo(product, 'thumb')}
      <div class="card-copy">
        <h3>${esc(sayRin(product.name))}</h3>
        <p class="price">${money(product.price)} · ${qty(product.stock)} en existencia</p>
        <span class="badge ${status.key}">${status.label}</span>
      </div>
    </div>
    ${shown ? `<p class="desc">${esc(shown)}</p>` : ''}
    ${long ? `<button class="link" type="button" data-action="expand" data-id="${esc(product.id)}">${open ? 'Ver menos' : 'Ver más'}</button>` : ''}
    ${product.note ? `<p class="faltante">${esc(sayRin(product.note))}</p>` : ''}
    <form data-action="save-stock" data-id="${esc(product.id)}">
      <div class="stockline">
        <button class="step" type="button" data-action="bump" data-id="${esc(product.id)}" data-delta="-1" aria-label="Quitar uno">−</button>
        <input class="stock-input" name="stock" inputmode="decimal" aria-label="Existencias" value="${esc(product.stock)}">
        <button class="step" type="button" data-action="bump" data-id="${esc(product.id)}" data-delta="1" aria-label="Sumar uno">+</button>
        <button class="btn small" type="submit">Guardar</button>
      </div>
      <input name="note" maxlength="200" placeholder="Qué falta o qué llegó" value="${esc(sayRin(product.note || ''))}">
    </form>
    <p class="meta">Aviso si queda en ${qty(product.minStock)} o menos.${product.updatedByName ? ` Actualizó ${esc(product.updatedByName)}.` : ''}</p>
    <div class="card-actions">
      <button class="btn ghost small" type="button" data-action="sale" data-id="${esc(product.id)}">Registrar venta</button>
      <button class="btn ghost small" type="button" data-action="agotado" data-id="${esc(product.id)}">Marcar agotado</button>
      ${manager ? `<button class="btn ghost small" type="button" data-action="edit-product" data-id="${esc(product.id)}">Editar</button><button class="btn danger small" type="button" data-action="delete-product" data-id="${esc(product.id)}">Eliminar</button>` : ''}
    </div>
  </article>`;
}

function dayName(value) {
  const [y, m, d] = String(value).split('-').map(Number);
  if (!y || !m || !d) return 'Hoy';
  const label = new Date(y, m - 1, d).toLocaleDateString('es', { weekday: 'long', day: 'numeric', month: 'long' });
  return label.charAt(0).toUpperCase() + label.slice(1);
}

function daySelect() {
  return `<input id="day" class="day" type="date" aria-label="Día" value="${esc(state.day)}">`;
}

function isNightShift(employeeId, date) {
  return (state.nightDuties || []).some((item) => item.employeeId === employeeId && item.date === date);
}

function nightNote(emp, date) {
  if (!emp || !isNightShift(emp.id, date)) return '';
  return `<p class="night-tag">Turno de la noche · ${esc(emp.name)}</p>`;
}

function nightMark(employeeId, date) {
  const duty = (state.nightDuties || []).find((item) => item.employeeId === employeeId && item.date === date);
  if (!duty) return '';
  const result = nightResult(duty);
  return `<p class="quota-line"><span class="badge ${result.key}">${result.label}</span> ${nightDetail(result)}</p>`;
}

function absentPay() {
  const amount = Number(state.settings?.nightAbsentPay);
  return amount > 0 ? amount : 20;
}

function absentChargeOf(emp, day) {
  const flags = payFlags(emp);
  if (!flags.absent || !(Number(emp.absentPay) > 0)) return 0;
  const dates = new Set((state.nightDuties || []).filter((duty) => duty.employeeId === emp.id && (day === 'all' || duty.date === day) && nightResult(duty).label === 'No fue').map((duty) => duty.date));
  return roundMoney(dates.size * Number(emp.absentPay));
}

function coverPayOf(employeeId, day) {
  return roundMoney((state.nightDuties || []).filter((duty) => duty.coverEmployeeId === employeeId && (day === 'all' || duty.date === day) && nightResult(duty).label === 'No fue').reduce((sum, duty) => sum + Number(duty.coverAmount || 0), 0));
}

function coverNotice(employeeId, date) {
  const duties = (state.nightDuties || []).filter((duty) => duty.coverEmployeeId === employeeId && duty.date === date && nightResult(duty).label === 'No fue');
  return duties.map((duty) => `<article class="team-card quota miss">
    <h3>Te corresponden ${money(duty.coverAmount)}</h3>
    <p>${esc(duty.employeeName || 'El de la noche')} no fue esa noche.</p>
  </article>`).join('');
}

function nightSalaryOf(employeeId, day) {
  return roundMoney((state.nightDuties || []).filter((duty) => duty.employeeId === employeeId && (day === 'all' || duty.date === day)).reduce((sum, duty) => sum + (Number(duty.salary) || 0), 0));
}

function collectedOf(sales) {
  const box = { yappy: 0, efectivo: 0, transferencia: 0 };
  (sales || []).filter((sale) => !sale.voided).forEach((sale) => {
    (sale.payments || []).forEach((pay) => {
      const method = pay.method === 'yape' ? 'yappy' : pay.method;
      if (method === 'yappy' || method === 'efectivo' || method === 'transferencia') box[method] += Number(pay.amount) || 0;
    });
  });
  return { yappy: roundMoney(box.yappy), efectivo: roundMoney(box.efectivo), transferencia: roundMoney(box.transferencia) };
}

function addPay(base, extra) {
  return {
    yappy: roundMoney((Number(base?.yappy) || 0) + (Number(extra?.yappy) || 0)),
    efectivo: roundMoney((Number(base?.efectivo) || 0) + (Number(extra?.efectivo) || 0)),
  };
}

function payThrough(day) {
  const month = String(day || '').slice(0, 7);
  const end = todayISO();
  // Las ventas del mes en curso siguen en el registro: se suma solo lo que está ahí.
  if (month >= end.slice(0, 7)) {
    return {
      day: collectedOf(state.sales.filter((sale) => sale.date === day)),
      month: collectedOf(state.sales.filter((sale) => String(sale.date || '').slice(0, 7) === month && sale.date <= end)),
      label: 'Todo el mes',
    };
  }
  const savedMonth = state.sheetMonths?.[month];
  const fromSheet = savedMonth && (savedMonth.yappy != null || savedMonth.efectivo != null);
  if (fromSheet) {
    const pending = (state.sales || []).filter((sale) => !sale.voided && !sale.sheetSynced);
    const savedDay = state.sheetDays?.[day] || { yappy: 0, efectivo: 0 };
    return {
      day: addPay(savedDay, collectedOf(pending.filter((sale) => sale.date === day))),
      month: addPay(savedMonth, collectedOf(pending.filter((sale) => String(sale.date || '').slice(0, 7) === month && sale.date <= end))),
      label: 'Todo el mes',
    };
  }
  const archived = state.archivedPay?.[month] || { yappy: 0, efectivo: 0 };
  return {
    day: collectedOf(state.sales.filter((sale) => sale.date === day)),
    month: addPay(archived, collectedOf(state.sales.filter((sale) => String(sale.date || '').slice(0, 7) === month && sale.date <= end))),
    label: 'Todo el mes',
  };
}

function paySplit(day) {
  const box = payThrough(day);
  const when = new Date(`${day}T12:00:00`);
  const monthName = when.toLocaleDateString('es', { month: 'long' });
  const monthTitle = monthName.charAt(0).toUpperCase() + monthName.slice(1);
  const row = (label, amount) => `<div><span>${label}</span><strong>${money(amount)}</strong></div>`;
  return `<section class="pay-board">
    <h2>Pagos de ${esc(monthTitle)}</h2>
    <div class="pay-split">
      <article>
        <h3>Yappy</h3>
        ${row('Este día', box.day.yappy)}
        ${row('Todo el mes', box.month.yappy)}
      </article>
      <article>
        <h3>Efectivo</h3>
        ${row('Este día', box.day.efectivo)}
        ${row('Todo el mes', box.month.efectivo)}
      </article>
    </div>
    <p class="pay-board-day">Día ${when.getDate()} de ${esc(monthTitle)}</p>
  </section>`;
}

function salesByPerson(sales) {
  const people = new Map();
  sales.filter((sale) => !sale.voided).forEach((sale) => {
    const key = sale.employeeId || sale.employeeName;
    const current = people.get(key) || { id: sale.employeeId, name: sale.employeeName || 'Empleado', count: 0, pay: 0, tips: 0, sold: 0, tires: 0, mode: sale.payMode };
    const total = Number(sale.total) || 0;
    current.count += 1;
    current.pay += Number(sale.commissionAmount) || 0;
    current.tips += Number(sale.tip) || 0;
    current.sold += total;
    current.tires += Math.min(total, tireAmountOf(sale));
    people.set(key, current);
  });
  return people;
}

// Lo que gana el negocio en un día. Quien "me paga" aporta su monto fijo y se queda
// con sus servicios; las llantas que vende siguen siendo del negocio.
function earningsOf(day) {
  const people = salesByPerson(state.sales.filter((sale) => sale.date === day));
  const payers = new Map();
  let sold = 0;
  let cost = 0;
  people.forEach((item, key) => {
    const emp = state.employees.find((person) => person.id === item.id);
    const mode = emp ? payModeOf(emp) : item.mode;
    if (mode === 'otros') {
      sold += item.tires;
      payers.set(key, { name: emp ? emp.name : item.name, amount: emp ? Number(emp.otherAmount) || 0 : 0 });
      return;
    }
    sold += item.sold;
    if (!emp) cost += mode === 'salario' || mode === 'otro' ? 0 : item.pay;
    else if (mode === 'salario') cost += Number(emp.dailySalary) || 0;
    else if (mode === 'otro') cost += Number(emp.otherPay) || 0;
    else if (mode === 'ambos') cost += (Number(emp.dailySalary) || 0) + item.pay;
    else if (mode === 'porcentaje') cost += item.pay;
  });
  (state.nightDuties || []).filter((duty) => duty.date === day).forEach((duty) => {
    if (!(Number(duty.quota) > 0)) cost += Number(duty.salary) || 0;
    if (duty.coverEmployeeId && nightResult(duty).label === 'No fue') cost += Number(duty.coverAmount) || 0;
  });
  const fromPayers = [...payers.values()].reduce((sum, item) => sum + item.amount, 0);
  return { sold: roundMoney(sold), cost: roundMoney(cost), payers, total: roundMoney(sold - cost + fromPayers) };
}

function earningsBoard(day) {
  if (state.user.role !== 'gerente') return '';
  const month = String(day).slice(0, 7);
  const today = todayISO();
  const current = month === today.slice(0, 7);
  const inMonth = (item) => String(item.date || '').slice(0, 7) === month && item.date <= today;
  const saleDays = state.sales.filter((sale) => !sale.voided && inMonth(sale)).map((sale) => sale.date);
  if (!current && !saleDays.length) return '';
  const days = [...new Set([...saleDays, ...(state.nightDuties || []).filter(inMonth).map((duty) => duty.date)])];
  const box = earningsOf(day);
  const payers = new Map(box.payers);
  state.employees.forEach((emp) => {
    if (emp.active !== false && payModeOf(emp) === 'otros' && !payers.has(emp.id)) payers.set(emp.id, { name: emp.name, amount: 0 });
  });
  const monthTotal = roundMoney(days.reduce((sum, date) => sum + earningsOf(date).total, 0));
  const cell = (label, amount, extra = '') => `<div${extra}><span>${esc(label)}</span><strong>${money(amount)}</strong></div>`;
  const note = payers.size
    ? 'Ventas del negocio, menos salarios y comisiones, más lo que te pagan. De quien te paga se cuenta su monto fijo y las llantas que vendió.'
    : 'Ventas del negocio, menos salarios y comisiones.';
  return `<section class="pay-board earnings">
    <h2>Lo que gana el negocio</h2>
    <div class="strip">
      ${cell(day === today ? 'Ganancia de hoy' : 'Ganancia del día', box.total, ' class="gain"')}
      ${cell('Ventas del negocio', box.sold)}
      ${cell('Salarios y comisiones', box.cost)}
      ${[...payers.values()].map((item) => cell(`Paga ${item.name}`, item.amount)).join('')}
      ${cell('Ganancia del mes', monthTotal)}
    </div>
    <p class="pay-board-day">${note} Cada monto fijo cuenta los días en que esa persona registró ventas. Las propinas quedan aparte.</p>
  </section>`;
}

function nightSalesOf(employeeId, date) {
  return roundMoney(state.sales.filter((sale) => !sale.voided && sale.employeeId === employeeId && sale.date === date && sale.shift === 'noche').reduce((sum, sale) => sum + Number(sale.total || 0), 0));
}

function nightResult(duty) {
  const sold = nightSalesOf(duty.employeeId, duty.date);
  const quota = roundMoney(Number(duty.quota) || 0);
  const left = roundMoney(Math.max(0, quota - sold));
  if (quota > 0 && sold + 0.009 >= quota) return { key: 'met', sold, quota, left: 0, label: 'Llegó a la cuota' };
  if (sold <= 0 && duty.date < todayISO()) return { key: 'miss', sold, quota, left, label: 'No fue' };
  if (!(quota > 0)) return { key: 'off', sold, quota, left: 0, label: 'Sin cuota' };
  return { key: 'miss', sold, quota, left, label: 'No llegó a la cuota' };
}

function nightDetail(result) {
  if (result.label === 'Sin cuota') return result.sold > 0 ? `Vendió ${money(result.sold)}.` : 'Esta noche no tiene cuota.';
  if (result.key === 'met') return `Vendió ${money(result.sold)} de ${money(result.quota)}.`;
  if (result.sold <= 0 && result.label === 'No fue') return 'No registró ventas esa noche.';
  if (result.sold <= 0) return `La cuota es ${money(result.quota)}. Aún van ${money(0)}.`;
  return `Vendió ${money(result.sold)}. Le faltan ${money(result.left)}.`;
}

function nightCard(duty) {
  const result = nightResult(duty);
  const person = state.employees.find((item) => item.id === duty.employeeId);
  const name = person?.name || duty.employeeName || 'Empleado';
  const manager = state.user.role === 'gerente';
  return `<article class="team-card quota ${result.key}">
    <div class="team-head">
      <div>
        <h3>${esc(name)}</h3>
        <p class="night-tag">Turno de la noche · ${esc(name)}</p>
        <p>${[result.quota > 0 ? `Cuota ${money(result.quota)}` : '', Number(duty.salary) > 0 ? `Salario de la noche ${money(duty.salary)}` : '', `Noche del ${esc(formatDate(duty.date))}`].filter(Boolean).join(' · ')}</p>
      </div>
      <span class="badge ${result.key}">${result.label}</span>
    </div>
    <p class="quota-detail">${nightDetail(result)}</p>
    ${duty.note ? `<p class="muted">${esc(duty.note)}</p>` : ''}
    ${result.label === 'No fue' && duty.coverEmployeeId ? `<p class="quota-detail">Se le pagan ${money(duty.coverAmount)} a ${esc(state.employees.find((item) => item.id === duty.coverEmployeeId)?.name || duty.coverEmployeeName || 'un trabajador del día')}.</p>` : ''}
    ${result.label === 'No fue' && manager ? coverForm(duty) : ''}
    ${manager ? `<form class="quota-edit" data-action="save-night-quota" data-id="${esc(duty.id)}">
      ${nightPick(duty)}
      <div class="inline-actions">
        <button class="btn small" type="submit">Guardar</button>
        <button class="btn danger small" type="button" data-action="delete-night" data-id="${esc(duty.id)}">Quitar</button>
      </div>
    </form>` : ''}
  </article>`;
}

function coverForm(duty) {
  const people = state.employees.filter((item) => item.active !== false && item.id !== duty.employeeId);
  const options = [`<option value="">Nadie</option>`].concat(people.map((emp) => `<option value="${esc(emp.id)}" ${emp.id === duty.coverEmployeeId ? 'selected' : ''}>${esc(emp.name)}</option>`)).join('');
  const amount = Number(duty.coverAmount) > 0 ? duty.coverAmount : absentPay();
  return `<form class="quota-edit" data-action="save-night-cover" data-id="${esc(duty.id)}">
    <p class="muted">No fue. Elige a quién del día se le paga.</p>
    <div class="split">
      <label class="field"><span>Trabajador del día</span><select name="coverEmployeeId">${options}</select></label>
      <label class="field"><span>Monto</span><input name="coverAmount" inputmode="decimal" value="${esc(amount)}"></label>
    </div>
    <button class="btn small" type="submit">Guardar pago</button>
  </form>`;
}

function nightPage() {
  const manager = state.user.role === 'gerente';
  const duties = (state.nightDuties || []).filter((item) => item.date === state.day && (manager || item.employeeId === state.user.id)).sort((a, b) => String(a.employeeName || '').localeCompare(String(b.employeeName || ''), 'es'));
  const people = state.employees.filter((item) => item.active !== false);
  const options = people.map((emp) => `<option value="${esc(emp.id)}">${esc(emp.name)}${isNightShift(emp.id, state.day) ? ' · Turno de la noche' : ''}</option>`).join('');
  const mine = duties.find((item) => item.employeeId === state.user.id) || (state.nightDuties || []).find((item) => item.employeeId === state.user.id && item.date === state.day);
  const form = manager
    ? `<form class="sale-section" data-action="save-night">
        <label class="field"><span>Quién trabaja</span><select name="employeeId" required>${options}</select></label>
        ${nightPick()}
        <button class="btn" type="submit">Guardar noche</button>
      </form>`
    : `<form class="sale-section" data-action="save-night-profile">
        <p class="muted">Tu nombre y un dato de esta noche. La cuota la pone el gerente.</p>
        <label class="field"><span>Tu nombre</span><input name="name" maxlength="60" value="${esc(state.user.name)}" required></label>
        <label class="field"><span>Tu dato</span><input name="note" maxlength="200" value="${esc(mine?.note || '')}" placeholder="Teléfono o una nota" ${mine ? '' : 'disabled'}></label>
        ${mine ? `<input type="hidden" name="dutyId" value="${esc(mine.id)}">` : '<p class="muted">Cuando el gerente anote tu noche, aquí guardas el dato.</p>'}
        <button class="btn" type="submit">Guardar mis datos</button>
      </form>`;
  const list = duties.length ? duties.map(nightCard).join('') : '<div class="empty">Esta noche no hay nadie anotado.</div>';
  const mineCover = manager ? '' : coverNotice(state.user.id, state.day);
  return `<p class="lead">${manager ? 'Elige el día, quién trabaja, y una sola cosa: la cuota o el salario.' : 'Aquí ves si llegaste a la cuota de la noche y el salario de esa noche. Tus ventas con el turno Noche son las que cuentan.'}</p>
    <div class="section-head"><h2>${esc(dayName(state.day))}</h2>${daySelect()}</div>
    ${form}
    ${mineCover}
    ${list}`;
}

function team() {
  return `<p class="lead">Ventas y pago del día. El pago se lleva por fuera del inventario.</p>
    <div class="section-head"><h2>${esc(dayName(state.day))}</h2>${daySelect()}</div>
    ${state.employees.length ? state.employees.map(employeeCard).join('') : '<div class="empty">Crea un empleado en Cuentas para llevar su pago.</div>'}`;
}

function employeeCard(emp) {
  const day = sumEmployee(emp, state.day);
  const open = state.openEmployee === emp.id;
  const flags = payFlags(emp);
  return `<article class="team-card">
    <div class="team-head">
      <div>
        <h3>${esc(emp.name)} ${emp.active ? '' : '<span class="badge off">Inactivo</span>'}</h3>
        <p>@${esc(emp.username)} · ${payLabel(emp)}</p>
        ${nightNote(emp, state.day)}
      </div>
    </div>
    <div class="figures">
      <div><span>Ventas del día</span><strong>${money(day.salesTotal)}</strong></div>
      ${flags.salary ? `<div><span>Salario del día</span><strong>${money(day.salary)}</strong></div>` : ''}
      ${flags.custom ? `<div><span>${esc(emp.otherNote || 'Otros')}</span><strong>${money(day.custom)}</strong></div>` : ''}
      ${flags.other ? `<div><span>Él paga al negocio</span><strong>${money(day.other)}</strong></div>` : ''}
      ${flags.percent ? `<div><span>Porcentaje del día</span><strong>${money(day.commission)}</strong></div>` : ''}
      ${day.nightSalary > 0 ? `<div><span>Salario de la noche</span><strong>${money(day.nightSalary)}</strong></div>` : ''}
      <div><span>Propinas</span><strong>${money(day.tips)}</strong></div>
      ${day.tires > 0 ? `<div><span>Llantas, para pagar aparte</span><strong>${money(day.tires)}</strong></div>` : ''}
      ${day.cover > 0 ? `<div><span>Por la noche que no fue</span><strong>${money(day.cover)}</strong></div>` : ''}
      ${nightMark(emp.id, state.day)}
    </div>
    <div class="inline-actions" style="margin-top:12px">
      <button class="btn ghost small" type="button" data-action="toggle-employee" data-id="${esc(emp.id)}">${open ? 'Ocultar detalle' : 'Ver detalle'}</button>
      <button class="btn ghost small" type="button" data-action="edit-employee" data-id="${esc(emp.id)}">Editar</button>
      <button class="btn danger small" type="button" data-action="delete-employee" data-id="${esc(emp.id)}">Borrar</button>
    </div>
    ${open ? employeeDetail(emp, day) : ''}
  </article>`;
}

function employeeDetail(emp, month) {
  const sales = [...month.allSales].sort(byDateDesc);
  return `<div class="detail">
    <h3>Ventas del día</h3>
    ${sales.length ? `<ul class="lines">${sales.map((sale) => `<li class="${sale.voided ? 'void' : ''}"><span>${formatDate(sale.date)} · ${esc(sayRin(sale.productName))} × ${qty(sale.quantity)}${sale.payMode === 'salario' || sale.payMode === 'otros' ? '' : ` · ${percentLabel(sale.commissionPercent)}`}${tireAside(sale)}</span><span><strong>${money(sale.payMode === 'salario' || sale.payMode === 'otros' ? 0 : sale.commissionAmount)}</strong> ${canVoid(sale) ? `<button class="btn ghost small" type="button" data-action="void-sale" data-id="${esc(sale.id)}">Anular</button>` : (sale.voided ? '<small>Anulada</small>' : '')}</span></li>`).join('')}</ul>` : '<p class="muted">Sin ventas en este día. Se registran en Registro de ventas.</p>'}
  </div>`;
}

function byDateDesc(a, b) {
  return String(b.date).localeCompare(String(a.date)) || String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
}

function canVoid(sale) {
  if (sale.voided) return false;
  if (state.user.role === 'gerente') return true;
  return sale.employeeId === state.user.id && sale.date === todayISO();
}

function accounts() {
  const rows = state.employees.map((emp) => `<article class="account">
    <div><strong>${esc(emp.name)}</strong><p class="muted">@${esc(emp.username)} · ${payLabel(emp)} ${emp.active ? '' : '· inactiva'}</p>${nightNote(emp, todayISO())}</div>
    <div class="inline-actions">
      <button class="btn ghost small" type="button" data-action="edit-employee" data-id="${esc(emp.id)}">Editar</button>
      <button class="btn danger small" type="button" data-action="delete-employee" data-id="${esc(emp.id)}">Borrar</button>
    </div>
  </article>`).join('');
  return `${demoBanner()}
    <form data-action="save-settings">
      <div class="section-head"><h2>Datos del negocio</h2></div>
      <div class="split">
        <label class="field"><span>Nombre</span><input name="businessName" maxlength="60" value="${esc(state.settings.businessName)}"></label>
        <label class="field"><span>Moneda</span><select name="currency">${['COP', 'MXN', 'USD', 'EUR', 'PEN', 'ARS', 'CLP'].map((code) => `<option ${code === state.settings.currency ? 'selected' : ''}>${code}</option>`).join('')}</select></label>
      </div>
      <div class="section-head"><h2>Precios del registro de ventas</h2></div>
      <p class="lead">Cada Rin tiene su precio. En cualquier venta, cada parche y cada válvula extra suman ${money(2)}.</p>
      ${catalogPriceEditor()}
      <button class="btn" type="submit">Guardar negocio</button>
    </form>
    <div class="section-head"><h2>Empleados</h2><button class="btn" type="button" data-action="new-employee">Nuevo empleado</button></div>
    ${rows || '<div class="empty">Todavía no hay empleados.</div>'}`;
}

function commissionsPage() {
  const day = sumEmployee(state.user, state.day);
  const sales = [...day.allSales].sort(byDateDesc);
  const flags = payFlags(state.user);
  const leadParts = [];
  if (flags.salary) leadParts.push(`Tu salario es ${money(state.user.dailySalary || 0)} por día.`);
  if (flags.percent) leadParts.push(`Te corresponde el ${percentLabel(state.user.commissionPercent)} de los servicios. La llanta no entra en ese porcentaje.`);
  if (flags.custom) leadParts.push(`${state.user.otherNote || 'Otros'}: ${money(state.user.otherPay || 0)} por día.`);
  if (flags.other) leadParts.push(`Tú pagas ${money(state.user.otherAmount || 0)} al negocio por día. No es un pago que te corresponda.`);
  const lead = leadParts.join(' ');
  const tonight = (state.nightDuties || []).find((item) => item.employeeId === state.user.id && item.date === state.day);
  return `${nightNote(state.user, state.day)}${tonight ? nightCard(tonight) : ''}${coverNotice(state.user.id, state.day)}
    <p class="lead">${lead}</p>
    <div class="stats">
      ${flags.salary ? `<div class="stat accent"><span>Salario del día</span><strong>${money(day.salary)}</strong></div>` : ''}
      ${flags.custom ? `<div class="stat accent"><span>${esc(state.user.otherNote || 'Otros')}</span><strong>${money(day.custom)}</strong></div>` : ''}
      ${flags.other ? `<div class="stat"><span>Pagas al negocio</span><strong>${money(day.other)}</strong></div>` : ''}
      ${flags.percent ? `<div class="stat${flags.salary ? '' : ' accent'}"><span>Porcentaje del día</span><strong>${money(day.commission)}</strong></div>` : ''}
      ${day.nightSalary > 0 ? `<div class="stat"><span>Salario de la noche</span><strong>${money(day.nightSalary)}</strong></div>` : ''}
      <div class="stat"><span>Propinas</span><strong>${money(day.tips)}</strong></div>
      ${day.cover > 0 ? `<div class="stat"><span>Por la noche que no fue</span><strong>${money(day.cover)}</strong></div>` : ''}
      <div class="stat"><span>Ventas del día</span><strong>${money(day.salesTotal)}</strong></div>
      ${day.tires > 0 ? `<div class="stat"><span>Llantas, para pagar aparte</span><strong>${money(day.tires)}</strong></div>` : ''}
    </div>
    <div class="section-head"><h2>Ventas del día</h2>${daySelect()}</div>
    ${sales.length ? `<ul class="lines">${sales.map((sale) => `<li class="${sale.voided ? 'void' : ''}"><span>${formatDate(sale.date)} · ${esc(sayRin(sale.productName))} × ${qty(sale.quantity)}${tireAside(sale)}</span><span><strong>${money(sale.payMode === 'salario' || sale.payMode === 'otros' ? 0 : sale.commissionAmount)}</strong> ${canVoid(sale) ? `<button class="btn ghost small" type="button" data-action="void-sale" data-id="${esc(sale.id)}">Anular</button>` : (sale.voided ? '<small>Anulada</small>' : '')}</span></li>`).join('')}</ul>` : '<div class="empty">No hay ventas en este día.</div>'}`;
}

const METHOD_LABEL = { yappy: 'Yappy', yape: 'Yappy', efectivo: 'Efectivo', transferencia: 'Transferencia' };
const PAY_METHODS = ['yappy', 'efectivo', 'transferencia'];
const SUCURSALES = ['Tumba Muerto', 'Milla 8', 'Las Lajas'];
const EN_GITHUB = location.hostname.endsWith('github.io');
let sucursal = 'Tumba Muerto';
try { if (EN_GITHUB) sucursal = localStorage.getItem('go-sucursal-sitio') || sucursal; } catch {}
function selectorSucursal() {
  if (!EN_GITHUB) return '';
  const opciones = SUCURSALES.map((n) => '<option' + (n === sucursal ? ' selected' : '') + '>' + n + '</option>').join('');
  return '<label class="field"><span>Sucursal</span><select id="login-branch">' + opciones + '</select></label>';
}
function campoSucursal() {
  return '<p class="muted">Sucursal: ' + sucursal + '</p>';
}

function catalog() {
  return state.catalogDraft || state.settings.catalog || { patchExtra: 2, sections: [] };
}

function priceLabel(price) {
  return Number(price) > 0 ? money(price) : 'sin precio';
}

function patchCount(value) {
  const text = String(value ?? '').trim();
  if (text === '') return 0;
  if (!/^\d+$/.test(text)) return null;
  const count = Number(text);
  return count <= 30 ? count : null;
}

function savedCatalog() {
  return state.settings.catalog || { patchExtra: 2, sections: [] };
}

function quoteSelection(draft) {
  const source = savedCatalog();
  const patch = Number(source.patchExtra) || 2;
  const valve = 2;
  const patches = patchCount(draft.extraPatches);
  const valves = patchCount(draft.extraValves);
  const patchExtra = patches ? roundMoney(patches * patch) : 0;
  const valveExtra = valves ? roundMoney(valves * valve) : 0;
  const extra = roundMoney(patchExtra + valveExtra);
  const invalid = patches === null || valves === null;
  const finish = (title, base) => ({
    title, base, extra, patchExtra, valveExtra, patches: patches || 0, valves: valves || 0, patch, valve, invalid,
    total: invalid ? base : roundMoney(base + extra),
  });
  if (draft.sectionId === 'otros') {
    const base = String(draft.customPrice ?? '').trim() === '' ? 0 : (Number(draft.customPrice) || 0);
    return finish('Otros', base);
  }
  if (draft.sectionId === 'venta_llanta') {
    const tire = tireById(draft.itemId);
    if (tire) return finish(`Venta de llanta · ${tire.name}`, Number(tire.price) || 0);
  }
  const section = (source.sections || []).find((item) => item.id === draft.sectionId) || null;
  if (!section) return finish('Servicio', 0);
  if (section.kind === 'rims') {
    const extraOption = (section.extras || []).find((item) => item.id === draft.rim);
    if (extraOption) return finish(`${section.name} · ${extraOption.name}`, Number(extraOption.price) || 0);
    return finish(`${section.name} · Rin ${draft.rim}`, Number(section.prices?.[draft.rim]) || 0);
  }
  if (section.kind === 'single') return finish(section.name, Number(section.price) || 0);
  const item = (section.items || []).find((entry) => entry.id === draft.itemId);
  return finish(item ? `Venta de llanta · ${item.name}` : section.name, Number(item?.price) || 0);
}

function lineQty(line) {
  if (!line || line.sectionId !== 'venta_llanta') return 1;
  const text = String(line.qty ?? '1').trim();
  if (!/^\d+$/.test(text)) return null;
  const count = Number(text);
  return count >= 1 && count <= 30 ? count : null;
}

function isTireCategory(value) {
  return fold(value) === 'llantas';
}

function tireProducts() {
  return state.products.filter((product) => isTireCategory(product.category) && product.active !== false).sort(compareName);
}

function tireById(itemId) {
  const product = state.products.find((item) => item.id === itemId && isTireCategory(item.category));
  if (product) return { id: product.id, name: product.name, price: product.price, stock: product.stock };
  const section = (savedCatalog().sections || []).find((item) => item.id === 'venta_llanta');
  return (section?.items || []).find((item) => item.id === itemId) || null;
}

function productNamed(name) {
  const key = String(name || '').trim().toLowerCase();
  return state.products.find((product) => String(product.name || '').trim().toLowerCase() === key) || null;
}

function tireAvailable(tire) {
  if (!tire) return null;
  if (tire.stock !== null && tire.stock !== undefined && tire.stock !== '') return Math.floor(Number(tire.stock) || 0);
  const product = productNamed(tire.name);
  if (!product) return null;
  return Math.floor(Number(product.stock) || 0);
}

function quoteLine(line) {
  if (!line) return { title: 'Servicio', base: 0 };
  if (line.sectionId === 'otros') {
    const text = String(line.description || '').trim();
    const base = String(line.customPrice ?? '').trim() === '' ? 0 : (Number(String(line.customPrice).replace(',', '.')) || 0);
    return { title: text ? `Otros · ${text}` : 'Otros', base };
  }
  const quote = quoteSelection({ sectionId: line.sectionId, rim: line.rim, itemId: line.itemId, extraPatches: '0', extraValves: '0' });
  const count = lineQty(line);
  const units = count || 1;
  const base = roundMoney((Number(quote.base) || 0) * units);
  const title = line.sectionId === 'venta_llanta' && units > 1 ? `${quote.title} × ${units}` : quote.title;
  return { title, base };
}

function quoteTicket(draft) {
  const source = savedCatalog();
  const patch = Number(source.patchExtra) || 2;
  const valve = 2;
  const patches = patchCount(draft.extraPatches);
  const valves = patchCount(draft.extraValves);
  const patchExtra = patches ? roundMoney(patches * patch) : 0;
  const valveExtra = valves ? roundMoney(valves * valve) : 0;
  const lines = (draft.lines || []).map(quoteLine);
  const base = roundMoney(lines.reduce((sum, line) => sum + (Number(line.base) || 0), 0));
  const subtotal = patches === null || valves === null ? base : roundMoney(base + patchExtra + valveExtra);
  const discountText = String(draft.discount ?? '').trim();
  const tipText = String(draft.tip ?? '').trim();
  const discount = discountText === '' ? 0 : (Number(discountText.replace(',', '.')) || 0);
  const tip = tipText === '' ? 0 : (Number(tipText.replace(',', '.')) || 0);
  return {
    title: lines.map((line) => line.title).filter(Boolean).join(' + ') || 'Servicio',
    lines,
    base,
    subtotal,
    discount: Math.max(0, discount),
    tip: Math.max(0, tip),
    total: roundMoney(Math.max(0, subtotal - Math.max(0, discount))),
    invalid: patches === null || valves === null,
    patchExtra,
    valveExtra,
    patches: patches || 0,
    valves: valves || 0,
    patch,
    valve,
  };
}

function unpricedLine(draft, quote) {
  if (quote.subtotal > 0) return -1;
  return (draft.lines || []).findIndex((line) => line.sectionId === 'otros' && !(quoteLine(line).base > 0));
}

function serviceChoices() {
  const options = [];
  (savedCatalog().sections || []).forEach((section) => {
    if (section.id === 'venta_llanta') return;
    if (section.kind === 'rims') {
      (section.rims || []).forEach((rim) => {
        const price = Number(section.prices?.[rim]) || 0;
        if (price > 0) options.push({ value: `${section.id}|${rim}|`, label: `${section.name} · Rin ${rim} · ${money(price)}` });
      });
      (section.extras || []).forEach((extra) => {
        const price = Number(extra.price) || 0;
        if (price > 0) options.push({ value: `${section.id}|${extra.id}|`, label: `${section.name} · ${extra.name} · ${money(price)}` });
      });
      return;
    }
    (section.items || []).forEach((item) => {
      const price = Number(item.price) || 0;
        if (price > 0) {
          const available = tireAvailable(item);
          const left = available === null ? '' : ` · ${qty(available)} en existencia`;
          options.push({ value: `${section.id}||${item.id}`, label: `${section.name} · ${item.name} · ${money(price)}${left}` });
        }
    });
  });
  tireProducts().forEach((product) => {
    const price = Number(product.price) || 0;
    const left = `${qty(Math.floor(Number(product.stock) || 0))} en existencia`;
    options.push({ value: `venta_llanta||${product.id}`, label: `Llantas · ${sayRin(product.name)} · ${price > 0 ? money(price) : 'sin precio'} · ${left}` });
  });
  options.push({ value: 'otros||', label: 'Otro servicio' });
  return options;
}

function catalogFromAccountsForm() {
  const form = document.querySelector('form[data-action="save-settings"]');
  if (!form) return catalog();
  const data = Object.fromEntries(new FormData(form));
  const sections = (catalog().sections || []).map((section) => {
    if (section.kind === 'rims') {
      const prices = {};
      (section.rims || []).forEach((rim) => {
        const key = `rim-${section.id}-${rim}`;
        prices[rim] = Object.prototype.hasOwnProperty.call(data, key) ? data[key] : (section.prices?.[rim] || 0);
      });
      const extras = (section.extras || []).map((extra) => ({
        ...extra,
        price: Object.prototype.hasOwnProperty.call(data, `extra-${section.id}-${extra.id}`) ? data[`extra-${section.id}-${extra.id}`] : extra.price,
      }));
      return { ...section, prices, extras };
    }
    if (section.kind === 'single') {
      const key = `single-${section.id}`;
      return { ...section, price: Object.prototype.hasOwnProperty.call(data, key) ? (data[key] || 0) : (section.price || 0) };
    }
    if (section.kind === 'list') {
      if (!Object.prototype.hasOwnProperty.call(data, 'tireCount')) return section;
      const count = Number(data.tireCount) || 0;
      const items = [];
      for (let index = 0; index < count; index += 1) {
        items.push({
          id: data[`tireId${index}`] || `llanta_${index + 1}`,
          name: data[`tireName${index}`] || '',
          price: data[`tirePrice${index}`] || 0,
          stock: data[`tireStock${index}`] ?? '',
        });
      }
      return { ...section, items };
    }
    return section;
  });
  return { patchExtra: catalog().patchExtra || 2, sections };
}

function catalogPriceEditor() {
  return (catalog().sections || []).filter((section) => section.kind === 'rims' || section.kind === 'single').map((section) => {
    let fields = '';
    if (section.kind === 'rims') {
      const rims = (section.rims || []).map((rim) => `<label class="field"><span>Rin ${rim}</span><input name="rim-${section.id}-${rim}" inputmode="decimal" value="${section.prices?.[rim] ? esc(section.prices[rim]) : ''}" placeholder="0"></label>`).join('');
      const extras = (section.extras || []).map((extra) => `<label class="field"><span>${esc(extra.name)}</span><input name="extra-${section.id}-${extra.id}" inputmode="decimal" value="${extra.price ? esc(extra.price) : ''}" placeholder="0"></label>`).join('');
      fields = `<div class="price-grid">${rims}${extras}</div>`;
    } else if (section.kind === 'single') {
      fields = `<label class="field"><span>Precio</span><input name="single-${section.id}" inputmode="decimal" value="${section.price ? esc(section.price) : ''}" placeholder="0"></label>`;
    }
    const note = section.id === 'reparacion' ? '<p class="muted">El precio de cada Rin es la reparación. Válvulas, a 5 dólares, es para el carro que solo viene a cambiarlas. Los parches y las válvulas adicionales se suman al registrar, a 2 dólares cada uno.</p>' : '';
    return `<div class="sale-section"><h3>${esc(section.name)}</h3>${note}${fields}</div>`;
  }).join('');
}

function tireFields() {
  const section = (catalog().sections || []).find((item) => item.id === 'venta_llanta') || { items: [] };
  const items = section.items || [];
  const rows = items.map((item, index) => `<div class="tire-row">
    <span>${index + 1}.</span>
    <input type="hidden" name="tireId${index}" value="${esc(item.id)}">
    <input name="tireName${index}" maxlength="80" value="${esc(item.name || '')}" placeholder="Modelo de la llanta">
    <input name="tirePrice${index}" inputmode="decimal" value="${item.price ? esc(item.price) : ''}" placeholder="Precio">
    <input name="tireStock${index}" inputmode="numeric" value="${tireAvailable(item) === null ? '' : esc(tireAvailable(item))}" placeholder="Cantidad">
    <button class="btn danger small" type="button" data-action="remove-tire" data-index="${index}">Quitar</button>
  </div>`).join('');
  return `${rows || '<p class="muted">Ninguna todavía. Agrega cada llanta con su precio.</p>'}
    <input type="hidden" name="tireCount" value="${items.length}">
    <button class="btn ghost small" type="button" data-action="add-tire">Agregar llanta</button>`;
}

function tireInventory() {
  return `<form data-action="save-settings">
    <div class="sale-section">
      <h3>Llantas</h3>
      <p class="muted">Escribe el modelo, el precio y cuántas hay. El precio queda en Registro de ventas. Cuando se vende, se descuenta esa cantidad.</p>
      ${tireFields()}
      <button class="btn" type="submit">Guardar llantas</button>
    </div>
  </form>`;
}

function tirePage() {
  return `<form data-action="save-settings">
    <p class="lead">Escribe el modelo, el precio y cuántas hay. Quitar la borra enseguida. Guardar llantas la deja en este teléfono y en los demás.</p>
    <div class="sale-section"><h3>Venta de llanta</h3>${tireFields()}</div>
    <button class="btn" type="submit">Guardar llantas</button>
  </form>`;
}

async function persistCatalogForm() {
  const form = document.querySelector('form[data-action="save-settings"]');
  const data = form ? Object.fromEntries(new FormData(form)) : {};
  const draft = catalogFromAccountsForm();
  const tires = draft.sections.find((section) => section.id === 'venta_llanta');
  const items = (tires?.items || []).map((item) => ({
    id: item.id,
    name: String(item.name || '').trim(),
    price: String(item.price ?? '').trim() === '' ? 0 : requireQty(item.price, 'El precio de la llanta'),
    stock: stockFromField(item.stock),
  })).filter((item) => item.name);
  const tireOnly = !form?.querySelector('[name^="rim-"]');
  if (state.user.role !== 'gerente' || tireOnly) {
    await api('/api/settings', { method: 'PUT', body: { tires: items } });
  } else {
    const sections = draft.sections.map((section) => {
      if (section.kind === 'rims') {
        const prices = {};
        (section.rims || []).forEach((rim) => { prices[rim] = optionalPrice(section.prices[rim], `El precio del Rin ${rim}`); });
        const extras = (section.extras || []).map((extra) => ({
          id: extra.id,
          name: extra.name,
          price: optionalPrice(extra.price, `El precio de ${extra.name}`),
        }));
        return { id: section.id, prices, extras };
      }
      if (section.kind === 'single') return { id: section.id, price: optionalPrice(section.price, `El precio de ${section.name}`) };
      return { id: section.id, items };
    });
    await api('/api/settings', { method: 'PUT', body: { businessName: data.businessName, currency: data.currency, catalog: { sections } } });
  }
  await refresh();
}

function stockFromField(value) {
  const text = String(value ?? '').trim();
  if (text === '') return null;
  if (!/^\d+$/.test(text)) throw new Error('La cantidad de llantas tiene que ser un número entero.');
  return Number(text);
}

function optionalPrice(value, label) {
  if (String(value ?? '').trim() === '') return 0;
  return requireQty(value, label);
}

function excelCell(value, type, style) {
  const kind = type || (typeof value === 'number' ? 'Number' : 'String');
  const text = kind === 'Number' ? String(Number(value) || 0) : esc(value ?? '');
  return `<Cell${style ? ` ss:StyleID="${style}"` : ''}><Data ss:Type="${kind}">${text}</Data></Cell>`;
}

function downloadWorkbook(filename, sheets) {
  const styles = `<Styles>
    <Style ss:ID="head"><Font ss:Bold="1" ss:Color="#FFFFFF"/><Interior ss:Color="#AB2125" ss:Pattern="Solid"/></Style>
    <Style ss:ID="day"><Font ss:Bold="1"/><Interior ss:Color="#F6E8E8" ss:Pattern="Solid"/></Style>
  </Styles>`;
  const body = sheets.map((sheet) => {
    const head = `<Row>${sheet.headers.map((header) => excelCell(header, 'String', 'head')).join('')}</Row>`;
    const rows = sheet.rows.map((row) => `<Row>${row.cells.map((cell) => excelCell(cell.value, cell.type, row.style)).join('')}</Row>`).join('');
    return `<Worksheet ss:Name="${esc(sheet.name)}"><Table>${head}${rows}</Table></Worksheet>`;
  }).join('');
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
${styles}${body}
</Workbook>`;
  const blob = new Blob([xml], { type: 'application/vnd.ms-excel' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function downloadExcel(filename, sheetName, headers, rows) {
  downloadWorkbook(filename, [{ name: sheetName, headers, rows: rows.map((cells) => ({ cells })) }]);
}

function exportInventory() {
  const products = inventoryRows(state.products);
  downloadExcel(`Inventario ${todayISO()}.xls`, 'Inventario', [
    'Producto', 'Categoría', 'Descripción', 'Precio', 'Existencia', 'Mínimo', 'Estado', 'Nota',
  ], products.map((product) => [
    { value: sayRin(product.name) },
    { value: categoryName(product) },
    { value: sayRin(product.description || '') },
    { value: Number(product.price) || 0, type: 'Number' },
    { value: Number(product.stock) || 0, type: 'Number' },
    { value: Number(product.minStock) || 0, type: 'Number' },
    { value: statusOf(product).label },
    { value: sayRin(product.note || '') },
  ]));
  showToast('Excel del inventario descargado.');
}

function paymentText(sale) {
  if (!Array.isArray(sale.payments) || !sale.payments.length) return '—';
  return sale.payments.map((item) => `${METHOD_LABEL[item.method] || item.method} ${money(item.amount)}`).join(' + ');
}

function salesRegister() {
  const manager = state.user.role === 'gerente';
  const mine = manager ? state.sales : state.sales.filter((sale) => sale.employeeId === state.user.id);
  const rows = [...mine].filter((sale) => sale.date === state.day).sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  const daySales = rows.filter((sale) => !sale.voided);
  const people = salesByPerson(daySales);
  const dayPay = collectedOf(daySales);
  const dayTotal = roundMoney(daySales.reduce((sum, sale) => sum + (Number(sale.total) || 0), 0));
  const tipsTotal = roundMoney(daySales.reduce((sum, sale) => sum + (Number(sale.tip) || 0), 0));
  const owedFor = (emp, item) => {
    const mode = emp ? payModeOf(emp) : 'porcentaje';
    if (mode === 'otros') return item.tips;
    if (mode === 'salario') return (Number(emp.dailySalary) || 0) + item.tips;
    if (mode === 'otro') return (Number(emp.otherPay) || 0) + item.tips;
    if (mode === 'ambos') return (Number(emp.dailySalary) || 0) + item.pay + item.tips;
    if (mode === 'ausente') return item.tips;
    return item.pay + item.tips;
  };
  const payTotal = roundMoney([...people.values()].reduce((sum, item) => {
    const emp = state.employees.find((person) => person.id === item.id);
    return sum + owedFor(emp, item);
  }, 0));
  const summary = [...people.values()].map((item) => {
    const emp = state.employees.find((person) => person.id === item.id);
    const mode = emp ? payModeOf(emp) : 'porcentaje';
    const amount = owedFor(emp, item);
    const label = mode === 'salario' ? 'salario' : mode === 'otro' ? (emp.otherNote || 'otros') : mode === 'otros' ? `paga ${money(Number(emp.otherAmount) || 0)} al negocio` : 'porcentaje';
    return `<div class="stat accent"><span>${esc(item.name)} · ${item.count} · ${label}${item.tips ? ` · propina ${money(item.tips)}` : ''}</span><strong>${money(roundMoney(amount))}</strong></div>`;
  }).join('');
  const waiting = state.sales.filter((sale) => String(sale.date || '') < todayISO()).length;
  const sheetNote = waiting
    ? `<p class="muted">${waiting} venta${waiting === 1 ? '' : 's'} de días anteriores sigue${waiting === 1 ? '' : 'n'} en el sitio. Se guardan al abrir el inventario.</p>`
    : '';
  const sections = salesSections(manager);
  const shiftLabel = (sale) => (sale.shift === 'noche' ? 'Noche' : sale.shift === 'dia' ? 'Día' : '—');
  const table = rows.length ? `<div class="table-wrap"><table class="sheet">
      <thead><tr>
        <th>Fecha</th><th>Turno</th>${manager ? '<th>Empleado</th>' : ''}
        <th>Servicio</th><th>Modelo</th><th>Descripción</th><th>Descuento</th><th>Propina</th><th>Pago</th><th>Total</th><th>Porcentaje</th><th></th>
      </tr></thead>
      <tbody>${rows.map((sale) => `<tr class="${sale.voided ? 'void' : ''}">
        <td data-label="Fecha">${esc(formatDate(sale.date))}</td>
        <td data-label="Turno">${shiftLabel(sale)}</td>
        ${manager ? `<td data-label="Empleado">${esc(sale.employeeName || '')}</td>` : ''}
        <td data-label="Servicio">${esc(sayRin(sale.serviceName || sale.productName || '—'))}</td>
        <td data-label="Modelo">${esc(sale.carModel || '—')}</td>
        <td data-label="Descripción">${esc(sayRin(sale.description || '—'))}</td>
        <td data-label="Descuento">${money(sale.discount || 0)}</td>
        <td data-label="Propina">${money(sale.tip || 0)}</td>
        <td data-label="Pago">${paymentText(sale)}</td>
        <td data-label="Total">${money(sale.total)}</td>
        <td data-label="Porcentaje">${money(sale.voided || sale.payMode === 'salario' || sale.payMode === 'otros' ? 0 : sale.commissionAmount)}${tireAside(sale)}</td>
        <td class="actions" data-label="Acciones">${sale.voided ? '<small>Anulada</small>' : `<button class="btn ghost small" type="button" data-action="delete-sale" data-id="${esc(sale.id)}">Quitar</button>`}</td>
      </tr>`).join('')}</tbody>
    </table></div>`     : '<div class="empty">No hay ventas en este día.</div>';
  return `${manager ? demoBanner() : ''}
    <p class="lead">Elige el servicio. En el mismo carro puedes agregar otro, como reparación y revisión. También van el turno, el descuento y la propina.</p>
    <div class="section-head"><h2>${esc(dayName(state.day))}</h2>${daySelect()}</div>
    ${sheetNote}
    <section class="strip">
      <div><span>Total del día</span><strong>${money(dayTotal)}</strong></div>
      <div><span>Yappy</span><strong>${money(dayPay.yappy)}</strong></div>
      <div><span>Efectivo</span><strong>${money(dayPay.efectivo)}</strong></div>
      ${dayPay.transferencia > 0 ? `<div><span>Transferencia</span><strong>${money(dayPay.transferencia)}</strong></div>` : ''}
      <div><span>Pago a empleados</span><strong>${money(payTotal)}</strong></div>
      <div><span>Propinas</span><strong>${money(tipsTotal)}</strong></div>
    </section>
    ${earningsBoard(state.day)}
    ${sections}
    <div class="stats">${summary || `<div class="stat accent"><span>Pago de hoy</span><strong>${money(0)}</strong></div>`}</div>
    ${manager ? paySplit(state.day) : ''}
    ${table}`;
}

function salesSections(manager) {
  const saved = state.settings.catalog;
  const blocks = (saved?.sections || []).filter((section) => section.id !== 'venta_llanta').map((section) => {
    let body = '';
    if (section.kind === 'rims') {
      const rims = (section.rims || []).map((rim) => {
        const price = Number(section.prices?.[rim]) || 0;
        return `<button class="btn ghost" type="button" data-action="pick-option" data-section="${section.id}" data-rim="${rim}">Rin ${rim} · ${priceLabel(price)}</button>`;
      }).join('');
      const extras = (section.extras || []).map((extra) => {
        const price = Number(extra.price) || 0;
        return `<button class="btn ghost" type="button" data-action="pick-option" data-section="${section.id}" data-rim="${esc(extra.id)}">${esc(extra.name)} · ${priceLabel(price)}</button>`;
      }).join('');
      body = `<div class="rim-grid">${rims}${extras}</div>`;
    } else {
      const items = section.items || [];
      body = items.length
        ? `<div class="rim-grid">${items.map((item, index) => {
          const price = Number(item.price) || 0;
          const available = tireAvailable(item);
          const left = available === null ? 'sin conteo' : `${qty(available)} en existencia`;
          return `<button class="btn ghost" type="button" data-action="pick-option" data-section="${section.id}" data-item="${esc(item.id)}">${index + 1}. ${esc(item.name)} · ${priceLabel(price)} · ${left}</button>`;
        }).join('')}</div>`
        : `<p class="muted">Agrega el modelo, el precio y la cantidad en Inventario.</p>`;
    }
    const note = section.id === 'reparacion'
      ? `<p class="muted">Elige el Rin. Si el carro solo viene a cambiar válvulas, elige Válvulas: son ${money(5)}. Abajo, los parches y las válvulas que van con otra reparación suman ${money(2)} cada uno.</p>`
      : (section.id === 'lujo'
        ? '<p class="muted">Rin 14 y 15, y del 16 al 20.</p>'
        : (section.id === 'venta_llanta' ? '<p class="muted">Elige la llanta de la lista.</p>' : '<p class="muted">Elige el Rin.</p>'));
    return `<div class="sale-section"><h3>${esc(section.name)}</h3>${note}${body}</div>`;
  }).join('');
  return `${blocks}${tireSalesSection()}<div class="sale-section"><h3>Otros</h3><div class="rim-grid"><button class="btn ghost" type="button" data-action="pick-option" data-section="otros">Describir otra venta</button></div></div>`;
}

function tireSalesSection() {
  const items = tireProducts();
  const body = items.length
    ? `<div class="rim-grid">${items.map((product) => {
      const price = Number(product.price) || 0;
      const left = `${qty(Math.floor(Number(product.stock) || 0))} en existencia`;
      return `<button class="btn ghost" type="button" data-action="pick-option" data-section="venta_llanta" data-item="${esc(product.id)}">${esc(sayRin(product.name))} · ${priceLabel(price)} · ${left}</button>`;
    }).join('')}</div>`
    : '<p class="muted">En Inventario, al agregar un producto, elige Llanta. El modelo aparece aquí.</p>';
  return `<div class="sale-section"><h3>Llantas</h3><p class="muted">Son las llantas del inventario. Al vender una, se descuenta y el registro se guarda en la hoja, con el Yappy y el efectivo por separado.</p>${body}</div>`;
}

function counterField(label, field, value, unitPrice) {
  const count = patchCount(value);
  const shown = count === null ? esc(value || '0') : String(count);
  return `<div class="field">
    <span>${label}</span>
    <div class="counter">
      <button class="step" type="button" data-action="step-extra" data-field="${field}" data-dir="-1" aria-label="Quitar uno">−</button>
      <strong>${shown}</strong>
      <button class="step" type="button" data-action="step-extra" data-field="${field}" data-dir="1" aria-label="Agregar uno">+</button>
    </div>
    <p class="muted">${count ? `Suma ${money(roundMoney((count || 0) * unitPrice))}.` : 'Si no se usó, déjalo en cero.'} Cada una suma ${money(unitPrice)}.</p>
  </div>`;
}

function captureSaleFields() {
  const draft = state.saleDraft;
  const model = document.getElementById('sale-model');
  const employee = document.getElementById('sale-employee');
  const discount = document.getElementById('sale-discount');
  const tip = document.getElementById('sale-tip');
  if (model) draft.carModel = model.value;
  if (discount) draft.discount = discount.value;
  if (tip) draft.tip = tip.value;
  if (employee) draft.employeeId = employee.value;
  (draft.lines || []).forEach((line, index) => {
    const price = document.getElementById(`line-price-${index}`);
    const desc = document.getElementById(`line-desc-${index}`);
    const count = document.getElementById(`line-qty-${index}`);
    if (price) line.customPrice = price.value;
    if (desc) line.description = desc.value;
    if (count) line.qty = count.value;
  });
  PAY_METHODS.forEach((method) => {
    const field = document.getElementById(`pay-${method}`);
    if (field) draft.amounts[method] = field.value;
  });
}

function saleFloat() {
  const draft = state.saleDraft;
  const quote = quoteTicket(draft);
  const checks = PAY_METHODS.map((method) => `<label><input type="checkbox" data-action="pay-method" data-method="${method}" ${draft.methods.includes(method) ? 'checked' : ''}> ${METHOD_LABEL[method]}</label>`).join('');
  const amounts = draft.methods.map((method) => `<label class="field"><span>Monto en ${METHOD_LABEL[method]}</span><input id="pay-${method}" inputmode="decimal" value="${esc(draft.amounts[method] || '')}" required></label>`).join('');
  const people = state.employees.filter((emp) => emp.active !== false);
  if (state.user.role === 'empleado' && !people.some((emp) => emp.id === state.user.id)) people.unshift(state.user);
  const who = `<label class="field"><span>Empleado</span><select id="sale-employee">${people.map((emp) => `<option value="${esc(emp.id)}" ${emp.id === draft.employeeId ? 'selected' : ''}>${esc(emp.name)}${isNightShift(emp.id, state.day) ? ' · Turno de la noche' : ''} · ${payLabel(emp)}</option>`).join('')}</select></label>`;
  const lines = (draft.lines || []).map((line, index) => {
    const quoted = quote.lines[index] || quoteLine(line);
    const otros = line.sectionId === 'otros';
    const tire = line.sectionId === 'venta_llanta';
    return `<div class="ticket-line"><span>${esc(sayRin(quoted.title))} · ${money(quoted.base)}</span><button class="btn ghost small" type="button" data-action="remove-line" data-index="${index}" ${draft.lines.length === 1 ? 'disabled' : ''}>Quitar</button></div>
      ${tire ? `<label class="field"><span>Cantidad de llantas</span><input id="line-qty-${index}" inputmode="numeric" value="${esc(line.qty || '1')}"></label>` : ''}
      ${otros ? `<label class="field"><span>Descripción</span><textarea id="line-desc-${index}" maxlength="300">${esc(line.description || '')}</textarea></label><label class="field"><span>Valor</span><input id="line-price-${index}" inputmode="decimal" value="${esc(line.customPrice || '')}" placeholder="0"></label>` : ''}`;
  }).join('');
  const choices = serviceChoices().map((option) => `<option value="${esc(option.value)}">${esc(option.label)}</option>`).join('');
  const typed = roundMoney(draft.methods.reduce((sum, method) => sum + (parseQty(draft.amounts[method]) || 0), 0));
  const priceLine = quote.total > 0
    ? `Servicios ${money(quote.subtotal)}${quote.discount ? ` − descuento ${money(quote.discount)}` : ''}. A cobrar ${money(quote.total)}.${quote.tip ? ` Propina ${money(quote.tip)}, aparte del cobro.` : ''} Los montos tienen que sumar ${money(quote.total)}.`
    : unpricedLine(draft, quote) >= 0
    ? `${typed > 0 ? `A cobrar ${money(typed)}, según lo anotado en el pago.` : 'Escribe el valor del trabajo o el monto del pago. Si no se cobró nada, déjalo vacío.'} La propina queda aparte, para el empleado.`
    : 'Si el descuento deja el servicio en cero, no hace falta anotar un pago. La propina queda aparte, para el empleado.';
  return `<form class="bubble" data-action="save-sale">
    <h2>${esc(sayRin(quote.title))}</h2>
    <p class="muted">${priceLine}</p>
    <div class="field"><span>Turno</span></div>
    <div class="pay-options">
      <label><input type="radio" name="shift" value="dia" ${draft.shift !== 'noche' ? 'checked' : ''}> Día</label>
      <label><input type="radio" name="shift" value="noche" ${draft.shift === 'noche' ? 'checked' : ''}> Noche</label>
    </div>
    ${who}
    ${campoSucursal()}
    ${lines}
    <label class="field"><span>Agregar otro servicio del mismo carro</span><select id="extra-service">${choices}</select></label>
    <button class="btn ghost small" type="button" data-action="add-service">Agregar servicio</button>
    ${counterField('Parches', 'extraPatches', draft.extraPatches, quote.patch)}
    ${counterField('Válvulas', 'extraValves', draft.extraValves, quote.valve)}
    ${quote.invalid ? '<p class="form-error">Usa un número entero de 0 a 30.</p>' : ''}
    <div class="split">
      <label class="field"><span>Descuento</span><input id="sale-discount" inputmode="decimal" value="${esc(draft.discount || '')}" placeholder="0"></label>
      <label class="field"><span>Propina del empleado</span><input id="sale-tip" inputmode="decimal" value="${esc(draft.tip || '')}" placeholder="0"></label>
    </div>
    <label class="field"><span>Modelo del carro</span><input id="sale-model" maxlength="80" value="${esc(draft.carModel || '')}" required></label>
    <div class="field"><span>Método de pago</span><small class="muted">Máximo dos. Yappy, efectivo o transferencia.</small></div>
    <div class="pay-options">${checks}</div>
    <div class="pay-amounts">${amounts}</div>
    <p class="form-error" data-form-error hidden></p>
    <div class="dialog-actions">
      <button class="btn ghost" type="button" data-action="close-modal">Cerrar</button>
      <button class="btn" type="submit">Registrar venta</button>
    </div>
  </form>`;
}

function modalHtml() {
  if (!state.modal) return '';
  if (state.modal.type === 'registro') return `<div class="float-layer">${saleFloat()}</div>`;
  const inner = modalInner();
  return inner ? `<div class="backdrop">${inner}</div>` : '';
}

function modalInner() {
  const type = state.modal.type;
  if (type === 'product') return productModal();
  if (type === 'sale') return saleModal();
  if (type === 'payment') return paymentModal();
  if (type === 'account') return accountModal();
  if (type === 'me') return meModal();
  return '';
}

function productModal() {
  const product = state.products.find((item) => item.id === state.modal.id) || {};
  const name = sayRin(product.name || '');
  const isTire = product.id ? isTireCategory(product.category) : false;
  const kind = product.id ? (isTire ? 'llanta' : 'otra') : '';
  return `<form class="dialog wide" data-action="save-product">
    <h2>${product.id ? 'Editar producto' : 'Nuevo producto'}</h2>
    <p class="muted">Elige si es una llanta o es otra cosa. La llanta queda en Registro de ventas.</p>
    <div class="pay-options">
      <label><input type="radio" name="kind" value="llanta" ${kind === 'llanta' ? 'checked' : ''}> Llanta</label>
      <label><input type="radio" name="kind" value="otra" ${kind === 'otra' ? 'checked' : ''}> Otra cosa</label>
    </div>
    <label class="field" id="product-kind-other" ${kind === 'otra' ? '' : 'hidden'}><span>Qué es</span><input name="category" maxlength="40" value="${kind === 'otra' ? esc(sayRin(product.category || '')) : ''}" placeholder="Por ejemplo, aceite o herramienta"></label>
    <div class="split">
      <div>
        ${previewBox(name || 'Nuevo')}
        <div class="inline-actions" style="margin:10px 0">
          <label class="btn ghost small file">Poner imagen<input id="product-image" type="file" accept="image/png,image/jpeg,image/webp,image/gif"></label>
          <button class="btn ghost small" type="button" data-action="clear-image">Quitar</button>
        </div>
      </div>
      <div>
        <label class="field"><span>${kind === 'llanta' || !product.id ? 'Modelo' : 'Nombre'}</span><input id="product-name" name="name" maxlength="80" value="${esc(name)}" required></label>
      </div>
    </div>
    <label class="field"><span>Descripción</span><textarea name="description" maxlength="500">${esc(sayRin(product.description || ''))}</textarea></label>
    <div class="split">
      <label class="field"><span>Precio</span><input name="price" inputmode="decimal" value="${esc(product.price ?? '')}" required></label>
      <label class="field"><span>Existencias</span><input name="stock" inputmode="decimal" value="${esc(product.stock ?? '')}" required></label>
    </div>
    <div class="split">
      <label class="field"><span>Avisar cuando quede en</span><input name="minStock" inputmode="decimal" value="${esc(product.minStock ?? 3)}" required></label>
      <label class="field"><span>Nota de lo que falta</span><input name="note" maxlength="200" value="${esc(sayRin(product.note || ''))}"></label>
    </div>
    <p class="form-error" data-form-error hidden></p>
    <div class="dialog-actions">
      <button class="btn ghost" type="button" data-action="close-modal">Cancelar</button>
      <button class="btn" type="submit">Guardar producto</button>
    </div>
  </form>`;
}

function previewBox(name) {
  const src = safeImage(draftImage);
  const style = src ? '' : ` style="background:${tint(name || 'Nuevo')}"`;
  const inner = src ? `<img alt="" src="${src}">` : `<span>${esc(initials(name || 'Nuevo'))}</span>`;
  return `<div id="preview" class="photo preview"${style}>${inner}</div>`;
}

function saleModal() {
  const products = [...state.products].sort((a, b) => a.name.localeCompare(b.name, 'es'));
  const options = products.map((product) => `<option value="${esc(product.id)}" ${product.id === state.saleDraft.productId ? 'selected' : ''} ${product.stock <= 0 ? 'disabled' : ''}>${esc(sayRin(product.name))} · ${qty(product.stock)}</option>`).join('');
  const employees = state.employees.filter((item) => item.active);
  const employeeField = state.user.role === 'gerente'
    ? `<label class="field"><span>Comisión para</span><select id="sale-employee" name="employeeId"><option value="">Sin empleado, no genera comisión</option>${employees.map((emp) => `<option value="${esc(emp.id)}" ${emp.id === state.saleDraft.employeeId ? 'selected' : ''}>${esc(emp.name)}${isNightShift(emp.id, state.day) ? ' · Turno de la noche' : ''} · ${percentLabel(emp.commissionPercent)}</option>`).join('')}</select></label>`
    : `<p>Se aplica tu porcentaje de ${percentLabel(state.user.commissionPercent)}.</p>`;
  return `<form class="dialog" data-action="save-sale">
    <h2>Registrar venta</h2>
    <p class="muted">Descuenta la existencia y guarda la comisión con el porcentaje de hoy.</p>
    <label class="field"><span>Producto</span><select id="sale-product" name="productId" required><option value="">Elige</option>${options}</select></label>
    <label class="field"><span>Cantidad</span><input id="sale-qty" name="quantity" inputmode="decimal" value="${esc(state.saleDraft.quantity)}" required></label>
    ${employeeField}
    <div class="preview-box">${salePreview()}</div>
    <p class="form-error" data-form-error hidden></p>
    <div class="dialog-actions">
      <button class="btn ghost" type="button" data-action="close-modal">Cancelar</button>
      <button class="btn" type="submit">Registrar</button>
    </div>
  </form>`;
}

function salePercent() {
  if (state.user.role === 'empleado') return Number(state.user.commissionPercent) || 0;
  const emp = state.employees.find((item) => item.id === state.saleDraft.employeeId);
  return emp ? Number(emp.commissionPercent) || 0 : 0;
}

function salePreview() {
  const product = state.products.find((item) => item.id === state.saleDraft.productId);
  if (!product) return '<p class="muted">Elige un producto para ver el total.</p>';
  const quantity = parseQty(state.saleDraft.quantity);
  if (!Number.isFinite(quantity) || quantity <= 0) return '<p class="warn">Escribe una cantidad mayor que cero.</p>';
  if (quantity > Number(product.stock)) return '<p class="warn">No hay suficiente existencia.</p>';
  const total = roundMoney(product.price * quantity);
  const percent = salePercent();
  return `<p>Total de la venta <strong>${money(total)}</strong></p><p>Comisión ${percentLabel(percent)} <strong>${money(roundMoney(total * percent / 100))}</strong></p>`;
}

function paymentModal() {
  const emp = state.employees.find((item) => item.id === state.modal.employeeId);
  if (!emp) return '';
  const life = sumEmployee(emp, 'all');
  return `<form class="dialog" data-action="save-payment">
    <h2>Pago a ${esc(emp.name)}</h2>
    <p class="muted">Saldo actual: ${esc(owedText(life.owed))}.</p>
    <label class="field"><span>Valor</span><input name="amount" inputmode="decimal" required></label>
    <label class="field"><span>Fecha</span><input type="date" name="date" value="${todayISO()}" required></label>
    <label class="field"><span>Nota</span><input name="notes" maxlength="200" placeholder="Pago de la quincena"></label>
    <p class="form-error" data-form-error hidden></p>
    <div class="dialog-actions">
      <button class="btn ghost" type="button" data-action="close-modal">Cancelar</button>
      <button class="btn" type="submit">Guardar pago</button>
    </div>
  </form>`;
}

function accountModal() {
  const emp = state.employees.find((item) => item.id === state.modal.id);
  const mode = emp ? payModeOf(emp) : 'porcentaje';
  const picked = mode === 'salario' || mode === 'otros' || mode === 'otro' ? mode : 'porcentaje';
  return `<form class="dialog" data-action="save-employee">
    <h2>${emp ? 'Editar empleado' : 'Nuevo empleado'}</h2>
    <p class="muted">Elige una sola: porcentaje, salario, que él te pague, u otros.</p>
    <label class="field"><span>Nombre</span><input name="name" maxlength="60" value="${esc(emp?.name || '')}" required></label>
    <label class="field"><span>Usuario</span><input name="username" maxlength="20" value="${esc(emp?.username || '')}" required></label>
    <label class="field"><span>Contraseña</span><span class="secret"><input name="password" type="password" autocomplete="new-password" minlength="4" ${emp ? '' : 'required'} placeholder="${emp ? 'Déjala en blanco para no cambiarla' : 'Mínimo 4 caracteres'}"><button class="btn ghost small" type="button" data-action="toggle-password">Ver</button></span></label>
    ${emp ? '' : '<label class="field"><span>Repetir contraseña</span><span class="secret"><input name="passwordRepeat" type="password" autocomplete="new-password" minlength="4" required placeholder="La misma contraseña"><button class="btn ghost small" type="button" data-action="toggle-password">Ver</button></span></label>'}
    <div class="pay-options">
      <label><input type="radio" name="payMode" value="porcentaje" ${picked === 'porcentaje' ? 'checked' : ''}> Porcentaje de las ventas</label>
      <label><input type="radio" name="payMode" value="salario" ${picked === 'salario' ? 'checked' : ''}> Salario por día</label>
      <label><input type="radio" name="payMode" value="otros" ${picked === 'otros' ? 'checked' : ''}> Él me paga</label>
      <label><input type="radio" name="payMode" value="otro" ${picked === 'otro' ? 'checked' : ''}> Otros</label>
    </div>
    <label class="field" id="pay-percent" ${picked === 'porcentaje' ? '' : 'hidden'}><span>Porcentaje %</span><input name="commissionPercent" inputmode="decimal" value="${esc(emp?.commissionPercent ?? 10)}"></label>
    <label class="field" id="pay-salary" ${picked === 'salario' ? '' : 'hidden'}><span>Salario por día</span><input name="dailySalary" inputmode="decimal" value="${esc(emp?.dailySalary || '')}" placeholder="0"></label>
    <label class="field" id="pay-other" ${picked === 'otros' ? '' : 'hidden'}><span>Cuánto te paga</span><input name="otherAmount" inputmode="decimal" value="${esc(emp?.otherAmount || '')}" placeholder="0"></label>
    <div id="pay-custom" ${picked === 'otro' ? '' : 'hidden'}>
      <label class="field"><span>Descripción</span><input name="otherNote" maxlength="80" value="${esc(emp?.otherNote || '')}" placeholder="Qué es este pago"></label>
      <label class="field"><span>Monto</span><input name="otherPay" inputmode="decimal" value="${esc(emp?.otherPay || '')}" placeholder="0"></label>
    </div>
    <label class="check"><input type="checkbox" name="active" ${emp && emp.active === false ? '' : 'checked'}> Puede iniciar sesión</label>
    <p class="form-error" data-form-error hidden></p>
    <div class="dialog-actions">
      <button class="btn ghost" type="button" data-action="close-modal">Cancelar</button>
      <button class="btn" type="submit">Guardar cuenta</button>
    </div>
  </form>`;
}

function meModal() {
  return `<div class="dialog">
    <h2>Mi cuenta</h2>
    <form data-action="save-profile">
      <label class="field"><span>Nombre</span><input name="name" maxlength="60" value="${esc(state.user.name)}" required></label>
      <label class="field"><span>Usuario</span><input name="username" maxlength="20" value="${esc(state.user.username)}" required></label>
      <button class="btn" type="submit">Guardar datos</button>
    </form>
    <form data-action="save-password" style="margin-top:18px">
      <label class="field"><span>Contraseña actual</span><input name="currentPassword" type="password" autocomplete="current-password" required></label>
      <label class="field"><span>Nueva contraseña</span><input name="newPassword" type="password" autocomplete="new-password" required></label>
      <label class="field"><span>Repetir nueva</span><input name="repeat" type="password" autocomplete="new-password" required></label>
      <p class="form-error" data-form-error hidden></p>
      <div class="dialog-actions">
        <button class="btn ghost" type="button" data-action="close-modal">Cerrar</button>
        <button class="btn" type="submit">Cambiar contraseña</button>
      </div>
    </form>
  </div>`;
}

function render() {
  const active = document.activeElement;
  const keepFocus = ['search', 'sale-model', 'sale-discount', 'sale-tip', 'pay-yappy', 'pay-efectivo', 'pay-transferencia'];
  const restore = active && (keepFocus.includes(active.id) || /^line-(desc|price)-\d+$/.test(active.id))
    ? { id: active.id, start: active.selectionStart, end: active.selectionEnd }
    : null;
  const app = document.getElementById('app');
  if (state.booting) {
    app.innerHTML = '<div class="boot">Abriendo el inventario…</div>';
    return;
  }
  app.innerHTML = state.user ? shell() : loginView();
  document.title = state.user ? `${state.settings.businessName} · Inventario` : 'Inventario';
  if (restore) {
    const field = document.getElementById(restore.id);
    if (field) {
      field.focus();
      if (typeof restore.start === 'number' && field.setSelectionRange) field.setSelectionRange(restore.start, restore.end);
    }
  }
}

function requireQty(value, label) {
  const n = parseQty(value);
  if (!Number.isFinite(n)) {
    const error = new Error(`${label} no es válido.`);
    throw error;
  }
  return n;
}

function nightPick(duty) {
  const salary = !(Number(duty?.quota) > 0) && Number(duty?.salary) > 0;
  const amount = salary ? duty.salary : (Number(duty?.quota) > 0 ? duty.quota : '');
  return `<div class="night-choice">
      <label><input type="radio" name="nightMode" value="cuota" ${salary ? '' : 'checked'}> Cuota</label>
      <label><input type="radio" name="nightMode" value="salario" ${salary ? 'checked' : ''}> Salario</label>
    </div>
    <label class="field"><span data-night-label>${salary ? 'Salario de la noche' : 'Cuota de la noche'}</span><input name="amount" inputmode="decimal" value="${amount === '' ? '' : esc(amount)}" required></label>`;
}

function nightAmounts(data) {
  const salary = data.nightMode === 'salario';
  const label = salary ? 'El salario de la noche' : 'La cuota';
  const amount = requireQty(data.amount, label);
  if (!(amount > 0)) throw new Error(salary ? 'Escribe el salario de la noche.' : 'Escribe la cuota de la noche.');
  return salary ? { quota: 0, salary: amount } : { quota: amount, salary: 0 };
}

async function onClick(event) {
  if (event.target.classList?.contains('backdrop') || event.target.classList?.contains('float-layer')) {
    state.modal = null;
    render();
    return;
  }
  const el = event.target.closest('[data-action]');
  if (!el || el.closest('form') && el.type === 'submit') return;
  const action = el.dataset.action;
  try {
    if (action === 'go') {
      const next = el.dataset.view;
      const same = state.view === next;
      state.view = next;
      render();
      if (!same && state.user) refresh().catch(() => {});
    } else if (action === 'go-filter') {
      state.filter = el.dataset.filter || 'todos';
      state.view = 'inventario';
      render();
    } else if (action === 'filter') {
      state.filter = el.dataset.filter;
      render();
    } else if (action === 'category') {
      state.category = el.dataset.category || 'todas';
      render();
    } else if (action === 'expand') {
      state.expandedId = state.expandedId === el.dataset.id ? null : el.dataset.id;
      render();
    } else if (action === 'toggle-employee' || action === 'open-and-go') {
      state.openEmployee = state.openEmployee === el.dataset.id && action !== 'open-and-go' ? null : el.dataset.id;
      if (action === 'open-and-go') state.view = 'equipo';
      render();
    } else if (action === 'close-modal') {
      state.modal = null;
      render();
    } else if (action === 'toggle-password') {
      const input = el.parentElement.querySelector('input');
      if (input) {
        input.type = input.type === 'password' ? 'text' : 'password';
        el.textContent = input.type === 'password' ? 'Ver' : 'Ocultar';
      }
    } else if (action === 'my-account') {
      state.modal = { type: 'me' };
      render();
    } else if (action === 'export-inventory') {
      exportInventory();
    } else if (action === 'new-product') {
      openProduct(null);
    } else if (action === 'edit-product') {
      openProduct(el.dataset.id);
    } else if (action === 'clear-image') {
      draftImage = '';
      const name = document.querySelector('#product-name')?.value || 'Nuevo';
      document.getElementById('preview')?.replaceWith(document.createRange().createContextualFragment(previewBox(name)).firstChild);
    } else if (action === 'new-employee') {
      state.modal = { type: 'account', id: null };
      render();
    } else if (action === 'edit-employee') {
      state.modal = { type: 'account', id: el.dataset.id };
      render();
    } else if (action === 'sale') {
      openSale(el.dataset.id);
    } else if (action === 'pay') {
      state.modal = { type: 'payment', employeeId: el.dataset.id };
      render();
    } else if (action === 'logout') {
      await api('/api/logout', { method: 'POST', body: {} });
      resetSession();
      render();
    } else if (action === 'delete-product') {
      if (!confirm('¿Eliminar este producto del inventario?')) return;
      await api(`/api/products/${el.dataset.id}`, { method: 'DELETE' });
      await refresh();
      showToast('Producto eliminado.');
    } else if (action === 'bump' || action === 'agotado') {
      const body = action === 'agotado'
        ? { stock: 0, updateNote: false }
        : { delta: Number(el.dataset.delta), updateNote: false };
      await api(`/api/products/${el.dataset.id}/stock`, { method: 'PUT', body });
      await refresh();
      showToast(action === 'agotado' ? 'Marcado como agotado.' : 'Existencia actualizada.');
    } else if (action === 'delete-night') {
      if (!confirm('¿Quitar a esta persona de la noche?')) return;
      await api(`/api/night-duties/${el.dataset.id}`, { method: 'DELETE' });
      await refresh();
      showToast('Noche quitada.');
    } else if (action === 'delete-shift') {
      if (!confirm('¿Quitar estas horas?')) return;
      await api(`/api/shifts/${el.dataset.id}`, { method: 'DELETE' });
      await refresh();
    } else if (action === 'pick-option') {
      const sectionId = el.dataset.section;
      const rim = el.dataset.rim || '';
      const itemId = el.dataset.item || '';
      if (sectionId !== 'otros') {
        const quote = quoteSelection({ sectionId, rim, itemId, extraPatches: '0' });
        if (!(quote.total > 0)) {
          showToast('Esa opción todavía no tiene precio. Si es una llanta, anótala en Inventario.', 'err');
          return;
        }
      }
      if (sectionId === 'venta_llanta') {
        const tire = tireById(itemId);
        const available = tireAvailable(tire);
        if (available !== null && available < 1) {
          showToast(`No quedan ${tire.name}. Hay 0.`, 'err');
          return;
        }
      }
      const first = state.employees.find((item) => item.active !== false);
      state.saleDraft = {
        lines: [{ sectionId, rim, itemId, customPrice: '', description: '', qty: '1' }],
        extraPatches: '0',
        extraValves: '0',
        carModel: '',
        shift: 'dia',
        discount: '',
        tip: '',
        methods: [],
        amounts: { yappy: '', efectivo: '', transferencia: '' },
        employeeId: state.user.role === 'empleado' ? state.user.id : (first?.id || ''),
      };
      state.modal = { type: 'registro' };
      render();
    } else if (action === 'add-service') {
      captureSaleFields();
      const select = document.getElementById('extra-service');
      const [sectionId, rim, itemId] = String(select?.value || '').split('|');
      if (!sectionId) return;
      if (sectionId !== 'otros') {
        const quote = quoteSelection({ sectionId, rim, itemId, extraPatches: '0' });
        if (!(quote.total > 0)) {
          showToast('Esa opción todavía no tiene precio. Si es una llanta, anótala en Inventario.', 'err');
          return;
        }
      }
      if (sectionId === 'venta_llanta') {
        const tire = tireById(itemId);
        const available = tireAvailable(tire);
        if (available !== null && available < 1) {
          showToast(`No quedan ${tire.name}. Hay 0.`, 'err');
          return;
        }
      }
      if (state.saleDraft.lines.length >= 8) {
        showToast('En un mismo carro se pueden anotar hasta 8 servicios.', 'err');
        return;
      }
      state.saleDraft.lines.push({ sectionId, rim: rim || '', itemId: itemId || '', customPrice: '', description: '', qty: '1' });
      render();
    } else if (action === 'remove-line') {
      captureSaleFields();
      if (state.saleDraft.lines.length > 1) state.saleDraft.lines.splice(Number(el.dataset.index), 1);
      render();
    } else if (action === 'delete-employee') {
      const emp = state.employees.find((item) => item.id === el.dataset.id);
      if (!emp) return;
      if (!confirm(`¿Borrar a ${emp.name}? Las ventas que ya hizo se quedan en el registro.`)) return;
      await api(`/api/employees/${emp.id}`, { method: 'DELETE' });
      await refresh();
      showToast('Empleado borrado.');
    } else if (action === 'step-extra') {
      const field = el.dataset.field;
      const current = patchCount(state.saleDraft[field]) || 0;
      const next = Math.max(0, Math.min(30, current + Number(el.dataset.dir)));
      state.saleDraft[field] = String(next);
      render();
    } else if (action === 'add-tire') {
      const next = catalogFromAccountsForm();
      const tires = next.sections.find((section) => section.id === 'venta_llanta');
      if (tires) tires.items.push({ id: `llanta_${Date.now().toString(36)}`, name: '', price: '', stock: '' });
      state.catalogDraft = next;
      render();
    } else if (action === 'remove-tire') {
      const next = catalogFromAccountsForm();
      const tires = next.sections.find((section) => section.id === 'venta_llanta');
      const index = Number(el.dataset.index);
      if (!tires || !Number.isInteger(index) || index < 0 || index >= tires.items.length) return;
      tires.items.splice(index, 1);
      state.catalogDraft = next;
      render();
      try {
        await persistCatalogForm();
      } catch (error) {
        await refresh();
        throw error;
      }
      showToast('Llanta quitada.');
    } else if (action === 'pay-method') {
      captureSaleFields();
      const method = el.dataset.method;
      const draft = state.saleDraft;
      const turningOn = el.checked && !draft.methods.includes(method);
      if (turningOn && draft.methods.length >= 2) {
        el.checked = false;
        showToast('Solo puedes elegir dos métodos de pago.', 'err');
        return;
      }
      draft.methods = el.checked
        ? [...draft.methods, method]
        : draft.methods.filter((item) => item !== method);
      render();
    } else if (action === 'delete-sale') {
      if (!confirm('¿Quitar esta venta del registro?')) return;
      await api(`/api/sales/${el.dataset.id}`, { method: 'DELETE' });
      await refresh();
      showToast('Venta quitada.');
    } else if (action === 'void-sale') {
      if (!confirm('¿Anular esta venta y devolver la existencia?')) return;
      await api(`/api/sales/${el.dataset.id}/void`, { method: 'POST', body: {} });
      await refresh();
      showToast('Venta anulada.');
    } else if (action === 'delete-payment') {
      if (!confirm('¿Quitar este pago?')) return;
      await api(`/api/payments/${el.dataset.id}`, { method: 'DELETE' });
      await refresh();
    } else if (action === 'clear-demo') {
      if (!confirm('¿Borrar los productos, empleados, ventas y pagos de ejemplo? Tu cuenta de gerente se queda.')) return;
      await api('/api/demo/clear', { method: 'POST', body: {} });
      await refresh();
      showToast('Listo. Ya puedes cargar tu inventario.');
    } else if (action === 'dismiss-demo') {
      await api('/api/settings', { method: 'PUT', body: { demo: false } });
      await refresh();
    }
  } catch (error) {
    handleError(error);
  }
}

function openProduct(id) {
  const product = state.products.find((item) => item.id === id);
  draftImage = product?.image || '';
  state.modal = { type: 'product', id: id || null };
  render();
}

function openSale(productId) {
  const first = state.employees.find((item) => item.active);
  state.saleDraft = {
    productId: productId || '',
    quantity: '1',
    employeeId: state.user.role === 'empleado' ? state.user.id : (first?.id || ''),
  };
  state.modal = { type: 'sale' };
  render();
}

async function onSubmit(event) {
  const form = event.target;
  if (!(form instanceof HTMLFormElement) || !form.dataset.action) return;
  event.preventDefault();
  const action = form.dataset.action;
  const data = Object.fromEntries(new FormData(form));
  const button = form.querySelector('[type="submit"]');
  if (button) button.disabled = true;
  try {
    if (action === 'login') {
      if (button) button.textContent = 'Entrando…';
      const payload = await api('/api/login', { method: 'POST', body: { username: data.username, password: data.password } });
      apply(payload);
      state.view = payload.user.role === 'gerente' ? 'inicio' : 'inventario';
      state.loginError = '';
      state.day = todayISO();
      render();
      refreshQuietly();
      return;
    }
    if (action === 'save-stock') {
      const stock = requireQty(data.stock, 'La existencia');
      if (stock < 0) throw new Error('La existencia no puede ser negativa.');
      await api(`/api/products/${form.dataset.id}/stock`, {
        method: 'PUT',
        body: { stock, note: data.note || '', updateNote: true },
      });
      await refresh();
      showToast('Inventario actualizado.');
      return;
    }
    if (action === 'save-product') {
      const kind = data.kind === 'llanta' || data.kind === 'otra' ? data.kind : '';
      if (!kind) throw new Error('Elige si es una llanta o es otra cosa.');
      const category = kind === 'llanta' ? 'Llantas' : String(data.category || '').trim();
      if (kind === 'otra' && !category) throw new Error('Escribe qué es el producto.');
      await api(state.modal.id ? `/api/products/${state.modal.id}` : '/api/products', {
        method: state.modal.id ? 'PUT' : 'POST',
        body: {
          name: data.name,
          description: data.description,
          kind,
          category,
          price: requireQty(data.price, 'El precio'),
          stock: requireQty(data.stock, 'La existencia'),
          minStock: requireQty(data.minStock, 'El mínimo'),
          note: data.note || '',
          image: draftImage || '',
        },
      });
      await refresh();
      showToast('Producto guardado.');
      return;
    }
    if (action === 'save-sale') {
      captureSaleFields();
      const draft = state.saleDraft;
      const shift = form.querySelector('input[name="shift"]:checked')?.value === 'noche' ? 'noche' : 'dia';
      draft.shift = shift;
      const patches = patchCount(draft.extraPatches);
      const valves = patchCount(draft.extraValves);
      if (patches === null || valves === null) throw new Error('Los parches y las válvulas deben ser un número entero de 0 a 30.');
      const quote = quoteTicket(draft);
      if (!String(draft.carModel || '').trim()) throw new Error('Escribe el modelo del carro.');
      if (!draft.lines.length) throw new Error('Elige un servicio.');
      draft.lines.forEach((line) => {
        if (line.sectionId === 'otros' && !String(line.description || '').trim()) throw new Error('Describe lo que se vendió.');
        if (line.sectionId === 'otros' && String(line.customPrice ?? '').trim() !== '' && !Number.isFinite(parseQty(line.customPrice))) throw new Error('El valor del trabajo no es válido.');
        if (line.sectionId !== 'otros' && !(quoteLine(line).base > 0)) throw new Error('Esa opción todavía no tiene precio.');
        if (line.sectionId === 'venta_llanta' && lineQty(line) === null) throw new Error('La cantidad de llantas tiene que ser un entero de 1 a 30.');
      });
      const needed = new Map();
      draft.lines.forEach((line) => {
        if (line.sectionId !== 'venta_llanta' || !line.itemId) return;
        needed.set(line.itemId, (needed.get(line.itemId) || 0) + lineQty(line));
      });
      needed.forEach((count, itemId) => {
        const tire = tireById(itemId);
        const stock = tireAvailable(tire);
        if (stock === null) return;
        if (stock < count) throw new Error(`No quedan suficientes ${tire.name}. Hay ${stock}.`);
      });
      const discountText = String(draft.discount || '').trim();
      const tipText = String(draft.tip || '').trim();
      const discount = discountText === '' ? 0 : parseQty(discountText);
      const tip = tipText === '' ? 0 : parseQty(tipText);
      if (!Number.isFinite(discount) || discount < 0) throw new Error('El descuento tiene que ser un número.');
      if (!Number.isFinite(tip) || tip < 0) throw new Error('La propina tiene que ser un número.');
      if (discount - quote.subtotal > 0.009) throw new Error('El descuento no puede pasar el precio del servicio.');
      if (quote.total > 0 && !draft.methods.length) throw new Error('Elige un método de pago.');
      if (draft.methods.length > 2) throw new Error('Solo puedes elegir dos métodos de pago.');
      const payments = draft.methods.map((method) => {
        const amount = parseQty(draft.amounts[method]);
        if (!Number.isFinite(amount) || amount <= 0) throw new Error(`Escribe el monto en ${METHOD_LABEL[method]}.`);
        return { method, amount };
      });
      const paid = roundMoney(payments.reduce((sum, item) => sum + item.amount, 0));
      if (quote.total > 0 && Math.abs(paid - quote.total) > 0.009) throw new Error('Los montos deben sumar el precio del servicio, ya con el descuento.');
      const fromPay = quote.total === 0 && paid > 0 ? unpricedLine(draft, quote) : -1;
      if (quote.total === 0 && paid > 0 && fromPay < 0) throw new Error('El descuento dejó el servicio en cero. Quita el pago o baja el descuento.');
      const saved = await api('/api/sales', {
        method: 'POST',
        body: {
          lines: draft.lines.map((line, index) => ({
            sectionId: line.sectionId,
            rim: line.rim,
            itemId: line.itemId,
            customPrice: index === fromPay ? paid : line.sectionId === 'otros' && String(line.customPrice ?? '').trim() !== '' ? parseQty(line.customPrice) : (line.customPrice || ''),
            description: line.description || '',
            qty: line.sectionId === 'venta_llanta' ? lineQty(line) : 1,
          })),
          extraPatches: patches || 0,
          extraValves: valves || 0,
          carModel: draft.carModel,
          shift,
          branch: sucursal,
          discount,
          tip,
          payments,
          employeeId: draft.employeeId || state.user.id,
        },
      });
      await refresh();
      showToast(saved && saved.sheetSaved === false ? 'La venta quedó en el registro. La hoja no la recibió y se vuelve a intentar.' : 'Venta registrada.', saved && saved.sheetSaved === false ? 'err' : 'ok');
      return;
    }
    if (action === 'save-night') {
      await api('/api/night-duties', {
        method: 'POST',
        body: {
          employeeId: data.employeeId,
          date: state.day,
          ...nightAmounts(data),
        },
      });
      await refresh();
      showToast('Noche guardada.');
      return;
    }
    if (action === 'save-night-quota') {
      await api(`/api/night-duties/${form.dataset.id}`, {
        method: 'PUT',
        body: nightAmounts(data),
      });
      await refresh();
      showToast('Cuota actualizada.');
      return;
    }
    if (action === 'save-absent-pay') {
      await api('/api/settings', { method: 'PUT', body: { nightAbsentPay: requireQty(data.nightAbsentPay, 'El monto') } });
      await refresh();
      showToast('Monto guardado.');
      return;
    }
    if (action === 'save-night-cover') {
      const body = { coverEmployeeId: data.coverEmployeeId || '' };
      if (body.coverEmployeeId) body.coverAmount = requireQty(data.coverAmount, 'El monto');
      await api(`/api/night-duties/${form.dataset.id}`, { method: 'PUT', body });
      await refresh();
      showToast(body.coverEmployeeId ? 'Pago guardado.' : 'Pago quitado.');
      return;
    }
    if (action === 'save-night-profile') {
      await api('/api/me', { method: 'PUT', body: { name: data.name, username: state.user.username } });
      if (data.dutyId) await api(`/api/night-duties/${data.dutyId}`, { method: 'PUT', body: { note: data.note || '' } });
      await refresh();
      showToast('Datos guardados.');
      return;
    }
    if (action === 'save-shift') {
      await api('/api/shifts', {
        method: 'POST',
        body: {
          employeeId: data.employeeId || undefined,
          date: data.date,
          hours: requireQty(data.hours, 'Las horas'),
          notes: data.notes || '',
        },
      });
      await refresh();
      showToast('Horas guardadas.');
      return;
    }
    if (action === 'save-payment') {
      await api('/api/payments', {
        method: 'POST',
        body: {
          employeeId: state.modal.employeeId,
          amount: requireQty(data.amount, 'El pago'),
          date: data.date,
          notes: data.notes || '',
        },
      });
      await refresh();
      showToast('Pago registrado.');
      return;
    }
    if (action === 'save-employee') {
      const payMode = form.elements.payMode?.value;
      if (payMode !== 'porcentaje' && payMode !== 'salario' && payMode !== 'otros' && payMode !== 'otro') throw new Error('Elige porcentaje, salario, que él te pague, u otros.');
      if (!state.modal.id && data.password !== data.passwordRepeat) throw new Error('La contraseña no coincide.');
      const payload = {
        name: data.name,
        username: data.username,
        password: data.password || '',
        payMode,
        payPercent: payMode === 'porcentaje',
        paySalary: payMode === 'salario',
        payAbsent: false,
        commissionPercent: payMode === 'porcentaje' ? requireQty(data.commissionPercent, 'El porcentaje') : 0,
        dailySalary: payMode === 'salario' ? requireQty(data.dailySalary, 'El salario del día') : 0,
        otherAmount: payMode === 'otros' ? requireQty(data.otherAmount, 'Cuánto te paga') : 0,
        otherNote: payMode === 'otro' ? String(data.otherNote || '').trim() : '',
        otherPay: payMode === 'otro' ? requireQty(data.otherPay, 'El monto') : 0,
        absentPay: 0,
        hourlyRate: 0,
        active: Boolean(form.elements.active?.checked),
      };
      if (payMode === 'otro' && payload.otherNote.length < 2) throw new Error('Escribe qué es ese pago.');
      if (state.modal.id) await api(`/api/employees/${state.modal.id}`, { method: 'PUT', body: payload });
      else await api('/api/employees', { method: 'POST', body: payload });
      await refresh();
      showToast('Cuenta guardada.');
      return;
    }
    if (action === 'save-settings') {
      await persistCatalogForm();
      showToast(state.user.role === 'gerente' ? 'Datos del negocio guardados.' : 'Llantas guardadas.');
      return;
    }
    if (action === 'save-profile') {
      await api('/api/me', { method: 'PUT', body: { name: data.name, username: data.username } });
      await refresh();
      showToast('Datos actualizados.');
      return;
    }
    if (action === 'save-password') {
      if (data.newPassword !== data.repeat) throw new Error('La confirmación no coincide.');
      await api('/api/me/password', { method: 'POST', body: { currentPassword: data.currentPassword, newPassword: data.newPassword } });
      state.modal = null;
      render();
      showToast('Contraseña actualizada.');
    }
  } catch (error) {
    if (button) button.disabled = false;
    if (action === 'login') {
      state.loginUser = data.username || '';
      state.loginError = error.message;
      render();
      return;
    }
    handleError(error);
  }
}

function onInput(event) {
  const id = event.target.id;
  if (id === 'search') state.query = event.target.value;
  if (id === 'sale-model') state.saleDraft.carModel = event.target.value;
  if (id === 'sale-discount') state.saleDraft.discount = event.target.value;
  if (id === 'sale-tip') state.saleDraft.tip = event.target.value;
  const linePrice = id.match(/^line-price-(\d+)$/);
  const lineDesc = id.match(/^line-desc-(\d+)$/);
  if (linePrice && state.saleDraft.lines[Number(linePrice[1])]) state.saleDraft.lines[Number(linePrice[1])].customPrice = event.target.value;
  if (lineDesc && state.saleDraft.lines[Number(lineDesc[1])]) state.saleDraft.lines[Number(lineDesc[1])].description = event.target.value;
  if (id === 'pay-yappy' || id === 'pay-efectivo' || id === 'pay-transferencia') {
    state.saleDraft.amounts[id.slice(4)] = event.target.value;
  }
  if (['search', 'sale-model', 'sale-discount', 'sale-tip', 'pay-yappy', 'pay-efectivo', 'pay-transferencia'].includes(id) || linePrice || lineDesc) render();
}

function onChange(event) {
  if (event.target.id === 'login-branch') {
    try { localStorage.setItem('go-sucursal-sitio', event.target.value); } catch {}
    location.reload();
    return;
  }
  if (event.target.id === 'day') {
    state.day = event.target.value || todayISO();
    render();
  }
  if (event.target.name === 'nightMode') {
    const label = event.target.closest('form')?.querySelector('[data-night-label]');
    if (label) label.textContent = event.target.value === 'salario' ? 'Salario de la noche' : 'Cuota de la noche';
  }
  if (event.target.name === 'kind') {
    const other = document.getElementById('product-kind-other');
    if (other) other.hidden = event.target.value !== 'otra';
    const nameField = document.getElementById('product-name');
    const label = nameField?.closest('label')?.querySelector('span');
    if (label) label.textContent = event.target.value === 'llanta' ? 'Modelo' : 'Nombre';
  }
  if (event.target.name === 'payMode') {
    const mode = event.target.value;
    const percent = document.getElementById('pay-percent');
    const salaryBox = document.getElementById('pay-salary');
    const otherBox = document.getElementById('pay-other');
    const customBox = document.getElementById('pay-custom');
    if (percent) percent.hidden = mode !== 'porcentaje';
    if (salaryBox) salaryBox.hidden = mode !== 'salario';
    if (otherBox) otherBox.hidden = mode !== 'otros';
    if (customBox) customBox.hidden = mode !== 'otro';
  }
  if (event.target.id === 'sort') {
    state.sort = event.target.value;
    render();
  }
  if (event.target.id === 'sale-product') {
    state.saleDraft.productId = event.target.value;
    render();
  }
  if (event.target.id === 'sale-employee') {
    state.saleDraft.employeeId = event.target.value;
    render();
  }
  if (event.target.name === 'shift') {
    state.saleDraft.shift = event.target.value === 'noche' ? 'noche' : 'dia';
  }
  if (event.target.id === 'product-image') readImage(event.target.files[0]);
}

function readImage(file) {
  if (!file) return;
  if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type)) {
    showToast('Usa una imagen JPG, PNG, WebP o GIF.', 'err');
    return;
  }
  if (file.size > 1500000) {
    showToast('La imagen pesa más de 1.5 MB.', 'err');
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    draftImage = String(reader.result || '');
    const name = document.querySelector('#product-name')?.value || 'Nuevo';
    const box = document.getElementById('preview');
    if (!box) return;
    const holder = document.createElement('div');
    holder.innerHTML = previewBox(name);
    box.replaceWith(holder.firstElementChild);
  };
  reader.readAsDataURL(file);
}

document.getElementById('app').addEventListener('click', onClick);
document.getElementById('app').addEventListener('submit', onSubmit);
document.getElementById('app').addEventListener('input', onInput);
document.getElementById('app').addEventListener('change', onChange);
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && state.modal) {
    state.modal = null;
    render();
  }
});

function canRefreshQuietly() {
  if (!state.user || state.modal) return false;
  const active = document.activeElement;
  return !(active && ['INPUT', 'TEXTAREA', 'SELECT'].includes(active.tagName));
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || !canRefreshQuietly()) return;
  refresh().catch(() => {});
});

// store.js avisa en window cuando llegan datos más nuevos.
window.addEventListener('go-db-updated', () => refreshQuietly());

function refreshQuietly() {
  if (!state.user) return;
  api('/api/bootstrap').then((data) => {
    if (!state.user || data.user.id !== state.user.id) return;
    apply(data);
    // Cuentas y Noche tienen formularios abiertos; ahí no se redibuja.
    if (canRefreshQuietly() && !['cuentas', 'noche'].includes(currentView())) render();
  }).catch(() => {});
}

async function init() {
  render();
  try {
    const data = await api('/api/bootstrap');
    apply(data);
    state.view = data.user.role === 'gerente' ? 'inicio' : 'inventario';
  } catch (error) {
    state.user = null;
    if (error.status !== 401) state.loginError = error.message;
  }
  state.booting = false;
  render();
}

init();
