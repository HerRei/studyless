// Shared UI building blocks: icons, dialogs, toasts, custom select, menus, nav service and the 3.0 components
// (button, statStrip, tile, listRow, progress, kbd, skeleton, errorState). Classes and rules: docs/DESIGN-3.0.md.
import { h, esc, isMac } from '../lib/render.js';
import { slidingIndicator, staggerIn, uiZoom } from '../lib/motion.js';

/** Service locator filled in by app.js so views can navigate without circular imports. */
export const nav = {
  go() {}, startSession() {}, openImport() {}, openSearch() {}, toggleAssistant() {}, openAssistant() {},
};

// ---------------------------------------------------------------------------
// Icons (inline 1.5px stroke SVG)
// ---------------------------------------------------------------------------
const ICONS = {
  logo: '<rect x="2.5" y="3.5" width="9" height="11" rx="1.5"/><path d="M5 1.5h7a1.5 1.5 0 0 1 1.5 1.5v9"/>',
  home: '<path d="M2.5 7 8 2.5 13.5 7v6.5h-11z"/>',
  mix: '<path d="M2 5h8l-2-2M14 11H6l2 2"/>',
  decks: '<rect x="2.5" y="4.5" width="11" height="9" rx="1.5"/><path d="M4.5 2.5h7"/>',
  agenda: '<rect x="2.5" y="3.5" width="11" height="10" rx="1.5"/><path d="M2.5 6.5h11M5.5 2v3M10.5 2v3"/><circle cx="5.5" cy="9.5" r=".6"/><circle cx="8" cy="9.5" r=".6"/><circle cx="10.5" cy="9.5" r=".6"/><circle cx="5.5" cy="11.6" r=".6"/>',
  repeat: '<path d="M11.5 1.5 13.5 3.5l-2 2M2.5 7.5V6a2.5 2.5 0 0 1 2.5-2.5h8.5M4.5 14.5l-2-2 2-2M13.5 8.5V10A2.5 2.5 0 0 1 11 12.5H2.5"/>',
  cap: '<path d="M1.5 6 8 3l6.5 3L8 9z"/><path d="M4 7.3v3.2c0 .9 1.8 2 4 2s4-1.1 4-2V7.3M14.5 6v3.5"/>',
  calendar: '<rect x="2.5" y="3.5" width="11" height="10" rx="1.5"/><path d="M2.5 6.5h11M5.5 2v3M10.5 2v3"/>',
  chart: '<path d="M3 13.5V8M8 13.5V3M13 13.5V6"/>',
  download: '<path d="M8 2.5v8M4.5 7 8 10.5 11.5 7M2.5 13.5h11"/>',
  settings: '<circle cx="8" cy="8" r="2"/><path d="M8 1.5v1.6M8 12.9v1.6M1.5 8h1.6M12.9 8h1.6M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M3.4 12.6l1.1-1.1M11.5 4.5l1.1-1.1"/>',
  search: '<circle cx="7" cy="7" r="4.5"/><path d="m10.5 10.5 3 3"/>',
  sync: '<path d="M13 5.5A5.5 5.5 0 0 0 3 4L2 5.5M2 2.5v3h3M3 10.5A5.5 5.5 0 0 0 13 12l1-1.5m0 3v-3h-3"/>',
  chevL: '<path d="M10 3 5 8l5 5"/>',
  chevR: '<path d="m6 3 5 5-5 5"/>',
  chevD: '<path d="m4 6 4 4 4-4"/>',
  info: '<circle cx="8" cy="8" r="6"/><path d="M8 7v4M8 5v.01"/>',
  plus: '<path d="M8 3v10M3 8h10"/>',
  close: '<path d="m3 3 10 10M13 3 3 13"/>',
  check: '<path d="m3.5 8.5 3 3 6-7"/>',
  more: '<circle cx="3.5" cy="8" r=".6"/><circle cx="8" cy="8" r=".6"/><circle cx="12.5" cy="8" r=".6"/>',
  edit: '<path d="M10.5 2.5 13.5 5.5 5.5 13.5H2.5v-3z"/>',
  trash: '<path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5"/>',
  pause: '<path d="M5.5 3.5v9M10.5 3.5v9"/>',
  star: '<path d="M8 2.3l1.7 3.5 3.8.55-2.75 2.7.65 3.8L8 11.05 4.6 12.85l.65-3.8L2.5 6.35l3.8-.55z"/>',
  play: '<path d="M5 3.5 12 8l-7 4.5z"/>',
  undo: '<path d="M5.5 3 2.5 6l3 3"/><path d="M2.5 6H10a3.5 3.5 0 0 1 0 7H6"/>',
  file: '<path d="M4 1.5h5l3.5 3.5v9.5H4z"/><path d="M9 1.5V5h3.5M6 9h4M6 11.5h4"/>',
  clock: '<circle cx="8" cy="8" r="6"/><path d="M8 4.5V8l2.2 1.4"/>',
  target: '<circle cx="8" cy="8" r="6"/><circle cx="8" cy="8" r="3"/><circle cx="8" cy="8" r=".5"/>',
  sparkle: '<path d="M8 2v3.5M8 10.5V14M2 8h3.5M10.5 8H14"/>',
  dice: '<rect x="2.5" y="2.5" width="11" height="11" rx="2.5"/><circle cx="5.5" cy="5.5" r=".7" fill="currentColor"/><circle cx="10.5" cy="10.5" r=".7" fill="currentColor"/><circle cx="8" cy="8" r=".7" fill="currentColor"/><circle cx="10.5" cy="5.5" r=".7" fill="currentColor"/><circle cx="5.5" cy="10.5" r=".7" fill="currentColor"/>',
  arrowR: '<path d="M3 8h10M9 4l4 4-4 4"/>',
  arrowUR: '<path d="M5 11 11 5M6 5h5v5"/>',
  zap: '<path d="M9 1.5 3.5 9H8l-1 5.5L12.5 7H8z"/>',
  trophy: '<path d="M5 2.5h6v3.5a3 3 0 0 1-6 0zM5 3.5H3a2 2 0 0 0 2 3M11 3.5h2a2 2 0 0 1-2 3M8 9v2.5M5.5 13.5h5M6.5 11.5h3v2h-3z"/>',
  layers: '<path d="m8 2 6 3-6 3-6-3z"/><path d="m2 8 6 3 6-3M2 11l6 3 6-3"/>',
  shuffle: '<path d="M2 4.5h2.5c3 0 4 7 7 7H14M2 11.5h2.5c1.2 0 2-.9 2.7-2M9.5 6c.6-.9 1.3-1.5 2-1.5H14M12 2.5l2 2-2 2M12 9.5l2 2-2 2"/>',
  palette: '<path d="M8 2a6 6 0 1 0 0 12c1 0 1.3-.8.9-1.5-.5-.9 0-1.8 1-1.8H11a3 3 0 0 0 3-3C14 4.5 11.3 2 8 2z"/><circle cx="5" cy="7" r=".8" fill="currentColor"/><circle cx="7.5" cy="4.8" r=".8" fill="currentColor"/><circle cx="10.6" cy="5.6" r=".8" fill="currentColor"/>',
  brain: '<path d="M6 2.5a2 2 0 0 0-2 2 2 2 0 0 0-1.5 3.3A2.2 2.2 0 0 0 4 11.5a2 2 0 0 0 4 .5V3.8A1.5 1.5 0 0 0 6 2.5zM10 2.5a2 2 0 0 1 2 2 2 2 0 0 1 1.5 3.3 2.2 2.2 0 0 1-1.5 3.7 2 2 0 0 1-4 .5"/>',
  grid: '<rect x="2.5" y="2.5" width="4.5" height="4.5" rx="1"/><rect x="9" y="2.5" width="4.5" height="4.5" rx="1"/><rect x="2.5" y="9" width="4.5" height="4.5" rx="1"/><rect x="9" y="9" width="4.5" height="4.5" rx="1"/>',
  minus: '<path d="M3 8h10"/>',
  timer: '<circle cx="8" cy="9" r="5"/><path d="M8 6.5V9l1.6 1.2M6.5 1.8h3M8 1.8V4"/>',
  pulse: '<path d="M1.5 8.5h3l1.8-4.5 3 8 1.9-5 .9 1.5h2.4"/>',
  panel: '<rect x="2" y="2.5" width="12" height="11" rx="1.5"/><path d="M10 2.5v11"/>',
  moon: '<path d="M13 9.5A5.5 5.5 0 0 1 6.5 3a5.5 5.5 0 1 0 6.5 6.5z"/>',
  focus: '<circle cx="8" cy="8" r="2.5"/><path d="M2 5V3a1 1 0 0 1 1-1h2M11 2h2a1 1 0 0 1 1 1v2M14 11v2a1 1 0 0 1-1 1h-2M5 14H3a1 1 0 0 1-1-1v-2"/>',
  quiz: '<rect x="2.5" y="2.5" width="11" height="11" rx="1.5"/><path d="M5 6l1 1 2-2M5 10.5l1 1 2-2M10 6h1.5M10 10.5h1.5"/>',
  flame: '<path d="M8 14c-2.6 0-4-1.7-4-3.8 0-2.2 2-3.4 2.5-5.7 1.4.9 2 2 2.2 3 .6-.5 1-1.3 1-2.3C11.3 6 12 8 12 10.2 12 12.3 10.6 14 8 14z"/>',
};

