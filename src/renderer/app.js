// Studyless renderer shell: title bar, grouped navigation, router (incl. lazy wave-2 routes), assistant side panel,
// shortcuts, theme + style, day rollover. Shell per style: Graphit = 44 px title bar + narrow sidebar,
// Aurora = two floating glass panels, Bento = navigation pill on top. Mobile: bottom navigation.
import * as store from './lib/store.js';
import { Session, PracticeSession, countsByExam } from './lib/queue.js';
import { dayNumber, startOfDayMs } from './lib/dates.js';
import { h, isMod } from './lib/render.js';
import { nav, icon, closeTopDialog, hasDialog, hasPopup, toast, logoMark, kbd, emptyState, segmented } from './views/ui.js';
import { installMotion, slidingIndicator, countUp, transition } from './lib/motion.js';
import { semesterTag } from './views/calc.js';
import { openSearch } from './views/search.js';
import { openImportDialog, readFileText, hasDroppable } from './views/importDialog.js';
import * as today from './views/today.js';
import * as decks from './views/decks.js';
import * as calendar from './views/calendar.js';
import * as agenda from './views/agenda.js';
import * as weekplan from './views/weekplan.js';
import * as todos from './views/todos.js';
import * as stats from './views/stats.js';
import * as settings from './views/settings.js';
import * as session from './views/session.js';
import * as assistant from './views/assistant.js';
import * as checkin from './views/checkin.js';
import * as study from './views/study.js';
import * as onboarding from './views/onboarding.js';
import { onTimer, reading as timerReading } from './lib/timer.js';
import { clock } from './lib/study.js';
import { byDate as checkinsByDate, localIso, checkinEnabled } from './lib/checkin.js';
import { createSyncScheduler, runSyncCycle } from './lib/sync-controller.js';
import { installCheckinNudge } from './lib/checkinNudge.js';
import * as importScreen from './views/importScreen.js';
import { installI18n } from './lib/i18n.js';
import { applyAppearance, onAppearance } from './lib/accent.js';
applyAppearance();

const api = window.api;
const VIEWS = { today, agenda, decks, calendar, todos, weekplan, checkin, study, assistant, stats, settings, session, import: importScreen, welcome: onboarding };
/** Wave-2 routes, loaded on first use. Contract: export render(container, params) and optionally destroy(). */
const LAZY = { quiz: './views/quiz.js', focus: './views/focus.js' };
/** Routes shown full window without the shell. */
const FULLSCREEN = new Set(['session', 'focus', 'quiz', 'welcome']);
/** Routes that only exist in profiles using the check-in. */
const CHECKIN_ROUTES = new Set(['checkin']);

/** Grouped navigation (canvas): Heute · Lernen · Planen · Ich. */
export const NAV_GROUPS = [
  { label: null, items: [{ id: 'today', label: 'Heute', icon: 'home' }] },
  { label: 'Lernen', items: [{ id: 'decks', label: 'Decks', icon: 'decks' }, { id: 'study', label: 'Lernzeit', icon: 'timer' }] },
  { label: 'Planen', items: [{ id: 'agenda', label: 'Kalender', icon: 'calendar' }, { id: 'calendar', label: 'Prüfungen', icon: 'cap' }, { id: 'todos', label: 'Aufgaben', icon: 'check' }] },
  { label: 'Ich', items: [{ id: 'checkin', label: 'Check-in', icon: 'pulse' }, { id: 'stats', label: 'Statistik', icon: 'chart' }] },
];
export const NAV = NAV_GROUPS.flatMap((g) => g.items);
/** Routes that highlight another nav entry. */
const NAV_ALIAS = { weekplan: 'agenda' };
const MOBILE_NAV = ['today', 'decks', 'study', 'agenda'];
const SHORTCUT_VIEWS = ['today', 'decks', 'study', 'agenda', 'calendar', 'todos', 'checkin', 'stats', 'settings'];

