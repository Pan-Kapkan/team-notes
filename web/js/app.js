// UI: sections, rendering, events. User text is inserted via textContent only.
import {
  signIn, closeSession, bootstrap, saveNote, deleteNote, setNotePinned, reorderNotes, moveNote, setNoteDeadline, setNoteColor,
  saveFolder, deleteFolder, reorderFolders, setGeneralFolderName, listNoteVersions,
  listTeam, prefetchTeam, getProfile, updateProfile, savePalettes, saveView, listScores, submitScore,
  sendFeedback, listFeedback, setFeedbackStatus, getFeedbackFile, deleteFeedback, listMarks,
  ApiError,
} from './api.js';
import { renderRich, toggleTodo } from './rich.js';
import { createRichEditor } from './editor.js';
import { icon } from './icons.js';
import { openColorPicker, isCustomColor, rgbaOf } from './colorpicker.js';
import { initMargins, showMargins, hideMargins } from './margins.js';
import { initBucket, setBucketVisible, prefetchBoard } from './bucket.js';
import {
  initAuth, renderSignInButton, promptOneTap, getIdToken, getTokenEmail, getSession, signOut,
} from './auth.js';
import { loadCache, saveCacheSoon, clearCache, loadPeople, savePeople, saveMarks, preloadMarks } from './cache.js';
import { initFeedback, showFeedbackButton } from './feedback.js';
import { initTeamPhoto, showTeamPhoto, setTeamMembers, teamPhotoStatus, preloadTeamPhoto } from './team-photo.js';
import { initOutbox, openOutbox, closeOutbox, clearOutbox, enqueue, hasPending } from './outbox.js';
import { isApiConfigured } from './config.js';
import { initScrollbar } from './scrollbar.js';

const $ = (id) => document.getElementById(id);
const SCREENS = ['loading', 'signin', 'forbidden', 'error', 'home'];
const TABS = ['my', 'team'];
const BODY_MAX = 10000;
const DRAFT_KEY = 'tn_note_draft'; // unsaved note kept across a forced re-sign-in
const THEME_KEY = 'tn_theme'; // 'light' (default) or 'dark'
const FOLDER_KEY = 'tn_folder'; // the folder open in «Мої нотатки» ('' = all notes)
const VIEW_KEY = 'tn_view'; // 'list' (default) or 'grid'
const SORT_KEY = 'tn_sort'; // '' = own order, 'deadline' | 'color' | 'created'

const state = {
  user: null,
  tab: 'my',
  myNotes: null, // null = not loaded yet
  folders: null, // own folders [{ id, name }], null = not loaded yet
  folderId: storedFolderId(), // '' = all notes, else the open folder
  team: null,
  profileEmail: null, // set when a profile is open in the Team tab
  profile: null, // { user, notes } of the open profile
  profiles: new Map(), // colleagues' profiles seen since the page was opened, by route key
  editingId: null, // null = new note
  expanded: new Set(), // ids of long notes opened with «Показати повністю»
  view: storedValue(VIEW_KEY, ['list', 'grid'], 'list'),
  peekView: null, // a colleague's profile: the view its owner uses (see currentView)
  peekTouched: false,
  sort: storedValue(SORT_KEY, ['', 'deadline', 'color', 'created'], ''), // only changes the view
  busy: false,
};

function storedValue(key, allowed, fallback) {
  try {
    const value = localStorage.getItem(key);
    return allowed.includes(value) ? value : fallback;
  } catch (err) {
    return fallback;
  }
}

function storeValue(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch (err) {
    // Private mode: the choice lasts until the page is reloaded.
  }
}

function storedFolderId() {
  try {
    return localStorage.getItem(FOLDER_KEY) || '';
  } catch (err) {
    return '';
  }
}

// ---------- Screens ----------

function showScreen(name) {
  SCREENS.forEach((s) => { $(`screen-${s}`).hidden = s !== name; });
  $('main-tabs').hidden = name !== 'home';
  $('site-footer').hidden = name === 'home'; // the privacy link only before signing in
  if (name !== 'home') hideMargins();
  state.screen = name;
  updateBucket();
  requestAnimationFrame(updateStickyHeights);
}

// The water and the bucket: on the main screen, but not on the team list (on profiles they are).
// The team list is the team photo instead.
function updateBucket() {
  const teamList = state.screen === 'home' && state.tab === 'team' && !state.profileEmail;
  setBucketVisible(state.screen === 'home' && !teamList);
  showTeamPhoto(teamList);
  showFeedbackButton(teamList); // «?» in the bottom right corner of «Команда»
}

// A thin line running under the top bar while the page waits for the server
// (CSS shows it only after 0.3 s, so a quick answer shows nothing).
let loadingCount = 0;

// The same running line inside a box (a dialog, a panel).
function lineLoader() {
  const line = el('div', 'line-loader');
  line.setAttribute('role', 'status');
  line.append(el('span', 'sr-only', 'Завантаження'), el('i'));
  return line;
}

function startLoading() {
  loadingCount += 1;
  $('top-line').hidden = false;
  let done = false;
  return () => {
    if (done) return;
    done = true;
    loadingCount -= 1;
    if (loadingCount <= 0) {
      loadingCount = 0;
      $('top-line').hidden = true;
    }
  };
}

// ---------- Theme ----------

const SUN_PATH = 'M12 4V2M12 22v-2M4 12H2M22 12h-2M5.6 5.6 4.2 4.2M19.8 19.8l-1.4-1.4M5.6 18.4l-1.4 1.4M19.8 4.2l-1.4 1.4M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z';
const MOON_PATH = 'M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z';

function currentTheme() {
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
}

// The button shows what a click switches to: a moon in the light theme, a sun in the dark one.
function renderThemeButton() {
  const dark = currentTheme() === 'dark';
  const label = dark ? 'Увімкнути денний режим' : 'Увімкнути нічний режим';
  const button = $('btn-theme');
  button.title = label;
  button.setAttribute('aria-label', label);
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', dark ? SUN_PATH : MOON_PATH);
  svg.append(path);
  button.replaceChildren(svg);
}

function toggleTheme() {
  const next = currentTheme() === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  try {
    localStorage.setItem(THEME_KEY, next);
  } catch (err) {
    // Private mode: the theme still changes, just is not remembered.
  }
  renderThemeButton();
}

// ---------- Sticky bars ----------

// The top bar and the folders bar stick to the top; their heights feed CSS (--topbar-h, --mybar-h)
// so the bar below and the editor toolbar stick right under them.
function updateStickyHeights() {
  const root = document.documentElement.style;
  root.setProperty('--topbar-h', `${$('topbar').offsetHeight}px`);
  const bar = $('my-bar');
  root.setProperty('--mybar-h', `${bar.offsetParent ? bar.offsetHeight : 0}px`);
}

function stickyBottom() {
  const bar = $('my-bar');
  const own = bar.offsetParent ? bar.getBoundingClientRect().bottom : 0;
  return Math.max($('topbar').getBoundingClientRect().bottom, own);
}

function setUserBox(user) {
  $('user-box').hidden = !user;
  if (!user) {
    $('user-name').replaceChildren();
    return;
  }
  $('user-name').replaceChildren(avatar(user, 'small'), el('span', 'user-name-text', user.name));
}

async function showSignIn(message = '') {
  if (!state.user && !$('screen-signin').hidden) return; // several requests may fail at once
  closeOutbox();
  state.user = null;
  setUserBox(null);
  setStatus($('signin-message'), message, message ? 'warn' : '');
  showScreen('signin');
  try {
    await initAuth(loadHome);
  } catch (err) {
    showError('Не вдалося завантажити вхід через Google. Перевір інтернет або вимкни блокувальник реклами для цього сайту.');
    return;
  }
  if ($('screen-signin').hidden) return;
  renderSignInButton($('signin-button'));
  promptOneTap();
}

function showError(message) {
  $('error-message').textContent = message;
  showScreen('error');
}

function showForbidden() {
  const email = getTokenEmail() || state.user?.email;
  closeOutbox();
  clearCache();
  state.user = null;
  setUserBox(null);
  $('forbidden-email').textContent = email || 'невідома адреса';
  showScreen('forbidden');
}

// home: { user, notes, folders } from the server (fresh) or from the copy on this device.
function showHome(home, fresh) {
  const { user } = home;
  // Changes that are not on the server yet are only in the copy on this device.
  const unsaved = hasPending(user.id);
  const local = unsaved ? loadCache() : null;
  const { notes, folders } = local && local.user.id === user.id ? local : home;
  state.user = user;
  state.myNotes = notes;
  state.folders = folders;
  preloadMarks(user.id); // margins kept on this device, into memory
  // Colleagues seen before on this device: shown at once, refreshed when opened.
  state.team = loadPeople(user.id, 'team') || null;
  state.profiles.clear();
  checkOpenFolder();
  refreshedAt = fresh ? Date.now() : 0;
  if (unsaved) refreshLater();
  openOutbox(user.id);
  shareOwnView();
  setUserBox(user);
  showScreen('home');
  closeEditor();
  $('my-list').replaceChildren(); // nothing of the previous person stays in the page
  openRoute(routeFromHash());
  restoreDraft();
  keepCopy();
  if (!fresh) refreshHome();
  prefetchPeopleSoon();
}

// ---------- Errors ----------

function setStatus(el, text, kind = '') {
  el.textContent = text;
  el.dataset.kind = kind;
}

function errorCode(err) {
  return err instanceof ApiError ? err.code : 'INTERNAL';
}

function errorText(err) {
  const code = errorCode(err);
  if (code === 'NOT_FOUND') return 'Нотатку не знайдено: можливо, її вже видалено. Онови список.';
  if (code === 'VALIDATION') return 'Сервер не прийняв дані. Перевір заголовок і текст.';
  if (err.message === 'Network error') return 'Немає зв’язку з сервером. Перевір інтернет і спробуй ще раз.';
  return 'Сервер не зміг обробити запит. Спробуй ще раз за хвилину.';
}

// Session problems leave the home screen; everything else is shown next to the action.
// Returns true when the error was handled by switching the screen.
function handleSessionError(err) {
  const code = errorCode(err);
  if (code === 'UNAUTHENTICATED') {
    keepDraft();
    showSignIn('Сесія завершилась. Увійди ще раз.');
    return true;
  }
  if (code === 'FORBIDDEN') {
    showForbidden();
    return true;
  }
  return false;
}

// No copy on this device yet: ask the server who we are and pick the screen.
async function loadHome() {
  showScreen('loading');
  const stop = startLoading();
  try {
    const home = await (getSession() ? bootstrap() : signIn());
    stop();
    showHome(home, true);
  } catch (err) {
    stop();
    if (handleSessionError(err)) return;
    if (err.message === 'Network error') {
      return showError('Немає зв’язку з сервером. Перевір інтернет і спробуй ще раз.');
    }
    showError('Сервер не зміг обробити запит. Спробуй ще раз за хвилину.');
  }
}

function handleSignOut() {
  if (state.user && hasPending() &&
    !confirm('Останні зміни ще не збережено на сервері. Вийти й втратити їх?')) return;
  if (getSession()) closeSession().catch(() => {}); // this device forgets the session either way
  clearOutbox();
  prefetchedFor = '';
  signOut();
  clearCache();
  sessionStorage.removeItem(DRAFT_KEY);
  closeEditor();
  $('my-list').replaceChildren();
  showSignIn();
}

// ---------- Own notes: copy on the device, changes, refresh ----------

// The page works with state.myNotes / state.folders. A change is shown at once, kept in the
// copy on this device and sent in the background (outbox.js).

const REFRESH_GAP_MS = 5000; // switching tabs back and forth does not reload each time

let refreshedAt = 0;
let refreshing = null;
let refreshTimer = null;
let changeCount = 0;

function keepCopy() {
  saveCacheSoon(() => state.user && { user: state.user, notes: state.myNotes, folders: state.folders });
}

// type: a name from `senders` in bindEvents. keep: the change carries the person's own text.
function change(type, payload, options) {
  changeCount += 1;
  enqueue(type, payload, options);
  keepCopy();
}

// The note as saveNote needs it.
function sendNote(note, options) {
  change('saveNote', {
    id: note.id, title: note.title, body: note.body, visibility: note.visibility, base_updated_at: note.updated_at,
  }, options);
}

function onChangeSaved(sent, result) {
  if (sent.type !== 'saveNote') return;
  const note = (state.myNotes || []).find((n) => n.id === result.id);
  if (!note) return;
  note.updated_at = result.updated_at;
  note.created_at = result.created_at;
  keepCopy();
}

// The server refused a change for good: show why, then what the server really has.
function onChangeRejected(refused, err) {
  const { type, payload, keep } = refused;
  if (type === 'saveView') return; // a server without the action yet: nothing the person needs to know
  if (type === 'saveNote' && keep) {
    if (errorCode(err) === 'NOT_FOUND') {
      // Deleted on another device while it was edited here: the text lives on as a new note.
      const now = new Date().toISOString();
      const note = {
        id: crypto.randomUUID(), title: payload.title, body: payload.body, visibility: 'private', pinned: false,
        folder_id: '', deadline: '', color: '', created_at: now, updated_at: '',
      };
      state.myNotes = placeNote((state.myNotes || []).filter((n) => n.id !== payload.id), note);
      change('saveNote', { new_id: note.id, title: note.title, body: note.body, visibility: note.visibility },
        { keep: true });
      if (canRedraw()) renderMyNotes();
      setStatus($('my-status'), 'Цю нотатку видалено на іншому пристрої. Твій текст збережено як нову нотатку.', 'warn');
      refreshLater();
      return;
    }
    sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ ...payload, id: payload.id || null, owner: state.user.id }));
    if ($('note-editor').hidden) restoreDraft();
  }
  const text = errorCode(err) === 'NOT_FOUND'
    ? 'Нотатку або папку не знайдено: можливо, її вже видалено.'
    : errorText(err);
  setStatus($('my-status'), `Зміну не збережено. ${text}`, 'error');
  refreshLater();
}

