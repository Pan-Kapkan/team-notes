// The ONLY place the site talks to the backend.
// One function per API action. Nothing outside this file knows about Apps Script.
import { CONFIG, isApiConfigured } from './config.js';
import { getIdToken, getSession, setSession } from './auth.js';

export class ApiError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

// Sends an action with this device's session. When the server says UNAUTHENTICATED
// (the session expired or was closed), the caller asks the person to sign in again.
function call(action, payload = {}) {
  const session = getSession();
  if (!session) return Promise.reject(new ApiError('UNAUTHENTICATED', 'Sign-in required'));
  return send({ action, session, payload }).catch((err) => {
    if (err.code !== 'UNAUTHENTICATED') throw err;
    // Signed in again while this request was on its way: use the new session.
    const current = getSession();
    if (current && current !== session) return send({ action, session: current, payload });
    setSession(null);
    throw err;
  });
}

// Changes saved in the background (outbox.js, one at a time) reach the server even if the page
// is closed. Browsers allow 64 KB in total for such requests, so nothing else uses this.
const KEEPALIVE_MAX = 60000;
const KEEPALIVE_ACTIONS = ['signOut', 'saveNote', 'deleteNote', 'setNotePinned', 'setNoteDeadline', 'setNoteColor',
  'moveNote', 'reorderNotes', 'saveFolder', 'deleteFolder', 'reorderFolders', 'setGeneralFolderName'];

// Body is JSON sent as text/plain to avoid a CORS preflight (Apps Script has no OPTIONS).
async function send(request) {
  if (!isApiConfigured()) {
    throw new ApiError('INTERNAL', 'API_URL is not configured');
  }
  const body = JSON.stringify(request);
  let response;
  try {
    response = await fetch(CONFIG.API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body,
      keepalive: KEEPALIVE_ACTIONS.includes(request.action) && new Blob([body]).size < KEEPALIVE_MAX,
    });
  } catch (err) {
    throw new ApiError('INTERNAL', 'Network error');
  }
  const json = await response.json().catch(() => null);
  if (!json) throw new ApiError('INTERNAL', 'Invalid server response');
  if (!json.ok) throw new ApiError(json.error?.code || 'INTERNAL', json.error?.message || '');
  return json.data;
}

// Health check: GET returns { ok: true, service: "team-notes" }. No auth.
export async function health() {
  if (!isApiConfigured()) return { ok: false, reason: 'not_configured' };
  try {
    const res = await fetch(CONFIG.API_URL);
    const json = await res.json();
    return { ok: json.ok === true && json.service === 'team-notes' };
  } catch (err) {
    return { ok: false, reason: 'unreachable' };
  }
}

// Actions are added stage by stage (see the API table in CLAUDE.md).
// Stage 1: me. Stage 2: notes. Stage 3: messages.

// Exchanges the Google ID token for a long session on this device.
// Returns the same as bootstrap(): the start page needs no second request.
export async function signIn() {
  const idToken = getIdToken();
  if (!idToken) throw new ApiError('UNAUTHENTICATED', 'Sign-in required');
  const { session, ...home } = await send({ action: 'signIn', idToken, payload: {} });
  setSession(session);
  return home;
}

// Closes this device's session on the server.
export function closeSession() {
  return call('signOut');
}

// Everything the start page needs in one request: { user, notes, folders }
// (the same as me, listMyNotes and listFolders).
export function bootstrap() {
  return call('bootstrap');
}

// Current user: { email, name, role, position, bio, avatar, general_folder }.
// general_folder: own name of the «Загальні» tab, '' = default.
// On the first sign-in the server sets the Google account picture as the avatar.
export function me() {
  return call('me');
}

// All notes of the current user (public + private), in their own order:
// pinned first, then the order set by reorderNotes, new notes on top.
// [{ id, title, body, visibility, pinned, folder_id, deadline, created_at, updated_at }]
// deadline: 'YYYY-MM-DD' or ''.
// folder_id: '' = not in a folder. body is plain text with light markup (see rich.js), never HTML.
export function listMyNotes() {
  return call('listMyNotes');
}

