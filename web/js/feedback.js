// Feedback: the «?» button in the bottom right corner of «Команда» (mirroring the «+» on the left).
// Everyone gets a form: text (Ctrl+K makes a link), files, «anonymously». Admins get the list
// of requests instead, with ✓ (solved) and ✕ (rejected). The server decides who may see the list.
// User text is shown only through textContent / rich.js (never innerHTML).
import { createRichEditor } from './editor.js';
import { renderRich } from './rich.js';
import { icon } from './icons.js';

const FILES_MAX = 3;
const FILE_BYTES_MAX = 3 * 1024 * 1024;
const BODY_MAX = 5000;
const INVITE = 'Є хуйня, яка бісить, або чогось не вистачає? Напиши сюди і ми зробимо нотатник кращим)';
const TABS = [
  { status: 'new', label: 'Нові' },
  { status: 'done', label: 'Вирішені' },
  { status: 'rejected', label: 'Відхилені' },
];

let hooks = null; // { api: {sendFeedback, listFeedback, setFeedbackStatus, getFeedbackFile}, isAdmin, onSessionError, errorText }
let button = null;
let dialog = null;
let editor = null;
let files = []; // [{ name, type, size, data }]
let busy = false;
let formNode = null; // the form is built once and kept, so an unsent text stays until it is sent
let list = null; // admin: the requests, newest first (kept while the page is open)
let tab = 'new';
let listToken = 0;
const dateFormat = new Intl.DateTimeFormat('uk-UA', { dateStyle: 'medium', timeStyle: 'short' });

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function btn(className, text, title) {
  const b = el('button', className, text);
  b.type = 'button';
  if (title) { b.title = title; b.setAttribute('aria-label', title); }
  return b;
}

export function initFeedback(options) {
  hooks = options;
  button = btn('feedback-btn', '?', 'Фідбек'); // a Montserrat glyph, like the «+» on the left
  button.hidden = true;
  button.setAttribute('aria-haspopup', 'dialog');
  button.addEventListener('click', openFeedback);
  document.body.append(button);
}

// Shown only on «Команда» (the team photo page).
export function showFeedbackButton(visible) {
  if (button) button.hidden = !visible;
}

