/**
 * Folders: listFolders, saveFolder, deleteFolder (and moveNote in Notes.gs).
 * A folder belongs to one author and only groups that author's own notes.
 * Nobody else ever sees or changes it: every lookup checks author_email against the
 * verified token, and someone else's folder answers NOT_FOUND like a missing one.
 * Deleting a folder is soft and keeps its notes: they simply lose the folder.
 */

var FOLDER_NAME_MAX = 50;
var FOLDERS_MAX = 100;

/** Action `listFolders`: the author's folders in their order: [{id, name, created_at}]. */
function actionListFolders_(user) {
  return ownFolders_(user, readRowsIfAny_('Folders'))
    .sort(function (a, b) {
      var order = folderOrder_(a) - folderOrder_(b);
      if (order) return order;
      var ac = cellText_(a.created_at);
      var bc = cellText_(b.created_at);
      return ac < bc ? -1 : ac > bc ? 1 : 0;
    })
    .map(toFolder_);
}

/**
 * Action `saveFolder`: creates a folder (no id) or renames the author's own folder.
 * `new_id`: the new folder's id made by the site, safe to repeat (see saveNote).
 */
function actionSaveFolder_(user, payload) {
  var name = validateFolderName_(payload);
  var id = payload.id === undefined || payload.id === null || payload.id === '' ? null : String(payload.id);
  var newId = id ? '' : validateNewId_(payload.new_id);

  return withLock_(function () {
    ensureSheet_('Folders');
    var now = nowIso_();
    if (newId && idExists_('Folders', newId)) id = newId; // a repeated request
    if (!id) {
      var own = ownFolders_(user, readRows_('Folders'));
      if (own.length >= FOLDERS_MAX) {
        throw apiError_('VALIDATION', 'Too many folders (max ' + FOLDERS_MAX + ')');
      }
      var created = {
        id: newId || newId_(),
        author_email: user.email,
        name: name,
        created_at: now,
        updated_at: now,
        deleted: false,
        sort_order: own.reduce(function (max, row) { return Math.max(max, folderOrder_(row)); }, 0) + 1
      };
      appendRow_('Folders', created);
      return toFolder_(created);
    }
    var row = findOwnFolder_(user, id);
    updateRow_('Folders', row._row, { name: name, updated_at: now });
    row.name = name;
    return toFolder_(row);
  });
}

/** Action `deleteFolder`: soft-deletes the author's own folder; its notes stay, without a folder. */
function actionDeleteFolder_(user, payload) {
  var id = payload && typeof payload.id === 'string' ? payload.id : '';
  if (!id) throw apiError_('VALIDATION', 'Missing folder id');
  return withLock_(function () {
    var row = findOwnFolder_(user, id);
    updateRow_('Folders', row._row, { deleted: true, updated_at: nowIso_() });
    var updates = ownNotes_(user, readRows_('Notes'))
      .filter(function (note) { return cellText_(note.folder_id) === id; })
      .map(function (note) { return { row: note._row, value: '' }; });
    if (updates.length) {
      ensureColumns_('Notes');
      updateColumn_('Notes', 'folder_id', updates);
    }
    return { id: id, moved: updates.length };
  });
}

/**
 * Action `reorderFolders`: saves the order of the author's own folders (`ids`, first to last).
 * Every id must be the author's own non-deleted folder; folders not listed keep their place value.
 */
function actionReorderFolders_(user, payload) {
  var ids = payload && payload.ids;
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > FOLDERS_MAX) {
    throw apiError_('VALIDATION', 'ids must be a non-empty list');
  }
  var seen = {};
  ids.forEach(function (id) {
    if (typeof id !== 'string' || !id || seen[id]) throw apiError_('VALIDATION', 'Invalid folder id');
    seen[id] = true;
  });
  return withLock_(function () {
    var byId = {};
    ownFolders_(user, readRowsIfAny_('Folders')).forEach(function (row) { byId[cellText_(row.id)] = row; });
    var updates = ids.map(function (id, index) {
      var row = byId[id];
      if (!row) throw apiError_('NOT_FOUND', 'Folder not found');
      return { row: row._row, value: index + 1 };
    });
    updateColumn_('Folders', 'sort_order', updates);
    return { count: updates.length };
  });
}

/**
 * Action `setGeneralFolderName`: renames the author's «Загальні» tab (notes without a folder).
 * Stored in the author's own Users row. Returns { name }.
 */
function actionSetGeneralFolderName_(user, payload) {
  var name = validateFolderName_(payload);
  return withLock_(function () {
    ensureColumns_('Users');
    var row = findOwnUserRow_(user.email);
    if (!row) throw apiError_('FORBIDDEN', 'User is not allowed');
    updateRow_('Users', row._row, { general_folder: name });
    return { name: name };
  });
}

/** The author's own non-deleted folders. */
function ownFolders_(user, rows) {
  return rows.filter(function (row) {
    return normalizeEmail_(row.author_email) === user.email && !isTrue_(row.deleted);
  });
}

/**
 * Finds a non-deleted folder of this author, or throws NOT_FOUND (also for someone else's
 * folder, so the API never reveals that it exists). Call inside withLock_.
 */
function findOwnFolder_(user, id) {
  var rows = readRowsIfAny_('Folders');
  for (var i = 0; i < rows.length; i++) {
    if (cellText_(rows[i].id) === id) {
      if (normalizeEmail_(rows[i].author_email) !== user.email || isTrue_(rows[i].deleted)) break;
      return rows[i];
    }
  }
  throw apiError_('NOT_FOUND', 'Folder not found');
}

/**
 * Turns a folder id from the payload into a checked one: '' (no folder) or the id of the
 * author's own folder. Anything else throws. Call inside withLock_.
 */
function checkedFolderId_(user, value) {
  if (value === undefined || value === null || value === '') return '';
  if (typeof value !== 'string') throw apiError_('VALIDATION', 'Invalid folder id');
  return cellText_(findOwnFolder_(user, value).id);
}

function validateFolderName_(payload) {
  if (!payload || typeof payload !== 'object') throw apiError_('VALIDATION', 'Missing payload');
  var name = typeof payload.name === 'string' ? payload.name.trim().replace(/\s+/g, ' ') : '';
  if (!name) throw apiError_('VALIDATION', 'Folder name is empty');
  if (name.length > FOLDER_NAME_MAX) {
    throw apiError_('VALIDATION', 'Folder name is longer than ' + FOLDER_NAME_MAX + ' characters');
  }
  return name;
}

function folderOrder_(row) {
  var n = Number(cellText_(row.sort_order));
  return isFinite(n) ? n : 0;
}

function toFolder_(row) {
  return {
    id: cellText_(row.id),
    name: cellText_(row.name),
    created_at: cellText_(row.created_at)
  };
}
