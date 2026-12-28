// Profile margins: colleagues leave text, drawings and pictures on the side margins of a
// profile. The margins are fixed on screen (they do not scroll) and exist only where the
// window is wide enough. All user content goes in with textContent / validated data URLs.
import { listMarks, saveMark, moveMark, deleteMark, restoreMark } from './api.js';
import { loadMarks, loadMarksLater, saveMarks } from './cache.js';
import { icon } from './icons.js';

const MIN_MARGIN = 150; // px: narrower margins are not shown (phones, small windows)
const GAP = 12; // px between a margin and the page column / window edge
const TEXT_MAX = 500;
const DATA_MAX = 44000; // the server accepts up to 45 000 characters
const DATA_URL_RE = /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/;
const GIF_MAX = 1390000; // the server accepts a GIF data URL up to 1 400 000 characters (a file of about 1 MB)
const PEN_COLORS = ['#e6e8ec', '#1d2330', '#d1342f', '#d9730d', '#e3c45a', '#1f8a4c', '#2f6fde', '#8b46d6'];

let hooks = { onSessionError: () => false, errorText: (e) => String(e), setStatus: () => {} };
let current = null; // { key, user, marks, token }
let areas = null; // { left: {node, box}, right: {node, box} }
let addButton = null; // the «+» in the bottom left corner: leave text / a drawing / a picture
let addMenu = null;
const W_MIN = 40;
const W_MAX = 600; // the server accepts 40–600 px
const TEXT_BASE_W = 180; // text marks scale their font with the width (180 px = normal size)
// Undo / redo of moves, resizes, deletes and additions, per profile, until the page reloads.
const histories = new Map(); // profile key -> { undo: [], redo: [] }
const HISTORY_MAX = 50;
let historyBusy = false;

const $ = (id) => document.getElementById(id);

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(className, iconName, label, text) {
  const b = el('button', className);
  b.type = 'button';
  b.title = label;
  b.setAttribute('aria-label', label);
  if (iconName) b.append(icon(iconName));
  if (text) b.append(el('span', '', text));
  return b;
}

export function initMargins(options) {
  hooks = { ...hooks, ...options };
  addButton = button('margin-add', '', 'Залишити прикольчик', '+'); // a Montserrat glyph, like the «?»
  addButton.setAttribute('aria-haspopup', 'true');
  addButton.hidden = true;
  addButton.addEventListener('click', toggleAddMenu);
  document.body.append(addButton);
  document.addEventListener('keydown', historyKey);
  areas = {
    left: { node: el('div', 'margin-area margin-left'), box: null },
    right: { node: el('div', 'margin-area margin-right'), box: null },
  };
  areas.left.node.setAttribute('aria-label', 'Ліве поле профілю');
  areas.right.node.setAttribute('aria-label', 'Праве поле профілю');
  document.body.append(areas.left.node, areas.right.node);
  window.addEventListener('resize', () => { if (current) layout(); });
}

// Shows the margins of a profile (user from getProfile) and loads its marks.
// The marks kept on this device show at once; the server's answer replaces them.
export async function showMargins(user) {
  const key = user.id || user.email;
  if (current && current.key === key) { // already shown (and loading): only the details changed
    current.user = { ...current.user, ...user };
    layout();
    return;
  }
  const token = {};
  const viewer = hooks.viewerId ? hooks.viewerId() : '';
  const kept = viewer ? loadMarks(viewer, key) : undefined;
  // known: the marks are real (kept or loaded), not the empty start; only then are they kept.
  current = { key, user, marks: Array.isArray(kept) ? kept : [], token, viewer, known: Array.isArray(kept) };
  layout();
  let fresh = false;
  if (!Array.isArray(kept) && viewer) {
    // Not in memory yet: the device copy comes in a moment, long before the server answers.
    loadMarksLater(viewer, key).then((later) => {
      if (fresh || !Array.isArray(later) || !current || current.token !== token) return;
      current.marks = later;
      current.known = true;
      renderMarks();
    });
  }
  try {
    const marks = await listMarks(current.key);
    if (!current || current.token !== token) return;
    fresh = true;
    current.marks = marks;
    current.known = true;
    renderMarks();
  } catch (err) {
    if (hooks.onSessionError(err)) return;
    if (current && current.token === token) hooks.setStatus(hooks.errorText(err), 'error');
  }
}

// Reload the marks of the shown profile (after a failed undo, to show the real state).
async function refreshMarks() {
  const target = current;
  if (!target) return;
  try {
    const marks = await listMarks(target.key);
    if (current !== target) return;
    target.marks = marks;
    target.known = true;
    renderMarks();
  } catch (err) {
    hooks.onSessionError(err);
  }
}

export function hideMargins() {
  current = null;
  closeMarkDialog();
  if (!areas) return;
  Object.values(areas).forEach((a) => { a.node.hidden = true; a.node.replaceChildren(); });
  closeAddMenu();
  if (addButton) addButton.hidden = true;
}

// ---------- Layout ----------