function sizeText(bytes) {
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} КБ`;
  return `${(bytes / 1024 / 1024).toFixed(1).replace('.', ',')} МБ`;
}

function ensureDialog() {
  if (dialog) return dialog;
  dialog = el('dialog', 'dialog feedback-dialog');
  dialog.setAttribute('aria-label', 'Фідбек');
  dialog.addEventListener('cancel', (event) => { if (busy) event.preventDefault(); });
  dialog.addEventListener('close', () => { button.setAttribute('aria-expanded', 'false'); });
  // A click on the dimmed background closes the window, as Esc does.
  dialog.addEventListener('mousedown', (event) => {
    if (event.target === dialog && !busy) {
      const r = dialog.getBoundingClientRect();
      const inside = event.clientX >= r.left && event.clientX <= r.right && event.clientY >= r.top && event.clientY <= r.bottom;
      if (!inside) dialog.close();
    }
  });
  document.body.append(dialog);
  return dialog;
}

function openFeedback() {
  ensureDialog();
  if (hooks.isAdmin()) buildList();
  else buildForm();
  button.setAttribute('aria-expanded', 'true');
  dialog.showModal();
  if (!hooks.isAdmin() && editor) editor.focus();
}

// ---------- Form (everyone) ----------

function buildForm() {
  dialog.classList.remove('feedback-admin');
  if (formNode) {
    dialog.replaceChildren(formNode);
    return;
  }
  // Admins come here from the list («+ Нове звернення»): cancel and send lead back to it.
  const done = () => { if (hooks.isAdmin()) buildList(); else dialog.close(); };
  const form = el('form', 'dialog-form feedback-form');
  form.noValidate = true;
  form.append(el('h2', 'feedback-invite', INVITE));

  const host = el('div', 'feedback-editor');
  form.append(host);
  // The note editor without its toolbar: Ctrl+K for links still works (no hint shown, as asked).
  editor = createRichEditor(host, {});
  editor.element.setAttribute('aria-label', 'Текст звернення');

  const fileRow = el('div', 'feedback-files');
  const input = el('input');
  input.type = 'file';
  input.multiple = true;
  input.hidden = true;
  const attach = btn('btn btn-ghost btn-small feedback-attach', '', 'Прикріпити файли');
  attach.append(icon('paperclip'), el('span', '', 'Прикріпити файл'));
  attach.addEventListener('click', () => input.click());
  const chips = el('div', 'feedback-chips');
  fileRow.append(attach, input, chips);
  form.append(fileRow);

  const anon = el('label', 'check-field');
  const box = el('input');
  box.type = 'checkbox';
  box.checked = false; // signed by default
  anon.append(box, el('span', '', 'Надіслати анонімно'));
  form.append(anon);

  const status = el('p', 'status');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  form.append(status);

  const actions = el('div', 'actions');
  const send = el('button', 'btn', 'Надіслати');
  send.type = 'submit';
  const cancel = btn('btn btn-ghost', 'Скасувати');
  cancel.addEventListener('click', () => { if (!busy) done(); });
  actions.append(send, cancel);
  form.append(actions);

  const setStatus = (text, kind = '') => { status.textContent = text; status.dataset.kind = kind; };

  function renderChips() {
    chips.replaceChildren(...files.map((file, i) => {
      const chip = el('span', 'feedback-chip');
      chip.append(el('span', 'feedback-chip-name', file.name), el('span', 'feedback-chip-size', sizeText(file.size)));
      const remove = btn('feedback-chip-remove', '', `Прибрати ${file.name}`);
      remove.append(icon('close'));
      remove.addEventListener('click', () => { files.splice(i, 1); renderChips(); });
      chip.append(remove);
      return chip;
    }));
    attach.disabled = files.length >= FILES_MAX;
  }
  renderChips();

  input.addEventListener('change', async () => {
    const picked = Array.from(input.files || []);
    input.value = '';
    setStatus('');
    for (const file of picked) {
      if (files.length >= FILES_MAX) { setStatus(`Можна прикріпити до ${FILES_MAX} файлів.`, 'error'); break; }
      if (file.size > FILE_BYTES_MAX) { setStatus(`«${file.name}» більший за 3 МБ.`, 'error'); continue; }
      try {
        const data = await readFile(file);
        files.push({ name: file.name, type: file.type || 'application/octet-stream', size: file.size, data });
      } catch (err) {
        setStatus(`Не вдалося прочитати «${file.name}».`, 'error');
      }
    }
    renderChips();
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (busy) return;
    const body = editor.getValue().trim();
    if (!body && !files.length) { setStatus('Напиши хоч кілька слів або прикріпи файл.', 'error'); editor.focus(); return; }
    if (body.length > BODY_MAX) { setStatus(`Текст задовгий: до ${BODY_MAX} символів.`, 'error'); return; }
    busy = true;
    send.disabled = true;
    cancel.disabled = true;
    editor.setDisabled(true);
    setStatus(files.length ? 'Надсилаю… (файли можуть вантажитися довше)' : 'Надсилаю…');
    try {
      await hooks.api.sendFeedback({ body, anonymous: box.checked, files: files.map(({ name, type, data }) => ({ name, type, data })) });
      busy = false;
      editor.setValue('');
      editor.setDisabled(false);
      send.disabled = false;
      cancel.disabled = false;
      box.checked = false;
      files = [];
      renderChips();
      setStatus('');
      if (hooks.isAdmin()) buildList(); // the new request is at the top of «Нові»
      else showThanks();
    } catch (err) {
      busy = false;
      send.disabled = false;
      cancel.disabled = false;
      editor.setDisabled(false);
      if (hooks.onSessionError(err)) { dialog.close(); return; }
      setStatus(err && err.code === 'VALIDATION' ? 'Сервер не прийняв звернення: перевір текст і файли (до 3 файлів по 3 МБ).' : hooks.errorText(err), 'error');
    }
  });

  formNode = form;
  dialog.replaceChildren(form);
}

function readFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

function showThanks() {
  const box = el('div', 'dialog-form feedback-thanks');
  box.append(el('h2', '', 'Дякуємо!'), el('p', '', 'Звернення надіслано. Ми його побачимо й візьмемо в роботу.'));
  const actions = el('div', 'actions');
  const close = btn('btn', 'Закрити');
  close.addEventListener('click', () => dialog.close());
  actions.append(close);
  box.append(actions);
  dialog.replaceChildren(box);
  close.focus();
}

// ---------- List (admins) ----------

function buildList() {
  dialog.classList.add('feedback-admin');
  const box = el('div', 'dialog-form');
  const top = el('div', 'feedback-top');
  const add = btn('btn btn-small feedback-new', '+ Нове звернення', 'Написати нове звернення');
  add.addEventListener('click', () => {
    tab = 'new';
    buildForm();
    if (editor) editor.focus();
  });
  top.append(el('h2', '', 'Фідбек'), add);
  box.append(top);
  const tabs = el('div', 'tabs feedback-tabs');
  tabs.setAttribute('role', 'tablist');
  const status = el('p', 'status');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  const items = el('div', 'feedback-list');
  const actions = el('div', 'actions');
  const close = btn('btn btn-ghost', 'Закрити');
  close.addEventListener('click', () => dialog.close());
  actions.append(close);
  box.append(tabs, status, items, actions);
  dialog.replaceChildren(box);

  const setStatus = (text, kind = '') => { status.textContent = text; status.dataset.kind = kind; };

  function render() {
    tabs.replaceChildren(...TABS.map((t) => {
      const count = (list || []).filter((f) => f.status === t.status).length;
      const b = btn(`tab${t.status === tab ? ' active' : ''}`, list ? `${t.label} (${count})` : t.label);
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(t.status === tab));
      b.addEventListener('click', () => { tab = t.status; render(); });
      return b;
    }));
    if (!list) {
      items.replaceChildren(el('div', 'feedback-loading'));
      return;
    }
    // «Нові»: the oldest first (the next to look at); solved and rejected: the newest first.
    const shown = list.filter((f) => f.status === tab)
      .sort((a, b) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0) * (tab === 'new' ? 1 : -1));
    if (!shown.length) {
      items.replaceChildren(el('p', 'empty', tab === 'new' ? 'Нових звернень немає.' : 'Тут поки порожньо.'));
      return;
    }
    items.replaceChildren(...shown.map((item) => renderItem(item)));
  }

  function renderItem(item) {
    const card = el('article', 'feedback-item');
    const head = el('div', 'feedback-head');
    const who = el('span', `feedback-author${item.anonymous ? ' anon' : ''}`, item.anonymous ? 'Анонімно' : (item.author_name || 'Без імені'));
    const when = el('span', 'feedback-date', item.created_at ? dateFormat.format(new Date(item.created_at)) : '');
    const tools = el('span', 'feedback-tools');
    const done = btn(`feedback-mark done${item.status === 'done' ? ' on' : ''}`, '', item.status === 'done' ? 'Вирішено (натисни, щоб повернути в нові)' : 'Вирішено');
    done.append(icon('check'));
    const reject = btn(`feedback-mark rejected${item.status === 'rejected' ? ' on' : ''}`, '', item.status === 'rejected' ? 'Відхилено (натисни, щоб повернути в нові)' : 'Відхилено');
    reject.append(icon('close'));
    done.addEventListener('click', () => changeStatus(item, item.status === 'done' ? 'new' : 'done'));
    reject.addEventListener('click', () => changeStatus(item, item.status === 'rejected' ? 'new' : 'rejected'));
    tools.append(done, reject);
    if (item.status !== 'new') {
      const remove = btn('feedback-mark remove', '', 'Видалити звернення');
      remove.append(icon('trash'));
      remove.addEventListener('click', () => askDelete(item, card));
      tools.append(remove);
    }
    head.append(who, when, tools);
    card.append(head);
    if (item.body) {
      const body = renderRich(item.body);
      body.classList.add('feedback-body', 'rich-view');
      card.append(body);
    }
    if (item.files && item.files.length) {
      const row = el('div', 'feedback-chips');
      item.files.forEach((file) => {
        const chip = btn('feedback-chip feedback-file', '', `Завантажити ${file.name}`);
        chip.append(icon('paperclip'), el('span', 'feedback-chip-name', file.name), el('span', 'feedback-chip-size', sizeText(Number(file.size) || 0)));
        chip.addEventListener('click', () => downloadFile(file, chip));
        row.append(chip);
      });
      card.append(row);
    }
    return card;
  }

  async function changeStatus(item, next) {
    const before = item.status;
    item.status = next; // shown at once; put back if the server says no
    render();
    try {
      const saved = await hooks.api.setFeedbackStatus(item.id, next);
      if (saved && saved.status) item.status = saved.status;
    } catch (err) {
      item.status = before;
      render();
      if (hooks.onSessionError(err)) { dialog.close(); return; }
      setStatus(hooks.errorText(err), 'error');
    }
  }

  // Asks inside the card first: a deleted request (and its files) is gone for good.
  function askDelete(item, card) {
    if (card.querySelector('.feedback-confirm')) return;
    const row = el('div', 'feedback-confirm');
    const yes = btn('btn btn-small btn-danger', 'Видалити');
    const no = btn('btn btn-small btn-ghost', 'Скасувати');
    no.addEventListener('click', () => row.remove());
    yes.addEventListener('click', () => deleteItem(item));
    row.append(el('span', '', 'Видалити звернення назавжди разом із файлами?'), yes, no);
    card.append(row);
    yes.focus();
  }

  async function deleteItem(item) {
    const at = list.indexOf(item);
    if (at === -1) return;
    list.splice(at, 1); // gone at once; put back if the server says no
    render();
    setStatus('');
    try {
      await hooks.api.deleteFeedback(item.id);
    } catch (err) {
      if (hooks.onSessionError(err)) { dialog.close(); return; }
      if (err && err.code === 'NOT_FOUND') return; // already deleted elsewhere
      list.splice(Math.min(at, list.length), 0, item);
      render();
      setStatus(hooks.errorText(err), 'error');
    }
  }

  async function downloadFile(file, chip) {
    if (chip.disabled) return;
    chip.disabled = true;
    chip.classList.add('loading');
    setStatus('');
    try {
      const out = await hooks.api.getFeedbackFile(file.id);
      const blob = dataUrlBlob(out.data);
      const url = URL.createObjectURL(blob);
      const a = el('a');
      a.href = url;
      a.download = out.name || file.name || 'файл';
      a.rel = 'noopener';
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (err) {
      if (hooks.onSessionError(err)) { dialog.close(); return; }
      setStatus('Не вдалося завантажити файл. Спробуй ще раз.', 'error');
    } finally {
      chip.disabled = false;
      chip.classList.remove('loading');
    }
  }

  // What was loaded before shows at once; the fresh list replaces it.
  render();
  const token = ++listToken;
  hooks.api.listFeedback().then((fresh) => {
    if (token !== listToken) return;
    list = Array.isArray(fresh) ? fresh : [];
    if (dialog.open) render();
  }).catch((err) => {
    if (token !== listToken) return;
    if (hooks.onSessionError(err)) { dialog.close(); return; }
    setStatus(hooks.errorText(err), 'error');
  });
}

function dataUrlBlob(dataUrl) {
  const m = /^data:([^;,]*);base64,(.*)$/.exec(String(dataUrl || ''));
  if (!m) throw new Error('Invalid file');
  const bin = atob(m[2]);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: m[1] || 'application/octet-stream' });
}
