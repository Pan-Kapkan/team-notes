/**
 * Profile margins: colleagues leave text, drawings and pictures on the side margins
 * of someone else's profile. Everyone in the team sees them.
 *  - The author may edit (text/picture, anonymity, place) or delete their own marks.
 *  - The profile owner may move or delete any mark on their profile, but not edit it.
 *  - The owner can leave marks on their own profile too (never anonymous there).
 *  - Anonymous marks: the author is kept in the sheet (so they can edit their mark), but
 *    is never returned to anyone; the API only says whether the mark is the caller's own.
 * Pictures and drawings are small data URLs stored right in the sheet cell. A GIF keeps its
 * animation, so it is not shrunk: up to about 1 MB, its data URL is split over the cell and rows of
 * the sheet MarkParts (a cell holds at most 50 000 characters).
 * z: stacking order on the profile; the mark placed (or moved, or resized) last is on top.
 */

var MARK_KINDS = ['text', 'draw', 'image'];
var MARK_TEXT_MAX = 500;
var MARK_DATA_URL_MAX = 45000; // a sheet cell holds at most 50 000 characters
var MARK_DATA_URL_RE = /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+\/]+={0,2}$/;
var MARK_GIF_MAX = 1400000; // characters of a GIF data URL: a file of about 1 MB
var MARK_CELL_MAX = 45000;
var MARK_WIDTH_MIN = 40;
var MARK_WIDTH_MAX = 600;
var MARKS_PER_PROFILE_MAX = 300;

// The margins of «Команда» (around the team photo): one shared board, kept in ProfileMarks with
// profile_email 'team' (not an email, so it never matches a person). It has no owner: only
// the authors move, edit and delete their marks there.
var TEAM_BOARD_ = 'team';

/** The board a mark lives on: an active member ({id} or {email}) or «Команда» ({id: 'team'}). */
function markBoard_(payload) {
  if (payload && payload.id === TEAM_BOARD_) return { email: TEAM_BOARD_ };
  return findMemberByKey_(payload);
}

/** Action `listMarks`: marks on an active member's profile ({id} or {email}) or on «Команда»
 * ({id: 'team'}), bottom first. */
function actionListMarks_(user, payload) {
  var member = markBoard_(payload);
  var names = userNames_();
  return readRowsIfAny_('ProfileMarks')
    .filter(function (row) {
      return normalizeEmail_(row.profile_email) === member.email && !isTrue_(row.deleted);
    })
    .sort(function (a, b) {
      var dz = markZ_(a) - markZ_(b);
      if (dz) return dz;
      return cellText_(a.created_at) < cellText_(b.created_at) ? -1 : 1;
    })
    .map(function (row) { return toMark_(row, user, names); });
}

/**
 * Action `saveMark`: create a mark on a colleague's profile (no id; payload.profile is their
 * public id or email) or edit one's own mark (with id).
 * Payload: { id?, profile?, kind, data, side, x, y, w, anonymous, frame? }. Kind cannot change.
 * frame: text marks only, TRUE = shown in a framed box (default: plain text).
 */
function actionSaveMark_(user, payload) {
  if (!payload || typeof payload !== 'object') throw apiError_('VALIDATION', 'Missing payload');
  var id = typeof payload.id === 'string' ? payload.id.trim() : '';
  var place = validateMarkPlace_(payload);
  var anonymous = payload.anonymous === true;
  var frame = payload.frame === true;

  return withLock_(function () {
    ensureSheet_('ProfileMarks');
    ensureColumns_('ProfileMarks');
    var now = nowIso_();
    if (id) {
      var row = findMark_(id);
      if (normalizeEmail_(row.author_email) !== user.email) throw apiError_('NOT_FOUND', 'Mark not found');
      var kind = cellText_(row.kind);
      var fields = {
        data: storeMarkData_(cellText_(row.id), validateMarkData_(kind, payload.data)),
        anonymous: anonymous && normalizeEmail_(row.profile_email) !== user.email,
        side: place.side, x: place.x, y: place.y, w: place.w,
        frame: frame && kind === 'text',
        updated_at: now
      };
      updateRow_('ProfileMarks', row._row, fields);
      Object.keys(fields).forEach(function (k) { row[k] = fields[k]; });
      return toMark_(row, user, userNames_());
    }

    var profileKey = typeof payload.profile === 'string' ? payload.profile.trim() : '';
    var member = markBoard_(profileKey.indexOf('@') === -1 ? { id: profileKey } : { email: profileKey });
    if (member.email === user.email) anonymous = false; // own margins: always signed
    var newKind = typeof payload.kind === 'string' ? payload.kind : '';
    if (MARK_KINDS.indexOf(newKind) === -1) throw apiError_('VALIDATION', 'Unknown mark kind');
    var count = readRows_('ProfileMarks').filter(function (r) {
      return normalizeEmail_(r.profile_email) === member.email && !isTrue_(r.deleted);
    }).length;
    if (count >= MARKS_PER_PROFILE_MAX) throw apiError_('VALIDATION', 'This profile has too many marks');

    var markId = newId_();
    var mark = {
      id: markId,
      profile_email: member.email,
      author_email: user.email,
      anonymous: anonymous,
      kind: newKind,
      data: storeMarkData_(markId, validateMarkData_(newKind, payload.data)),
      side: place.side, x: place.x, y: place.y, w: place.w,
      created_at: now,
      updated_at: now,
      deleted: false,
      z: topMarkZ_(member.email) + 1,
      frame: frame && newKind === 'text'
    };
    var rowIndex = appendRow_('ProfileMarks', mark);
    mark._row = rowIndex;
    return toMark_(mark, user, userNames_());
  });
}

