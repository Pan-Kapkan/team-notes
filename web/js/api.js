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
export function getProfile(email) {
  return call('getProfile', { email });
}

// Updates the current user's own profile. Email and role cannot be changed.
// avatar: a small image data URL, '' to go back to the Google photo, or leave it out to keep it.
// Returns the updated user, same shape as getProfile().user.
export function updateProfile({ name, position, bio, avatar }) {
  const payload = { name, position, bio };
  if (avatar !== undefined) payload.avatar = avatar;
  return call('updateProfile', payload);
}
