// A copy of the person's own notes on this device, so the page opens at once and is
// refreshed from the server in the background. Removed when the person signs out.
import { getSession } from './auth.js';

const KEY = 'tn_cache';
const VERSION = 1;
const SAVE_DELAY_MS = 200;

let timer = null;
let latest = null; // function that returns the data to keep

// { user, notes, folders } or null.
export function loadCache() {
  try {
    const data = JSON.parse(localStorage.getItem(KEY));
    if (!data || data.v !== VERSION || !data.user?.id) return null;
    if (!Array.isArray(data.notes) || !Array.isArray(data.folders)) return null;
    return { user: data.user, notes: data.notes, folders: data.folders };
  } catch (err) {
    return null;
  }
}

// Saves soon; many calls in a row make one write. read() returns { user, notes, folders } or null.
export function saveCacheSoon(read) {
  latest = read;
  if (!timer) timer = setTimeout(flushCache, SAVE_DELAY_MS);
}

export function flushCache() {
  if (!timer) return;
  clearTimeout(timer);
  timer = null;
  const data = latest();
  if (!data || !getSession()) return; // signed out meanwhile, maybe in another tab
  try {
    localStorage.setItem(KEY, JSON.stringify({ v: VERSION, ...data }));
  } catch (err) {
    clearCache(); // no room or blocked: an old copy would be worse than none
  }
}

export function clearCache() {
  clearTimeout(timer);
  timer = null;
  try {
    localStorage.removeItem(KEY);
  } catch (err) {
    // Storage is blocked: nothing was kept.
  }
}

window.addEventListener('pagehide', flushCache);