function marginBoxes() {
  // «Команда»: the margins are on both sides of the team photo.
  const column = current && current.user.board
    ? document.querySelector('.team-photo')
    : document.querySelector('main.container');
  const top = ($('topbar')?.getBoundingClientRect().bottom || 0) + GAP;
  const bottom = window.innerHeight - GAP;
  if (!column) return { left: null, right: null };
  const rect = column.getBoundingClientRect();
  const left = { left: GAP, top, width: rect.left - GAP, height: bottom - top };
  const right = { left: rect.right, top, width: document.documentElement.clientWidth - rect.right - GAP, height: bottom - top };
  return {
    left: left.width >= MIN_MARGIN && left.height > 120 ? left : null,
    right: right.width >= MIN_MARGIN && right.height > 120 ? right : null,
  };
}

function layout() {
  const boxes = marginBoxes();
  ['left', 'right'].forEach((side) => {
    const area = areas[side];
    area.box = boxes[side];
    area.node.hidden = !current || !area.box;
    if (area.box) {
      Object.assign(area.node.style, {
        left: `${area.box.left}px`, top: `${area.box.top}px`,
        width: `${area.box.width}px`, height: `${area.box.height}px`,
      });
    }
  });
  if (addButton) addButton.hidden = !current || (!boxes.left && !boxes.right);
  if (addButton && addButton.hidden) closeAddMenu();
  renderMarks();
}

function availableSide(side) {
  if (areas[side] && areas[side].box) return side;
  const other = side === 'left' ? 'right' : 'left';
  return areas[other].box ? other : null;
}

// ---------- Marks ----------

function keepMarks() {
  if (current && current.viewer && current.known) saveMarks(current.viewer, current.key, current.marks);
}

function renderMarks() {
  if (!areas) return;
  areas.left.node.replaceChildren();
  areas.right.node.replaceChildren();
  updateAddFrame();
  if (!current) return;
  keepMarks();
  // Bottom first: the mark placed, moved or resized last is drawn on top.
  current.marks.sort((a, b) => (a.z || 0) - (b.z || 0));
  current.marks.forEach((mark, i) => {
    const side = availableSide(mark.side);
    if (!side) return;
    const node = renderMark(mark);
    node.style.zIndex = String(i + 1);
    areas[side].node.append(node);
    place(node, mark, areas[side].box);
  });
}

// The «+» stays above the marks; when one lies under it, the «+» gets a frame with a background.
function updateAddFrame() {
  if (!addButton || !areas) return;
  const b = addButton.getBoundingClientRect();
  const covered = !addButton.hidden && [areas.left.node, areas.right.node].some((area) =>
    [...area.querySelectorAll('.mark')].some((m) => {
      const r = m.getBoundingClientRect();
      return r.width > 0 && r.left < b.right && r.right > b.left && r.top < b.bottom && r.bottom > b.top;
    }));
  addButton.classList.toggle('covered', covered);
}

function topZ() {
  return current ? current.marks.reduce((top, m) => Math.max(top, m.z || 0), 0) : 0;
}

function textScale(width) {
  return Math.min(3, Math.max(0.5, width / TEXT_BASE_W));
}

// Text is only as wide as it needs to be (the frame hugs it); the set width is its limit
// and the font size. Pictures take the set width.
function setMarkWidth(node, mark, width) {
  if (mark.kind === 'text') {
    node.style.maxWidth = `${width}px`;
    node.style.setProperty('--mark-scale', String(textScale(width)));
  } else {
    node.style.width = `${width}px`;
  }
}

function place(node, mark, box) {
  const width = Math.min(mark.w || 160, box.width);
  setMarkWidth(node, mark, width);
  const apply = () => {
    // The set width (not the text's own width) keeps positions stable when the text is short.
    const freeX = Math.max(0, box.width - width);
    const freeY = Math.max(0, box.height - node.offsetHeight);
    node.style.left = `${Math.round(mark.x * freeX)}px`;
    node.style.top = `${Math.round(mark.y * freeY)}px`;
    updateAddFrame();
  };
  apply();
  const img = node.querySelector('img');
  if (img && !img.complete) img.addEventListener('load', apply, { once: true });
}

function authorText(mark) {
  if (mark.anonymous) return mark.mine ? 'Анонімно (це ти)' : 'Анонімно';
  return mark.author_name || 'Колега';
}

function renderMark(mark) {
  const node = el('div', `mark mark-${mark.kind}${mark.can_move ? ' movable' : ''}${mark.frame ? ' framed' : ''}`);
  node.dataset.id = mark.id;
  if (mark.kind === 'text') {
    node.append(el('div', 'mark-note', mark.data));
  } else if (DATA_URL_RE.test(mark.data)) {
    const img = el('img', 'mark-img');
    img.src = mark.data;
    img.alt = mark.kind === 'draw' ? 'Малюнок' : 'Фото';
    img.draggable = false;
    node.append(img);
  }
  const author = el('span', 'mark-author', authorText(mark));
  node.append(author);
  node.title = `Залишив(ла): ${authorText(mark)}`;

  if (mark.can_edit || mark.can_delete) {
    const bar = el('div', 'mark-tools');
    if (mark.can_edit) {
      const edit = button('mark-btn', 'pencil', 'Редагувати');
      edit.addEventListener('click', () => openMarkDialog(mark.kind, mark));
      bar.append(edit);
    }
    if (mark.can_delete) {
      const del = button('mark-btn danger', 'trash', 'Видалити');
      del.addEventListener('click', () => removeMark(mark));
      bar.append(del);
    }
    bar.addEventListener('pointerdown', (e) => e.stopPropagation());
    node.append(bar);
  }
  if (mark.can_move) {
    node.addEventListener('pointerdown', (e) => startMove(e, node, mark));
    // Corner handle: drag to make the mark bigger or smaller.
    const grip = el('span', 'mark-resize');
    grip.title = 'Потягни, щоб змінити розмір';
    grip.addEventListener('pointerdown', (e) => startResize(e, node, mark));
    node.append(grip);
  }
  return node;
}

