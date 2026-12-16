// UI: sections, rendering, events. User text is inserted via textContent only.
import {
  me, listMyNotes, saveNote, deleteNote, setNotePinned, reorderNotes, moveNote,
  listFolders, saveFolder, deleteFolder, listTeam, getProfile, updateProfile,
  ApiError,
} from './api.js';
import { renderRich, toggleTodo } from './rich.js';
import { createRichEditor } from './editor.js';
import { initAuth, renderSignInButton, promptOneTap, getIdToken, getTokenProfile, signOut } from './auth.js';
import { isApiConfigured } from './config.js';

const $ = (id) => document.getElementById(id);
const SCREENS = ['loading', 'signin', 'forbidden', 'error', 'home'];
const TABS = ['my', 'team'];
const BODY_MAX = 10000;
const DRAFT_KEY = 'tn_note_draft'; // unsaved note kept across a forced re-sign-in
const THEME_KEY = 'tn_theme'; // 'light' (default) or 'dark'
const FOLDER_KEY = 'tn_folder'; // the folder open in «Мої нотатки» ('' = all notes)

const state = {
  user: null,
  tab: 'my',
  myNotes: null, // null = not loaded yet
  folders: null, // own folders [{ id, name }], null = not loaded yet
  folderId: storedFolderId(), // '' = all notes, else the open folder
  team: null,
  profileEmail: null, // set when a profile is open in the Team tab
  profile: null, // { user, notes } of the open profile
  editingId: null, // null = new note
  expanded: new Set(), // ids of long notes opened with «Показати повністю»
  busy: false,
};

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
  requestAnimationFrame(updateStickyHeights);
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

function showSignIn(message = '') {
  state.user = null;
  setUserBox(null);
  $('signin-message').textContent = message;
  $('signin-message').dataset.kind = message ? 'warn' : '';
  showScreen('signin');
  promptOneTap();
}

function showError(message) {
  $('error-message').textContent = message;
  showScreen('error');
}

function showForbidden() {
  state.user = null;
  setUserBox(null);
  $('forbidden-email').textContent = getTokenProfile()?.email || 'невідома адреса';
  showScreen('forbidden');
}

function showHome(user) {
  state.user = user;
  state.myNotes = null;
  state.folders = null;
  state.team = null;
  setUserBox(user);
  $('welcome-title').textContent = `Привіт, ${user.name}!`;
  showScreen('home');
  closeEditor();
  openRoute(routeFromHash());
  restoreDraft();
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
  if (code === 'NOT_FOUND') return 'Нотатку не знайдено: можливо, її вже видалено. Оновіть список.';
  if (code === 'VALIDATION') return 'Сервер не прийняв дані. Перевірте заголовок і текст.';
  if (err.message === 'Network error') return 'Немає зв’язку з сервером. Перевірте інтернет і спробуйте ще раз.';
  return 'Сервер не зміг обробити запит. Спробуйте ще раз за хвилину.';
}

// Session problems leave the home screen; everything else is shown next to the action.
// Returns true when the error was handled by switching the screen.
function handleSessionError(err) {
  const code = errorCode(err);
  if (code === 'UNAUTHENTICATED') {
    showSignIn('Сесія завершилась. Увійдіть ще раз.');
    return true;
  }
  if (code === 'FORBIDDEN') {
    showForbidden();
    return true;
  }
  return false;
}

// After sign-in: ask the backend who we are and pick the screen.
async function loadMe() {
  showScreen('loading');
  try {
    showHome(await me());
  } catch (err) {
    if (handleSessionError(err)) return;
    if (err.message === 'Network error') {
      return showError('Немає зв’язку з сервером. Перевірте інтернет і спробуйте ще раз.');
    }
    showError('Сервер не зміг обробити запит. Спробуйте ще раз за хвилину.');
  }
}

function handleSignOut() {
  signOut();
  sessionStorage.removeItem(DRAFT_KEY);
  showSignIn();
}

// ---------- Tabs ----------

// Routes: #my, #team, #team/<email> (a member's profile). Old #feed links open #my.
function routeFromHash() {
  const [name, ...rest] = location.hash.replace('#', '').split('/');
  if (!TABS.includes(name)) return { tab: 'my', email: null };
  let email = null;
  if (name === 'team' && rest.length) {
    try {
      email = decodeURIComponent(rest.join('/')).trim().toLowerCase() || null;
    } catch (err) {
      email = null;
    }
  }
  return { tab: name, email };
}

