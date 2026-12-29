// Rich text editor for notes: a contenteditable area made of flat blocks (one per line),
// with a toolbar, Markdown-style shortcuts and its own undo history.
// The value is the plain-text markup from rich.js; the editor never reads or writes innerHTML.
import {
  parseBlocks, blocksToMarkdown, listNumbers, parseInline, appendInline, inlineFromDom,
  blockElement, safeHref, safeImageSrc, MAX_INDENT, TEXT_COLORS, isTextColor, paintColor,
  findUrls, linkUrls,
} from './rich.js';
import { icon } from './icons.js';
import { openColorPicker, rgbaOf } from './colorpicker.js';

const ALLOWED_INLINE = new Set(['B', 'STRONG', 'I', 'EM', 'U', 'S', 'STRIKE', 'DEL', 'CODE', 'A', 'BR', 'SPAN', 'IMG']);
const IMG_ATTRS = ['src', 'alt', 'loading', 'decoding', 'referrerpolicy'];
const LIST_TYPES = new Set(['ul', 'ol', 'todo', 'quote']);
const HISTORY_MAX = 200;

const COLOR_NAMES = {
  red: 'Червоний', orange: 'Помаранчевий', yellow: 'Жовтий', green: 'Зелений',
  blue: 'Синій', purple: 'Фіолетовий', gray: 'Сірий',
};

const EMOJI = ['😀', '😂', '🙂', '😉', '😍', '🤔', '😎', '😅', '😢', '😡', '👍', '👎', '👏', '🙏', '💪', '🤝',
  '🔥', '❤️', '❤️‍🔥', '⭐', '✅', '❌', '⚠️', '❗', '❓', '💡', '📌', '📎', '📅', '⏰', '🎉', '🚀',
  '✍️', '📝', '📁', '🔗', '💬', '👀', '☕', '🏆'];

// Toolbar, left to right. Items with `menu` open a list; every older command is still here.
//   kind: 'text' (a letter) or an icon name. `split` = a separate ▾ button next to the main one.
const TOOLBAR = [
  // One heading: the triangle shows that the text under a heading can be folded away.
  { id: 'heading', text: 'H', pre: '▾', cls: 'tb-h', title: 'Заголовок, під яким можна сховати текст (# пробіл)', heading: true },
  { id: 'bold', text: 'B', cls: 'tb-bold', title: 'Жирний (Ctrl+B)', cmd: 'bold', split: 'inline' }, // shows the last inline style
  { id: 'list', ico: 'list', title: 'Маркований список (- пробіл)', block: 'ul', split: 'lists' },
  { id: 'color', text: 'A', cls: 'tb-color', title: 'Колір тексту', menu: 'color' },
  { id: 'emoji', ico: 'emoji', title: 'Емоджі', menu: 'emoji' },
  { id: 'insert', ico: 'plus', title: 'Вставити', menu: 'insert' },
  { id: 'link', ico: 'link', title: 'Посилання (Ctrl+K)', cmd: 'link' },
  { id: 'undo', ico: 'undo', title: 'Скасувати (Ctrl+Z)', cmd: 'undo' },
  { id: 'redo', ico: 'redo', title: 'Повторити (Ctrl+Y)', cmd: 'redo' },
  { id: 'more', ico: 'more', title: 'Ще', menu: 'more' },
];

const HEADINGS = ['h1', 'h2', 'h3'];

// The main part of the B ▾ button repeats the last style picked from its menu (kept in the browser).
const INLINE_KEY = 'tn_inline_fmt';
// The same for the list button: it repeats the last list kind picked from its menu.
const LIST_KEY = 'tn_list_fmt';

const MENUS = {
  inline: [
    { label: 'Жирний', hint: 'Ctrl+B', cmd: 'bold', mark: 'B', cls: 'mi-bold' },
    { label: 'Напівжирний', cmd: 'semibold', mark: 'B', cls: 'mi-semibold' },
    { label: 'Курсив', hint: 'Ctrl+I', cmd: 'italic', mark: 'I', cls: 'mi-italic' },
    { label: 'Підкреслений', hint: 'Ctrl+U', cmd: 'underline', mark: 'U', cls: 'mi-underline' },
    { label: 'Закреслений', cmd: 'strikeThrough', mark: 'S', cls: 'mi-strike' },
    { label: 'Код', cmd: 'code', ico: 'code' },
  ],
  lists: [
    { label: 'Нумерований список', mark: '1.', block: 'ol', main: 'listOl', tip: '1. пробіл' },
    { label: 'Маркований список', ico: 'bullet', icoCls: 'ico ico-dot', block: 'ul', main: 'list', tip: '- пробіл' },
    { label: 'Чеклист', ico: 'checkSquare', block: 'todo', main: 'checkSquare', tip: '[] пробіл' },
  ],
  insert: [
    { label: 'Роздільник', hint: '---', cmd: 'hr', ico: 'divider' },
    { label: 'Посилання', hint: 'Ctrl+K', cmd: 'link', ico: 'link' },
  ],
  more: [
    { label: 'Цитата', hint: '> ', block: 'quote', ico: 'quote' },
    { label: 'Історія версій', cmd: 'history', ico: 'history', needsHistory: true },
    { label: 'Збільшити відступ', hint: 'Tab', cmd: 'indent', ico: 'indent' },
    { label: 'Зменшити відступ', hint: 'Shift+Tab', cmd: 'outdent', ico: 'outdent' },
    { label: 'Очистити форматування', cmd: 'clear', ico: 'eraser' },
  ],
};

