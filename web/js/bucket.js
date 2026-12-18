// «Відро»: water gathers under the top bar on the right, now and then a drop falls into a
// grey bucket in the bottom-right corner. Clicking the bucket opens a mini game: catch the
// drops with the bucket (9 positions, arrow keys); one drop on the floor ends the game.
// Records go through the hooks (listScores / submitScore), the rest runs in the browser.

const GAME = 'bucket';
const COLUMNS = 9;
const MIN_SIDE = 110; // px of free space right of the page column for the water and bucket
const SVG_NS = 'http://www.w3.org/2000/svg';

let hooks = {
  listScores: async () => ({ top: [], best: 0 }),
  submitScore: async () => ({ top: [], best: 0 }),
  onSessionError: () => false,
  errorText: (e) => String(e),
};

let ambient = null; // { layer, film, bulge, bucket, timer, visible }
let game = null;

const reduceMotion = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function svg(tag, attrs = {}) {
  const node = document.createElementNS(SVG_NS, tag);
  Object.entries(attrs).forEach(([k, v]) => node.setAttribute(k, String(v)));
  return node;
}

// A grey bucket drawn with SVG (also used in the game, scaled).
function bucketSvg(className) {
  const s = svg('svg', { viewBox: '0 0 64 60', class: className, 'aria-hidden': 'true' });
  s.append(
    svg('path', { d: 'M14 18 Q32 -6 50 18', class: 'bk-handle' }),
    svg('path', { d: 'M8 18 H56 L50 56 Q50 58 48 58 H16 Q14 58 14 56 Z', class: 'bk-body' }),
    svg('ellipse', { cx: 32, cy: 18, rx: 24, ry: 5, class: 'bk-rim' }),
    svg('ellipse', { cx: 32, cy: 19, rx: 20, ry: 3, class: 'bk-water' }),
    svg('path', { d: 'M12 30 H52', class: 'bk-band' }),
    svg('path', { d: 'M13.6 46 H50.4', class: 'bk-band' }),
  );
  return s;
}

export function initBucket(options) {
  hooks = { ...hooks, ...options };
  const layer = el('div', 'rain-layer');
  layer.hidden = true;
  const film = el('div', 'rain-film');
  const bulge = el('div', 'rain-bulge');
  const small1 = el('div', 'rain-bulge small');
  const small2 = el('div', 'rain-bulge small two');
  film.append(bulge, small1, small2);
  const bucket = el('button', 'rain-bucket');
  bucket.type = 'button';
  bucket.title = 'Відро. Натисніть, щоб зіграти: ловіть краплі';
  bucket.setAttribute('aria-label', 'Мінігра «Відро»: ловіть краплі');
  bucket.append(bucketSvg('bucket-svg'));
  bucket.addEventListener('click', openGame);
  layer.append(film, bucket);
  document.body.append(layer);
  ambient = { layer, film, bulge, small: [small1, small2], bucket, timer: null, visible: false };
  window.addEventListener('resize', () => { layoutAmbient(); if (game) layoutGame(); });
}

// Shown on the main screen only (after sign-in).
export function setBucketVisible(visible) {
  if (!ambient) return;
  ambient.visible = visible;
  layoutAmbient();
  if (!visible) closeGame();
}

function sideBox() {
  const column = document.querySelector('main.container');
  const topbar = document.getElementById('topbar');
  if (!column) return null;
  const right = column.getBoundingClientRect().right;
  const top = topbar ? topbar.getBoundingClientRect().bottom : 0;
  const width = window.innerWidth - right;
  return { left: right, top, width, height: window.innerHeight - top };
}

