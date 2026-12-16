// UI: sections, rendering, events. User text is inserted via textContent only.
import { me, ApiError } from './api.js';
import { initAuth, renderSignInButton, promptOneTap, getIdToken, getTokenProfile, signOut } from './auth.js';
import { isApiConfigured } from './config.js';

const $ = (id) => document.getElementById(id);
const SCREENS = ['loading', 'signin', 'forbidden', 'error', 'home'];

function showScreen(name) {
  SCREENS.forEach((s) => { $(`screen-${s}`).hidden = s !== name; });
}

function setUserBox(user) {
  $('user-box').hidden = !user;
  $('user-name').textContent = user ? user.name : '';
}

function showSignIn(message = '') {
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

function showHome(user) {
  setUserBox(user);
  $('welcome-title').textContent = `Привіт, ${user.name}!`;
  $('welcome-role').textContent = user.role === 'admin' ? ' як адміністратор' : '';
  showScreen('home');
}

function showForbidden() {
  setUserBox(null);
  $('forbidden-email').textContent = getTokenProfile()?.email || 'невідома адреса';
  showScreen('forbidden');
}

// After sign-in: ask the backend who we are and pick the screen.
async function loadMe() {
  showScreen('loading');
  try {
    showHome(await me());
  } catch (err) {
    const code = err instanceof ApiError ? err.code : 'INTERNAL';
    if (code === 'FORBIDDEN') return showForbidden();
    if (code === 'UNAUTHENTICATED') return showSignIn('Сесія завершилась. Увійдіть ще раз.');
    if (err.message === 'Network error') {
      return showError('Немає зв’язку з сервером. Перевірте інтернет і спробуйте ще раз.');
    }
    showError('Сервер не зміг обробити запит. Спробуйте ще раз за хвилину.');
  }
}

function handleSignOut() {
  signOut();
  showSignIn();
}

async function start() {
  if (!isApiConfigured()) {
    showError('API ще не підключено: вкажіть API_URL у js/config.js.');
    return;
  }
  $('btn-signout').addEventListener('click', handleSignOut);
  $('btn-other-account').addEventListener('click', handleSignOut);
  $('btn-retry').addEventListener('click', loadMe);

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
