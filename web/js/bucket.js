// «Відро»: water gathers under the top bar on the right, now and then a drop falls into a
// grey bucket in the bottom-right corner. Clicking the bucket opens a mini game: catch the
// drops with the bucket (7 positions, arrow keys); one drop on the floor ends the game.
// Records go through the hooks (listScores / submitScore), the rest runs in the browser.

const GAME = 'bucket';
const COLUMNS = 7;
const SPOTS = 7; // places along the ceiling where drops form
const START_INTERVAL = 1650; // ms between drops at the start
// Drops come more often over time, fast at first and then ever more slowly:
// interval(t) = MIN + (START - MIN) * e^(-t / TAU). The start matches the old pace (×0.97 a drop).
const MIN_INTERVAL = 520; // ms: the limit the pace approaches
const INTERVAL_TAU = 38; // s
const MAX_JUMP = 4; // a new drop falls at most this many columns away from the previous one
const MIN_SIDE = 110; // px of free space right of the page column for the water and bucket
const SVG_NS = 'http://www.w3.org/2000/svg';

let hooks = {
  listScores: async () => ({ top: [], best: 0 }),
  submitScore: async () => ({ top: [], best: 0 }),
  onSessionError: () => false,
  errorText: (e) => String(e),
};

// Every 10 000 points the next drop is an ice cube (caught like a drop; on the floor it ends
// the game too). The picture is drawn 32 × 32, its centre 5.5 px above the drop's point.
const ICE_EVERY = 10000;
const ICE_SIZE = 32;
const iceImage = new Image();
iceImage.src = new URL('../img/ice.svg', import.meta.url).href;

// Records: the last ones seen are kept on this device and shown at once; the server is asked
// again quietly when it does not answer. A score not saved yet is kept and sent again.
const BOARD_KEY = 'tn_board';
const PENDING_KEY = 'tn_score_pending';
const RETRY_MS = [2000, 5000, 10000, 20000];

function readJson(key) {
  try { return JSON.parse(localStorage.getItem(key)); } catch (err) { return null; }
}

function writeJson(key, value) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch (err) { /* storage blocked: nothing kept */ }
}

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

let ambient = null; // the water and bucket at the right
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
// The bucket («Е»): two tones of zinc, one band, a highlight, a slightly tilted handle.
// Shapes in a 60×60 box (x 2…62, y -1…59); used by the SVG on the page and the game canvas.
const BK = {
  handle: 'M12 18 Q16 2 36 4 Q50 6 52 18',
  body: 'M10 17 H54 L49 54 Q48.6 57 45.6 57 H18.4 Q15.4 57 15 54 Z',
  light: 'M10 17 H32 V57 H18.4 Q15.4 57 15 54 Z',
  band: 'M12.4 36 H51.6',
  shine: 'M18.5 21 L21 53',
};
const BK_COLORS = { handle: '#8a95a2', body: '#a7b2be', light: '#c3ccd5', band: '#8a95a2', shine: '#eef2f6', rim: '#d3dbe2' };

function bucketSvg(className) {
  const s = svg('svg', { viewBox: '2 -1 60 60', class: className, 'aria-hidden': 'true' });
  s.append(
    svg('path', { d: BK.handle, fill: 'none', stroke: BK_COLORS.handle, 'stroke-width': 2, 'stroke-linecap': 'round' }),
    svg('path', { d: BK.body, fill: BK_COLORS.body }),
    svg('path', { d: BK.light, fill: BK_COLORS.light }),
    svg('path', { d: BK.band, stroke: BK_COLORS.band, 'stroke-width': 1.5 }),
    svg('path', { d: BK.shine, stroke: BK_COLORS.shine, 'stroke-width': 3.2, 'stroke-linecap': 'round', opacity: 0.9 }),
    svg('ellipse', { cx: 32, cy: 17, rx: 23, ry: 4.2, fill: BK_COLORS.rim }),
    svg('ellipse', { cx: 32, cy: 17, rx: 19, ry: 3.2, class: 'bk-water' }),
  );
  return s;
}

