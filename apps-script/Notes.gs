/**
 * Notes: listMyNotes, listPublicNotes, saveNote, deleteNote, setNotePinned, reorderNotes, moveNote.
 * Private notes are never returned to anyone but the author: all filtering is here,
 * on the server. Only the author can edit or delete a note. The author is always
 * the email from the verified token, never a value from the payload.
 *
 * `body` is plain text with a small Markdown-like markup (headings, lists, checklists,
 * **bold** etc.). It is stored and returned as text only: the server never produces HTML,
 * and the site renders it with DOM methods (textContent), so markup cannot inject code.
 *
 * Order of the author's own list: pinned notes first, then by `sort_order` (bigger = higher),
 * then by the latest change. A new note gets the biggest sort_order, so it lands on top.
 *
 * `folder_id` is '' (no folder) or the id of one of the author's own folders (Folders.gs).
 */

var NOTE_TITLE_MAX = 200;
var NOTE_BODY_MAX = 10000;
var NOTE_VISIBILITY = ['public', 'private'];
var REORDER_MAX = 2000;

/** Action `listMyNotes`: all of the author's notes (public + private), in the author's order. */
function actionListMyNotes_(user) {
  return ownNotes_(user, readRows_('Notes'))
    .sort(byMyOrder_)
    .map(toMyNote_);
}

/** Action `listPublicNotes`: public notes of everyone, with the author's name, newest first. */
function actionListPublicNotes_(user) {
  var names = userNames_();
  return readRows_('Notes')
    .filter(function (row) {
      return cellText_(row.visibility) === 'public' && !isTrue_(row.deleted);
    })
    .map(function (row) {
      var email = normalizeEmail_(row.author_email);
      return {
        id: cellText_(row.id),
        title: cellText_(row.title),
        body: cellText_(row.body),
        author_name: names[email] || email,
        author_email: email,
        mine: email === user.email,
        created_at: cellText_(row.created_at),
        updated_at: cellText_(row.updated_at)
      };
    })
    .sort(byDateDesc_('created_at'));
}

/**
 * Action `saveNote`: creates a note (no id) or updates the author's own note.
 * A new note may be put straight into one of the author's folders (`folder_id`);
 * an update keeps the note's folder (use moveNote to change it).
 *
 * The site saves in the background and may repeat a request after a lost connection:
 *  - `new_id` (a UUID made by the site) is the id of a new note; if it already exists as the
 *    author's own note, the repeat updates it instead of creating a second one;
 *  - `base_updated_at` is the `updated_at` the edit started from. If the note has changed since
 *    (on another device), the text being replaced always goes to the version history.
 */
function actionSaveNote_(user, payload) {
  var note = validateNote_(payload);
  var id = payload.id === undefined || payload.id === null || payload.id === ''
    ? null
    : String(payload.id);

  var newId = id ? '' : validateNewId_(payload.new_id);

  return withLock_(function () {
    var now = nowIso_();
    if (newId && idExists_('Notes', newId)) id = newId; // a repeated request
    if (!id) {
      ensureColumns_('Notes');
      var folderId = checkedFolderId_(user, payload.folder_id);
      var created = {
        id: newId || newId_(),
        author_email: user.email,
        title: note.title,
        body: note.body,
        visibility: note.visibility,
        created_at: now,
        updated_at: now,
        deleted: false,
        pinned: false,
        sort_order: maxSortOrder_(user) + 1,
        folder_id: folderId
      };
      appendRow_('Notes', created);
      return toMyNote_(created);
    }

    var row = findOwnNote_(user, id);
    var base = typeof payload.base_updated_at === 'string' ? payload.base_updated_at : '';
    saveVersion_(user, row, note, Boolean(base) && base !== cellText_(row.updated_at));
    updateRow_('Notes', row._row, {
      title: note.title,
      body: note.body,
      visibility: note.visibility,
      updated_at: now
    });
    row.title = note.title;
    row.body = note.body;
    row.visibility = note.visibility;
    row.updated_at = now;
    return toMyNote_(row);
  });
}

