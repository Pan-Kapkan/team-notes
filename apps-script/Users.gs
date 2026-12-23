/**
 * Users: lookup of active users and the actions `me`, `listTeam`, `getProfile`,
 * `updateProfile` (and `listUsers` in Stage 3).
 * A user may edit only their own name, position and bio. Email (the Google identity)
 * and role (set by an admin in the sheet) are never editable through the API.
 * Emails are stored and compared in lower case.
 */

/** Returns { email, name, role } of an active user, or null. */
function findActiveUser_(email) {
  var wanted = normalizeEmail_(email);
  if (!wanted) return null;
  var rows = readRows_('Users');
  for (var i = 0; i < rows.length; i++) {
    var row = rows[i];
    if (normalizeEmail_(row.email) === wanted && isTrue_(row.active)) {
      return {
        email: wanted,
        name: String(row.name || '').trim(),
        role: String(row.role || '').trim().toLowerCase() === 'admin' ? 'admin' : 'member'
      };
    }
  }
  return null;
}

/**
 * Action `me`: the current user with their profile fields.
 * On the first sign-in (no avatar yet) the Google account picture becomes the avatar.
 */
function actionMe_(user) {
  var member = findMember_(user.email) || {};
  var avatar = member.avatar || '';
  if (!avatar && user.picture) {
    avatar = user.picture;
    withLock_(function () {
      ensureColumns_('Users');
      var row = findOwnUserRow_(user.email);
      if (row && !cellText_(row.avatar).trim()) updateRow_('Users', row._row, { avatar: avatar });
    });
  }
  var own = findOwnUserRow_(user.email);
  return {
    id: userId_(user.email),
    email: user.email,
    name: user.name,
    role: user.role,
    position: member.position || '',
    bio: member.bio || '',
    avatar: avatar,
    general_folder: own ? cellText_(own.general_folder).trim() : '',
    greeting: own ? cellText_(own.greeting).trim() : '',
    greeting_hidden: own ? isTrue_(own.greeting_hidden) : false,
    palettes: own ? readPalettes_(own.palettes) : { note: [], text: [] }
  };
}

/** Action `bootstrap`: everything the start page needs, in one request. */
function actionBootstrap_(user) {
  return {
    user: actionMe_(user),
    notes: actionListMyNotes_(user),
    folders: actionListFolders_(user)
  };
}

/** An active member as returned by activeUsers_, or null. */
function findMember_(email) {
  var found = null;
  activeUsers_().forEach(function (m) { if (m.email === email) found = m; });
  return found;
}

/**
 * An active member by payload.id (public user id) or payload.email.
 * Missing both -> VALIDATION; unknown or inactive -> NOT_FOUND.
 */
function findMemberByKey_(payload) {
  var id = payload && typeof payload.id === 'string' ? payload.id.trim() : '';
  var email = normalizeEmail_(payload && typeof payload.email === 'string' ? payload.email : '');
  if (!id && !email) throw apiError_('VALIDATION', 'Missing id or email');
  var found = null;
  activeUsers_().forEach(function (m) {
    if ((id && m.id === id) || (!id && m.email === email)) found = m;
  });
  if (!found) throw apiError_('NOT_FOUND', 'User not found');
  return found;
}

/** The sheet row of an active user (with _row), or null. Call inside withLock_ before writing. */
function findOwnUserRow_(email) {
  var rows = readRows_('Users');
  for (var i = 0; i < rows.length; i++) {
    if (normalizeEmail_(rows[i].email) === email && isTrue_(rows[i].active)) return rows[i];
  }
  return null;
}

/** Map email -> display name of everyone in Users (inactive too, so old notes keep a name). */
function userNames_() {
  var names = {};
  readRows_('Users').forEach(function (row) {
    var email = normalizeEmail_(row.email);
    if (email) names[email] = cellText_(row.name).trim() || email;
  });
  return names;
}

/**
 * A short public id of a user for links (#my/<id>, #team/<id>): derived from the email,
 * so it needs no column and never changes. 12 characters of base64url SHA-256.
 */
function userId_(email) {
  var digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, 'team-notes:' + normalizeEmail_(email),
    Utilities.Charset.UTF_8);
  return Utilities.base64EncodeWebSafe(digest).slice(0, 12);
}

function normalizeEmail_(email) {
  return String(email || '').trim().toLowerCase();
}

