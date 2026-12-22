/**
 * Spreadsheet access helpers. Columns are always addressed by header name.
 */

/** Sheet names and their headers (row 1). Single source of truth for the schema. */
var SCHEMA = {
  Users: ['email', 'name', 'role', 'active', 'created_at', 'position', 'bio', 'avatar', 'general_folder', 'greeting',
    'greeting_hidden', 'palettes'],
  Notes: ['id', 'author_email', 'title', 'body', 'visibility', 'created_at', 'updated_at', 'deleted',
    'pinned', 'sort_order', 'folder_id', 'deadline', 'color'],
  Folders: ['id', 'author_email', 'name', 'created_at', 'updated_at', 'deleted', 'sort_order'],
  NoteVersions: ['id', 'note_id', 'author_email', 'title', 'body', 'created_at'],
  ProfileMarks: ['id', 'profile_email', 'author_email', 'anonymous', 'kind', 'data', 'side', 'x', 'y', 'w',
    'created_at', 'updated_at', 'deleted', 'z', 'frame'],
  Messages: ['id', 'from_email', 'to_email', 'body', 'created_at', 'read_at'],
  Scores: ['game', 'email', 'score', 'created_at']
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

/**
 * Creates a sheet from SCHEMA if it does not exist yet (e.g. Folders on an older spreadsheet),
 * so new features work without running setupSheets() again. Call inside withLock_.
 */
function ensureSheet_(name) {
  var ss = getSpreadsheet_();
  var sheet = ss.getSheetByName(name);
  if (sheet) return sheet;
  sheet = ss.insertSheet(name);
  var headers = SCHEMA[name];
  sheet.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
  sheet.setFrozenRows(1);
  return sheet;
}

/** Like readRows_, but a sheet that does not exist yet reads as empty. */
function readRowsIfAny_(name) {
  return getSpreadsheet_().getSheetByName(name) ? readRows_(name) : [];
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

/**
 * Appends a row built from an object keyed by header. Call inside withLock_.
 * The row is formatted as plain text first, so Sheets never turns user text
 * (e.g. "1/2", "007", ISO dates) into numbers or dates.
 */
function appendRow_(name, obj) {
  var sheet = getSheet_(name);
  var headers = getHeaders_(sheet);
  var rowIndex = sheet.getLastRow() + 1;
  if (rowIndex > sheet.getMaxRows()) {
    sheet.insertRowsAfter(sheet.getMaxRows(), 1);
  }
  var range = sheet.getRange(rowIndex, 1, 1, headers.length);
  range.setNumberFormat('@');
  range.setValues([headers.map(function (h) {
    return toCellValue_(obj[h]);
  })]);
  return rowIndex;
}

/** Updates named fields of an existing row (rowIndex is 1-based). Call inside withLock_. */
function updateRow_(name, rowIndex, fields) {
  var sheet = getSheet_(name);
  var headers = getHeaders_(sheet);
  Object.keys(fields).forEach(function (key) {
    var col = headers.indexOf(key);
    if (col === -1) throw new Error('Unknown column "' + key + '" in ' + name);
    var cell = sheet.getRange(rowIndex, col + 1);
    cell.setNumberFormat('@');
    cell.setValue(toCellValue_(fields[key]));
  });
}

/**
 * Writes many cells of one column in a single call (updates: [{ row, value }], rows 1-based).
 * Much faster than one setValue per cell. Call inside withLock_.
 */
function updateColumn_(name, header, updates) {
  if (updates.length === 0) return;
  var sheet = getSheet_(name);
  var col = getHeaders_(sheet).indexOf(header);
  if (col === -1) throw new Error('Unknown column "' + header + '" in ' + name);
  var first = Math.min.apply(null, updates.map(function (u) { return u.row; }));
  var last = Math.max.apply(null, updates.map(function (u) { return u.row; }));
  var range = sheet.getRange(first, col + 1, last - first + 1, 1);
  // Untouched cells are written back as they are, with the formula guard kept.
  var values = range.getValues().map(function (r) {
    return [typeof r[0] === 'string' ? sanitizeCell_(r[0]) : r[0]];
  });
  updates.forEach(function (u) { values[u.row - first][0] = toCellValue_(u.value); });
  range.setNumberFormat('@');
  range.setValues(values);
}

/**
 * Appends schema columns that an older sheet does not have yet (e.g. Users.position, Users.bio),
 * after the existing headers. Never removes or reorders anything. Call inside withLock_.
 */
function ensureColumns_(name) {
  var sheet = getSheet_(name);
  var headers = getHeaders_(sheet);
  var missing = SCHEMA[name].filter(function (h) { return headers.indexOf(h) === -1; });
  if (missing.length === 0) return [];
  var start = headers.length + 1;
  var needed = start + missing.length - 1 - sheet.getMaxColumns();
  if (needed > 0) sheet.insertColumnsAfter(sheet.getMaxColumns(), needed);
  sheet.getRange(1, start, 1, missing.length).setValues([missing]).setFontWeight('bold');
  return missing;
}

function getHeaders_(sheet) {
  return sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
}

/** Values are stored as text; booleans as "TRUE"/"FALSE" (isTrue_ reads both forms). */
function toCellValue_(value) {
  if (value === undefined || value === null) return '';
  if (value === true) return 'TRUE';
  if (value === false) return 'FALSE';
  return sanitizeCell_(String(value));
}

/** Reads a cell as text: dates become ISO strings, the formula guard quote is removed. */
function cellText_(value) {
  if (value === undefined || value === null) return '';
  if (value instanceof Date) return value.toISOString();
  var text = String(value);
  return /^'[=+\-@]/.test(text) ? text.slice(1) : text;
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