/** Action `deleteNote`: soft-deletes the author's own note. */
function actionDeleteNote_(user, payload) {
  var id = payload && typeof payload.id === 'string' ? payload.id : '';
  if (!id) throw apiError_('VALIDATION', 'Missing note id');
  return withLock_(function () {
    var row = findOwnNote_(user, id);
    updateRow_('Notes', row._row, { deleted: true, updated_at: nowIso_() });
    return { id: id };
  });
}

/**
 * Action `setNotePinned`: pins the author's own note to the top of their list, or unpins it.
 * Either way the note moves to the top of its group (pinned / not pinned).
 */
function actionSetNotePinned_(user, payload) {
  var id = payload && typeof payload.id === 'string' ? payload.id : '';
  if (!id) throw apiError_('VALIDATION', 'Missing note id');
  if (typeof payload.pinned !== 'boolean') throw apiError_('VALIDATION', 'pinned must be true or false');
  return withLock_(function () {
    ensureColumns_('Notes');
    var row = findOwnNote_(user, id);
    var order = maxSortOrder_(user) + 1;
    // updated_at is left alone: pinning does not change the note itself.
    updateRow_('Notes', row._row, { pinned: payload.pinned, sort_order: order });
    row.pinned = payload.pinned;
    row.sort_order = order;
    return toMyNote_(row);
  });
}

/**
 * Action `reorderNotes`: saves the order of the author's own notes. `ids` lists the notes
 * top first. Every id must be the author's own non-deleted note; notes not listed keep theirs.
 */
function actionReorderNotes_(user, payload) {
  var ids = payload && payload.ids;
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > REORDER_MAX) {
    throw apiError_('VALIDATION', 'ids must be a non-empty list');
  }
  var seen = {};
  ids.forEach(function (id) {
    if (typeof id !== 'string' || !id || seen[id]) throw apiError_('VALIDATION', 'Invalid note id');
    seen[id] = true;
  });

  return withLock_(function () {
    ensureColumns_('Notes');
    var byId = {};
    ownNotes_(user, readRows_('Notes')).forEach(function (row) { byId[cellText_(row.id)] = row; });
    var updates = ids.map(function (id, index) {
      var row = byId[id];
      if (!row) throw apiError_('NOT_FOUND', 'Note not found');
      return { row: row._row, value: ids.length - index };
    });
    updateColumn_('Notes', 'sort_order', updates);
    return { count: updates.length };
  });
}

/**
 * Action `moveNote`: puts the author's own note into one of their folders,
 * or takes it out of any folder (folder_id ''). Returns the note.
 */
function actionMoveNote_(user, payload) {
  var id = payload && typeof payload.id === 'string' ? payload.id : '';
  if (!id) throw apiError_('VALIDATION', 'Missing note id');
  return withLock_(function () {
    ensureColumns_('Notes');
    var folderId = checkedFolderId_(user, payload.folder_id);
    var row = findOwnNote_(user, id);
    // updated_at is left alone: moving does not change the note itself.
    updateRow_('Notes', row._row, { folder_id: folderId });
    row.folder_id = folderId;
    return toMyNote_(row);
  });
}

var VERSION_GAP_MS = 10 * 60 * 1000; // at most one saved version per note per 10 minutes
var VERSIONS_LIST_MAX = 30;

/**
 * Before a note changes, keeps its previous title and body in NoteVersions, so the author
 * can bring an older text back. Quick saves in a row (ticking checkboxes, re-saving)
 * add one version per 10 minutes; `always` skips that limit. Call inside withLock_.
 */
function saveVersion_(user, row, next, always) {
  var title = cellText_(row.title);
  var body = cellText_(row.body);
  if (title === next.title && body === next.body) return;
  var id = cellText_(row.id);
  var latest = '';
  readColumns_('NoteVersions', ['note_id', 'created_at']).forEach(function (v) {
    if (cellText_(v.note_id) === id && cellText_(v.created_at) > latest) latest = cellText_(v.created_at);
  });
  var savedAt = cellText_(row.updated_at) || nowIso_();
  if (!always && latest && new Date(savedAt).getTime() - new Date(latest).getTime() < VERSION_GAP_MS) return;
  ensureSheet_('NoteVersions');
  appendRow_('NoteVersions', {
    id: newId_(),
    note_id: id,
    author_email: user.email,
    title: title,
    body: body,
    created_at: savedAt
  });
}