export function initBucket(options) {
  hooks = { ...hooks, ...options };
  const layer = el('div', 'rain-layer');
  layer.hidden = true;
  const canvas = el('canvas', 'rain-canvas');
  const bucket = el('button', 'rain-bucket');
  bucket.type = 'button';
  bucket.title = 'Допомогти Сантьяго';
  bucket.setAttribute('aria-label', 'Допомогти Сантьяго: мінігра «Відро»');
  bucket.append(bucketSvg('bucket-svg'));
  bucket.addEventListener('click', openGame);
  // In front of the bucket: the plop on its water (the same as in the game).
  const front = document.createElement('canvas');
  front.className = 'rain-canvas rain-front';
  front.setAttribute('aria-hidden', 'true');
  layer.append(canvas, bucket, front);
  document.body.append(layer);
  ambient = {
    layer, canvas, front, bucket, visible: false, raf: 0, last: 0, w: 0, h: 0, dpr: 1,
    point: -1, phase: 'rest', phaseT: 0, pinch: 0, time: 0, growFor: 4, restFor: 1.5, amp: 0, recoil: 0,
    drop: null, splashes: [], seeds: Array.from({ length: SPOTS }, () => Math.random() * Math.PI * 2),
  };
  window.addEventListener('resize', () => { layoutAmbient(); if (game) layoutGame(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) layoutAmbient(); });
  // The top bar can change height (fonts, avatar): the layer follows it, the canvas follows the layer.
  if (window.ResizeObserver) {
    new ResizeObserver(() => {
      if (!layer.hidden && Math.abs(layer.clientHeight - ambient.h) > 0.5) layoutAmbient();
    }).observe(layer);
  }
}

// Shown on the main screen only (after sign-in).
export function setBucketVisible(visible) {
  if (!ambient) return;
  ambient.visible = visible;
  layoutAmbient();
  if (!visible) closeGame();
}

// The water and the bucket are fixed to the window: the layer starts right under the top bar
// (CSS: top = --topbar-h) and fills the free space right of the page column.
function layoutAmbient() {
  const a = ambient;
  const column = document.querySelector('main.container');
  const left = column ? column.getBoundingClientRect().right : document.documentElement.clientWidth;
  const width = document.documentElement.clientWidth - left;
  const show = a.visible && Boolean(column) && width >= MIN_SIDE;
  a.layer.hidden = !show;
  cancelAnimationFrame(a.raf);
  a.raf = 0;
  if (!show) return;
  a.layer.style.left = `${left}px`;
  const dpr = window.devicePixelRatio || 1;
  a.w = width;
  a.h = a.layer.clientHeight;
  a.dpr = dpr;
  a.canvas.width = Math.round(a.w * dpr);
  a.canvas.height = Math.round(a.h * dpr);
  a.canvas.style.width = `${a.w}px`;
  a.canvas.style.height = `${a.h}px`;
  a.front.width = a.canvas.width;
  a.front.height = a.canvas.height;
  a.front.style.width = a.canvas.style.width;
  a.front.style.height = a.canvas.style.height;
  if (a.point < 0) a.point = Math.floor(Math.random() * SPOTS);
  a.last = performance.now();
  if (reduceMotion()) drawAmbient(a.last / 1000);
  else a.raf = requestAnimationFrame(ambientFrame);
}

// Seven places along the ceiling where water can gather; the last one is right above the bucket,
// drops from the others fall past it to the floor.
function bucketX() {
  const { bucket } = ambient;
  return bucket.offsetWidth ? bucket.offsetLeft + bucket.offsetWidth / 2 : ambient.w - 44;
}

function spotX(i) {
  const last = bucketX();
  const first = Math.min(48, last * 0.4);
  return first + i * ((last - first) / (SPOTS - 1));
}

function bucketMouthY() {
  const { bucket } = ambient;
  return bucket.offsetTop + bucket.offsetHeight * 0.3;
}

function floorY() {
  const { bucket } = ambient;
  return bucket.offsetTop + bucket.offsetHeight * 0.96;
}

function nextPoint() {
  const a = ambient;
  let p = Math.floor(Math.random() * (SPOTS - 1));
  if (p >= a.point) p += 1;
  a.point = p;
  a.phase = 'grow';
  a.phaseT = 0;
  a.growFor = 3.5 + Math.random() * 2.5;
}

function ambientFrame(now) {
  const a = ambient;
  a.raf = 0;
  if (!a || a.layer.hidden) return;
  // About 30 frames a second is smooth enough for slow water and saves the battery.
  if (now - a.last >= 30) {
    const dt = Math.min(0.1, (now - a.last) / 1000);
    a.last = now;
    a.time = now / 1000;
    if (!game) stepAmbient(dt);
    drawAmbient(now / 1000);
  }
  a.raf = requestAnimationFrame(ambientFrame);
}

