/**
 * Long sessions: a person confirms their email with Google once on a device, and after that
 * the site opens by a session token kept in that browser.
 *
 *  - The token is random and known only to the browser. The sheet keeps its SHA-256 hash,
 *    so a copy of the sheet does not let anyone in.
 *  - A session lives SESSION_DAYS after the last visit (extended at most once a day).
 *  - The person must still be active in Users on every request (authenticate_), so
 *    active = FALSE closes access at once. Deleting a row here signs one device out within
 *    SESSION_CACHE_SECONDS.
 *
 * Actions: signIn (Google ID token -> session), signOut.
 */

var SESSION_DAYS = 90;
var SESSION_CACHE_SECONDS = 300;
var SESSION_TOKEN_RE = /^[0-9a-f]{64}$/;
var DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Action `signIn`: opens a session on this device. Needs a fresh Google ID token: a session
 * cannot create another one. Returns { session, user, notes, folders }.
 */
function actionSignIn_(user) {
  if (user.session) throw apiError_('VALIDATION', 'signIn needs a Google ID token');
  var token = newSessionToken_();
  var hash = sha256Base64_(token);
  withLock_(function () {
    ensureSheet_('Sessions');
    var now = Date.now();
    var fields = {
      token_hash: hash,
      email: user.email,
      name: user.name,
      picture: user.picture,
      created_at: new Date(now).toISOString(),
      last_used_at: new Date(now).toISOString(),
      expires_at: new Date(now + SESSION_DAYS * DAY_MS).toISOString()
    };
    // A finished session's row is used again, so the sheet does not grow forever.
    var free = null;
    readRows_('Sessions').forEach(function (row) {
      if (!free && !(sessionExpiry_(row) > now)) free = row;
    });
    if (free) updateRow_('Sessions', free._row, fields);
    else appendRow_('Sessions', fields);
  });
  var data = actionBootstrap_(user);
  data.session = token;
  return data;
}

/** Action `signOut`: closes the session this request came with. */
function actionSignOut_(user) {
  if (!user.session) return { signed_out: false };
  withLock_(function () {
    var row = findSessionRow_(user.session);
    if (row) updateRow_('Sessions', row._row, { token_hash: '', expires_at: '' });
  });
  CacheService.getScriptCache().remove(sessionCacheKey_(user.session));
  return { signed_out: true };
}

/** Checks a session token. Returns { email, name, picture, session } or throws UNAUTHENTICATED. */
function verifySession_(token) {
  if (typeof token !== 'string' || !SESSION_TOKEN_RE.test(token)) {
    throw apiError_('UNAUTHENTICATED', 'Malformed session');
  }
  var hash = sha256Base64_(token);
  var cache = CacheService.getScriptCache();
  var cached = cache.get(sessionCacheKey_(hash));
  if (cached) {
    var hit = JSON.parse(cached);
    if (hit.expires > Date.now()) return hit;
  }

  var row = findSessionRow_(hash);
  var now = Date.now();
  if (!row || !(sessionExpiry_(row) > now)) throw apiError_('UNAUTHENTICATED', 'Session expired');
  var identity = {
    email: normalizeEmail_(cellText_(row.email)),
    name: cellText_(row.name),
    picture: isGooglePictureUrl_(cellText_(row.picture)) ? cellText_(row.picture) : '',
    session: hash,
    expires: sessionExpiry_(row)
  };
  if (!(now - new Date(cellText_(row.last_used_at)).getTime() < DAY_MS)) {
    identity.expires = extendSession_(hash) || identity.expires;
  }
  cache.put(sessionCacheKey_(hash), JSON.stringify(identity), SESSION_CACHE_SECONDS);
  return identity;
}

/** Moves the end of a session SESSION_DAYS from now. Returns the new end (ms) or 0. */
function extendSession_(hash) {
  try {
    return withLock_(function () {
      var row = findSessionRow_(hash);
      if (!row) return 0;
      var now = Date.now();
      var expires = now + SESSION_DAYS * DAY_MS;
      updateRow_('Sessions', row._row, {
        last_used_at: new Date(now).toISOString(),
        expires_at: new Date(expires).toISOString()
      });
      return expires;
    });
  } catch (err) {
    // The sheet is busy: the session is still valid and will be extended next time.
    console.error(err);
    return 0;
  }
}

function findSessionRow_(hash) {
  var rows = readRowsIfAny_('Sessions');
  for (var i = 0; i < rows.length; i++) {
    if (hash && cellText_(rows[i].token_hash) === hash) return rows[i];
  }
  return null;
}

/** End of a session in ms; NaN for a closed or broken row. */
function sessionExpiry_(row) {
  var text = cellText_(row.expires_at);
  return text && cellText_(row.token_hash) ? new Date(text).getTime() : NaN;
}

function sessionCacheKey_(hash) {
  return 'ses_' + hash;
}

/** 64 hex characters from two random (version 4) UUIDs: 244 random bits. */
function newSessionToken_() {
  return (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '').toLowerCase();
}
