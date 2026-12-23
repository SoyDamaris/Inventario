var FOLDER = 'GO Services';
var MONTHS = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
var WEEKDAYS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
var HEADERS = ['Id', 'Día', 'Semana', 'Fecha', 'Hora', 'Empleado', 'Servicio', 'Rin', 'Parches', 'Válvulas', 'Modelo', 'Descripción', 'Pago', 'Total', 'Porcentaje', 'Estado', 'Turno', 'Descuento', 'Propina'];
var SUCURSALES = ['Tumba Muerto', 'Milla 8', 'Las Lajas'];
function nombreLibro_(year, branch) {
  if (branch === 'Milla 8' || branch === 'Las Lajas') return 'Ventas ' + year + ' - ' + branch;
  return 'Ventas ' + year;
}

function doPost(e) {
  var raw = (e && e.postData && e.postData.contents) ? e.postData.contents : '{}';
  var data = JSON.parse(raw);
  if (/Sucursal$/.test(data.action || '')) {
    if (data.branch !== 'Milla 8' && data.branch !== 'Las Lajas') return ContentService.createTextOutput('{"ok":false}');
    data.action = data.action.replace(/Sucursal$/, '');
  } else {
    data.branch = '';
  }
  if (data.action === 'load' || data.action === 'save') {
    return ContentService.createTextOutput(JSON.stringify(shopDb_(data))).setMimeType(ContentService.MimeType.JSON);
  }
  if (data.action === 'resumen') {
    return ContentService.createTextOutput(JSON.stringify(resumenLibro_())).setMimeType(ContentService.MimeType.JSON);
  }
  if (data.action === 'totales') {
    return ContentService.createTextOutput(JSON.stringify(totalesLibro_(data.branch))).setMimeType(ContentService.MimeType.JSON);
  }
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(30000);
  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({ ok: false, error: 'ocupado' })).setMimeType(ContentService.MimeType.JSON);
  }
  try {
    var removed = 0;
    var folder = folderByName_();
    var touched = {};
    var written = [];
    (data.sales || []).forEach(function(sale) {
      var parts = String(sale.date || '').split('-');
      var year = parts[0] || String(new Date().getFullYear());
      var monthIndex = Number(parts[1]) - 1;
      var day = Number(parts[2]) || 1;
      if (!(monthIndex >= 0 && monthIndex <= 11)) return;
      var book = spreadsheet_(folder, nombreLibro_(year, sale.branch));
      if (year === '2026') preparar2026_(book);
      var sheet = monthSheet_(book, monthIndex);
      touched[book.getId() + '|' + sheet.getName()] = sheet;
      if (already_(sheet, sale.id)) {
        written.push({ sheet: sheet.getName(), skipped: true, id: sale.id });
        return;
      }
      var weekday = sale.weekday || WEEKDAYS[new Date(Number(year), monthIndex, day).getDay()] || '';
      var row = [
        sale.id || '',
        day,
        weekday,
        sale.date || '',
        sale.time || '',
        sale.employeeName || '',
        sale.serviceName || '',
        sale.rim || '',
        sale.extraPatches || 0,
        sale.extraValves || 0,
        sale.carModel || '',
        sale.description || '',
        sale.payment || '',
        sale.total || 0,
        sale.commissionAmount || 0,
        sale.voided ? 'Anulada' : 'Registrada',
        sale.shift || '',
        sale.discount || 0,
        sale.tip || 0
      ];
      var header = headerRow_(sheet);
      var at = lastDataRow_(sheet, header) + 1;
      sheet.getRange(at, 1, 1, HEADERS.length).setValues([row]);
      sheet.getRange(at, 2).setNumberFormat('0');
      written.push({ sheet: sheet.getName(), row: at, id: sale.id, url: book.getUrl() });
    });
    Object.keys(touched).forEach(function(key) {
      var sheet = touched[key];
      var header = headerRow_(sheet);
      var end = lastDataRow_(sheet, header);
      if (header && end > header) {
        sheet.getRange(header + 1, 1, end - header, HEADERS.length).sort([
          { column: 2, ascending: true },
          { column: 5, ascending: true }
        ]);
      }
      resumenPagos_(sheet);
    });
    SpreadsheetApp.flush();
    return ContentService.createTextOutput(JSON.stringify({
      ok: true,
      received: (data.sales || []).length,
      removed: removed,
      written: written
    })).setMimeType(ContentService.MimeType.JSON);
  } finally {
    lock.releaseLock();
  }
}