export function icon(name, size = 16, cls = '') {
  const span = document.createElement('span');
  span.innerHTML = `<svg width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`;
  const svg = span.firstChild;
  if (cls) svg.setAttribute('class', cls);
  return svg;
}

/** The app icon is the same mark shown in the sidebar and titlebar. */
export function logoMark(size = 28) {
  const img = document.createElement('img');
  img.className = 'logo-mark';
  img.src = 'icon.png';
  img.width = size;
  img.height = size;
  img.alt = '';
  img.setAttribute('aria-hidden', 'true');
  return img;
}

/** Notion-like page header: coloured icon tile, eyebrow, H1, actions. */
export function pageHead({ iconName, color = 'var(--accent)', eyebrow, title, actions = [] }) {
  return h('header', { class: 'page-head' },
    h('div', null,
      iconName ? h('div', { class: 'page-icon', style: { '--pc': color } }, icon(iconName, 22)) : null,
      eyebrow ? h('div', { class: 'eyebrow' }, eyebrow) : null,
      h('h1', { class: 'h1' }, title)),
    actions.length ? h('div', { class: 'head-actions' }, actions) : null);
}

export { staggerIn };

export const dot = (color, extra = '') => h('span', { class: `dot ${extra}`, style: { '--c': color || 'var(--faint)' } });