async function removeMark(mark) {
  const what = mark.kind === 'text' ? 'цей текст' : mark.kind === 'draw' ? 'цей малюнок' : 'цю картинку';
  if (!confirm(`Видалити ${what} з ${current && current.user.board ? 'полів «Команди»' : 'поля профілю'}?`)) return;
  const before = current.marks;
  current.marks = before.filter((m) => m.id !== mark.id);
  renderMarks();
  try {
    await deleteMark(mark.id);
    record({ type: 'delete', mark: { ...mark } });
  } catch (err) {
    if (hooks.onSessionError(err)) return;
    if (current) { current.marks = before; renderMarks(); }
    hooks.setStatus(hooks.errorText(err), 'error');
  }
}

// Drag a mark within a margin or across to the other one; saved on release.
function startMove(event, node, mark) {
  if (event.button !== 0) return;
  event.preventDefault();
  const start = node.getBoundingClientRect();
  const dx = event.clientX - start.left;
  const dy = event.clientY - start.top;
  let moved = false;
  const ghostPos = (e) => ({ left: e.clientX - dx, top: e.clientY - dy });

  // Listening on the window: the node changes parents while it moves, which would lose a
  // pointer capture and make it flicker over other marks.
  const onMove = (e) => {
    if (e.pointerId !== event.pointerId) return;
    if (!moved && Math.hypot(e.clientX - event.clientX, e.clientY - event.clientY) < 4) return;
    if (!moved) {
      moved = true;
      node.classList.add('moving');
      node.style.zIndex = '1000'; // above every other mark while it moves
      // Moving in window coordinates while dragging, so it can cross to the other margin.
      Object.assign(node.style, { position: 'fixed', left: `${start.left}px`, top: `${start.top}px`, width: `${start.width}px` });
      document.body.append(node);
    }
    const pos = ghostPos(e);
    node.style.left = `${pos.left}px`;
    node.style.top = `${pos.top}px`;
  };
  const onUp = async (e) => {
    if (e.pointerId !== event.pointerId) return;
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onUp);
    document.body.classList.remove('mark-dragging');
    if (!moved) return;
    node.classList.remove('moving');
    const pos = ghostPos(e);
    const centre = pos.left + start.width / 2;
    let side = centre < window.innerWidth / 2 ? 'left' : 'right';
    side = availableSide(side);
    node.remove();
    if (!side || !current) { renderMarks(); return; }
    const box = areas[side].box;
    const freeX = Math.max(1, box.width - Math.min(mark.w, box.width));
    const freeY = Math.max(1, box.height - start.height);
    const clamp = (v) => Math.min(1, Math.max(0, v));
    const next = {
      side,
      x: Math.round(clamp((pos.left - box.left) / freeX) * 10000) / 10000,
      y: Math.round(clamp((pos.top - box.top) / freeY) * 10000) / 10000,
    };
    const before = placeOf(mark);
    Object.assign(mark, next, { z: topZ() + 1 });
    renderMarks();
    try {
      await moveMark(mark.id, next);
      record({ type: 'place', id: mark.id, before, after: placeOf(mark) });
    } catch (err) {
      if (hooks.onSessionError(err)) return;
      Object.assign(mark, before);
      renderMarks();
      hooks.setStatus(hooks.errorText(err), 'error');
    }
  };
  document.body.classList.add('mark-dragging');
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);
}

// Resize by the bottom right corner; pictures keep their proportions (height follows width).
function startResize(event, node, mark) {
  if (event.button !== 0) return;
  event.preventDefault();
  event.stopPropagation();
  const side = availableSide(mark.side);
  if (!side) return;
  const box = areas[side].box;
  const start = node.getBoundingClientRect();
  const left = start.left - box.left;
  const top = start.top - box.top;
  const maxW = Math.max(W_MIN, Math.min(W_MAX, box.width - left));
  const startW = mark.kind === 'text' ? (parseFloat(node.style.maxWidth) || start.width) : start.width;
  let width = startW;
  node.classList.add('resizing');
  node.style.zIndex = '1000';
  document.body.classList.add('mark-resizing');

  const onMove = (e) => {
    if (e.pointerId !== event.pointerId) return;
    width = Math.round(Math.min(maxW, Math.max(W_MIN, startW + (e.clientX - event.clientX))));
    setMarkWidth(node, mark, width);
  };
  const onUp = async (e) => {
    if (e.pointerId !== event.pointerId) return;
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onUp);
    node.classList.remove('resizing');
    document.body.classList.remove('mark-resizing');
    if (!current || Math.abs(width - startW) < 1) { renderMarks(); return; }
    // Keep the top left corner where it was.
    const clamp = (v) => Math.min(1, Math.max(0, v));
    const freeX = Math.max(1, box.width - width);
    const freeY = Math.max(1, box.height - node.offsetHeight);
    const next = {
      side,
      x: Math.round(clamp(left / freeX) * 10000) / 10000,
      y: Math.round(clamp(top / freeY) * 10000) / 10000,
      w: width,
    };
    const before = placeOf(mark);
    Object.assign(mark, next, { z: topZ() + 1 });
    renderMarks();
    try {
      await moveMark(mark.id, next);
      record({ type: 'place', id: mark.id, before, after: placeOf(mark) });
    } catch (err) {
      if (hooks.onSessionError(err)) return;
      Object.assign(mark, before);
      renderMarks();
      hooks.setStatus(hooks.errorText(err), 'error');
    }
  };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);
}