/** Accepts a checkbox (true) or the text "TRUE" typed into the sheet. */
function isTrue_(value) {
  return value === true || String(value).trim().toUpperCase() === 'TRUE';
}

/** Active users as { email, name, role, joined_at }, sorted by name. */
function activeUsers_() {
  var seen = {};
  return readRows_('Users')
    .filter(function (row) {
      var email = normalizeEmail_(row.email);
      if (!email || !isTrue_(row.active) || seen[email]) return false;
      seen[email] = true;
      return true;
    })
    .map(function (row) {
      var email = normalizeEmail_(row.email);
      return {
        id: userId_(email),
        email: email,
        name: cellText_(row.name).trim() || email,
        role: String(row.role || '').trim().toLowerCase() === 'admin' ? 'admin' : 'member',
        joined_at: cellText_(row.created_at),
        position: cellText_(row.position).trim(),
        bio: cellText_(row.bio).trim(),
        avatar: cellText_(row.avatar).trim(),
        character: characterKey_(row)
      };
    })
    .sort(function (a, b) { return a.name.localeCompare(b.name, 'uk'); });
}

/**
 * Characters of the team photo on the «Команда» page. The owner fills the optional Users column
 * `character` by hand with a name from the reference table, e.g. «Великий Птах (Big Bird)»;
 * the full name, its Ukrainian or English part, or a short form all work (any case and spacing).
 * An unknown or empty name means no character: that person is not on the photo.
 */
var CHARACTERS_ = {
  bird: ['Великий Птах (Big Bird)', 'Великий Птах', 'Птах', 'Big Bird', 'Bird'],
  animal: ['Енімал (Animal)', 'Енімал', 'Animal'],
  piggy: ['Міс Піггі (Miss Piggy)', 'Міс Піггі', 'Піггі', 'Miss Piggy', 'Piggy'],
  grover: ['Гровер (Grover)', 'Гровер', 'Grover'],
  pepe: ['Пепе (Pepe the King Prawn)', 'Пепе', 'Pepe the King Prawn', 'Pepe'],
  oscar: ['Оскар (Oscar the Grouch)', 'Оскар', 'Oscar the Grouch', 'Oscar'],
  elmo: ['Елмо (Elmo)', 'Елмо', 'Elmo'],
  zoe: ['Зої (Zoe)', 'Зої', 'Zoe'],
  kermit: ['Жабеня Керміт (Kermit the Frog)', 'Жабеня Керміт', 'Керміт', 'Kermit the Frog', 'Kermit'],
  mouse: ['Таттер (Tutter)', 'Таттер', 'Tutter', 'Mouse'],
  rizzo: ['Ріццо (Rizzo the Rat)', 'Ріццо', 'Rizzo the Rat', 'Rizzo']
};
var characterIndex_ = null;

function characterWord_(text) {
  return String(text || '').toLowerCase().replace(/[^0-9a-zа-яіїєґё]/g, '');
}

/** The photo key ('bird', 'kermit'…) of a Users row, or '' (the column may be missing). */
function characterKey_(row) {
  var header = Object.keys(row).filter(function (k) { return String(k).trim().toLowerCase() === 'character'; })[0];
  var text = header ? cellText_(row[header]).trim() : '';
  if (!text) return '';
  if (!characterIndex_) {
    characterIndex_ = {};
    Object.keys(CHARACTERS_).forEach(function (key) {
      characterIndex_[key] = key;
      CHARACTERS_[key].forEach(function (name) { characterIndex_[characterWord_(name)] = key; });
    });
  }
  // The whole text, or its part before the brackets, or the part inside them.
  var parts = [text].concat(text.split(/[()]/));
  for (var i = 0; i < parts.length; i++) {
    var key = characterIndex_[characterWord_(parts[i])];
    if (key) return key;
  }
  return '';
}

/** Number of public, non-deleted notes per author email. */
function publicNoteCounts_() {
  var counts = {};
  readRows_('Notes').forEach(function (row) {
    if (cellText_(row.visibility) !== 'public' || isTrue_(row.deleted)) return;
    var email = normalizeEmail_(row.author_email);
    counts[email] = (counts[email] || 0) + 1;
  });
  return counts;
}

/** Action `listTeam`: active team members with their public note count. */
function actionListTeam_(user) {
  var counts = publicNoteCounts_();
  return activeUsers_().map(function (member) {
    member.public_notes = counts[member.email] || 0;
    member.me = member.email === user.email;
    return member;
  });
}