// ---------------------------------------------------------------------------
// Dialogs
// ---------------------------------------------------------------------------
const dialogStack = [];
export const hasDialog = () => dialogStack.length > 0;

export function closeTopDialog() {
  const top = dialogStack[dialogStack.length - 1];
  if (top) { top.close(); return true; }
  return false;
}

/**
 * Open a modal dialog. opts: {title, subtitle, body: Node, footer: Node, width, onClose, labelledBy}
 * Returns {el, body, footer, close, setBody, setFooter, setTitle}.
 */
export function openDialog(opts) {
  const { title, subtitle, width = 520, onClose } = opts;
  const titleEl = h('h2', { class: 'dlg-title' }, title);
  const subEl = h('div', { class: 'dlg-sub' }, subtitle || '');
  const bodyEl = h('div', { class: 'dlg-body' }, opts.body);
  const footEl = h('div', { class: 'dlg-foot' }, opts.footer || null);
  const closeBtn = h('button', { class: 'icon-btn lg', 'aria-label': 'Dialog schliessen', onClick: () => api.close() }, icon('close', 12));
  const dlg = opts.bare
    ? h('div', { class: 'palette', role: 'dialog', 'aria-modal': 'true', 'aria-label': title }, opts.body)
    : h('div', { class: 'dialog', role: 'dialog', 'aria-modal': 'true', 'aria-label': title, style: { width: `${width}px` } },
      h('div', { class: 'dlg-head' }, h('div', null, titleEl, subtitle ? subEl : null), closeBtn),
      bodyEl,
      opts.footer === false ? null : footEl);
  const backdrop = h('div', { class: `backdrop ${opts.bare ? 'palette-wrap' : ''}` }, dlg);
  let downOnBackdrop = false;
  backdrop.addEventListener('mousedown', (e) => { downOnBackdrop = e.target === backdrop; });
  backdrop.addEventListener('mouseup', (e) => { if (downOnBackdrop && e.target === backdrop && !opts.sticky) api.close(); downOnBackdrop = false; });
  const prevFocus = document.activeElement;
  let closed = false;
  const api = {
    el: dlg, body: bodyEl, footer: footEl,
    close(result) {
      if (closed) return;
      closed = true;
      const i = dialogStack.indexOf(api);
      if (i >= 0) dialogStack.splice(i, 1);
      backdrop.classList.add('out');
      setTimeout(() => backdrop.remove(), 140);
      try { if (prevFocus && prevFocus.focus) prevFocus.focus({ preventScroll: true }); } catch { /* */ }
      if (onClose) onClose(result);
    },
    setBody(...nodes) { bodyEl.textContent = ''; nodes.forEach((n) => n && bodyEl.append(n)); },
    setFooter(...nodes) { footEl.textContent = ''; nodes.forEach((n) => n && footEl.append(n)); },
    setTitle(t, s) { titleEl.textContent = t; subEl.textContent = s || ''; },
  };
  dialogStack.push(api);
  document.body.append(backdrop);
  // focus: first requested / first field (immediately, so fast typing is not lost)
  const focusFirst = () => {
    const target = (opts.focus && dlg.querySelector(opts.focus)) || dlg.querySelector('input:not([type=hidden]), textarea, select, .dlg-foot .btn.primary');
    if (target && target.focus) target.focus({ preventScroll: true });
  };
  focusFirst();
  return api;
}