/**
 * Action `moveMark`: {id, side, x, y, w?, z?}. Allowed to the mark's author and the profile owner.
 * w (optional) resizes the mark. The moved mark goes on top of the others, unless z (a number,
 * used when an earlier move is undone) puts it back in its old place in the stack.
 */
function actionMoveMark_(user, payload) {
  var id = payload && typeof payload.id === 'string' ? payload.id.trim() : '';
  if (!id) throw apiError_('VALIDATION', 'Missing mark id');
  var place = validateMarkPlace_(payload, payload.w === undefined);
  return withLock_(function () {
    ensureSheet_('ProfileMarks');
    ensureColumns_('ProfileMarks');
    var row = findMark_(id);
    if (!canManageMark_(row, user)) throw apiError_('NOT_FOUND', 'Mark not found');
    var fields = { side: place.side, x: place.x, y: place.y };
    if (place.w !== undefined) fields.w = place.w;
    var z = Number(payload.z);
    if (typeof payload.z === 'number' && isFinite(z) && z >= 0) {
      fields.z = Math.round(z);
    } else {
      var top = topMarkZ_(normalizeEmail_(row.profile_email));
      if (markZ_(row) < top || !cellText_(row.z)) fields.z = top + 1;
    }
    updateRow_('ProfileMarks', row._row, fields);
    Object.keys(fields).forEach(function (k) { row[k] = fields[k]; });
    return toMark_(row, user, userNames_());
  });
}

/** Action `deleteMark`: {id}. Soft delete by the mark's author or the profile owner. */
function actionDeleteMark_(user, payload) {
  var id = payload && typeof payload.id === 'string' ? payload.id.trim() : '';
  if (!id) throw apiError_('VALIDATION', 'Missing mark id');
  return withLock_(function () {
    ensureSheet_('ProfileMarks');
    var row = findMark_(id);
    if (!canManageMark_(row, user)) throw apiError_('NOT_FOUND', 'Mark not found');
    updateRow_('ProfileMarks', row._row, { deleted: true, updated_at: nowIso_() });
    return { id: id };
  });
}

/**
 * Action `restoreMark`: {id}. Brings back a deleted mark (undo of a delete or of adding one).
 * Allowed to the mark's author and the profile owner, while the profile has room.
 */
function actionRestoreMark_(user, payload) {
  var id = payload && typeof payload.id === 'string' ? payload.id.trim() : '';
  if (!id) throw apiError_('VALIDATION', 'Missing mark id');
  return withLock_(function () {
    ensureSheet_('ProfileMarks');
    var rows = readRowsIfAny_('ProfileMarks');
    var row = null;
    for (var i = 0; i < rows.length; i++) {
      if (cellText_(rows[i].id) === id) { row = rows[i]; break; }
    }
    if (!row || !canManageMark_(row, user)) throw apiError_('NOT_FOUND', 'Mark not found');
    if (isTrue_(row.deleted)) {
      var profile = normalizeEmail_(row.profile_email);
      var count = rows.filter(function (r) {
        return normalizeEmail_(r.profile_email) === profile && !isTrue_(r.deleted);
      }).length;
      if (count >= MARKS_PER_PROFILE_MAX) throw apiError_('VALIDATION', 'This profile has too many marks');
      updateRow_('ProfileMarks', row._row, { deleted: false, updated_at: nowIso_() });
      row.deleted = false;
    }
    return toMark_(row, user, userNames_());
  });
}

function markZ_(row) {
  var n = Number(row.z);
  return cellText_(row.z) !== '' && isFinite(n) ? n : 0;
}

/** The highest z among the live marks on a profile (0 when none has one). */
function topMarkZ_(profileEmail) {
  var top = 0;
  readRowsIfAny_('ProfileMarks').forEach(function (r) {
    if (normalizeEmail_(r.profile_email) === profileEmail && !isTrue_(r.deleted)) top = Math.max(top, markZ_(r));
  });
  return top;
}

function findMark_(id) {
  var rows = readRowsIfAny_('ProfileMarks');
  for (var i = 0; i < rows.length; i++) {
    if (cellText_(rows[i].id) === id && !isTrue_(rows[i].deleted)) return rows[i];
  }
  throw apiError_('NOT_FOUND', 'Mark not found');
}

function canManageMark_(row, user) {
  return normalizeEmail_(row.author_email) === user.email || normalizeEmail_(row.profile_email) === user.email;
}

