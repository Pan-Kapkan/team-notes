// The ONLY place the site talks to the backend.
// One function per API action. Nothing outside this file knows about Apps Script.
import { CONFIG, isApiConfigured } from './config.js';
import { getIdToken, refreshIdToken } from './auth.js';

export class ApiError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

// Sends an action with the current ID token. If the token is missing or the server
// says UNAUTHENTICATED, quietly gets a fresh token once and retries.
async function call(action, payload = {}) {
  let token = getIdToken();
  if (!token) token = await freshTokenOrFail();
  try {
    return await send(action, payload, token);
  } catch (err) {
    if (err.code !== 'UNAUTHENTICATED') throw err;
    return send(action, payload, await freshTokenOrFail());
  }
}

async function freshTokenOrFail() {
  try {
    return await refreshIdToken();
  } catch (err) {
    throw new ApiError('UNAUTHENTICATED', 'Sign-in required');
  }
}

// Body is JSON sent as text/plain to avoid a CORS preflight (Apps Script has no OPTIONS).
async function send(action, payload, idToken) {
  if (!isApiConfigured()) {
    throw new ApiError('INTERNAL', 'API_URL is not configured');
  }
  let response;
  try {
    response = await fetch(CONFIG.API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action, idToken, payload }),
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
export function saveNote({ id, title, body, visibility, folder_id }) {
  const payload = { id, title, body, visibility };
  if (!id && folder_id) payload.folder_id = folder_id;
  return call('saveNote', payload);
}

// Moves an own note into an own folder, or out of any folder (folderId ''). Returns the note.
export function moveNote(id, folderId) {
  return call('moveNote', { id, folder_id: folderId || '' });
}

// Sets the deadline of an own note: 'YYYY-MM-DD', or '' to remove it. Returns the note.
export function setNoteDeadline(id, deadline) {
  return call('setNoteDeadline', { id, deadline: deadline || '' });
}

// Background colour of an own note: 'red' | 'orange' | 'yellow' | 'green' | 'blue' | 'purple' | 'gray' | ''.
export function setNoteColor(id, color) {
  return call('setNoteColor', { id, color: color || '' });
}

// Own folders in their order: [{ id, name, created_at }].
export function listFolders() {
  return call('listFolders');
}

// Creates a folder (no id) or renames an own folder (name 1–50). Returns { id, name, created_at }.
export function saveFolder({ id, name }) {
  return call('saveFolder', id ? { id, name } : { name });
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