function shopDb_(data) {
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
  } catch (err) {
    return { ok: false, error: 'ocupado' };
  }
  try {
    var file = shopFile_(data.branch);
    var current = readShop_(file);
    if (data.action === 'load') return { ok: true, db: current };
    var sent = data.db;
    if (!sent || !sent.users || !sent.users.length) return { ok: false, error: 'vacío' };
    var hasUsers = current.users && current.users.length;
    var currentRev = hasUsers ? (Number(current.revision) || 0) : 0;
    var sentRev = Number(data.revision);
    if (isNaN(sentRev)) sentRev = 0;
    if (hasUsers && sentRev !== currentRev) return { ok: false, conflict: true, db: current };
    sent.revision = currentRev + 1;
    file.setContent(JSON.stringify(sent));
    return { ok: true, revision: sent.revision };
  } finally {
    lock.releaseLock();
  }
}

function shopFile_(branch) {
  var folder = folderByName_();
  var extra = branch === 'Milla 8' || branch === 'Las Lajas';
  var name = extra ? 'Inventario - ' + branch + '.json' : 'Inventario.json';
  var files = folder.getFilesByName(name);
  if (files.hasNext()) return files.next();
  var inicio = extra ? nuevaSucursal_(readShop_(shopFile_())) : { users: [] };
  return folder.createFile(name, JSON.stringify(inicio), MimeType.PLAIN_TEXT);
}

// Una sucursal nueva copia precios y gerente; empieza sin inventario, ventas ni empleados.
function nuevaSucursal_(principal) {
  var settings = JSON.parse(JSON.stringify(principal.settings || {}));
  ((settings.catalog || {}).sections || []).forEach(function(s) { if (s.id === 'venta_llanta') s.items = []; });
  var gerentes = (principal.users || []).filter(function(u) { return u.role === 'gerente'; });
  return { settings: settings, users: gerentes, products: [], sales: [], payments: [], shifts: [], nightDuties: [], movements: [], revision: 1 };
}

function readShop_(file) {
  try {
    var parsed = JSON.parse(file.getBlob().getDataAsString() || '{}');
    if (!parsed || typeof parsed !== 'object') return { users: [] };
    if (!parsed.users) parsed.users = [];
    return parsed;
  } catch (err) {
    return { users: [] };
  }
}

function quitarPruebas_() {
  var folder = folderByName_();
  var files = folder.getFilesByName('Ventas 2026');
  if (!files.hasNext()) return 0;
  var book = SpreadsheetApp.open(files.next());
  var sheet = book.getSheetByName('Noviembre');
  var header = sheet ? headerRow_(sheet) : 0;
  if (!sheet || !header || sheet.getLastRow() <= header) return 0;
  var values = sheet.getRange(header + 1, 1, sheet.getLastRow() - header, HEADERS.length).getValues();
  var removed = 0;
  for (var i = values.length - 1; i >= 0; i--) {
    var id = String(values[i][0] || '');
    var day = String(values[i][1] || '');
    var employee = String(values[i][5] || '');
    var filled = values[i].some(function(cell) { return String(cell) !== ''; });
    if (filled && (id.indexOf('prueba-') === 0 || employee === 'Prueba' || day === '')) {
      sheet.deleteRow(i + header + 1);
      removed++;
    }
  }
  return removed;
}

function preparar2026_(book) {
  monthSheet_(book, 10);
  monthSheet_(book, 11);
}

function folderByName_() {
  var found = DriveApp.getFoldersByName(FOLDER);
  return found.hasNext() ? found.next() : DriveApp.createFolder(FOLDER);
}

function spreadsheet_(folder, name) {
  var files = folder.getFilesByName(name);
  if (files.hasNext()) return SpreadsheetApp.open(files.next());
  var book = SpreadsheetApp.create(name);
  DriveApp.getFileById(book.getId()).moveTo(folder);
  return book;
}

function monthSheet_(book, monthIndex) {
  var name = MONTHS[monthIndex];
  var sheet = book.getSheetByName(name);
  if (!sheet) {
    sheet = book.insertSheet(name);
    orderMonths_(book);
    sheet = book.getSheetByName(name);
  }
  ensureLayout_(sheet);
  var blank = book.getSheetByName('Hoja 1');
  if (blank && book.getSheets().length > 1 && blank.getLastRow() === 0) book.deleteSheet(blank);
  return sheet;
}

function orderMonths_(book) {
  var position = 1;
  MONTHS.forEach(function(name) {
    var sheet = book.getSheetByName(name);
    if (!sheet) return;
    book.setActiveSheet(sheet);
    book.moveActiveSheet(position);
    position = position + 1;
  });
}

function headerRow_(sheet) {
  var last = Math.max(sheet.getLastRow(), 1);
  var col = sheet.getRange(1, 1, last, 1).getValues();
  for (var i = 0; i < col.length; i++) {
    if (String(col[i][0]) === 'Id') return i + 1;
  }
  return 0;
}

