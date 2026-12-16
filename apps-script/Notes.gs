/**
 * Notes: listMyNotes, listPublicNotes, saveNote, deleteNote.
 * Private notes are never returned to anyone but the author: all filtering is here,
 * on the server. Only the author can edit or delete a note. The author is always
 * the email from the verified token, never a value from the payload.
 */

var NOTE_TITLE_MAX = 200;
var NOTE_BODY_MAX = 10000;
var NOTE_VISIBILITY = ['public', 'private'];

/** Action `listMyNotes`: all of the author's notes (public + private), newest change first. */
function actionListMyNotes_(user) {
  return readRows_('Notes')
    .filter(function (row) {
      return normalizeEmail_(row.author_email) === user.email && !isTrue_(row.deleted);
    })
    .map(toMyNote_)
    .sort(byDateDesc_('updated_at'));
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

/** Action `saveNote`: creates a note (no id) or updates the author's own note. */
function actionSaveNote_(user, payload) {
  var note = validateNote_(payload);
  var id = payload.id === undefined || payload.id === null || payload.id === ''
    ? null
    : String(payload.id);

  return withLock_(function () {
    var now = nowIso_();
    if (!id) {
      var created = {
        id: newId_(),
        author_email: user.email,
        title: note.title,
        body: note.body,
        visibility: note.visibility,
        created_at: now,
        updated_at: now,
        deleted: false
      };
      appendRow_('Notes', created);
      return toMyNote_(created);
    }

    var row = findOwnNote_(user, id);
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
    created_at: cellText_(row.created_at),
    updated_at: cellText_(row.updated_at)
  };
}

function byDateDesc_(field) {
  return function (a, b) {
    return a[field] < b[field] ? 1 : a[field] > b[field] ? -1 : 0;
  };
}