const root = document.documentElement;
const platform = api?.platform || new URLSearchParams(location.search).get('platform') || 'web';
root.dataset.platform = platform;

/** Single entry point for the sidebar storage/sync status (state: local | syncing | synced | warning | error). */
export function setStorageStatus(text, state = 'local') {
  const el = document.getElementById('sync-status');
  if (!el) return;
  el.textContent = text; el.dataset.state = state;
}
window.setStorageStatus = setStorageStatus;

let content; let sidebarEl; let navEl; let pillEl; let titlebarEl; let mobileNavEl; let mobileMoreEl; let assistEl; let assistBody;
let moveIndicator = null; let movePill = null;
let current = { name: null, params: {}, view: null };
let assistView = null;
let lastDay = null;
let rolloverTimer = null;
let rerenderQueued = false;
let syncScheduler = null;
let renderToken = 0;
let checkinShown = false;

// ---------------------------------------------------------------- theme
function setDark(dark) {
  root.dataset.theme = dark ? 'dark' : 'light';
  syncOverlay();
}
/** Native window controls (Windows titleBarOverlay) take the colours of the current style and mode. */
function syncOverlay() {
  if (!api?.setTitleBarOverlay) return;
  requestAnimationFrame(() => {
    const cs = getComputedStyle(root);
    const color = cs.getPropertyValue('--titlebar-overlay').trim() || cs.getPropertyValue('--titlebar').trim();
    const symbolColor = cs.getPropertyValue('--titlebar-symbol').trim() || cs.getPropertyValue('--ink').trim();
    try { api.setTitleBarOverlay({ color, symbolColor, height: 44 }); } catch { /* ignore */ }
  });
}
async function applyTheme() {
  const mode = store.settings().theme || 'system';
  let dark;
  if (api?.setTheme) dark = await api.setTheme(mode);
  else dark = mode === 'dark' || (mode === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  setDark(dark);
}

// ---------------------------------------------------------------- shell
function navButton(item, cls) {
  const pill = cls.startsWith('tb-pill');
  const iconOnly = cls.includes('tb-pill-icon');
  return h('button', { class: cls, type: 'button', 'data-nav': item.id, onClick: () => go(item.id), title: iconOnly ? item.label : null, 'aria-label': iconOnly ? item.label : null },
    icon(item.icon, 15), h('span', { class: pill ? 'lbl' : 'grow' }, item.label), h('span', { class: 'badge', hidden: '' }));
}

function buildShell() {
  const search = h('button', { class: 'tb-search', type: 'button', onClick: () => openSearch(), 'aria-label': 'Suchen oder Befehl eingeben' },
    icon('search', 14), h('span', { class: 'grow' }, 'Suchen oder Befehl eingeben'), kbd('mod+k'));
  pillEl = h('nav', { class: 'tb-nav', 'aria-label': 'Navigation' }, NAV.filter((n) => n.id !== 'todos' && n.id !== 'checkin').map((n) => navButton(n, 'tb-pill')),
    h('i', { class: 'tb-pill-sep', 'aria-hidden': 'true' }),
    navButton({ id: 'settings', label: 'Einstellungen', icon: 'settings' }, 'tb-pill tb-pill-icon'));
  titlebarEl = h('header', { class: 'titlebar' },
    h('button', { class: 'tb-brand', type: 'button', 'aria-label': 'Studyless – Heute', onClick: () => go('today') }, logoMark(26)),
    pillEl,
    search,
    h('div', { class: 'tb-actions' },
      h('button', { class: 'icon-btn', type: 'button', 'data-assist-toggle': '', title: 'Assistent', 'aria-label': 'Assistent ein- oder ausblenden', 'aria-pressed': 'false', onClick: () => toggleAssistant() }, icon('panel', 15))));
  navEl = h('div', { class: 'nav' });
  NAV_GROUPS.forEach((g) => {
    if (g.label) navEl.append(h('div', { class: 'nav-label' }, g.label));
    g.items.forEach((n) => navEl.append(navButton(n, 'nav-item')));
  });
  sidebarEl = h('nav', { class: 'sidebar', 'aria-label': 'Navigation' },
    h('button', { class: 'sb-brand', type: 'button', onClick: () => go('today'), 'aria-label': 'Studyless – Heute' }, logoMark(30)),
    navEl,
    h('div', { class: 'sb-foot' },
      h('button', { class: 'nav-item', type: 'button', 'data-nav': 'settings', onClick: () => go('settings') }, icon('settings', 15), h('span', { class: 'grow' }, 'Einstellungen')),
      h('div', { class: 'sb-status', title: 'Jetzt synchronisieren' },
        h('span', { id: 'sync-status', 'data-state': 'local' }, 'Lokal gespeichert'),
        h('span', { class: 'mono', style: { fontSize: 'inherit', color: 'inherit' } }, semesterTag()))));
  sidebarEl.querySelector('.sb-status').addEventListener('click', () => syncScheduler?.manual());
  content = h('main', { class: 'content', id: 'content' });
  assistBody = h('div', { class: 'assist-body' });
  assistEl = h('aside', { class: 'assist-panel', 'aria-label': 'Assistent', hidden: '' },
    h('div', { class: 'assist-head' }, h('span', { class: 'grow' }, 'Assistent'), kbd('mod+j'),
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Assistent schliessen', onClick: () => toggleAssistant(false) }, icon('close', 12))),
    assistBody);
  mobileNavEl = h('nav', { class: 'mobile-nav', 'aria-label': 'Navigation' });
  mobileMoreEl = h('div', { class: 'mobile-more', hidden: '' });
  const aurora = h('div', { class: 'aurora-bg', 'aria-hidden': 'true' }, h('div', { class: 'blobs' }, h('i', { class: 'blob b1' }), h('i', { class: 'blob b2' }), h('i', { class: 'blob b3' })));
  document.getElementById('app').append(aurora, titlebarEl, h('div', { class: 'shell' }, sidebarEl, content, assistEl), mobileMoreEl, mobileNavEl);
  moveIndicator = slidingIndicator(navEl);
  movePill = slidingIndicator(pillEl);
  renderMobileNav();
}

function renderMobileNav() {
  const items = MOBILE_NAV.map((id) => NAV.find((n) => n.id === id));
  mobileNavEl.replaceChildren(...items.map((item) => h('button', {
    class: 'mobile-nav-item', type: 'button', 'data-mobile-nav': item.id, 'aria-label': item.label, onClick: () => go(item.id),
  }, icon(item.icon, 20), h('span', null, item.label))));
  mobileNavEl.append(h('button', {
    class: 'mobile-nav-item', type: 'button', 'data-mobile-nav': 'more', 'aria-label': 'Weitere Bereiche', 'aria-expanded': 'false',
    onClick: () => { mobileMoreEl.hidden = !mobileMoreEl.hidden; markActive(); },
  }, icon('more', 20), h('span', null, 'Mehr')));
  const more = [...NAV.filter((n) => !MOBILE_NAV.includes(n.id) && (n.id !== 'checkin' || checkinShown)), { id: 'settings', label: 'Einstellungen', icon: 'settings' }];
  const close = (fn) => () => { mobileMoreEl.hidden = true; markActive(); fn(); };
  mobileMoreEl.replaceChildren(...more.map((item) => h('button', { type: 'button', onClick: close(() => go(item.id)) }, icon(item.icon, 18), item.label)),
    h('button', { type: 'button', onClick: close(() => go('assistant')) }, icon('sparkle', 18), 'Assistent'),
    h('button', { type: 'button', onClick: close(() => go('import')) }, icon('download', 18), 'Importieren'),
    h('button', { type: 'button', onClick: close(() => syncScheduler?.manual()) }, icon('sync', 18), 'Synchronisieren'));
}

function setBadge(id, text, cls = '') {
  document.querySelectorAll(`[data-nav="${id}"] .badge`).forEach((b) => {
    b.textContent = text || '';
    b.hidden = !text;
    b.className = `badge ${cls}`.trim();
  });
}

function paintCheckinNav(data) {
  const on = checkinEnabled(data);
  document.querySelectorAll('[data-nav="checkin"]').forEach((b) => { b.hidden = !on; });
  if (on !== checkinShown) { checkinShown = on; renderMobileNav(); }
}

function renderSidebar() {
  const data = store.getData();
  paintCheckinNav(data);
  const now = Date.now();
  try {
    const due = Object.values(countsByExam(data, now)).reduce((s, c) => s + c.due + c.new, 0);
    setBadge('today', due ? (due > 999 ? '999+' : String(due)) : '');
  } catch { setBadge('today', ''); }
  const open = (data.todos || []).filter((x) => !x.completed).length;
  setBadge('todos', open ? String(open) : '');
  setBadge('checkin', checkinsByDate(data.checkins).has(localIso(now)) ? '' : '1');
  paintTimerBadge();
  markActive();
}
function activeNav() {
  const n = NAV_ALIAS[current.name] || current.name;
  return NAV.some((x) => x.id === n) || n === 'settings' ? n : null;
}
function markActive() {
  const active = activeNav();
  document.querySelectorAll('[data-nav]').forEach((b) => {
    const on = b.dataset.nav === active;
    b.classList.toggle('active', on);
    if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  });
  requestAnimationFrame(() => {
    moveIndicator?.(navEl.querySelector('.nav-item.active'));
    movePill?.(pillEl.querySelector('.tb-pill.active'));
  });
  const mobileActive = MOBILE_NAV.includes(active) ? active : (mobileMoreEl && !mobileMoreEl.hidden) || (active && !MOBILE_NAV.includes(active)) ? 'more' : null;
  document.querySelectorAll('[data-mobile-nav]').forEach((b) => b.classList.toggle('active', b.dataset.mobileNav === mobileActive));
  mobileNavEl?.querySelector('[data-mobile-nav="more"]')?.setAttribute('aria-expanded', String(!mobileMoreEl.hidden));
}

/** The Lernzeit entry shows the running timer, so it stays visible from every tab. */
function paintTimerBadge() {
  const r = timerReading();
  if (!r) { setBadge('study', ''); return; }
  setBadge('study', clock(r.mode === 'pomodoro' ? r.leftMs : r.workMs), r.mode === 'pomodoro' && r.phase !== 'focus' ? 'rest' : 'live');
}

// ---------------------------------------------------------------- assistant side panel
function toggleAssistant(force, { prefill } = {}) {
  const open = force ?? assistEl.hidden;
  if (open && window.matchMedia('(max-width: 768px)').matches) { go('assistant'); return; }
  if (open && !assistView) {
    try { assistView = assistant.mount(); assistBody.replaceChildren(assistView.el); } catch (e) { console.error(e); }
  }
  assistEl.hidden = !open;
  document.querySelectorAll('[data-assist-toggle]').forEach((b) => b.setAttribute('aria-pressed', String(open)));
  if (open) {
    const input = assistBody.querySelector('textarea');
    if (input && prefill != null) input.value = prefill;
    requestAnimationFrame(() => input?.focus());
  }
  requestAnimationFrame(() => markActive());
}
nav.toggleAssistant = (force) => toggleAssistant(force);
nav.openAssistant = (prefill) => toggleAssistant(true, { prefill });

// ---------------------------------------------------------------- router
function lazyView(name, params) {
  const host = h('div', { class: 'lazy-host' }, h('div', { class: 'page' }, h('div', { class: 'skel' }, h('i', { class: 'h' }), h('i'), h('i'), h('i'))));
  const token = ++renderToken;
  let mod = null; let failed = false;
  const view = {
    el: host, noRerender: true,
    destroy() { try { mod?.destroy?.(); } catch (e) { console.error(e); } },
    onKey(e) {
      if (mod?.onKey) return mod.onKey(e);
      if (failed && e.key === 'Escape') { go('today'); return true; }
      return false;
    },
  };
  import(LAZY[name]).then((m) => {
    if (token !== renderToken || !host.isConnected) return;
    mod = m;
    host.textContent = '';
    if (typeof m.render === 'function') m.render(host, params || {});
    else if (typeof m.mount === 'function') { const v = m.mount(params || {}); host.append(v.el); v.afterMount?.(); mod = v; }
  }).catch(() => {
    if (token !== renderToken) return;
    failed = true;
    const back = h('button', { class: 'btn', type: 'button', onClick: () => go('today') }, 'Zu Heute');
    host.replaceChildren(h('div', { class: 'page' }, emptyState({ iconName: name === 'focus' ? 'focus' : name === 'quiz' ? 'quiz' : 'moon', title: 'Noch nicht verfügbar', actions: [back] })));
  });
  return view;
}

function subnavFor(name) {
  if (name !== 'agenda' && name !== 'weekplan') return null;
  return h('div', { class: 'subnav' }, segmented([{ value: 'agenda', label: 'Kalender' }, { value: 'weekplan', label: 'Wochenplan' }], name, (v) => go(v)));
}

function show(name, params, animate) {
  const scroll = animate ? 0 : content.scrollTop;
  if (current.view?.destroy) { try { current.view.destroy(); } catch (e) { console.error(e); } }
  current = { name, params, view: null };
  const full = FULLSCREEN.has(name);
  document.getElementById('app').classList.toggle('is-full', full);
  titlebarEl.hidden = full;
  sidebarEl.hidden = full;
  mobileNavEl.hidden = full;
  mobileMoreEl.hidden = true;
  if (full) assistEl.hidden = true;
  let view;
  if (LAZY[name]) view = lazyView(name, params);
  else {
    try { view = VIEWS[name].mount(params || {}); } catch (e) { console.error(e); view = { el: h('div', { class: 'page' }, 'Fehler beim Laden der Ansicht.') }; }
  }
  current.view = view;
  // one-shot params must not fire again on re-render
  const oneShot = ['newCard', 'newDeck', 'newExam', 'editExam', 'q', 'focus', '_fresh', 'section', 'cardId', 'eventId', 'sessionId'];
  current.params = Object.fromEntries(Object.entries(params || {}).filter(([k]) => !oneShot.includes(k)));
  content.textContent = '';
  content.dataset.view = name;
  const sub = subnavFor(name);
  if (sub) content.append(sub);
  content.append(view.el);
  content.scrollTop = scroll;
  if (animate && !full) countUp(view.el);
  lastDay = dayNumber(Date.now(), store.settings().dayStartHour);
  markActive();
  if (view.afterMount) view.afterMount();
}

export function go(name, params = {}) {
  if (!VIEWS[name] && !LAZY[name]) return;
  if (CHECKIN_ROUTES.has(name) && !checkinEnabled(store.getData())) return;
  const from = current.name;
  const run = () => { show(name, params, true); if (!FULLSCREEN.has(name)) renderSidebar(); };
  if (!from || from === name) { run(); return; }
  // The focus mode may switch the native window in or out of full screen. A view transition freezes rendering until
  // its snapshot is taken, and a window resize in between stalls it for seconds: change without one, with a short fade.
  const instant = from === 'focus' || name === 'focus' || !!document.fullscreenElement;
  transition(run, { instant, name: FULLSCREEN.has(name) || FULLSCREEN.has(from) ? 'fullscreen' : 'page', fallbackEl: () => content.lastElementChild }).catch(() => {});
}
nav.go = go;

nav.startSession = (opts) => {
  const data = store.getData();
  const s = opts?.practice ? new PracticeSession(data, opts) : new Session(data, { ...opts, nowMs: Date.now() });
  if (s.finished) { toast(opts?.practice ? 'Keine markierten Karten.' : 'Nichts fällig.'); return false; }
  go('session', { session: s, opts });
  return true;
};
nav.openImport = (files, extra) => openImportDialog(files, extra);
let syncSoonTimer = null;
/** Push local calendar edits soon (the server then writes them to iCloud). */
nav.syncSoon = () => { clearTimeout(syncSoonTimer); syncSoonTimer = setTimeout(() => syncScheduler?.manual(), 1500); };
nav.syncNow = () => syncScheduler?.manual();
nav.openSearch = openSearch;
nav.current = () => current.name;

function rerender() {
  if (rerenderQueued) return;
  rerenderQueued = true;
  requestAnimationFrame(() => {
    rerenderQueued = false;
    renderSidebar();
    if (!current.view || current.view.noRerender) return;
    show(current.name, { ...current.params, _fresh: false }, false);
  });
}

// ---------------------------------------------------------------- day rollover
function scheduleRollover() {
  clearTimeout(rolloverTimer);
  const hr = store.settings().dayStartHour;
  const next = startOfDayMs(dayNumber(Date.now(), hr) + 1, hr);
  rolloverTimer = setTimeout(() => { rerender(); scheduleRollover(); }, Math.max(1000, next - Date.now() + 1500));
}

// ---------------------------------------------------------------- keyboard
const isTyping = (t) => t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable);
document.addEventListener('keydown', (e) => {
  if (!store.getData()) return;
  const ctrl = isMod(e);
  const key = e.key.toLowerCase();
  if (e.key === 'Escape') {
    if (hasPopup()) return;
    if (closeTopDialog()) { e.preventDefault(); return; }
    if (current.view?.onKey && current.view.onKey(e)) e.preventDefault();
    return;
  }
  if (current.name === 'welcome') return; // no shortcuts out of the onboarding
  if (ctrl && key === 'k') { e.preventDefault(); if (!hasDialog()) openSearch(); return; }
  if (hasDialog()) return;
  if (ctrl && key === 'j' && !FULLSCREEN.has(current.name)) { e.preventDefault(); toggleAssistant(); return; }
  if (ctrl && key === 'i') { e.preventDefault(); nav.openImport(); return; }
  if (ctrl && key === 'n') { e.preventDefault(); decks.openNewCard(); return; }
  if (ctrl && /^[1-9]$/.test(e.key) && !FULLSCREEN.has(current.name)) {
    e.preventDefault();
    go(SHORTCUT_VIEWS[Number(e.key) - 1]);
    return;
  }
  if (isTyping(e.target) && !(ctrl && key === 'z' && !isTyping(e.target))) return;
  if (current.view?.onKey && current.view.onKey(e)) e.preventDefault();
});

// ---------------------------------------------------------------- drag & drop import
let dragDepth = 0;
let overlay = null;
function showOverlay(on) {
  if (on && current.name === 'import') return; // the import screen has its own drop zone
  if (on && !overlay) {
    overlay = h('div', { class: 'drop-overlay' }, h('div', null, icon('download', 28), h('b', null, 'Loslassen zum Importieren'), h('span', null, '.apkg, .txt, .csv, .tsv')));
    document.body.append(overlay);
  } else if (!on && overlay) { overlay.remove(); overlay = null; }
}
window.addEventListener('dragenter', (e) => { if (hasDroppable(e)) { dragDepth++; showOverlay(true); e.preventDefault(); } });
window.addEventListener('dragover', (e) => { if (hasDroppable(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } });
window.addEventListener('dragleave', () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) showOverlay(false); });
window.addEventListener('drop', async (e) => {
  e.preventDefault();
  dragDepth = 0;
  showOverlay(false);
  const list = [...(e.dataTransfer?.files || [])];
  if (!list.length) return;
  const files = [];
  for (const f of list) {
    if (/\.(apkg|colpkg)$/i.test(f.name)) { files.push({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) }); continue; }
    if (!/\.(txt|csv|tsv|text)$/i.test(f.name) && f.type && !f.type.startsWith('text/')) continue;
    files.push({ name: f.name, content: await readFileText(f) });
  }
  if (!files.length) { toast('Nur .apkg, .txt, .csv und .tsv.'); return; }
  if (FULLSCREEN.has(current.name)) return;
  nav.openImport(files);
});