// palette: { get() -> own text colours ['#rrggbbaa'], add(hex) } — the second row of the A menu.
export function createRichEditor(host, { labelId, onInput, onHistory, palette } = {}) {
  const toolbar = document.createElement('div');
  toolbar.className = 'rich-toolbar';
  toolbar.setAttribute('role', 'toolbar');
  toolbar.setAttribute('aria-label', 'Форматування');

  const root = document.createElement('div');
  root.className = 'rich rich-editor';
  root.contentEditable = 'true';
  root.spellcheck = true;
  root.setAttribute('role', 'textbox');
  root.setAttribute('aria-multiline', 'true');
  if (labelId) root.setAttribute('aria-labelledby', labelId);
  host.append(toolbar, root);

  const buttons = new Map(); // id -> main button
  let historyEnabled = false;

  function toolButton(item) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `tb-btn ${item.cls || ''}`;
    if (item.pre) b.append(Object.assign(document.createElement('span'), { className: 'tb-pre', textContent: item.pre }));
    if (item.text) b.append(item.text);
    else b.append(icon(item.ico));
    if (item.sub) b.append(Object.assign(document.createElement('sub'), { textContent: item.sub }));
    b.title = item.title;
    b.setAttribute('aria-label', item.title);
    if (item.menu) b.setAttribute('aria-haspopup', 'true');
    // Keep the selection in the editor when a button is pressed.
    b.addEventListener('mousedown', (e) => e.preventDefault());
    b.addEventListener('click', () => {
      if (item.menu) openMenu(item.menu, b);
      else if (item.split === 'inline') runTool(inlineItem);
      else if (item.split === 'lists') runTool(listItem);
      else runTool(item);
    });
    return b;
  }

  let inlineItem = MENUS.inline[0];
  try {
    inlineItem = MENUS.inline.find((m) => m.cmd === localStorage.getItem(INLINE_KEY)) || inlineItem;
  } catch (err) { /* storage off: bold */ }

  // Shows the remembered style on the main B button.
  function showInline() {
    const b = buttons.get('bold');
    if (!b) return;
    b.replaceChildren();
    b.className = `tb-btn tb-inline ${inlineItem.cls || ''}`;
    if (inlineItem.ico) b.append(icon(inlineItem.ico));
    else b.textContent = inlineItem.mark;
    const title = inlineItem.hint ? `${inlineItem.label} (${inlineItem.hint})` : inlineItem.label;
    b.title = title;
    b.setAttribute('aria-label', title);
  }

  function rememberInline(item) {
    inlineItem = item;
    try { localStorage.setItem(INLINE_KEY, item.cmd); } catch (err) { /* ignore */ }
    showInline();
  }

  let listItem = MENUS.lists[1];
  try {
    listItem = MENUS.lists.find((m) => m.block === localStorage.getItem(LIST_KEY)) || listItem;
  } catch (err) { /* storage off: bullets */ }

  // Shows the remembered list kind on the main list button.
  function showList() {
    const b = buttons.get('list');
    if (!b) return;
    b.replaceChildren(icon(listItem.main));
    const title = `${listItem.label} (${listItem.tip})`;
    b.title = title;
    b.setAttribute('aria-label', title);
  }

  function rememberList(item) {
    listItem = item;
    try { localStorage.setItem(LIST_KEY, item.block); } catch (err) { /* ignore */ }
    showList();
  }

  TOOLBAR.forEach((item) => {
    const b = toolButton(item);
    buttons.set(item.id, b);
    if (!item.split) {
      toolbar.append(b);
      return;
    }
    const group = document.createElement('span');
    group.className = 'tb-group';
    const more = document.createElement('button');
    more.type = 'button';
    more.className = 'tb-btn tb-caret';
    more.title = item.split === 'inline' ? 'Форматування тексту' : 'Види списків';
    more.setAttribute('aria-label', more.title);
    more.setAttribute('aria-haspopup', 'true');
    more.append(icon('chevron'));
    more.addEventListener('mousedown', (e) => e.preventDefault());
    more.addEventListener('click', () => openMenu(item.split, more));
    buttons.set(`${item.id}-caret`, more);
    group.append(b, more);
    toolbar.append(group);
  });
  showInline();
  showList();

  // ---------- Menus ----------

  let menu = null; // { node, anchor }

  function closeMenu() {
    if (!menu) return;
    menu.node.remove();
    menu.anchor.setAttribute('aria-expanded', 'false');
    menu = null;
    document.removeEventListener('mousedown', outsideMenu, true);
  }

  function outsideMenu(event) {
    if (menu && !menu.node.contains(event.target) && !menu.anchor.contains(event.target)) closeMenu();
  }

  function openMenu(name, anchor) {
    const same = menu && menu.anchor === anchor;
    closeMenu();
    if (same || root.contentEditable !== 'true') return;
    ensureSelection();
    const node = document.createElement('div');
    node.className = `tb-menu tb-menu-${name}`;
    node.setAttribute('role', 'menu');
    node.addEventListener('mousedown', (e) => e.preventDefault());

    if (name === 'color') {
      TEXT_COLORS.forEach((color) => {
        const sw = document.createElement('button');
        sw.type = 'button';
        sw.className = 'swatch';
        sw.dataset.color = color;
        sw.title = COLOR_NAMES[color];
        sw.setAttribute('aria-label', COLOR_NAMES[color]);
        sw.textContent = 'A';
        sw.addEventListener('click', () => { closeMenu(); applyColor(color); });
        node.append(sw);
      });
      const none = document.createElement('button');
      none.type = 'button';
      none.className = 'swatch swatch-none';
      none.title = 'Без кольору';
      none.setAttribute('aria-label', 'Без кольору');
      none.textContent = 'A';
      none.addEventListener('click', () => { closeMenu(); applyColor(''); });
      node.append(none);
      // Second row: own colours (up to 8) and «+» for a new one from the colour wheel.
      const own = palette ? palette.get() : [];
      own.forEach((hex) => {
        const sw = document.createElement('button');
        sw.type = 'button';
        sw.className = 'swatch swatch-own';
        sw.style.color = rgbaOf(hex);
        sw.title = `Свій колір ${hex.slice(0, 7)}`;
        sw.setAttribute('aria-label', sw.title);
        sw.textContent = 'A';
        sw.addEventListener('click', () => { closeMenu(); applyColor(hex); });
        node.append(sw);
      });
      if (palette) {
        const add = document.createElement('button');
        add.type = 'button';
        add.className = 'swatch swatch-add';
        add.title = 'Свій колір: колірне коло й прозорість';
        add.setAttribute('aria-label', add.title);
        add.append(icon('plus'));
        add.addEventListener('click', () => {
          const saved = selectionRange();
          const keep = saved ? saved.cloneRange() : null;
          closeMenu();
          openColorPicker({
            anchor: anchor,
            title: 'Колір тексту',
            initial: own[0] || '',
            onPick: (hex) => {
              if (keep) {
                const sel = window.getSelection();
                sel.removeAllRanges();
                sel.addRange(keep);
              }
              palette.add(hex);
              applyColor(hex);
            },
          });
        });
        node.append(add);
      }
    } else if (name === 'emoji') {
      EMOJI.forEach((emoji) => {
        const e = document.createElement('button');
        e.type = 'button';
        e.className = 'emoji-btn';
        e.textContent = emoji;
        e.addEventListener('click', () => {
          closeMenu();
          ensureSelection();
          document.execCommand('insertText', false, emoji);
        });
        node.append(e);
      });
    } else {
      MENUS[name].forEach((item) => {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = `tb-menu-item ${item.cls || ''}`;
        row.setAttribute('role', 'menuitem');
        if (item.ico) row.append(icon(item.ico, item.icoCls));
        else if (item.mark) row.append(Object.assign(document.createElement('span'), { className: 'mi-mark', textContent: item.mark }));
        if (item.needsHistory && !(historyEnabled && onHistory)) {
          row.disabled = true;
          row.title = 'Історія з’являється після першого збереження нотатки';
        }
        const label = document.createElement('span');
        label.className = 'mi-label';
        label.textContent = item.label;
        row.append(label);
        if (item.hint) {
          const hint = document.createElement('span');
          hint.className = 'mi-hint';
          hint.textContent = item.hint;
          row.append(hint);
        }
        row.addEventListener('click', () => {
          closeMenu();
          if (name === 'inline') rememberInline(item);
          if (name === 'lists') rememberList(item);
          runTool(item);
        });
        node.append(row);
      });
    }

    document.body.append(node);
    const box = anchor.getBoundingClientRect();
    const width = node.offsetWidth;
    node.style.left = `${Math.max(8, Math.min(box.left, window.innerWidth - width - 8))}px`;
    node.style.top = `${box.bottom + 4}px`;
    anchor.setAttribute('aria-expanded', 'true');
    menu = { node, anchor };
    document.addEventListener('mousedown', outsideMenu, true);
  }

  // The menu follows its button when the page scrolls (e.g. while the editor scrolls into view).
  window.addEventListener('scroll', () => {
    if (!menu) return;
    const box = menu.anchor.getBoundingClientRect();
    menu.node.style.top = `${box.bottom + 4}px`;
  }, { passive: true });
  window.addEventListener('resize', closeMenu);

  let history = [];
  let historyIndex = -1;
  let snapshotTimer = null;

  // ---------- Value ----------

  function render(md) {
    const blocks = parseBlocks(md);
    const nums = listNumbers(blocks);
    root.replaceChildren(...blocks.map((block, i) => {
      const node = blockElement(block, nums[i]);
      if (block.type === 'hr') {
        node.contentEditable = 'false';
        node.append(document.createElement('hr'));
      } else {
        appendInline(node, parseInline(block.text));
        if (!node.firstChild) node.append(document.createElement('br'));
      }
      return node;
    }));
  }

  function readBlocks() {
    return blockNodes().map((node) => ({
      type: node.dataset.type || 'p',
      indent: Number(node.dataset.indent || 0),
      checked: node.dataset.checked === 'true',
      text: node.dataset.type === 'hr' ? '' : inlineFromDom(node),
    }));
  }

  function getValue() {
    return blocksToMarkdown(readBlocks()).replace(/\s+$/, '');
  }

  function setValue(md) {
    render(md || '');
    history = [];
    historyIndex = -1;
    commit();
    updateToolbar();
  }

  function blockNodes() {
    return Array.from(root.children).filter((n) => n.classList.contains('blk'));
  }

  // ---------- Selection helpers ----------

  function selectionRange() {
    const sel = window.getSelection();
    if (!sel.rangeCount) return null;
    const range = sel.getRangeAt(0);
    return root.contains(range.startContainer) ? range : null;
  }

  function blockOf(node) {
    const elNode = node && (node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement);
    const blk = elNode && elNode.closest('.blk');
    return blk && blk.parentElement === root ? blk : null;
  }

  function currentBlock() {
    const range = selectionRange();
    return range ? blockOf(range.startContainer) : null;
  }

  function selectedBlocks() {
    const range = selectionRange();
    if (!range) return [];
    const nodes = blockNodes();
    const a = nodes.indexOf(blockOf(range.startContainer));
    const b = nodes.indexOf(blockOf(range.endContainer));
    if (a === -1) return [];
    return nodes.slice(a, (b === -1 ? a : b) + 1);
  }

  function textBeforeCaret(blk) {
    const range = selectionRange();
    if (!range) return '';
    const r = document.createRange();
    r.setStart(blk, 0);
    r.setEnd(range.startContainer, range.startOffset);
    return r.toString();
  }

  function placeCaret(blk, offset = 0) {
    const sel = window.getSelection();
    const range = document.createRange();
    let left = offset;
    const walker = document.createTreeWalker(blk, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();
    let placed = false;
    while (node) {
      if (left <= node.nodeValue.length) {
        range.setStart(node, left);
        placed = true;
        break;
      }
      left -= node.nodeValue.length;
      node = walker.nextNode();
    }
    if (!placed) {
      const last = blk.lastChild;
      if (last && last.nodeName === 'BR') range.setStartBefore(last);
      else range.setStart(blk, blk.childNodes.length);
    }
    range.collapse(true);
    sel.removeAllRanges();
    sel.addRange(range);
  }

  function caretPos() {
    const blk = currentBlock();
    if (!blk) return null;
    return { block: blockNodes().indexOf(blk), offset: textBeforeCaret(blk).length };
  }

  function restoreCaret(pos) {
    const nodes = blockNodes();
    if (!pos || !nodes.length) return;
    const blk = nodes[Math.min(pos.block, nodes.length - 1)];
    if (blk.dataset.type === 'hr') return;
    placeCaret(blk, pos.offset);
  }

  // ---------- Structure ----------

  function makeBlock(type = 'p', indent = 0) {
    const node = blockElement({ type, indent });
    if (type === 'hr') {
      node.contentEditable = 'false';
      node.append(document.createElement('hr'));
    } else {
      node.append(document.createElement('br'));
    }
    return node;
  }

  function isEmpty(blk) {
    return blk.dataset.type !== 'hr' && blk.textContent.replace(/​/g, '') === '';
  }

  function fillEmpty(blk) {
    if (blk.dataset.type === 'hr') return;
    if (isEmpty(blk) && !blk.querySelector('br')) {
      blk.replaceChildren(document.createElement('br'));
    }
  }

  function setType(blk, type) {
    blk.dataset.type = type;
    if (type !== 'todo') delete blk.dataset.checked;
    if (type !== 'ol') delete blk.dataset.num;
  }

  function setIndent(blk, indent) {
    const value = Math.max(0, Math.min(MAX_INDENT, indent));
    if (value) blk.dataset.indent = String(value); else delete blk.dataset.indent;
  }

  function renumber() {
    const nodes = blockNodes();
    const nums = listNumbers(nodes.map((n) => ({ type: n.dataset.type, indent: Number(n.dataset.indent || 0) })));
    nodes.forEach((n, i) => { if (n.dataset.type === 'ol') n.dataset.num = String(nums[i]); });
  }

  // Browsers sometimes leave stray nodes (text outside blocks, styled spans after a merge).
  // Clean up only when needed, keeping the caret in place with a temporary marker.
  function normalize() {
    if (!root.firstChild) {
      const blk = makeBlock();
      root.append(blk);
      placeCaret(blk);
      return;
    }
    const stray = Array.from(root.childNodes).some((n) => !(n.nodeType === Node.ELEMENT_NODE && n.classList.contains('blk')));
    const messy = Array.from(root.querySelectorAll('.blk:not([data-type="hr"]) *')).some((n) => !ALLOWED_INLINE.has(n.tagName) || n.hasAttribute('class')
      || (n.hasAttribute('style') && !(n.tagName === 'SPAN' && isTextColor(n.dataset.color) && n.dataset.color.startsWith('#')))
      || (n.tagName === 'SPAN' && !n.dataset.caret && !isTextColor(n.dataset.color) && n.dataset.weight !== 'semi')
      || (n.tagName === 'IMG' && !safeImageSrc(n.getAttribute('src'))));
    if (stray || messy) {
      const range = selectionRange();
      let marker = null;
      if (range) {
        marker = document.createElement('span');
        marker.dataset.caret = '';
        const r = range.cloneRange();
        r.collapse(true);
        r.insertNode(marker);
      }
      if (stray) {
        let pending = null;
        Array.from(root.childNodes).forEach((n) => {
          if (n.nodeType === Node.ELEMENT_NODE && n.classList.contains('blk')) { pending = null; return; }
          if (n.nodeType === Node.ELEMENT_NODE && /^(DIV|P|H[1-6]|LI|BLOCKQUOTE|PRE)$/.test(n.tagName)) {
            const blk = blockElement({ type: /^H[1-3]$/.test(n.tagName) ? n.tagName.toLowerCase() : 'p' });
            blk.append(...n.childNodes);
            n.replaceWith(blk);
            pending = null;
            return;
          }
          if (!pending) {
            pending = blockElement({ type: 'p' });
            n.before(pending);
          }
          pending.append(n);
        });
      }
      Array.from(root.querySelectorAll('.blk:not([data-type="hr"]) *')).reverse().forEach((n) => {
        if (n === marker) return;
        if (!ALLOWED_INLINE.has(n.tagName)) {
          if (n.tagName === 'SCRIPT' || n.tagName === 'STYLE') n.remove();
          else n.replaceWith(...n.childNodes);
          return;
        }
        n.removeAttribute('class');
        n.removeAttribute('style');
        if (n.tagName === 'IMG') {
          if (!safeImageSrc(n.getAttribute('src'))) { n.remove(); return; }
          Array.from(n.attributes).forEach((a) => { if (!IMG_ATTRS.includes(a.name)) n.removeAttribute(a.name); });
        } else if (n.tagName === 'SPAN') {
          const color = isTextColor(n.dataset.color) ? n.dataset.color : '';
          const semi = n.dataset.weight === 'semi';
          if (!color && !semi) { n.replaceWith(...n.childNodes); return; }
          Array.from(n.attributes).forEach((a) => n.removeAttribute(a.name));
          if (color) { n.dataset.color = color; paintColor(n); }
          if (semi) n.dataset.weight = 'semi';
        } else if (n.tagName === 'A') {
          const href = safeHref(n.getAttribute('href'));
          Array.from(n.attributes).forEach((a) => n.removeAttribute(a.name));
          if (href) n.setAttribute('href', href);
        } else {
          Array.from(n.attributes).forEach((a) => n.removeAttribute(a.name));
        }
      });
      if (marker && marker.isConnected) {
        const r = document.createRange();
        r.setStartBefore(marker);
        r.collapse(true);
        marker.remove();
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(r);
      }
      root.normalize();
    }
    blockNodes().forEach(fillEmpty);
  }

  // ---------- History ----------

  function commit() {
    clearTimeout(snapshotTimer);
    snapshotTimer = null;
    const md = getValue();
    const pos = caretPos();
    if (historyIndex >= 0 && history[historyIndex].md === md) {
      history[historyIndex].pos = pos || history[historyIndex].pos;
      return;
    }
    history = history.slice(0, historyIndex + 1);
    history.push({ md, pos });
    if (history.length > HISTORY_MAX) history.shift();
    historyIndex = history.length - 1;
  }

  function scheduleCommit() {
    clearTimeout(snapshotTimer);
    snapshotTimer = setTimeout(commit, 400);
  }

  // After undo / redo the caret goes to the END of what changed, so typing goes on from there.
  function restore(entry) {
    const before = blockNodes().map((n) => n.textContent);
    render(entry.md);
    root.focus();
    if (!placeAfterChange(before)) restoreCaret(entry.pos);
    changed(false);
  }

  function placeAfterChange(before) {
    const nodes = blockNodes();
    const after = nodes.map((n) => n.textContent);
    let start = 0;
    while (start < before.length && start < after.length && before[start] === after[start]) start++;
    if (start === before.length && start === after.length) return false; // only formatting changed
    let endB = before.length - 1;
    let endA = after.length - 1;
    while (endB >= start && endA >= start && before[endB] === after[endA]) { endB--; endA--; }
    if (endA < start) {
      // Whole lines were removed: the caret goes to the end of the line before them.
      const prev = nodes[Math.max(0, start - 1)];
      if (!prev || prev.dataset.type === 'hr') return false;
      placeCaret(prev, prev.textContent.length);
      return true;
    }
    const blk = nodes[endA];
    if (blk.dataset.type === 'hr') return false;
    const a = after[endA];
    const b = endB >= start ? before[endB] : '';
    let suffix = 0;
    while (suffix < a.length && suffix < b.length && a[a.length - 1 - suffix] === b[b.length - 1 - suffix]) suffix++;
    let prefix = 0;
    while (prefix < a.length - suffix && prefix < b.length - suffix && a[prefix] === b[prefix]) prefix++;
    placeCaret(blk, Math.max(prefix, a.length - suffix));
    return true;
  }

  function undo() {
    if (snapshotTimer) commit();
    if (historyIndex > 0) restore(history[--historyIndex]);
  }

  function redo() {
    if (snapshotTimer) commit();
    if (historyIndex < history.length - 1) restore(history[++historyIndex]);
  }

  // Runs a structural change as one undo step.
  function step(fn) {
    if (snapshotTimer) commit();
    fn();
    normalize();
    renumber();
    commit();
    changed(false);
  }

  function changed(record = true) {
    if (record) scheduleCommit();
    updateToolbar();
    if (onInput) onInput();
  }

  // ---------- Operations ----------

  // Shift+Enter: a new line inside the same block (same list item, quote or heading),
  // and the formatting around the caret goes on.
  function lineBreak() {
    const range = selectionRange();
    const blk = currentBlock();
    if (!range || !blk || blk.dataset.type === 'hr') return;
    if (!range.collapsed) range.deleteContents();
    const br = document.createElement('br');
    range.insertNode(br);
    // A break at the very end needs one more <br>, or the new empty line does not show.
    const after = document.createRange();
    after.setStartAfter(br);
    after.setEnd(blk, blk.childNodes.length);
    if (after.toString() === '' && !after.cloneContents().querySelector('br, img')) br.after(document.createElement('br'));
    const sel = window.getSelection();
    const caret = document.createRange();
    caret.setStartAfter(br);
    caret.collapse(true);
    sel.removeAllRanges();
    sel.addRange(caret);
  }

  // Removes the <br> that only holds an empty last line open (not the breaks inside the text).
  function dropTrailingBr(blk) {
    let last = blk.lastChild;
    while (last && last.nodeType === Node.ELEMENT_NODE && last.nodeName !== 'BR' && last.lastChild) last = last.lastChild;
    if (last && last.nodeName === 'BR') last.remove();
  }

  function splitBlock() {
    const range = selectionRange();
    const blk = currentBlock();
    if (!range || !blk || blk.dataset.type === 'hr') return;
    const type = blk.dataset.type;
    const indent = Number(blk.dataset.indent || 0);

    // Enter on an empty list item ends the list (or steps out one level).
    if (LIST_TYPES.has(type) && isEmpty(blk) && range.collapsed) {
      if (indent > 0) setIndent(blk, indent - 1); else setType(blk, 'p');
      return;
    }

    if (!range.collapsed) range.deleteContents();
    const nextType = LIST_TYPES.has(type) ? type : 'p';

    // At the start of a non-empty block: open an empty line above, keep the text where it is.
    if (textBeforeCaret(blk) === '' && !isEmpty(blk)) {
      const above = makeBlock(type.startsWith('h') ? 'p' : nextType, indent);
      blk.before(above);
      placeCaret(blk, 0);
      return;
    }

    const tail = document.createRange();
    tail.setStart(range.startContainer, range.startOffset);
    tail.setEnd(blk, blk.childNodes.length);
    const fragment = tail.extractContents();
    const next = blockElement({ type: nextType, indent });
    next.append(fragment);
    // Drop empty formatting shells left behind by the split.
    [blk, next].forEach((node) => {
      if (isEmpty(node)) node.replaceChildren(document.createElement('br'));
    });
    blk.after(next);
    placeCaret(next, 0);
  }

  function handleBackspace(event) {
    const range = selectionRange();
    const blk = currentBlock();
    if (!range || !range.collapsed || !blk || textBeforeCaret(blk) !== '') return;
    const type = blk.dataset.type;
    const indent = Number(blk.dataset.indent || 0);
    const prev = blk.previousElementSibling;
    if (type === 'ol') {
      // A numbered item turns back into plain text and keeps its number: «3.» stays as typed text.
      event.preventDefault();
      step(() => {
        const prefix = `${blk.dataset.num || 1}. `;
        setType(blk, 'p');
        if (isEmpty(blk)) blk.replaceChildren();
        blk.prepend(document.createTextNode(prefix));
        placeCaret(blk, prefix.length);
      });
    } else if (type !== 'p') {
      event.preventDefault();
      step(() => setType(blk, 'p'));
    } else if (indent > 0) {
      event.preventDefault();
      step(() => setIndent(blk, indent - 1));
    } else if (prev && prev.dataset.type === 'hr') {
      event.preventDefault();
      step(() => prev.remove());
    } else if (prev && isEmpty(blk)) {
      event.preventDefault();
      step(() => {
        blk.remove();
        placeCaret(prev, prev.textContent.length);
      });
    } else if (prev && !event.defaultPrevented) {
      // Merge into the previous block ourselves, so browsers do not add styled spans.
      event.preventDefault();
      step(() => {
        const at = prev.textContent.length;
        if (isEmpty(prev)) prev.replaceChildren(); else dropTrailingBr(prev);
        if (isEmpty(blk)) blk.replaceChildren(); else dropTrailingBr(blk);
        prev.append(...Array.from(blk.childNodes));
        blk.remove();
        fillEmpty(prev);
        placeCaret(prev, at);
      });
    }
  }

  function handleDelete(event) {
    const range = selectionRange();
    const blk = currentBlock();
    if (!range || !range.collapsed || !blk) return;
    const after = document.createRange();
    after.setStart(range.startContainer, range.startOffset);
    after.setEnd(blk, blk.childNodes.length);
    if (after.toString() !== '') return;
    const next = blk.nextElementSibling;
    if (!next) return;
    event.preventDefault();
    step(() => {
      if (next.dataset.type === 'hr') { next.remove(); return; }
      const at = blk.textContent.length;
      if (isEmpty(blk)) blk.replaceChildren(); else dropTrailingBr(blk);
      if (isEmpty(next)) next.replaceChildren(); else dropTrailingBr(next);
      blk.append(...Array.from(next.childNodes));
      next.remove();
      fillEmpty(blk);
      placeCaret(blk, at);
    });
  }

  function changeIndent(delta) {
    const blocks = selectedBlocks();
    if (!blocks.length) return;
    const pos = caretPos();
    step(() => {
      blocks.forEach((b) => setIndent(b, Number(b.dataset.indent || 0) + delta));
      restoreCaret(pos);
    });
  }

  function toggleBlockType(type) {
    const blocks = selectedBlocks().filter((b) => b.dataset.type !== 'hr');
    if (!blocks.length) return;
    const all = blocks.every((b) => b.dataset.type === type);
    const pos = caretPos();
    step(() => {
      blocks.forEach((b) => setType(b, all ? 'p' : type));
      restoreCaret(pos);
    });
  }

  function insertDivider() {
    const blk = currentBlock() || blockNodes()[blockNodes().length - 1];
    if (!blk) return;
    step(() => {
      const hr = makeBlock('hr');
      let target;
      if (isEmpty(blk) && blk.dataset.type === 'p') {
        blk.before(hr);
        target = blk;
      } else {
        blk.after(hr);
        target = hr.nextElementSibling;
        if (!target || target.dataset.type === 'hr') {
          target = makeBlock('p');
          hr.after(target);
        }
      }
      placeCaret(target, 0);
    });
  }

  // Ctrl+K or the toolbar button: a dialog with the link's text and address.
  // Over an existing link it edits that link (or removes it); over selected text it wraps
  // the text; with nothing selected it inserts a new link at the caret.
  function editLink() {
    const range = selectionRange();
    if (!range) return;
    const startEl = range.startContainer.nodeType === Node.ELEMENT_NODE
      ? range.startContainer : range.startContainer.parentElement;
    const found = startEl.closest('a');
    const existing = found && root.contains(found) ? found : null;
    const saved = range.cloneRange();
    const text = existing ? existing.textContent : saved.toString();
    const href = existing ? existing.getAttribute('href') || '' : '';

    openLinkDialog({ text, href, canRemove: Boolean(existing) }, (result) => {
      root.focus();
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(saved);
      step(() => {
        let a = existing;
        if (result.remove) {
          if (a) a.replaceWith(...a.childNodes);
          return;
        }
        if (a) {
          a.setAttribute('href', result.href);
          if (result.text !== text) a.textContent = result.text || result.href;
        } else {
          a = document.createElement('a');
          a.setAttribute('href', result.href);
          if (saved.collapsed || result.text !== text) {
            if (!saved.collapsed) saved.deleteContents();
            a.textContent = result.text || result.href;
          } else {
            a.append(saved.extractContents());
            a.querySelectorAll('a').forEach((inner) => inner.replaceWith(...inner.childNodes));
          }
          saved.insertNode(a);
        }
        const r = document.createRange();
        r.setStartAfter(a);
        r.collapse(true);
        sel.removeAllRanges();
        sel.addRange(r);
      });
    });
  }

  function ensureSelection() {
    if (selectionRange()) return;
    root.focus();
    const last = blockNodes().filter((b) => b.dataset.type !== 'hr').pop();
    if (last) placeCaret(last, last.textContent.length);
  }

  // Wraps or unwraps the selection in inline code (one line at a time; code holds plain text).
  function toggleCode() {
    const range = selectionRange();
    if (!range) return;
    const startEl = range.startContainer.nodeType === Node.ELEMENT_NODE ? range.startContainer : range.startContainer.parentElement;
    const inCode = startEl.closest('code');
    if (inCode && root.contains(inCode)) {
      step(() => inCode.replaceWith(document.createTextNode(inCode.textContent)));
      return;
    }
    if (range.collapsed || blockOf(range.startContainer) !== blockOf(range.endContainer)) return;
    step(() => {
      const code = document.createElement('code');
      code.textContent = range.toString();
      range.deleteContents();
      range.insertNode(code);
      const sel = window.getSelection();
      const r = document.createRange();
      r.selectNodeContents(code);
      sel.removeAllRanges();
      sel.addRange(r);
    });
  }

  // Colours the selected text ('' removes the colour). Works line by line.
  function applyColor(color) {
    applySpan('color', color);
  }

  // Semibold on/off: off when the selection starts in semibold text.
  function toggleSemibold() {
    const range = selectionRange();
    if (!range) return;
    const startEl = range.startContainer.nodeType === Node.ELEMENT_NODE ? range.startContainer : range.startContainer.parentElement;
    const inSemi = startEl.closest('span[data-weight="semi"]');
    applySpan('weight', inSemi && root.contains(inSemi) ? '' : 'semi');
  }

  // Sets data-<key> on spans around the selected text ('' removes it). Works line by line.
  function applySpan(key, value) {
    const color = value;
    const sel = `span[data-${key}]`;
    const range = selectionRange();
    if (!range || range.collapsed) return;
    const blocks = selectedBlocks().filter((b) => b.dataset.type !== 'hr');
    step(() => {
      const made = [];
      blocks.slice().reverse().forEach((blk) => {
        const part = document.createRange();
        part.selectNodeContents(blk);
        if (blk.contains(range.startContainer)) part.setStart(range.startContainer, range.startOffset);
        if (blk.contains(range.endContainer)) part.setEnd(range.endContainer, range.endOffset);
        if (part.collapsed) return;
        const fragment = part.extractContents();
        fragment.querySelectorAll(sel).forEach((sp) => sp.removeAttribute(`data-${key}`));
        // Step out of a coloured span around the caret, splitting it in two.
        let host = (part.startContainer.nodeType === Node.ELEMENT_NODE ? part.startContainer : part.startContainer.parentElement).closest(sel);
        if (host && !blk.contains(host)) host = null;
        if (host) {
          const tail = document.createRange();
          tail.setStart(part.startContainer, part.startOffset);
          tail.setEnd(host, host.childNodes.length);
          const rest = host.cloneNode(false);
          rest.append(tail.extractContents());
          host.after(rest);
          part.setStartAfter(host);
          part.collapse(true);
          if (!rest.textContent) rest.remove();
          if (!host.textContent) host.remove();
        }
        let node;
        if (color) {
          node = document.createElement('span');
          node.dataset[key] = color;
          if (key === 'color') paintColor(node);
          node.append(fragment);
        } else {
          node = document.createElement('span');
          node.append(fragment);
        }
        part.insertNode(node);
        made.unshift(node);
      });
      if (made.length) {
        const sel = window.getSelection();
        const r = document.createRange();
        r.setStartBefore(made[0]);
        r.setEndAfter(made[made.length - 1]);
        sel.removeAllRanges();
        sel.addRange(r);
      }
      // Plain wrappers (no colour) are unwrapped by normalize().
    });
  }

  function clearFormatting() {
    const blocks = selectedBlocks().filter((b) => b.dataset.type !== 'hr');
    if (!blocks.length) return;
    const pos = caretPos();
    step(() => {
      blocks.forEach((blk) => {
        const keep = Array.from(blk.querySelectorAll('img'));
        const text = blk.textContent;
        blk.replaceChildren(document.createTextNode(text), ...keep);
        fillEmpty(blk);
      });
      restoreCaret(pos);
    });
  }

  function runTool(item) {
    if (root.contentEditable !== 'true') return;
    if (item.cmd === 'undo') return undo();
    if (item.cmd === 'redo') return redo();
    if (item.cmd === 'history') {
      if (historyEnabled && onHistory) onHistory();
      return;
    }
    ensureSelection();
    if (item.heading) {
      // Pressed again on a heading (# or an older ## / ###): plain text again.
      const type = currentBlock()?.dataset.type;
      return toggleBlockType(HEADINGS.includes(type) ? type : 'h1');
    }
    if (item.block) return item.block === 'p' ? setBlocksPlain() : toggleBlockType(item.block);
    if (item.cmd === 'hr') return insertDivider();
    if (item.cmd === 'link') return editLink();
    if (item.cmd === 'code') return toggleCode();
    if (item.cmd === 'semibold') return toggleSemibold();
    if (item.cmd === 'indent') return changeIndent(1);
    if (item.cmd === 'outdent') return changeIndent(-1);
    if (item.cmd === 'clear') return clearFormatting();
    document.execCommand('styleWithCSS', false, false);
    document.execCommand(item.cmd, false, null);
    normalize();
    changed();
  }

  function setBlocksPlain() {
    const blocks = selectedBlocks().filter((b) => b.dataset.type !== 'hr');
    if (!blocks.length) return;
    const pos = caretPos();
    step(() => {
      blocks.forEach((b) => setType(b, 'p'));
      restoreCaret(pos);
    });
  }

  // Markdown-style shortcuts at the start of a line: "# ", "- ", "1. ", "[] ", "> ", "---".
  function applyShortcut(event) {
    const blk = currentBlock();
    if (!blk || blk.dataset.type === 'hr' || event.inputType !== 'insertText') return false;
    const before = textBeforeCaret(blk).replace(/ /g, ' ');
    if (event.data === '-' && blk.dataset.type === 'p' && blk.textContent === '---') {
      step(() => {
        blk.replaceChildren(document.createElement('br'));
        blk.before(makeBlock('hr'));
        placeCaret(blk, 0);
      });
      return true;
    }
    if (event.data !== ' ') return false;
    // Only «1. » (or «1) ») starts a numbered list; «3. » and other numbers stay text.
    const m = before.match(/^(#{1,3}|[-*]|1[.)]|\[[ xX]?\]|>) $/);
    if (!m) return false;
    const mark = m[1];
    let type = 'p';
    if (mark.startsWith('#')) type = `h${mark.length}`;
    else if (mark === '-' || mark === '*') type = 'ul';
    else if (/^\d/.test(mark)) type = 'ol';
    else if (mark.startsWith('[')) type = 'todo';
    else if (mark === '>') type = 'quote';
    if (type === blk.dataset.type) return false;
    step(() => {
      const r = document.createRange();
      r.setStart(blk, 0);
      const range = selectionRange();
      r.setEnd(range.startContainer, range.startOffset);
      r.deleteContents();
      setType(blk, type);
      if (type === 'todo' && /x/i.test(mark)) blk.dataset.checked = 'true';
      fillEmpty(blk);
      placeCaret(blk, 0);
    });
    return true;
  }

  // The nearest <a> or <code> around a place in the text.
  function inlineAround(node, tag) {
    const elNode = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
    const found = elNode && elNode.closest(tag);
    return found && root.contains(found) ? found : null;
  }

  // A start or end of a range at a text offset of the block.
  function textPoint(blk, offset) {
    const walker = document.createTreeWalker(blk, NodeFilter.SHOW_TEXT);
    let left = offset;
    let node = walker.nextNode();
    while (node && left > node.nodeValue.length) {
      left -= node.nodeValue.length;
      node = walker.nextNode();
    }
    return node ? [node, left] : [blk, blk.childNodes.length];
  }

  function caretAfter(node) {
    const r = document.createRange();
    r.setStartAfter(node);
    r.collapse(true);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(r);
  }

  // An address pasted over selected text makes that text a link (or gives a selected link
  // the new address). Returns false when the text should simply be replaced.
  function linkSelection(href) {
    const range = selectionRange();
    if (!range || range.collapsed) return false;
    const blk = blockOf(range.startContainer);
    if (!blk || blk !== blockOf(range.endContainer)) return false;
    const selected = range.toString().trim();
    if (!selected || findUrls(selected).length) return false; // an address is replaced, not relabelled
    if (inlineAround(range.commonAncestorContainer, 'code')) return false;
    const inLink = inlineAround(range.commonAncestorContainer, 'a');
    step(() => {
      if (inLink) {
        inLink.setAttribute('href', href);
        caretAfter(inLink);
        return;
      }
      const a = document.createElement('a');
      a.setAttribute('href', href);
      a.append(range.extractContents());
      a.querySelectorAll('a').forEach((inner) => inner.replaceWith(...inner.childNodes));
      range.insertNode(a);
      // Links that were only partly selected may leave empty pieces behind.
      blk.querySelectorAll('a').forEach((n) => { if (!n.textContent && !n.querySelector('img')) n.remove(); });
      caretAfter(a);
    });
    return true;
  }

  // Inserts one line of text at the caret and turns the addresses in it into links.
  function pasteLine(text) {
    const urls = findUrls(text);
    if (!urls.length) {
      document.execCommand('insertText', false, text);
      return;
    }
    step(() => {
      // Delete first: typing over a whole link would keep the old <a> with its old address.
      const range = selectionRange();
      if (range && !range.collapsed) document.execCommand('delete');
      document.execCommand('insertText', false, text);
      const blk = currentBlock();
      if (!blk) return;
      const end = textBeforeCaret(blk).length;
      const from = end - text.length;
      let last = null;
      urls.reverse().forEach((url) => {
        const r = document.createRange();
        // From the end of the address: a start at a border belongs to the text after it.
        const [endNode, endAt] = textPoint(blk, from + url.end);
        const [startNode, startAt] = textPoint(blk, from + url.start + 1);
        r.setStart(startNode, startAt - 1);
        r.setEnd(endNode, endAt);
        if (inlineAround(startNode, 'a') || inlineAround(startNode, 'code')) return;
        const a = document.createElement('a');
        a.setAttribute('href', url.href);
        a.append(r.extractContents());
        r.insertNode(a);
        if (!last) last = { a, atEnd: url.end === text.length };
      });
      if (last && last.atEnd) caretAfter(last.a);
      else placeCaret(blk, end);
    });
  }

  function pastePlain(text) {
    const whole = text.trim();
    const [only] = findUrls(whole);
    if (only && only.start === 0 && only.end === whole.length) {
      if (!linkSelection(only.href)) pasteLine(whole);
      return;
    }
    const lines = text.replace(/\r\n?/g, '\n').split('\n');
    if (lines.length === 1) {
      pasteLine(lines[0]);
      return;
    }
    const range = selectionRange();
    let blk = currentBlock();
    if (!range || !blk) return;
    step(() => {
      if (!range.collapsed) range.deleteContents();
      if (blk.dataset.type === 'hr') {
        const p = makeBlock('p');
        blk.after(p);
        blk = p;
        placeCaret(p, 0);
      }
      const at = selectionRange();
      const tail = document.createRange();
      tail.setStart(at.startContainer, at.startOffset);
      tail.setEnd(blk, blk.childNodes.length);
      const rest = tail.extractContents();
      const pasted = parseBlocks(lines.join('\n'));
      const nums = listNumbers(pasted);
      // First line joins the current block; the others become blocks of their own.
      // The text after the caret (with the <br> holding an empty line) went into `rest`; a <br>
      // still here is a line break before the caret (Shift+Enter) and stays.
      appendInline(blk, linkUrls(parseInline(pasted[0].type === 'hr' ? '---' : pasted[0].text)));
      let last = blk;
      pasted.slice(1).forEach((b, i) => {
        const node = makeBlock(b.type, b.indent);
        if (b.type === 'ol') node.dataset.num = String(nums[i + 1]);
        if (b.type === 'todo' && b.checked) node.dataset.checked = 'true';
        if (b.type !== 'hr') {
          node.replaceChildren();
          appendInline(node, linkUrls(parseInline(b.text)));
        }
        last.after(node);
        last = node;
      });
      if (last.dataset.type === 'hr') {
        const p = makeBlock('p');
        last.after(p);
        last = p;
      }
      const offset = last.textContent.length;
      last.append(rest);
      [blk, last].forEach((n) => { if (isEmpty(n)) n.replaceChildren(document.createElement('br')); });
      placeCaret(last, offset);
    });
  }

  function updateToolbar() {
    const blk = currentBlock();
    const type = blk ? blk.dataset.type : '';
    const mark = (id, active) => {
      const b = buttons.get(id);
      if (!b) return;
      b.classList.toggle('active', active);
      b.setAttribute('aria-pressed', String(active));
    };
    const range = selectionRange();
    const startEl = range && (range.startContainer.nodeType === Node.ELEMENT_NODE ? range.startContainer : range.startContainer.parentElement);
    let on = false;
    if (blk && startEl) {
      if (inlineItem.cmd === 'code') on = Boolean(startEl.closest('code'));
      else if (inlineItem.cmd === 'semibold') on = Boolean(startEl.closest('span[data-weight="semi"]'));
      else {
        try { on = document.queryCommandState(inlineItem.cmd); } catch (err) { on = false; }
      }
    }
    mark('bold', on);
    mark('heading', HEADINGS.includes(type));
    mark('list', ['ul', 'ol', 'todo'].includes(type));
    mark('link', Boolean(startEl && startEl.closest('a')));
    buttons.get('undo').disabled = root.contentEditable !== 'true' || (historyIndex <= 0 && !snapshotTimer);
    buttons.get('redo').disabled = root.contentEditable !== 'true' || historyIndex >= history.length - 1;
  }

  // ---------- Events ----------

  root.addEventListener('keydown', (event) => {
    const mod = event.ctrlKey || event.metaKey;
    // event.code, not event.key: shortcuts must work in the Ukrainian layout too (К = K).
    if (mod && !event.altKey && event.code === 'KeyZ') {
      event.preventDefault();
      if (event.shiftKey) redo(); else undo();
    } else if (mod && event.code === 'KeyY') {
      event.preventDefault();
      redo();
    } else if (mod && !event.altKey && event.code === 'KeyK') {
      event.preventDefault();
      editLink();
    } else if (event.key === 'Tab' && !mod && !event.altKey) {
      event.preventDefault();
      changeIndent(event.shiftKey ? -1 : 1);
    } else if (event.key === 'Enter' && event.shiftKey && !mod && !event.isComposing) {
      event.preventDefault();
      step(lineBreak);
    } else if (event.key === 'Enter' && !mod && !event.isComposing) {
      event.preventDefault();
      step(splitBlock);
    } else if (event.key === 'Backspace' && !mod && !event.isComposing) {
      handleBackspace(event);
    } else if (event.key === 'Delete' && !mod && !event.isComposing) {
      handleDelete(event);
    }
  });

  root.addEventListener('beforeinput', (event) => {
    if (event.inputType === 'historyUndo') { event.preventDefault(); undo(); }
    else if (event.inputType === 'historyRedo') { event.preventDefault(); redo(); }
    else if (event.inputType === 'insertParagraph' || event.inputType === 'insertLineBreak') {
      // Phones send Enter here instead of keydown (Shift+Enter as insertLineBreak).
      event.preventDefault();
      step(event.inputType === 'insertLineBreak' ? lineBreak : splitBlock);
    } else if (event.inputType === 'insertFromDrop') {
      event.preventDefault();
    }
  });

  root.addEventListener('input', (event) => {
    if (applyShortcut(event)) return;
    normalize();
    renumber();
    changed();
  });

  root.addEventListener('paste', (event) => {
    event.preventDefault();
    const text = event.clipboardData ? event.clipboardData.getData('text/plain') : '';
    if (text) pastePlain(text);
  });

  root.addEventListener('drop', (event) => event.preventDefault());

  // A click on the checkbox area of a to-do line ticks it.
  root.addEventListener('mousedown', (event) => {
    const blk = blockOf(event.target);
    if (!blk || blk.dataset.type !== 'todo' || root.contentEditable !== 'true') return;
    const box = blk.getBoundingClientRect();
    const textStart = parseFloat(getComputedStyle(blk).paddingLeft) || 0;
    if (event.clientX - box.left > textStart) return;
    event.preventDefault();
    step(() => {
      if (blk.dataset.checked === 'true') delete blk.dataset.checked;
      else blk.dataset.checked = 'true';
    });
  });

  // A click on a link opens it in a new tab, also while editing. Selecting its text with the
  // mouse does not, and the second click of a double click does not open it again.
  let pressedAt = null;
  root.addEventListener('mousedown', (event) => { pressedAt = [event.clientX, event.clientY]; });
  root.addEventListener('click', (event) => {
    const a = event.target.closest && event.target.closest('a');
    if (!a) return;
    event.preventDefault();
    const range = selectionRange();
    const dragged = pressedAt && Math.hypot(event.clientX - pressedAt[0], event.clientY - pressedAt[1]) > 4;
    if (event.detail > 1 || dragged || (range && !range.collapsed)) return;
    const href = safeHref(a.getAttribute('href'));
    if (href) window.open(href, '_blank', 'noopener,noreferrer');
  });

  document.addEventListener('selectionchange', () => {
    if (document.activeElement === root) updateToolbar();
  });

  render('');

  return {
    element: root,
    getValue,
    setValue,
    focus() { root.focus(); },
    setDisabled(disabled) {
      root.contentEditable = disabled ? 'false' : 'true';
      buttons.forEach((b) => { b.disabled = disabled; });
      if (disabled) closeMenu();
      else updateToolbar();
    },
    // «Історія версій» works only for a note that is already saved.
    setHistoryEnabled(enabled) {
      historyEnabled = Boolean(enabled);
      updateToolbar();
    },
  };
}

// ---------- Link dialog ----------

let linkDialog = null;

// One shared <dialog> for all editors, built with DOM methods only.
function buildLinkDialog() {
  const dialog = document.createElement('dialog');
  dialog.className = 'dialog dialog-small link-dialog';
  dialog.setAttribute('aria-labelledby', 'link-dialog-heading');
  const form = document.createElement('form');
  form.className = 'dialog-form';
  form.noValidate = true;

  const heading = document.createElement('h2');
  heading.id = 'link-dialog-heading';
  heading.textContent = 'Посилання';

  const field = (labelText, input) => {
    const label = document.createElement('label');
    label.className = 'field';
    const span = document.createElement('span');
    span.textContent = labelText;
    label.append(span, input);
    return label;
  };
  const textInput = document.createElement('input');
  textInput.type = 'text';
  textInput.maxLength = 500;
  textInput.autocomplete = 'off';
  textInput.placeholder = 'Що буде видно в нотатці';
  const urlInput = document.createElement('input');
  urlInput.type = 'url';
  urlInput.autocomplete = 'off';
  urlInput.placeholder = 'https://…';
  urlInput.spellcheck = false;

  const status = document.createElement('p');
  status.className = 'status';
  status.setAttribute('role', 'status');

  const actions = document.createElement('div');
  actions.className = 'actions';
  const button = (text, cls, type = 'button') => {
    const b = document.createElement('button');
    b.type = type;
    b.className = cls;
    b.textContent = text;
    return b;
  };
  const save = button('Зберегти', 'btn', 'submit');
  const cancel = button('Скасувати', 'btn btn-ghost');
  const remove = button('Прибрати посилання', 'btn btn-danger push-right');
  actions.append(save, cancel, remove);
  form.append(heading, field('Текст', textInput), field('Адреса', urlInput), status, actions);
  dialog.append(form);
  document.body.append(dialog);

  let onDone = null;
  const finish = (result) => {
    const done = onDone;
    onDone = null;
    dialog.close();
    if (done && result) done(result);
  };
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const raw = urlInput.value.trim();
    const href = raw ? safeHref(/^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`) : '';
    if (!href) {
      status.textContent = raw
        ? 'Підходять лише адреси http://, https:// або mailto:'
        : 'Вставте адресу посилання.';
      status.dataset.kind = 'error';
      urlInput.focus();
      return;
    }
    finish({ href, text: textInput.value.replace(/\s+/g, ' ').trim() });
  });
  cancel.addEventListener('click', () => finish(null));
  remove.addEventListener('click', () => finish({ remove: true }));
  dialog.addEventListener('close', () => { onDone = null; });

  return {
    open({ text, href, canRemove }, done) {
      onDone = done;
      textInput.value = text.replace(/\s+/g, ' ').trim();
      urlInput.value = href;
      remove.hidden = !canRemove;
      status.textContent = '';
      status.dataset.kind = '';
      dialog.showModal();
      // Text already chosen: the address is what is left to fill in.
      (textInput.value ? urlInput : textInput).focus();
    },
  };
}

function openLinkDialog(values, done) {
  if (!linkDialog) linkDialog = buildLinkDialog();
  linkDialog.open(values, done);
}