function onOutboxState(failing) {
  const status = $('my-status');
  if (failing) {
    setStatus(status, 'Не вдається зв’язатися з сервером. Зміни збережено на цьому пристрої, надішлю їх, щойно зможу.', 'warn');
    status.dataset.from = 'outbox';
  } else if (status.dataset.from === 'outbox') {
    if (status.dataset.kind === 'warn') setStatus(status, '');
    delete status.dataset.from;
  }
}

// Is it fine to redraw the list now? Not under an open form, menu or a dragged note.
function canRedraw() {
  return $('note-editor').hidden && !state.busy && !calendar && !noteMenu &&
    !document.body.classList.contains('is-dragging');
}

// Refresh once the changes are saved and the person is not in the middle of something.
function refreshLater() {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    refreshTimer = null;
    if (!state.user) return;
    if (canRedraw() && !hasPending() && !orderTimer) refreshHome();
    else refreshLater();
  }, 1000);
}

// Brings the own notes up to date with the server, in the background.
function refreshHome() {
  if (!refreshing) refreshing = doRefresh().finally(() => { refreshing = null; });
  return refreshing;
}

async function doRefresh() {
  const userId = state.user.id;
  const count = changeCount;
  if (hasPending()) return refreshLater();
  try {
    const home = await bootstrap();
    if (!state.user || state.user.id !== userId) return;
    // Changed here meanwhile: this answer is already out of date.
    if (count !== changeCount || hasPending() || orderTimer) return refreshLater();
    if (!canRedraw()) {
      refreshOpenEditor(home.notes);
      return refreshLater();
    }
    refreshedAt = Date.now();
    applyHome(home);
  } catch (err) {
    if (handleSessionError(err)) return;
    setStatus($('my-status'), `Показано копію з цього пристрою. ${errorText(err)}`, 'warn');
    $('my-status').dataset.from = 'refresh';
  }
}

function applyHome({ user, notes, folders }) {
  const status = $('my-status');
  if (status.dataset.from === 'refresh') {
    setStatus(status, '');
    delete status.dataset.from;
  }
  const before = JSON.stringify([state.user, state.myNotes, state.folders]);
  if (JSON.stringify([user, notes, folders]) === before) return;
  state.user = user;
  state.myNotes = notes;
  state.folders = folders;
  checkOpenFolder();
  shareOwnView();
  setUserBox(user);
  renderGreeting();
  if (state.tab === 'my') renderMyNotes();
  keepCopy();
}

// The person opened a note before its newer text arrived: if nothing is typed yet, show the new text.
function refreshOpenEditor(notes) {
  if ($('note-editor').hidden || !state.editingId || state.busy || isEditorDirty()) return;
  const fresh = notes.find((n) => n.id === state.editingId);
  const index = (state.myNotes || []).findIndex((n) => n.id === state.editingId);
  if (!fresh || index === -1) return;
  const old = state.myNotes[index];
  state.myNotes[index] = fresh;
  if (fresh.title !== old.title) $('note-title').value = fresh.title;
  if (fresh.body !== old.body) bodyEditor().setValue(fresh.body);
  editorBase = fresh.updated_at;
  $('note-editor').dataset.initial = JSON.stringify(editorValues());
  updateCounter();
}

function checkOpenFolder() {
  if (state.folderId && !state.folders.some((f) => f.id === state.folderId)) state.folderId = '';
}

// ---------- Tabs ----------

// Routes: #<id> (own notes; everyone has their own link), #team, #team/<id> (a member's profile).
// <id> is the member's public id; old links with an email still work. A colleague who opens
// someone's #<id> link sees that person's profile. Old #my/<id> links open the same as #<id>
// (and the address is rewritten); plain #my and old #feed links open own notes.
const PUBLIC_ID = /^[A-Za-z0-9_-]{12}$/;

function routeFromHash() {
  const [name, ...rest] = location.hash.replace('#', '').split('/');
  if (PUBLIC_ID.test(name) && !rest.length) {
    return isMe(name) ? { tab: 'my', email: null } : { tab: 'team', email: name };
  }
  if (!TABS.includes(name)) return { tab: 'my', email: null };
  let key = null;
  if (rest.length) {
    try {
      key = decodeURIComponent(rest.join('/')).trim() || null;
    } catch (err) {
      key = null;
    }
    if (key && key.includes('@')) key = key.toLowerCase();
  }
  if (name === 'my') {
    if (key && !isMe(key)) return { tab: 'team', email: key };
    return { tab: 'my', email: null };
  }
  return { tab: name, email: key };
}

function isMe(key) {
  return Boolean(state.user && key && (key === state.user.id || key === state.user.email));
}

function routeHash(tab, email) {
  if (tab === 'my') return state.user && state.user.id ? `#${state.user.id}` : '#my';
  return email ? `#${tab}/${encodeURIComponent(email)}` : `#${tab}`;
}

function sameRoute(route) {
  return route.tab === state.tab && (route.email || null) === (state.profileEmail || null);
}

function openRoute(route) {
  if ($('profile-dialog').open && !state.busy) $('profile-dialog').close();
  selectTab(route.tab, route.email);
}

function selectTab(name, email = null) {
  state.tab = name;
  state.profileEmail = name === 'team' ? email : null;
  hideMargins();
  renderGreeting();
  document.body.dataset.tab = name;
  updateBucket();
  window.dispatchEvent(new Event('resize')); // the page column width depends on the tab
  document.querySelectorAll('#main-tabs .tab[data-tab]').forEach((btn) => {
    // In someone's profile the tab with their nick is the active one, not «Команда».
    const active = btn.dataset.tab === name && !state.profileEmail;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-current', active ? 'page' : 'false');
  });
  TABS.forEach((t) => { $(`tab-${t}`).hidden = t !== name; });
  setPersonTab(state.profileEmail ? knownName(state.profileEmail) : null);
  requestAnimationFrame(updateStickyHeights);
  const hash = routeHash(name, state.profileEmail);
  if (location.hash !== hash) history.replaceState(null, '', hash);
  // Own notes page: the same margins as the own profile, with the «+» to add to them.
  if (name === 'my' && state.user) showMargins({ ...state.user, me: true });
  if (name === 'my') loadMyNotes();
  else if (state.profileEmail) openProfile(state.profileEmail);
  else {
    showTeamList();
    showMargins(TEAM_BOARD); // «Команда» has margins too, around the team photo
  }
}

// The tab after «Команда» while someone's profile is open: their nick (null hides it).
function setPersonTab(name) {
  const tab = $('tab-person');
  tab.hidden = name === null;
  tab.textContent = name || '';
  tab.title = name || '';
  tab.classList.toggle('active', name !== null);
}

// The nick of a person by public id or email, from what is already on the device.
function knownName(key) {
  if (isMe(key)) return state.user.name || '';
  const person = (state.team || []).find((p) => p.id === key || p.email === key);
  return person ? person.name : '';
}

// The margins of «Команда»: one board for the whole team, without an owner.
const TEAM_BOARD = { id: 'team', name: 'Команда', me: false, board: true };

// ---------- Rendering ----------

const dateFormat = new Intl.DateTimeFormat('uk-UA', { dateStyle: 'medium', timeStyle: 'short' });

function formatDate(iso) {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '' : dateFormat.format(date);
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// Note text with formatting, checklists and foldable headings (see rich.js).
// onToggle(index, checked) makes checkboxes clickable; without it they are read-only.
function noteBody(note, onToggle = null) {
  const wrap = el('div', 'note-body-wrap');
  if (!note.body) return wrap;
  const body = renderRich(note.body, {
    foldKey: note.id,
    onToggle,
    onLayout: () => updateClamp(wrap),
  });
  body.classList.add('note-body');
  const expanded = state.expanded.has(note.id);
  body.classList.toggle('collapsed', !expanded);
  const toggle = el('button', 'link-btn', expanded ? 'Згорнути' : 'Показати повністю');
  toggle.type = 'button';
  toggle.hidden = true;
  toggle.addEventListener('click', () => {
    const collapsed = body.classList.toggle('collapsed');
    if (collapsed) state.expanded.delete(note.id); else state.expanded.add(note.id);
    toggle.textContent = collapsed ? 'Показати повністю' : 'Згорнути';
    updateClamp(wrap);
  });
  wrap.append(body, toggle);
  return wrap;
}

// Long notes are cut in lists; the toggle shows only when something is actually hidden.
function updateClamp(wrap) {
  const body = wrap.querySelector('.note-body');
  const toggle = wrap.querySelector('.link-btn');
  if (!body || !toggle) return;
  const collapsed = body.classList.contains('collapsed');
  const overflowing = collapsed && body.scrollHeight > body.clientHeight + 4;
  body.classList.toggle('overflowing', overflowing);
  toggle.hidden = collapsed && !overflowing;
}

function updateClamps(container) {
  requestAnimationFrame(() => container.querySelectorAll('.note-body-wrap').forEach(updateClamp));
}

function iconButton(className, iconName, label) {
  const button = el('button', className);
  button.type = 'button';
  button.title = label;
  button.setAttribute('aria-label', label);
  button.append(icon(iconName));
  return button;
}

// Own note: a row holding the card. The card is dragged by its empty space (see grabNote).
// Buttons in the corner, left to right: deadline, public/private, pin, menu.
function renderMyNote(note) {
  const row = el('div', `note-row${note.pinned ? ' pinned' : ''}`);
  row.dataset.id = note.id;
  const card = el('article', `card note${note.pinned ? ' pinned' : ''}`);
  paintNoteBg(card, note.color);
  const head = el('div', 'note-head');
  head.append(noteTitle(note.title));

  const tools = el('div', 'note-tools');
  const isPublic = note.visibility === 'public';
  const eye = iconButton(`note-btn eye-btn${isPublic ? ' is-public' : ''}`, isPublic ? 'eye' : 'eyeOff',
    isPublic ? 'Публічна' : 'Прихована');
  eye.addEventListener('click', () => toggleVisibility(note.id));
  const more = iconButton('note-btn', 'kebab', 'Дії з нотаткою');
  more.setAttribute('aria-haspopup', 'true');
  more.addEventListener('click', () => openNoteMenu(note, more, row));
  tools.append(deadlineControl(note), eye);
  if (note.pinned) tools.append(pinButton(note)); // a mark that the note is pinned (click: unpin)
  tools.append(more);
  // First in the markup so that, floated in the grid, a long title wraps under the buttons.
  head.prepend(tools);

  card.append(head, noteBody(note, (index, checked) => toggleCheck(note.id, index, checked)));
  // A double click on the note opens it for editing (not on its buttons, links or checkboxes).
  card.addEventListener('dblclick', (event) => {
    if (event.target.closest('button, a, input, .note-tools')) return;
    window.getSelection()?.removeAllRanges();
    openEditor((state.myNotes || []).find((n) => n.id === note.id) || note);
  });
  grabNote(note, card, row);
  row.append(card);
  return row;
}

// The title of a note card. Words move to the next line whole (beside the buttons too); only a word
// too long for any card (e.g. an address) gets break chances (<wbr>) every 12 characters.
function noteTitle(title) {
  const h = el('h3', 'note-title');
  // A word with a hyphen («відео-курси») may break after it, as the browser does by itself.
  (title || 'Без назви').split(/(\s+|(?<=-))/).forEach((part) => {
    if (!part) return;
    if (part.length <= 20 || /\s/.test(part)) {
      h.append(part);
      return;
    }
    for (let i = 0; i < part.length; i += 12) {
      if (i) h.append(document.createElement('wbr'));
      h.append(part.slice(i, i + 12));
    }
  });
  return h;
}

// Notes on a profile page: always public, author is the profile owner.
function renderProfileNote(note) {
  const card = el('article', 'card note');
  paintNoteBg(card, note.color);
  const head = el('div', 'note-head');
  head.append(noteTitle(note.title));
  // The deadline, as on own notes, but only to look at.
  if (note.deadline && parseDay(note.deadline)) {
    const tools = el('div', 'note-tools');
    const wrap = el('div', 'deadline');
    wrap.append(deadlineBadge(note.deadline, 'span', note.deadline_start));
    tools.append(wrap);
    head.prepend(tools);
  }
  card.append(head, noteBody(note));
  return card;
}

// ---------- Deadlines ----------

const deadlineFormat = new Intl.DateTimeFormat('uk-UA', { day: 'numeric', month: 'short' });
const deadlineFormatYear = new Intl.DateTimeFormat('uk-UA', { day: 'numeric', month: 'short', year: 'numeric' });
const monthFormat = new Intl.DateTimeFormat('uk-UA', { month: 'long', year: 'numeric' });
const WEEKDAYS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Нд'];

function pad2(n) {
  return String(n).padStart(2, '0');
}

function dayKey(date) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function parseDay(key) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key || '');
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
}

// «4 січ» or «4 січ 2027»: no dot after the month and no «р.» after the year.
function dayLabel(date, withYear) {
  const parts = (withYear ? deadlineFormatYear : deadlineFormat).formatToParts(date);
  const part = (type) => (parts.find((p) => p.type === type) || {}).value || '';
  const text = `${part('day')} ${part('month').replace(/\.$/, '')}`;
  return withYear ? `${text} ${part('year')}` : text;
}

function deadlineLabel(key) {
  const date = parseDay(key);
  if (!date) return '';
  return dayLabel(date, date.getFullYear() !== new Date().getFullYear());
}

// The first day of a period «from – to» ('' = the deadline is one day).
function deadlineStart(note) {
  const start = note.deadline_start || '';
  return parseDay(start) && note.deadline && start < note.deadline ? start : '';
}

