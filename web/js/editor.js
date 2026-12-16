// Rich text editor for notes: a contenteditable area made of flat blocks (one per line),
// with a toolbar, Markdown-style shortcuts and its own undo history.
// The value is the plain-text markup from rich.js; the editor never reads or writes innerHTML.
import {
  parseBlocks, blocksToMarkdown, listNumbers, parseInline, appendInline, inlineFromDom,
  blockElement, safeHref, MAX_INDENT,
} from './rich.js';

const ALLOWED_INLINE = new Set(['B', 'STRONG', 'I', 'EM', 'U', 'S', 'STRIKE', 'DEL', 'CODE', 'A', 'BR']);
const LIST_TYPES = new Set(['ul', 'ol', 'todo', 'quote']);
const HISTORY_MAX = 200;

const TOOLBAR = [
  { cmd: 'bold', label: 'Ж', title: 'Жирний (Ctrl+B)', cls: 'tb-bold' },
  { cmd: 'italic', label: 'К', title: 'Курсив (Ctrl+I)', cls: 'tb-italic' },
  { cmd: 'underline', label: 'П', title: 'Підкреслений (Ctrl+U)', cls: 'tb-underline' },
  { cmd: 'strikeThrough', label: 'З', title: 'Закреслений', cls: 'tb-strike' },
  { cmd: 'link', label: '🔗', title: 'Посилання (Ctrl+K)' },
  null,
  { block: 'h1', label: 'H1', title: 'Заголовок (# пробіл)' },
  { block: 'h2', label: 'H2', title: 'Підзаголовок (## пробіл)' },
  { block: 'h3', label: 'H3', title: 'Малий підзаголовок (### пробіл)' },
  null,
  { block: 'todo', label: '☑', title: 'Чеклист ([] пробіл)' },
  { block: 'ul', label: '•', title: 'Маркований список (- пробіл)' },
  { block: 'ol', label: '1.', title: 'Нумерований список (1. пробіл)' },
  { block: 'quote', label: '❝', title: 'Цитата (> пробіл)' },
  { cmd: 'hr', label: '―', title: 'Роздільник (---)' },
  null,
  { cmd: 'outdent', label: '⇤', title: 'Зменшити відступ (Shift+Tab)' },
  { cmd: 'indent', label: '⇥', title: 'Збільшити відступ (Tab)' },
];

export function createRichEditor(host, { labelId, onInput } = {}) {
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

  const buttons = [];
  TOOLBAR.forEach((item) => {
    if (!item) {
      toolbar.append(Object.assign(document.createElement('span'), { className: 'tb-sep' }));
      return;
    }
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `tb-btn ${item.cls || ''}`;
    b.textContent = item.label;
    b.title = item.title;
    b.setAttribute('aria-label', item.title);
    // Keep the selection in the editor when a button is pressed.
    b.addEventListener('mousedown', (e) => e.preventDefault());
    b.addEventListener('click', () => runTool(item));
    buttons.push(b);
    toolbar.append(b);
  });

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
    const messy = Array.from(root.querySelectorAll('.blk:not([data-type="hr"]) *')).some((n) => !ALLOWED_INLINE.has(n.tagName) || n.hasAttribute('style') || n.hasAttribute('class'));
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
          if (n.tagName === 'IMG' || n.tagName === 'SCRIPT' || n.tagName === 'STYLE') n.remove();
          else n.replaceWith(...n.childNodes);
          return;
        }
        n.removeAttribute('class');
        n.removeAttribute('style');
        if (n.tagName === 'A') {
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

  function restore(entry) {
    render(entry.md);
    root.focus();
    restoreCaret(entry.pos);
    changed(false);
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
    if (type !== 'p') {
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
        if (isEmpty(prev)) prev.replaceChildren();
        Array.from(prev.querySelectorAll('br')).forEach((br) => br.remove());
        const moved = Array.from(blk.childNodes).filter((n) => n.nodeName !== 'BR');
        prev.append(...moved);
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
      if (isEmpty(blk)) blk.replaceChildren();
      Array.from(blk.querySelectorAll('br')).forEach((br) => br.remove());
      blk.append(...Array.from(next.childNodes).filter((n) => n.nodeName !== 'BR'));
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

  function runTool(item) {
    if (root.contentEditable !== 'true') return;
    if (!selectionRange()) {
      root.focus();
      const last = blockNodes().filter((b) => b.dataset.type !== 'hr').pop();
      if (last) placeCaret(last, last.textContent.length);
    }
    if (item.block) return toggleBlockType(item.block);
    if (item.cmd === 'hr') return insertDivider();
    if (item.cmd === 'link') return editLink();
    if (item.cmd === 'indent') return changeIndent(1);
    if (item.cmd === 'outdent') return changeIndent(-1);
    document.execCommand('styleWithCSS', false, false);
    document.execCommand(item.cmd, false, null);
    normalize();
    changed();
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
    const m = before.match(/^(#{1,3}|[-*]|\d{1,3}[.)]|\[[ xX]?\]|>) $/);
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

  function pastePlain(text) {
    const lines = text.replace(/\r\n?/g, '\n').split('\n');
    if (lines.length === 1) {
      document.execCommand('insertText', false, lines[0]);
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
      Array.from(blk.querySelectorAll('br')).forEach((br) => br.remove());
      appendInline(blk, parseInline(pasted[0].type === 'hr' ? '---' : pasted[0].text));
      let last = blk;
      pasted.slice(1).forEach((b, i) => {
        const node = makeBlock(b.type, b.indent);
        if (b.type === 'ol') node.dataset.num = String(nums[i + 1]);
        if (b.type === 'todo' && b.checked) node.dataset.checked = 'true';
        if (b.type !== 'hr') {
          node.replaceChildren();
          appendInline(node, parseInline(b.text));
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
    buttons.forEach((b, i) => {
      const item = TOOLBAR.filter(Boolean)[i];
      let active = false;
      if (item.block) active = item.block === type;
      else if (['bold', 'italic', 'underline', 'strikeThrough'].includes(item.cmd) && blk) {
        try { active = document.queryCommandState(item.cmd); } catch (err) { active = false; }
      }
      b.classList.toggle('active', active);
      b.setAttribute('aria-pressed', String(active));
    });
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
      // Phones send Enter here instead of keydown.
      event.preventDefault();
      step(splitBlock);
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

  // Links in the editor do not navigate; Ctrl+click opens them.
  root.addEventListener('click', (event) => {
    const a = event.target.closest && event.target.closest('a');
    if (!a) return;
    event.preventDefault();
    if ((event.ctrlKey || event.metaKey) && safeHref(a.getAttribute('href'))) {
      window.open(a.getAttribute('href'), '_blank', 'noopener');
    }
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