function stepAmbient(dt) {
  const a = ambient;
  a.phaseT += dt;
  if (a.phase === 'rest') {
    a.amp = Math.max(0, a.amp - dt * 4);
    if (a.phaseT >= a.restFor) nextPoint();
  } else if (a.phase === 'grow') {
    const p = Math.min(1, a.phaseT / a.growFor);
    a.amp = p * p * (3 - 2 * p); // slow start, slow finish: the water gathers
    a.pinch = Math.max(0, (p - PINCH_FROM) / (1 - PINCH_FROM)) ** 2; // the neck closes faster and faster
    if (p >= 1) {
      // The drop lets go; the water above springs back like jelly.
      const x = spotX(a.point);
      a.drop = { x, y: surface(x, a.time) + REST + DROP_R * 2.2, v: 0, r: DROP_R };
      a.phase = 'recoil';
      a.recoil = 1;
      a.pinch = 0;
      a.phaseT = 0;
    }
  } else if (a.phase === 'recoil') {
    a.amp = 0;
    a.recoil = Math.exp(-3.2 * a.phaseT) * Math.cos(13 * a.phaseT);
    if (a.phaseT > 1.6) {
      a.recoil = 0;
      a.phase = 'rest';
      a.phaseT = 0;
      a.restFor = 0.8 + Math.random() * 2.2;
    }
  }
  if (a.drop) {
    const d = a.drop;
    d.v += 1500 * dt; // gravity, px/s²
    d.y += d.v * dt;
    const inBucket = Math.abs(d.x - bucketX()) < 14;
    const bottom = inBucket ? bucketMouthY() : floorY();
    if (d.y + d.r >= bottom) {
      a.splashes.push({ x: d.x, y: bottom, t: 0, floor: !inBucket });
      a.drop = null;
    }
  }
  a.splashes.forEach((sp) => { sp.t += dt; });
  a.splashes = a.splashes.filter((sp) => sp.t < (sp.floor ? 1.6 : PLOP_TIME));
}

const THINNER = 1.4; // the layer (its thickness, waves and sags) is this many times thinner than before
const WATER_ALPHA = 0.72; // one colour for the water, the gathering drop and the falling drop
const TAPER = 40; // px: at the left edge the water thins out to nothing

const DROP_R = 3.25; // radius of the drop, px
const DROP_H = DROP_R * 3.4; // its height from the pointed top to the bottom
const REST = 2; // px: the swell left on the water when the drop lets go
const HANG = REST + DROP_H; // how far the water hangs down at that moment
const SWELL = 11; // half-width of the swell, px
const PINCH_FROM = 0.78; // part of the gathering time after which the neck starts to form

// The water hanging down at a spot is described by its half-width at each depth z below the edge
// of the water. A swell is a soft bump: flat where it leaves the water, round at the tip.
function swellWidth(z, depth, width) {
  return width * Math.sqrt(Math.max(0, 1 - Math.cbrt(z / depth)));
}

// Half-width of the falling drop (the outline of drawDrop) at height h below its pointed top.
const DROP_PROFILE = Array.from({ length: 65 }, (_, i) => {
  const t = i / 64;
  const s = 1 - t;
  const top = DROP_R * 2.2;
  return {
    h: 3 * s * s * t * top * 0.45 + 3 * s * t * t * (top - DROP_R * 0.4) + t * t * t * (top + DROP_R * 0.2),
    w: 3 * s * s * t * DROP_R * 0.4 + 3 * s * t * t * DROP_R + t * t * t * DROP_R,
  };
});

function dropWidth(h) {
  const last = DROP_PROFILE[DROP_PROFILE.length - 1];
  if (h >= last.h) return Math.sqrt(Math.max(0, DROP_R * DROP_R - (h - last.h) ** 2));
  const i = DROP_PROFILE.findIndex((q) => q.h > h);
  const p = DROP_PROFILE[i - 1];
  const q = DROP_PROFILE[i];
  return p.w + ((q.w - p.w) * (h - p.h)) / (q.h - p.h);
}

// The gathering water: first a wide low swell, then longer and narrower; near the end a neck forms
// (pinch 0…1). At pinch = 1 the lower part is exactly the falling drop and the upper part exactly
// the swell that springs back, so nothing jumps when the drop lets go.
function hanging() {
  const a = ambient;
  const depth = a.amp * HANG;
  const width = SWELL + 5 * (1 - a.amp);
  const pinch = a.pinch;
  return {
    depth,
    width,
    at(z) {
      const swell = swellWidth(z, depth, width);
      if (!pinch) return swell;
      // The two parts meet softly while the neck is still wide (the mean over a few depths around z).
      const soft = Math.min((1 - pinch) * 3, z, depth - z);
      let parted = 0;
      for (let i = -3; i <= 3; i++) {
        const q = z + (soft * i) / 3;
        parted += (q < REST ? swellWidth(q, REST, width) : dropWidth(q - REST)) / 7;
      }
      return swell + (parted - swell) * pinch;
    },
  };
}

