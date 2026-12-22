// Profile margins: colleagues leave text, drawings and pictures on the side margins of a
// profile. The margins are fixed on screen (they do not scroll) and exist only where the
// window is wide enough. All user content goes in with textContent / validated data URLs.
import { listMarks, saveMark, moveMark, deleteMark } from './api.js';
import { icon } from './icons.js';

const MIN_MARGIN = 150; // px: narrower margins are not shown (phones, small windows)
const GAP = 12; // px between a margin and the page column / window edge
const TEXT_MAX = 500;
const DATA_MAX = 44000; // the server accepts up to 45 000 characters
const DATA_URL_RE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/;
const PEN_COLORS = ['#e6e8ec', '#1d2330', '#d1342f', '#d9730d', '#e3c45a', '#1f8a4c', '#2f6fde', '#8b46d6'];

let hooks = { onSessionError: () => false, errorText: (e) => String(e), setStatus: () => {} };
let current = null; // { key, user, marks, token }
let areas = null; // { left: {node, box}, right: {node, box} }
let addButton = null; // the «+» in the bottom left corner: leave text / a drawing / a picture
let addMenu = null;
const W_MIN = 40;
const W_MAX = 600; // the server accepts 40–600 px
const TEXT_BASE_W = 180; // text marks scale their font with the width (180 px = normal size)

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
  addButton = button('margin-add', 'plus', 'Залишити на полях: текст, малюнок або картинку');
  addButton.setAttribute('aria-haspopup', 'true');
  addButton.hidden = true;
  addButton.addEventListener('click', toggleAddMenu);
  document.body.append(addButton);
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
export async function showMargins(user) {
  const token = {};
  current = { key: user.id || user.email, user, marks: [], token };
  layout();
  try {
    const marks = await listMarks(current.key);
    if (!current || current.token !== token) return;
    current.marks = marks;
    renderMarks();
  } catch (err) {
    if (hooks.onSessionError(err)) return;
    if (current && current.token === token) hooks.setStatus(hooks.errorText(err), 'error');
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
  const column = document.querySelector('main.container');
  const top = ($('topbar')?.getBoundingClientRect().bottom || 0) + GAP;
  const bottom = window.innerHeight - GAP;
  if (!column) return { left: null, right: null };
  const rect = column.getBoundingClientRect();
  const left = { left: GAP, top, width: rect.left - GAP, height: bottom - top };
  const right = { left: rect.right, top, width: window.innerWidth - rect.right - GAP, height: bottom - top };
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

function renderMarks() {
  if (!areas) return;
  areas.left.node.replaceChildren();
  areas.right.node.replaceChildren();
  if (!current) return;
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

function topZ() {
  return current ? current.marks.reduce((top, m) => Math.max(top, m.z || 0), 0) : 0;
}

function textScale(width) {
  return Math.min(3, Math.max(0.5, width / TEXT_BASE_W));
}

function place(node, mark, box) {
  const width = Math.min(mark.w || 160, box.width);
  node.style.width = `${width}px`;
  if (mark.kind === 'text') node.style.setProperty('--mark-scale', String(textScale(width)));
  const apply = () => {
    const freeX = Math.max(0, box.width - node.offsetWidth);
    const freeY = Math.max(0, box.height - node.offsetHeight);
    node.style.left = `${Math.round(mark.x * freeX)}px`;
    node.style.top = `${Math.round(mark.y * freeY)}px`;
  };
  apply();
  const img = node.querySelector('img');
  if (img && !img.complete) img.addEventListener('load', apply, { once: true });
}

function authorText(mark) {
  if (mark.anonymous) return mark.mine ? 'Анонімно (це ви)' : 'Анонімно';
  return mark.author_name || 'Колега';
}

function renderMark(mark) {
  const node = el('div', `mark mark-${mark.kind}${mark.can_move ? ' movable' : ''}`);
  node.dataset.id = mark.id;
  if (mark.kind === 'text') {
    node.append(el('div', 'mark-note', mark.data));
  } else if (DATA_URL_RE.test(mark.data)) {
    const img = el('img', 'mark-img');
    img.src = mark.data;
    img.alt = mark.kind === 'draw' ? 'Малюнок' : 'Картинка';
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
    grip.title = 'Потягніть, щоб змінити розмір';
    grip.addEventListener('pointerdown', (e) => startResize(e, node, mark));
    node.append(grip);
  }
  return node;
}

async function removeMark(mark) {
  const what = mark.kind === 'text' ? 'цей текст' : mark.kind === 'draw' ? 'цей малюнок' : 'цю картинку';
  if (!confirm(`Видалити ${what} з поля профілю?`)) return;
  const before = current.marks;
  current.marks = before.filter((m) => m.id !== mark.id);
  renderMarks();
  try {
    await deleteMark(mark.id);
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
    const before = { side: mark.side, x: mark.x, y: mark.y, z: mark.z };
    Object.assign(mark, next, { z: topZ() + 1 });
    renderMarks();
    try {
      await moveMark(mark.id, next);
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
  let width = start.width;
  node.classList.add('resizing');
  node.style.zIndex = '1000';
  document.body.classList.add('mark-resizing');

  const onMove = (e) => {
    if (e.pointerId !== event.pointerId) return;
    width = Math.round(Math.min(maxW, Math.max(W_MIN, start.width + (e.clientX - event.clientX))));
    node.style.width = `${width}px`;
    if (mark.kind === 'text') node.style.setProperty('--mark-scale', String(textScale(width)));
  };
  const onUp = async (e) => {
    if (e.pointerId !== event.pointerId) return;
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onUp);
    node.classList.remove('resizing');
    document.body.classList.remove('mark-resizing');
    if (!current || Math.abs(width - start.width) < 1) { renderMarks(); return; }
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
    const before = { side: mark.side, x: mark.x, y: mark.y, w: mark.w, z: mark.z };
    Object.assign(mark, next, { z: topZ() + 1 });
    renderMarks();
    try {
      await moveMark(mark.id, next);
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
  [['text', 'text', 'Текст'], ['draw', 'brush', 'Малюнок'], ['image', 'image', 'Картинка']].forEach(([kind, iconName, label]) => {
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
  image: ['Картинка на полях', 'Змінити картинку'],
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
    area.placeholder = current.user.me ? 'Напишіть щось…' : 'Напишіть щось колезі…';
    const counter = el('span', 'counter muted');
    const count = () => { counter.textContent = `${area.value.length} / ${TEXT_MAX}`; };
    area.addEventListener('input', count);
    count();
    const field = el('label', 'field');
    field.append(el('span', '', 'Текст'), area, counter);
    form.append(field);
    getData = async () => {
      const value = area.value.trim();
      if (!value) throw new Error('Напишіть текст.');
      return { data: value, w: mark ? mark.w : 180 };
    };
    setTimeout(() => area.focus(), 0);
  } else if (kind === 'draw') {
    const pad = drawingPad(mark ? mark.data : '');
    form.append(pad.node);
    getData = async () => {
      const out = pad.export();
      if (!out) throw new Error('Спершу щось намалюйте.');
      return out;
    };
  } else {
    const picker = imagePicker(mark ? mark.data : '');
    form.append(picker.node);
    getData = async () => {
      const out = picker.value();
      if (!out) throw new Error('Виберіть картинку.');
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
        data: content.data, w: content.w, anonymous: box.checked, ...placeTo,
      });
      if (!mark && !saved.z) saved.z = topZ() + 1;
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

// A small canvas to draw on with the mouse, pen or finger. Exports a trimmed PNG.
function drawingPad(existing) {
  const W = 320;
  const H = 220;
  const wrap = el('div', 'draw-pad');
  const canvas = el('canvas', 'draw-canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  let color = PEN_COLORS[6]; // blue reads well on both themes
  let size = 3;
  let drawn = false;

  if (existing && DATA_URL_RE.test(existing)) {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, W / img.width, H / img.height);
      const w = img.width * scale;
      const h = img.height * scale;
      ctx.drawImage(img, (W - w) / 2, (H - h) / 2, w, h);
      drawn = true;
    };
    img.src = existing;
  }

  let last = null;
  const point = (e) => {
    const r = canvas.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * W, y: ((e.clientY - r.top) / r.height) * H };
  };
  canvas.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    canvas.setPointerCapture(e.pointerId);
    last = point(e);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(last.x, last.y, size / 2, 0, Math.PI * 2);
    ctx.fill();
    drawn = true;
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!last) return;
    const p = point(e);
    ctx.strokeStyle = color;
    ctx.lineWidth = size;
    ctx.beginPath();
    ctx.moveTo(last.x, last.y);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
    last = p;
  });
  const stop = () => { last = null; };
  canvas.addEventListener('pointerup', stop);
  canvas.addEventListener('pointercancel', stop);

  const bar = el('div', 'draw-tools');
  const swatches = [];
  PEN_COLORS.forEach((c) => {
    const sw = el('button', 'pen-swatch');
    sw.type = 'button';
    sw.style.background = c;
    sw.title = 'Колір пензля';
    sw.setAttribute('aria-label', 'Колір пензля');
    sw.setAttribute('aria-pressed', String(c === color));
    sw.addEventListener('click', () => {
      color = c;
      swatches.forEach((s) => s.setAttribute('aria-pressed', String(s === sw)));
    });
    swatches.push(sw);
    bar.append(sw);
  });
  const sizes = [];
  [[2, 'Тонкий'], [4, 'Середній'], [8, 'Товстий']].forEach(([s, label]) => {
    const b = el('button', 'pen-size');
    b.type = 'button';
    b.title = label;
    b.setAttribute('aria-label', label);
    b.setAttribute('aria-pressed', String(s === size));
    const dot = el('span');
    dot.style.width = dot.style.height = `${s + 2}px`;
    b.append(dot);
    b.addEventListener('click', () => {
      size = s;
      sizes.forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    });
    sizes.push(b);
    bar.append(b);
  });
  const clear = el('button', 'btn btn-ghost btn-small', 'Очистити');
  clear.type = 'button';
  clear.addEventListener('click', () => { ctx.clearRect(0, 0, W, H); drawn = false; });
  bar.append(clear);
  wrap.append(canvas, bar);

  return {
    node: wrap,
    export() {
      if (!drawn) return null;
      const box = inkBox(ctx, W, H);
      if (!box) return null;
      let scale = 1;
      for (let i = 0; i < 8; i++) {
        const out = document.createElement('canvas');
        out.width = Math.max(1, Math.round(box.w * scale));
        out.height = Math.max(1, Math.round(box.h * scale));
        out.getContext('2d').drawImage(canvas, box.x, box.y, box.w, box.h, 0, 0, out.width, out.height);
        const data = out.toDataURL('image/png');
        if (data.length <= DATA_MAX) return { data, w: Math.max(40, Math.round(box.w)) };
        scale *= 0.75;
      }
      return null;
    },
  };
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

// Picks a photo and shrinks it to fit a sheet cell (JPEG, at most 480 px on the long side).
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
  const pick = el('button', 'btn btn-ghost btn-small', value ? 'Вибрати іншу' : 'Вибрати картинку');
  pick.type = 'button';
  pick.addEventListener('click', () => input.click());
  const note = el('p', 'muted small', 'Картинка зменшиться до невеликого розміру.');
  input.addEventListener('change', async () => {
    const file = input.files && input.files[0];
    if (!file) return;
    try {
      value = await shrinkImage(file);
      preview.src = value.data;
      preview.hidden = false;
      pick.textContent = 'Вибрати іншу';
      note.textContent = 'Картинка зменшиться до невеликого розміру.';
    } catch (err) {
      note.textContent = 'Не вдалося відкрити цей файл. Спробуйте JPEG або PNG.';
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
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        for (const q of [0.82, 0.7, 0.58, 0.48]) {
          const data = canvas.toDataURL('image/jpeg', q);
          if (data.length <= DATA_MAX) { resolve({ data, w: Math.min(200, canvas.width) }); return; }
        }
        side = Math.round(side * 0.8);
      }
      reject(new Error('too large'));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('bad image')); };
    img.src = url;
  });
}
