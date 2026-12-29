/**
 * Feedback: anyone in the team can send a request («?» on «Команда»): text with links and up to
 * FEEDBACK_FILES_MAX attached files. Admins (Users.role = admin) see the list and mark each
 * request as solved or rejected; nobody else can read it.
 *  - Anonymous requests are stored WITHOUT their author: no email and no name, anywhere.
 *    Nothing about a request is written to the logs either.
 *  - Files are data URLs split into rows of the sheet FeedbackFiles (a cell holds at most
 *    50 000 characters), so they stay inside the spreadsheet and need no Google Drive access.
 *    They are read only when an admin opens a file (getFeedbackFile), never with the list.
 */

var FEEDBACK_BODY_MAX = 5000;
var FEEDBACK_FILES_MAX = 3;
var FEEDBACK_FILE_BYTES_MAX = 3 * 1024 * 1024; // 3 MB per file
var FEEDBACK_FILE_NAME_MAX = 120;
var FEEDBACK_CELL_MAX = 45000;
var FEEDBACK_STATUSES = ['new', 'done', 'rejected'];
var FEEDBACK_DATA_URL_RE = /^data:([a-z0-9.+-]+\/[a-z0-9.+-]+)?;base64,([A-Za-z0-9+\/]*={0,2})$/i;

function requireAdmin_(user) {
  if (user.role !== 'admin') throw apiError_('FORBIDDEN', 'Only admins can see feedback');
}

/** The files of a request: [{ name, type, data }] -> checked list with sizes. */
function validateFeedbackFiles_(files) {
  if (files === undefined || files === null) return [];
  if (!Array.isArray(files)) throw apiError_('VALIDATION', 'files must be a list');
  if (files.length > FEEDBACK_FILES_MAX) throw apiError_('VALIDATION', 'Too many files');
  return files.map(function (file) {
    if (!file || typeof file !== 'object') throw apiError_('VALIDATION', 'Invalid file');
    var data = typeof file.data === 'string' ? file.data : '';
    var m = data.match(FEEDBACK_DATA_URL_RE);
    if (!m || !m[2]) throw apiError_('VALIDATION', 'Invalid file data');
    var b64 = m[2];
    var size = Math.floor(b64.length * 3 / 4) - (b64.match(/=+$/) || [''])[0].length;
    if (size > FEEDBACK_FILE_BYTES_MAX) throw apiError_('VALIDATION', 'File is too large');
    var name = String(file.name || '').replace(/[\u0000-\u001f\/\\]/g, ' ').replace(/\s+/g, ' ').trim()
      .slice(0, FEEDBACK_FILE_NAME_MAX) || 'файл';
    var type = (m[1] || 'application/octet-stream').toLowerCase();
    return { name: name, type: type, size: size, data: 'data:' + type + ';base64,' + b64 };
  });
}

/**
 * Action `sendFeedback`: { body, anonymous, files? } -> { id }.
 * anonymous = true: the request keeps no trace of who sent it.
 */
function actionSendFeedback_(user, payload) {
  var body = typeof payload.body === 'string' ? payload.body.trim() : '';
  if (body.length > FEEDBACK_BODY_MAX) throw apiError_('VALIDATION', 'Text is too long');
  var files = validateFeedbackFiles_(payload.files);
  if (!body && files.length === 0) throw apiError_('VALIDATION', 'Empty feedback');
  var anonymous = payload.anonymous === true;

  return withLock_(function () {
    ensureSheet_('Feedback');
    ensureColumns_('Feedback');
    var id = newId_();
    var now = nowIso_();
    var meta = files.map(function (file) {
      var fileId = newId_();
      storeFeedbackFile_(fileId, id, file.data);
      return { id: fileId, name: file.name, type: file.type, size: file.size };
    });
    appendRow_('Feedback', {
      id: id,
      author_email: anonymous ? '' : user.email,
      author_name: anonymous ? '' : user.name,
      anonymous: anonymous,
      body: body,
      files: JSON.stringify(meta),
      status: 'new',
      created_at: now,
      updated_at: now
    });
    return { id: id };
  });
}

/** Writes the parts of one file in a single call (all rows at once). Call inside withLock_. */
function storeFeedbackFile_(fileId, feedbackId, data) {
  var sheet = ensureSheet_('FeedbackFiles');
  var headers = getHeaders_('FeedbackFiles');
  var rows = [];
  for (var at = 0, part = 1; at < data.length; at += FEEDBACK_CELL_MAX, part++) {
    var obj = { file_id: fileId, feedback_id: feedbackId, part: part, data: data.slice(at, at + FEEDBACK_CELL_MAX) };
    rows.push(headers.map(function (h) { return toCellValue_(obj[h]); }));
  }
  var start = sheet.getLastRow() + 1;
  var needed = start + rows.length - 1 - sheet.getMaxRows();
  if (needed > 0) sheet.insertRowsAfter(sheet.getMaxRows(), needed);
  var range = sheet.getRange(start, 1, rows.length, headers.length);
  range.setNumberFormat('@');
  range.setValues(rows);
  delete rowsMemo_.FeedbackFiles;
}

