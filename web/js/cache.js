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
    marksInMemory.clear();
  } catch (err) {
    // Storage is blocked: nothing was kept.
  }
}

// Colleagues (the team list and profiles opened before) and the marks on profile margins,
// kept on this device too, so «Команда», profiles and margins show at once and are refreshed
// in the background. Both belong to one signed-in person (userId) and go on sign-out.
const PEOPLE_KEY = 'tn_people';
const MARKS_KEY = 'tn_marks';
const MAX_PROFILES = 20;
const MAX_MARK_PAGES = 16;
const MAX_MARKS_CHARS = 1500000; // margins with many pictures are big: keep them within reason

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

// Marks of one profile's margins, or undefined. Those loaded since the page was opened are also
// kept in memory: margins with many pictures may not all fit into the device copy.
const marksInMemory = new Map();

export function loadMarks(userId, key) {
  const kept = marksInMemory.get(`${userId}:${key}`);
  if (kept) return kept;
  const item = readStore(MARKS_KEY, userId)[key];
  return item ? item.data : undefined;
}

export function saveMarks(userId, key, marks) {
  marksInMemory.set(`${userId}:${key}`, marks);
  const items = readStore(MARKS_KEY, userId);
  items[key] = { at: Date.now(), data: marks };
  writeStore(MARKS_KEY, userId, items, MAX_MARK_PAGES, MAX_MARKS_CHARS);
}

window.addEventListener('pagehide', flushCache);