// «3–7 січ», «28 груд – 3 січ» or one day «7 січ».
function rangeLabel(start, end) {
  if (!start) return deadlineLabel(end);
  const a = parseDay(start);
  const b = parseDay(end);
  if (a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth()) return `${a.getDate()}–${deadlineLabel(end)}`;
  const sameYear = a.getFullYear() === b.getFullYear() && b.getFullYear() === new Date().getFullYear();
  const first = sameYear ? deadlineLabel(start) : dayLabel(a, true);
  return `${first} – ${deadlineLabel(end)}`;
}

// The date of a deadline: yellow today, red when passed, blue ahead. A period counts by its last day.
function deadlineBadge(key, tag, start = '') {
  const today = dayKey(new Date());
  const from = parseDay(start) && start < key ? start : '';
  const badge = el(tag, `deadline-date${key < today ? ' overdue' : key === today ? ' today' : ' future'}`, rangeLabel(from, key));
  badge.title = key < today ? 'Дедлайн минув' : from ? 'Дедлайн: період' : 'Дедлайн';
  return badge;
}

// Deadline: the date (if set) and a calendar button, in place of the old pencil.
function deadlineControl(note) {
  const wrap = el('div', 'deadline');
  const today = dayKey(new Date());
  if (note.deadline) {
    const label = deadlineBadge(note.deadline, 'button', deadlineStart(note));
    label.type = 'button';
    label.setAttribute('aria-haspopup', 'true');
    label.addEventListener('click', () => openCalendar(note, label));
    wrap.append(label);
    return wrap; // with a date set, the date itself opens the calendar
  }
  const button = iconButton('note-btn', 'calendar', 'Встановити дедлайн');
  button.setAttribute('aria-haspopup', 'true');
  button.addEventListener('click', () => openCalendar(note, button));
  wrap.append(button);
  return wrap;
}

let calendar = null; // { node, anchor, noteId, month: Date }

function closeCalendar() {
  if (!calendar) return;
  calendar.node.remove();
  calendar.anchor.setAttribute('aria-expanded', 'false');
  calendar = null;
  document.removeEventListener('mousedown', outsideCalendar, true);
  document.removeEventListener('keydown', calendarKey, true);
}

function outsideCalendar(event) {
  if (calendar && !calendar.node.contains(event.target) && !calendar.anchor.contains(event.target)) closeCalendar();
}

function calendarKey(event) {
  if (event.key !== 'Escape' || !calendar) return;
  const anchor = calendar.anchor;
  closeCalendar();
  anchor.focus();
}

function openCalendar(note, anchor) {
  const same = calendar && calendar.anchor === anchor;
  closeCalendar();
  if (same) return;
  const selected = parseDay(deadlineStart(note) || note.deadline);
  const base = selected || new Date();
  calendar = {
    node: el('div', 'calendar'),
    anchor,
    noteId: note.id,
    month: new Date(base.getFullYear(), base.getMonth(), 1),
  };
  calendar.node.setAttribute('role', 'dialog');
  calendar.node.setAttribute('aria-label', 'Дедлайн');
  document.body.append(calendar.node);
  renderCalendar();
  anchor.setAttribute('aria-expanded', 'true');
  document.addEventListener('mousedown', outsideCalendar, true);
  document.addEventListener('keydown', calendarKey, true);
  calendar.node.querySelector('.cal-day.selected, .cal-day.today')?.focus();
}

function renderCalendar() {
  const { node, anchor, month } = calendar;
  const note = (state.myNotes || []).find((n) => n.id === calendar.noteId);
  const selected = note ? note.deadline : '';
  const from = note ? deadlineStart(note) : '';
  const to = selected;
  const today = dayKey(new Date());

  const navButton = (text, label, delta) => {
    const b = el('button', 'cal-nav', text);
    b.type = 'button';
    b.title = label;
    b.setAttribute('aria-label', label);
    b.addEventListener('click', () => {
      calendar.month = new Date(month.getFullYear(), month.getMonth() + delta, 1);
      renderCalendar();
    });
    return b;
  };
  const head = el('div', 'cal-head');
  const title = monthFormat.format(month).replace(/\s*р\.$/, '');
  head.append(navButton('«', 'Попередній рік', -12), navButton('‹', 'Попередній місяць', -1),
    el('span', 'cal-title', title.charAt(0).toUpperCase() + title.slice(1)),
    navButton('›', 'Наступний місяць', 1), navButton('»', 'Наступний рік', 12));

  const grid = el('div', 'cal-grid');
  WEEKDAYS.forEach((d) => grid.append(el('span', 'cal-wd', d)));
  // Whole weeks from the Monday on or before the 1st to the Sunday on or after the last day.
  const lead = (month.getDay() + 6) % 7;
  const days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const start = new Date(month.getFullYear(), month.getMonth(), 1 - lead);
  for (let i = 0; i < Math.ceil((lead + days) / 7) * 7; i++) {
    const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
    const key = dayKey(date);
    const cls = ['cal-day'];
    if (date.getMonth() !== month.getMonth()) cls.push('other');
    if (key === today) cls.push('today');
    const chosen = key === to || key === from;
    if (chosen) cls.push('selected');
    if (from && to && key > from && key < to) cls.push('in-range');
    const b = el('button', cls.join(' '), String(date.getDate()));
    b.type = 'button';
    b.setAttribute('aria-label', deadlineFormatYear.format(date));
    if (chosen) b.setAttribute('aria-pressed', 'true');
    b.addEventListener('click', () => pickDay(key));
    grid.append(b);
  }

  const foot = el('div', 'cal-foot');
  const todayBtn = el('button', 'cal-link', 'Сьогодні');
  todayBtn.type = 'button';
  todayBtn.addEventListener('click', () => pickDay(today));
  foot.append(todayBtn);
  if (selected) {
    const clear = el('button', 'cal-link danger', 'Прибрати дедлайн');
    clear.type = 'button';
    clear.addEventListener('click', () => chooseDeadline(''));
    foot.append(clear);
  }
  node.replaceChildren(head, grid, foot);

  const box = anchor.getBoundingClientRect();
  const width = node.offsetWidth;
  const height = node.offsetHeight;
  node.style.left = `${Math.max(8, Math.min(box.right - width, window.innerWidth - width - 8))}px`;
  const below = box.bottom + 6;
  node.style.top = `${below + height > window.innerHeight - 8 && box.top - height - 6 > 8 ? box.top - height - 6 : below}px`;
}

// A click on a day goes round: no date or a period → this day alone (a fixed deadline); one day
// set → a later day makes the period «з – по», an earlier one becomes the new single day; the same
// day again changes nothing. Each click is saved at once and the calendar stays open.
function pickDay(key) {
  const note = (state.myNotes || []).find((n) => n.id === calendar.noteId);
  if (!note) return;
  const single = note.deadline && !deadlineStart(note);
  if (single && key > note.deadline) chooseDeadline(key, note.deadline, true);
  else chooseDeadline(key, '', true);
}

// Saves the deadline at once ('' removes it); goes back if the server refuses. With keepOpen the
// calendar stays open on the redrawn note.
function chooseDeadline(key, start = '', keepOpen = false) {
  const id = calendar && calendar.noteId;
  if (!keepOpen) closeCalendar();
  const note = (state.myNotes || []).find((n) => n.id === id);
  const from = key ? start : '';
  if (!note || ((note.deadline || '') === key && deadlineStart(note) === from)) return;
  note.deadline = key;
  note.deadline_start = from;
  renderMyNotes();
  change('setNoteDeadline', { id, deadline: key, start: from });
  if (keepOpen && calendar) reanchorCalendar();
}

// The list was redrawn: the calendar follows the note's new deadline button.
function reanchorCalendar() {
  const anchor = $('my-list').querySelector(`.note-row[data-id="${CSS.escape(calendar.noteId)}"] .deadline > button`);
  if (!anchor) { closeCalendar(); return; }
  calendar.anchor = anchor;
  anchor.setAttribute('aria-expanded', 'true');
  renderCalendar();
}

window.addEventListener('resize', closeCalendar);
window.addEventListener('scroll', () => {
  if (calendar) renderCalendar();
}, { passive: true });


// ---------- Note menu (⋮) ----------

let noteMenu = null;

function closeNoteMenu() {
  if (!noteMenu) return;
  noteMenu.node.remove();
  noteMenu.anchor.setAttribute('aria-expanded', 'false');
  noteMenu = null;
  document.removeEventListener('mousedown', outsideNoteMenu, true);
  document.removeEventListener('keydown', noteMenuKey, true);
}

function outsideNoteMenu(event) {
  if (noteMenu && !noteMenu.node.contains(event.target) && !noteMenu.anchor.contains(event.target)) closeNoteMenu();
}

function noteMenuKey(event) {
  if (event.key === 'Escape') {
    const anchor = noteMenu && noteMenu.anchor;
    closeNoteMenu();
    if (anchor) anchor.focus();
  }
}

function openNoteMenu(note, anchor, row) {
  const same = noteMenu && noteMenu.anchor === anchor;
  closeNoteMenu();
  if (same) return;
  const node = el('div', 'tb-menu note-menu');
  node.setAttribute('role', 'menu');
  const del = el('button', 'tb-menu-item danger');
  del.type = 'button';
  del.setAttribute('role', 'menuitem');
  del.append(icon('trash'), el('span', 'mi-label', 'Видалити'));
  del.addEventListener('click', () => {
    closeNoteMenu();
    removeNote(note, row);
  });
  // Pin / unpin lives in this menu (an unpinned note shows no pin on the card).
  const pin = el('button', 'tb-menu-item');
  pin.type = 'button';
  pin.setAttribute('role', 'menuitem');
  pin.append(pinIcon(), el('span', 'mi-label', note.pinned ? 'Відкріпити' : 'Закріпити'));
  pin.addEventListener('click', () => {
    closeNoteMenu();
    togglePin(note.id);
  });
  // Background colour: an item like «Видалити»; a click opens the swatches under it.
  const colors = el('div', 'note-colors');
  colors.setAttribute('role', 'group');
  colors.setAttribute('aria-label', 'Колір фону');
  colors.hidden = true;
  const colorsHead = el('button', 'tb-menu-item');
  colorsHead.type = 'button';
  colorsHead.setAttribute('role', 'menuitem');
  colorsHead.setAttribute('aria-expanded', 'false');
  colorsHead.append(icon('palette'), el('span', 'mi-label', 'Колір фону'));
  const swatches = el('div', 'note-swatches');
  const swatch = (color, label, parent) => {
    const sw = el('button', `bg-swatch${color ? '' : ' bg-swatch-none'}`);
    sw.type = 'button';
    paintNoteBg(sw, color);
    sw.title = label;
    sw.setAttribute('aria-label', label);
    sw.setAttribute('aria-pressed', String((note.color || '') === color));
    sw.addEventListener('click', () => {
      closeNoteMenu();
      chooseNoteColor(note.id, color);
    });
    parent.append(sw);
  };
  ['', ...NOTE_COLORS].forEach((color) => swatch(color, color ? NOTE_COLOR_NAMES[color] : 'Без кольору', swatches));
  // Second row: own colours (up to 8, newest first) and «+» for the colour wheel.
  const own = el('div', 'note-swatches note-swatches-own');
  ownColors('note').forEach((hex) => swatch(hex, `Свій колір ${hex.slice(0, 7)}`, own));
  const add = el('button', 'bg-swatch bg-swatch-add');
  add.type = 'button';
  add.title = 'Свій колір: колірне коло й прозорість';
  add.setAttribute('aria-label', add.title);
  add.append(icon('plus'));
  add.addEventListener('click', () => {
    closeNoteMenu();
    openColorPicker({
      anchor,
      title: 'Колір фону нотатки',
      initial: isCustomColor(note.color) ? note.color : ownColors('note')[0] || '',
      alpha: 0.35,
      onPick: (hex) => {
        addOwnColor('note', hex);
        chooseNoteColor(note.id, hex);
      },
    });
  });
  own.append(add);
  colors.append(swatches, own);
  node.append(pin, colorsHead, colors, del);
  document.body.append(node);
  // The width is fixed while closed, so opening «Колір фону» does not widen the menu.
  node.style.width = `${node.offsetWidth}px`;
  const box = anchor.getBoundingClientRect();
  const position = () => {
    node.style.left = `${Math.max(8, Math.min(box.right - node.offsetWidth, window.innerWidth - node.offsetWidth - 8))}px`;
    // Opens upwards when there is no room below the button.
    const below = box.bottom + 4 + node.offsetHeight <= window.innerHeight - 8;
    node.style.top = `${below ? box.bottom + 4 : Math.max(8, box.top - 4 - node.offsetHeight)}px`;
  };
  position();
  colorsHead.addEventListener('click', () => {
    colors.hidden = !colors.hidden;
    colorsHead.setAttribute('aria-expanded', String(!colors.hidden));
    position();
    if (!colors.hidden) (swatches.querySelector('[aria-pressed="true"]') || swatches.firstChild).focus();
  });
  anchor.setAttribute('aria-expanded', 'true');
  noteMenu = { node, anchor };
  document.addEventListener('mousedown', outsideNoteMenu, true);
  document.addEventListener('keydown', noteMenuKey, true);
  pin.focus();
}

function pinIcon() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'ico pin-ico');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', PIN_PATH);
  svg.append(path);
  return svg;
}

const NOTE_COLORS = ['red', 'orange', 'yellow', 'green', 'blue', 'purple', 'gray'];
const NOTE_COLOR_NAMES = {
  red: 'Червоний', orange: 'Помаранчевий', yellow: 'Жовтий', green: 'Зелений',
  blue: 'Синій', purple: 'Фіолетовий', gray: 'Сірий',
};

