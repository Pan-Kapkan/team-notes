/**
 * Users: lookup of active users and the actions `me`, `listUsers` (Stage 3).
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
