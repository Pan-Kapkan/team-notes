// Rich note text: a small line-based markup, stored as plain text.
//
// One line = one block. Two leading spaces per indent level (up to MAX_INDENT).
//   # Heading            ## Subheading        ### Small subheading
//   - Bullet item        1. Numbered item     - [ ] To do / - [x] Done
//   > Quote              ---  (divider)       anything else: a paragraph
// Inline: **bold**, ^^semibold^^, *italic*, ++underline++, ~~strikethrough~~, `code`, [text](https://link),
//         {red}coloured text{/} (colours: TEXT_COLORS), ![description](https://image).
// A backslash escapes a markup character: \* \# \[ ...
// A backslash at the very end of a line is a line break inside the block (Shift+Enter): the next
// line continues the same block, with its formatting.
//
// Rendering builds DOM nodes with textContent only. User text never goes through innerHTML,
// and links are limited to http(s) and mailto, so a note cannot inject markup or scripts.

export const MAX_INDENT = 4;
export const BLOCK_TYPES = ['p', 'h1', 'h2', 'h3', 'ul', 'ol', 'todo', 'quote', 'hr'];
const HEADING_LEVEL = { h1: 1, h2: 2, h3: 3 };

// ---------- Blocks ----------

// Parses text into blocks: [{ type, indent, checked, text }], text = raw inline markup.
export function parseBlocks(md) {
  return blockLines(md).map(parseLine);
}

// The lines of the text, one per block: a line ending in an unescaped backslash goes on into
// the next one (kept as a backslash and a newline inside the block's text).
function blockLines(md) {
  const out = [];
  let goesOn = false;
  String(md || '').replace(/\r\n?/g, '\n').split('\n').forEach((line) => {
    if (goesOn) out[out.length - 1] += `\n${line}`; else out.push(line);
    goesOn = /(?:^|[^\\])(?:\\\\)*\\$/.test(line);
  });
  return out;
}