/**
 * Action `getProfile`: an active member and their PUBLIC notes only, newest first.
 * Private notes are never returned here, not even on one's own profile:
 * the profile shows what colleagues see. Inactive or unknown email -> NOT_FOUND.
 */
function actionGetProfile_(user, payload) {
  var member = findMemberByKey_(payload);
  var email = member.email;
  var owner = { email: email };

  // Public notes in the owner's own order (pinned first, then their manual order).
  var rows = readRows_('Notes')
    .filter(function (row) {
      return normalizeEmail_(row.author_email) === email &&
        cellText_(row.visibility) === 'public' &&
        !isTrue_(row.deleted);
    })
    .sort(byMyOrder_);

  // Folders are shown to colleagues only when they hold at least one public note.
  var folderRows = ownFolders_(owner, readRowsIfAny_('Folders'));
  var folderIds = {};
  folderRows.forEach(function (f) { folderIds[cellText_(f.id)] = true; });
  var used = {};
  var notes = rows.map(function (row) {
    var folderId = cellText_(row.folder_id);
    if (!folderIds[folderId]) folderId = '';
    if (folderId) used[folderId] = true;
    return {
      id: cellText_(row.id),
      title: cellText_(row.title),
      body: cellText_(row.body),
      color: noteColor_(row.color),
      pinned: isTrue_(row.pinned),
      folder_id: folderId,
      created_at: cellText_(row.created_at),
      updated_at: cellText_(row.updated_at)
    };
  });
  var folders = folderRows
    .filter(function (f) { return used[cellText_(f.id)]; })
    .sort(function (a, b) {
      var order = folderOrder_(a) - folderOrder_(b);
      if (order) return order;
      return cellText_(a.created_at) < cellText_(b.created_at) ? -1 : 1;
    })
    .map(function (f) { return { id: cellText_(f.id), name: cellText_(f.name) }; });
  var own = findOwnUserRow_(email);

  member.public_notes = notes.length;
  member.me = email === user.email;
  return {
    user: member,
    notes: notes,
    folders: folders,
    general_folder: own ? cellText_(own.general_folder).trim() : ''
  };
}

var PROFILE_NAME_MAX = 100;
var PROFILE_POSITION_MAX = 100;
var PROFILE_BIO_MAX = 1000;
var PROFILE_GREETING_MAX = 100;

/**
 * Action `updateProfile`: the current user edits their own name, position, bio, greeting and,
 * optionally, avatar (omitted = unchanged).
 * The row is found by the email from the token; email and role in the payload are ignored.
 * Returns the updated profile user (same shape as in getProfile).
 */
function actionUpdateProfile_(user, payload) {
  var fields = validateProfile_(payload);
  if (payload.avatar !== undefined) fields.avatar = validateAvatar_(payload.avatar, user);
  return withLock_(function () {
    ensureColumns_('Users');
    var row = findOwnUserRow_(user.email);
    if (!row) throw apiError_('FORBIDDEN', 'User is not allowed');
    updateRow_('Users', row._row, fields);

    var member = findMember_(user.email);
    member.public_notes = publicNoteCounts_()[user.email] || 0;
    member.me = true;
    var own = findOwnUserRow_(user.email);
    member.greeting = cellText_(own.greeting).trim();
    member.greeting_hidden = isTrue_(own.greeting_hidden);
    return member;
  });
}

