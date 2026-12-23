/**
 * Who is calling (CLAUDE.md, "Безпека"). A request carries either a session token
 * (Sessions.gs, the usual case) or a Google ID token (signing in on a new device).
 * ID token verification and user lookup:
 *  1. tokeninfo via UrlFetchApp; check aud === CLIENT_ID, email_verified === "true", exp in future.
 *  2. Cache the verified result in CacheService (key = token hash, <= 5 min, never past exp).
 *  3. The user must be in Users with active = TRUE, otherwise FORBIDDEN.
 */

var TOKENINFO_URL = 'https://oauth2.googleapis.com/tokeninfo?id_token=';
var TOKEN_CACHE_MAX_SECONDS = 300;

/**
 * Returns the verified, active user { email, name, role, picture, session } for the request.
 * The email behind the token is the only source of who is acting. `session` is the hash of
 * the session token, or '' when the caller came with a Google ID token.
 */
function authenticate_(request) {
  var bySession = request.session !== undefined && request.session !== null && request.session !== '';
  var identity = bySession ? verifySession_(request.session) : verifyIdToken_(request.idToken);
  var user = findActiveUser_(identity.email);
  // Someone just written into the sheet Characters: becomes a member now (Characters.gs).
  if (!user && addCharacterPeopleToUsers_() > 0) user = findActiveUser_(identity.email);
  if (!user) {
    throw apiError_('FORBIDDEN', 'User is not allowed: ' + identity.email);
  }
  if (!user.name) user.name = identity.name || identity.email;
  user.picture = identity.picture || '';
  user.session = bySession ? identity.session : '';
  return user;
}

/** Verifies a Google ID token. Returns { email, name } or throws UNAUTHENTICATED. */
function verifyIdToken_(idToken) {
  if (typeof idToken !== 'string' || idToken.length < 20 || idToken.length > 4096) {
    throw apiError_('UNAUTHENTICATED', 'Missing or malformed token');
  }

  var cache = CacheService.getScriptCache();
  var cacheKey = 'tok_' + sha256Base64_(idToken);
  var cached = cache.get(cacheKey);
  if (cached) {
    var hit = JSON.parse(cached);
    if (hit.exp * 1000 > Date.now()) return hit;
    cache.remove(cacheKey);
  }

  var response = UrlFetchApp.fetch(TOKENINFO_URL + encodeURIComponent(idToken), {
    muteHttpExceptions: true
  });
  if (response.getResponseCode() !== 200) {
    throw apiError_('UNAUTHENTICATED', 'Invalid or expired token');
  }
  var info = JSON.parse(response.getContentText());

  var exp = Number(info.exp);
  var nowSec = Math.floor(Date.now() / 1000);
  if (info.aud !== getConfig_('CLIENT_ID')) {
    throw apiError_('UNAUTHENTICATED', 'Token was issued for another app');
  }
  if (String(info.email_verified) !== 'true' || !info.email) {
    throw apiError_('UNAUTHENTICATED', 'Email is not verified');
  }
  if (!exp || exp <= nowSec) {
    throw apiError_('UNAUTHENTICATED', 'Token expired');
  }

  var identity = {
    email: String(info.email).trim().toLowerCase(),
    name: info.name ? String(info.name) : '',
    picture: isGooglePictureUrl_(info.picture) ? String(info.picture) : '',
    exp: exp
  };
  var ttl = Math.min(TOKEN_CACHE_MAX_SECONDS, exp - nowSec);
  if (ttl >= 1) cache.put(cacheKey, JSON.stringify(identity), ttl);
  return identity;
}

function sha256Base64_(text) {
  var digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text, Utilities.Charset.UTF_8);
  return Utilities.base64EncodeWebSafe(digest);
}