// Bottom edge of the water at x: slow waves and small sags at the seven spots, and the swell
// springing back after a drop.
function surface(x, t) {
  const a = ambient;
  let y = 5.6 + 0.8 * Math.sin(x * 0.03 + t * 0.5) + 0.55 * Math.sin(x * 0.071 - t * 0.75 + 1.3)
    + 0.3 * Math.sin(x * 0.15 + t * 1.05);
  for (let i = 0; i < SPOTS; i++) {
    const dx = x - spotX(i);
    const sag = 1.4 + 0.8 * Math.sin(t * 0.6 + a.seeds[i]);
    y += sag * Math.exp(-(dx * dx) / 220);
  }
  y /= THINNER;
  if (a.point >= 0 && a.phase === 'recoil') {
    const u = (x - spotX(a.point)) / SWELL;
    if (Math.abs(u) < 1) y += REST * a.recoil * (1 - u * u) ** 3;
  }
  // The left edge thins out smoothly instead of being cut off.
  const k = Math.min(1, Math.max(0, x / TAPER));
  return Math.max(0.7, y) * k * k * (3 - 2 * k);
}

function drawAmbient(t) {
  const a = ambient;
  const ctx = a.canvas.getContext('2d');
  ctx.setTransform(a.dpr, 0, 0, a.dpr, 0, 0);
  ctx.clearRect(0, 0, a.w, a.h);
  const water = cssVar('--c-blue', '#79a8ff');

  const color = withAlpha(water, WATER_ALPHA);
  ctx.fillStyle = color;

  // The water, the drop gathering under it and the falling drop: one shape filled once, so it is
  // all one colour, also while the drop is still leaving the water.
  ctx.beginPath();
  ctx.moveTo(0, 0);
  const x0 = a.point >= 0 ? spotX(a.point) : 0;
  const hang = a.phase === 'grow' && a.amp > 0 ? hanging() : null;
  const from = hang ? x0 - hang.width : a.w;
  const to = hang ? x0 + hang.width : a.w;
  for (let x = 0; x < from; x += 1) ctx.lineTo(x, surface(x, t));
  if (hang) {
    const middle = surface(x0, t);
    const steps = 64;
    const point = (i, side) => {
      const k = Math.sin((i / steps) * Math.PI / 2); // denser near the round tip
      const z = hang.depth * k * k * (2 - k);
      const x = x0 + side * hang.at(z);
      const edge = surface(x, t);
      ctx.lineTo(x, edge + (middle - edge) * (z / hang.depth) + z);
    };
    for (let i = 0; i <= steps; i++) point(i, -1);
    for (let i = steps; i >= 0; i--) point(i, 1);
  }
  for (let x = Math.ceil(to); x <= a.w; x += 1) ctx.lineTo(x, surface(x, t));
  ctx.lineTo(a.w, surface(a.w, t));
  ctx.lineTo(a.w, 0);
  ctx.closePath();
  // The falling drop stretches as it speeds up.
  if (a.drop) {
    const d = a.drop;
    const stretch = 1 + Math.min(0.6, d.v / 1600);
    dropPath(ctx, d.x, d.y, d.r / Math.sqrt(stretch), stretch);
  }
  ctx.fill();

  // In the bucket: the plop from the game, drawn in front of the bucket.
  const front = a.front.getContext('2d');
  front.setTransform(a.dpr, 0, 0, a.dpr, 0, 0);
  front.clearRect(0, 0, a.w, a.h);
  const k = (a.bucket.offsetWidth || 56) / 60; // the bucket's SVG is 60 units wide
  a.splashes.forEach((sp) => {
    if (!sp.floor) drawBucketSplash(front, bucketX(), bucketMouthY(), k, sp.t / PLOP_TIME, water);
  });

  // On the floor: droplets and a small puddle that dries.
  a.splashes.forEach((sp) => {
    if (!sp.floor) return;
    const p = Math.min(1, sp.t / 0.45);
    if (p < 1) {
      ctx.fillStyle = withAlpha(water, WATER_ALPHA * (1 - p));
      [-1, 1].forEach((side) => {
        const x = sp.x + side * (4 + p * 10);
        const y = sp.y - 14 * p + 22 * p * p;
        ctx.beginPath();
        ctx.arc(x, y, 1.6 * (1 - p * 0.5), 0, Math.PI * 2);
        ctx.fill();
      });
    }
    {
      const q = sp.t / 1.6;
      ctx.fillStyle = withAlpha(water, WATER_ALPHA * 0.8 * (1 - q));
      ctx.beginPath();
      ctx.ellipse(sp.x, sp.y - 1, 4 + Math.min(1, sp.t * 4) * 7, 1.8, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  });
}

// The outline of drawDrop, going the same way round as the water, so an overlap stays filled once.
function dropPath(ctx, x, y, r, stretch) {
  const top = r * 2.2 * stretch;
  ctx.moveTo(x, y - top);
  ctx.bezierCurveTo(x - r * 0.4, y - top * 0.55, x - r, y - r * 0.4, x - r, y + r * 0.2);
  ctx.arc(x, y + r * 0.2, r, Math.PI, 0, true);
  ctx.bezierCurveTo(x + r, y - r * 0.4, x + r * 0.4, y - top * 0.55, x, y - top);
  ctx.closePath();
}

// '#79a8ff' or 'rgb(…)' with the given alpha.
function withAlpha(color, alpha) {
  const hex = color.match(/^#([0-9a-f]{6})$/i);
  if (hex) {
    const n = parseInt(hex[1], 16);
    return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
  }
  const rgb = color.match(/^rgba?\(([^)]+)\)$/);
  if (rgb) {
    const [r, g, b] = rgb[1].split(',').map((v) => v.trim());
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }
  return color;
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
  const title = el('div', 'bg-title', 'Врятуй FRACTAL HUB!');
  field.append(canvas, title, message, close);

  const panel = el('div', 'bg-panel');
  const scoreBox = el('div', 'bg-score');
  const scoreLabel = el('span', 'bg-score-label', 'Рахунок');
  const scoreValue = el('span', 'bg-score-value', '0');
  scoreBox.append(scoreLabel, scoreValue);
  const boardTitle = el('h3', 'bg-board-title', 'Рекорди');
  const board = el('ol', 'bg-board');
  const boardNote = el('p', 'bg-board-note muted', '');
  panel.append(scoreBox, boardTitle, board, boardNote);

  overlay.append(field, panel);
  document.body.append(overlay);
  document.body.classList.add('game-open');

  game = {
    overlay, field, canvas, message, panel, scoreValue, board, boardNote,
    state: 'idle', bucket: Math.floor(COLUMNS / 2), drops: [], splashes: [],
    score: 0, elapsed: 0, spawnIn: 0, interval: START_INTERVAL, raf: 0, last: 0, best: 0, focusBefore: document.activeElement,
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
  // Leaving in the middle of a game ends it: its score counts as a record if it is better.
  // The next opening starts a new game from zero.
  if (g.state === 'play' || g.state === 'pause') keepScore(g);
  document.removeEventListener('keydown', gameKey, true);
  document.body.classList.remove('game-open');
  g.overlay.classList.remove('open');
  setTimeout(() => g.overlay.remove(), 350);
  if (g.focusBefore && g.focusBefore.focus) g.focusBefore.focus();
}

// The field has one size for everyone, so the game looks and plays the same on any screen.
// When the window is too small, the whole field (canvas and text) shrinks in proportion.
const FIELD_W = 658;
const FIELD_H = 706;
const PANEL_W = 240;

function layoutGame() {
  const column = document.querySelector('main.container');
  const topbar = document.getElementById('topbar');
  const top = (topbar ? topbar.getBoundingClientRect().bottom : 0) + 16;
  const rect = column ? column.getBoundingClientRect() : { left: 0, right: window.innerWidth, width: window.innerWidth };
  const scale = Math.min(1, (window.innerHeight - top - 16) / FIELD_H, (window.innerWidth - 16) / FIELD_W);
  const w = FIELD_W * scale;
  const h = FIELD_H * scale;
  const center = rect.left + rect.width / 2;
  const left = Math.max(8, Math.min(center - w / 2, window.innerWidth - w - 8));
  // zoom scales the element's own left/top too, so they are given in unzoomed units
  Object.assign(game.field.style, {
    zoom: String(scale), left: `${left / scale}px`, top: `${top / scale}px`, width: `${FIELD_W}px`, height: `${FIELD_H}px`,
  });
  const side = window.innerWidth - (left + w);
  game.panel.classList.toggle('inside', side < PANEL_W - 40);
  if (side >= PANEL_W - 40) {
    Object.assign(game.panel.style, { left: `${left + w + 12}px`, top: `${top}px`, width: `${Math.min(PANEL_W, side - 24)}px`, right: '' });
  } else {
    Object.assign(game.panel.style, { left: '', right: `${window.innerWidth - (left + w) + 12}px`, top: `${top + 12}px`, width: '190px' });
  }
  const dpr = (window.devicePixelRatio || 1) * scale;
  game.canvas.width = Math.round(FIELD_W * dpr);
  game.canvas.height = Math.round(FIELD_H * dpr);
  game.canvas.style.width = `${FIELD_W}px`;
  game.canvas.style.height = `${FIELD_H}px`;
  game.w = FIELD_W;
  game.h = FIELD_H;
  game.dpr = dpr;
  draw();
}

const HINT = 'Пробіл — почати, Esc — пауза';

/** Esc during the game: the field stops and says so. Space goes on from the same moment, Esc again closes. */
function pause() {
  game.state = 'pause';
  cancelAnimationFrame(game.raf);
  const box = game.message;
  box.replaceChildren(el('h2', '', 'Пауза'), el('p', 'bg-hint muted', 'Пробіл — продовжити, Esc — вийти'));
  box.hidden = false;
}

function resume() {
  game.message.hidden = true;
  game.state = 'play';
  game.last = performance.now();
  game.raf = requestAnimationFrame(tick);
}

function showMessage(kind, extra = {}) {
  const box = game.message;
  box.replaceChildren();
  box.hidden = false;
  if (kind === 'start') {
    box.append(el('h2', '', 'Задача від Сантьяго:'),
      el('p', '', 'Стеля почала трошки підтікати, тому треба підсапортити і не дати воді захопити FRACTAL HUB.'),
      el('p', 'muted', 'Одна крапля на підлозі — і ніхто до нас не прийде'),
      el('p', 'muted', '(кажуть, що коли рахунок досягне 10 000 очок, може з’явитись перший лід)'));
  } else {
    box.append(el('h2', '', 'Ми підвели Сантьяго('), el('p', 'bg-sub', extra.ice
      ? 'Завдяки твоїм старанням у FRACTAL HUB з’явився перший лід, але є нюанс...'
      : 'Знову ніхто не прийде у FRACTAL HUB'),
      el('p', 'bg-final', `Рахунок: ${extra.score}`));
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
  box.append(actions, el('p', 'bg-hint muted', HINT));
  setTimeout(() => start.focus(), 0);
}

function startGame() {
  if (!game) return;
  Object.assign(game, {
    state: 'play', drops: [], splashes: [], score: 0, elapsed: 0, spawnIn: 600, interval: START_INTERVAL, nextIce: ICE_EVERY,
    lastCol: Math.floor(COLUMNS / 2),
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
    const from = Math.max(0, game.lastCol - MAX_JUMP);
    const to = Math.min(COLUMNS - 1, game.lastCol + MAX_JUMP);
    const col = from + Math.floor(Math.random() * (to - from + 1));
    game.lastCol = col;
    const ice = game.score >= game.nextIce;
    if (ice) { game.nextIce += ICE_EVERY; game.iceSeen = true; }
    game.drops.push({ col, y: -20, ice });
    game.interval = MIN_INTERVAL + (START_INTERVAL - MIN_INTERVAL) * Math.exp(-game.elapsed / INTERVAL_TAU);
    game.spawnIn = game.interval;
  }
  // Falling speed also grows quickly at first and then levels off.
  const speed = game.h * (0.42 + 0.5 * (1 - Math.exp(-game.elapsed / 42))); // px per second
  const catchY = bucketWaterY() - dropSize() * 1.2; // the drop's bottom reaches the water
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
  game.splashes = game.splashes.filter((s) => s.t < (s.inBucket ? PLOP_TIME : 0.5));
  game.scoreValue.textContent = String(Math.floor(game.score));
  draw();
  game.raf = requestAnimationFrame(tick);
}

async function gameOver() {
  game.state = 'over';
  draw();
  const g = game;
  const score = Math.floor(g.score);
  g.scoreValue.textContent = String(score);
  showMessage('over', { score, record: score > g.best && score > 0, ice: Boolean(g.iceSeen) });
  keepScore(g);
  if (g.boardError) showBoardError(g);
}

/** Keeps the game's score on this device and sends it; the server keeps only the best one. */
function keepScore(g) {
  const score = Math.floor(g.score);
  if (score > 0 && score >= (readJson(PENDING_KEY)?.score || 0)) writeJson(PENDING_KEY, { score, viewer: viewer() });
  sendPendingScore(g);
}

function viewer() {
  return hooks.viewerId ? hooks.viewerId() : '';
}

// Sends a score kept on this device (the last game's, or one from before that did not reach the
// server), with quiet retries. Only the best score is kept by the server anyway.
async function sendPendingScore(g) {
  for (let i = 0; ; i += 1) {
    const pending = readJson(PENDING_KEY);
    if (!pending || !pending.score || pending.viewer !== viewer()) return;
    try {
      const board = await hooks.submitScore(GAME, pending.score);
      if (readJson(PENDING_KEY)?.score === pending.score) writeJson(PENDING_KEY, null);
      if (game === g) renderBoard(board);
      return;
    } catch (err) {
      if (hooks.onSessionError(err)) return;
      if (i >= RETRY_MS.length) {
        if (game === g && g.state !== 'play') g.boardNote.textContent = 'Рекорд збережеться, коли буде зв’язок.';
        return;
      }
      await sleep(RETRY_MS[i]);
    }
  }
}

function showBoardError(g) {
  if (game === g && g.state !== 'play' && !g.board.children.length) g.boardNote.textContent = g.boardError;
}

function bucketSize() {
  const colW = game.w / COLUMNS;
  const w = Math.min(colW * 0.86, 72);
  return { w, h: w * 0.94 };
}

function dropSize() {
  return Math.min(11, game.w / COLUMNS / 5);
}

// The water surface inside the game bucket (its rim ellipse), see drawBucket.
function bucketWaterY() {
  const k = bucketSize().w / 46;
  return game.h - 4 - (57 - 17) * k;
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
  for (let i = 1; i < COLUMNS; i++) {
    const x = Math.round(i * (w / COLUMNS)) + 0.5;
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
  }
  ctx.fillStyle = line;
  ctx.fillRect(0, h - 4, w, 4);
  // Drops (tear shapes).
  ctx.fillStyle = water;
  for (const d of game.drops) {
    if (d.ice && iceImage.complete && iceImage.naturalWidth) {
      ctx.drawImage(iceImage, colX(d.col) - ICE_SIZE / 2, d.y - 5.5 - ICE_SIZE / 2, ICE_SIZE, ICE_SIZE);
    } else drawDrop(ctx, colX(d.col), d.y, dropSize());
  }
  // A drop on the floor: a ring that spreads out.
  for (const s of game.splashes) {
    if (s.inBucket) continue;
    const p = s.t / 0.5;
    ctx.strokeStyle = water;
    ctx.globalAlpha = 1 - p;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(colX(s.col), h - 6, 6 + p * 22, 2 + p * 5, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
  // The bucket, then the splashes in it on top: on the water surface, inside the rim.
  const b = bucketSize();
  drawBucket(ctx, colX(game.bucket), h - 4, b.w);
  for (const s of game.splashes) {
    if (s.inBucket) drawBucketSplash(ctx, colX(s.col), bucketWaterY(), b.w / 46, s.t / PLOP_TIME, water);
  }
}

// Plop: rings spread over the water in the bucket (clipped to it) and two droplets jump up.
// (cx, y) is the centre of the water surface, k the bucket's scale (water ellipse 19k × 3.2k).
// The game and the bucket next to the notes both use it.
const PLOP_TIME = 0.6; // s
function drawBucketSplash(ctx, cx, y, k, p, water) {
  const rx = 19 * k;
  const ry = 3.2 * k;
  ctx.save();
  ctx.beginPath();
  ctx.ellipse(cx, y, rx, ry, 0, 0, Math.PI * 2);
  ctx.clip();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
  ctx.lineWidth = 1.2 * k;
  [0, 0.25].forEach((delay) => {
    const q = (p - delay) / (1 - delay);
    if (q <= 0 || q >= 1) return;
    ctx.globalAlpha = (1 - q) * 0.9;
    ctx.beginPath();
    ctx.ellipse(cx, y, rx * (0.15 + q * 0.85), ry * (0.15 + q * 0.85), 0, 0, Math.PI * 2);
    ctx.stroke();
  });
  ctx.restore();
  if (p < 0.75) {
    const q = p / 0.75;
    ctx.fillStyle = water;
    ctx.globalAlpha = 1 - q * 0.6;
    [-1, 1].forEach((side) => {
      ctx.beginPath();
      ctx.arc(cx + side * (2 + q * 9) * k, y - 40 * (q - q * q) * k, 2.2 * k * (1 - q * 0.35), 0, Math.PI * 2);
      ctx.fill();
    });
    ctx.globalAlpha = 1;
  }
}

// A tear-shaped drop; `stretch` > 1 makes it longer (a fast drop).
function drawDrop(ctx, x, y, r, stretch = 1) {
  const top = r * 2.2 * stretch;
  ctx.beginPath();
  ctx.moveTo(x, y - top);
  ctx.bezierCurveTo(x + r * 0.4, y - top * 0.55, x + r, y - r * 0.4, x + r, y + r * 0.2);
  ctx.arc(x, y + r * 0.2, r, 0, Math.PI);
  ctx.bezierCurveTo(x - r, y - r * 0.4, x - r * 0.4, y - top * 0.55, x, y - top);
  ctx.fill();
}

// The same bucket as on the page, scaled to width w; its bottom edge sits at `bottom`.
function drawBucket(ctx, cx, bottom, w) {
  const k = w / 46; // the body is 46 units wide at the rim
  ctx.save();
  ctx.translate(cx - 32 * k, bottom - 57 * k);
  ctx.scale(k, k);
  ctx.lineCap = 'round';
  ctx.strokeStyle = BK_COLORS.handle;
  ctx.lineWidth = 2;
  ctx.stroke(new Path2D(BK.handle));
  ctx.fillStyle = BK_COLORS.body;
  ctx.fill(new Path2D(BK.body));
  ctx.fillStyle = BK_COLORS.light;
  ctx.fill(new Path2D(BK.light));
  ctx.lineWidth = 1.5;
  ctx.stroke(new Path2D(BK.band));
  ctx.globalAlpha = 0.9;
  ctx.strokeStyle = BK_COLORS.shine;
  ctx.lineWidth = 3.2;
  ctx.stroke(new Path2D(BK.shine));
  ctx.globalAlpha = 1;
  ctx.fillStyle = BK_COLORS.rim;
  ctx.beginPath();
  ctx.ellipse(32, 17, 23, 4.2, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = cssVar('--c-blue', '#79a8ff');
  ctx.beginPath();
  ctx.ellipse(32, 17, 19, 3.2, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function move(delta) {
  if (!game) return;
  game.bucket = Math.max(0, Math.min(COLUMNS - 1, game.bucket + delta));
  draw();
}

function gameKey(event) {
  if (!game) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    if (game.state === 'play') pause();
    else closeGame();
    return;
  }
  if (game.state === 'pause') {
    if (event.key === ' ') { event.preventDefault(); resume(); }
    return;
  }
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

// The records ahead of time, in the background (after everything else has loaded), so the game
// opens with the current ones at once. Quiet: a failure only leaves the old copy.
export async function prefetchBoard() {
  if (game) return; // the game is open: it loads the records itself
  try {
    const board = await hooks.listScores(GAME);
    if (game || !board) return;
    writeJson(BOARD_KEY, { viewer: viewer(), board: { top: board.top || [], best: board.best || 0 } });
  } catch (err) {
    hooks.onSessionError(err);
  }
}

async function loadBoard() {
  const g = game;
  const kept = readJson(BOARD_KEY);
  if (kept && kept.viewer === viewer() && kept.board) renderBoard(kept.board, false);
  else {
    const line = el('div', 'line-loader');
    line.append(el('i'));
    g.boardNote.replaceChildren(line);
  }
  if (readJson(PENDING_KEY)) sendPendingScore(g);
  for (let i = 0; ; i += 1) {
    try {
      const board = await hooks.listScores(GAME);
      if (game === g) renderBoard(board);
      return;
    } catch (err) {
      if (hooks.onSessionError(err)) return;
      if (game !== g) return;
      if (i >= RETRY_MS.length) {
        // Not shown while playing: the game goes on without the records.
        g.boardError = 'Рекорди зараз недоступні.';
        if (!kept) g.boardNote.textContent = '';
        showBoardError(g);
        return;
      }
      await sleep(RETRY_MS[i]);
      if (game !== g) return;
    }
  }
}

function renderBoard(board, fresh = true) {
  if (fresh) {
    writeJson(BOARD_KEY, { viewer: viewer(), board: { top: board.top || [], best: board.best || 0 } });
    game.boardError = '';
  }
  game.best = Math.max(board.best || 0, fresh ? 0 : game.best || 0);
  game.board.replaceChildren(...(board.top || []).map((row) => {
    const item = el('li', row.me ? 'me' : '');
    item.append(el('span', 'bg-name', row.name), el('span', 'bg-points', String(row.score)));
    return item;
  }));
  game.boardNote.textContent = (board.top || []).length
    ? `Твій рекорд: ${game.best}`
    : 'Рекордів ще немає. Стань першим!';
}