function routeHash(tab, email) {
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
  document.querySelectorAll('#main-tabs .tab').forEach((btn) => {
    const active = btn.dataset.tab === name;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-current', active ? 'page' : 'false');
  });
  TABS.forEach((t) => { $(`tab-${t}`).hidden = t !== name; });
  requestAnimationFrame(updateStickyHeights);
  const hash = routeHash(name, state.profileEmail);
  if (location.hash !== hash) history.replaceState(null, '', hash);
  if (name === 'my') loadMyNotes();
  else if (state.profileEmail) openProfile(state.profileEmail);
  else showTeamList();
}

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

function noteMeta(note, prefix) {
  const parts = [];
  if (prefix) parts.push(prefix);
  parts.push(formatDate(note.created_at));
  if (note.updated_at && note.updated_at !== note.created_at) {
    parts.push(`змінено ${formatDate(note.updated_at)}`);
  }
  return el('p', 'note-meta muted', parts.filter(Boolean).join(' · '));
}

function renderMyNote(note) {
  const card = el('article', `card note note-mine${note.pinned ? ' pinned' : ''}`);
  card.dataset.id = note.id;
  card.append(dragHandle(note, card));
  const head = el('div', 'note-head');
  head.append(el('h3', 'note-title', note.title || 'Без назви'));
  const isPublic = note.visibility === 'public';
  head.append(el('span', `badge ${isPublic ? 'badge-public' : 'badge-private'}`,
    isPublic ? 'Публічна' : 'Прихована'), pinButton(note));
  // In «Усі нотатки» a note in a folder shows the folder's name.
  const folder = !state.folderId && folderOf(note);
  card.append(head, noteMeta(note, folder ? `📁 ${folder.name}` : ''),
    noteBody(note, (index, checked) => toggleCheck(note.id, index, checked)));

  const actions = el('div', 'actions');
  const edit = el('button', 'btn btn-ghost btn-small', 'Редагувати');
  edit.type = 'button';
  edit.addEventListener('click', () => openEditor(note));
  const del = el('button', 'btn btn-danger btn-small', 'Видалити');
  del.type = 'button';
  del.addEventListener('click', () => removeNote(note, card));
  actions.append(edit, del);
  card.append(actions);
  return card;
}