/** side 'left' | 'right'; x, y fractions 0..1 of the margin; w width in px (not for moves). */
function validateMarkPlace_(payload, moveOnly) {
  var side = payload.side === 'right' ? 'right' : payload.side === 'left' ? 'left' : '';
  if (!side) throw apiError_('VALIDATION', 'side must be left or right');
  var frac = function (v) {
    var n = Number(v);
    if (typeof v !== 'number' || !isFinite(n)) throw apiError_('VALIDATION', 'x and y must be numbers');
    return Math.round(Math.min(1, Math.max(0, n)) * 10000) / 10000;
  };
  var place = { side: side, x: frac(payload.x), y: frac(payload.y) };
  if (!moveOnly) {
    var w = Number(payload.w);
    if (typeof payload.w !== 'number' || !isFinite(w)) throw apiError_('VALIDATION', 'w must be a number');
    place.w = Math.round(Math.min(MARK_WIDTH_MAX, Math.max(MARK_WIDTH_MIN, w)));
  }
  return place;
}

function validateMarkData_(kind, data) {
  if (typeof data !== 'string') throw apiError_('VALIDATION', 'Missing data');
  if (kind === 'text') {
    var text = data.trim();
    if (!text) throw apiError_('VALIDATION', 'Text is empty');
    if (text.length > MARK_TEXT_MAX) throw apiError_('VALIDATION', 'Text is longer than ' + MARK_TEXT_MAX + ' characters');
    return text;
  }
  var gif = data.indexOf('data:image/gif;') === 0;
  if (data.length > (gif ? MARK_GIF_MAX : MARK_DATA_URL_MAX)) throw apiError_('VALIDATION', 'Image is too large');
  if (!MARK_DATA_URL_RE.test(data)) throw apiError_('VALIDATION', 'Image must be PNG, JPEG, WebP or GIF');
  return data;
}

/**
 * Keeps a mark's data: returns what goes into its own cell and puts the rest (a big GIF) into
 * rows of MarkParts, reusing the mark's old rows and empty ones. Call inside withLock_.
 */
function storeMarkData_(markId, data) {
  var rest = [];
  for (var at = MARK_CELL_MAX; at < data.length; at += MARK_CELL_MAX) rest.push(data.slice(at, at + MARK_CELL_MAX));
  var rows = readRowsIfAny_('MarkParts');
  var old = rows.filter(function (r) { return cellText_(r.mark_id) === markId; })
    .sort(function (a, b) { return Number(a.part) - Number(b.part); });
  if (!rest.length && !old.length) return data.slice(0, MARK_CELL_MAX);
  ensureSheet_('MarkParts');
  var free = rows.filter(function (r) { return !cellText_(r.mark_id); });
  rest.forEach(function (chunk, i) {
    var fields = { mark_id: markId, part: i + 1, data: chunk };
    var row = old[i] || free.shift();
    if (row) updateRow_('MarkParts', row._row, fields);
    else appendRow_('MarkParts', fields);
  });
  old.slice(rest.length).forEach(function (row) {
    updateRow_('MarkParts', row._row, { mark_id: '', part: '', data: '' });
  });
  return data.slice(0, MARK_CELL_MAX);
}

var markPartsCache_ = null;

/** mark id -> the rest of its data (joined MarkParts rows), for the marks that have any. */
function markParts_() {
  var rows = readRowsIfAny_('MarkParts');
  if (markPartsCache_ && markPartsCache_.rows === rows) return markPartsCache_.map;
  var byMark = {};
  rows.forEach(function (r) {
    var id = cellText_(r.mark_id);
    if (id) (byMark[id] = byMark[id] || []).push(r);
  });
  var map = {};
  Object.keys(byMark).forEach(function (id) {
    map[id] = byMark[id].sort(function (a, b) { return Number(a.part) - Number(b.part); })
      .map(function (r) { return cellText_(r.data); }).join('');
  });
  markPartsCache_ = { rows: rows, map: map };
  return map;
}

/** Shape returned to the client. The author's email is never sent. */
function toMark_(row, user, names) {
  var author = normalizeEmail_(row.author_email);
  var anonymous = isTrue_(row.anonymous);
  var mine = author === user.email;
  var owner = normalizeEmail_(row.profile_email) === user.email;
  var num = function (v, d) { var n = Number(v); return isFinite(n) && cellText_(v) !== '' ? n : d; };
  return {
    id: cellText_(row.id),
    kind: cellText_(row.kind),
    data: cellText_(row.data) + (markParts_()[cellText_(row.id)] || ''),
    side: cellText_(row.side) === 'right' ? 'right' : 'left',
    x: num(row.x, 0),
    y: num(row.y, 0),
    w: num(row.w, 160),
    z: markZ_(row),
    frame: isTrue_(row.frame),
    anonymous: anonymous,
    author_name: anonymous ? '' : (names[author] || ''),
    mine: mine,
    can_edit: mine,
    can_move: mine || owner,
    can_delete: mine || owner
  };
}
