// «Команда»: the team photo on a stage under the top bar. Every member with a character
// (the server's `character`) has an invisible area over that character. Hovering it shows, after
// 0.3 s and right of the pointer, the member's card (avatar, name, bio); it stays where it
// appeared and goes when the pointer leaves. A click opens the member's profile. The photo itself
// never changes. On touch screens the first tap shows the card under the photo, the second tap
// on the same character (or the button on the card) opens the profile.
// Members without a character are not on this page; characters without a member do nothing.

import { OUTLINES } from './team-outlines.js';

const SHOW_DELAY = 300; // ms
const SVG_NS = 'http://www.w3.org/2000/svg';
// The photo itself is the background of .team-photo (styles.css): one file per theme.
const photoUrl = () => new URL(document.documentElement.dataset.theme === 'dark' ? '../img/team.webp' : '../img/team-light.webp', import.meta.url).href;

let parts = null; // { stage, photo, hits, card, status }
let opts = { avatar: null, hrefOf: null };
let members = [];
let active = null;
let timer = 0;
let cursor = null;
let firstTap = false;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function svg(tag, attrs = {}) {
  const node = document.createElementNS(SVG_NS, tag);
  Object.entries(attrs).forEach(([k, v]) => node.setAttribute(k, v));
  return node;
}

const isTouchEvent = (e) => e.pointerType === 'touch';
const touchMode = () => window.matchMedia('(hover: none)').matches;

// options: avatar(member) → element, hrefOf(member) → '#team/<id>'.
export function initTeamPhoto(container, options) {
  opts = { ...opts, ...options };
  const stage = el('div', 'team-stage');
  stage.hidden = true;
  const wrap = el('div', 'team-photo-wrap');
  const photo = svg('svg', { class: 'team-photo', viewBox: '0 0 1920 1080', role: 'group', 'aria-label': 'Фото команди' });
  const hits = svg('g');
  photo.append(hits);
  const card = el('div', 'team-person');
  card.hidden = true;
  const status = el('p', 'status team-status');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  const frame = el('div', 'team-photo-frame');
  frame.append(photo, el('div', 'team-photo-fade'));
  wrap.append(frame, card);
  stage.append(status, wrap);
  container.append(stage);
  parts = { stage, photo, hits, card, status };
  window.addEventListener('resize', () => { if (!stage.hidden) layout(); });
}

// Loads the photo ahead of time (after the own notes), so «Команда» shows it at once.
export function preloadTeamPhoto() {
  const img = new Image();
  img.decoding = 'async';
  img.src = photoUrl();
}

export function showTeamPhoto(visible) {
  if (!parts) return;
  parts.stage.hidden = !visible;
  document.body.classList.toggle('team-photo-open', visible);
  clear();
  if (visible) layout();
}

export function teamPhotoStatus() {
  return parts ? parts.status : null;
}

// Members from listTeam; only those with a known character get an area on the photo.
export function setTeamMembers(list) {
  if (!parts) return;
  members = list || [];
  const links = [];
  Object.entries(OUTLINES).forEach(([key, shape]) => {
    const member = members.find((m) => m.character === key);
    if (member) links.push(hitArea(member, shape));
  });
  parts.hits.replaceChildren(...links);
  if (active && !members.some((m) => m.id === active.id)) clear();
}

function hitArea(member, shape) {
  const link = svg('a', { href: opts.hrefOf(member), 'aria-label': member.name });
  link.append(svg('path', { d: shape.d }));
  link.addEventListener('pointerenter', (e) => { if (!isTouchEvent(e)) showSoon(member, e); });
  link.addEventListener('pointermove', (e) => { if (!isTouchEvent(e)) cursor = e; });
  link.addEventListener('pointerleave', (e) => { if (!isTouchEvent(e)) clear(); });
  link.addEventListener('pointerdown', (e) => { firstTap = isTouchEvent(e) && (!active || active.id !== member.id); });
  link.addEventListener('focus', () => {
    if (!link.matches(':focus-visible')) return;
    const box = link.getBoundingClientRect();
    show(member, { clientX: box.left + box.width / 2, clientY: box.top + box.height / 3 });
  });
  link.addEventListener('blur', clear);
  link.addEventListener('click', (e) => {
    // Touch: the first tap shows the person, the second one on the same character opens the profile.
    if (firstTap) { e.preventDefault(); show(member); }
    firstTap = false;
  });
  return link;
}

// The member's card: avatar, name (with «Так-так, це ти)» for oneself), up to 6 lines of bio, line breaks kept.
function show(member, at) {
  clearTimeout(timer);
  const { card } = parts;
  if (!active || active.id !== member.id) {
    active = member;
    const text = el('div', 'member-text');
    // The name and, for oneself, a badge on the same line; a long name widens the card.
    const head = el('div', 'team-person-head');
    head.append(el('p', 'member-name', member.name));
    if (member.me) head.append(el('span', 'team-person-me', 'Так-так, це ти)'));
    text.append(head);
    if (!at) {
      const open = el('a', 'btn btn-small', 'Відкрити профіль');
      open.href = opts.hrefOf(member);
      text.append(open);
    }
    card.className = 'card member team-person';
    card.replaceChildren(opts.avatar(member), text);
    card.hidden = false;
  }
  if (at) place(at.clientX, at.clientY);
}

// The card appears where the pointer is after the delay, and then stays put.
function showSoon(member, e) {
  clear();
  cursor = e;
  timer = setTimeout(() => show(member, cursor), SHOW_DELAY);
}

function clear() {
  if (!parts) return;
  clearTimeout(timer);
  active = null;
  const { card, stage } = parts;
  const touch = stage.classList.contains('touch');
  card.hidden = !touch;
  card.className = 'team-person hint';
  card.style.left = '';
  card.style.top = '';
  card.replaceChildren(el('p', '', 'Торкнись персонажа'));
}

// Right of the pointer; where it does not fit, left of it.
function place(x, y) {
  const { card } = parts;
  const w = card.offsetWidth;
  const h = card.offsetHeight;
  const right = document.documentElement.clientWidth;
  const left = x + 18 + w + 8 <= right ? x + 18 : x - 18 - w;
  card.style.left = `${Math.max(8, left)}px`;
  card.style.top = `${Math.max(8, Math.min(y - 20, window.innerHeight - h - 8))}px`;
}

function layout() {
  const touch = touchMode();
  if (parts.stage.classList.contains('touch') !== touch) {
    parts.stage.classList.toggle('touch', touch);
    clear();
  }
}
