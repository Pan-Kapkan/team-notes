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
    localStorage.removeItem(PEOPLE_KEY);
    localStorage.removeItem(MARKS_KEY);
  } catch (err) {
    // Storage is blocked: nothing was kept.
  }
  marksInMemory.clear();
  marksWritten.clear();
  idb('readwrite', (store) => store.clear());
}

// Colleagues (the team list and profiles opened before) and the marks on profile margins,
// kept on this device too, so «Команда», profiles and margins show at once and are refreshed
// in the background. Both belong to one signed-in person (userId) and go on sign-out.
const PEOPLE_KEY = 'tn_people';
const MARKS_KEY = 'tn_marks';
const MAX_PROFILES = 20;

function readStore(key, userId) {
  try {
    const data = JSON.parse(localStorage.getItem(key));
    return data && data.user === userId && data.items && typeof data.items === 'object' ? data.items : {};
  } catch (err) {
    return {};
  }
}

function writeStore(key, userId, items, max, maxChars = Infinity) {
  // The newest first; the oldest go when there are too many or they take too much room.
  const keys = Object.keys(items).sort((a, b) => (items[b].at || 0) - (items[a].at || 0));
  let kept = {};
  let size = 0;
  for (const k of keys.slice(0, max)) {
    const len = JSON.stringify(items[k]).length;
    if (size + len > maxChars) continue;
    kept[k] = items[k];
    size += len;
  }
  try {
    if (!getSession()) return;
    localStorage.setItem(key, JSON.stringify({ user: userId, items: kept }));
  } catch (err) {
    try { localStorage.removeItem(key); } catch (e) { /* blocked */ }
  }
}

// The team list ('team') and profiles (by the key they were opened with), or undefined.
export function loadPeople(userId, key) {
  const item = readStore(PEOPLE_KEY, userId)[key];
  return item ? item.data : undefined;
}

export function savePeople(userId, key, data) {
  const items = readStore(PEOPLE_KEY, userId);
  items[key] = { at: Date.now(), data };
  writeStore(PEOPLE_KEY, userId, items, MAX_PROFILES + 1);
}

// Marks of one profile's margins (or of «Команда»), or undefined. They are kept in IndexedDB:
// margins with pictures and GIFs are too big for localStorage, and writing there on every redraw
// slowed the page down. Those of this person are read into memory when the page starts
// (preloadMarks), so they show at once; loadMarksLater reads one page that is not in memory yet.
const MARKS_DB = 'tn_store';
const MARKS_STORE = 'marks';
const MAX_MARK_PAGES_KEPT = 60;
const marksInMemory = new Map();
const marksWritten = new Map(); // key -> the marks array last written (the same array is not written again)
let dbPromise = null;

function openDb() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve) => {
      try {
        const request = indexedDB.open(MARKS_DB, 1);
        request.onupgradeneeded = () => request.result.createObjectStore(MARKS_STORE);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => resolve(null);
        request.onblocked = () => resolve(null);
      } catch (err) {
        resolve(null); // no IndexedDB (private mode in some browsers): memory only
      }
    });
  }
  return dbPromise;
}

// Runs one request on the marks store; resolves with its result (undefined when it fails).
async function idb(mode, makeRequest) {
  const db = await openDb();
  if (!db) return undefined;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(MARKS_STORE, mode);
      const request = makeRequest(tx.objectStore(MARKS_STORE));
      tx.oncomplete = () => resolve(request ? request.result : undefined);
      tx.onerror = () => resolve(undefined);
      tx.onabort = () => resolve(undefined);
    } catch (err) {
      resolve(undefined);
    }
  });
}

export function loadMarks(userId, key) {
  const kept = marksInMemory.get(`${userId}:${key}`);
  if (kept) return kept;
  const item = readStore(MARKS_KEY, userId)[key]; // a copy from before IndexedDB
  return item ? item.data : undefined;
}

export async function loadMarksLater(userId, key) {
  const item = await idb('readonly', (store) => store.get(`${userId}:${key}`));
  if (!item || !Array.isArray(item.data)) return undefined;
  if (!marksInMemory.has(`${userId}:${key}`)) marksInMemory.set(`${userId}:${key}`, item.data);
  return marksInMemory.get(`${userId}:${key}`);
}

export function saveMarks(userId, key, marks) {
  const id = `${userId}:${key}`;
  marksInMemory.set(id, marks);
  if (!getSession() || marksWritten.get(id) === marks) return;
  marksWritten.set(id, marks);
  idb('readwrite', (store) => store.put({ at: Date.now(), data: marks }, id));
}

// Reads this person's kept marks into memory; drops other people's and the oldest pages.
export async function preloadMarks(userId) {
  try { localStorage.removeItem(MARKS_KEY); } catch (err) { /* blocked */ }
  const db = await openDb();
  if (!db) return;
  await new Promise((resolve) => {
    try {
      const tx = db.transaction(MARKS_STORE, 'readwrite');
      const store = tx.objectStore(MARKS_STORE);
      const mine = [];
      store.openCursor().onsuccess = (event) => {
        const cursor = event.target.result;
        if (!cursor) {
          mine.sort((a, b) => b.at - a.at).slice(MAX_MARK_PAGES_KEPT).forEach((old) => store.delete(old.id));
          return;
        }
        const id = String(cursor.key);
        const item = cursor.value;
        if (!id.startsWith(`${userId}:`) || !item || !Array.isArray(item.data)) cursor.delete();
        else {
          mine.push({ id, at: item.at || 0 });
          if (!marksInMemory.has(id)) marksInMemory.set(id, item.data);
        }
        cursor.continue();
      };
      tx.oncomplete = resolve;
      tx.onerror = resolve;
      tx.onabort = resolve;
    } catch (err) {
      resolve();
    }
  });
}

window.addEventListener('pagehide', flushCache);