function layoutAmbient() {
  const box = sideBox();
  const show = ambient.visible && box && box.width >= MIN_SIDE;
  ambient.layer.hidden = !show;
  clearTimeout(ambient.timer);
  if (!show) return;
  Object.assign(ambient.layer.style, {
    left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px`,
  });
  if (!reduceMotion()) scheduleDrip(1500 + Math.random() * 2000);
}

// The big bulge grows for a few seconds, then lets go of a drop that falls into the bucket.
function scheduleDrip(delay) {
  clearTimeout(ambient.timer);
  ambient.timer = setTimeout(drip, delay);
}

function drip() {
  if (ambient.layer.hidden || game) return scheduleDrip(4000);
  const { bulge, bucket, layer } = ambient;
  const grow = 3200;
  bulge.getAnimations().forEach((a) => a.cancel());
  bulge.animate([
    { transform: 'translateX(-50%) scale(0.25, 0.2)' },
    { transform: 'translateX(-50%) scale(0.85, 0.8)', offset: 0.75 },
    { transform: 'translateX(-50%) scale(1, 1.35)' },
  ], { duration: grow, easing: 'ease-in', fill: 'forwards' });
  ambient.timer = setTimeout(() => {
    bulge.animate([
      { transform: 'translateX(-50%) scale(1, 1.35)' },
      { transform: 'translateX(-50%) scale(0.3, 0.25)' },
    ], { duration: 260, easing: 'ease-out', fill: 'forwards' });
    const drop = el('div', 'rain-drop');
    layer.append(drop);
    const fromY = 10;
    const bucketTop = bucket.offsetTop + bucket.offsetHeight * 0.3;
    const distance = Math.max(40, bucketTop - fromY);
    const fall = drop.animate([
      { transform: `translate(-50%, ${fromY}px) scale(0.8, 1.1)` },
      { transform: `translate(-50%, ${distance}px) scale(0.85, 1.35)` },
    ], { duration: Math.min(1400, 300 + Math.sqrt(distance) * 32), easing: 'cubic-bezier(.55,0,1,.45)' });
    fall.onfinish = () => {
      drop.remove();
      bucket.classList.remove('splash');
      void bucket.offsetWidth; // restart the ripple animation
      bucket.classList.add('splash');
    };
    scheduleDrip(4000 + Math.random() * 5000);
  }, grow);
}

// ---------- Game ----------

function openGame() {
  if (game) return;
  const overlay = el('div', 'bucket-game');
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', 'Мінігра «Відро»');
  const field = el('div', 'bg-field');
  const canvas = el('canvas', 'bg-canvas');
  const message = el('div', 'bg-message');
  const close = el('button', 'bg-close', '✕');
  close.type = 'button';
  close.title = 'Закрити (Esc)';
  close.setAttribute('aria-label', 'Закрити гру');
  close.addEventListener('click', closeGame);
  field.append(canvas, message, close);

  const panel = el('div', 'bg-panel');
  const scoreBox = el('div', 'bg-score');
  const scoreLabel = el('span', 'bg-score-label', 'Рахунок');
  const scoreValue = el('span', 'bg-score-value', '0');
  const levelValue = el('span', 'bg-level muted', '');
  scoreBox.append(scoreLabel, scoreValue, levelValue);
  const boardTitle = el('h3', 'bg-board-title', 'Рекорди');
  const board = el('ol', 'bg-board');
  const boardNote = el('p', 'bg-board-note muted', 'Завантаження…');
  panel.append(scoreBox, boardTitle, board, boardNote);

  overlay.append(field, panel);
  document.body.append(overlay);
  document.body.classList.add('game-open');

  game = {
    overlay, field, canvas, message, panel, scoreValue, levelValue, board, boardNote,
    state: 'idle', bucket: Math.floor(COLUMNS / 2), drops: [], splashes: [],
    score: 0, elapsed: 0, spawnIn: 0, interval: 1100, raf: 0, last: 0, best: 0, focusBefore: document.activeElement,
  };
  layoutGame();
  requestAnimationFrame(() => overlay.classList.add('open'));
  document.addEventListener('keydown', gameKey, true);
  canvas.addEventListener('pointerdown', gamePointer);
  showMessage('start');
  draw();
  loadBoard();
}

function closeGame() {
  if (!game) return;
  const g = game;
  game = null;
  cancelAnimationFrame(g.raf);
  document.removeEventListener('keydown', gameKey, true);
  document.body.classList.remove('game-open');
  g.overlay.classList.remove('open');
  setTimeout(() => g.overlay.remove(), 350);
  if (g.focusBefore && g.focusBefore.focus) g.focusBefore.focus();
}

function layoutGame() {
  const column = document.querySelector('main.container');
  const topbar = document.getElementById('topbar');
  const top = (topbar ? topbar.getBoundingClientRect().bottom : 0) + 16;
  const rect = column.getBoundingClientRect();
  const left = rect.left + 16;
  const width = Math.max(260, rect.width - 32);
  const height = Math.max(260, window.innerHeight - top - 16);
  Object.assign(game.field.style, { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` });
  const side = window.innerWidth - rect.right;
  game.panel.classList.toggle('inside', side < 200);
  if (side >= 200) {
    Object.assign(game.panel.style, { left: `${rect.right + 8}px`, top: `${top}px`, width: `${Math.min(260, side - 24)}px`, right: '' });
  } else {
    Object.assign(game.panel.style, { left: '', right: `${window.innerWidth - (left + width) + 12}px`, top: `${top + 12}px`, width: '190px' });
  }
  const dpr = window.devicePixelRatio || 1;
  game.canvas.width = Math.round(width * dpr);
  game.canvas.height = Math.round(height * dpr);
  game.canvas.style.width = `${width}px`;
  game.canvas.style.height = `${height}px`;
  game.w = width;
  game.h = height;
  game.dpr = dpr;
  draw();
}

