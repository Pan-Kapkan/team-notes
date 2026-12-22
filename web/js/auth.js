// Who is signed in on this device.
// Google confirms the email once; the server then gives this browser a session token
// (see api.js, signIn), which is kept here until the person signs out or it expires.
// Google Identity Services (GIS) is needed only when there is no session.
import { CONFIG } from './config.js';

const SESSION_KEY = 'tn_session';
const OLD_TOKEN_KEY = 'tn_id_token'; // Google ID token kept by earlier versions of the site
const EXPIRY_MARGIN_MS = 60 * 1000; // treat tokens as expired 1 min early
const GIS_LOAD_TIMEOUT_MS = 10000;

let session = null; // also kept in memory, for browsers that block localStorage
let idToken = null; // the latest Google ID token, never stored
let initializing = null;
let onSignedIn = null;

// ---------- Session ----------

export function getSession() {
  try {
    return localStorage.getItem(SESSION_KEY) || session;
  } catch (err) {
    return session;
  }
}

export function setSession(token) {
  session = token || null;
  try {
    if (session) localStorage.setItem(SESSION_KEY, session);
    else localStorage.removeItem(SESSION_KEY);
  } catch (err) {
    // Storage is blocked: the session lasts until the page is closed.
  }
}

// ---------- Google sign-in ----------

// Reads the payload of a JWT (no verification: the server verifies the token).
function decodeJwtPayload(token) {
  try {
    const part = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = part + '='.repeat((4 - (part.length % 4)) % 4);
    const bytes = Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch (err) {
    return null;
  }
}

function isFresh(token) {
  const payload = token && decodeJwtPayload(token);
  return Boolean(payload && payload.exp && payload.exp * 1000 - EXPIRY_MARGIN_MS > Date.now());
}

function waitForGis() {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    (function check() {
      if (window.google?.accounts?.id) return resolve(window.google.accounts.id);
      if (Date.now() - started > GIS_LOAD_TIMEOUT_MS) {
        return reject(new Error('Google sign-in script did not load'));
      }
      setTimeout(check, 100);
    })();
  });
}

function handleCredential(response) {
  if (!response?.credential) return;
  idToken = response.credential;
  if (onSignedIn) onSignedIn();
}

/**
 * Loads GIS and sets it up once. `callback()` runs after a sign-in with Google.
 */
export function initAuth(callback) {
  onSignedIn = callback;
  if (!initializing) {
    initializing = waitForGis().then((gis) => {
      gis.initialize({
        client_id: CONFIG.GOOGLE_CLIENT_ID,
        callback: handleCredential,
        auto_select: true,
        cancel_on_tap_outside: true,
        use_fedcm_for_prompt: true,
      });
    });
    initializing.catch(() => { initializing = null; }); // may be tried again
  }
  return initializing;
}

/** Draws the official "Sign in with Google" button into the element. */
export function renderSignInButton(element) {
  window.google.accounts.id.renderButton(element, {
    type: 'standard',
    theme: 'outline',
    size: 'large',
    text: 'signin_with',
    shape: 'pill',
    locale: 'uk',
  });
}

/** Shows Google One Tap (signs returning users in automatically). */
export function promptOneTap() {
  window.google.accounts.id.prompt();
}

/** A Google ID token that can still be exchanged for a session, or null. */
export function getIdToken() {
  if (!idToken) {
    // People signed in before sessions existed move over without another Google window.
    try {
      idToken = localStorage.getItem(OLD_TOKEN_KEY);
      localStorage.removeItem(OLD_TOKEN_KEY);
    } catch (err) {
      idToken = null;
    }
  }
  if (!isFresh(idToken)) idToken = null;
  return idToken;
}

/** Email of the Google account, for display only (never trusted by the server). */
export function getTokenEmail() {
  const payload = idToken && decodeJwtPayload(idToken);
  return (payload && payload.email) || '';
}

/** Forgets the session and stops automatic sign-in on this device. */
export function signOut() {
  setSession(null);
  idToken = null;
  try {
    localStorage.removeItem(OLD_TOKEN_KEY);
  } catch (err) {
    // Nothing stored.
  }
  if (window.google?.accounts?.id) window.google.accounts.id.disableAutoSelect();
}