function toFeedback_(row) {
  var anonymous = isTrue_(row.anonymous);
  var files = [];
  try { files = JSON.parse(cellText_(row.files) || '[]'); } catch (err) { files = []; }
  var status = cellText_(row.status);
  return {
    id: cellText_(row.id),
    body: cellText_(row.body),
    anonymous: anonymous,
    author_name: anonymous ? '' : cellText_(row.author_name),
    status: FEEDBACK_STATUSES.indexOf(status) === -1 ? 'new' : status,
    files: Array.isArray(files) ? files : [],
    created_at: cellText_(row.created_at),
    updated_at: cellText_(row.updated_at)
  };
}

/** Action `listFeedback` (admins only): every request, newest first, without file contents. */
function actionListFeedback_(user) {
  requireAdmin_(user);
  return readRowsIfAny_('Feedback')
    .filter(function (row) { return cellText_(row.id); })
    .map(toFeedback_)
    .sort(function (a, b) { return a.created_at < b.created_at ? 1 : -1; });
}

/** Action `setFeedbackStatus` (admins only): { id, status: new | done | rejected }. */
function actionSetFeedbackStatus_(user, payload) {
  requireAdmin_(user);
  var id = typeof payload.id === 'string' ? payload.id.trim() : '';
  var status = typeof payload.status === 'string' ? payload.status : '';
  if (FEEDBACK_STATUSES.indexOf(status) === -1) throw apiError_('VALIDATION', 'Unknown status');
  return withLock_(function () {
    var row = readRowsIfAny_('Feedback').filter(function (r) { return cellText_(r.id) === id; })[0];
    if (!id || !row) throw apiError_('NOT_FOUND', 'Feedback not found');
    var now = nowIso_();
    updateRow_('Feedback', row._row, { status: status, updated_at: now });
    row.status = status;
    row.updated_at = now;
    return toFeedback_(row);
  });
}

/** Action `getFeedbackFile` (admins only): { id } -> { name, type, data } (data URL). */
function actionGetFeedbackFile_(user, payload) {
  requireAdmin_(user);
  var id = typeof payload.id === 'string' ? payload.id.trim() : '';
  var meta = null;
  readRowsIfAny_('Feedback').some(function (row) {
    var item = toFeedback_(row);
    meta = item.files.filter(function (f) { return f && f.id === id; })[0] || null;
    return Boolean(meta);
  });
  if (!id || !meta) throw apiError_('NOT_FOUND', 'File not found');
  // Only the id and part columns are read first; then just the cells of this file.
  var sheet = findSheet_('FeedbackFiles');
  if (!sheet) throw apiError_('NOT_FOUND', 'File not found');
  var headers = getHeaders_('FeedbackFiles');
  var dataCol = headers.indexOf('data') + 1;
  var parts = readColumns_('FeedbackFiles', ['file_id', 'part'])
    .filter(function (r) { return cellText_(r.file_id) === id; })
    .sort(function (a, b) { return Number(a.part) - Number(b.part); });
  if (!parts.length) throw apiError_('NOT_FOUND', 'File not found');
  // The parts of one file are written together, so one read of their rows is enough.
  var first = parts[0]._row;
  var last = parts[parts.length - 1]._row;
  var cells = sheet.getRange(first, dataCol, last - first + 1, 1).getValues();
  var data = parts.map(function (r) { return cellText_(cells[r._row - first][0]); }).join('');
  return { id: id, name: meta.name, type: meta.type, data: data };
}

/**
 * Action `deleteFeedback` (admins only): { id } -> { id }. Only a solved or rejected request can
 * be deleted. It is removed for good, with the rows of its files (no soft delete: nothing about
 * it is kept).
 */
function actionDeleteFeedback_(user, payload) {
  requireAdmin_(user);
  var id = typeof payload.id === 'string' ? payload.id.trim() : '';
  return withLock_(function () {
    var row = readRowsIfAny_('Feedback').filter(function (r) { return cellText_(r.id) === id; })[0];
    if (!id || !row) throw apiError_('NOT_FOUND', 'Feedback not found');
    if (toFeedback_(row).status === 'new') throw apiError_('VALIDATION', 'Only solved or rejected feedback can be deleted');
    var fileRows = readColumns_('FeedbackFiles', ['feedback_id'])
      .filter(function (r) { return cellText_(r.feedback_id) === id; })
      .map(function (r) { return r._row; });
    deleteSheetRows_('FeedbackFiles', fileRows);
    deleteSheetRows_('Feedback', [row._row]);
    return { id: id };
  });
}

/** Deletes whole rows (bottom up, consecutive rows at once). Call inside withLock_. */
function deleteSheetRows_(name, rowNumbers) {
  if (!rowNumbers.length) return;
  var sheet = findSheet_(name);
  // A sheet must keep at least one row under its frozen header.
  if (sheet.getMaxRows() - rowNumbers.length < 2) sheet.insertRowsAfter(sheet.getMaxRows(), 1);
  var rows = rowNumbers.slice().sort(function (a, b) { return b - a; });
  for (var i = 0; i < rows.length;) {
    var end = rows[i];
    var start = end;
    while (i + 1 < rows.length && rows[i + 1] === start - 1) { i++; start--; }
    sheet.deleteRows(start, end - start + 1);
    i++;
  }
  delete rowsMemo_[name];
}