// ---------- Undo / redo (Ctrl+Z, Ctrl+Shift+Z or Ctrl+Y) ----------

function placeOf(mark) {
  return { side: mark.side, x: mark.x, y: mark.y, w: mark.w, z: mark.z || 0 };
}

function historyOf(key) {
  if (!histories.has(key)) histories.set(key, { undo: [], redo: [] });
  return histories.get(key);
}

function record(entry) {
  if (!current) return;
  const h = historyOf(current.key);
  h.undo.push(entry);
  if (h.undo.length > HISTORY_MAX) h.undo.shift();
  h.redo.length = 0;
}

function typingTarget(target) {
  return target instanceof Element
    && Boolean(target.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]'));
}

function historyKey(event) {
  if (!current || areas.left.node.hidden && areas.right.node.hidden) return;
  if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
  // event.code: the same physical keys work in the Ukrainian layout too.
  const redo = (event.code === 'KeyZ' && event.shiftKey) || event.code === 'KeyY';
  if (event.code !== 'KeyZ' && event.code !== 'KeyY') return;
  // Text fields and the note editor keep their own undo; dialogs too.
  if (typingTarget(event.target) || document.querySelector('dialog[open]')) return;
  const h = historyOf(current.key);
  if (!(redo ? h.redo : h.undo).length) return;
  event.preventDefault();
  stepHistory(redo);
}

async function stepHistory(redo) {
  if (historyBusy || !current) return;
  const target = current;
  const h = historyOf(target.key);
  const entry = (redo ? h.redo : h.undo).pop();
  if (!entry) return;
  historyBusy = true;
  const find = (id) => target.marks.find((m) => m.id === id);
  try {
    if (entry.type === 'place') {
      const mark = find(entry.id);
      if (!mark) throw new Error('gone');
      const to = redo ? entry.after : entry.before;
      Object.assign(mark, to);
      renderMarks();
      await moveMark(mark.id, to);
    } else {
      // Undo of a delete and redo of an addition bring the mark back; the other two remove it.
      const bringBack = (entry.type === 'delete') !== redo;
      if (bringBack) {
        const restored = await restoreMark(entry.mark.id);
        if (current === target && !find(restored.id)) {
          target.marks.push({ ...entry.mark, ...restored });
          renderMarks();
        }
      } else {
        target.marks = target.marks.filter((m) => m.id !== entry.mark.id);
        renderMarks();
        await deleteMark(entry.mark.id);
      }
    }
    (redo ? h.undo : h.redo).push(entry);
  } catch (err) {
    if (err && err.message === 'gone') return;
    if (hooks.onSessionError(err)) return;
    hooks.setStatus(hooks.errorText(err), 'error');
    if (current === target) refreshMarks();
  } finally {
    historyBusy = false;
  }
}

// ---------- «+» in the bottom left corner: what to leave on the margins ----------

function closeAddMenu() {
  if (!addMenu) return;
  addMenu.remove();
  addMenu = null;
  if (addButton) addButton.setAttribute('aria-expanded', 'false');
  document.removeEventListener('mousedown', outsideAddMenu, true);
  document.removeEventListener('keydown', addMenuKey, true);
}

function outsideAddMenu(event) {
  if (addMenu && !addMenu.contains(event.target) && !addButton.contains(event.target)) closeAddMenu();
}

function addMenuKey(event) {
  if (event.key !== 'Escape') return;
  closeAddMenu();
  addButton.focus();
}

function toggleAddMenu() {
  if (addMenu) { closeAddMenu(); return; }
  if (!current) return;
  const node = el('div', 'tb-menu margin-add-menu');
  node.setAttribute('role', 'menu');
  [['text', 'text', 'Текст'], ['draw', 'brush', 'Малюнок'], ['image', 'image', 'Фото / GIF']].forEach(([kind, iconName, label]) => {
    const item = el('button', 'tb-menu-item');
    item.type = 'button';
    item.setAttribute('role', 'menuitem');
    item.append(icon(iconName), el('span', 'mi-label', label));
    item.addEventListener('click', () => { closeAddMenu(); openMarkDialog(kind); });
    node.append(item);
  });
  document.body.append(node);
  const box = addButton.getBoundingClientRect();
  node.style.left = `${box.left}px`;
  node.style.top = `${Math.max(8, box.top - 6 - node.offsetHeight)}px`;
  addMenu = node;
  addButton.setAttribute('aria-expanded', 'true');
  document.addEventListener('mousedown', outsideAddMenu, true);
  document.addEventListener('keydown', addMenuKey, true);
  node.querySelector('.tb-menu-item').focus();
}