/** Promise-based confirmation dialog. */
export function confirmDialog({ title, message, confirmLabel = 'Bestätigen', danger = false, cancelLabel = 'Abbrechen' }) {
  return new Promise((resolve) => {
    let result = false;
    const dlg = openDialog({
      title, width: 440, onClose: () => resolve(result),
      body: h('div', { class: 'dlg-text' }, message),
      footer: [
        h('span', { class: 'spacer' }),
        h('button', { class: 'btn', onClick: () => dlg.close() }, cancelLabel),
        h('button', { class: `btn ${danger ? 'danger-solid' : 'primary'}`, onClick: () => { result = true; dlg.close(); } }, confirmLabel),
      ],
    });
    dlg.footer.querySelector('.btn:last-child').focus();
  });
}

// ---------------------------------------------------------------------------
// Toasts
// ---------------------------------------------------------------------------
let toastHost = null;
export function toast(message, { action, duration = 5000, kind } = {}) {
  if (!toastHost) { toastHost = h('div', { class: 'toasts', 'aria-live': 'polite' }); document.body.append(toastHost); }
  let timer = null;
  const remove = () => { clearTimeout(timer); el.classList.add('out'); setTimeout(() => el.remove(), 160); };
  const el = h('div', { class: `toast ${kind || ''}` },
    h('span', { class: 'toast-msg' }, message),
    action ? h('button', { class: 'toast-action', onClick: () => { remove(); action.onClick(); } }, action.label) : null);
  toastHost.append(el);
  while (toastHost.children.length > 3) toastHost.firstChild.remove();
  timer = setTimeout(remove, duration);
  return remove;
}

