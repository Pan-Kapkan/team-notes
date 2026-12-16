// Google Identity Services (GIS) sign-in and ID token storage.
// The ID token lives ~1 hour. We keep it in localStorage until it expires and
// ask GIS for a fresh one silently (auto_select) when the API rejects it.
import { CONFIG } from './config.js';

const STORAGE_KEY = 'tn_id_token';
const EXPIRY_MARGIN_MS = 60 * 1000; // treat tokens as expired 1 min early
const GIS_LOAD_TIMEOUT_MS = 10000;
const SILENT_REFRESH_TIMEOUT_MS = 8000;

let initialized = false;
let onSignedIn = null;
let pendingRefresh = null; // { resolve, reject, timer }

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
  const token = response?.credential;
  if (!token) return;
  localStorage.setItem(STORAGE_KEY, token);
  if (pendingRefresh) {
    clearTimeout(pendingRefresh.timer);
    pendingRefresh.resolve(token);
    pendingRefresh = null;
    return;
  }
  if (onSignedIn) onSignedIn(token);
}

function failPendingRefresh() {
  if (!pendingRefresh) return;
  clearTimeout(pendingRefresh.timer);
  pendingRefresh.reject(new Error('Silent sign-in failed'));
  pendingRefresh = null;
}

/**
 * Loads GIS and sets it up once. `callback(token)` runs after an interactive sign-in.
 */
export async function initAuth(callback) {
  onSignedIn = callback;
  const gis = await waitForGis();
  if (!initialized) {
    gis.initialize({
      client_id: CONFIG.GOOGLE_CLIENT_ID,
      callback: handleCredential,
      auto_select: true,
      cancel_on_tap_outside: true,
      use_fedcm_for_prompt: true,
    });
    initialized = true;
  }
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
  if (initialized) window.google.accounts.id.prompt();
}

/** Current ID token, or null if missing or expired. */
export function getIdToken() {
  const token = localStorage.getItem(STORAGE_KEY);
  if (isFresh(token)) return token;
  if (token) localStorage.removeItem(STORAGE_KEY);
  return null;
}

export function isSignedIn() {
  return getIdToken() !== null;
}

/** Email and name from the stored token, for display only (never trusted by the server). */
export function getTokenProfile() {
  const token = localStorage.getItem(STORAGE_KEY);
  const payload = token && decodeJwtPayload(token);
  return payload ? { email: payload.email || '', name: payload.name || '' } : null;
}

/**
 * Tries to get a fresh token without user action (auto_select One Tap).
 * Resolves with the token or rejects if Google needs the user to click.
 */
export function refreshIdToken() {
  if (!initialized) return Promise.reject(new Error('Auth is not initialized'));
  if (pendingRefresh) return pendingRefresh.promise;
  localStorage.removeItem(STORAGE_KEY);
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  pendingRefresh = {
    promise,
    resolve,
    reject,
    timer: setTimeout(failPendingRefresh, SILENT_REFRESH_TIMEOUT_MS),
  };
  window.google.accounts.id.prompt((notification) => {
    if (notification.isSkippedMoment?.() || notification.isNotDisplayed?.()) {
      failPendingRefresh();
    }
  });
  return promise;
}

/** Forgets the token and stops automatic sign-in on this device. */
export function signOut() {
  localStorage.removeItem(STORAGE_KEY);
  failPendingRefresh();
  if (window.google?.accounts?.id) window.google.accounts.id.disableAutoSelect();
}