// ---------- Dialog: new / edit mark ----------

let dialog = null;

function closeMarkDialog() {
  if (dialog) {
    dialog.node.close();
    dialog.node.remove();
    dialog = null;
  }
}

const KIND_TITLES = {
  text: ['Текст на полях', 'Редагувати текст'],
  draw: ['Малюнок на полях', 'Редагувати малюнок'],
  image: ['Фото / GIF на полях', 'Змінити фото / GIF'],
};

function openMarkDialog(kind, mark = null) {
  if (!current) return;
  closeMarkDialog();
  const node = el('dialog', 'dialog dialog-small mark-dialog');
  const form = el('form', 'dialog-form');
  form.noValidate = true;
  form.append(el('h2', '', KIND_TITLES[kind][mark ? 1 : 0]));
  const status = el('p', 'status');
  status.setAttribute('role', 'status');
  let getData;

  if (kind === 'text') {
    const area = el('textarea', 'mark-textarea');
    area.maxLength = TEXT_MAX;
    area.rows = 5;
    area.value = mark ? mark.data : '';
    area.placeholder = current.user.me ? 'Напиши щось…' : current.user.board ? 'Напиши щось команді…' : 'Напиши щось колезі…';
    const counter = el('span', 'counter muted');
    const count = () => { counter.textContent = `${area.value.length} / ${TEXT_MAX}`; };
    area.addEventListener('input', count);
    count();
    const field = el('label', 'field');
    field.append(el('span', '', 'Текст'), area, counter);
    const frameField = el('label', 'check-field');
    const frameBox = el('input');
    frameBox.type = 'checkbox';
    frameBox.checked = Boolean(mark && mark.frame);
    frameField.append(frameBox, el('span', '', 'Рамка'));
    form.append(field, frameField);
    getData = async () => {
      const value = area.value.trim();
      if (!value) throw new Error('Напиши текст.');
      return { data: value, w: mark ? mark.w : 180, frame: frameBox.checked };
    };
    setTimeout(() => area.focus(), 0);
  } else if (kind === 'draw') {
    const pad = drawingPad(mark ? mark.data : '');
    node.classList.add('dialog-draw');
    form.append(pad.node);
    getData = async () => {
      const out = pad.export();
      if (!out) throw new Error('Спершу щось намалюй.');
      return out;
    };
  } else {
    const picker = imagePicker(mark ? mark.data : '');
    form.append(picker.node);
    getData = async () => {
      const out = picker.value();
      if (!out) throw new Error('Вибери фото або GIF.');
      return out;
    };
  }

  const anon = el('label', 'check-field');
  const box = el('input');
  box.type = 'checkbox';
  box.checked = mark ? mark.anonymous : false;
  anon.append(box, el('span', '', 'Залишити анонімно (ім’я ніхто не побачить)'));
  if (current.user.me) box.checked = false; // on one's own margins anonymity makes no sense
  else form.append(anon);
  form.append(status);

  const actions = el('div', 'actions');
  const save = el('button', 'btn', 'Зберегти');
  save.type = 'submit';
  const cancel = el('button', 'btn btn-ghost', 'Скасувати');
  cancel.type = 'button';
  cancel.addEventListener('click', closeMarkDialog);
  actions.append(save, cancel);
  form.append(actions);

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    let content;
    try {
      content = await getData();
    } catch (err) {
      status.className = 'status error';
      status.textContent = err.message;
      return;
    }
    const target = current;
    if (!target) return;
    let placeTo;
    if (mark) {
      placeTo = { side: mark.side, x: mark.x, y: mark.y };
    } else {
      const side = availableSide('left') || 'left';
      placeTo = { side, x: Math.round(Math.random() * 80 + 10) / 100, y: Math.round(Math.random() * 60 + 5) / 100 };
    }
    save.disabled = true;
    status.className = 'status';
    status.textContent = 'Зберігаю…';
    try {
      const saved = await saveMark({
        id: mark ? mark.id : undefined, profile: target.key, kind,
        data: content.data, w: content.w, anonymous: box.checked, frame: content.frame, ...placeTo,
      });
      if (!mark && !saved.z) saved.z = topZ() + 1;
      if (!mark && current === target) record({ type: 'add', mark: { ...saved } });
      closeMarkDialog();
      if (current !== target) return;
      current.marks = mark
        ? current.marks.map((m) => (m.id === saved.id ? saved : m))
        : [...current.marks, saved];
      renderMarks();
    } catch (err) {
      save.disabled = false;
      if (hooks.onSessionError(err)) { closeMarkDialog(); return; }
      status.className = 'status error';
      status.textContent = hooks.errorText(err);
    }
  });
  node.addEventListener('close', () => { if (dialog && dialog.node === node) { node.remove(); dialog = null; } });
  node.append(form);
  document.body.append(node);
  dialog = { node };
  node.showModal();
}

