// UI: sections, rendering, events. User text is inserted via textContent only.
import { me, listMyNotes, listPublicNotes, saveNote, deleteNote, ApiError } from './api.js';
import { initAuth, renderSignInButton, promptOneTap, getIdToken, getTokenProfile, signOut } from './auth.js';
import { isApiConfigured } from './config.js';

const $ = (id) => document.getElementById(id);
const SCREENS = ['loading', 'signin', 'forbidden', 'error', 'home'];
const TABS = ['my', 'feed'];
const BODY_MAX = 10000;
const LONG_BODY = 600; // longer bodies are collapsed in lists
const DRAFT_KEY = 'tn_note_draft'; // unsaved note kept across a forced re-sign-in

const state = {
  user: null,
  tab: 'my',
  myNotes: null, // null = not loaded yet
  feed: null,
  editingId: null, // null = new note
  busy: false,
};

// ---------- Screens ----------

function showScreen(name) {
  SCREENS.forEach((s) => { $(`screen-${s}`).hidden = s !== name; });
}

function setUserBox(user) {
  $('user-box').hidden = !user;
  $('user-name').textContent = user ? user.name : '';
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
  state.feed = null;
  setUserBox(user);
  $('welcome-title').textContent = `Привіт, ${user.name}!`;
  showScreen('home');
  closeEditor();
  selectTab(tabFromHash());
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

function tabFromHash() {
  const name = location.hash.replace('#', '');
  return TABS.includes(name) ? name : 'my';
}

function selectTab(name) {
  state.tab = name;
  document.querySelectorAll('.tab').forEach((btn) => {
    const active = btn.dataset.tab === name;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-current', active ? 'page' : 'false');
  });
  TABS.forEach((t) => { $(`tab-${t}`).hidden = t !== name; });
  if (location.hash !== `#${name}`) history.replaceState(null, '', `#${name}`);
  if (name === 'my') loadMyNotes();
  else loadFeed();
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

function noteBody(text) {
  const wrap = el('div', 'note-body-wrap');
  if (!text) return wrap;
  const body = el('p', 'note-body', text);
  wrap.append(body);
  if (text.length > LONG_BODY) {
    body.classList.add('collapsed');
    const toggle = el('button', 'link-btn', 'Показати повністю');
    toggle.type = 'button';
    toggle.addEventListener('click', () => {
      const collapsed = body.classList.toggle('collapsed');
      toggle.textContent = collapsed ? 'Показати повністю' : 'Згорнути';
    });
    wrap.append(toggle);
  }
  return wrap;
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
  const card = el('article', 'card note');
  const head = el('div', 'note-head');
  head.append(el('h3', 'note-title', note.title || 'Без назви'));
  const isPublic = note.visibility === 'public';
  head.append(el('span', `badge ${isPublic ? 'badge-public' : 'badge-private'}`,
    isPublic ? 'Публічна' : 'Прихована'));
  card.append(head, noteMeta(note), noteBody(note.body));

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

function renderFeedNote(note) {
  const card = el('article', 'card note');
  const head = el('div', 'note-head');
  head.append(el('h3', 'note-title', note.title || 'Без назви'));
  if (note.mine) head.append(el('span', 'badge badge-mine', 'Ваша'));
  card.append(head, noteMeta(note, note.author_name), noteBody(note.body));
  return card;
}

function renderMyNotes() {
  const list = $('my-list');
  list.replaceChildren(...(state.myNotes || []).map(renderMyNote));
  if (state.myNotes && state.myNotes.length === 0) {
    list.append(el('p', 'empty muted', 'Тут поки порожньо. Створіть першу нотатку.'));
  }
}

function renderFeed() {
  const list = $('feed-list');
  list.replaceChildren(...(state.feed || []).map(renderFeedNote));
  if (state.feed && state.feed.length === 0) {
    list.append(el('p', 'empty muted', 'У стрічці поки немає публічних нотаток.'));
  }
}

// ---------- Loading lists ----------

async function loadMyNotes() {
  const status = $('my-status');
  setStatus(status, 'Завантаження…');
  try {
    state.myNotes = await listMyNotes();
    setStatus(status, '');
    renderMyNotes();
  } catch (err) {
    if (handleSessionError(err)) return;
    setStatus(status, errorText(err), 'error');
  }
}

async function loadFeed() {
  const status = $('feed-status');
  setStatus(status, 'Завантаження…');
  try {
    state.feed = await listPublicNotes();
    setStatus(status, '');
    renderFeed();
  } catch (err) {
    if (handleSessionError(err)) return;
    setStatus(status, errorText(err), 'error');
  }
}

// ---------- Editor ----------

function visibilityValue() {
  return document.querySelector('input[name="visibility"]:checked')?.value || 'private';
}

function updateCounter() {
  const length = $('note-body').value.length;
  $('note-body-count').textContent = length > BODY_MAX * 0.8 ? `${length} / ${BODY_MAX}` : '';
}

function openEditor(note = null, statusText = '') {
  state.editingId = note?.id || null;
  $('editor-heading').textContent = state.editingId ? 'Редагування нотатки' : 'Нова нотатка';
  $('note-title').value = note?.title || '';
  $('note-body').value = note?.body || '';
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
    body: $('note-body').value,
    visibility: visibilityValue(),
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
  $('note-editor').querySelectorAll('input, textarea, button').forEach((node) => {
    node.disabled = busy;
  });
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
    const saved = await saveNote({ ...values, title, body });
    const others = (state.myNotes || []).filter((n) => n.id !== saved.id);
    state.myNotes = [saved, ...others];
    state.feed = null;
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
    state.feed = null;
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

  document.querySelectorAll('.tab').forEach((btn) => {
    btn.addEventListener('click', () => selectTab(btn.dataset.tab));
  });
  window.addEventListener('hashchange', () => {
    if (state.user && tabFromHash() !== state.tab) selectTab(tabFromHash());
  });

  $('btn-new-note').addEventListener('click', () => openEditor());
  $('btn-reload-my').addEventListener('click', loadMyNotes);
  $('btn-reload-feed').addEventListener('click', loadFeed);
  $('btn-cancel-note').addEventListener('click', cancelEditor);
  $('note-editor').addEventListener('submit', submitEditor);
  $('note-body').addEventListener('input', updateCounter);
  $('note-editor').addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') submitEditor(event);
  });
  window.addEventListener('beforeunload', (event) => {
    if (isEditorDirty()) event.preventDefault();
  });
}

async function start() {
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