// ---------------------------------------------------------------- wave-2 modules
/** Modules that contribute palette commands; loaded lazily so a broken module never blocks the shell. */
const INSTALL = ['./views/planning.js', './views/occlusion.js', './views/quiz.js', './views/focus.js'];
function installModules() {
  for (const path of INSTALL) {
    import(path).then((m) => m.install?.()).catch((e) => console.error(`install ${path}`, e));
  }
}

// ---------------------------------------------------------------- boot
async function boot() {
  try {
    const dark = api?.isDark ? await api.isDark() : window.matchMedia('(prefers-color-scheme: dark)').matches;
    setDark(dark);
  } catch { /* ignore */ }
  installMotion(document);
  buildShell();
  onAppearance(syncOverlay);
  installI18n();
  await store.load();
  await applyTheme();
  if (api?.onThemeChanged) api.onThemeChanged((dark) => { if (store.settings().theme === 'system') setDark(dark); });
  else window.matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => { if (store.settings().theme === 'system') applyTheme(); });

  let themeSeen = store.settings().theme;
  let hourSeen = store.settings().dayStartHour;
  store.subscribe((reason) => {
    const s = store.settings();
    if (s.theme !== themeSeen) { themeSeen = s.theme; applyTheme(); }
    if (s.dayStartHour !== hourSeen) { hourSeen = s.dayStartHour; scheduleRollover(); }
    rerender();
  });
  window.addEventListener('focus', () => { if (!FULLSCREEN.has(current.name) && current.view) rerender(); syncScheduler?.focus(); });
  window.addEventListener('resize', () => markActive());
  document.addEventListener('visibilitychange', () => { if (!document.hidden && !FULLSCREEN.has(current.name)) rerender(); });
  syncScheduler = createSyncScheduler({
    run: () => runSyncCycle(),
    onStatus: (status) => {
      setStorageStatus(status.message, status.state);
      if (status.legacyConflicts?.length && !localStorage.getItem('studyless-legacy-pairing-warning')) {
        localStorage.setItem('studyless-legacy-pairing-warning', 'shown');
        toast('Vor dem Update abweichende Lernstände erkannt. Beide Review-Logs bleiben erhalten; der bisherige Lernstand wurde deterministisch gewählt. Ein Sync-Backup liegt im lokalen Datenordner.', { duration: 12000, kind: 'warn' });
      }
    },
  });
  window.runStudylessSync = () => syncScheduler?.manual();
  // reloaded after pairing took over the token's device id (Einstellungen → Synchronisation); the startup sync follows
  const paired = sessionStorage.getItem('studyless.paired');
  if (paired) { sessionStorage.removeItem('studyless.paired'); toast(`Mit dem Sync-Server verbunden als ${paired}`); }
  window.addEventListener('studyless-session-complete', () => syncScheduler?.sessionComplete());

  onTimer(paintTimerBadge);
  installCheckinNudge({
    enabled: () => !!store.getData() && checkinEnabled(store.getData()),
    isDone: () => checkinsByDate(store.getData().checkins).has(localIso(Date.now())),
    today: () => localIso(Date.now()),
    onOpen: () => go('checkin'),
  });
  installModules();
  renderSidebar();
  // the web app pairs with its server first and gets its data from there
  go(store.needsOnboarding() && !(api && platform === 'web') ? 'welcome' : 'today');
  scheduleRollover();
  document.body.dataset.ready = '1';
  syncScheduler.start();
}
boot().catch((e) => { console.error(e); document.getElementById('app').textContent = `Fehler beim Start: ${e.message}`; });