// A canvas to draw on with the mouse, pen or finger: brush, eraser, fill, line, rectangle,
// ellipse, any colour, five sizes, undo/redo. Exports a trimmed PNG (WebP if PNG is too big).
const DRAW_TOOLS = [
  ['brush', 'brush', 'Пензель'],
  ['eraser', 'eraser', 'Гумка'],
  ['fill', 'fill', 'Заливка'],
  ['line', 'shapeLine', 'Лінія'],
  ['rect', 'shapeRect', 'Прямокутник'],
  ['ellipse', 'shapeCircle', 'Коло'],
];
const PEN_SIZES = [[2, 'Дуже тонкий'], [4, 'Тонкий'], [8, 'Середній'], [14, 'Товстий'], [24, 'Дуже товстий']];

function drawingPad(existing) {
  const W = 480;
  const H = 320;
  const wrap = el('div', 'draw-pad');
  const canvas = el('canvas', 'draw-canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  let color = PEN_COLORS[6]; // blue reads well on both themes
  let size = 4;
  let tool = 'brush';
  const undoStack = [];
  const redoStack = [];
  const snapshot = () => ctx.getImageData(0, 0, W, H);
  const remember = () => {
    undoStack.push(snapshot());
    if (undoStack.length > 40) undoStack.shift();
    redoStack.length = 0;
    syncHistory();
  };
  const isBlank = () => {
    const d = ctx.getImageData(0, 0, W, H).data;
    for (let i = 3; i < d.length; i += 4) if (d[i] > 8) return false;
    return true;
  };

  if (existing && DATA_URL_RE.test(existing)) {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, W / img.width, H / img.height);
      const w = img.width * scale;
      const h = img.height * scale;
      ctx.drawImage(img, (W - w) / 2, (H - h) / 2, w, h);
    };
    img.src = existing;
  }

  const setStroke = () => {
    ctx.globalCompositeOperation = tool === 'eraser' ? 'destination-out' : 'source-over';
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = size;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
  };
  const shape = (a, b) => {
    ctx.beginPath();
    if (tool === 'line') {
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
    } else if (tool === 'rect') {
      ctx.rect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
    } else {
      ctx.ellipse((a.x + b.x) / 2, (a.y + b.y) / 2, Math.abs(b.x - a.x) / 2, Math.abs(b.y - a.y) / 2, 0, 0, Math.PI * 2);
    }
    ctx.stroke();
  };

  let start = null;
  let last = null;
  let base = null; // the picture before a shape is drawn (the shape is redrawn on every move)
  const point = (e) => {
    const r = canvas.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * W, y: ((e.clientY - r.top) / r.height) * H };
  };
  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const p = point(e);
    remember();
    if (tool === 'fill') {
      floodFill(ctx, W, H, Math.floor(p.x), Math.floor(p.y), color);
      return;
    }
    canvas.setPointerCapture(e.pointerId);
    start = p;
    last = p;
    setStroke();
    if (tool === 'brush' || tool === 'eraser') {
      ctx.beginPath();
      ctx.arc(p.x, p.y, size / 2, 0, Math.PI * 2);
      ctx.fill();
    } else {
      base = snapshot();
    }
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!start) return;
    const p = point(e);
    setStroke();
    if (tool === 'brush' || tool === 'eraser') {
      ctx.beginPath();
      ctx.moveTo(last.x, last.y);
      ctx.lineTo(p.x, p.y);
      ctx.stroke();
    } else {
      ctx.putImageData(base, 0, 0);
      shape(start, p);
    }
    last = p;
  });
  const stop = () => {
    start = null;
    base = null;
    ctx.globalCompositeOperation = 'source-over';
  };
  canvas.addEventListener('pointerup', stop);
  canvas.addEventListener('pointercancel', stop);

  const pressed = (list, active) => list.forEach((b) => b.setAttribute('aria-pressed', String(b === active)));

  // Row 1: tools, undo/redo, clear.
  const toolRow = el('div', 'draw-tools');
  const toolButtons = [];
  DRAW_TOOLS.forEach(([name, iconName, label]) => {
    const b = button('draw-tool', iconName, label);
    b.setAttribute('aria-pressed', String(name === tool));
    b.addEventListener('click', () => {
      tool = name;
      pressed(toolButtons, b);
      canvas.dataset.tool = name;
    });
    toolButtons.push(b);
    toolRow.append(b);
  });
  canvas.dataset.tool = tool;
  const undoBtn = button('draw-tool', 'undo', 'Скасувати (Ctrl+Z)');
  const redoBtn = button('draw-tool', 'redo', 'Повторити (Ctrl+Shift+Z)');
  const undo = () => {
    if (!undoStack.length) return;
    redoStack.push(snapshot());
    ctx.putImageData(undoStack.pop(), 0, 0);
    syncHistory();
  };
  const redo = () => {
    if (!redoStack.length) return;
    undoStack.push(snapshot());
    ctx.putImageData(redoStack.pop(), 0, 0);
    syncHistory();
  };
  function syncHistory() {
    undoBtn.disabled = !undoStack.length;
    redoBtn.disabled = !redoStack.length;
  }
  undoBtn.addEventListener('click', undo);
  redoBtn.addEventListener('click', redo);
  const clear = el('button', 'btn btn-ghost btn-small draw-clear', 'Очистити');
  clear.type = 'button';
  clear.addEventListener('click', () => {
    if (isBlank()) return;
    remember();
    ctx.clearRect(0, 0, W, H);
  });
  toolRow.append(el('span', 'draw-sep'), undoBtn, redoBtn, clear);
  syncHistory();

  // Row 2: colours (the last one is any colour) and sizes.
  const colorRow = el('div', 'draw-tools');
  const swatches = [];
  PEN_COLORS.forEach((c) => {
    const sw = el('button', 'pen-swatch');
    sw.type = 'button';
    sw.style.background = c;
    sw.title = 'Колір';
    sw.setAttribute('aria-label', 'Колір');
    sw.setAttribute('aria-pressed', String(c === color));
    sw.addEventListener('click', () => { color = c; pressed(swatches, sw); });
    swatches.push(sw);
    colorRow.append(sw);
  });
  const custom = el('label', 'pen-swatch pen-custom');
  custom.title = 'Свій колір';
  const picker = el('input');
  picker.type = 'color';
  picker.value = '#ff66aa';
  picker.setAttribute('aria-label', 'Свій колір');
  custom.append(picker);
  const pickCustom = () => {
    color = picker.value;
    custom.style.setProperty('--pen-custom', color);
    pressed(swatches, custom);
  };
  picker.addEventListener('input', pickCustom);
  picker.addEventListener('click', pickCustom);
  swatches.push(custom);
  colorRow.append(custom, el('span', 'draw-sep'));
  const sizes = [];
  PEN_SIZES.forEach(([s, label]) => {
    const b = el('button', 'pen-size');
    b.type = 'button';
    b.title = label;
    b.setAttribute('aria-label', label);
    b.setAttribute('aria-pressed', String(s === size));
    const dot = el('span');
    dot.style.width = dot.style.height = `${Math.min(18, s + 2)}px`;
    b.append(dot);
    b.addEventListener('click', () => { size = s; pressed(sizes, b); });
    sizes.push(b);
    colorRow.append(b);
  });
  wrap.append(toolRow, canvas, colorRow);

  // Ctrl+Z / Ctrl+Shift+Z (and Ctrl+Y) inside the dialog undo and redo strokes.
  const onKey = (e) => {
    if (!wrap.isConnected) { document.removeEventListener('keydown', onKey, true); return; }
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    if (e.code === 'KeyZ') { e.preventDefault(); e.stopPropagation(); if (e.shiftKey) redo(); else undo(); }
    else if (e.code === 'KeyY') { e.preventDefault(); e.stopPropagation(); redo(); }
  };
  document.addEventListener('keydown', onKey, true);

  return {
    node: wrap,
    wide: true,
    export() {
      if (isBlank()) return null;
      const box = inkBox(ctx, W, H);
      if (!box) return null;
      let scale = 1;
      for (let i = 0; i < 8; i++) {
        const out = document.createElement('canvas');
        out.width = Math.max(1, Math.round(box.w * scale));
        out.height = Math.max(1, Math.round(box.h * scale));
        out.getContext('2d').drawImage(canvas, box.x, box.y, box.w, box.h, 0, 0, out.width, out.height);
        const candidates = [out.toDataURL('image/png'), out.toDataURL('image/webp', 0.92), out.toDataURL('image/webp', 0.8)];
        const data = candidates.find((d) => DATA_URL_RE.test(d) && d.length <= DATA_MAX);
        if (data) return { data, w: Math.max(40, Math.min(W_MAX, Math.round(box.w))) };
        scale *= 0.8;
      }
      return null;
    },
  };
}