// A base colour is a name (shades per theme in CSS); an own colour is '#rrggbbaa' laid over the card.
function paintNoteBg(node, color) {
  delete node.dataset.bg;
  node.style.removeProperty('--note-bg');
  node.style.removeProperty('--note-bg-solid');
  if (!color) return;
  if (isCustomColor(color)) {
    node.dataset.bg = 'custom';
    node.style.setProperty('--note-bg', rgbaOf(color));
    node.style.setProperty('--note-bg-solid', rgbaOf(`${color.slice(0, 7)}ff`));
  } else if (NOTE_COLORS.includes(color)) {
    node.dataset.bg = color;
  }
}

// Own colours mixed in the colour wheel: up to 8 per kind ('note' background, 'text'), newest first.
const OWN_COLORS_MAX = 8;

function ownColors(kind) {
  const palettes = (state.user && state.user.palettes) || {};
  return Array.isArray(palettes[kind]) ? palettes[kind].filter(isCustomColor) : [];
}

function addOwnColor(kind, hex) {
  if (!state.user || !isCustomColor(hex)) return;
  const palettes = { note: ownColors('note'), text: ownColors('text') };
  palettes[kind] = [hex, ...palettes[kind].filter((c) => c !== hex)].slice(0, OWN_COLORS_MAX);
  state.user.palettes = palettes;
  change('savePalettes', palettes);
}

// Background colour from the ⋮ menu: shown at once, saved in the background.
function chooseNoteColor(id, color) {
  const note = (state.myNotes || []).find((n) => n.id === id);
  if (!note || (note.color || '') === color) return;
  note.color = color;
  renderMyNotes();
  change('setNoteColor', { id, color });
}

// The eye button: public <-> private, saved at once.
function toggleVisibility(id) {
  const note = (state.myNotes || []).find((n) => n.id === id);
  if (!note) return;
  note.visibility = note.visibility === 'public' ? 'private' : 'public';
  renderMyNotes();
  sendNote(note);
}

// ---------- Team and profiles ----------

const AVATAR_COLORS = ['#2f6fde', '#1f8a4c', '#a855f7', '#d9480f', '#0e7490', '#be185d', '#4d7c0f', '#7c3aed'];

function initials(name) {
  const words = String(name || '').replace(/@.*/, '').split(/[\s._-]+/).filter(Boolean);
  const letters = words.slice(0, 2).map((w) => Array.from(w)[0]).join('');
  return (letters || '?').toUpperCase();
}

function initialsAvatar(member, sizeClass) {
  const node = el('span', `avatar${sizeClass}`, initials(member.name));
  let hash = 0;
  for (const ch of member.email || '') hash = (hash * 31 + ch.codePointAt(0)) >>> 0;
  node.style.background = AVATAR_COLORS[hash % AVATAR_COLORS.length];
  node.setAttribute('aria-hidden', 'true');
  return node;
}

// Only photos the server accepts: a small data URL image or a Google account picture.
function isSafeAvatarUrl(url) {
  return typeof url === 'string' &&
    (/^data:image\/(jpeg|png|webp);base64,/.test(url) || /^https:\/\/[a-z0-9-]+\.googleusercontent\.com\//.test(url));
}

// size: '' (list), 'large' (profile) or 'small' (top bar). Falls back to initials.
function avatar(member, size = '') {
  const sizeClass = size ? ` avatar-${size}` : '';
  if (!isSafeAvatarUrl(member.avatar)) return initialsAvatar(member, sizeClass);
  const img = el('img', `avatar${sizeClass}`);
  img.alt = '';
  img.referrerPolicy = 'no-referrer'; // Google pictures may refuse requests with a referrer
  img.decoding = 'async';
  img.addEventListener('error', () => img.replaceWith(initialsAvatar(member, sizeClass)), { once: true });
  img.src = member.avatar;
  return img;
}


// «Команда» is the team photo: each member with a character is clickable on it (team-photo.js).
function renderTeam() {
  setTeamMembers(state.team || []);
}

function showTeamList() {
  document.body.classList.remove('profile-open');
  $('team-list-view').hidden = false;
  $('profile-view').hidden = true;
  if (state.team) renderTeam();
  loadTeam();
}

async function loadTeam() {
  const status = teamPhotoStatus();
  setStatus(status, '');
  if (!state.team) {
    state.team = loadPeople(state.user.id, 'team') || null;
    if (state.team) renderTeam();
  }
  const stop = state.team ? () => {} : startLoading();
  try {
    const team = await listTeam();
    stop();
    savePeople(state.user.id, 'team', team);
    const changed = JSON.stringify(team) !== JSON.stringify(state.team);
    state.team = team;
    if (state.tab !== 'team' || state.profileEmail) return; // user moved on
    setStatus(status, '');
    if (changed) renderTeam();
  } catch (err) {
    stop();
    if (handleSessionError(err)) return;
    setStatus(status, errorText(err), 'error');
  }
}

// ---------- «Команда» and profiles ahead of time ----------

// Background loading, one step at a time, once the own notes are on the screen and refreshed:
//   1) the team photo and the margins of «Команда»;
//   2) the team, the colleagues' avatars, profiles and margins (prefetchTeam, one request);
//   3) the records of the bucket game.
// So «Команда», every profile and the game open at once; each is refreshed again when opened.
// Work with notes comes first: before each step the queue waits while a note is open, a menu or
// the calendar is open, a note is dragged, or changes are still on their way to the server.
let prefetchedFor = '';
const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

function prefetchPeopleSoon() {
  const userId = state.user.id;
  if (prefetchedFor === userId) return;
  prefetchedFor = userId;
  runBackground(userId);
}

// Resolves true when nothing with the notes is going on, false when the person changed.
async function notesIdle(userId) {
  for (;;) {
    if (refreshing) await refreshing.catch(() => {});
    if (!state.user || state.user.id !== userId) return false;
    if (state.screen === 'home' && canRedraw() && !hasPending() && !orderTimer && !refreshing) return true;
    await pause(800);
  }
}

async function runBackground(userId) {
  await pause(300);
  if (!(await notesIdle(userId))) return;
  preloadTeamPhoto();
  try {
    const marks = await listMarks('team');
    if (state.user && state.user.id === userId && Array.isArray(marks)) saveMarks(userId, 'team', marks);
  } catch (err) {
    if (handleSessionError(err)) return;
  }
  if (!(await notesIdle(userId))) return;
  if (!(await prefetchPeople(userId))) return;
  if (!(await notesIdle(userId))) return;
  prefetchBoard();
}

async function prefetchPeople(userId) {
  let data;
  try {
    data = await prefetchTeam();
  } catch (err) {
    if (handleSessionError(err)) return false;
    if (prefetchedFor === userId) prefetchedFor = ''; // try again with the next start of the page
    return true; // the next steps still go
  }
  if (!state.user || state.user.id !== userId) return false;
  if (!Array.isArray(data?.team) || !Array.isArray(data.people)) return true;
  const changed = JSON.stringify(data.team) !== JSON.stringify(state.team);
  state.team = data.team;
  savePeople(userId, 'team', data.team);
  if (changed && state.tab === 'team' && !state.profileEmail) renderTeam();
  data.team.forEach((m) => {
    if (!/^https:/.test(m.avatar || '') || !isSafeAvatarUrl(m.avatar)) return;
    const img = new Image();
    img.referrerPolicy = 'no-referrer';
    img.src = m.avatar;
  });
  data.people.forEach(({ profile, marks }) => {
    const id = profile.user.id;
    if (state.profileEmail === id) return; // open now: it loads itself
    state.profiles.set(id, profile);
    savePeople(userId, `profile:${id}`, profile);
    saveMarks(userId, id, marks);
  });
  if (Array.isArray(data.team_marks)) saveMarks(userId, 'team', data.team_marks);
  return true;
}

// The own profile is built from the own notes, already on this device: only the public ones,
// as colleagues see it. The deadlines are there too, so sorting by deadline works.
function ownProfile() {
  const notes = state.myNotes.filter((n) => n.visibility === 'public')
    .map((n) => ({ ...n, folder_id: noteFolderId(n) }));
  return {
    user: { ...state.user, me: true, has_hidden_notes: notes.length < state.myNotes.length },
    notes,
    folders: state.folders.filter((f) => notes.some((n) => n.folder_id === f.id)),
    general_folder: state.user.general_folder,
  };
}

// A profile as colleagues see it: avatar, name, about; then public notes by folder.
function renderProfile(profile) {
  const { user } = profile;
  if (state.profileEmail) setPersonTab(user.name || '');
  const card = el('div', 'profile');
  const text = el('div', 'profile-text');
  const name = el('h2', 'profile-name', user.name);
  if (user.me) name.append(el('span', 'badge-me', 'Так-так, це ти)'));
  text.append(name);
  if (user.bio) text.append(el('p', 'profile-bio', user.bio));
  card.classList.toggle('no-bio', !user.bio); // the name alone stands level with the middle of the avatar
  card.append(avatar(user, 'large'), text);
  $('profile-card').replaceChildren(card);
  renderProfileNotes();
}

// Folder tabs of a profile: «Загальні» (public notes without a folder), then folders that
// hold public notes. Only tabs with notes are shown.
function renderProfileNotes() {
  const profile = state.profile;
  if (!profile) return;
  const notes = profile.notes || [];
  const general = profile.general_folder || 'Загальні';
  // «Загальні» is always there, even empty; other folders only with public notes in them.
  const tabs = [{ id: '', name: general, count: notes.filter((n) => !n.folder_id).length }];
  (profile.folders || []).forEach((f) => {
    const count = notes.filter((n) => n.folder_id === f.id).length;
    if (count) tabs.push({ id: f.id, name: f.name, count });
  });
  // On opening: the first tab with notes (an empty «Загальні» gives way to a folder with notes).
  if (state.profileFolder === null) state.profileFolder = (tabs.find((t) => t.count) || tabs[0]).id;
  if (!tabs.some((t) => t.id === state.profileFolder)) state.profileFolder = '';

  const nav = $('profile-folders');
  $('profile-bar').hidden = false;
  nav.replaceChildren(...tabs.map((t) => {
    const tab = el('button', 'tab folder-tab');
    tab.type = 'button';
    const active = t.id === state.profileFolder;
    tab.classList.toggle('active', active);
    tab.setAttribute('aria-current', active ? 'true' : 'false');
    tab.append(el('span', 'folder-name', t.name), el('span', 'count', String(t.count)));
    tab.addEventListener('click', () => {
      state.profileFolder = t.id;
      renderProfileNotes();
    });
    return tab;
  }));

  const list = $('profile-notes');
  // The viewer's own view and sorting; the owner's order stays as it is.
  // Sorting only on own pages: a colleague's profile keeps its owner's order.
  const inFolder = notes.filter((n) => (n.folder_id || '') === state.profileFolder);
  const shown = profile.user.me ? sortedForView(inFolder) : inFolder;
  $('profile-bar').querySelector('.sort-btn').hidden = !profile.user.me;
  syncGridWidth();
  renderViewTools();
  const grid = isGrid();
  list.classList.toggle('grid', grid);
  const cards = shown.map(renderProfileNote);
  if (grid && cards.length) layoutGrid(list, cards);
  else {
    list.replaceChildren(...cards);
    delete list.dataset.cols;
  }
  if (!inFolder.length && profile.user.has_hidden_notes) list.append(writingSkeleton(profile.user));
  else if (notes.length === 0) {
    // The same text for everyone, the owner included: the own page looks as colleagues see it.
    list.append(el('p', 'empty muted', 'Тут поки немає нотаток.'));
  }
  updateClamps(list);
}

// The owner writes, but nothing is public yet: the outline of a note with a line about it.
// The server says only whether there are hidden notes, never what or how many.
function writingSkeleton(user) {
  const card = el('div', 'card writing-skeleton');
  const lines = el('div', 'skeleton-lines');
  lines.setAttribute('aria-hidden', 'true');
  [34, 88, 72, 94, 61, 80, 42].forEach((w) => {
    const line = el('i');
    line.style.width = `${w}%`;
    lines.append(line);
  });
  const ready = user.gender === 'm' ? 'готовий' : 'готова';
  card.append(lines, el('p', 'skeleton-text', `${user.name} вже тут щось пише, але ще не ${ready} поділитися цим з іншими)`));
  return card;
}

async function openProfile(email) {
  $('team-list-view').hidden = true;
  $('profile-view').hidden = false;
  $('profile-card').replaceChildren();
  $('profile-notes').replaceChildren();
  $('profile-bar').hidden = true;
  document.body.classList.add('profile-open');
  state.profileFolder = null; // picked when the profile is drawn
  state.peekView = null;
  state.peekTouched = false;
  const status = $('profile-status');

  const show = (profile) => {
    setStatus(status, '');
    if (!profile.user.me && !state.peekTouched) state.peekView = ownerView(profile.user);
    state.profile = profile;
    renderProfile(profile);
  };
  if (isMe(email)) {
    show(ownProfile());
    showMargins(state.profile.user);
    return;
  }

  // Show what we already know while the profile loads.
  // Show what we already know while the profile loads: seen before (here or on this device),
  // or at least the name from the team list. The margins load at the same time.
  const seen = state.profiles.get(email) || loadPeople(state.user.id, `profile:${email}`);
  const known = (state.team || []).find((m) => m.id === email || m.email === email);
  let stop = () => {};
  if (seen) {
    show(seen);
    showMargins(seen.user);
  } else {
    if (known) {
      $('profile-card').replaceChildren(el('h2', 'profile-name', known.name));
      showMargins({ ...known, me: false });
    }
    stop = startLoading();
  }
  try {
    const profile = await getProfile(email);
    stop();
    state.profiles.set(email, profile);
    savePeople(state.user.id, `profile:${email}`, profile);
    if (state.profileEmail !== email) return; // user opened something else
    if (!seen || JSON.stringify(profile) !== JSON.stringify(seen)) show(profile);
    showMargins(profile.user);
  } catch (err) {
    stop();
    if (handleSessionError(err)) return;
    if (state.profileEmail !== email) return;
    if (errorCode(err) === 'NOT_FOUND') {
      $('profile-card').replaceChildren();
      setStatus(status, 'Такого колеги немає в команді або його акаунт вимкнено.', 'error');
    } else {
      setStatus(status, errorText(err), 'error');
    }
  }
}

// ---------- Profile edit dialog ----------

const PROFILE_BIO_MAX = 1000;
const AVATAR_SIZE = 160; // px, square
const AVATAR_MAX_CHARS = 40000; // the server accepts up to 45 000
const AVATAR_FILE_MAX = 15 * 1024 * 1024;

// undefined = photo unchanged, a data URL = new photo, '' = reset to the Google photo.
let avatarDraft;

// The heading above "My notes": the default greeting, the user's own phrase,
// or nothing at all when the user cleared it (then everything below moves up).
function defaultGreeting(user) {
  return `Привіт, ${user.name}!`;
}

function greetingText(user) {
  if (!user || user.greeting_hidden) return '';
  return (user.greeting || '').trim() || defaultGreeting(user);
}

function renderGreeting() {
  const text = greetingText(state.user);
  $('welcome-title').textContent = text;
  $('welcome-title').hidden = state.tab !== 'my' || !text; // the greeting belongs to own notes only
  document.body.classList.toggle('no-greeting', !text);
}

function profileFormValues() {
  return {
    name: $('profile-name').value,
    bio: $('profile-bio').value,
    greeting: $('profile-greeting').value,
    avatar: avatarDraft,
  };
}

function renderAvatarPreview() {
  const user = state.user;
  const shown = avatarDraft === undefined ? user.avatar : avatarDraft;
  $('profile-avatar-preview').replaceChildren(avatar({ ...user, avatar: shown }, 'large'));
  // Reset only makes sense for an uploaded photo; the Google photo is the default.
  $('btn-avatar-reset').hidden = !String(shown || '').startsWith('data:');
  $('avatar-hint').textContent = avatarDraft === ''
    ? 'Після збереження повернеться фото з Google-акаунта.'
    : 'JPG, PNG або WebP. Фото обріжеться до квадрата.';
}

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('bad image')); };
    img.src = url;
  });
}