// ---------------------------------------------------------------------------
// Popup menu + custom select
// ---------------------------------------------------------------------------
let openPopup = null;
export function closePopup() { if (openPopup) { openPopup.close(); } }
export const hasPopup = () => !!openPopup;

function positionPopup(pop, anchor, { align = 'left', minWidth = true } = {}) {
  const r = anchor.getBoundingClientRect();
  pop.style.minWidth = minWidth ? `${r.width}px` : '';
  pop.style.visibility = 'hidden';
  document.body.append(pop);
  const pr = pop.getBoundingClientRect();
  let left = align === 'right' ? r.right - pr.width : r.left;
  const vw = window.innerWidth, vh = window.innerHeight;
  left = Math.max(8, Math.min(left, vw - pr.width - 8));
  let top = r.bottom + 4;
  if (top + pr.height > vh - 8) top = Math.max(8, r.top - pr.height - 4);
  const z = uiZoom();
  pop.style.left = `${left / z}px`;
  pop.style.top = `${top / z}px`;
  if (minWidth) pop.style.minWidth = `${r.width / z}px`;
  pop.style.visibility = '';
}

function showPopup(anchor, build, opts = {}) {
  closePopup();
  const list = h('div', { class: 'menu', role: 'listbox' });
  const items = [];
  let hl = -1;
  const setHl = (i, scroll = true) => {
    items.forEach((it, k) => it.el.classList.toggle('hl', k === i));
    hl = i;
    if (scroll && items[i]) items[i].el.scrollIntoView({ block: 'nearest' });
  };
  const api = {
    close() {
      if (openPopup !== api) return;
      openPopup = null;
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('mousedown', onDown, true);
      window.removeEventListener('blur', api.close);
      list.remove();
      anchor.setAttribute('aria-expanded', 'false');
      if (opts.onClose) opts.onClose();
    },
  };
  const onKey = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); api.close(); anchor.focus?.(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); e.stopPropagation(); setHl(nextEnabled(hl, 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); setHl(nextEnabled(hl, -1)); }
    else if (e.key === 'Enter' || e.key === ' ') { if (items[hl]) { e.preventDefault(); e.stopPropagation(); items[hl].pick(); } }
    else if (e.key === 'Tab') api.close();
  };
  const nextEnabled = (from, dir) => {
    let i = from;
    for (let n = 0; n < items.length; n++) {
      i = (i + dir + items.length) % items.length;
      if (!items[i].disabled) return i;
    }
    return from;
  };
  const onDown = (e) => { if (!list.contains(e.target) && !anchor.contains(e.target)) api.close(); };
  build({
    add(el, pick, disabled = false) {
      const idx = items.length;
      items.push({ el, pick, disabled });
      if (!disabled) {
        el.addEventListener('click', (e) => { e.stopPropagation(); pick(); });
        el.addEventListener('mousemove', () => { if (hl !== idx) setHl(idx, false); });
      }
      list.append(el);
    },
    raw(el) { list.append(el); },
    close: () => api.close(),
    setHl,
    count: () => items.length,
  });
  openPopup = api;
  anchor.setAttribute('aria-expanded', 'true');
  positionPopup(list, anchor, opts);
  document.addEventListener('keydown', onKey, true);
  document.addEventListener('mousedown', onDown, true);
  window.addEventListener('blur', api.close);
  return { api, setHl };
}

/** Context/overflow menu. items: [{label, icon, onClick, danger, sep}] */
export function openMenu(anchor, items, opts = {}) {
  showPopup(anchor, (m) => {
    items.forEach((it) => {
      if (it.sep) { m.raw(h('div', { class: 'menu-sep' })); return; }
      m.add(h('div', { class: `menu-item ${it.danger ? 'danger' : ''}`, role: 'option' }, it.icon ? icon(it.icon, 14) : null, h('span', { class: 'grow' }, it.label)),
        () => { m.close(); it.onClick(); });
    });
  }, { align: 'right', minWidth: false, ...opts });
}