function parseLine(line) {
  const spaces = line.match(/^ */)[0].length;
  const indent = Math.min(Math.floor(spaces / 2), MAX_INDENT);
  const rest = line.slice(spaces);
  let m;
  const block = (type, text = '', checked = false) => ({ type, indent, checked, text });

  if ((m = rest.match(/^(#{1,3}) (.*)$/s))) return block(`h${m[1].length}`, m[2]);
  if (/^(-{3,}|\*{3,}|_{3,})$/.test(rest)) return block('hr');
  if ((m = rest.match(/^[-*] \[([ xX])\](?: (.*))?$/s))) return block('todo', m[2] || '', m[1] !== ' ');
  if ((m = rest.match(/^[-*](?: (.*))?$/s))) return block('ul', m[1] || '');
  if ((m = rest.match(/^\d{1,9}[.)](?: (.*))?$/s))) return block('ol', m[1] || '');
  if ((m = rest.match(/^>(?: (.*))?$/s))) return block('quote', m[1] || '');
  // «\3. text»: a paragraph that starts with a number (escaped when saved); digits are not inline escapes.
  if (/^\\\d{1,9}[.)](?: |$)/.test(rest)) return block('p', rest.slice(1));
  return block('p', rest);
}

// Serializes blocks back to text. Paragraphs that would read as markup get a backslash.
export function blocksToMarkdown(blocks) {
  return blocks.map((b) => {
    const pad = '  '.repeat(Math.max(0, Math.min(b.indent || 0, MAX_INDENT)));
    const text = b.text || '';
    switch (b.type) {
      case 'h1': case 'h2': case 'h3':
        return `${pad}${'#'.repeat(HEADING_LEVEL[b.type])} ${text}`;
      case 'ul': return `${pad}- ${text}`;
      case 'ol': return `${pad}1. ${text}`;
      case 'todo': return `${pad}- [${b.checked ? 'x' : ' '}] ${text}`;
      case 'quote': return `${pad}> ${text}`;
      case 'hr': return `${pad}---`;
      default: {
        const p = text.replace(/^ +/, '');
        return pad + (parseLine(p).type !== 'p' ? `\\${p}` : p);
      }
    }
  }).join('\n').replace(/[ ]+$/gm, (spaces, offset, all) => {
    // Keep "- " for empty items readable but never leave trailing spaces at the very end.
    return offset + spaces.length === all.length ? '' : spaces;
  });
}

// Numbers for numbered items: a list continues while items stay at the same indent.
export function listNumbers(blocks) {
  const counters = [];
  return blocks.map((b) => {
    const lvl = b.indent || 0;
    if (b.type === 'ol') {
      const n = (counters[lvl] || 0) + 1;
      counters[lvl] = n;
      counters.length = lvl + 1;
      return n;
    }
    counters.length = Math.min(counters.length, lvl);
    return 0;
  });
}

export function headingLevel(type) {
  return HEADING_LEVEL[type] || 0;
}

// Flips the checkbox of one block (by block index). Returns the new text.
export function toggleTodo(md, index, checked) {
  const lines = blockLines(md);
  if (index < 0 || index >= lines.length) return md;
  lines[index] = lines[index].replace(/^( *[-*] )\[[ xX]\]/, `$1[${checked ? 'x' : ' '}]`);
  return lines.join('\n');
}

// ---------- Inline markup ----------

const PUNCT = /[!-/:-@[-`{-~]/;

// Text colours: a fixed palette, stored by name and drawn by CSS (so they suit both themes).
export const TEXT_COLORS = ['red', 'orange', 'yellow', 'green', 'blue', 'purple', 'gray'];
const HEX_COLOR_RE = /^#[0-9a-f]{8}$/; // own colour from the picker: #rrggbbaa
const COLOR_OPEN = new RegExp(`^\\{(${TEXT_COLORS.join('|')}|#[0-9a-fA-F]{8})\\}`);

// A named colour or an own '#rrggbbaa'.
export function isTextColor(value) {
  return TEXT_COLORS.includes(value) || (typeof value === 'string' && HEX_COLOR_RE.test(value));
}

// Own colours are painted inline (named ones come from the CSS of [data-color]).
export function paintColor(span) {
  const value = span.dataset.color;
  if (value && HEX_COLOR_RE.test(value)) {
    const n = parseInt(value.slice(1, 7), 16);
    const a = parseInt(value.slice(7, 9), 16) / 255;
    span.style.color = `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${Math.round(a * 1000) / 1000})`;
  } else {
    span.style.removeProperty('color');
    if (!span.getAttribute('style')) span.removeAttribute('style');
  }
}

export function escapeInline(text) {
  return text
    .replace(/[\\*`[\]{]/g, '\\$&')
    .replace(/~~/g, '\\~\\~')
    .replace(/\+\+/g, '\\+\\+')
    .replace(/\^\^/g, '\\^\\^');
}

export function safeHref(url) {
  const raw = String(url || '').trim();
  if (!/^(https?:\/\/|mailto:)/i.test(raw)) return '';
  try {
    const parsed = new URL(raw);
    if (!['http:', 'https:', 'mailto:'].includes(parsed.protocol)) return '';
    return parsed.href.replace(/\(/g, '%28').replace(/\)/g, '%29');
  } catch (err) {
    return '';
  }
}

// Images only from http(s) addresses.
export function safeImageSrc(url) {
  const href = safeHref(url);
  return /^https?:/i.test(href) ? href : '';
}

// Web addresses written in plain text: [{ start, end, href }]. Punctuation after an address
// is not part of it; a closing bracket is, but only when its pair is inside the address.
export function findUrls(text) {
  const found = [];
  const re = /https?:\/\/[^\s<>"«»“”]+/gi;
  let m = re.exec(text);
  while (m) {
    let url = m[0];
    while (url) {
      const last = url[url.length - 1];
      const open = { ')': '(', ']': '[', '}': '{' }[last];
      const extra = open ? url.split(last).length > url.split(open).length : /[.,;:!?'’…*`]/.test(last);
      if (!extra) break;
      url = url.slice(0, -1);
    }
    const href = safeHref(url);
    if (href) found.push({ start: m.index, end: m.index + url.length, href });
    m = re.exec(text);
  }
  return found;
}

// Turns addresses in the text of parsed inline nodes into links (not inside links or code).
export function linkUrls(nodes) {
  return nodes.flatMap((node) => {
    if (node.t === 'text') {
      const out = [];
      let from = 0;
      findUrls(node.v).forEach(({ start, end, href }) => {
        if (start > from) out.push({ t: 'text', v: node.v.slice(from, start) });
        out.push({ t: 'a', href, c: [{ t: 'text', v: node.v.slice(start, end) }] });
        from = end;
      });
      if (from < node.v.length) out.push({ t: 'text', v: node.v.slice(from) });
      return out;
    }
    return node.c && node.t !== 'a' ? [{ ...node, c: linkUrls(node.c) }] : [node];
  });
}

function unescapeText(s) {
  return s.replace(/\\([!-/:-@[-`{-~])/g, '$1');
}

// Length of the run of `ch` starting at i.
function runLength(s, i, ch) {
  let j = i;
  while (s[j] === ch) j++;
  return j - i;
}

// Scans from `from`, skipping escapes and code spans; calls test(j) at each position
// and returns the first index where it returns a number >= 0 (or -1).
function scan(s, from, test) {
  let j = from;
  while (j < s.length) {
    if (s[j] === '\\' && PUNCT.test(s[j + 1] || '')) { j += 2; continue; }
    if (s[j] === '`') {
      const end = s.indexOf('`', j + 1);
      if (end !== -1) { j = end + 1; continue; }
    }
    const result = test(j);
    if (typeof result === 'number') {
      if (result >= 0) return result;
      j += -result; // skip ahead
      continue;
    }
    j++;
  }
  return -1;
}

// Parses inline markup into a tree: { t: 'text', v } | { t: 'b'|'i'|'u'|'s'|'a', c, href } | { t: 'code', v }.
export function parseInline(s) {
  const out = [];
  let text = '';
  const flush = () => { if (text) { out.push({ t: 'text', v: text }); text = ''; } };
  const push = (node) => { flush(); out.push(node); };
  let i = 0;

  while (i < s.length) {
    const ch = s[i];

    if (ch === '\\' && PUNCT.test(s[i + 1] || '')) { text += s[i + 1]; i += 2; continue; }
    if (ch === '\\' && s[i + 1] === '\n') { push({ t: 'br' }); i += 2; continue; }

    if (ch === '`') {
      const end = s.indexOf('`', i + 1);
      if (end > i + 1) { push({ t: 'code', v: s.slice(i + 1, end) }); i = end + 1; continue; }
    }

    if (ch === '*') {
      const k = runLength(s, i, '*');
      if (k >= 2) {
        // Bold closes on a run of 2+ stars: first two of an even run, last two of an odd one.
        const close = scan(s, i + 2, (j) => {
          if (s[j] !== '*') return undefined;
          const r = runLength(s, j, '*');
          if (r < 2) return -r;
          return r % 2 === 0 ? j : j + r - 2;
        });
        if (close > i + 2) {
          push({ t: 'b', c: parseInline(s.slice(i + 2, close)) });
          i = close + 2;
          continue;
        }
      }
      // Italic closes on an odd run (1 or 3), at its last star; runs of 2 are bold inside.
      const close = scan(s, i + 1, (j) => {
        if (s[j] !== '*') return undefined;
        const r = runLength(s, j, '*');
        return r % 2 === 1 ? j + r - 1 : -r;
      });
      if (close > i + 1) {
        push({ t: 'i', c: parseInline(s.slice(i + 1, close)) });
        i = close + 1;
        continue;
      }
      text += s.slice(i, i + k);
      i += k;
      continue;
    }

    if ((ch === '~' || ch === '+' || ch === '^') && s[i + 1] === ch) {
      const pair = ch + ch;
      const close = scan(s, i + 2, (j) => (s.startsWith(pair, j) ? j : undefined));
      if (close > i + 2) {
        push({ t: { '~': 's', '+': 'u', '^': 'semi' }[ch], c: parseInline(s.slice(i + 2, close)) });
        i = close + 2;
        continue;
      }
      text += pair;
      i += 2;
      continue;
    }

    if (ch === '{') {
      const open = s.slice(i).match(COLOR_OPEN);
      if (open) {
        const from = i + open[0].length;
        const close = scan(s, from, (j) => (s.startsWith('{/}', j) ? j : undefined));
        if (close > from) {
          push({ t: 'color', color: open[1].toLowerCase(), c: parseInline(s.slice(from, close)) });
          i = close + 3;
          continue;
        }
      }
    }

    if (ch === '!' && s[i + 1] === '[') {
      const close = scan(s, i + 2, (j) => (s[j] === ']' ? j : undefined));
      if (close !== -1 && s[close + 1] === '(') {
        const end = s.indexOf(')', close + 2);
        const src = end !== -1 ? safeImageSrc(s.slice(close + 2, end)) : '';
        if (src) {
          push({ t: 'img', src, alt: unescapeText(s.slice(i + 2, close)) });
          i = end + 1;
          continue;
        }
      }
    }

    if (ch === '[') {
      const close = scan(s, i + 1, (j) => (s[j] === ']' ? j : undefined));
      if (close !== -1 && s[close + 1] === '(') {
        const end = s.indexOf(')', close + 2);
        const href = end !== -1 ? safeHref(s.slice(close + 2, end)) : '';
        if (href) {
          push({ t: 'a', href, c: parseInline(s.slice(i + 1, close)) });
          i = end + 1;
          continue;
        }
      }
    }

    text += ch;
    i++;
  }
  flush();
  return out;
}

const INLINE_TAGS = { b: 'strong', i: 'em', u: 'u', s: 's' };

// Appends inline nodes to parent. Text goes in through text nodes only.
export function appendInline(parent, nodes) {
  nodes.forEach((node) => {
    if (node.t === 'text') {
      parent.append(document.createTextNode(node.v));
    } else if (node.t === 'br') {
      parent.append(document.createElement('br'));
    } else if (node.t === 'code') {
      const code = document.createElement('code');
      code.textContent = node.v;
      parent.append(code);
    } else if (node.t === 'semi') {
      const span = document.createElement('span');
      span.dataset.weight = 'semi';
      appendInline(span, node.c);
      parent.append(span);
    } else if (node.t === 'color') {
      const span = document.createElement('span');
      span.dataset.color = node.color;
      paintColor(span);
      appendInline(span, node.c);
      parent.append(span);
    } else if (node.t === 'img') {
      parent.append(imageElement(node.src, node.alt));
    } else if (node.t === 'a') {
      const a = document.createElement('a');
      a.href = node.href;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      appendInline(a, node.c);
      parent.append(a);
    } else {
      const tag = document.createElement(INLINE_TAGS[node.t]);
      appendInline(tag, node.c);
      parent.append(tag);
    }
  });
}

// An image of a note. The address is checked again here, whoever calls it.
export function imageElement(src, alt = '') {
  const img = document.createElement('img');
  const safe = safeImageSrc(src);
  if (safe) img.src = safe;
  img.alt = alt;
  img.loading = 'lazy';
  img.decoding = 'async';
  img.referrerPolicy = 'no-referrer';
  return img;
}

// Inline DOM (from the editor) -> inline markup. Unknown elements keep only their text.
export function inlineFromDom(node, root = node) {
  let out = '';
  node.childNodes.forEach((child) => {
    if (child.nodeType === Node.TEXT_NODE) {
      out += escapeInline(child.nodeValue.replace(/ /g, ' ').replace(/[\r\n]+/g, ' '));
      return;
    }
    if (child.nodeType !== Node.ELEMENT_NODE || child.dataset?.caret !== undefined) return;
    const tag = child.tagName;
    const inner = () => inlineFromDom(child, root);
    // A line break inside the block (Shift+Enter). The last <br> of a block only holds its
    // empty last line open in the editor, so it is not saved.
    if (tag === 'BR') { if (contentAfter(child, root)) out += '\\\n'; return; }
    if (tag === 'CODE') {
      const value = child.textContent.replace(/ /g, ' ');
      out += value && !value.includes('`') ? `\`${value}\`` : escapeInline(value);
      return;
    }
    if (tag === 'IMG') {
      const src = safeImageSrc(child.getAttribute('src'));
      const alt = escapeInline((child.getAttribute('alt') || '').replace(/[\r\n]+/g, ' '));
      if (src) out += `![${alt}](${src})`;
      return;
    }
    if (tag === 'SPAN' && (isTextColor(child.dataset.color) || child.dataset.weight === 'semi')) {
      let text = inner();
      if (child.dataset.weight === 'semi') text = wrap('^^', text);
      if (isTextColor(child.dataset.color) && text.trim()) text = `{${child.dataset.color}}${text}{/}`;
      out += text;
      return;
    }
    if (tag === 'A') {
      const href = safeHref(child.getAttribute('href'));
      const text = inner();
      out += href && text.trim() ? `[${text}](${href})` : text;
      return;
    }
    const style = child.style || {};
    if (tag === 'B' || tag === 'STRONG' || style.fontWeight === 'bold' || Number(style.fontWeight) >= 600) {
      out += wrap('**', inner());
    } else if (tag === 'I' || tag === 'EM' || style.fontStyle === 'italic') {
      out += wrap('*', inner());
    } else if (tag === 'U' || /underline/.test(style.textDecoration || '')) {
      out += wrap('++', inner());
    } else if (tag === 'S' || tag === 'STRIKE' || tag === 'DEL' || /line-through/.test(style.textDecoration || '')) {
      out += wrap('~~', inner());
    } else {
      out += inner();
    }
  });
  return out;
}

function contentAfter(node, root) {
  const r = document.createRange();
  r.setStartAfter(node);
  r.setEnd(root, root.childNodes.length);
  if (r.toString().replace(/\u200b/g, '') !== '') return true;
  return Boolean(r.cloneContents().querySelector('img'));
}

// Markers hug the text: spaces stay outside, empty spans are dropped.
function wrap(marker, inner) {
  const m = inner.match(/^(\s*)([\s\S]*?)(\s*)$/);
  return m[2] ? `${m[1]}${marker}${m[2]}${marker}${m[3]}` : inner;
}

// ---------- Rendering a note (read-only view) ----------

function foldStore(key) {
  try {
    return new Set(JSON.parse(localStorage.getItem(`tn_fold:${key}`) || '[]'));
  } catch (err) {
    return new Set();
  }
}

function saveFolds(key, set) {
  try {
    if (set.size) localStorage.setItem(`tn_fold:${key}`, JSON.stringify([...set]));
    else localStorage.removeItem(`tn_fold:${key}`);
  } catch (err) {
    // Storage full or disabled: folds just are not remembered.
  }
}

// Builds the block element shared by the view and the editor.
export function blockElement(block, num = 0) {
  const node = document.createElement('div');
  node.className = 'blk';
  node.dataset.type = block.type;
  if (block.indent) node.dataset.indent = String(block.indent);
  if (block.type === 'todo' && block.checked) node.dataset.checked = 'true';
  if (block.type === 'ol') node.dataset.num = String(num || 1);
  return node;
}

// Renders note text. options:
//   foldKey   — remembers collapsed headings in this browser (per note)
//   onToggle(index, checked) — makes checkboxes clickable (own notes); without it they are read-only
//   onLayout() — called after a heading is folded or unfolded
export function renderRich(md, options = {}) {
  const root = document.createElement('div');
  root.className = 'rich';
  const blocks = parseBlocks(md);
  // Trailing empty lines add nothing to the view.
  while (blocks.length > 1 && blocks[blocks.length - 1].type === 'p' && !blocks[blocks.length - 1].text) blocks.pop();
  const nums = listNumbers(blocks);
  const folds = options.foldKey ? foldStore(options.foldKey) : new Set();
  const nodes = [];

  blocks.forEach((block, index) => {
    const node = blockElement(block, nums[index]);
    nodes.push(node);
    root.append(node);

    if (block.type === 'hr') {
      node.append(document.createElement('hr'));
      return;
    }

    if (block.type === 'todo') {
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.className = 'todo-box';
      box.checked = block.checked;
      box.disabled = !options.onToggle;
      box.setAttribute('aria-label', block.checked ? 'Виконано' : 'Не виконано');
      box.addEventListener('change', () => {
        node.toggleAttribute('data-checked', box.checked);
        if (box.checked) node.dataset.checked = 'true';
        options.onToggle(index, box.checked);
      });
      node.append(box);
    }

    const text = document.createElement('span');
    text.className = 'blk-text';
    appendInline(text, parseInline(block.text));
    if (!block.text && block.type === 'p') text.append(document.createElement('br'));
    node.append(text);

    const level = headingLevel(block.type);
    if (level && hasContentUnder(blocks, index)) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'fold';
      node.classList.add('foldable');
      node.prepend(button);
      const count = document.createElement('span');
      count.className = 'fold-count';
      node.append(count);
      button.addEventListener('click', () => {
        if (folds.has(index)) folds.delete(index); else folds.add(index);
        if (options.foldKey) saveFolds(options.foldKey, folds);
        applyFolds();
        if (options.onLayout) options.onLayout();
      });
    }
  });

  function applyFolds() {
    let hideBelow = Infinity; // headings at this level or higher end a folded section
    blocks.forEach((block, index) => {
      const node = nodes[index];
      const level = headingLevel(block.type);
      if (level && level <= hideBelow) hideBelow = Infinity;
      node.hidden = hideBelow !== Infinity;
      if (level && !node.hidden && node.classList.contains('foldable')) {
        const folded = folds.has(index);
        const button = node.querySelector('.fold');
        button.textContent = folded ? '▸' : '▾';
        button.setAttribute('aria-expanded', String(!folded));
        button.setAttribute('aria-label', folded ? 'Розгорнути розділ' : 'Згорнути розділ');
        node.querySelector('.fold-count').textContent = folded ? ` · ${countUnder(blocks, index)}` : '';
        if (folded) hideBelow = level;
      }
    });
  }
  applyFolds();
  return root;
}

// Index of the first block after a heading that ends its section.
function sectionEnd(blocks, index) {
  const level = headingLevel(blocks[index].type);
  let j = index + 1;
  while (j < blocks.length) {
    const l = headingLevel(blocks[j].type);
    if (l && l <= level) break;
    j++;
  }
  return j;
}

function hasContentUnder(blocks, index) {
  return sectionEnd(blocks, index) > index + 1;
}

function countUnder(blocks, index) {
  return blocks.slice(index + 1, sectionEnd(blocks, index))
    .filter((b) => b.type !== 'hr' && (b.text || b.type !== 'p')).length;
}