// Crops the photo to a centered square and shrinks it to a small JPEG data URL.
async function photoToAvatar(file) {
  const img = await loadImage(file);
  const side = Math.min(img.naturalWidth, img.naturalHeight);
  if (!side) throw new Error('bad image');
  const canvas = document.createElement('canvas');
  canvas.width = AVATAR_SIZE;
  canvas.height = AVATAR_SIZE;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; // transparent PNGs get a white background
  ctx.fillRect(0, 0, AVATAR_SIZE, AVATAR_SIZE);
  ctx.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side,
    0, 0, AVATAR_SIZE, AVATAR_SIZE);
  for (let quality = 0.85; quality >= 0.4; quality -= 0.15) {
    const dataUrl = canvas.toDataURL('image/jpeg', quality);
    if (dataUrl.length <= AVATAR_MAX_CHARS) return dataUrl;
  }
  throw new Error('too large');
}

async function chooseAvatar() {
  const input = $('avatar-file');
  const file = input.files && input.files[0];
  input.value = '';
  if (!file) return;
  const status = $('profile-form-status');
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) {
    return setStatus(status, 'Обери фото у форматі JPG, PNG або WebP.', 'error');
  }
  if (file.size > AVATAR_FILE_MAX) return setStatus(status, 'Файл завеликий (більше 15 МБ).', 'error');
  try {
    avatarDraft = await photoToAvatar(file);
    setStatus(status, 'Фото вибрано. Натисни «Зберегти».', 'warn');
    renderAvatarPreview();
  } catch (err) {
    setStatus(status, 'Не вдалося прочитати це фото. Спробуй інше.', 'error');
  }
}

function updateBioCounter() {
  const length = $('profile-bio').value.length;
  $('profile-bio-count').textContent = length > PROFILE_BIO_MAX * 0.8 ? `${length} / ${PROFILE_BIO_MAX}` : '';
}

function openProfileDialog() {
  const user = state.user;
  if (!user) return;
  avatarDraft = undefined;
  renderAvatarPreview();
  $('profile-name').value = user.name || '';
  $('profile-bio').value = user.bio || '';
  $('profile-greeting').value = greetingText(user);
  $('profile-greeting').placeholder = 'Порожньо — без привітання';
  $('profile-form').dataset.initial = JSON.stringify(profileFormValues());
  setStatus($('profile-form-status'), '');
  setProfileFormBusy(false);
  updateBioCounter();
  $('profile-dialog').showModal();
  $('profile-name').focus();
}

function isProfileFormDirty() {
  return JSON.stringify(profileFormValues()) !== $('profile-form').dataset.initial;
}

function closeProfileDialog() {
  if (state.busy) return;
  if (isProfileFormDirty() && !confirm('Скасувати зміни профілю?')) return;
  $('profile-dialog').close();
}

function setProfileFormBusy(busy) {
  state.busy = busy;
  $('profile-form').querySelectorAll('input, textarea, button').forEach((node) => {
    node.disabled = busy;
  });
}

async function submitProfile(event) {
  event.preventDefault();
  if (state.busy) return;
  const values = profileFormValues();
  const name = values.name.trim().replace(/\s+/g, ' ');
  const bio = values.bio.trim();
  const typed = values.greeting.trim().replace(/\s+/g, ' ');
  // The untouched default text stays "default", so it follows a new name; '' hides the greeting.
  const untouched = !state.user.greeting && !state.user.greeting_hidden && typed === defaultGreeting(state.user);
  const greeting = untouched ? null : typed;
  const status = $('profile-form-status');

  if (!name) return setStatus(status, 'Вкажи ім’я.', 'error');
  if (name.length > 100) return setStatus(status, 'Ім’я довше за 100 символів.', 'error');
  if (bio.length > PROFILE_BIO_MAX) {
    return setStatus(status, `«Про себе» довше за ${PROFILE_BIO_MAX} символів.`, 'error');
  }

  setProfileFormBusy(true);
  setStatus(status, 'Зберігаю…');
  try {
    const payload = { name, bio, greeting };
    if (values.avatar !== undefined) payload.avatar = values.avatar;
    const user = await updateProfile(payload);
    setProfileFormBusy(false);
    $('profile-dialog').close();
    state.user = {
      ...state.user, name: user.name, bio: user.bio, avatar: user.avatar,
      greeting: user.greeting !== undefined ? user.greeting : (greeting || ''),
      greeting_hidden: user.greeting_hidden !== undefined ? user.greeting_hidden : greeting === '',
    };
    changeCount += 1;
    keepCopy();
    setUserBox(state.user);
    renderGreeting();
    state.team = null;
    if (state.profile && state.profile.user.email === user.email) {
      state.profile = { ...state.profile, user };
      renderProfile(state.profile);
    }
    if (state.tab === 'team' && !state.profileEmail) showTeamList();
  } catch (err) {
    setProfileFormBusy(false);
    if (handleSessionError(err)) {
      $('profile-dialog').close();
      return;
    }
    const text = errorCode(err) === 'VALIDATION'
      ? 'Сервер не прийняв дані. Перевір довжину полів.'
      : errorText(err);
    setStatus(status, text, 'error');
  }
}

// The folder a note is shown in: its own folder, or '' («Загальні») when it has none
// or its folder no longer exists.
function noteFolderId(note) {
  return note.folder_id && (state.folders || []).some((f) => f.id === note.folder_id) ? note.folder_id : '';
}

// Notes of the open folder, in the author's order.
function visibleNotes() {
  return (state.myNotes || []).filter((n) => noteFolderId(n) === state.folderId);
}

function generalName() {
  return (state.user && state.user.general_folder) || 'Загальні';
}

function renderMyNotes() {
  const list = $('my-list');
  const notes = displayNotes();
  const form = $('note-editor');
  if (list.contains(form)) $('my-bar').after(form); // keep the open editor out of the rebuild
  syncGridWidth();
  renderViewTools();
  const grid = isGrid();
  list.classList.toggle('grid', grid);
  list.classList.toggle('sorted', Boolean(state.sort));
  const rows = notes.map(renderMyNote);
  if (grid) layoutGrid(list, rows);
  else list.replaceChildren(...rows);
  renderViewTools();
  if (!form.hidden && state.editingId) placeEditor();
  if (state.myNotes && notes.length === 0) {
    list.append(el('p', 'empty muted',
      'Тут поки порожньо. Створи нотатку або перетягни сюди наявну'));
  }
  updateClamps(list);
  renderFolders();
}

// ---------- View: list or grid, sorting ----------

// Sorting only changes what is shown: the own order (sort_order) is kept, so turning
// the sorting off brings it back. Pinned notes stay on top either way.
const SORTS = {
  deadline: { label: 'За дедлайном', item: 'За дедлайном' },
  color: { label: 'За кольором', item: 'За кольором' },
  created: { label: 'За датою запису', item: 'За датою запису' },
};

function colorRank(color) {
  if (!color) return 1000;
  const named = NOTE_COLORS.indexOf(color);
  if (named !== -1) return named;
  return 10 + hexHue(color); // own colours after the base ones, by hue
}

function hexHue(hex) {
  const n = parseInt(hex.slice(1, 7), 16);
  const r = (n >> 16) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  if (!d) return 400; // greys at the end
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return ((h * 60) + 360) % 360;
}

function compareNotes(a, b) {
  if (state.sort === 'deadline') {
    if (!a.deadline !== !b.deadline) return a.deadline ? -1 : 1;
    return (a.deadline || '').localeCompare(b.deadline || '');
  }
  if (state.sort === 'color') return colorRank(a.color || '') - colorRank(b.color || '');
  if (state.sort === 'created') return String(b.created_at || '').localeCompare(String(a.created_at || ''));
  return 0;
}

// Notes of the open folder as shown: own order, or sorted (pinned first in both cases).
function displayNotes() {
  return sortedForView(visibleNotes());
}

function sortedForView(notes) {
  if (!state.sort) return notes;
  const pinned = notes.filter((n) => n.pinned).sort(compareNotes);
  const rest = notes.filter((n) => !n.pinned).sort(compareNotes);
  return [...pinned, ...rest];
}

const GRID_MIN_COL = 210; // px
const GRID_MAX_COLS = 4;
const GRID_GAP = 12; // px: the gap between columns (CSS 0.75rem)

// Phones show notes as a list only; the choice made on a computer stays as it is.
const phoneQuery = window.matchMedia('(max-width: 640px)');

function isGrid() {
  return currentView() === 'grid' && !phoneQuery.matches;
}

// A colleague's profile opens in the view its owner uses (state.peekView). Switching it there lasts
// while the profile is open and changes neither the viewer's own view nor the owner's.
// A server that does not say the owner's view yet (no `view` field): the viewer's own, as before.
function colleagueProfileOpen() {
  return state.tab === 'team' && !$('profile-view').hidden && state.profile && !state.profile.user.me;
}

function currentView() {
  return colleagueProfileOpen() && state.peekView ? state.peekView : state.view;
}

function ownerView(user) {
  if (typeof user.view !== 'string') return null;
  return user.view === 'grid' ? 'grid' : 'list';
}

// The own view goes to the server, so colleagues open this profile the same way. Once for a choice
// made before the server kept it; after that, with every switch.
function shareOwnView() {
  const user = state.user;
  if (!user || typeof user.view !== 'string' || user.view) return;
  let stored = null;
  try { stored = localStorage.getItem(VIEW_KEY); } catch (err) { /* private mode */ }
  if (stored !== 'list' && stored !== 'grid') return;
  user.view = stored;
  change('saveView', { view: stored });
}

// The wider page column for the grid follows the page that is drawn.
function syncGridWidth() {
  if (document.body.classList.contains('notes-grid') !== isGrid()) applyViewWidth();
}

// Grid: equal columns; each note goes to the shortest column, in order, so pinned notes
// (they come first) take the tops of the columns.
function layoutGrid(list, rows) {
  const gap = GRID_GAP;
  const width = list.clientWidth || list.parentElement.clientWidth;
  const count = Math.max(1, Math.min(GRID_MAX_COLS, Math.floor((width + gap) / (GRID_MIN_COL + gap))));
  const columns = Array.from({ length: count }, () => el('div', 'grid-col'));
  list.replaceChildren(...columns);
  rows.forEach((row) => {
    let target = columns[0];
    columns.forEach((col) => { if (col.offsetHeight < target.offsetHeight) target = col; });
    target.append(row);
  });
  list.dataset.cols = String(count);
}

let gridTimer = null;

function relayoutGrid() {
  if (!isGrid()) return;
  const mine = state.tab === 'my' && state.myNotes;
  const profile = state.tab === 'team' && state.profile && !$('profile-view').hidden;
  if (!mine && !profile) return;
  const list = $(mine ? 'my-list' : 'profile-notes');
  const cols = Math.max(1, Math.min(GRID_MAX_COLS, Math.floor((list.clientWidth + GRID_GAP) / (GRID_MIN_COL + GRID_GAP))));
  if (String(cols) === list.dataset.cols) return;
  if (mine) renderMyNotes();
  else renderProfileNotes();
}

function setView(view) {
  if (colleagueProfileOpen() && state.peekView) {
    if (state.peekView === view) return;
    state.peekView = view;
    state.peekTouched = true;
    applyViewWidth();
    renderShownNotes();
    return;
  }
  if (state.view === view) return;
  state.view = view;
  storeValue(VIEW_KEY, view);
  if (state.user && typeof state.user.view === 'string') {
    state.user.view = view;
    change('saveView', { view });
  }
  applyViewWidth();
  renderShownNotes();
}

// The grid gets a wider page column; the water and the bucket follow it.
function applyViewWidth() {
  document.body.classList.toggle('notes-grid', isGrid());
  window.dispatchEvent(new Event('resize'));
}