function showMessage(kind, extra = {}) {
  const box = game.message;
  box.replaceChildren();
  box.hidden = false;
  if (kind === 'start') {
    box.append(el('h2', '', 'Відро'),
      el('p', '', 'Ловіть краплі відром. Рухайте його стрілками ← → (на телефоні — торкайтесь лівої чи правої половини).'),
      el('p', 'muted', 'Одна крапля на підлозі — і гра закінчена. Що довше тримаєтесь, то швидше ростуть очки.'));
  } else {
    box.append(el('h2', '', 'Крапля на підлозі!'), el('p', 'bg-final', `Рахунок: ${extra.score}`));
    if (extra.record) box.append(el('p', 'bg-record', 'Новий особистий рекорд!'));
  }
  const start = el('button', 'btn', kind === 'start' ? 'Почати' : 'Ще раз');
  start.type = 'button';
  start.addEventListener('click', startGame);
  const close = el('button', 'btn btn-ghost', 'Закрити');
  close.type = 'button';
  close.addEventListener('click', closeGame);
  const actions = el('div', 'actions');
  actions.append(start, close);
  box.append(actions, el('p', 'bg-hint muted', 'Пробіл — почати, Esc — вийти'));
  setTimeout(() => start.focus(), 0);
}

function startGame() {
  if (!game) return;
  Object.assign(game, {
    state: 'play', drops: [], splashes: [], score: 0, elapsed: 0, spawnIn: 600, interval: 1100,
    bucket: Math.floor(COLUMNS / 2), last: performance.now(),
  });
  game.message.hidden = true;
  game.canvas.focus?.();
  cancelAnimationFrame(game.raf);
  game.raf = requestAnimationFrame(tick);
}

function level() {
  return 1 + Math.floor(game.elapsed / 10);
}

function tick(now) {
  if (!game || game.state !== 'play') return;
  const dt = Math.min(0.05, (now - game.last) / 1000);
  game.last = now;
  game.elapsed += dt;
  // Points per second grow with the level (every 10 s).
  game.score += dt * 10 * level();

  game.spawnIn -= dt * 1000;
  if (game.spawnIn <= 0) {
    game.drops.push({ col: Math.floor(Math.random() * COLUMNS), y: -20 });
    game.interval = Math.max(300, game.interval * 0.97);
    game.spawnIn = game.interval;
  }
  const speed = game.h * (0.42 + Math.min(0.6, game.elapsed * 0.012)); // px per second
  const catchY = game.h - bucketSize().h * 0.85;
  for (const drop of game.drops) {
    drop.y += speed * dt;
    if (!drop.done && drop.y >= catchY) {
      if (drop.col === game.bucket) {
        drop.done = true;
        game.splashes.push({ col: drop.col, t: 0, inBucket: true });
      } else if (drop.y >= game.h - 6) {
        drop.done = true;
        game.splashes.push({ col: drop.col, t: 0, inBucket: false });
        return gameOver();
      }
    }
  }
  game.drops = game.drops.filter((d) => !d.done);
  game.splashes.forEach((s) => { s.t += dt; });
  game.splashes = game.splashes.filter((s) => s.t < 0.5);
  game.scoreValue.textContent = String(Math.floor(game.score));
  game.levelValue.textContent = `Рівень ${level()}`;
  draw();
  game.raf = requestAnimationFrame(tick);
}

async function gameOver() {
  game.state = 'over';
  draw();
  const g = game;
  const score = Math.floor(g.score);
  g.scoreValue.textContent = String(score);
  showMessage('over', { score, record: score > g.best && score > 0 });
  try {
    const board = await hooks.submitScore(GAME, score);
    if (game === g) renderBoard(board);
  } catch (err) {
    if (hooks.onSessionError(err)) return;
    if (game === g) g.boardNote.textContent = `Рекорд не збережено: ${hooks.errorText(err)}`;
  }
}

function bucketSize() {
  const colW = game.w / COLUMNS;
  const w = Math.min(colW * 0.86, 72);
  return { w, h: w * 0.94 };
}

function colX(col) {
  return (col + 0.5) * (game.w / COLUMNS);
}

function cssVar(name, fallback) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}