// Public notes of the whole team, newest first.
// [{ id, title, body, author_name, author_email, mine, created_at, updated_at }]
export function listPublicNotes() {
  return call('listPublicNotes');
}

// Creates a note (no id) or updates an own note. Returns the saved note.
// folder_id puts a NEW note into an own folder; an update keeps the folder (see moveNote).
// new_id: the new note's id, a UUID made by the site (repeating the request is then safe).
// base_updated_at: the updated_at this edit started from; if the note has changed elsewhere
// since, the server keeps the replaced text in the version history.
export function saveNote({ id, new_id, title, body, visibility, folder_id, base_updated_at }) {
  const payload = { id, title, body, visibility };
  if (!id && new_id) payload.new_id = new_id;
  if (!id && folder_id) payload.folder_id = folder_id;
  if (id && base_updated_at) payload.base_updated_at = base_updated_at;
  return call('saveNote', payload);
}

// Moves an own note into an own folder, or out of any folder (folderId ''). Returns the note.
export function moveNote(id, folderId) {
  return call('moveNote', { id, folder_id: folderId || '' });
}

// Sets the deadline of an own note: 'YYYY-MM-DD', or '' to remove it; with start (an earlier
// 'YYYY-MM-DD') it is a period «from – to». Returns the note (deadline_start: '' = one day).
export function setNoteDeadline(id, deadline, start = '') {
  return call('setNoteDeadline', { id, deadline: deadline || '', start: (deadline && start) || '' });
}

// Background colour of an own note: 'red' | 'orange' | 'yellow' | 'green' | 'blue' | 'purple' | 'gray' | ''.
export function setNoteColor(id, color) {
  return call('setNoteColor', { id, color: color || '' });
}

// Own folders in their order: [{ id, name, created_at }].
export function listFolders() {
  return call('listFolders');
}

// Creates a folder (no id; new_id as in saveNote) or renames an own folder (name 1–50).
// Returns { id, name, created_at }.
export function saveFolder({ id, new_id, name }) {
  return call('saveFolder', id ? { id, name } : { new_id, name });
}

// Saves the order of own folders: ids first to last. Returns { count }.
export function reorderFolders(ids) {
  return call('reorderFolders', { ids });
}

// Renames the «Загальні» tab (notes without a folder) for the current user. Returns { name }.
export function setGeneralFolderName(name) {
  return call('setGeneralFolderName', { name });
}

// Earlier versions of an own note, newest first: [{ id, title, body, created_at }].
export function listNoteVersions(id) {
  return call('listNoteVersions', { id });
}

// Deletes an own folder. Its notes stay, just without a folder. Returns { id, moved }.
export function deleteFolder(id) {
  return call('deleteFolder', { id });
}

// Soft-deletes an own note.
export function deleteNote(id) {
  return call('deleteNote', { id });
}

// Pins an own note to the top of the list (pinned = true) or unpins it. Returns the note.
export function setNotePinned(id, pinned) {
  return call('setNotePinned', { id, pinned });
}

// Saves the order of own notes: ids top first. Returns { count }.
export function reorderNotes(ids) {
  return call('reorderNotes', { ids });
}

// Active team members, sorted by name.
// [{ email, name, role, joined_at, position, bio, avatar, public_notes, me }]
export function listTeam() {
  return call('listTeam');
}

// Loaded in the background after the own notes: the team (as listTeam) and every colleague's
// profile (as getProfile) with the marks on its margins (as listMarks), in one request.
// { team: [...], people: [{ profile, marks }] }
export function prefetchTeam() {
  return call('prefetchTeam');
}

