// UI: sections, rendering, events. User text is inserted via textContent only.
import { health } from './api.js';
import { isApiConfigured } from './config.js';

const statusEl = document.getElementById('api-status');

function setStatus(text, kind) {
  statusEl.textContent = text;
  statusEl.dataset.kind = kind;
}

async function checkBackend() {
  if (!isApiConfigured()) {
    setStatus('API ще не підключено: вкажіть API_URL у js/config.js.', 'warn');
    return;
  }
  setStatus('Перевіряю зв’язок з API…', 'loading');
  const result = await health();
  if (result.ok) {
    setStatus('API на зв’язку.', 'ok');
  } else {
    setStatus('API не відповідає. Перевірте деплой Apps Script.', 'error');
  }
}

checkBackend();