function setSort(sort) {
  state.sort = state.sort === sort ? '' : sort; // the same choice again turns sorting off
  storeValue(SORT_KEY, state.sort);
  renderShownNotes();
}

// The same buttons sit on «Мої нотатки» and on profiles: one choice for all pages.
function renderViewTools() {
  document.querySelectorAll('.sort-btn').forEach((sortBtn) => {
    // Only the symbol until a sorting is chosen; then its full name
    sortBtn.replaceChildren(icon('sort'));
    if (state.sort) sortBtn.append(el('span', 'view-btn-label', SORTS[state.sort].label));
    sortBtn.setAttribute('aria-label', state.sort ? `Сортування: ${SORTS[state.sort].label}` : 'Сортування');
    sortBtn.classList.toggle('active', Boolean(state.sort));
    sortBtn.title = state.sort ? `${SORTS[state.sort].label}. Натисни ще раз на нього в меню, щоб повернути свій порядок` : 'Сортування';
  });
  document.querySelectorAll('.view-list-btn, .view-grid-btn').forEach((btn) => {
    const view = currentView();
    const active = btn.classList.contains('view-grid-btn') ? view === 'grid' : view === 'list';
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
  });
}

// Re-render the notes of the page that is open (own notes or a profile).
function renderShownNotes() {
  if (state.tab === 'my') renderMyNotes();
  else if (state.profile && !$('profile-view').hidden) renderProfileNotes();
  renderViewTools();
}

let sortMenu = null;
let sortAnchor = null;

function closeSortMenu() {
  if (!sortMenu) return;
  sortMenu.remove();
  sortMenu = null;
  sortAnchor.setAttribute('aria-expanded', 'false');
  document.removeEventListener('mousedown', outsideSortMenu, true);
  document.removeEventListener('keydown', sortMenuKey, true);
}

function outsideSortMenu(event) {
  if (sortMenu && !sortMenu.contains(event.target) && !sortAnchor.contains(event.target)) closeSortMenu();
}

function sortMenuKey(event) {
  if (event.key !== 'Escape') return;
  const anchor = sortAnchor;
  closeSortMenu();
  anchor.focus();
}

function toggleSortMenu(event) {
  const anchor = event.currentTarget;
  if (sortMenu) {
    const same = sortAnchor === anchor;
    closeSortMenu();
    if (same) return;
  }
  sortAnchor = anchor;
  const node = el('div', 'tb-menu sort-menu');
  node.setAttribute('role', 'menu');
  node.append(el('p', 'sort-head muted', 'Сортувати:'));
  Object.entries(SORTS).forEach(([key, info]) => {
    const item = el('button', `tb-menu-item${state.sort === key ? ' active' : ''}`);
    item.type = 'button';
    item.setAttribute('role', 'menuitemcheckbox');
    item.setAttribute('aria-checked', String(state.sort === key));
    item.append(icon(state.sort === key ? 'check' : 'sort'), el('span', 'mi-label', info.item));
    item.addEventListener('click', () => { closeSortMenu(); setSort(key); });
    node.append(item);
  });
  if (state.sort) node.append(el('p', 'sort-hint muted', 'Прибери сортування, щоб повернути свій порядок'));
  document.body.append(node);
  const box = anchor.getBoundingClientRect();
  node.style.left = `${Math.max(8, Math.min(box.right - node.offsetWidth, window.innerWidth - node.offsetWidth - 8))}px`;
  node.style.top = `${box.bottom + 4}px`;
  sortMenu = node;
  anchor.setAttribute('aria-expanded', 'true');
  document.addEventListener('mousedown', outsideSortMenu, true);
  document.addEventListener('keydown', sortMenuKey, true);
  node.querySelector('.tb-menu-item')?.focus();
}

// ---------- Folders ----------

function setFolder(id) {
  state.folderId = id;
  try {
    localStorage.setItem(FOLDER_KEY, id);
  } catch (err) {
    // Not remembered in private mode; fine.
  }
  renderMyNotes();
  // Bring the open folder into view in the strip (scrollIntoView would also scroll the page).
  const nav = $('folder-tabs');
  const active = nav.querySelector('.tab.active');
  if (active) {
    const left = active.offsetLeft - nav.offsetLeft;
    if (left < nav.scrollLeft) nav.scrollLeft = left;
    else if (left + active.offsetWidth > nav.scrollLeft + nav.clientWidth) {
      nav.scrollLeft = left + active.offsetWidth - nav.clientWidth;
    }
  }
}

function folderTab(id, name, count) {
  const tab = el('button', 'tab folder-tab');
  tab.type = 'button';
  tab.dataset.folder = id;
  const active = state.folderId === id;
  tab.classList.toggle('active', active);
  tab.setAttribute('aria-current', active ? 'true' : 'false');
  tab.title = id
    ? `Папка «${name}». Затисни й перетягни, щоб змінити порядок`
    : 'Нотатки без папки';
  tab.append(el('span', 'folder-name', name));
  if (state.myNotes) tab.append(el('span', 'count', String(count)));
  tab.addEventListener('click', (event) => {
    if (folderDragJustEnded) { event.preventDefault(); return; }
    setFolder(id);
  });
  if (id) tab.addEventListener('pointerdown', (event) => startFolderDrag(event, tab));
  return tab;
}

function renderFolders() {
  const nav = $('folder-tabs');
  if (folderDrag) return; // do not rebuild the strip under a dragged tab
  const notes = state.myNotes || [];
  const count = (id) => notes.filter((n) => noteFolderId(n) === id).length;
  const tabs = [];
  const addEdit = (folder) => {
    const edit = el('button', 'folder-edit', '✎');
    edit.type = 'button';
    edit.title = folder ? 'Перейменувати або видалити папку' : 'Перейменувати';
    edit.setAttribute('aria-label', `Змінити папку «${folder ? folder.name : generalName()}»`);
    edit.addEventListener('click', () => openFolderDialog(folder));
    tabs.push(edit);
  };
  tabs.push(folderTab('', generalName(), count('')));
  if (state.folderId === '') addEdit(null);
  (state.folders || []).forEach((folder) => {
    tabs.push(folderTab(folder.id, folder.name, count(folder.id)));
    if (state.folderId === folder.id) addEdit(folder);
  });
  const scroll = nav.scrollLeft;
  nav.replaceChildren(...tabs);
  nav.scrollLeft = scroll;
}

// ---------- Reordering folders ----------

// Mouse: press a folder tab and move it sideways. Touch: hold it for a moment, then move.
let folderDrag = null;
let folderDragJustEnded = false;
const FOLDER_HOLD_MS = 350;

function startFolderDrag(event, tab) {
  if (event.button !== 0 || state.busy || folderDrag) return;
  const touch = event.pointerType === 'touch';
  const startX = event.clientX;
  const startY = event.clientY;
  let active = false;
  let holdTimer = null;
  let lastX = startX;
  let scrollFrame = null;
  const nav = $('folder-tabs');

  function begin() {
    active = true;
    folderDrag = { tab };
    tab.classList.add('dragging-folder');
    document.body.classList.add('is-dragging');
    nav.querySelectorAll('.folder-edit').forEach((n) => { n.hidden = true; });
    if (touch && navigator.vibrate) navigator.vibrate(15);
    scrollFrame = requestAnimationFrame(edgeScroll);
  }

  function move() {
    const tabs = Array.from(nav.querySelectorAll('.folder-tab')).filter((t) => t.dataset.folder);
    for (const other of tabs) {
      if (other === tab) continue;
      const box = other.getBoundingClientRect();
      const middle = box.left + box.width / 2;
      const isBefore = other.compareDocumentPosition(tab) & Node.DOCUMENT_POSITION_FOLLOWING;
      if (isBefore && lastX < middle) other.before(tab);
      else if (!isBefore && lastX > middle) other.after(tab);
    }
  }

  function edgeScroll() {
    const box = nav.getBoundingClientRect();
    if (lastX < box.left + 40) nav.scrollLeft -= 8;
    else if (lastX > box.right - 40) nav.scrollLeft += 8;
    move();
    scrollFrame = requestAnimationFrame(edgeScroll);
  }

  function onMove(e) {
    if (e.pointerId !== event.pointerId) return;
    lastX = e.clientX;
    if (active) return; // edgeScroll() follows lastX every frame
    const far = Math.hypot(e.clientX - startX, e.clientY - startY) > 6;
    if (!far) return;
    if (touch) cleanup(); // a swipe: let the strip scroll
    else begin();
  }

  // While a touch drag is on, the strip must not scroll under the finger.
  function blockTouch(e) {
    if (active) e.preventDefault();
  }

  function noMenu(e) { e.preventDefault(); }

  function cleanup() {
    clearTimeout(holdTimer);
    cancelAnimationFrame(scrollFrame);
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onEnd);
    window.removeEventListener('pointercancel', onEnd);
    window.removeEventListener('touchmove', blockTouch);
    tab.removeEventListener('contextmenu', noMenu);
  }

  function onEnd(e) {
    if (e.pointerId !== event.pointerId) return;
    cleanup();
    if (!active) return;
    tab.classList.remove('dragging-folder');
    document.body.classList.remove('is-dragging');
    folderDrag = null;
    folderDragJustEnded = true;
    setTimeout(() => { folderDragJustEnded = false; }, 0);
    const ids = Array.from(nav.querySelectorAll('.folder-tab')).map((t) => t.dataset.folder).filter(Boolean);
    const before = (state.folders || []).map((f) => f.id);
    if (ids.join() === before.join()) {
      renderFolders();
      return;
    }
    const byId = new Map((state.folders || []).map((f) => [f.id, f]));
    state.folders = ids.map((id) => byId.get(id)).filter(Boolean);
    renderFolders();
    change('reorderFolders', { ids });
  }

  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onEnd);
  window.addEventListener('pointercancel', onEnd);
  if (touch) {
    window.addEventListener('touchmove', blockTouch, { passive: false });
    tab.addEventListener('contextmenu', noMenu);
    holdTimer = setTimeout(begin, FOLDER_HOLD_MS);
  }
}

// A vertical mouse wheel scrolls the folder list sideways.
function folderWheel(event) {
  const nav = event.currentTarget;
  if (nav.scrollWidth <= nav.clientWidth || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
  const max = nav.scrollWidth - nav.clientWidth;
  // At the end of the strip the wheel scrolls the page as usual.
  if ((event.deltaY < 0 && nav.scrollLeft <= 0) || (event.deltaY > 0 && nav.scrollLeft >= max - 1)) return;
  event.preventDefault();
  nav.scrollLeft += event.deltaY;
}

let folderEditing = null; // the folder open in the dialog, null = a new folder

let folderGeneral = false; // the dialog renames «Загальні»

// folder: a folder to rename / delete, null = «Загальні» (rename only); isNew: a new folder.
function openFolderDialog(folder = null, isNew = false) {
  folderEditing = folder;
  folderGeneral = !folder && !isNew;
  $('folder-dialog-heading').textContent = isNew ? 'Нова папка' : 'Папка';
  $('folder-name').value = folder ? folder.name : (folderGeneral ? generalName() : '');
  $('btn-delete-folder').hidden = !folder;
  setStatus($('folder-form-status'), '');
  setFolderFormBusy(false);
  $('folder-dialog').showModal();
  $('folder-name').focus();
}

function setFolderFormBusy(busy) {
  state.busy = busy;
  $('folder-form').querySelectorAll('input, button').forEach((node) => { node.disabled = busy; });
}

function submitFolder(event) {
  event.preventDefault();
  if (state.busy) return;
  const name = $('folder-name').value.trim().replace(/\s+/g, ' ');
  const status = $('folder-form-status');
  if (!name) return setStatus(status, 'Вкажи назву папки.', 'error');
  if (name.length > 50) return setStatus(status, 'Назва довша за 50 символів.', 'error');
  $('folder-dialog').close();
  const folders = state.folders || [];
  if (folderGeneral) {
    state.user = { ...state.user, general_folder: name };
    renderFolders();
    change('setGeneralFolderName', { name });
  } else if (folderEditing) {
    const { id } = folderEditing;
    state.folders = folders.map((f) => (f.id === id ? { ...f, name } : f));
    renderMyNotes();
    change('saveFolder', { id, name });
  } else {
    const folder = { id: crypto.randomUUID(), name, created_at: new Date().toISOString() };
    state.folders = [...folders, folder];
    setFolder(folder.id);
    change('saveFolder', { new_id: folder.id, name });
  }
}

function removeFolder() {
  const folder = folderEditing;
  if (!folder || state.busy) return;
  if (!confirm(`Видалити папку «${folder.name}»? Нотатки з неї не зникнуть, а перейдуть у «${generalName()}».`)) return;
  $('folder-dialog').close();
  state.folders = (state.folders || []).filter((f) => f.id !== folder.id);
  (state.myNotes || []).forEach((n) => { if (n.folder_id === folder.id) n.folder_id = ''; });
  setFolder('');
  change('deleteFolder', { id: folder.id });
}

// Puts a note into a folder ('' = out of any folder).
function moveToFolder(id, folderId) {
  const note = (state.myNotes || []).find((n) => n.id === id);
  if (!note || noteFolderId(note) === folderId) return;
  note.folder_id = folderId;
  renderMyNotes();
  change('moveNote', { id, folder_id: folderId });
}

// ---------- Checklists in the list ----------

// Ticking a checkbox saves the note right away (quick clicks make one request, see outbox.js).
function toggleCheck(id, index, checked) {
  const note = (state.myNotes || []).find((n) => n.id === id);
  if (!note) return;
  note.body = toggleTodo(note.body, index, checked);
  sendNote(note);
}

// ---------- Pinning ----------

const PIN_PATH = 'M16 3l5 5-3 1-4 4 1 5-2 2-4-4-5 5-1-1 5-5-4-4 2-2 5 1 4-4z';

function pinButton(note) {
  const button = el('button', 'pin-btn');
  button.type = 'button';
  const label = note.pinned ? 'Відкріпити' : 'Закріпити зверху';
  button.title = label;
  button.setAttribute('aria-label', label);
  button.setAttribute('aria-pressed', String(Boolean(note.pinned)));
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', PIN_PATH);
  svg.append(path);
  button.append(svg);
  button.addEventListener('click', () => togglePin(note.id));
  return button;
}

// Pinned notes go to the very top; an unpinned one goes to the top of the rest.
function placeNote(notes, note) {
  const others = notes.filter((n) => n.id !== note.id);
  const at = note.pinned ? 0 : others.filter((n) => n.pinned).length;
  others.splice(at, 0, note);
  return others;
}

function togglePin(id) {
  const before = state.myNotes || [];
  const note = before.find((n) => n.id === id);
  if (!note) return;
  const pinned = !note.pinned;
  state.myNotes = placeNote(before, { ...note, pinned });
  renderMyNotes();
  change('setNotePinned', { id, pinned });
}

// ---------- Reordering ----------

// A note is dragged by its empty space: not by its text, buttons, links or checkboxes.
// Mouse: the usual arrow on hover; pressing such a spot shows a hand at once, moving drags. Touch: a long press
// (0.4 s) on such a spot starts the drag. Keyboard: focus the note, Alt + ↑ / ↓.
// Notes move only within their group: pinned among pinned, the rest among the rest.
const LONG_PRESS_MS = 400;

function grabNote(note, card, row) {
  card.tabIndex = 0;
  card.setAttribute('aria-roledescription', 'нотатка, яку можна перетягнути');
  card.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || state.busy || !isEmptySpot(event)) return;
    if (event.pointerType !== 'touch') { startDrag(event, row); return; }
    // Touch: wait for a long press; moving the finger first means scrolling.
    const timer = setTimeout(() => { stop(); navigator.vibrate?.(15); startDrag(event, row); }, LONG_PRESS_MS);
    const onMove = (e) => {
      if (e.pointerId === event.pointerId && Math.hypot(e.clientX - event.clientX, e.clientY - event.clientY) > 8) stop();
    };
    const stop = () => {
      clearTimeout(timer);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
  });
  card.addEventListener('keydown', (event) => {
    if (event.target !== card || !event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
    event.preventDefault();
    shiftNote(note.id, event.key === 'ArrowUp' ? -1 : 1);
  });
}