// A member's profile and their PUBLIC notes only, newest first.
// { user: { email, name, role, joined_at, position, bio, avatar, public_notes, me }, notes: [{ id, title, body, created_at, updated_at }] }
// key: a member's public id (from me/listTeam) or, for old links, their email.
export function getProfile(key) {
  return call('getProfile', String(key).includes('@') ? { email: key } : { id: key });
}

// Updates the current user's own profile. Email and role cannot be changed.
// avatar: a small image data URL, '' to go back to the Google photo, or leave it out to keep it.
// Returns the updated user, same shape as getProfile().user.
export function updateProfile({ name, bio, greeting, avatar }) {
  const payload = { name, bio };
  if (greeting !== undefined) payload.greeting = greeting;
  if (avatar !== undefined) payload.avatar = avatar;
  return call('updateProfile', payload);
}

// Own colours mixed in the colour picker: {note: [...], text: [...]}, up to 8 '#rrggbbaa' each.
/** How the user shows notes now ('list' or 'grid'); colleagues open the profile in the same view. */
export function saveView(view) {
  return call('saveView', { view });
}

export function savePalettes({ note, text }) {
  return call('savePalettes', { note, text });
}

// ---------- Profile margins ----------
// Marks (text, drawings, pictures) that colleagues leave on the side margins of a profile.
// A mark: { id, kind: 'text'|'draw'|'image', data, side: 'left'|'right', x, y (0..1 of the margin),
//   w (px), anonymous, author_name ('' when anonymous), mine, can_edit, can_move, can_delete }.

// key: the profile owner's public id (or email).
export function listMarks(key) {
  return call('listMarks', String(key).includes('@') ? { email: key } : { id: key });
}

// Create (no id, `profile` = colleague's public id) or edit an own mark (with id; kind fixed).
export function saveMark({ id, profile, kind, data, side, x, y, w, anonymous, frame }) {
  const payload = { kind, data, side, x, y, w, anonymous: Boolean(anonymous), frame: Boolean(frame) };
  if (id) payload.id = id;
  else payload.profile = profile;
  return call('saveMark', payload);
}

// Move (and, with w, resize) a mark (its author or the profile owner); it goes on top of the
// others, or with z back to its old place in the stack (undo).
export function moveMark(id, { side, x, y, w, z }) {
  const payload = { id, side, x, y };
  if (w !== undefined) payload.w = w;
  if (z !== undefined) payload.z = z;
  return call('moveMark', payload);
}

// Delete a mark (its author or the profile owner).
export function deleteMark(id) {
  return call('deleteMark', { id });
}

// Bring back a deleted mark (undo).
export function restoreMark(id) {
  return call('restoreMark', { id });
}

// ---------- Game records ----------
// Board: { top: [{ name, score, me }], best } — the best score of each colleague, highest first.

export function listScores(game) {
  return call('listScores', { game });
}

// Records a finished game; the board comes back with `record: true` if it beat your best.
export function submitScore(game, score) {
  return call('submitScore', { game, score: Math.max(0, Math.floor(score)) });
}

// ---------- Feedback («?» on «Команда») ----------
// Anyone sends; only admins list, change the status and open files (checked by the server).
// files: [{ name, type, data }] — data URLs, up to 3 files of 3 MB. anonymous: no author is stored.

export function sendFeedback({ body, anonymous, files }) {
  return call('sendFeedback', { body, anonymous: Boolean(anonymous), files: files || [] });
}

// [{ id, body, anonymous, author_name, status: 'new' | 'done' | 'rejected', files: [{ id, name, type, size }],
//    created_at, updated_at }], newest first.
export function listFeedback() {
  return call('listFeedback');
}

export function setFeedbackStatus(id, status) {
  return call('setFeedbackStatus', { id, status });
}

// { id, name, type, data } — the file as a data URL.
export function getFeedbackFile(id) {
  return call('getFeedbackFile', { id });
}

// Admins only: deletes a solved or rejected request for good, with its files. -> { id }
export function deleteFeedback(id) {
  return call('deleteFeedback', { id });
}