function ensureLayout_(sheet) {
  var header = headerRow_(sheet);
  if (!header) {
    sheet.getRange(7, 1, 1, HEADERS.length).setValues([HEADERS]);
    header = 7;
  } else if (header < 7) {
    sheet.insertRowsBefore(1, 7 - header);
    header = 7;
  }
  sheet.getRange(header, 1, 1, HEADERS.length).setValues([HEADERS]).setFontWeight('bold').setBackground('#ab2125').setFontColor('#ffffff');
  sheet.hideColumns(1);
  sheet.setFrozenRows(header);
  return header;
}

function round2_(value) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

function rowDay_(row) {
  var fecha = row[3];
  if (Object.prototype.toString.call(fecha) === '[object Date]' && !isNaN(fecha.getTime())) return fecha.getDate();
  var text = String(fecha || '');
  var match = text.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (match) return Number(match[3]);
  var raw = row[1];
  if (Object.prototype.toString.call(raw) === '[object Date]' && !isNaN(raw.getTime())) return raw.getDate();
  var n = Number(raw);
  if (n >= 1 && n <= 31) return Math.round(n);
  return 0;
}

function lastDataRow_(sheet, header) {
  var last = Math.max(sheet.getLastRow(), header || 1);
  if (!header || last <= header) return header || 1;
  var ids = sheet.getRange(header + 1, 1, last - header, 1).getValues();
  var found = header;
  for (var i = 0; i < ids.length; i++) {
    if (String(ids[i][0] || '').trim()) found = header + 1 + i;
  }
  return found;
}

function pagosDe_(text) {
  var box = { yappy: 0, efectivo: 0 };
  var source = String(text || '');
  var match;
  var pattern = /(Yappy|Yape|Efectivo)\s+\$?\s*([0-9]+(?:[.,][0-9]+)?)/gi;
  while ((match = pattern.exec(source))) {
    var word = String(match[1]).toLowerCase();
    var key = word === 'efectivo' ? 'efectivo' : 'yappy';
    box[key] += round2_(String(match[2]).replace(',', '.'));
  }
  return box;
}

function totalesLibro_(pedida) {
  var folder = folderByName_();
  var now = new Date();
  var year = now.getFullYear();
  var months = {}, days = {}, found = false;
  [pedida || 'Tumba Muerto'].forEach(function(branch) {
    var files = folder.getFilesByName(nombreLibro_(year, branch));
    if (!files.hasNext()) return;
    found = true;
    var book = SpreadsheetApp.open(files.next());
    MONTHS.forEach(function(name, index) {
      var key = year + '-' + ('0' + (index + 1)).slice(-2);
      if (!months[key]) months[key] = { yappy: 0, efectivo: 0 };
      var sheet = book.getSheetByName(name);
      if (!sheet) return;
      var header = headerRow_(sheet);
      var last = sheet.getLastRow();
      if (!header || last <= header) return;
      var limit = now.getMonth() === index ? now.getDate() : 31;
      sheet.getRange(header + 1, 1, last - header, HEADERS.length).getValues().forEach(function(row) {
        if (String(row[15]) === 'Anulada') return;
        var day = rowDay_(row);
        if (!day || day > limit) return;
        var pay = pagosDe_(row[12]);
        var date = key + '-' + ('0' + day).slice(-2);
        if (!days[date]) days[date] = { yappy: 0, efectivo: 0 };
        ['yappy', 'efectivo'].forEach(function(m) {
          days[date][m] = round2_(days[date][m] + pay[m]);
          months[key][m] = round2_(months[key][m] + pay[m]);
        });
      });
    });
  });
  return found ? { ok: true, months: months, days: days } : { ok: false, error: 'sin hoja' };
}

function resumenLibro_() {
  var folder = folderByName_();
  var files = folder.getFilesByName('Ventas 2026');
  if (!files.hasNext()) return { ok: false, error: 'sin hoja' };
  var book = SpreadsheetApp.open(files.next());
  var names = [];
  MONTHS.forEach(function(name) {
    var sheet = book.getSheetByName(name);
    if (!sheet) return;
    resumenPagos_(sheet);
    names.push(name);
  });
  SpreadsheetApp.flush();
  return { ok: true, sheets: names };
}