/**
 * Custom select. options: [{value,label,color?,hint?,disabled?}]. Returns {el, get value, set value(v), onChange}
 */
export function select({ options, value, placeholder = 'Auswählen…', onChange, invalid = false, ariaLabel }) {
  let current = value;
  const label = h('span', { class: 'sel-label' });
  const btn = h('button', { type: 'button', class: 'select-btn', 'aria-haspopup': 'listbox', 'aria-expanded': 'false', 'aria-label': ariaLabel || placeholder }, label, icon('chevD', 12, 'chev'));
  const api = {
    el: btn,
    get value() { return current; },
    set value(v) { current = v; paint(); },
    setOptions(o) { options = o; paint(); },
    setInvalid(b) { btn.classList.toggle('invalid', !!b); },
    onChange,
  };
  function paint() {
    const o = options.find((x) => x.value === current);
    label.textContent = '';
    if (o) label.append(...[o.color ? dot(o.color) : null, h('span', { class: 'sel-text' }, o.label), o.hint ? h('span', { class: 'sel-hint' }, o.hint) : null].filter(Boolean));
    else label.append(h('span', { class: 'sel-text placeholder' }, placeholder));
  }
  function open() {
    const { setHl } = showPopup(btn, (m) => {
      options.forEach((o) => {
        if (o.sep) { m.raw(h('div', { class: 'menu-sep' })); return; }
        const el = h('div', { class: `menu-item ${o.value === current ? 'sel' : ''} ${o.disabled ? 'disabled' : ''}`, role: 'option' },
          o.color ? dot(o.color) : null,
          h('span', { class: 'grow' }, o.label),
          o.hint ? h('span', { class: 'sel-hint' }, o.hint) : null,
          o.value === current ? icon('check', 13, 'tick') : null);
        m.add(el, () => { m.close(); btn.focus(); if (current !== o.value) { current = o.value; paint(); btn.classList.remove('invalid'); api.onChange && api.onChange(current); } }, !!o.disabled);
      });
    }, {});
    const idx = options.filter((o) => !o.sep).findIndex((o) => o.value === current);
    setHl(Math.max(0, idx));
  }
  btn.addEventListener('click', () => { if (btn.getAttribute('aria-expanded') === 'true') closePopup(); else open(); });
  btn.addEventListener('keydown', (e) => {
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && btn.getAttribute('aria-expanded') !== 'true') { e.preventDefault(); open(); }
  });
  if (invalid) btn.classList.add('invalid');
  paint();
  return api;
}

/** Labelled form field wrapper. */
export function field(labelText, control, { hint, cls = '' } = {}) {
  return h('label', { class: `field ${cls}` }, h('span', { class: 'field-label' }, labelText), control, hint ? h('span', { class: 'field-hint' }, hint) : null);
}

export function segmented(options, value, onChange) {
  const el = h('div', { class: 'seg', role: 'tablist' });
  const buttons = options.map((o) => h('button', { type: 'button', role: 'tab', class: 'seg-btn', onClick: () => { value = o.value; paint(); onChange(value); } }, o.label));
  el.append(...buttons);
  let move = null;
  const paint = (instant = false) => {
    buttons.forEach((b, i) => b.classList.toggle('on', options[i].value === value));
    if (!el.isConnected) return;
    if (!move) { move = slidingIndicator(el, 'seg-indicator'); el.classList.add('has-ind'); }
    move(buttons[options.findIndex((o) => o.value === value)], { instant });
  };
  paint();
  requestAnimationFrame(() => paint(true));
  // a style or language switch changes the buttons' widths without a click: re-measure the highlight then
  if (typeof ResizeObserver === 'function') {
    const ro = new ResizeObserver(() => { if (!el.isConnected) { ro.disconnect(); return; } if (move) paint(true); });
    buttons.forEach((b) => ro.observe(b));
  }
  return el;
}