function validateProfile_(payload) {
  if (!payload || typeof payload !== 'object') throw apiError_('VALIDATION', 'Missing payload');
  var text = function (value) { return typeof value === 'string' ? value.trim() : ''; };
  var name = text(payload.name).replace(/\s+/g, ' ');
  var position = text(payload.position).replace(/\s+/g, ' ');
  var bio = text(payload.bio);
  if (!name) throw apiError_('VALIDATION', 'Name is required');
  if (name.length > PROFILE_NAME_MAX) {
    throw apiError_('VALIDATION', 'Name is longer than ' + PROFILE_NAME_MAX + ' characters');
  }
  if (position.length > PROFILE_POSITION_MAX) {
    throw apiError_('VALIDATION', 'Position is longer than ' + PROFILE_POSITION_MAX + ' characters');
  }
  if (bio.length > PROFILE_BIO_MAX) {
    throw apiError_('VALIDATION', 'Bio is longer than ' + PROFILE_BIO_MAX + ' characters');
  }
  var fields = { name: name, bio: bio };
  // Greeting above "My notes": null = the default «Привіт, <name>!», '' = no greeting at all,
  // text = the user's own phrase; omitted = unchanged.
  if (payload.greeting === null) {
    fields.greeting = '';
    fields.greeting_hidden = false;
  } else if (payload.greeting !== undefined) {
    var greeting = text(payload.greeting).replace(/\s+/g, ' ');
    if (greeting.length > PROFILE_GREETING_MAX) {
      throw apiError_('VALIDATION', 'Greeting is longer than ' + PROFILE_GREETING_MAX + ' characters');
    }
    fields.greeting = greeting;
    fields.greeting_hidden = !greeting;
  }
  // The site no longer edits the position; an omitted field leaves the sheet value alone.
  if (payload.position !== undefined) fields.position = position;
  return fields;
}

/**
 * Avatars are stored in the Users sheet itself, so photos never leave the spreadsheet
 * and need no extra permissions. Allowed values:
 *  - a small image as a data URL (the site resizes photos to 160x160 JPEG before upload);
 *  - a Google account picture URL (set on first sign-in);
 *  - '' to drop the uploaded photo: falls back to the Google picture from the token, if any.
 */
var AVATAR_DATA_URL_MAX = 45000; // a sheet cell holds at most 50 000 characters
var AVATAR_DATA_URL_RE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+\/]+={0,2}$/;

function validateAvatar_(value, user) {
  if (value === '' || value === null) return user.picture || '';
  if (typeof value !== 'string') throw apiError_('VALIDATION', 'Avatar must be a string');
  if (value.length > AVATAR_DATA_URL_MAX) throw apiError_('VALIDATION', 'Avatar image is too large');
  if (AVATAR_DATA_URL_RE.test(value)) return value;
  if (isGooglePictureUrl_(value)) return value;
  throw apiError_('VALIDATION', 'Avatar must be a JPEG, PNG or WebP image');
}

/** True for an https picture URL on Google's user content host (from the ID token). */
function isGooglePictureUrl_(value) {
  return typeof value === 'string' && value.length <= 2000 &&
    /^https:\/\/[a-z0-9-]+\.googleusercontent\.com\/[^\s"'<>\\]+$/.test(value);
}

/**
 * Own colours the user mixed in the colour picker, kept for next time:
 * {note: [...], text: [...]}, up to 8 '#rrggbbaa' each (newest first).
 */
var PALETTE_SIZE = 8;
var PALETTE_COLOR_RE = /^#[0-9a-f]{8}$/;

function readPalettes_(value) {
  var out = { note: [], text: [] };
  try {
    var parsed = JSON.parse(cellText_(value) || '{}');
    ['note', 'text'].forEach(function (kind) {
      if (Array.isArray(parsed[kind])) {
        out[kind] = parsed[kind].filter(function (c) { return PALETTE_COLOR_RE.test(c); }).slice(0, PALETTE_SIZE);
      }
    });
  } catch (err) {
    // A broken cell means no saved colours.
  }
  return out;
}

/** Action `savePalettes`: {note, text} — replaces the user's saved colours. Returns them. */
function actionSavePalettes_(user, payload) {
  if (!payload || typeof payload !== 'object') throw apiError_('VALIDATION', 'Missing payload');
  var palettes = {};
  ['note', 'text'].forEach(function (kind) {
    var list = payload[kind] === undefined ? [] : payload[kind];
    if (!Array.isArray(list) || list.length > PALETTE_SIZE) {
      throw apiError_('VALIDATION', kind + ' must be a list of up to ' + PALETTE_SIZE + ' colours');
    }
    palettes[kind] = list.map(function (c) {
      var color = typeof c === 'string' ? c.trim().toLowerCase() : '';
      if (!PALETTE_COLOR_RE.test(color)) throw apiError_('VALIDATION', 'Colours must look like #rrggbbaa');
      return color;
    });
  });
  return withLock_(function () {
    ensureColumns_('Users');
    var row = findOwnUserRow_(user.email);
    if (!row) throw apiError_('FORBIDDEN', 'User is not allowed');
    updateRow_('Users', row._row, { palettes: JSON.stringify(palettes) });
    return palettes;
  });
}
