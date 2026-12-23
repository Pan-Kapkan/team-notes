/**
 * The page scrollbar drawn over the content, so it takes no room: the native one is hidden
 * (styles.css) and this thin thumb on the right edge shows while scrolling or when the mouse is
 * near it, and can be dragged. Touch screens keep their own overlay scrolling.
 */
const HIDE_AFTER = 900; // ms after the last scroll
const NEAR_EDGE = 16; // px from the right edge where the mouse shows the thumb

export function initScrollbar() {
  if (window.matchMedia('(pointer: coarse)').matches) return;
  const thumb = document.createElement('div');
  thumb.id = 'page-thumb';
  thumb.setAttribute('aria-hidden', 'true');
  document.body.append(thumb);
  const root = document.documentElement;
  let hideTimer = 0;
  let drag = null;
  let near = false;

  const scrollable = () => getComputedStyle(root).overflowY !== 'hidden' && root.scrollHeight > window.innerHeight + 1;

  function place() {
    if (!scrollable()) { thumb.classList.remove('show'); thumb.hidden = true; return; }
    thumb.hidden = false;
    const view = window.innerHeight;
    const total = root.scrollHeight;
    const h = Math.max(32, (view / total) * view);
    const top = (window.scrollY / Math.max(1, total - view)) * (view - h);
    thumb.style.height = `${h}px`;
    thumb.style.transform = `translateY(${top}px)`;
  }
  function show() {
    place();
    if (thumb.hidden) return;
    thumb.classList.add('show');
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => { if (!drag && !near) thumb.classList.remove('show'); }, HIDE_AFTER);
  }

  window.addEventListener('scroll', show, { passive: true });
  window.addEventListener('resize', place);
  new ResizeObserver(place).observe(document.body);
  document.addEventListener('pointermove', (e) => {
    const was = near;
    near = e.pointerType === 'mouse' && window.innerWidth - e.clientX <= NEAR_EDGE;
    if (near && !was) show();
    else if (!near && was && !drag) show();
  }, { passive: true });

  thumb.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    thumb.setPointerCapture(e.pointerId);
    drag = { y: e.clientY, scroll: window.scrollY };
    thumb.classList.add('dragging');
  });
  thumb.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const view = window.innerHeight;
    const total = root.scrollHeight;
    const h = thumb.getBoundingClientRect().height;
    const ratio = (total - view) / Math.max(1, view - h);
    window.scrollTo(0, drag.scroll + (e.clientY - drag.y) * ratio);
  });
  const stop = () => { drag = null; thumb.classList.remove('dragging'); show(); };
  thumb.addEventListener('pointerup', stop);
  thumb.addEventListener('pointercancel', stop);
  place();
}