// Is the pointer over the note's empty space (padding, gaps, the blank end of a line)?
function isEmptySpot(event) {
  const target = event.target instanceof Element ? event.target : null;
  if (!target || target.closest('button, a, input, textarea, select, label, img, summary, .note-tools, [contenteditable="true"]')) return false;
  return !overText(event.clientX, event.clientY);
}

// Whether a character of text is right under the point.
function overText(x, y) {
  let node = null;
  let offset = 0;
  if (document.caretPositionFromPoint) {
    const pos = document.caretPositionFromPoint(x, y);
    if (pos) { node = pos.offsetNode; offset = pos.offset; }
  } else if (document.caretRangeFromPoint) {
    const range = document.caretRangeFromPoint(x, y);
    if (range) { node = range.startContainer; offset = range.startOffset; }
  }
  if (!node || node.nodeType !== Node.TEXT_NODE) return false;
  const range = document.createRange();
  for (const i of [offset - 1, offset]) {
    if (i < 0 || i >= node.length || !node.data[i].trim()) continue;
    range.setStart(node, i);
    range.setEnd(node, i + 1);
    for (const box of range.getClientRects()) {
      if (x >= box.left - 2 && x <= box.right + 2 && y >= box.top - 2 && y <= box.bottom + 2) return true;
    }
  }
  return false;
}

function shiftNote(id, delta) {
  if (state.sort) return; // sorted view: the own order is not changed
  const visible = visibleNotes().map((n) => n.id);
  const from = visible.indexOf(id);
  const to = from + delta;
  const byId = new Map((state.myNotes || []).map((n) => [n.id, n]));
  if (from === -1 || to < 0 || to >= visible.length) return;
  if (byId.get(visible[to]).pinned !== byId.get(id).pinned) return;
  [visible[from], visible[to]] = [visible[to], visible[from]];
  applyVisibleOrder(visible);
  renderMyNotes();
  $('my-list').querySelector(`.note-row[data-id="${CSS.escape(id)}"] .note`)?.focus();
  scheduleOrderSave();
}

// The open folder shows only some notes: their new order fills the places they had
// in the full list, so notes of other folders keep their positions.
function applyVisibleOrder(ids) {
  const byId = new Map((state.myNotes || []).map((n) => [n.id, n]));
  const shown = new Set(ids);
  const queue = ids.map((id) => byId.get(id)).filter(Boolean);
  state.myNotes = (state.myNotes || []).map((n) => (shown.has(n.id) ? queue.shift() : n));
}

let orderTimer = null;

function scheduleOrderSave() {
  clearTimeout(orderTimer);
  orderTimer = setTimeout(saveOrder, 700);
}

function saveOrder() {
  orderTimer = null;
  const ids = (state.myNotes || []).map((n) => n.id);
  if (ids.length) change('reorderNotes', { ids });
}

function startDrag(event, row) {
  if (state.busy) return;
  if (event.cancelable) event.preventDefault();
  const list = $('my-list');
  const pinned = row.classList.contains('pinned');
  const grid = isGrid();
  const startOrder = visibleNotes().map((n) => n.id);
  let lastY = event.clientY;
  let lastX = event.clientX;
  let moved = false;
  let dropFolder = null; // the folder tab under the pointer, if any
  let dropBefore = undefined; // the row the note will go in front of (null = end of its group)
  let scrollTimer = null;

  // Only a small label with the note's title follows the pointer; the note itself stays where it is.
  const ghost = el('div', 'drag-ghost', row.querySelector('.note-title')?.textContent || '');
  ghost.style.left = `${lastX}px`;
  ghost.style.top = `${lastY}px`;
  const line = el('div', 'drop-line');
  line.hidden = true;
  row.classList.add('dragging');
  document.body.classList.add('is-dragging');
  document.body.append(ghost, line);
  // A finger must not scroll the page or open a menu while it drags.
  const block = (e) => { if (e.cancelable) e.preventDefault(); };
  window.addEventListener('touchmove', block, { passive: false });
  window.addEventListener('contextmenu', block);

  // Rows of the same group (pinned / not pinned) that the note can move between, in order.
  const peers = () => visibleNotes().filter((n) => Boolean(n.pinned) === pinned)
    .map((n) => rowOf(n.id)).filter(Boolean);

  function folderUnder() {
    const nav = $('folder-tabs').getBoundingClientRect();
    if (lastX < nav.left || lastX > nav.right) return null;
    return Array.from($('folder-tabs').querySelectorAll('.folder-tab')).find((tab) => {
      const box = tab.getBoundingClientRect();
      return lastX >= box.left && lastX <= box.right && lastY >= box.top - 4 && lastY <= box.bottom + 4;
    }) || null;
  }

  function setDropFolder(tab) {
    if (tab === dropFolder) return;
    if (dropFolder) dropFolder.classList.remove('drop-target');
    dropFolder = tab;
    if (dropFolder) dropFolder.classList.add('drop-target');
    ghost.classList.toggle('over-folder', Boolean(dropFolder));
  }

  function update() {
    ghost.style.left = `${lastX}px`;
    ghost.style.top = `${lastY}px`;
    setDropFolder(folderUnder());
    if (dropFolder || lastY < stickyBottom() || state.sort) {
      line.hidden = true; // a sorted view only lets notes go to folders
      dropBefore = undefined;
      return;
    }
    const rows = peers();
    if (grid) { updateGrid(rows); return; }
    // The note goes in front of the first row whose middle is below the pointer.
    let before = null;
    for (const other of rows) {
      const box = other.getBoundingClientRect();
      if (lastY < box.top + box.height / 2) { before = other; break; }
    }
    dropBefore = before;
    const last = rows[rows.length - 1];
    const ref = before || last;
    if (!ref) { line.hidden = true; return; }
    const box = ref.querySelector('.note').getBoundingClientRect();
    const y = before ? box.top - 6 : box.bottom + 6;
    line.hidden = false;
    line.style.left = `${box.left}px`;
    line.style.width = `${box.width}px`;
    line.style.top = `${y - 1}px`;
  }

  // Grid: the card under the pointer (or the nearest one); its upper half = in front of it.
  function updateGrid(rows) {
    let best = null;
    let bestDist = Infinity;
    rows.forEach((other) => {
      const box = other.querySelector('.note').getBoundingClientRect();
      const dx = Math.max(box.left - lastX, 0, lastX - box.right);
      const dy = Math.max(box.top - lastY, 0, lastY - box.bottom);
      const dist = dx * 3 + dy;
      if (dist < bestDist) { bestDist = dist; best = other; }
    });
    if (!best) { line.hidden = true; dropBefore = undefined; return; }
    const box = best.querySelector('.note').getBoundingClientRect();
    const upper = lastY < box.top + box.height / 2;
    dropBefore = upper ? best : (rows[rows.indexOf(best) + 1] || null);
    line.hidden = false;
    line.style.left = `${box.left}px`;
    line.style.width = `${box.width}px`;
    line.style.top = `${(upper ? box.top - 6 : box.bottom + 6) - 1}px`;
  }

  // Scroll the page while the pointer is near the top or bottom edge,
  // and the folder list while it is near the list's left or right end.
  function autoScroll() {
    const edge = 60;
    const top = stickyBottom();
    let dy = 0;
    if (lastY > top && lastY < top + edge) dy = -12;
    else if (lastY > window.innerHeight - edge) dy = 12;
    const nav = $('folder-tabs');
    const box = nav.getBoundingClientRect();
    if (lastY >= box.top && lastY <= box.bottom) {
      if (lastX < box.left + 40) nav.scrollLeft -= 8;
      else if (lastX > box.right - 40) nav.scrollLeft += 8;
    }
    if (dy && moved) window.scrollBy(0, dy);
    if (moved) update();
    scrollTimer = requestAnimationFrame(autoScroll);
  }
  scrollTimer = requestAnimationFrame(autoScroll);

  function onMove(e) {
    if (e.pointerId !== event.pointerId) return;
    lastY = e.clientY;
    lastX = e.clientX;
    if (!moved && Math.hypot(lastX - event.clientX, lastY - event.clientY) > 4) moved = true;
    if (moved) update();
  }

  function onEnd(e) {
    if (e.pointerId !== event.pointerId) return;
    cancelAnimationFrame(scrollTimer);
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onEnd);
    window.removeEventListener('pointercancel', onEnd);
    window.removeEventListener('touchmove', block);
    window.removeEventListener('contextmenu', block);
    ghost.remove();
    line.remove();
    row.classList.remove('dragging');
    document.body.classList.remove('is-dragging');
    const dropped = e.type === 'pointerup' && moved;
    const target = dropped ? dropFolder : null;
    setDropFolder(null);
    if (target) {
      moveToFolder(row.dataset.id, target.dataset.folder);
      return;
    }
    if (!dropped || dropBefore === undefined || dropBefore === row) return;
    const id = row.dataset.id;
    const order = startOrder.filter((x) => x !== id);
    if (dropBefore) order.splice(order.indexOf(dropBefore.dataset.id), 0, id);
    else {
      // The end of its group: after the last note of the same group.
      const group = peers().map((r) => r.dataset.id).filter((x) => x !== id);
      const last = group[group.length - 1];
      order.splice(last ? order.indexOf(last) + 1 : (pinned ? 0 : order.length), 0, id);
    }
    if (order.join() === startOrder.join()) return;
    applyVisibleOrder(order);
    renderMyNotes();
    scheduleOrderSave();
  }

  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onEnd);
  window.addEventListener('pointercancel', onEnd);
}

// Opens «Мої нотатки»: what is on the device at once, then the latest from the server.
function loadMyNotes() {
  renderMyNotes();
  if (Date.now() - refreshedAt > REFRESH_GAP_MS) refreshHome();
}

// ---------- Editor ----------

// The form has no folder or visibility fields: a new note is private and goes into the open
// folder; an edited note keeps its own (they change with the eye button and by dragging).
let editorFolderId = '';
let editorVisibility = 'private';
let editorBase = ''; // updated_at of the note when its editing started

let richEditor = null;

function bodyEditor() {
  if (!richEditor) {
    richEditor = createRichEditor($('note-body'), {
      labelId: 'note-body-label',
      onInput: updateCounter,
      onHistory: openVersions,
      palette: { get: () => ownColors('text'), add: (hex) => addOwnColor('text', hex) },
    });
  }
  return richEditor;
}

function updateCounter() {
  const length = bodyEditor().getValue().length;
  $('note-body-count').textContent = length > BODY_MAX * 0.8 ? `${length} / ${BODY_MAX}` : '';
}

