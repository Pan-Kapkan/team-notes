// Changes waiting to be saved. The page shows a change at once and puts it here; changes go
// to the server one by one, in order, in the background. The list is kept on the device, so
// a closed tab or a lost connection does not lose anything: it is sent on the next visit.
//
// A change: { key, type, payload, sent, keep }. type: a name from `senders` (an api.js function).
// sent: the server may already have it, so it is repeated as is and never merged or dropped.
// keep: the person's own text; the page must not lose it even if the server refuses.

const RETRY_MS = [2000, 5000, 15000, 30000, 60000];

let hooks = null;
let owner = null; // public id of the person whose changes these are
let memory = []; // the list when the browser does not let us store it
let stored = true;
let running = false;
let failures = 0;
let retryTimer = null;
let wake = null;

const storageKey = (id) => `tn_outbox:${id}`;

function read(id = owner) {
  if (!id) return [];
  if (!stored) return memory;
  try {
    const list = JSON.parse(localStorage.getItem(storageKey(id)));
    return Array.isArray(list) ? list : [];
  } catch (err) {
    return [];
  }
}

function write(list) {
  try {
    if (list.length) localStorage.setItem(storageKey(owner), JSON.stringify(list));
    else localStorage.removeItem(storageKey(owner));
    stored = true;
  } catch (err) {
    stored = false; // no room: the list lives until the page is closed
    try {
      localStorage.removeItem(storageKey(owner)); // the stored part is out of date
    } catch (err2) {
      // Storage is blocked altogether.
    }
  }
  memory = list;
}

/**
 * senders: { type: (payload) => Promise }.
 * onSaved(change, result), onRejected(change, err): the server refused this change for good.
 * onSessionError(err): sign-in is needed; changes stay here until openOutbox() is called again.
 * onState(failing): true while changes cannot be sent, false when everything is saved.
 */
export function initOutbox(options) {
  hooks = options;
  window.addEventListener('online', retryNow);
}

/** Starts sending the changes of this person, also those left from an earlier visit. */
export function openOutbox(userId) {
  if (owner !== userId) {
    owner = userId;
    memory = [];
    stored = true;
  }
  failures = 0;
  run();
}

/** Stops sending; the changes stay on the device. */
export function closeOutbox() {
  owner = null;
  retryNow();
}

/** Forgets the changes that are not saved yet. */
export function clearOutbox() {
  if (owner) write([]);
}

export function hasPending(userId = owner) {
  return read(userId).length > 0;
}

export function enqueue(type, payload, { keep = false } = {}) {
  if (!owner) return;
  write(merge(read(), { key: crypto.randomUUID(), type, payload, sent: false, keep }));
  run();
}

const targetOf = (change) => change.payload.id || change.payload.new_id;

// Adds a change to the list. Changes that nobody has sent yet are folded together,
// so quick edits in a row do not make a queue of requests.
function merge(list, change) {
  const { type, payload } = change;
  const id = targetOf(change);
  const same = (c) => !c.sent && c.type === type && targetOf(c) === id;

  if (type === 'saveNote' || type === 'saveFolder') {
    const waiting = list.find(same);
    if (!waiting) return [...list, change];
    // Keep its place (and new_id, folder_id, base_updated_at): later changes may depend on it.
    const { id: _id, new_id: _new, folder_id: _folder, base_updated_at: _base, ...content } = payload;
    Object.assign(waiting.payload, content);
    waiting.keep = waiting.keep || change.keep;
    return list;
  }

  if (type === 'deleteNote' || type === 'deleteFolder') {
    const saveType = type === 'deleteNote' ? 'saveNote' : 'saveFolder';
    const neverCreated = list.some((c) => !c.sent && c.type === saveType && c.payload.new_id === id);
    const rest = list.filter((c) => c.sent || targetOf(c) !== id);
    if (!neverCreated) return [...rest, change];
    // The server never heard of it: drop every mention.
    rest.filter((c) => !c.sent).forEach((c) => {
      if (c.payload.ids) c.payload.ids = c.payload.ids.filter((x) => x !== id);
      if (c.payload.folder_id === id) c.payload.folder_id = '';
    });
    return rest.filter((c) => !c.payload.ids || c.payload.ids.length);
  }

  // One value (colour, deadline, order, …): only the latest matters.
  return [...list.filter((c) => !same(c)), change];
}

function retryNow() {
  clearTimeout(retryTimer);
  if (wake) wake();
}

function pause(ms) {
  return new Promise((resolve) => {
    wake = () => { wake = null; resolve(); };
    retryTimer = setTimeout(wake, ms);
  });
}

async function run() {
  if (running || !owner) return;
  running = true;
  try {
    // One tab at a time: the list is shared by all tabs of the site.
    if (navigator.locks) await navigator.locks.request('tn_outbox', sendAll);
    else await sendAll();
  } finally {
    running = false;
  }
  if (owner && hasPending()) run(); // added while the last request was finishing
}

async function sendAll() {
  while (owner) {
    const id = owner;
    const list = read();
    const change = list[0];
    if (!change) {
      failures = 0;
      hooks.onState(false);
      return;
    }
    if (!change.sent) {
      change.sent = true;
      write(list);
    }
    let result = null;
    let error = null;
    try {
      result = await hooks.senders[change.type](change.payload);
    } catch (err) {
      error = err;
    }
    if (owner !== id) return; // signed out meanwhile

    if (error && (error.code === 'UNAUTHENTICATED' || error.code === 'FORBIDDEN')) {
      owner = null;
      hooks.onSessionError(error);
      return;
    }
    const gone = error && error.code === 'NOT_FOUND' && /^delete/.test(change.type); // already deleted
    const refused = error && !gone && (error.code === 'NOT_FOUND' || error.code === 'VALIDATION');
    if (error && !gone && !refused) {
      hooks.onState(true);
      await pause(RETRY_MS[Math.min(failures, RETRY_MS.length - 1)]);
      failures += 1;
      continue;
    }

    failures = 0;
    const rest = read().filter((c) => c.key !== change.key);
    if (change.type === 'saveNote' && result) {
      // The next edit of this note starts from what the server has now.
      rest.forEach((c) => {
        if (c.type === 'saveNote' && c.payload.id === result.id) c.payload.base_updated_at = result.updated_at;
      });
    }
    write(rest);
    if (refused) hooks.onRejected(change, error);
    else if (result) hooks.onSaved(change, result);
  }
}