/**
 * Action `listNoteVersions`: earlier versions of the author's own note, newest first
 * (up to 30): [{id, title, body, created_at}]. created_at = when that text was saved.
 */
function actionListNoteVersions_(user, payload) {
  var id = payload && typeof payload.id === 'string' ? payload.id : '';
  if (!id) throw apiError_('VALIDATION', 'Missing note id');
  findOwnNote_(user, id);
  return readRowsIfAny_('NoteVersions')
    .filter(function (v) {
      return cellText_(v.note_id) === id && normalizeEmail_(v.author_email) === user.email;
    })
    .map(function (v) {
      return {
        id: cellText_(v.id),
        title: cellText_(v.title),
        body: cellText_(v.body),
        created_at: cellText_(v.created_at)
      };
    })
    .sort(byDateDesc_('created_at'))
    .slice(0, VERSIONS_LIST_MAX);
}

/**
 * Action `setNoteDeadline`: sets the deadline of the author's own note ('YYYY-MM-DD'),
 * or removes it (''). With start ('YYYY-MM-DD', before the deadline) it is a period «from – to»;
 * without start, one day. Returns the note.
 */
function actionSetNoteDeadline_(user, payload) {
  var id = payload && typeof payload.id === 'string' ? payload.id : '';
  if (!id) throw apiError_('VALIDATION', 'Missing note id');
  var deadline = payload.deadline === null || payload.deadline === undefined ? '' : payload.deadline;
  if (typeof deadline !== 'string' || (deadline && !isValidDay_(deadline))) {
    throw apiError_('VALIDATION', 'deadline must be YYYY-MM-DD or empty');
  }
  var start = typeof payload.start === 'string' ? payload.start.trim() : '';
  if (start && !isValidDay_(start)) throw apiError_('VALIDATION', 'start must be YYYY-MM-DD or empty');
  if (!deadline || start >= deadline) start = ''; // one day: no period
  return withLock_(function () {
    ensureColumns_('Notes');
    var row = findOwnNote_(user, id);
    // updated_at is left alone: a deadline does not change the note's text.
    updateRow_('Notes', row._row, { deadline: deadline, deadline_start: start });
    row.deadline = deadline;
    row.deadline_start = start;
    return toMyNote_(row);
  });
}

/** A real calendar day written as YYYY-MM-DD. */
function isValidDay_(value) {
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return false;
  var d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]);
}

/** Background colours a note may have ('' = none). The site picks the shades per theme. */
var NOTE_COLORS = ['red', 'orange', 'yellow', 'green', 'blue', 'purple', 'gray'];
var NOTE_CUSTOM_COLOR_RE = /^#[0-9a-f]{8}$/; // own colour from the picker: #rrggbbaa

function isNoteColor_(text) {
  return NOTE_COLORS.indexOf(text) !== -1 || NOTE_CUSTOM_COLOR_RE.test(text);
}

function noteColor_(value) {
  var text = cellText_(value).trim().toLowerCase();
  return isNoteColor_(text) ? text : '';
}

/**
 * Action `setNoteColor`: sets the background colour of the author's own note
 * (one of NOTE_COLORS or an own '#rrggbbaa') or removes it (''). updated_at is not changed. Returns the note.
 */
function actionSetNoteColor_(user, payload) {
  var id = payload && typeof payload.id === 'string' ? payload.id : '';
  if (!id) throw apiError_('VALIDATION', 'Missing note id');
  var color = payload.color === null || payload.color === undefined ? '' : payload.color;
  if (typeof color === 'string') color = color.trim().toLowerCase();
  if (typeof color !== 'string' || (color && !isNoteColor_(color))) {
    throw apiError_('VALIDATION', 'Unknown colour');
  }
  return withLock_(function () {
    ensureColumns_('Notes');
    var row = findOwnNote_(user, id);
    updateRow_('Notes', row._row, { color: color });
    row.color = color;
    return toMyNote_(row);
  });
}

/** Deadline cell as 'YYYY-MM-DD' (a cell Sheets turned into a date is read back too). */
function deadlineText_(value) {
  if (value instanceof Date) return Utilities.formatDate(value, Session.getScriptTimeZone(), 'yyyy-MM-dd');
  var text = cellText_(value).trim();
  return isValidDay_(text) ? text : '';
}