function openEditor(note = null, statusText = '') {
  state.editingId = note?.id || null;
  $('editor-heading').textContent = state.editingId ? 'Редагування нотатки' : 'Нова нотатка';
  $('note-title').value = note?.title || '';
  bodyEditor().setValue(note?.body || '');
  bodyEditor().setHistoryEnabled(Boolean(state.editingId));
  editorFolderId = note ? (note.folder_id || '') : state.folderId;
  editorVisibility = note?.visibility === 'public' ? 'public' : 'private';
  editorBase = note?.updated_at || '';
  $('note-editor').dataset.initial = JSON.stringify(editorValues());
  setStatus($('editor-status'), statusText, statusText ? 'warn' : '');
  updateCounter();
  $('btn-new-note').hidden = true;
  const row = state.editingId && rowOf(state.editingId);
  if (row && !isGrid()) {
    // Edit in place: the form takes the note's spot and the page stays where it was.
    const top = row.getBoundingClientRect().top;
    placeEditor();
    $('note-editor').hidden = false;
    window.scrollBy(0, $('note-editor').getBoundingClientRect().top - top);
  } else {
    placeEditor();
    $('note-editor').hidden = false;
    $('note-editor').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  $('note-title').focus({ preventScroll: true });
}

function rowOf(id) {
  return [...$('my-list').querySelectorAll('.note-row')].find((r) => r.dataset.id === id) || null;
}

// The editor form stands in place of the note being edited (that note is hidden meanwhile);
// a new note is written at the top of the list.
function placeEditor() {
  const form = $('note-editor');
  $('my-list').querySelectorAll('.note-row.editing').forEach((r) => r.classList.remove('editing'));
  const row = state.editingId && rowOf(state.editingId);
  if (row && isGrid()) {
    // Grid columns are narrow: the form opens above the grid, the note is hidden meanwhile.
    row.classList.add('editing');
    if ($('my-bar').nextElementSibling !== form) $('my-bar').after(form);
  } else if (row) {
    row.classList.add('editing');
    if (row.previousElementSibling !== form) row.before(form);
  } else if ($('my-bar').nextElementSibling !== form) {
    $('my-bar').after(form);
  }
}

function closeEditor() {
  state.editingId = null;
  $('note-editor').hidden = true;
  $('btn-new-note').hidden = false;
  placeEditor();
}

function editorValues() {
  return {
    id: state.editingId,
    title: $('note-title').value,
    body: bodyEditor().getValue(),
    visibility: currentEditorVisibility(),
    folder_id: editorFolderId,
  };
}

// The eye button may change an open note's visibility; saving keeps the latest one.
function currentEditorVisibility() {
  const note = state.editingId && (state.myNotes || []).find((n) => n.id === state.editingId);
  return note ? note.visibility : editorVisibility;
}

function isEditorDirty() {
  return !$('note-editor').hidden && JSON.stringify(editorValues()) !== $('note-editor').dataset.initial;
}

// A double click outside the open editor saves the note and closes the form
// (only closes it when nothing changed). Dialogs, menus and the game are left alone.
function editorOutsideDblclick(event) {
  const form = $('note-editor');
  if (form.hidden || state.busy || !(event.target instanceof Element)) return;
  if (event.target.closest('#note-editor, dialog, .tb-menu, .bucket-game, .rain-layer, .topbar')) return;
  event.preventDefault();
  event.stopPropagation();
  window.getSelection()?.removeAllRanges();
  if (isEditorDirty()) submitEditor(event);
  else closeEditor();
}

function cancelEditor() {
  if (isEditorDirty() && !confirm('Скасувати зміни? Незбережений текст буде втрачено.')) return;
  closeEditor();
}

// Shows the saved note at once; the server gets it in the background.
function submitEditor(event) {
  event.preventDefault();
  if (state.busy || $('note-editor').hidden) return;
  const values = editorValues();
  const title = values.title.trim();
  const body = values.body.trim();
  const status = $('editor-status');

  if (!title && !body) return setStatus(status, 'Додай заголовок або текст.', 'error');
  if (title.length > 200) return setStatus(status, 'Заголовок довший за 200 символів.', 'error');
  if (body.length > BODY_MAX) return setStatus(status, `Текст довший за ${BODY_MAX} символів.`, 'error');

  const notes = state.myNotes || [];
  const index = values.id ? notes.findIndex((n) => n.id === values.id) : -1;
  const content = { title, body, visibility: values.visibility };
  if (index === -1) {
    // A new note goes to the top of the unpinned notes.
    const note = {
      ...content, id: crypto.randomUUID(), pinned: false, folder_id: values.folder_id, deadline: '', color: '',
      created_at: new Date().toISOString(), updated_at: '',
    };
    state.myNotes = placeNote(notes, note);
    change('saveNote', { ...content, new_id: note.id, folder_id: note.folder_id }, { keep: true });
  } else {
    // An edited note keeps its place.
    state.myNotes = [...notes];
    state.myNotes[index] = { ...notes[index], ...content };
    change('saveNote', { ...content, id: values.id, base_updated_at: editorBase }, { keep: true });
  }
  sessionStorage.removeItem(DRAFT_KEY);
  closeEditor();
  renderMyNotes();
}

// Before a forced sign-in: the text in the open editor must not be lost.
function keepDraft() {
  if (!state.user || !isEditorDirty()) return;
  sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ ...editorValues(), owner: state.user.id }));
}

function restoreDraft() {
  const raw = sessionStorage.getItem(DRAFT_KEY);
  if (!raw) return;
  sessionStorage.removeItem(DRAFT_KEY);
  try {
    const draft = JSON.parse(raw);
    if (draft.owner !== state.user.id) return; // someone else signed in
    if (state.tab !== 'my') selectTab('my');
    openEditor(draft, 'Відновлено незбережену нотатку. Натисни «Зберегти».');
    $('note-editor').dataset.initial = '';
  } catch (err) {
    // A broken draft is simply dropped.
  }
}

function removeNote(note) {
  const name = note.title ? `«${note.title}»` : 'цю нотатку';
  if (!confirm(`Видалити ${name}?`)) return;
  state.myNotes = (state.myNotes || []).filter((n) => n.id !== note.id);
  if (state.editingId === note.id) closeEditor();
  renderMyNotes();
  change('deleteNote', { id: note.id });
}

// ---------- Version history ----------

let versions = [];
let versionIndex = -1;

async function openVersions() {
  const id = state.editingId;
  if (!id) return;
  versions = [];
  versionIndex = -1;
  $('versions-list').replaceChildren();
  $('versions-preview').replaceChildren();
  $('btn-versions-restore').disabled = true;
  setStatus($('versions-status'), '');
  $('versions-list').replaceChildren(lineLoader());
  $('versions-dialog').showModal();
  try {
    const list = await listNoteVersions(id);
    if (state.editingId !== id || !$('versions-dialog').open) return;
    versions = list;
    setStatus($('versions-status'), list.length ? '' :
      'Попередніх версій ще немає. Вони з’являються, коли ти змінюєш і зберігаєш нотатку.');
    $('versions-list').replaceChildren(...list.map((v, i) => {
      const item = el('button', 'version-item');
      item.type = 'button';
      item.append(el('span', 'version-date', formatDate(v.created_at) || 'Без дати'),
        el('span', 'version-title muted', v.title || 'Без назви'));
      item.addEventListener('click', () => showVersion(i));
      return item;
    }));
    if (list.length) showVersion(0);
  } catch (err) {
    if (handleSessionError(err)) { $('versions-dialog').close(); return; }
    setStatus($('versions-status'), errorText(err), 'error');
  }
}

function showVersion(index) {
  versionIndex = index;
  const v = versions[index];
  $('versions-list').querySelectorAll('.version-item').forEach((item, i) => {
    item.classList.toggle('active', i === index);
    item.setAttribute('aria-pressed', String(i === index));
  });
  const preview = el('div', 'version-body');
  preview.append(el('h3', 'note-title', v.title || 'Без назви'));
  if (v.body) preview.append(renderRich(v.body, {}));
  $('versions-preview').replaceChildren(preview);
  $('btn-versions-restore').disabled = false;
}

// Puts the chosen version into the editor; it is saved only with «Зберегти».
function restoreVersion() {
  const v = versions[versionIndex];
  if (!v) return;
  $('note-title').value = v.title;
  bodyEditor().setValue(v.body);
  bodyEditor().setHistoryEnabled(Boolean(state.editingId));
  updateCounter();
  $('versions-dialog').close();
  setStatus($('editor-status'), 'Версію відновлено в редакторі. Натисни «Зберегти», щоб її залишити.', 'warn');
}

// ---------- Start ----------

function bindEvents() {
  initOutbox({
    senders: {
      saveNote,
      deleteNote: (p) => deleteNote(p.id),
      setNotePinned: (p) => setNotePinned(p.id, p.pinned),
      setNoteDeadline: (p) => setNoteDeadline(p.id, p.deadline, p.start),
      setNoteColor: (p) => setNoteColor(p.id, p.color),
      moveNote: (p) => moveNote(p.id, p.folder_id),
      reorderNotes: (p) => reorderNotes(p.ids),
      savePalettes,
      saveView: (p) => saveView(p.view),
      saveFolder,
      deleteFolder: (p) => deleteFolder(p.id),
      reorderFolders: (p) => reorderFolders(p.ids),
      setGeneralFolderName: (p) => setGeneralFolderName(p.name),
    },
    onSaved: onChangeSaved,
    onRejected: onChangeRejected,
    onSessionError: handleSessionError,
    onState: onOutboxState,
  });
  // Signed out or in as someone else in another tab: start over with that session.
  window.addEventListener('storage', (event) => {
    if (event.key === 'tn_session') location.reload();
  });
  initScrollbar();
  initTeamPhoto(document.body, { avatar: (member) => avatar(member), hrefOf: (member) => routeHash('team', member.id || member.email) });
  initBucket({
    listScores, submitScore, onSessionError: handleSessionError, errorText,
    viewerId: () => (state.user ? state.user.id : ''),
  });
  initFeedback({
    api: { sendFeedback, listFeedback, setFeedbackStatus, getFeedbackFile, deleteFeedback },
    isAdmin: () => Boolean(state.user && state.user.role === 'admin'),
    onSessionError: handleSessionError,
    errorText,
  });
  initMargins({
    viewerId: () => (state.user ? state.user.id : ''),
    onSessionError: handleSessionError,
    errorText,
    setStatus: (text, kind) => setStatus($(state.tab === 'my' ? 'my-status' : 'profile-status'), text, kind),
  });
  $('btn-other-account').addEventListener('click', handleSignOut);
  $('btn-retry').addEventListener('click', loadHome);

  document.querySelectorAll('#main-tabs .tab[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => selectTab(btn.dataset.tab));
  });
  $('btn-theme').addEventListener('click', toggleTheme);
  $('btn-new-folder').addEventListener('click', () => openFolderDialog(null, true));
  $('btn-new-folder').replaceChildren(icon('folderPlus'));
  $('btn-delete-folder').replaceChildren(icon('trash'), el('span', '', 'Видалити'));
  $('btn-signout-profile').addEventListener('click', () => {
    if (state.busy) return;
    $('profile-dialog').close();
    handleSignOut();
  });
  $('btn-versions-close').addEventListener('click', () => $('versions-dialog').close());
  $('btn-versions-restore').addEventListener('click', restoreVersion);
  $('folder-form').addEventListener('submit', submitFolder);
  $('btn-cancel-folder').addEventListener('click', () => { if (!state.busy) $('folder-dialog').close(); });
  $('btn-delete-folder').addEventListener('click', removeFolder);
  $('folder-dialog').addEventListener('cancel', (event) => { if (state.busy) event.preventDefault(); });
  $('folder-tabs').addEventListener('wheel', folderWheel, { passive: false });
  $('profile-folders').addEventListener('wheel', folderWheel, { passive: false });
  if ('ResizeObserver' in window) {
    const observer = new ResizeObserver(updateStickyHeights);
    observer.observe($('topbar'));
    observer.observe($('my-bar'));
  }
  window.addEventListener('resize', updateStickyHeights);
  window.addEventListener('hashchange', () => {
    const route = routeFromHash();
    if (state.user && !sameRoute(route)) openRoute(route);
  });

  $('btn-new-note').addEventListener('click', () => openEditor());
  // Tab in the title goes straight to the text of the note (not to the toolbar buttons).
  $('note-title').addEventListener('keydown', (event) => {
    if (event.key !== 'Tab' || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    bodyEditor().focus();
  });
  document.querySelectorAll('.sort-btn').forEach((btn) => btn.addEventListener('click', toggleSortMenu));
  document.querySelectorAll('.view-list-btn').forEach((btn) => {
    btn.replaceChildren(icon('rows'));
    btn.addEventListener('click', () => setView('list'));
  });
  document.querySelectorAll('.view-grid-btn').forEach((btn) => {
    btn.replaceChildren(icon('grid'));
    btn.addEventListener('click', () => setView('grid'));
  });
  renderViewTools();
  document.body.classList.toggle('notes-grid', isGrid());
  phoneQuery.addEventListener('change', () => {
    applyViewWidth();
    renderShownNotes();
  });
  window.addEventListener('resize', () => {
    clearTimeout(gridTimer);
    gridTimer = setTimeout(relayoutGrid, 150);
  });
  $('user-name').addEventListener('click', openProfileDialog);
  $('btn-avatar-upload').addEventListener('click', () => $('avatar-file').click());
  $('btn-avatar-reset').addEventListener('click', () => {
    avatarDraft = '';
    renderAvatarPreview();
  });
  $('avatar-file').addEventListener('change', chooseAvatar);
  $('profile-form').addEventListener('submit', submitProfile);
  $('btn-cancel-profile').addEventListener('click', closeProfileDialog);
  $('profile-bio').addEventListener('input', updateBioCounter);
  $('profile-dialog').addEventListener('cancel', (event) => {
    event.preventDefault(); // Esc: same checks as the Cancel button
    closeProfileDialog();
  });
  $('btn-cancel-note').addEventListener('click', cancelEditor);
  $('note-editor').addEventListener('submit', submitEditor);
  document.addEventListener('dblclick', editorOutsideDblclick, true);
  $('note-editor').addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') submitEditor(event);
  });
  window.addEventListener('beforeunload', (event) => {
    if (isEditorDirty() || (state.user && hasPending())) event.preventDefault();
  });
}

function start() {
  renderThemeButton();
  if (!isApiConfigured()) {
    showError('API ще не підключено: вкажи API_URL у js/config.js.');
    return;
  }
  bindEvents();
  const copy = getSession() && loadCache();
  if (copy) showHome(copy, false);
  else if (getSession() || getIdToken()) loadHome();
  else showSignIn();
}

start();