export function emptyState({ iconName = 'decks', title, text, actions = [] }) {
  return h('div', { class: 'empty' },
    h('div', { class: 'empty-ico' }, icon(iconName, 18)),
    h('div', { class: 'empty-title' }, title),
    text ? h('div', { class: 'empty-text' }, text) : null,
    actions.length ? h('div', { class: 'empty-actions' }, actions) : null);
}

// ---------------------------------------------------------------------------
// 3.0 components
// ---------------------------------------------------------------------------

/**
 * Keyboard hint. kbd('mod+k') → «Ctrl K» / «⌘K», kbd('Esc'), kbd(['mod', 'shift', 'p']).
 * 'mod' = Ctrl (Windows/Linux/Web) or ⌘ (macOS); 'alt' = Alt / ⌥; 'shift' = Shift / ⇧; 'enter' = ↵.
 */
export function kbd(keys) {
  const parts = Array.isArray(keys) ? keys : String(keys).split('+');
  const map = { mod: isMac ? '\u2318' : 'Ctrl', alt: isMac ? '\u2325' : 'Alt', shift: isMac ? '\u21E7' : 'Shift', enter: '\u21B5', up: '\u2191', down: '\u2193' };
  const labels = parts.map((p) => { const k = String(p).trim(); const low = k.toLowerCase(); return map[low] || (k.length === 1 ? k.toUpperCase() : k); });
  return h('span', { class: 'kbd' }, labels.join(isMac ? '' : ' '));
}

/**
 * Button. kind: 'primary' (one per screen) | 'secondary' (default) | 'ghost' | 'danger'. size: 'sm' | 'md' | 'lg'.
 * keys: optional shortcut shown inside the button (see kbd()).
 */
export function button({ label, kind = 'secondary', size = 'md', iconName, keys, onClick, title, disabled = false, type = 'button', arrow } = {}) {
  const cls = ['btn', kind !== 'secondary' ? kind : '', size !== 'md' ? size : ''].filter(Boolean).join(' ');
  // large primary actions get a trailing arrow that nudges forward on hover (instead of a glow)
  const withArrow = arrow ?? (kind === 'primary' && size === 'lg');
  return h('button', { class: cls, type, title, disabled, onClick }, iconName ? icon(iconName, 14) : null, h('span', { class: 'btn-lbl' }, label),
    keys ? h('span', { class: 'hint' }, kbd(keys).textContent) : null, withArrow ? h('span', { class: 'btn-arrow', 'aria-hidden': 'true' }, icon('arrowR', 14)) : null);
}

/**
 * Kennzahlen-Leiste: a row of figures between two hairlines (Graphit/Aurora), separate tiles in Bento.
 * items: [{label, value, unit?, hint?, accent?, onClick?, count?}] – count (integer) animates via data-count.
 * opts: { cols = items.length (1–6, data-cols; mobile reflows 4+ to two columns), cls }
 */
export function statStrip(items, { cols = items.length, cls = '' } = {}) {
  return h('div', { class: `stat-strip ${cls}`.trim(), dataset: { cols: String(Math.max(1, Math.min(6, cols))) } }, items.map((it) => h(it.onClick ? 'button' : 'div', {
    class: `stat${it.accent ? ' accent' : ''}`, type: it.onClick ? 'button' : null, onClick: it.onClick || null,
  },
  h('div', { class: 'stat-label' }, it.label),
  h('div', { class: 'stat-value' }, h('span', it.count != null ? { dataset: { count: String(it.count) } } : null, String(it.value ?? '–')), it.unit ? h('small', null, it.unit) : null),
  it.hint ? h('div', { class: 'stat-hint' }, it.hint) : null)));
}

/**
 * Tile: a flat block with a top line (Aurora), a hairline box (Graphit) or a real tile (Bento).
 * opts: {label?, value?, unit?, body?: Node|Node[], foot?, actions?: Node[], span?: 1–4, rows?: 1–2, hero?: boolean, onClick?, cls?}
 * Place tiles in a .tile-grid (4 columns; Bento rows ≥ 190 px).
 */
