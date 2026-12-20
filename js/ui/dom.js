// Tiny DOM helpers + screen transitions + modal sheet + icon set.
import { sfx } from '../core/audio.js';
import { haptic } from '../core/fx.js';

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function el(html) {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
}

let current = null;
let navEl = null;
/** Swap the visible screen. `cls` adds classes to the .screen element. Returns the new screen element. */
export function mount(html, { cls = '', nav = null } = {}) {
  const app = document.getElementById('app');
  document.querySelector('.boot')?.remove();
  const next = el(`<section class="screen ${cls}">${html}</section>`);
  if (current) {
    const old = current;
    old.classList.add('out');
    setTimeout(() => old.remove(), 230);
  }
  app.appendChild(next);
  current = next;
  if (navEl) { navEl.remove(); navEl = null; }
  if (nav) { navEl = el(nav); app.appendChild(navEl); next.classList.add('with-nav'); }
  next.scrollTop = 0;
  return next;
}
export const currentScreen = () => current;

/** Delegate clicks on [data-act] inside root to handlers map. */
export function on(root, handlers) {
  root.addEventListener('click', (e) => {
    const t = e.target.closest('[data-act]');
    if (!t || !root.contains(t)) return;
    const fn = handlers[t.dataset.act];
    if (!fn) return;
    if (!t.dataset.quiet) { sfx.tap(); haptic('light'); }
    fn(t, e);
  });
}

export function modal(html, { onClose } = {}) {
  const back = el(`<div class="modal-back"><div class="modal">${html}</div></div>`);
  document.body.appendChild(back);
  const close = () => { back.remove(); onClose?.(); };
  back.addEventListener('click', (e) => { if (e.target === back) close(); });
  return { el: back.firstElementChild, close };
}

const I = (d, extra = '') => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" ${extra}>${d}</svg>`;
export const ICON = {
  hq: I('<path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/><path d="M10 20v-6h4v6"/>'),
  map: I('<path d="M9 4L3 6v14l6-2 6 2 6-2V4l-6 2-6-2z"/><path d="M9 4v14M15 6v14"/>'),
  medal: I('<circle cx="12" cy="15" r="5"/><path d="M8.5 11L6 3h4l2 5 2-5h4l-2.5 8"/>'),
  eye: I('<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>'),
  back: I('<path d="M15 18l-6-6 6-6"/>'),
  close: I('<path d="M18 6L6 18M6 6l12 12"/>'),
  gear: I('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-1.8-.3 1.7 1.7 0 00-1 1.5V21a2 2 0 11-4 0v-.1a1.7 1.7 0 00-1.1-1.5 1.7 1.7 0 00-1.8.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.7 1.7 0 00.3-1.8 1.7 1.7 0 00-1.5-1H3a2 2 0 110-4h.1a1.7 1.7 0 001.5-1.1 1.7 1.7 0 00-.3-1.8l-.1-.1a2 2 0 112.8-2.8l.1.1a1.7 1.7 0 001.8.3H9a1.7 1.7 0 001-1.5V3a2 2 0 114 0v.1a1.7 1.7 0 001 1.5 1.7 1.7 0 001.8-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 00-.3 1.8V9a1.7 1.7 0 001.5 1H21a2 2 0 110 4h-.1a1.7 1.7 0 00-1.5 1z"/>'),
  share: I('<path d="M4 12v8h16v-8"/><path d="M12 3v13M7 8l5-5 5 5"/>'),
  play: I('<path d="M7 4l13 8-13 8z" fill="currentColor"/>'),
  lock: I('<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 018 0v4"/>'),
  radar: I('<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><path d="M12 12l6-6"/><circle cx="15" cy="9" r="1" fill="currentColor"/>'),
  flicker: I('<rect x="3" y="5" width="8" height="14" rx="2"/><rect x="13" y="5" width="8" height="14" rx="2"/><path d="M7 9v2M17 13v2"/>'),
  kim: I('<rect x="3" y="7" width="18" height="12" rx="2"/><circle cx="8" cy="12" r="1.5"/><rect x="12" y="10" width="5" height="4" rx="1"/><path d="M3 7l3-3h12l3 3"/>'),
  glimpse: I('<path d="M3 7V4h3M21 7V4h-3M3 17v3h3M21 17v3h-3"/><circle cx="12" cy="12" r="4"/>'),
  star: `<svg viewBox="0 0 24 24"><path d="M12 2.5l2.9 6.1 6.6.8-4.9 4.6 1.3 6.6L12 17.3l-5.9 3.3 1.3-6.6L2.5 9.4l6.6-.8z" fill="#ffc21a" stroke="#e48f00" stroke-width="1.8" stroke-linejoin="round"/></svg>`,
  flame: `<svg viewBox="0 0 24 24" width="20" height="20"><path d="M12 2c1 4 6 6 6 12a6 6 0 01-12 0c0-3 2-5 3-6 0 2 1 3 2 3 0-4-1-6 1-9z" fill="#ff8a2a" stroke="#e2641b" stroke-width="1.4" stroke-linejoin="round"/><path d="M12 13c1.5 1.5 2.5 2.5 2.5 4a2.5 2.5 0 01-5 0c0-1 .6-2 2.5-4z" fill="#ffd24a"/></svg>`,
  snow: I('<path d="M12 2v20M4.9 4.9l14.2 14.2M2 12h20M4.9 19.1L19.1 4.9"/>'),
  home: I('<path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/>'),
  replay: I('<path d="M3 12a9 9 0 109-9 9.5 9.5 0 00-6.7 2.8L3 8"/><path d="M3 3v5h5"/>'),
  check: I('<path d="M5 12.5l4.5 4.5L19 7"/>', 'stroke-width="3.2"'),
  cross: I('<path d="M7 7l10 10M17 7L7 17"/>', 'stroke-width="3.2"'),
  sun: `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="5" fill="#ffb703" stroke="#e48f00" stroke-width="1.5"/><g stroke="#ffb703" stroke-width="2.2" stroke-linecap="round"><path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8"/></g></svg>`,
  bolt: `<svg viewBox="0 0 24 24"><path d="M13.5 2L4 13.5h7L9.5 22 20 9.5h-7z" fill="#ffb703" stroke="#e48f00" stroke-width="1.5" stroke-linejoin="round"/></svg>`,
  map: I('<path d="M9 4L3 6v14l6-2 6 2 6-2V4l-6 2-6-2z"/><path d="M9 4v14M15 6v14"/>'),
  user: I('<circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/>'),
  games: `<svg viewBox="0 0 24 24"><rect x="3" y="3" width="8" height="8" rx="2.5" fill="#2f7dff"/><rect x="13" y="3" width="8" height="8" rx="2.5" fill="#ffb703"/><rect x="3" y="13" width="8" height="8" rx="2.5" fill="#22c55e"/><rect x="13" y="13" width="8" height="8" rx="2.5" fill="#ff6b5e"/></svg>`,
};


export function starsHtml(n, max = 3, size = 14) {
  return Array.from({ length: max }, (_, i) => `<span style="opacity:${i < n ? 1 : 0.2};display:inline-block;width:${size}px;height:${size}px">${ICON.star}</span>`).join('');
}
