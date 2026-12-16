/**
 * Spreadsheet access helpers. Columns are always addressed by header name.
 */

/** Sheet names and their headers (row 1). Single source of truth for the schema. */
var SCHEMA = {
  Users: ['email', 'name', 'role', 'active', 'created_at'],
  Notes: ['id', 'author_email', 'title', 'body', 'visibility', 'created_at', 'updated_at', 'deleted'],
  Messages: ['id', 'from_email', 'to_email', 'body', 'created_at', 'read_at']
};

/** Columns stored as plain text so Sheets does not turn ISO strings into dates. */
var TEXT_COLUMNS = ['id', 'created_at', 'updated_at', 'read_at'];

function getConfig_(key) {
  var value = PropertiesService.getScriptProperties().getProperty(key);
  if (!value) throw new Error('Script property ' + key + ' is not set');
  return value;
}

function getSpreadsheet_() {
  return SpreadsheetApp.openById(getConfig_('SPREADSHEET_ID'));
}

function getSheet_(name) {
  var sheet = getSpreadsheet_().getSheetByName(name);
  if (!sheet) throw new Error('Sheet "' + name + '" not found. Run setupSheets().');
  return sheet;
}

/** Reads all data rows of a sheet as objects keyed by header. */
function readRows_(name) {
  var values = getSheet_(name).getDataRange().getValues();
  if (values.length < 2) return [];
  var headers = values[0];
  return values.slice(1).map(function (row, i) {
    var obj = { _row: i + 2 };
    headers.forEach(function (h, c) { obj[h] = row[c]; });
    return obj;
  });
}

/** Appends a row built from an object keyed by header. Call inside withLock_. */
function appendRow_(name, obj) {
  var sheet = getSheet_(name);
  var headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  sheet.appendRow(headers.map(function (h) {
    return sanitizeCell_(obj[h] === undefined ? '' : obj[h]);
  }));
}

/** Updates named fields of an existing row (rowIndex is 1-based). Call inside withLock_. */
function updateRow_(name, rowIndex, fields) {
  var sheet = getSheet_(name);
  var headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  Object.keys(fields).forEach(function (key) {
    var col = headers.indexOf(key);
    if (col === -1) throw new Error('Unknown column "' + key + '" in ' + name);
    sheet.getRange(rowIndex, col + 1).setValue(sanitizeCell_(fields[key]));
  });
}

/** All writes go through the script lock. */
function withLock_(fn) {
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

/** Formula injection guard: text starting with = + - @ is stored with a leading quote. */
function sanitizeCell_(value) {
  if (typeof value === 'string' && /^[=+\-@]/.test(value)) {
    return "'" + value;
  }
  return value;
}

function nowIso_() {
  return new Date().toISOString();
}

function newId_() {
  return Utilities.getUuid();
}