function draw() {
  if (!game || !game.w) return;
  const ctx = game.canvas.getContext('2d');
  const { w, h } = game;
  ctx.setTransform(game.dpr, 0, 0, game.dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  const line = cssVar('--border', '#2c323d');
  const water = cssVar('--c-blue', '#79a8ff');
  // Column guides and the floor.
  ctx.strokeStyle = line;
  ctx.lineWidth = 1;
  ctx.setLineDash([2, 6]);
  for (let i = 1; i < COLUMNS; i++) {
    const x = Math.round(i * (w / COLUMNS)) + 0.5;
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
  }
  ctx.setLineDash([]);
  ctx.fillStyle = line;
  ctx.fillRect(0, h - 4, w, 4);
  // Drops (tear shapes).
  ctx.fillStyle = water;
  for (const d of game.drops) drawDrop(ctx, colX(d.col), d.y, Math.min(11, w / COLUMNS / 5));
  // Splashes.
  for (const s of game.splashes) {
    const p = s.t / 0.5;
    ctx.strokeStyle = water;
    ctx.globalAlpha = 1 - p;
    ctx.lineWidth = 2;
    const y = s.inBucket ? h - bucketSize().h * 0.82 : h - 6;
    ctx.beginPath();
    ctx.ellipse(colX(s.col), y, 6 + p * 22, 2 + p * 5, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
  // The bucket.
  const b = bucketSize();
  drawBucket(ctx, colX(game.bucket), h - 4, b.w, b.h);
}

function drawDrop(ctx, x, y, r) {
  ctx.beginPath();
  ctx.moveTo(x, y - r * 2.2);
  ctx.bezierCurveTo(x + r * 0.4, y - r * 1.2, x + r, y - r * 0.4, x + r, y + r * 0.2);
  ctx.arc(x, y + r * 0.2, r, 0, Math.PI);
  ctx.bezierCurveTo(x - r, y - r * 0.4, x - r * 0.4, y - r * 1.2, x, y - r * 2.2);
  ctx.fill();
}

function drawBucket(ctx, cx, bottom, w, h) {
  const top = bottom - h;
  const grey = cssVar('--muted', '#9aa2ae');
  ctx.fillStyle = grey;
  ctx.strokeStyle = grey;
  ctx.lineWidth = 2;
  ctx.beginPath(); // handle
  ctx.moveTo(cx - w * 0.3, top + h * 0.15);
  ctx.quadraticCurveTo(cx, top - h * 0.35, cx + w * 0.3, top + h * 0.15);
  ctx.stroke();
  ctx.globalAlpha = 0.85;
  ctx.beginPath(); // body
  ctx.moveTo(cx - w / 2, top + h * 0.15);
  ctx.lineTo(cx + w / 2, top + h * 0.15);
  ctx.lineTo(cx + w * 0.38, bottom);
  ctx.lineTo(cx - w * 0.38, bottom);
  ctx.closePath();
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.fillStyle = cssVar('--c-blue', '#79a8ff');
  ctx.beginPath(); // water in it
  ctx.ellipse(cx, top + h * 0.17, w * 0.42, h * 0.06, 0, 0, Math.PI * 2);
  ctx.fill();
}

function move(delta) {
  if (!game) return;
  game.bucket = Math.max(0, Math.min(COLUMNS - 1, game.bucket + delta));
  draw();
}

function gameKey(event) {
  if (!game) return;
  if (event.key === 'Escape') { event.preventDefault(); closeGame(); return; }
  if (game.state === 'play') {
    if (event.key === 'ArrowLeft' || event.key === 'a' || event.key === 'ф') { event.preventDefault(); move(-1); }
    if (event.key === 'ArrowRight' || event.key === 'd' || event.key === 'в') { event.preventDefault(); move(1); }
  } else if (event.key === ' ' && !game.message.hidden && event.target.tagName !== 'BUTTON') {
    event.preventDefault();
    startGame();
  }
}

function gamePointer(event) {
  if (!game || game.state !== 'play') return;
  const r = game.canvas.getBoundingClientRect();
  move(event.clientX - r.left < r.width / 2 ? -1 : 1);
}

async function loadBoard() {
  const g = game;
  try {
    const board = await hooks.listScores(GAME);
    if (game === g) renderBoard(board);
  } catch (err) {
    if (hooks.onSessionError(err)) return;
    if (game === g) g.boardNote.textContent = hooks.errorText(err);
  }
}

function renderBoard(board) {
  game.best = board.best || 0;
  game.board.replaceChildren(...(board.top || []).map((row) => {
    const item = el('li', row.me ? 'me' : '');
    item.append(el('span', 'bg-name', row.name), el('span', 'bg-points', String(row.score)));
    return item;
  }));
  game.boardNote.textContent = (board.top || []).length
    ? `Ваш рекорд: ${game.best}`
    : 'Рекордів ще немає. Будьте першими!';
}