// Fills the area of similar colour around (x, y) (tolerance for anti-aliased edges).
function floodFill(ctx, W, H, x, y, color) {
  if (x < 0 || y < 0 || x >= W || y >= H) return;
  const image = ctx.getImageData(0, 0, W, H);
  const d = image.data;
  const n = parseInt(color.slice(1, 7), 16);
  const fill = [n >> 16, (n >> 8) & 255, n & 255, 255];
  const at = (y * W + x) * 4;
  const target = [d[at], d[at + 1], d[at + 2], d[at + 3]];
  const TOL = 48;
  const same = (i) => {
    // Transparent pixels match each other whatever their RGB.
    if (target[3] < 16) return d[i + 3] < 16 + TOL;
    return Math.abs(d[i] - target[0]) + Math.abs(d[i + 1] - target[1]) + Math.abs(d[i + 2] - target[2])
      + Math.abs(d[i + 3] - target[3]) <= TOL * 2;
  };
  if (fill.every((v, k) => Math.abs(v - target[k]) < 2)) return;
  const seen = new Uint8Array(W * H);
  const stack = [x, y];
  while (stack.length) {
    const py = stack.pop();
    let px = stack.pop();
    while (px >= 0 && !seen[py * W + px] && same((py * W + px) * 4)) px--;
    px++;
    let up = false;
    let down = false;
    while (px < W && !seen[py * W + px] && same((py * W + px) * 4)) {
      const i = (py * W + px) * 4;
      seen[py * W + px] = 1;
      d[i] = fill[0]; d[i + 1] = fill[1]; d[i + 2] = fill[2]; d[i + 3] = 255;
      if (py > 0) {
        const ok = !seen[(py - 1) * W + px] && same(((py - 1) * W + px) * 4);
        if (ok && !up) { stack.push(px, py - 1); up = true; } else if (!ok) up = false;
      }
      if (py < H - 1) {
        const ok = !seen[(py + 1) * W + px] && same(((py + 1) * W + px) * 4);
        if (ok && !down) { stack.push(px, py + 1); down = true; } else if (!ok) down = false;
      }
      px++;
    }
  }
  ctx.putImageData(image, 0, 0);
}

