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

/** Action `me`: the current user. */
function actionMe_(user) {
  return { email: user.email, name: user.name, role: user.role };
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
        email: email,
        name: cellText_(row.name).trim() || email,
        role: String(row.role || '').trim().toLowerCase() === 'admin' ? 'admin' : 'member',
        joined_at: cellText_(row.created_at),
        position: cellText_(row.position).trim(),
        bio: cellText_(row.bio).trim()
      };
    })
    .sort(function (a, b) { return a.name.localeCompare(b.name, 'uk'); });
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
  var email = normalizeEmail_(payload && typeof payload.email === 'string' ? payload.email : '');
  if (!email) throw apiError_('VALIDATION', 'Missing email');
  var member = null;
  activeUsers_().forEach(function (m) { if (m.email === email) member = m; });
  if (!member) throw apiError_('NOT_FOUND', 'User not found');

  var notes = readRows_('Notes')
    .filter(function (row) {
      return normalizeEmail_(row.author_email) === email &&
        cellText_(row.visibility) === 'public' &&
        !isTrue_(row.deleted);
    })
    .map(function (row) {
      return {
        id: cellText_(row.id),
        title: cellText_(row.title),
        body: cellText_(row.body),
        created_at: cellText_(row.created_at),
        updated_at: cellText_(row.updated_at)
      };
    })
    .sort(byDateDesc_('created_at'));

  member.public_notes = notes.length;
  member.me = email === user.email;
  return { user: member, notes: notes };
}

var PROFILE_NAME_MAX = 100;
var PROFILE_POSITION_MAX = 100;
var PROFILE_BIO_MAX = 1000;

/**
 * Action `updateProfile`: the current user edits their own name, position and bio.
 * The row is found by the email from the token; email and role in the payload are ignored.
 * Returns the updated profile user (same shape as in getProfile).
 */
function actionUpdateProfile_(user, payload) {
  var fields = validateProfile_(payload);
  return withLock_(function () {
    ensureColumns_('Users');
    var rows = readRows_('Users');
    var row = null;
    for (var i = 0; i < rows.length; i++) {
      if (normalizeEmail_(rows[i].email) === user.email && isTrue_(rows[i].active)) {
        row = rows[i];
        break;
      }
    }
    if (!row) throw apiError_('FORBIDDEN', 'User is not allowed');
    updateRow_('Users', row._row, fields);

    var member = null;
    activeUsers_().forEach(function (m) { if (m.email === user.email) member = m; });
    member.public_notes = publicNoteCounts_()[user.email] || 0;
    member.me = true;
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
  return { name: name, position: position, bio: bio };
}