/** The first day of a deadline period ('' = the deadline is one day). */
function deadlineStart_(row) {
  var end = deadlineText_(row.deadline);
  var start = deadlineText_(row.deadline_start);
  return end && start && start < end ? start : '';
}

/** The author's own non-deleted rows. */
function ownNotes_(user, rows) {
  return rows.filter(function (row) {
    return normalizeEmail_(row.author_email) === user.email && !isTrue_(row.deleted);
  });
}

function sortOrderOf_(row) {
  var n = Number(cellText_(row.sort_order));
  return isFinite(n) ? n : 0;
}

/** Biggest sort_order among the author's notes (0 when none). Call inside withLock_. */
function maxSortOrder_(user) {
  return ownNotes_(user, readRows_('Notes')).reduce(function (max, row) {
    return Math.max(max, sortOrderOf_(row));
  }, 0);
}

/** Pinned first, then bigger sort_order, then the latest change. */
function byMyOrder_(a, b) {
  var pinned = (isTrue_(b.pinned) ? 1 : 0) - (isTrue_(a.pinned) ? 1 : 0);
  if (pinned) return pinned;
  var order = sortOrderOf_(b) - sortOrderOf_(a);
  if (order) return order;
  var au = cellText_(a.updated_at);
  var bu = cellText_(b.updated_at);
  return au < bu ? 1 : au > bu ? -1 : 0;
}

/**
 * Finds a non-deleted note of this author. Someone else's note gives NOT_FOUND
 * too, so the API never reveals that a private note exists. Call inside withLock_.
 */
function findOwnNote_(user, id) {
  var rows = readRows_('Notes');
  for (var i = 0; i < rows.length; i++) {
    var row = rows[i];
    if (cellText_(row.id) === id) {
      if (normalizeEmail_(row.author_email) !== user.email || isTrue_(row.deleted)) break;
      return row;
    }
  }
  throw apiError_('NOT_FOUND', 'Note not found');
}

/** An id made by the site for a new note or folder: a UUID, or '' when absent. */
function validateNewId_(value) {
  if (value === undefined || value === null || value === '') return '';
  if (typeof value !== 'string' || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value)) {
    throw apiError_('VALIDATION', 'new_id must be a UUID');
  }
  return value;
}

/** True when any row (anyone's, deleted too) has this id. Call inside withLock_. */
function idExists_(name, id) {
  return readRows_(name).some(function (row) { return cellText_(row.id) === id; });
}

function validateNote_(payload) {
  if (!payload || typeof payload !== 'object') throw apiError_('VALIDATION', 'Missing payload');
  var title = typeof payload.title === 'string' ? payload.title.trim() : '';
  var body = typeof payload.body === 'string' ? payload.body.trim() : '';
  var visibility = payload.visibility;

  if (!title && !body) throw apiError_('VALIDATION', 'Note is empty');
  if (title.length > NOTE_TITLE_MAX) {
    throw apiError_('VALIDATION', 'Title is longer than ' + NOTE_TITLE_MAX + ' characters');
  }
  if (body.length > NOTE_BODY_MAX) {
    throw apiError_('VALIDATION', 'Body is longer than ' + NOTE_BODY_MAX + ' characters');
  }
  if (NOTE_VISIBILITY.indexOf(visibility) === -1) {
    throw apiError_('VALIDATION', 'Visibility must be public or private');
  }
  return { title: title, body: body, visibility: visibility };
}

/** Shape of a note returned to its author. */
function toMyNote_(row) {
  return {
    id: cellText_(row.id),
    title: cellText_(row.title),
    body: cellText_(row.body),
    visibility: cellText_(row.visibility) === 'public' ? 'public' : 'private',
    pinned: isTrue_(row.pinned),
    folder_id: cellText_(row.folder_id),
    deadline: deadlineText_(row.deadline),
    deadline_start: deadlineStart_(row),
    color: noteColor_(row.color),
    created_at: cellText_(row.created_at),
    updated_at: cellText_(row.updated_at)
  };
}

function byDateDesc_(field) {
  return function (a, b) {
    return a[field] < b[field] ? 1 : a[field] > b[field] ? -1 : 0;
  };
}
