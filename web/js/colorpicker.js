// Colour picker: a colour wheel (hue around, saturation from the centre), a brightness slider
// and an opacity slider. Gives back '#rrggbbaa'. Built with DOM methods only.

export const CUSTOM_COLOR_RE = /^#[0-9a-f]{8}$/;

export function isCustomColor(value) {
  return typeof value === 'string' && CUSTOM_COLOR_RE.test(value);
}

// '#rrggbbaa' -> 'rgba(r, g, b, a)'.
export function rgbaOf(hex, alphaScale = 1) {
  const n = parseInt(hex.slice(1, 7), 16);
  const a = parseInt(hex.slice(7, 9), 16) / 255;
  return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${Math.round(a * alphaScale * 1000) / 1000})`;
}

function hsvToRgb(h, s, v) {
  const f = (n) => {
    const k = (n + h / 60) % 6;
    return v - v * s * Math.max(0, Math.min(k, 4 - k, 1));
  };
  return [f(5), f(3), f(1)].map((x) => Math.round(x * 255));
}

function rgbToHsv(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  let h = 0;
  if (d) h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [((h * 60) + 360) % 360, max ? d / max : 0, max];
}

function hex2(n) {
  return Math.round(n).toString(16).padStart(2, '0');
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

let open = null; // { node, close }

export function closeColorPicker() {
  if (open) open.close();
}

/**
 * Opens the picker next to `anchor`.
 * initial: '#rrggbbaa' to start from; alpha: default opacity 0..1 when there is no initial colour.
 * onPick(hex) is called with the chosen colour.
 */
export function openColorPicker({ anchor, initial = '', alpha = 1, title = 'Свій колір', onPick }) {
  closeColorPicker();
  let h = 215;
  let s = 0.7;
  let v = 0.95;
  let a = alpha;
  if (isCustomColor(initial)) {
    const n = parseInt(initial.slice(1, 7), 16);
    [h, s, v] = rgbToHsv(n >> 16, (n >> 8) & 255, n & 255);
    a = parseInt(initial.slice(7, 9), 16) / 255;
  }

  const SIZE = 168;
  const node = el('div', 'color-picker');
  node.setAttribute('role', 'dialog');
  node.setAttribute('aria-label', title);
  node.addEventListener('mousedown', (e) => {
    if (e.target.tagName !== 'INPUT') e.preventDefault(); // keep the text selection in the editor
  });
  const head = el('div', 'cp-title', title);
  const wheelBox = el('div', 'cp-wheel');
  const canvas = el('canvas');
  const dpr = window.devicePixelRatio || 1;
  canvas.width = SIZE * dpr;
  canvas.height = SIZE * dpr;
  canvas.style.width = `${SIZE}px`;
  canvas.style.height = `${SIZE}px`;
  const knob = el('div', 'cp-knob');
  wheelBox.append(canvas, knob);

  const slider = (label, value) => {
    const wrap = el('label', 'cp-slider');
    const input = el('input');
    input.type = 'range';
    input.min = '0';
    input.max = '100';
    input.value = String(Math.round(value * 100));
    const out = el('span', 'cp-value');
    wrap.append(el('span', 'cp-label', label), input, out);
    return { wrap, input, out };
  };
  const bright = slider('Яскравість', v);
  const opacity = slider('Прозорість', 1 - a);
  const preview = el('div', 'cp-preview');
  const swatch = el('span', 'cp-swatch');
  const code = el('span', 'cp-code muted');
  preview.append(swatch, code);
  const actions = el('div', 'cp-actions');
  const ok = el('button', 'btn btn-small', 'Готово');
  ok.type = 'button';
  const cancel = el('button', 'btn btn-ghost btn-small', 'Скасувати');
  cancel.type = 'button';
  actions.append(ok, cancel);
  node.append(head, wheelBox, bright.wrap, opacity.wrap, preview, actions);

  const ctx = canvas.getContext('2d');
  function drawWheel() {
    const img = ctx.createImageData(canvas.width, canvas.height);
    const r = canvas.width / 2;
    for (let y = 0; y < canvas.height; y++) {
      for (let x = 0; x < canvas.width; x++) {
        const dx = x - r + 0.5;
        const dy = y - r + 0.5;
        const d = Math.hypot(dx, dy) / r;
        if (d > 1) continue;
        const [cr, cg, cb] = hsvToRgb((Math.atan2(dy, dx) * 180 / Math.PI + 360) % 360, d, v);
        const i = (y * canvas.width + x) * 4;
        img.data[i] = cr; img.data[i + 1] = cg; img.data[i + 2] = cb;
        img.data[i + 3] = d > 0.985 ? Math.round((1 - d) / 0.015 * 255) : 255; // soft edge
      }
    }
    ctx.putImageData(img, 0, 0);
  }

  function value() {
    const [r, g, b] = hsvToRgb(h, s, v);
    return `#${hex2(r)}${hex2(g)}${hex2(b)}${hex2(a * 255)}`;
  }

  function update() {
    const rad = h * Math.PI / 180;
    knob.style.left = `${SIZE / 2 + Math.cos(rad) * s * SIZE / 2}px`;
    knob.style.top = `${SIZE / 2 + Math.sin(rad) * s * SIZE / 2}px`;
    const hex = value();
    knob.style.background = rgbaOf(`${hex.slice(0, 7)}ff`);
    swatch.style.boxShadow = `inset 0 0 0 40px ${rgbaOf(hex)}`;
    code.textContent = hex.slice(0, 7);
    bright.out.textContent = `${Math.round(v * 100)}%`;
    opacity.out.textContent = `${Math.round((1 - a) * 100)}%`;
  }

  function pickAt(event) {
    const box = canvas.getBoundingClientRect();
    const dx = event.clientX - box.left - SIZE / 2;
    const dy = event.clientY - box.top - SIZE / 2;
    h = (Math.atan2(dy, dx) * 180 / Math.PI + 360) % 360;
    s = Math.min(1, Math.hypot(dx, dy) / (SIZE / 2));
    update();
  }
  wheelBox.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    wheelBox.setPointerCapture(event.pointerId);
    pickAt(event);
    const moveFn = (e) => pickAt(e);
    const up = () => {
      wheelBox.removeEventListener('pointermove', moveFn);
      wheelBox.removeEventListener('pointerup', up);
      wheelBox.removeEventListener('pointercancel', up);
    };
    wheelBox.addEventListener('pointermove', moveFn);
    wheelBox.addEventListener('pointerup', up);
    wheelBox.addEventListener('pointercancel', up);
  });
  bright.input.addEventListener('input', () => {
    v = Number(bright.input.value) / 100;
    drawWheel();
    update();
  });
  opacity.input.addEventListener('input', () => {
    a = 1 - Number(opacity.input.value) / 100;
    update();
  });

  function close() {
    node.remove();
    document.removeEventListener('mousedown', outside, true);
    document.removeEventListener('keydown', onKey, true);
    open = null;
  }
  function outside(event) {
    if (!node.contains(event.target)) close();
  }
  function onKey(event) {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close();
    } else if (event.key === 'Enter' && node.contains(event.target)) {
      event.preventDefault();
      ok.click();
    }
  }
  ok.addEventListener('click', () => {
    const hex = value();
    close();
    if (onPick) onPick(hex);
  });
  cancel.addEventListener('click', close);

  document.body.append(node);
  drawWheel();
  update();
  const box = anchor.getBoundingClientRect();
  node.style.left = `${Math.max(8, Math.min(box.left, window.innerWidth - node.offsetWidth - 8))}px`;
  const below = box.bottom + 4 + node.offsetHeight <= window.innerHeight - 8;
  node.style.top = `${below ? box.bottom + 4 : Math.max(8, box.top - 4 - node.offsetHeight)}px`;
  setTimeout(() => {
    document.addEventListener('mousedown', outside, true);
    document.addEventListener('keydown', onKey, true);
  }, 0);
  open = { node, close };
  ok.focus();
  return node;
}