export function tile({ label, value, unit, body, foot, actions, span, rows, hero = false, onClick, cls = '' } = {}) {
  return h(onClick ? 'button' : 'section', {
    class: `tile${hero ? ' hero' : ''}${onClick ? ' clickable' : ''} ${cls}`.trim(), type: onClick ? 'button' : null, onClick: onClick || null,
    dataset: { ...(span ? { span: String(span) } : {}), ...(rows ? { rows: String(rows) } : {}) },
  },
  label || actions ? h('div', { class: 'tile-label' }, h('span', null, label || ''), actions ? h('span', { class: 'row' }, actions) : null) : null,
  value != null ? h('div', { class: 'tile-value' }, String(value), unit ? h('small', null, unit) : null) : null,
  body || null,
  foot ? h('div', { class: 'tile-foot' }, foot) : null);
}

/**
 * List row (44 px). lead: Node (dot, icon), title, sub (muted, inline), meta (mono, right), trail (number), onClick.
 */
export function listRow({ lead, title, sub, meta, trail, onClick, cls = '' } = {}) {
  return h(onClick ? 'button' : 'div', { class: `list-row ${cls}`.trim(), type: onClick ? 'button' : null, onClick: onClick || null },
    lead || null,
    h('span', { class: 'lr-title' }, title, sub ? h('span', { class: 'lr-sub' }, sub) : null),
    meta != null ? h('span', { class: 'lr-meta' }, meta) : null,
    trail != null ? h('span', { class: 'lr-trail' }, String(trail)) : null);
}

/** Progress bar, value 0–1. color: CSS colour (default accent); neutral: grey fill. */
export function progress(value, { color, neutral = false, label, plan = null } = {}) {
  const v = Math.max(0, Math.min(1, Number(value) || 0));
  const p = plan == null || !Number.isFinite(plan) ? null : Math.max(v, Math.min(1, plan));
  return h('span', { class: `progress${neutral ? ' neutral' : ''}${p != null ? ' has-plan' : ''}`, role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(Math.round(v * 100)), 'aria-label': label || null, style: { '--v': String(v), ...(p != null ? { '--p': String(p) } : {}), ...(color ? { '--c': color } : {}) } }, p != null ? h('b') : null, h('i'));
}

/** Readiness as one figure: «Stand heute» (no further review) and «mit Plan» (planned reviews until exam day). */
export const pctOf = (r) => (r == null || !Number.isFinite(r) ? '–' : `${Math.round(r * 100)} %`);
export function readinessTitle(now, plan) {
  return now == null ? 'Keine Karten' : `Stand heute ${pctOf(now)}, mit Plan ${pctOf(plan)}`;
}
/** Small two-layer bar (64 px): accent = Stand heute, light = mit Plan. */
export function readinessMini(now, plan) {
  const w = (x) => `${Math.round(Math.max(0, Math.min(1, x ?? 0)) * 100)}%`;
  return h('span', { class: 'td-mini accent rd-mini', title: readinessTitle(now, plan) },
    plan != null ? h('b', { style: { width: w(Math.max(plan, now ?? 0)) } }) : null, h('i', { style: { width: w(now) } }));
}

/** Loading state: shimmering placeholder lines. */
export function skeleton({ lines = 4, heading = true } = {}) {
  return h('div', { class: 'skel', 'aria-busy': 'true', 'aria-label': 'Wird geladen' }, heading ? h('i', { class: 'h' }) : null, Array.from({ length: lines }, () => h('i')));
}

/** Error state with optional retry. */
export function errorState({ title = 'Konnte nicht geladen werden', text, onRetry } = {}) {
  return h('div', { class: 'state error', role: 'alert' },
    h('div', { class: 'empty-ico' }, icon('info', 18)),
    h('div', { class: 'empty-title' }, title),
    text ? h('div', { class: 'empty-text' }, text) : null,
    onRetry ? h('div', { class: 'empty-actions' }, h('button', { class: 'btn', type: 'button', onClick: onRetry }, 'Erneut versuchen')) : null);
}

export { esc };