// Notes on a profile page: always public, author is the profile owner.
function renderProfileNote(note) {
  const card = el('article', 'card note');
  const head = el('div', 'note-head');
  head.append(el('h3', 'note-title', note.title || 'Без назви'));
  card.append(head, noteMeta(note), noteBody(note));
  return card;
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

function roleText(role) {
  return role === 'admin' ? 'Адміністратор' : 'Учасник';
}

const dayFormat = new Intl.DateTimeFormat('uk-UA', { dateStyle: 'long' });

function renderMember(member) {
  // Your own entry is not a link: your profile opens from your name in the top bar.
  const card = el(member.me ? 'div' : 'a', `card member${member.me ? ' member-self' : ''}`);
  if (!member.me) card.href = routeHash('team', member.email);
  const text = el('div', 'member-text');
  const name = el('p', 'member-name', member.name);
  text.append(name);
  const meta = [member.position || roleText(member.role), `нотаток: ${member.public_notes}`];
  if (member.me) meta.unshift('Це ви');
  text.append(el('p', 'member-meta muted', meta.join(' · ')));
  card.append(avatar(member), text);
  return card;
}

function renderTeam() {
  const list = $('team-list');
  list.replaceChildren(...(state.team || []).map(renderMember));
  if (state.team && state.team.length === 0) {
    list.append(el('p', 'empty muted', 'У команді поки нікого немає.'));
  }
}

function showTeamList() {
  $('team-list-view').hidden = false;
  $('profile-view').hidden = true;
  if (state.team) renderTeam();
  loadTeam();
}

async function loadTeam() {
  const status = $('team-status');
  setStatus(status, 'Завантаження…');
  try {
    const team = await listTeam();
    if (state.tab !== 'team' || state.profileEmail) return; // user moved on
    state.team = team;
    setStatus(status, '');
    renderTeam();
  } catch (err) {
    if (handleSessionError(err)) return;
    setStatus(status, errorText(err), 'error');
  }
}

function renderProfile(user, notes) {
  const card = el('div', 'profile');
  const text = el('div', 'profile-text');
  const name = el('h2', 'profile-name', user.name);
  if (user.me) name.append(el('span', 'badge badge-mine', 'Це ви'));
  text.append(name);
  if (user.position) text.append(el('p', 'profile-position', user.position));

  const facts = el('ul', 'profile-facts muted');
  const mail = el('a', '', user.email);
  mail.href = `mailto:${user.email}`;
  const mailItem = el('li');
  mailItem.append(mail);
  facts.append(mailItem, el('li', '', roleText(user.role)));
  const joined = new Date(user.joined_at);
  if (user.joined_at && !Number.isNaN(joined.getTime())) {
    facts.append(el('li', '', `У команді з ${dayFormat.format(joined)}`));
  }
  facts.append(el('li', '', `Публічні нотатки: ${user.public_notes}`));
  text.append(facts);
  if (user.bio) text.append(el('p', 'profile-bio', user.bio));
  if (user.me) {
    text.append(el('p', 'profile-hint muted',
      'Так ваш профіль бачать колеги. Змінити його можна, натиснувши своє ім’я вгорі.'));
  }
  card.append(avatar(user, 'large'), text);
  $('profile-card').replaceChildren(card);

  $('profile-notes-heading').hidden = false;
  const list = $('profile-notes');
  list.replaceChildren(...notes.map(renderProfileNote));
  if (notes.length === 0) {
    list.append(el('p', 'empty muted', user.me
      ? 'У вас поки немає публічних нотаток.'
      : 'Тут поки немає публічних нотаток.'));
  }
  updateClamps(list);
}

async function openProfile(email) {
  $('team-list-view').hidden = true;
  $('profile-view').hidden = false;
  $('profile-card').replaceChildren();
  $('profile-notes').replaceChildren();
  $('profile-notes-heading').hidden = true;
  const status = $('profile-status');

  // Show what we already know while the full profile loads.
  const known = (state.team || []).find((m) => m.email === email);
  if (known) {
    $('profile-card').replaceChildren(el('h2', 'profile-name', known.name));
  }
  setStatus(status, 'Завантаження…');
  try {
    const profile = await getProfile(email);
    if (state.profileEmail !== email) return; // user opened something else
    setStatus(status, '');
    state.profile = profile;
    renderProfile(profile.user, profile.notes);
  } catch (err) {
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

function profileFormValues() {
  return {
    name: $('profile-name').value,
    position: $('profile-position').value,
    bio: $('profile-bio').value,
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
    return setStatus(status, 'Оберіть фото у форматі JPG, PNG або WebP.', 'error');
  }
  if (file.size > AVATAR_FILE_MAX) return setStatus(status, 'Файл завеликий (більше 15 МБ).', 'error');
  try {
    avatarDraft = await photoToAvatar(file);
    setStatus(status, 'Фото вибрано. Натисніть «Зберегти».', 'warn');
    renderAvatarPreview();
  } catch (err) {
    setStatus(status, 'Не вдалося прочитати це фото. Спробуйте інше.', 'error');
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
  $('profile-position').value = user.position || '';
  $('profile-bio').value = user.bio || '';
  $('profile-readonly').textContent = `${user.email} · ${roleText(user.role)}`;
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
  const position = values.position.trim().replace(/\s+/g, ' ');
  const bio = values.bio.trim();
  const status = $('profile-form-status');

  if (!name) return setStatus(status, 'Вкажіть ім’я.', 'error');
  if (name.length > 100) return setStatus(status, 'Ім’я довше за 100 символів.', 'error');
  if (position.length > 100) return setStatus(status, 'Посада довша за 100 символів.', 'error');
  if (bio.length > PROFILE_BIO_MAX) {
    return setStatus(status, `«Про себе» довше за ${PROFILE_BIO_MAX} символів.`, 'error');
  }

  setProfileFormBusy(true);
  setStatus(status, 'Зберігаю…');
  try {
    const payload = { name, position, bio };
    if (values.avatar !== undefined) payload.avatar = values.avatar;
    const user = await updateProfile(payload);
    setProfileFormBusy(false);
    $('profile-dialog').close();
    state.user = {
      ...state.user, name: user.name, position: user.position, bio: user.bio, avatar: user.avatar,
    };
    setUserBox(state.user);
    $('welcome-title').textContent = `Привіт, ${user.name}!`;
    state.team = null;
    if (state.profile && state.profileEmail === user.email) {
      state.profile = { ...state.profile, user };
      renderProfile(user, state.profile.notes);
    }
    if (state.tab === 'team' && !state.profileEmail) showTeamList();
    setStatus($(state.profileEmail ? 'profile-status' : `${state.tab}-status`), 'Профіль збережено.', 'ok');
  } catch (err) {
    setProfileFormBusy(false);
    if (handleSessionError(err)) {
      $('profile-dialog').close();
      return;
    }
    const text = errorCode(err) === 'VALIDATION'
      ? 'Сервер не прийняв дані. Перевірте довжину полів.'
      : errorText(err);
    setStatus(status, text, 'error');
  }
}

// Notes of the open folder ('' = all notes), in the author's order.
function visibleNotes() {
  const notes = state.myNotes || [];
  return state.folderId ? notes.filter((n) => n.folder_id === state.folderId) : notes;
}

function renderMyNotes() {
  const list = $('my-list');
  const notes = visibleNotes();
  list.replaceChildren(...notes.map(renderMyNote));
  if (state.myNotes && notes.length === 0) {
    list.append(el('p', 'empty muted', state.folderId
      ? 'У цій папці поки порожньо. Створіть нотатку або перетягніть сюди наявну за ⋮⋮.'
      : 'Тут поки порожньо. Створіть першу нотатку.'));
  }
  updateClamps(list);
  renderFolders();
}

// ---------- Folders ----------

function folderOf(note) {
  return note.folder_id ? (state.folders || []).find((f) => f.id === note.folder_id) || null : null;
}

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
  tab.title = id ? `Папка «${name}»` : 'Усі нотатки. Перетягніть сюди нотатку, щоб вийняти її з папки';
  tab.append(el('span', 'folder-name', name));
  if (state.myNotes) tab.append(el('span', 'count', String(count)));
  tab.addEventListener('click', () => setFolder(id));
  return tab;
}

function renderFolders() {
  const nav = $('folder-tabs');
  const notes = state.myNotes || [];
  const tabs = [folderTab('', 'Усі нотатки', notes.length)];
  (state.folders || []).forEach((folder) => {
    tabs.push(folderTab(folder.id, folder.name, notes.filter((n) => n.folder_id === folder.id).length));
    if (state.folderId === folder.id) {
      const edit = el('button', 'folder-edit', '✎');
      edit.type = 'button';
      edit.title = 'Перейменувати або видалити папку';
      edit.setAttribute('aria-label', `Змінити папку «${folder.name}»`);
      edit.addEventListener('click', () => openFolderDialog(folder));
      tabs.push(edit);
    }
  });
  const scroll = nav.scrollLeft;
  nav.replaceChildren(...tabs);
  nav.scrollLeft = scroll;
  renderFolderSelect();
}

// Folder picker in the note editor.
function renderFolderSelect(value) {
  const select = $('note-folder');
  const current = value !== undefined ? value : select.value;
  const options = [el('option', '', 'Без папки')];
  options[0].value = '';
  (state.folders || []).forEach((folder) => {
    const option = el('option', '', folder.name);
    option.value = folder.id;
    options.push(option);
  });
  select.replaceChildren(...options);
  select.value = (state.folders || []).some((f) => f.id === current) ? current : '';
}

// A vertical mouse wheel scrolls the folder list sideways.
function folderWheel(event) {
  const nav = $('folder-tabs');
  if (nav.scrollWidth <= nav.clientWidth || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
  const max = nav.scrollWidth - nav.clientWidth;
  // At the end of the strip the wheel scrolls the page as usual.
  if ((event.deltaY < 0 && nav.scrollLeft <= 0) || (event.deltaY > 0 && nav.scrollLeft >= max - 1)) return;
  event.preventDefault();
  nav.scrollLeft += event.deltaY;
}

let folderEditing = null; // the folder open in the dialog, null = a new folder

function openFolderDialog(folder = null) {
  folderEditing = folder;
  $('folder-dialog-heading').textContent = folder ? 'Папка' : 'Нова папка';
  $('folder-name').value = folder ? folder.name : '';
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

async function submitFolder(event) {
  event.preventDefault();
  if (state.busy) return;
  const name = $('folder-name').value.trim().replace(/\s+/g, ' ');
  const status = $('folder-form-status');
  if (!name) return setStatus(status, 'Вкажіть назву папки.', 'error');
  if (name.length > 50) return setStatus(status, 'Назва довша за 50 символів.', 'error');
  setFolderFormBusy(true);
  setStatus(status, 'Зберігаю…');
  try {
    const saved = await saveFolder({ id: folderEditing?.id, name });
    setFolderFormBusy(false);
    $('folder-dialog').close();
    const folders = state.folders || [];
    if (folderEditing) {
      state.folders = folders.map((f) => (f.id === saved.id ? saved : f));
      renderMyNotes();
    } else {
      state.folders = [...folders, saved];
      setFolder(saved.id);
    }
    setStatus($('my-status'), folderEditing ? 'Папку перейменовано.' : 'Папку створено.', 'ok');
  } catch (err) {
    setFolderFormBusy(false);
    if (handleSessionError(err)) {
      $('folder-dialog').close();
      return;
    }
    setStatus(status, errorCode(err) === 'NOT_FOUND'
      ? 'Папку не знайдено: можливо, її вже видалено. Оновіть список.'
      : errorText(err), 'error');
  }
}

async function removeFolder() {
  const folder = folderEditing;
  if (!folder || state.busy) return;
  if (!confirm(`Видалити папку «${folder.name}»? Нотатки з неї не зникнуть, а залишаться в «Усі нотатки».`)) return;
  setFolderFormBusy(true);
  setStatus($('folder-form-status'), 'Видаляю…');
  try {
    await deleteFolder(folder.id);
    setFolderFormBusy(false);
    $('folder-dialog').close();
    state.folders = (state.folders || []).filter((f) => f.id !== folder.id);
    (state.myNotes || []).forEach((n) => { if (n.folder_id === folder.id) n.folder_id = ''; });
    setFolder('');
    setStatus($('my-status'), 'Папку видалено. Її нотатки тепер без папки.', 'ok');
  } catch (err) {
    setFolderFormBusy(false);
    if (handleSessionError(err)) {
      $('folder-dialog').close();
      return;
    }
    setStatus($('folder-form-status'), errorText(err), 'error');
  }
}

// Puts a note into a folder ('' = out of any folder). The list changes at once
// and goes back if the server refuses.
async function moveToFolder(id, folderId) {
  const note = (state.myNotes || []).find((n) => n.id === id);
  if (!note || note.folder_id === folderId) return;
  const before = note.folder_id;
  note.folder_id = folderId;
  renderMyNotes();
  const target = (state.folders || []).find((f) => f.id === folderId);
  setStatus($('my-status'), 'Переміщую…');
  try {
    await moveNote(id, folderId);
    setStatus($('my-status'), target ? `Нотатку переміщено в «${target.name}».` : 'Нотатку вийнято з папки.', 'ok');
  } catch (err) {
    if (handleSessionError(err)) return;
    note.folder_id = before;
    renderMyNotes();
    setStatus($('my-status'), errorCode(err) === 'NOT_FOUND'
      ? 'Папку або нотатку не знайдено. Оновіть список.'
      : errorText(err), 'error');
  }
}

// ---------- Checklists in the list ----------

// Ticking a checkbox saves the note right away. Saves of one note run one after another,
// and quick clicks are folded into a single save with the latest text.
const checkSaves = new Map(); // note id -> { running, pending }

function toggleCheck(id, index, checked) {
  const note = (state.myNotes || []).find((n) => n.id === id);
  if (!note) return;
  note.body = toggleTodo(note.body, index, checked);
  const entry = checkSaves.get(id) || { running: false, pending: false };
  entry.pending = true;
  checkSaves.set(id, entry);
  if (!entry.running) runCheckSaves(id, entry);
}

async function runCheckSaves(id, entry) {
  entry.running = true;
  try {
    while (entry.pending) {
      entry.pending = false;
      const note = (state.myNotes || []).find((n) => n.id === id);
      if (!note) break;
      const saved = await saveNote({ id, title: note.title, body: note.body, visibility: note.visibility });
      note.updated_at = saved.updated_at;
    }
  } catch (err) {
    if (!handleSessionError(err)) {
      setStatus($('my-status'), `Позначку не збережено. ${errorText(err)}`, 'error');
      loadMyNotes();
    }
  } finally {
    entry.running = false;
    checkSaves.delete(id);
  }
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

async function togglePin(id) {
  const before = state.myNotes || [];
  const note = before.find((n) => n.id === id);
  if (!note) return;
  const pinned = !note.pinned;
  state.myNotes = placeNote(before, { ...note, pinned });
  renderMyNotes();
  setStatus($('my-status'), pinned ? 'Закріплюю…' : 'Відкріплюю…');
  try {
    await setNotePinned(id, pinned);
    setStatus($('my-status'), pinned ? 'Нотатку закріплено зверху.' : 'Нотатку відкріплено.', 'ok');
  } catch (err) {
    if (handleSessionError(err)) return;
    state.myNotes = before;
    renderMyNotes();
    setStatus($('my-status'), errorText(err), 'error');
  }
}

// ---------- Reordering ----------

// Drag a note by its handle (mouse or finger), or focus the handle and use ↑ / ↓.
// Notes move only within their group: pinned among pinned, the rest among the rest.
function dragHandle(note, card) {
  const handle = el('button', 'drag-handle', '⋮⋮');
  handle.type = 'button';
  handle.title = 'Перетягніть, щоб змінити порядок (або ↑ / ↓)';
  handle.setAttribute('aria-label', 'Змінити порядок: перетягніть або натисніть стрілку вгору чи вниз');
  handle.addEventListener('pointerdown', (event) => startDrag(event, card, handle));
  handle.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    event.preventDefault();
    shiftNote(note.id, event.key === 'ArrowUp' ? -1 : 1);
  });
  return handle;
}

function shiftNote(id, delta) {
  const visible = visibleNotes().map((n) => n.id);
  const from = visible.indexOf(id);
  const to = from + delta;
  const byId = new Map((state.myNotes || []).map((n) => [n.id, n]));
  if (from === -1 || to < 0 || to >= visible.length) return;
  if (byId.get(visible[to]).pinned !== byId.get(id).pinned) return;
  [visible[from], visible[to]] = [visible[to], visible[from]];
  applyVisibleOrder(visible);
  renderMyNotes();
  $('my-list').querySelector(`.note[data-id="${CSS.escape(id)}"] .drag-handle`)?.focus();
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

async function saveOrder() {
  const ids = (state.myNotes || []).map((n) => n.id);
  if (!ids.length) return;
  setStatus($('my-status'), 'Зберігаю порядок…');
  try {
    await reorderNotes(ids);
    setStatus($('my-status'), 'Порядок збережено.', 'ok');
  } catch (err) {
    if (handleSessionError(err)) return;
    setStatus($('my-status'), `Порядок не збережено. ${errorText(err)}`, 'error');
    loadMyNotes();
  }
}

function startDrag(event, card, handle) {
  if (event.button !== 0 || state.busy) return;
  event.preventDefault();
  const list = $('my-list');
  const pinned = card.classList.contains('pinned');
  const startOrder = Array.from(list.querySelectorAll('.note')).map((n) => n.dataset.id);
  let originY = event.clientY;
  let lastY = event.clientY;
  let lastX = event.clientX;
  let dropFolder = null; // the folder tab under the pointer, if any
  let scrollTimer = null;
  // Listen on window: moving the card in the DOM drops pointer capture on the handle.
  card.classList.add('dragging');
  document.body.classList.add('is-dragging');

  const peers = () => Array.from(list.querySelectorAll('.note'))
    .filter((n) => n !== card && n.classList.contains('pinned') === pinned);

  // A folder tab under the pointer: dropping there moves the note into that folder.
  function folderUnder() {
    const tabs = Array.from($('folder-tabs').querySelectorAll('.folder-tab'));
    const nav = $('folder-tabs').getBoundingClientRect();
    if (lastX < nav.left || lastX > nav.right) return null;
    return tabs.find((tab) => {
      const box = tab.getBoundingClientRect();
      return lastX >= box.left && lastX <= box.right && lastY >= box.top - 4 && lastY <= box.bottom + 4;
    }) || null;
  }

  function setDropFolder(tab) {
    if (tab === dropFolder) return;
    if (dropFolder) dropFolder.classList.remove('drop-target');
    dropFolder = tab;
    if (dropFolder) dropFolder.classList.add('drop-target');
    card.classList.toggle('drop-ready', Boolean(dropFolder));
  }

  function update() {
    setDropFolder(folderUnder());
    if (dropFolder || lastY < stickyBottom()) {
      card.style.transform = `translateY(${lastY - originY}px)`;
      return;
    }
    // Swap with a neighbour once the pointer passes its middle.
    for (const other of peers()) {
      const box = other.getBoundingClientRect();
      const middle = box.top + box.height / 2;
      const isAbove = other.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING;
      if ((isAbove && lastY < middle) || (!isAbove && lastY > middle)) {
        const before = card.getBoundingClientRect().top;
        if (isAbove) other.before(card); else other.after(card);
        originY += card.getBoundingClientRect().top - before;
      }
    }
    card.style.transform = `translateY(${lastY - originY}px)`;
  }

  // Scroll the page while the note is held near the top or bottom edge,
  // and the folder list while it is held near the list's left or right end.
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
    if (dy) {
      window.scrollBy(0, dy);
      originY -= dy;
      update();
    }
    scrollTimer = requestAnimationFrame(autoScroll);
  }
  scrollTimer = requestAnimationFrame(autoScroll);

  function onMove(e) {
    if (e.pointerId !== event.pointerId) return;
    lastY = e.clientY;
    lastX = e.clientX;
    update();
  }

  function onEnd(e) {
    if (e.pointerId !== event.pointerId) return;
    cancelAnimationFrame(scrollTimer);
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onEnd);
    window.removeEventListener('pointercancel', onEnd);
    card.style.transform = '';
    card.classList.remove('dragging', 'drop-ready');
    document.body.classList.remove('is-dragging');
    const target = e.type === 'pointerup' ? dropFolder : null;
    setDropFolder(null);
    if (target) {
      renderMyNotes(); // back to the old order, then the note leaves for its folder
      moveToFolder(card.dataset.id, target.dataset.folder);
      return;
    }
    const order = Array.from(list.querySelectorAll('.note')).map((n) => n.dataset.id);
    if (order.join() === startOrder.join()) return;
    applyVisibleOrder(order);
    scheduleOrderSave();
  }

  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onEnd);
  window.addEventListener('pointercancel', onEnd);
}

// ---------- Loading lists ----------

async function loadMyNotes() {
  const status = $('my-status');
  setStatus(status, 'Завантаження…');
  renderFolders();
  try {
    const [notes, folders] = await Promise.all([listMyNotes(), listFolders()]);
    state.myNotes = notes;
    state.folders = folders;
    if (state.folderId && !folders.some((f) => f.id === state.folderId)) state.folderId = '';
    setStatus(status, '');
    renderMyNotes();
  } catch (err) {
    if (handleSessionError(err)) return;
    setStatus(status, errorText(err), 'error');
  }
}

// ---------- Editor ----------

function visibilityValue() {
  return document.querySelector('input[name="visibility"]:checked')?.value || 'private';
}

let richEditor = null;

function bodyEditor() {
  if (!richEditor) {
    richEditor = createRichEditor($('note-body'), { labelId: 'note-body-label', onInput: updateCounter });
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
  // A new note goes into the open folder; an existing one shows its own folder.
  renderFolderSelect(note ? (note.folder_id || '') : state.folderId);
  const visibility = note?.visibility === 'public' ? 'public' : 'private';
  document.querySelectorAll('input[name="visibility"]').forEach((input) => {
    input.checked = input.value === visibility;
  });
  $('note-editor').dataset.initial = JSON.stringify(editorValues());
  setStatus($('editor-status'), statusText, statusText ? 'warn' : '');
  updateCounter();
  $('note-editor').hidden = false;
  $('btn-new-note').hidden = true;
  $('note-editor').scrollIntoView({ behavior: 'smooth', block: 'start' });
  $('note-title').focus({ preventScroll: true });
}

function closeEditor() {
  state.editingId = null;
  $('note-editor').hidden = true;
  $('btn-new-note').hidden = false;
}

function editorValues() {
  return {
    id: state.editingId,
    title: $('note-title').value,
    body: bodyEditor().getValue(),
    visibility: visibilityValue(),
    folder_id: $('note-folder').value,
  };
}

function isEditorDirty() {
  return !$('note-editor').hidden && JSON.stringify(editorValues()) !== $('note-editor').dataset.initial;
}

function cancelEditor() {
  if (isEditorDirty() && !confirm('Скасувати зміни? Незбережений текст буде втрачено.')) return;
  closeEditor();
}

function setEditorBusy(busy) {
  state.busy = busy;
  $('note-editor').querySelectorAll('input, textarea, button, select').forEach((node) => {
    node.disabled = busy;
  });
  bodyEditor().setDisabled(busy);
}

async function submitEditor(event) {
  event.preventDefault();
  if (state.busy) return;
  const values = editorValues();
  const title = values.title.trim();
  const body = values.body.trim();
  const status = $('editor-status');

  if (!title && !body) return setStatus(status, 'Додайте заголовок або текст.', 'error');
  if (title.length > 200) return setStatus(status, 'Заголовок довший за 200 символів.', 'error');
  if (body.length > BODY_MAX) return setStatus(status, `Текст довший за ${BODY_MAX} символів.`, 'error');

  setEditorBusy(true);
  setStatus(status, 'Зберігаю…');
  try {
    let saved = await saveNote({ ...values, title, body });
    // saveNote keeps an existing note's folder; a changed folder is a separate move.
    if (values.id && (saved.folder_id || '') !== values.folder_id) {
      saved = await moveNote(saved.id, values.folder_id);
    }
    // An edited note keeps its place; a new one goes to the top of the unpinned notes.
    const notes = state.myNotes || [];
    const index = notes.findIndex((n) => n.id === saved.id);
    if (index === -1) {
      state.myNotes = placeNote(notes, saved);
    } else {
      state.myNotes = [...notes];
      state.myNotes[index] = saved;
    }
    sessionStorage.removeItem(DRAFT_KEY);
    setEditorBusy(false);
    closeEditor();
    renderMyNotes();
    setStatus($('my-status'), 'Збережено.', 'ok');
  } catch (err) {
    setEditorBusy(false);
    if (errorCode(err) === 'UNAUTHENTICATED') {
      // Keep the text so it is not lost while the user signs in again.
      sessionStorage.setItem(DRAFT_KEY, JSON.stringify(values));
    }
    if (handleSessionError(err)) return;
    setStatus(status, errorText(err), 'error');
  }
}

function restoreDraft() {
  const raw = sessionStorage.getItem(DRAFT_KEY);
  if (!raw) return;
  sessionStorage.removeItem(DRAFT_KEY);
  try {
    const draft = JSON.parse(raw);
    if (state.tab !== 'my') selectTab('my');
    openEditor(draft, 'Відновлено незбережену нотатку. Натисніть «Зберегти».');
    $('note-editor').dataset.initial = '';
  } catch (err) {
    // A broken draft is simply dropped.
  }
}

async function removeNote(note, card) {
  const name = note.title ? `«${note.title}»` : 'цю нотатку';
  if (!confirm(`Видалити ${name}?`)) return;
  card.querySelectorAll('button').forEach((b) => { b.disabled = true; });
  setStatus($('my-status'), 'Видаляю…');
  try {
    await deleteNote(note.id);
    state.myNotes = (state.myNotes || []).filter((n) => n.id !== note.id);
    if (state.editingId === note.id) closeEditor();
    renderMyNotes();
    setStatus($('my-status'), 'Нотатку видалено.', 'ok');
  } catch (err) {
    if (handleSessionError(err)) return;
    card.querySelectorAll('button').forEach((b) => { b.disabled = false; });
    setStatus($('my-status'), errorText(err), 'error');
  }
}

// ---------- Start ----------

function bindEvents() {
  $('btn-signout').addEventListener('click', handleSignOut);
  $('btn-other-account').addEventListener('click', handleSignOut);
  $('btn-retry').addEventListener('click', loadMe);

  document.querySelectorAll('#main-tabs .tab').forEach((btn) => {
    btn.addEventListener('click', () => selectTab(btn.dataset.tab));
  });
  $('btn-theme').addEventListener('click', toggleTheme);
  $('btn-new-folder').addEventListener('click', () => openFolderDialog());
  $('folder-form').addEventListener('submit', submitFolder);
  $('btn-cancel-folder').addEventListener('click', () => { if (!state.busy) $('folder-dialog').close(); });
  $('btn-delete-folder').addEventListener('click', removeFolder);
  $('folder-dialog').addEventListener('cancel', (event) => { if (state.busy) event.preventDefault(); });
  $('folder-tabs').addEventListener('wheel', folderWheel, { passive: false });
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
  $('btn-reload-my').addEventListener('click', loadMyNotes);
  $('btn-reload-team').addEventListener('click', loadTeam);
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
  $('btn-reload-profile').addEventListener('click', () => {
    if (state.profileEmail) openProfile(state.profileEmail);
  });
  $('btn-cancel-note').addEventListener('click', cancelEditor);
  $('note-editor').addEventListener('submit', submitEditor);
  $('note-editor').addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') submitEditor(event);
  });
  window.addEventListener('beforeunload', (event) => {
    if (isEditorDirty()) event.preventDefault();
  });
}

async function start() {
  renderThemeButton();
  if (!isApiConfigured()) {
    showError('API ще не підключено: вкажіть API_URL у js/config.js.');
    return;
  }
  bindEvents();

  try {
    await initAuth(() => loadMe());
  } catch (err) {
    showError('Не вдалося завантажити вхід через Google. Перевірте інтернет або вимкніть блокувальник реклами для цього сайту.');
    return;
  }
  renderSignInButton($('signin-button'));

  if (getIdToken()) {
    loadMe();
  } else {
    showSignIn();
  }
}

start();