function resumenPagos_(sheet) {
  var header = ensureLayout_(sheet);
  var last = sheet.getLastRow();
  var yappyDay = 0;
  var yappyMonth = 0;
  var cashDay = 0;
  var cashMonth = 0;
  var latest = 0;
  var now = new Date();
  var monthIndex = MONTHS.indexOf(sheet.getName());
  var day = now.getMonth() === monthIndex ? now.getDate() : 0;
  if (last > header) {
    var values = sheet.getRange(header + 1, 1, last - header, HEADERS.length).getValues();
    values.forEach(function(row) {
      if (String(row[15]) === 'Anulada') return;
      var rowDay = rowDay_(row);
      if (rowDay > latest) latest = rowDay;
      if (now.getMonth() === monthIndex && rowDay > now.getDate()) return;
      var pay = pagosDe_(row[12]);
      yappyMonth += pay.yappy;
      cashMonth += pay.efectivo;
    });
    if (!day) day = latest;
    values.forEach(function(row) {
      if (String(row[15]) === 'Anulada') return;
      if (rowDay_(row) !== day) return;
      var pay = pagosDe_(row[12]);
      yappyDay += pay.yappy;
      cashDay += pay.efectivo;
    });
  }
  if (!day) day = now.getMonth() === monthIndex ? now.getDate() : 1;
  var line = SpreadsheetApp.BorderStyle.SOLID;
  if (header > 1) {
    sheet.getRange(1, 1, header - 1, 26).breakApart().clearFormat().clearContent().setBackground('#ffffff');
  }
  sheet.getRange('B1:G5').breakApart();
  sheet.getRange('B1:G1').merge().setValue('Pagos de ' + sheet.getName()).setBackground('#0F0D0E').setFontColor('#ffffff').setFontWeight('bold').setFontSize(16).setHorizontalAlignment('left').setVerticalAlignment('middle');
  sheet.getRange('B2').setValue('Yappy').setBackground('#fff7f7').setFontColor('#AB2125').setFontWeight('bold').setFontSize(16);
  sheet.getRange('E2').setValue('Efectivo').setBackground('#ffffff').setFontColor('#0F0D0E').setFontWeight('bold').setFontSize(16);
  sheet.getRange('B3').setValue('Este día').setFontColor('#6b6566');
  sheet.getRange('C3').setValue(round2_(yappyDay)).setNumberFormat('"$"#,##0.00').setFontWeight('bold').setFontSize(14).setHorizontalAlignment('right');
  var monthLabel = 'Todo el mes';
  sheet.getRange('B4').setValue(monthLabel).setFontColor('#6b6566');
  sheet.getRange('C4').setValue(round2_(yappyMonth)).setNumberFormat('"$"#,##0.00').setFontWeight('bold').setFontSize(14).setHorizontalAlignment('right');
  sheet.getRange('E3').setValue('Este día').setFontColor('#6b6566');
  sheet.getRange('F3').setValue(round2_(cashDay)).setNumberFormat('"$"#,##0.00').setFontWeight('bold').setFontSize(14).setHorizontalAlignment('right');
  sheet.getRange('E4').setValue(monthLabel).setFontColor('#6b6566');
  sheet.getRange('F4').setValue(round2_(cashMonth)).setNumberFormat('"$"#,##0.00').setFontWeight('bold').setFontSize(14).setHorizontalAlignment('right');
  sheet.getRange('B2:C4').setBackground('#fff7f7').setBorder(true, true, true, true, true, true, '#f0c2c4', line);
  sheet.getRange('E2:F4').setBackground('#ffffff').setBorder(true, true, true, true, true, true, '#e4dfdf', line);
  sheet.getRange('B2').setFontColor('#AB2125').setFontWeight('bold').setFontSize(16);
  sheet.getRange('E2').setFontColor('#0F0D0E').setFontWeight('bold').setFontSize(16);
  sheet.getRange('B5').setValue('Día ' + day + ' de ' + sheet.getName()).setFontColor('#6b6566').setFontStyle('italic');
  sheet.setRowHeight(1, 40);
  sheet.setRowHeight(2, 30);
  sheet.setRowHeight(3, 28);
  sheet.setRowHeight(4, 28);
  sheet.setColumnWidth(2, 150);
  sheet.setColumnWidth(3, 130);
  sheet.setColumnWidth(5, 150);
  sheet.setColumnWidth(6, 130);
  sheet.getRange(1, 8, 6, 19).setBackground('#ffffff');
  var kept = [];
  sheet.getConditionalFormatRules().forEach(function(rule) {
    var above = rule.getRanges().some(function(range) { return range.getRow() < header; });
    if (!above) kept.push(rule);
  });
  if (kept.length !== sheet.getConditionalFormatRules().length) sheet.setConditionalFormatRules(kept);
}

function already_(sheet, id) {
  if (!id) return false;
  var values = sheet.getRange(1, 1, Math.max(sheet.getLastRow(), 1), 1).getValues();
  return values.some(function(row) { return String(row[0]) === String(id); });
}
