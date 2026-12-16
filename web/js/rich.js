// Rich note text: a small line-based markup, stored as plain text.
//
// One line = one block. Two leading spaces per indent level (up to MAX_INDENT).
//   # Heading            ## Subheading        ### Small subheading
//   - Bullet item        1. Numbered item     - [ ] To do / - [x] Done
//   > Quote              ---  (divider)       anything else: a paragraph
// Inline: **bold**, *italic*, ++underline++, ~~strikethrough~~, `code`, [text](https://link).
// A backslash escapes a markup character: \* \# \[ ...
//
// Rendering builds DOM nodes with textContent only. User text never goes through innerHTML,
// and links are limited to http(s) and mailto, so a note cannot inject markup or scripts.

export const MAX_INDENT = 4;
export const BLOCK_TYPES = ['p', 'h1', 'h2', 'h3', 'ul', 'ol', 'todo', 'quote', 'hr'];
const HEADING_LEVEL = { h1: 1, h2: 2, h3: 3 };

// ---------- Blocks ----------

// Parses text into blocks: [{ type, indent, checked, text }], text = raw inline markup.
export function parseBlocks(md) {
  return String(md || '').replace(/\r\n?/g, '\n').split('\n').map(parseLine);
}

function parseLine(line) {
  const spaces = line.match(/^ */)[0].length;
  const indent = Math.min(Math.floor(spaces / 2), MAX_INDENT);
  const rest = line.slice(spaces);
  let m;
  const block = (type, text = '', checked = false) => ({ type, indent, checked, text });

  if ((m = rest.match(/^(#{1,3}) (.*)$/))) return block(`h${m[1].length}`, m[2]);
  if (/^(-{3,}|\*{3,}|_{3,})$/.test(rest)) return block('hr');
  if ((m = rest.match(/^[-*] \[([ xX])\](?: (.*))?$/))) return block('todo', m[2] || '', m[1] !== ' ');
  if ((m = rest.match(/^[-*](?: (.*))?$/))) return block('ul', m[1] || '');
  if ((m = rest.match(/^\d{1,9}[.)](?: (.*))?$/))) return block('ol', m[1] || '');
  if ((m = rest.match(/^>(?: (.*))?$/))) return block('quote', m[1] || '');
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

// Flips the checkbox on one line (block index = line index). Returns the new text.
export function toggleTodo(md, index, checked) {
  const lines = String(md || '').replace(/\r\n?/g, '\n').split('\n');
  if (index < 0 || index >= lines.length) return md;
  lines[index] = lines[index].replace(/^( *[-*] )\[[ xX]\]/, `$1[${checked ? 'x' : ' '}]`);
  return lines.join('\n');
}

// ---------- Inline markup ----------

const PUNCT = /[!-/:-@[-`{-~]/;

export function escapeInline(text) {
  return text
    .replace(/[\\*`[\]]/g, '\\$&')
    .replace(/~~/g, '\\~\\~')
    .replace(/\+\+/g, '\\+\\+');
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

    if ((ch === '~' || ch === '+') && s[i + 1] === ch) {
      const pair = ch + ch;
      const close = scan(s, i + 2, (j) => (s.startsWith(pair, j) ? j : undefined));
      if (close > i + 2) {
        push({ t: ch === '~' ? 's' : 'u', c: parseInline(s.slice(i + 2, close)) });
        i = close + 2;
        continue;
      }
      text += pair;
      i += 2;
      continue;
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
    } else if (node.t === 'code') {
      const code = document.createElement('code');
      code.textContent = node.v;
      parent.append(code);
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

// Inline DOM (from the editor) -> inline markup. Unknown elements keep only their text.
export function inlineFromDom(node) {
  let out = '';
  node.childNodes.forEach((child) => {
    if (child.nodeType === Node.TEXT_NODE) {
      out += escapeInline(child.nodeValue.replace(/ /g, ' ').replace(/[\r\n]+/g, ' '));
      return;
    }
    if (child.nodeType !== Node.ELEMENT_NODE || child.dataset?.caret !== undefined) return;
    const tag = child.tagName;
    const inner = () => inlineFromDom(child);
    if (tag === 'BR') return;
    if (tag === 'CODE') {
      const value = child.textContent.replace(/ /g, ' ');
      out += value && !value.includes('`') ? `\`${value}\`` : escapeInline(value);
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