// Bounding box of the non-transparent pixels, with a small padding.
function inkBox(ctx, W, H) {
  const pixels = ctx.getImageData(0, 0, W, H).data;
  let minX = W, minY = H, maxX = -1, maxY = -1;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (pixels[(y * W + x) * 4 + 3] > 8) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) return null;
  const pad = 4;
  const x = Math.max(0, minX - pad);
  const y = Math.max(0, minY - pad);
  return { x, y, w: Math.min(W, maxX + pad + 1) - x, h: Math.min(H, maxY + pad + 1) - y };
}

// Picks a photo or a GIF. A photo is shrunk to fit a sheet cell (JPEG, at most 480 px on the long
// side); a GIF is kept as it is, so it stays animated (up to about 1 MB).
function imagePicker(existing) {
  const wrap = el('div', 'image-pick');
  const preview = el('img', 'image-preview');
  preview.alt = 'Попередній перегляд';
  let value = existing && DATA_URL_RE.test(existing) ? { data: existing, w: null } : null;
  if (value) preview.src = value.data;
  preview.hidden = !value;
  const input = el('input');
  input.type = 'file';
  input.accept = 'image/*';
  input.hidden = true;
  const pick = el('button', 'btn btn-ghost btn-small', value ? 'Вибрати інше' : 'Вибрати фото або GIF');
  pick.type = 'button';
  pick.addEventListener('click', () => input.click());
  const HINT = 'Фото зменшиться до невеликого розміру, GIF лишиться анімованим (до 1 МБ).';
  const note = el('p', 'muted small', HINT);
  input.addEventListener('change', async () => {
    const file = input.files && input.files[0];
    if (!file) return;
    try {
      value = file.type === 'image/gif' ? await readGif(file) : await shrinkImage(file);
      preview.src = value.data;
      preview.hidden = false;
      pick.textContent = 'Вибрати інше';
      note.textContent = HINT;
    } catch (err) {
      note.textContent = err.message === 'gif too large'
        ? 'Цей GIF завеликий: можна до 1 МБ.'
        : 'Не вдалося відкрити цей файл. Спробуй JPEG, PNG або GIF.';
    }
  });
  wrap.append(preview, pick, input, note);
  return {
    node: wrap,
    value() {
      if (!value) return null;
      return { data: value.data, w: value.w || 200 };
    },
  };
}

// A GIF as it is (animation kept), 200 px wide on the margin at first (or less, if it is smaller).
function readGif(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const data = String(reader.result || '');
      if (!DATA_URL_RE.test(data)) { reject(new Error('bad file')); return; }
      if (data.length > GIF_MAX) { reject(new Error('gif too large')); return; }
      const img = new Image();
      img.onload = () => resolve({ data, w: Math.max(40, Math.min(200, img.width)) });
      img.onerror = () => reject(new Error('bad image'));
      img.src = data;
    };
    reader.onerror = () => reject(new Error('bad file'));
    reader.readAsDataURL(file);
  });
}

/** True when any pixel of the picture is not fully opaque (a PNG or WebP with a transparent background). */
function hasTransparency(ctx, canvas) {
  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  for (let i = 3; i < data.length; i += 4) if (data[i] < 255) return true;
  return false;
}

function shrinkImage(file) {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith('image/') || file.size > 15 * 1024 * 1024) { reject(new Error('bad file')); return; }
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      let side = 480; // sharp enough when the picture is made bigger on the margin
      for (let i = 0; i < 6; i++) {
        const scale = Math.min(1, side / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        if (hasTransparency(ctx, canvas)) {
          // A transparent background stays transparent: WebP (or PNG where the browser has no WebP).
          for (const data of [canvas.toDataURL('image/webp', 0.9), canvas.toDataURL('image/webp', 0.75),
            canvas.toDataURL('image/webp', 0.6), canvas.toDataURL('image/png')]) {
            if (/^data:image\/(webp|png);/.test(data) && data.length <= DATA_MAX) {
              resolve({ data, w: Math.min(200, canvas.width) });
              return;
            }
          }
        } else {
          ctx.globalCompositeOperation = 'destination-over'; // JPEG has no transparency: white under the photo
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          for (const q of [0.82, 0.7, 0.58, 0.48]) {
            const data = canvas.toDataURL('image/jpeg', q);
            if (data.length <= DATA_MAX) { resolve({ data, w: Math.min(200, canvas.width) }); return; }
          }
        }
        side = Math.round(side * 0.8);
      }
      reject(new Error('too large'));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('bad image')); };
    img.src = url;
  });
}
