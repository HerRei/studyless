// Focus mode: the running Lernzeit timer full window, without the shell. Another VIEW of the same timer
// (lib/timer.js), never a second timer. One concept per style:
//   Graphit – an instrument: large mono time, a hairline progress frame around the whole window, 60 second ticks.
//   Aurora  – the aurora becomes the timer: breathing light, a glass orb that empties, hue turns in breaks.
//   Bento   – tiles fold into one large tile with a flip clock; small tiles for task, notes, switches, sound.
// Space pause/resume · S skip phase · N quick note · M sound on/off · F full screen · Esc back (timer keeps running).
// Contract (app.js lazy route 'focus'): render(container, params), destroy(), onKey(e); install() adds palette commands.
import * as store from '../lib/store.js';
import * as timer from '../lib/timer.js';
import { h } from '../lib/render.js';
import { clock, inFocus, trackSwitch, parseNotes } from '../lib/study.js';
import { noise, NOISE_KINDS, VOLUMES, readPrefs, writePrefs, noiseText, toggledPrefs } from '../lib/noise.js';
import { sharedElement, springTo } from '../lib/motion.js';
import { nav, icon, kbd, openMenu, select, closePopup } from './ui.js';
import { registerCommands } from './search.js';
import { upcomingExams, examName } from './calc.js';
import { FOCUS_TIME, expectFocusReturn, openFinish } from './study.js';

const PHASE = { focus: 'Fokus', break: 'Pause', long: 'Lange Pause' };
const CALM_MS = 3000;
const STAGE_KEY = 'studyless.focus.stage';      // 'dark' (default for Graphit/Aurora) | 'app'
const FULL_KEY = 'studyless.focus.fullscreen';  // '1' = enter OS full screen with the focus mode
const SVG = 'http://www.w3.org/2000/svg';
const reduce = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const pad = (n) => String(n).padStart(2, '0');
const hm = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const lsGet = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } };

function svgEl(tag, attrs = {}, ...kids) {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  el.append(...kids);
  return el;
}
const GLYPHS = {
  note: 'M3 2.5h7l3 3v8H3z M10 2.5v3h3 M5.5 8.5h5 M5.5 11h3',
  sound: 'M2.5 6h2.5l3.5-3v10L5 10H2.5z M11 5.5a3.5 3.5 0 0 1 0 5 M12.8 3.8a6 6 0 0 1 0 8.4',
  mute: 'M2.5 6h2.5l3.5-3v10L5 10H2.5z M11 6l3.5 4 M14.5 6 11 10',
  skip: 'M3.5 3.5 9 8l-5.5 4.5z M12 3.5v9',
  expand: 'M2.5 6V2.5H6 M10 2.5h3.5V6 M13.5 10v3.5H10 M6 13.5H2.5V10',
  stop: 'M4 4h8v8H4z',
};
function glyph(name, size = 16) {
  return svgEl('svg', { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.5', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' }, svgEl('path', { d: GLYPHS[name] }));
}

let view = null;

// ---------------------------------------------------------------- public
export function render(container, params = {}) {
  destroy();
  view = createView(container, params || {});
}
export function destroy() { view?.destroy(); view = null; }
export function onKey(e) { return view ? view.key(e) : false; }

let installed = false;
/** Palette commands (idempotent). The built-in «Fokusmodus» command opens this route. */
export function install() {
  if (installed) return;
  installed = true;
  registerCommands(() => NOISE_KINDS.map((k) => ({
    id: `focus.noise.${k.id}`, icon: 'focus', section: 'Fokus',
    label: k.id === 'off' ? 'Geräusch: aus' : `Geräusch: ${k.label}`,
    sub: readPrefs().kind === k.id ? 'aktiv' : '',
    keywords: `geräusch sound noise fokus ${k.id} ${k.label}`,
    run: () => setNoise(k.id),
  })));
}
/** Choose the background sound (remembered on this device); outside the focus mode it opens the focus mode. */
export function setNoise(kind) {
  const prefs = writePrefs({ kind });
  if (view) view.applyNoise(true);
  else if (kind !== 'off') nav.go('focus');
  return prefs;
}

// ---------------------------------------------------------------- view
function createView(container, params) {
  const root = document.documentElement;
  const style = ['graphit', 'aurora', 'bento'].includes(root.dataset.style) ? root.dataset.style : 'graphit';
  const appTheme = root.dataset.theme === 'light' ? 'light' : 'dark';
  const stageTheme = () => (style !== 'bento' && (lsGet(STAGE_KEY) || 'dark') === 'dark' ? 'dark' : appTheme);
  const cleanups = [];
  const on = (target, type, fn, opts) => { target.addEventListener(type, fn, opts); cleanups.push(() => target.removeEventListener(type, fn, opts)); };
  const draft = { title: '', examId: params.examId || null };
  let editing = false; let noteOpen = false; let last = null; let firstPaint = true;
  let sw = { count: Number(timer.getTimer()?.meta?.switches) || 0, away: false };
  if (timer.getTimer()) timer.setMeta({ focus: true });

  const el = h('div', { class: 'fx', 'data-concept': style, 'data-style': style, 'data-theme': stageTheme(), role: 'region', 'aria-label': 'Fokusmodus' });

  // ---- shared parts
  const timeEl = h('div', { class: 'fx-time tnum', role: 'timer', 'aria-live': 'off' });
  sharedElement(timeEl, FOCUS_TIME);
  const roundEl = h('span', { class: 'fx-round' });
  const phaseEl = h('span', { class: 'fx-phase' });
  const switchEl = h('span', { class: 'fx-switch tnum' });
  const labelHost = h('div', { class: 'fx-label-host' });
  const subEl = h('div', { class: 'fx-sub tnum' });
  const announce = h('div', { class: 'fx-announce', 'aria-live': 'polite' });
  // the phase announcement takes the place of the session label for a moment
  const labelWrap = h('div', { class: 'fx-label-wrap' }, labelHost, announce);

  const chip = (cls, content, onClick, title) => h('button', { class: `fx-chip ${cls}`, type: 'button', title, onClick: (e) => { e.stopPropagation(); onClick(e); } }, ...content);
  const pauseLabel = h('span');
  const pauseIcon = h('span', { class: 'fx-ico' });
  const pauseChip = chip('fx-pause', [pauseIcon, pauseLabel, kbd('Space')], () => togglePause());
  const skipChip = chip('fx-skip', [glyph('skip', 14), h('span', null, 'Überspringen'), kbd('S')], () => skip());
  const noiseLabel = h('span');
  const noiseChip = chip('fx-noise', [glyph('sound', 14), noiseLabel], (e) => noiseMenu(e.currentTarget));
  const noteCount = h('span', { class: 'fx-count tnum' });
  const noteChip = chip('fx-note', [glyph('note', 14), h('span', null, 'Notiz'), noteCount, kbd('N')], () => openNote());
  const endChip = chip('fx-end', [glyph('stop', 13), h('span', null, 'Beenden')], () => finish());
  const exitBtn = h('button', { class: 'fx-exit', type: 'button', title: 'Zurück zur Lernzeit (Esc)', 'aria-label': 'Fokusmodus verlassen', onClick: () => leave() }, kbd('Esc'), icon('close', 14));
  const fullBtn = h('button', { class: 'fx-full', type: 'button', title: 'Vollbild (F)', 'aria-label': 'Vollbild', onClick: () => toggleFullscreen() }, glyph('expand', 14));
  const dock = h('div', { class: 'fx-dock fx-chrome' }, pauseChip, skipChip, noiseChip, noteChip, endChip);
  const top = h('div', { class: 'fx-top fx-chrome' },
    h('div', { class: 'fx-top-l' }, roundEl, phaseEl),
    h('div', { class: 'fx-top-r' }, switchEl, fullBtn, exitBtn));

  // ---- note sheet
  const noteList = h('ol', { class: 'fx-notes' });
  const noteInput = h('textarea', { class: 'fx-note-input', rows: 2, maxlength: '600', placeholder: 'Gedanke, Frage, To-do …', 'aria-label': 'Notiz' });
  const sheet = h('div', { class: 'fx-sheet', hidden: true, role: 'dialog', 'aria-label': 'Notiz' },
    h('div', { class: 'fx-sheet-head' }, h('span', null, 'Notizen'), h('span', { class: 'fx-sheet-keys' }, kbd('enter'), 'speichern', kbd('Esc'), 'schliessen')),
    noteList, noteInput);
  on(noteInput, 'keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); saveNote(); }
  });

  // ---- concept
  const concept = (style === 'aurora' ? buildAurora : style === 'bento' ? buildBento : buildGraphit)({ el, timeEl, labelHost, labelWrap, announce, subEl, roundEl, phaseEl, switchEl, pauseChip, skipChip, noiseChip, noteChip, endChip, dock, top, openNote, noiseMenu: (a) => noiseMenu(a), on });
  if (!labelWrap.parentNode) el.append(announce);
  el.append(sheet);
  container.append(el);
  concept.mounted?.();

  // ---------------------------------------------------------------- label (title · exam), editable
  function examLabel(id) { const e = id ? store.getData()?.exams?.find((x) => x.id === id) : null; return e ? examName(e) : ''; }
  function paintLabel() {
    if (editing) return;
    const meta = timer.getTimer()?.meta || draft;
    const exam = examLabel(meta.examId);
    const text = [exam, meta.title].filter(Boolean).join(', ');
    labelHost.replaceChildren(h('button', { class: `fx-label ${text ? '' : 'is-empty'}`, type: 'button', title: 'Bearbeiten', onClick: (e) => { e.stopPropagation(); editLabel(); } },
      h('span', { class: 'ellip' }, text || 'Woran arbeitest du?'), icon('edit', 12)));
  }
  function editLabel() {
    const meta = timer.getTimer()?.meta || draft;
    editing = true;
    const data = store.getData();
    const options = [{ value: '', label: 'Keine Prüfung' }, ...upcomingExams(data).map((e) => ({ value: e.id, label: examName(e), color: e.color }))];
    if (meta.examId && !options.some((o) => o.value === meta.examId)) { const ex = data.exams.find((e) => e.id === meta.examId); if (ex) options.push({ value: ex.id, label: examName(ex), color: ex.color }); }
    let examId = meta.examId || null;
    const input = h('input', { class: 'fx-label-input', type: 'text', maxlength: '240', value: meta.title || '', placeholder: 'Woran arbeitest du?', 'aria-label': 'Titel' });
    const ex = select({ options, value: examId || '', ariaLabel: 'Prüfung', onChange: (v) => { examId = v || null; input.focus(); } });
    const commit = (save) => {
      if (!editing) return;
      editing = false;
      if (save) {
        const patch = { title: input.value.trim().slice(0, 240), examId };
        if (timer.getTimer()) timer.setMeta(patch); else Object.assign(draft, patch);
      }
      paintLabel();
      concept.label?.();
    };
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); commit(true); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); commit(false); }
    });
    const form = h('form', { class: 'fx-label-edit', onSubmit: (e) => { e.preventDefault(); commit(true); } }, input, ex.el,
      h('button', { class: 'fx-chip fx-ok', type: 'submit' }, icon('check', 14), 'OK'));
    form.addEventListener('focusout', () => setTimeout(() => { if (editing && !form.contains(document.activeElement) && !document.querySelector('.menu')) commit(true); }, 120));
    labelHost.replaceChildren(form);
    input.focus();
    input.select();
  }

  // ---------------------------------------------------------------- notes
  function paintNotes() {
    const notes = parseNotes(timer.getTimer()?.meta?.focusNote);
    noteCount.textContent = notes.length ? String(notes.length) : '';
    noteList.replaceChildren(...notes.slice(-6).map((n) => h('li', null, h('span', { class: 'tnum' }, n.time), h('span', null, n.text))));
    noteList.hidden = !notes.length;
    concept.notes?.(notes);
  }
  function openNote() {
    if (!timer.getTimer()) return;
    if (noteOpen) { noteInput.focus(); return; }
    noteOpen = true;
    el.dataset.note = 'open';
    paintNotes();
    sheet.hidden = false;
    const place = concept.sheetRect?.();
    if (place) Object.assign(sheet.style, { left: `${place.left}px`, top: `${place.top}px`, width: `${place.width}px`, height: `${place.height}px`, right: 'auto', bottom: 'auto', margin: '0' });
    else sheet.removeAttribute('style');
    const from = concept.noteOrigin?.();
    if (!reduce()) {
      if (from) {
        const to = sheet.getBoundingClientRect();
        const sx = from.width / to.width, sy = from.height / to.height;
        springTo(sheet, [{ transformOrigin: 'top left', transform: `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${sx}, ${sy})`, opacity: 0.4 }, { transformOrigin: 'top left', transform: 'none', opacity: 1 }], 'snappy');
      } else springTo(sheet, [{ opacity: 0, transform: 'translateY(12px) scale(.98)' }, { opacity: 1, transform: 'none' }], 'snappy');
    }
    wake();
    requestAnimationFrame(() => noteInput.focus());
  }
  function closeNote() {
    if (!noteOpen) return;
    noteOpen = false;
    delete el.dataset.note;
    const done = () => { if (!noteOpen) sheet.hidden = true; };
    if (reduce()) done();
    else { const a = sheet.animate([{ opacity: 1 }, { opacity: 0, transform: 'translateY(8px) scale(.98)' }], { duration: 160, easing: 'ease-out' }); a.onfinish = done; }
    noteInput.blur();
    poke();
  }
  function saveNote() {
    const text = noteInput.value.trim();
    if (text) timer.addNote(text);
    noteInput.value = '';
    paintNotes();
    closeNote();
  }

  // ---------------------------------------------------------------- sound
  function noiseMenu(anchor) {
    const p = readPrefs();
    const mark = (yes) => (yes ? 'check' : null);
    openMenu(anchor, [
      ...NOISE_KINDS.map((k) => ({ label: k.label, icon: mark(p.kind === k.id), onClick: () => { writePrefs({ kind: k.id }); applyNoise(true); } })),
      { sep: true },
      ...VOLUMES.map((v) => ({ label: `Lautstärke ${v.label}`, icon: mark(p.volume === v.id), onClick: () => { writePrefs({ volume: v.id }); applyNoise(true); } })),
      { sep: true },
      { label: 'Mit dem Timer pausieren', icon: mark(p.followTimer), onClick: () => { writePrefs({ followTimer: !p.followTimer }); applyNoise(false); } },
      ...(style !== 'bento' ? [{ label: 'Dunkle Bühne', icon: mark((lsGet(STAGE_KEY) || 'dark') === 'dark'), onClick: () => { lsSet(STAGE_KEY, (lsGet(STAGE_KEY) || 'dark') === 'dark' ? 'app' : 'dark'); el.dataset.theme = stageTheme(); } }] : []),
    ], { align: 'left' });
  }
  function applyNoise(fromGesture = false) {
    const p = readPrefs();
    noiseLabel.textContent = noiseText(p);
    noiseChip.classList.toggle('on', p.kind !== 'off');
    concept.sound?.(p);
    if (p.kind === 'off') { noise.stop(); return; }
    const r = timer.reading();
    const shouldPause = p.followTimer && r && !r.running;
    if (fromGesture || noise.kind !== p.kind) noise.play(p.kind, p.volume);
    else noise.volume(p.volume);
    if (shouldPause) noise.pause(); else noise.resume();
  }
  // AudioContext needs a gesture: the first key or pointer press starts a remembered sound
  const unlock = () => { if (readPrefs().kind !== 'off') applyNoise(true); window.removeEventListener('pointerdown', unlock, true); window.removeEventListener('keydown', unlock, true); };
  on(window, 'pointerdown', unlock, true);
  on(window, 'keydown', unlock, true);

  // ---------------------------------------------------------------- timer actions
  function togglePause() {
    const r = timer.reading();
    if (!r) { start(); return; }
    if (r.running) timer.pause(); else timer.resume();
  }
  function start() {
    if (timer.getTimer()) return;
    timer.start('pomodoro', { title: draft.title, examId: draft.examId, notes: '', focus: true, switches: 0 });
    sw = { count: 0, away: false };
    applyNoise(true);
  }
  function skip() { const r = timer.reading(); if (r?.mode === 'pomodoro') timer.skip(); }
  // Leave full screen first and change the page once the window has its size again (or after 450 ms at the latest),
  // so the page is not laid out twice while the window animates.
  function exitFullThen(fn) {
    if (!(enteredFull || nativeFull || document.fullscreenElement)) { fn(); return; }
    let done = false;
    const go = () => { if (done) return; done = true; off?.(); clearTimeout(t); requestAnimationFrame(fn); };
    const off = win?.onFullScreen ? win.onFullScreen((v) => { if (!v) go(); }) : null;
    const t = setTimeout(go, 450);
    if (win?.setFullScreen) Promise.resolve(win.setFullScreen(false)).then((on) => { if (!on && !off) go(); }).catch(go);
    else if (document.fullscreenElement) document.exitFullscreen().then(go).catch(go);
    else go();
    enteredFull = false; nativeFull = false;
  }
  function leave() {
    expectFocusReturn();
    exitFullThen(() => nav.go('study'));
  }
  function finish() {
    if (!timer.getTimer()) { leave(); return; }
    timer.setMeta({ focus: true, switches: sw.count });
    expectFocusReturn();
    exitFullThen(() => { nav.go('study'); setTimeout(() => openFinish(), 380); });
  }

  // ---------------------------------------------------------------- full screen
  let enteredFull = false;
  const win = window.api?.window;
  let nativeFull = false;
  function toggleFullscreen(force) {
    if (win?.setFullScreen) {
      // Electron: the native window goes full screen (also hides the title bar overlay)
      const want = force ?? !nativeFull;
      Promise.resolve(win.setFullScreen(want)).then((on) => { nativeFull = !!on; enteredFull = nativeFull; fullBtn.setAttribute('aria-pressed', String(nativeFull)); }).catch(() => {});
      lsSet(FULL_KEY, want ? '1' : '0');
      return;
    }
    const want = force ?? !document.fullscreenElement;
    try {
      if (want && !document.fullscreenElement && root.requestFullscreen) { root.requestFullscreen().then(() => { enteredFull = true; }).catch(() => {}); lsSet(FULL_KEY, '1'); }
      else if (!want && document.fullscreenElement) { document.exitFullscreen().catch(() => {}); lsSet(FULL_KEY, '0'); enteredFull = false; }
    } catch { /* not allowed */ }
  }
  if (win?.onFullScreen) { const off = win.onFullScreen((v) => { nativeFull = v; fullBtn.setAttribute('aria-pressed', String(v)); }); cleanups.push(() => { try { off?.(); } catch { /* ignore */ } }); }
  if (lsGet(FULL_KEY) === '1') toggleFullscreen(true);

  // ---------------------------------------------------------------- wake lock
  let lock = null; let lockPending = false;
  let awake = false;
  async function wake() {
    const r = timer.reading();
    const want = !!r?.running && document.visibilityState === 'visible';
    if (window.api?.power?.keepAwake) {
      if (want !== awake) { awake = want; try { await window.api.power.keepAwake(want); } catch { /* ignore */ } }
      return;
    }
    try {
      if (want && !lock && !lockPending && navigator.wakeLock?.request) {
        lockPending = true;
        lock = await navigator.wakeLock.request('screen');
        lockPending = false;
        lock.addEventListener?.('release', () => { lock = null; });
        if (!view || view.el !== el) { lock.release().catch(() => {}); lock = null; }
      } else if (!want && lock) { const l = lock; lock = null; await l.release(); }
    } catch { lockPending = false; lock = null; }
  }

  // ---------------------------------------------------------------- window switches
  function switchEvent(type) {
    const before = sw.count;
    sw = trackSwitch(sw, { type, at: Date.now(), counting: inFocus(timer.reading()) });
    if (sw.count !== before) { timer.setSwitches(sw.count); paintSwitches(true); }
  }
  function paintSwitches(bump = false) {
    switchEl.replaceChildren(h('b', null, String(sw.count)), h('span', { class: 'fx-sw-long' }, ' Fensterwechsel'), h('span', { class: 'fx-sw-short' }, ' Wechsel'));
    switchEl.title = `${sw.count} Fensterwechsel in Fokusphasen`;
    concept.switches?.(sw.count, bump);
  }
  if (win?.onBlur && win?.onFocus) {
    // Electron reports switches of the whole window (DOM blur also fires for iframes and devtools)
    const offs = [win.onBlur(() => switchEvent('leave')), win.onFocus(() => switchEvent('back'))];
    cleanups.push(() => offs.forEach((off) => { try { off?.(); } catch { /* ignore */ } }));
  } else {
    on(window, 'blur', () => switchEvent('leave'));
    on(window, 'focus', () => switchEvent('back'));
  }
  on(document, 'visibilitychange', () => {
    switchEvent(document.hidden ? 'leave' : 'back');
    if (!document.hidden) { tick(); wake(); }
    loop();
  });

  // ---------------------------------------------------------------- calm (controls fade after 3 s)
  let calmTimer = null;
  function poke() {
    if (el.dataset.calm) delete el.dataset.calm;
    clearTimeout(calmTimer);
    calmTimer = setTimeout(() => {
      const r = timer.reading();
      if (r?.running && !noteOpen && !editing && !document.querySelector('.menu')) el.dataset.calm = 'true';
    }, CALM_MS);
  }
  on(el, 'pointermove', poke, { passive: true });
  on(el, 'pointerdown', poke, { passive: true });
  on(el, 'touchstart', poke, { passive: true });
  on(el, 'focusin', poke);

  // ---------------------------------------------------------------- paint
  function phaseChange(r) {
    const text = r.phase === 'focus' ? 'Fokus' : r.phase === 'long' ? 'Lange Pause' : 'Pause';
    const sub = r.phase === 'focus' ? `Runde ${r.round} / ${r.rounds}` : `${clock(r.leftMs)}, durchatmen`;
    announce.replaceChildren(h('b', null, text), h('span', { class: 'tnum' }, sub));
    el.dataset.shift = r.phase;
    clearTimeout(phaseChange.t);
    phaseChange.t = setTimeout(() => { delete el.dataset.shift; }, 2600);
    concept.phase?.(r);
  }

  function paintState(r) {
    const pomodoro = r?.mode === 'pomodoro';
    el.dataset.phase = r ? (pomodoro ? r.phase : 'focus') : 'focus';
    el.dataset.state = !r ? 'idle' : r.running ? 'running' : 'paused';
    el.dataset.mode = r ? r.mode : 'pomodoro';
    roundEl.replaceChildren(h('span', { class: 'fx-round-k' }, !r || pomodoro ? 'Pomodoro' : 'Timer'), r && pomodoro ? ` ${r.round} / ${r.rounds}` : '');
    phaseEl.textContent = !r ? 'Bereit' : !r.running ? (r.waiting ? 'Wartet' : 'Pausiert') : pomodoro ? PHASE[r.phase] : 'Läuft';
    pauseIcon.replaceChildren(icon(r?.running ? 'pause' : 'play', 14));
    pauseLabel.textContent = !r ? 'Starten' : r.running ? 'Pause' : r.waiting ? (r.phase === 'focus' ? 'Fokus starten' : 'Pause starten') : 'Fortsetzen';
    skipChip.hidden = !pomodoro;
    noteChip.hidden = !r;
    endChip.hidden = !r;
    if (r && !r.running) delete el.dataset.calm;
    if (last && r && last.phase !== r.phase && last.mode === r.mode && !firstPaint) phaseChange(r);
    if (readPrefs().kind !== 'off') {
      const p = readPrefs();
      if (p.followTimer && r && !r.running) noise.pause(); else if (r?.running) noise.resume();
    }
    wake();
    poke();
  }

  function tick() {
    const r = timer.reading();
    const now = Date.now();
    const sig = r ? `${r.mode}|${r.running}|${r.phase}|${r.waiting}` : 'idle';
    if (!last || last.sig !== sig) paintState(r);
    let text; let progress; let left;
    if (!r) {
      const cfg = timer.getPomodoro();
      text = clock(cfg.focusMin * 60000); progress = 0; left = cfg.focusMin * 60000;
      subEl.textContent = `${cfg.focusMin} Min. Fokus, ${cfg.breakMin} Min. Pause, ${cfg.rounds} Runden`;
    } else if (r.mode === 'pomodoro') {
      text = clock(r.leftMs); progress = r.progress; left = r.leftMs;
      subEl.textContent = `Gelernt ${clock(r.workMs)}, Ende ${hm(new Date(now + r.leftMs))}`;
    } else {
      text = clock(r.workMs); progress = (r.workMs % 3600000) / 3600000; left = null;
      subEl.textContent = r.running ? `Seit ${hm(new Date(r.startedAt))}` : 'Pausiert';
    }
    el.style.setProperty('--fx-p', progress.toFixed(4));
    concept.update({ r, text, progress, left, now });
    last = { sig, phase: r?.phase, mode: r?.mode };
    firstPaint = false;
  }

  // a timeout aligned to the next second of the display, paused while the window is hidden
  let loopTimer = null;
  function loop() {
    clearTimeout(loopTimer);
    if (document.hidden) return;
    const r = timer.reading();
    const ms = r ? (r.mode === 'pomodoro' ? r.leftMs : r.workMs) : 0;
    const wait = r?.running ? (r.mode === 'pomodoro' ? (ms % 1000) + 8 : 1000 - (ms % 1000) + 8) : 1000;
    loopTimer = setTimeout(() => { tick(); loop(); }, Math.max(40, wait));
  }

  const offTimer = timer.onTimer(() => { tick(); paintNotes(); loop(); });
  const offStore = store.subscribe?.(() => { if (!editing) paintLabel(); }) || null;
  on(window, 'resize', () => concept.resize?.());
  if (window.matchMedia) {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const fn = () => concept.motion?.(mq.matches);
    mq.addEventListener?.('change', fn);
    cleanups.push(() => mq.removeEventListener?.('change', fn));
  }
  on(document, 'fullscreenchange', () => { fullBtn.setAttribute('aria-pressed', String(!!document.fullscreenElement)); });

  paintLabel();
  paintNotes();
  paintSwitches();
  tick();
  loop();
  applyNoise(false);
  poke();

  return {
    el,
    applyNoise,
    key(e) {
      poke();
      if (e.key === 'Escape') {
        if (editing) return true;
        if (document.querySelector('.menu')) { closePopup(); return true; }
        if (noteOpen) { closeNote(); return true; }
        leave();
        return true;
      }
      if (noteOpen || editing) return false;
      if (e.ctrlKey || e.metaKey || e.altKey) return false;
      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      if (k === ' ' || e.code === 'Space') { togglePause(); return true; }
      if (k === 'n') { openNote(); return true; }
      if (k === 's') { skip(); return true; }
      if (k === 'f') { toggleFullscreen(); return true; }
      if (k === 'm') { writePrefs(toggledPrefs(readPrefs())); applyNoise(true); return true; }
      if (k === 'e' && timer.getTimer()) { finish(); return true; }
      return false;
    },
    destroy() {
      clearTimeout(loopTimer); clearTimeout(calmTimer); clearTimeout(phaseChange.t);
      offTimer(); if (typeof offStore === 'function') offStore();
      cleanups.forEach((fn) => { try { fn(); } catch { /* ignore */ } });
      concept.destroy?.();
      noise.close();
      if (lock) { lock.release().catch(() => {}); lock = null; }
      if (awake) { awake = false; window.api?.power?.keepAwake?.(false)?.catch?.(() => {}); }
      if (enteredFull && win?.setFullScreen) { Promise.resolve(win.setFullScreen(false)).catch(() => {}); nativeFull = false; }
      else if (enteredFull && document.fullscreenElement) document.exitFullscreen().catch(() => {});
    },
  };
}

// ================================================================= Graphit: the reactor dial
// 120 ticks around the time light up one after another (a comet with a bright head), a dot orbits once a minute,
// the rounds sit as arcs inside. Pauses dim the dial, breaks switch to the secondary accent.
function buildGraphit(c) {
  const { el, timeEl, labelWrap, subEl, dock, top } = c;
  const N = 120, CX = 220, CY = 220;
  const polar = (r, a) => [CX + r * Math.sin(a), CY - r * Math.cos(a)];
  const ticks = Array.from({ length: N }, (_, i) => {
    const a = (i / N) * Math.PI * 2;
    const major = i % 10 === 0;
    const [x1, y1] = polar(major ? 186 : 191, a); const [x2, y2] = polar(204, a);
    return svgEl('line', { x1: x1.toFixed(2), y1: y1.toFixed(2), x2: x2.toFixed(2), y2: y2.toFixed(2), class: major ? 'major' : '' });
  });
  const tickG = svgEl('g', { class: 'gd-ticks' }, ...ticks);
  const orbit = svgEl('g', { class: 'gd-orbit' },
    svgEl('circle', { cx: CX, cy: CY - 172, r: '3.2', class: 'gd-sat' }),
    svgEl('circle', { cx: CX, cy: CY, r: '172', class: 'gd-trail', pathLength: '360', 'stroke-dasharray': '34 326', transform: `rotate(-124 ${CX} ${CY})` }));
  const roundsG = svgEl('g', { class: 'gd-rounds' });
  const ring = svgEl('circle', { cx: CX, cy: CY, r: '172', class: 'gd-ring' });
  const inner = svgEl('circle', { cx: CX, cy: CY, r: '150', class: 'gd-inner' });
  const cross = svgEl('g', { class: 'gd-cross' }, ...[0, 90, 180, 270].map((deg) => {
    const a = (deg * Math.PI) / 180; const [x1, y1] = polar(140, a); const [x2, y2] = polar(146, a);
    return svgEl('line', { x1, y1, x2, y2 });
  }));
  const dial = svgEl('svg', { class: 'gd-svg', viewBox: '0 0 440 440', 'aria-hidden': 'true' }, ring, inner, cross, roundsG, orbit, tickG);
  const phaseLine = h('div', { class: 'gd-phase' });
  const wrap = h('div', { class: 'gd-dial' }, h('div', { class: 'gd-glow', 'aria-hidden': 'true' }), dial,
    h('div', { class: 'gd-in' }, phaseLine, timeEl, subEl));
  const pct = h('span', { class: 'gx-pct tnum' });
  const endAt = h('span', { class: 'gx-end tnum' });
  const corners = h('div', { class: 'gx-corners fx-chrome', 'aria-hidden': 'true' }, endAt, pct);
  el.append(h('div', { class: 'gd-grid', 'aria-hidden': 'true' }), top, h('div', { class: 'fx-center gd-center' }, labelWrap, wrap), corners, dock);

  let lit = -1; let roundsSig = '';
  function paintRounds(r) {
    const n = r?.mode === 'pomodoro' ? r.rounds : r ? 0 : timer.getPomodoro().rounds;
    const done = r ? (r.phase === 'long' && r.focusDone ? n : r.focusDone % Math.max(1, n)) : 0;
    const sig = `${n}|${done}|${r?.phase}`;
    if (sig === roundsSig) return;
    roundsSig = sig;
    const gap = 0.07; const R = 160;
    roundsG.replaceChildren(...Array.from({ length: n }, (_, i) => {
      const a0 = (i / n) * Math.PI * 2 + gap / 2; const a1 = ((i + 1) / n) * Math.PI * 2 - gap / 2;
      const [x0, y0] = polar(R, a0); const [x1, y1] = polar(R, a1);
      const large = a1 - a0 > Math.PI ? 1 : 0;
      const cls = i < done ? 'done' : i === done && r?.phase === 'focus' ? 'now' : '';
      return svgEl('path', { d: `M ${x0.toFixed(2)} ${y0.toFixed(2)} A ${R} ${R} 0 ${large} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`, class: cls });
    }));
  }
  let lastAngle = null;
  function syncOrbit(r) {
    // one revolution per minute: the angle follows the displayed seconds, CSS glides linearly between ticks
    const ms = r ? (r.mode === 'pomodoro' ? -r.leftMs : r.workMs) : 0;
    const angle = (ms / 1000) * 6;
    const jump = lastAngle === null || !r?.running || Math.abs(angle - lastAngle) > 12;
    orbit.style.transition = jump ? 'none' : 'transform 1s linear';
    orbit.style.transform = `rotate(${angle.toFixed(2)}deg)`;
    lastAngle = angle;
  }
  return {
    update({ r, text, progress, now }) {
      if (timeEl.dataset.text !== text) {
        timeEl.replaceChildren(...[...text].map((ch) => (ch === ':' ? h('span', { class: 'gx-colon' }, ':') : ch)));
        timeEl.dataset.text = text;
        timeEl.setAttribute('aria-label', text);
      }
      const next = Math.max(0, Math.min(N, Math.floor(progress * N + 1e-6)));
      if (next !== lit) {
        const grew = next === lit + 1;
        ticks.forEach((t, i) => {
          const on = i < next;
          t.classList.toggle('on', on);
          // comet: the last lit ticks fade in towards the head
          const d = next - 1 - i;
          t.style.setProperty('--tail', on && d < 10 ? String(1 - d / 10) : '0');
          t.classList.toggle('head', i === next - 1);
        });
        if (grew && next > 0 && !reduce()) { const t = ticks[next - 1]; t.classList.remove('pop'); void t.getBoundingClientRect(); t.classList.add('pop'); }
        if (lit > next && !reduce()) { el.classList.add('gd-reset'); setTimeout(() => el.classList.remove('gd-reset'), 900); }
        lit = next;
      }
      paintRounds(r);
      syncOrbit(r);
      phaseLine.textContent = !r ? 'Bereit' : r.mode === 'pomodoro' ? `${PHASE[r.phase]}, ${r.round}/${r.rounds}` : 'Timer';
      pct.textContent = r?.mode === 'pomodoro' ? `${Math.floor(progress * 100)} %` : '';
      endAt.textContent = r ? `Beginn ${hm(new Date(r.startedAt))}` : `Jetzt ${hm(new Date(now))}`;
    },
    phase() { roundsSig = ''; },
  };
}

// ================================================================= Aurora: the light is the timer
function buildAurora(c) {
  const { el, timeEl, labelWrap, subEl, dock, top } = c;
  const blobs = h('div', { class: 'ax-aurora', 'aria-hidden': 'true' }, h('i', { class: 'ax-b1' }), h('i', { class: 'ax-b2' }), h('i', { class: 'ax-b3' }), h('i', { class: 'ax-b4' }));
  const wave = (cls) => svgEl('svg', { class: `ax-wave ${cls}`, viewBox: '0 0 400 40', preserveAspectRatio: 'none', 'aria-hidden': 'true' },
    svgEl('path', { d: 'M0 20 C 50 4 50 4 100 20 S 150 36 200 20 S 250 4 300 20 S 350 36 400 20 V 40 H 0 Z' }),
    svgEl('path', { class: 'ax-edge', d: 'M0 20 C 50 4 50 4 100 20 S 150 36 200 20 S 250 4 300 20 S 350 36 400 20', fill: 'none' }));
  const liquid = h('div', { class: 'ax-liquid' }, h('div', { class: 'ax-waves' }, wave('w1'), wave('w2')), h('div', { class: 'ax-body' }));
  const phaseLine = h('div', { class: 'ax-phase tnum' });
  const orb = h('div', { class: 'ax-orb' },
    h('div', { class: 'ax-clip' }, liquid),
    h('div', { class: 'ax-shine', 'aria-hidden': 'true' }),
    h('div', { class: 'ax-in' }, phaseLine, timeEl, subEl));
  el.append(blobs, top, h('div', { class: 'fx-center ax-center' }, labelWrap, orb), dock);
  return {
    update({ r, text, progress }) {
      timeEl.textContent = text;
      // the orb empties over a Pomodoro phase; the free timer fills it once per hour
      const level = r?.mode === 'timer' ? progress : 1 - progress;
      el.style.setProperty('--ax-level', level.toFixed(4));
      phaseLine.textContent = !r ? 'Bereit' : r.mode === 'pomodoro' ? `${PHASE[r.phase]}, ${r.round} / ${r.rounds}` : 'Timer';
    },
  };
}

// ================================================================= Bento: tiles fold into one, the minutes are tiles too
function buildBento(c) {
  const { el, timeEl, labelHost, subEl, top, pauseChip, skipChip, noteChip, endChip, openNote, noiseMenu, switchEl } = c;
  const phasePill = h('span', { class: 'bx-pill' });
  const dots = h('span', { class: 'bx-dots', 'aria-hidden': 'true' });
  const bar = h('i');
  const cellsEl = h('div', { class: 'bx-cells', 'aria-hidden': 'true' });
  timeEl.classList.add('bx-time');
  const main = h('section', { class: 'bx-tile bx-main' },
    h('div', { class: 'bx-main-head' }, phasePill, dots),
    h('div', { class: 'bx-body' }, h('div', { class: 'bx-clock' }, timeEl, subEl), cellsEl),
    h('div', { class: 'bx-bar' }, bar),
    h('div', { class: 'bx-main-foot' }, h('div', { class: 'bx-actions fx-chrome' }, pauseChip, skipChip, endChip)));
  const task = h('section', { class: 'bx-tile bx-task' }, h('div', { class: 'bx-cap' }, 'Aufgabe'), labelHost);
  const noteLast = h('div', { class: 'bx-note-last' });
  const noteNum = h('span', { class: 'bx-num tnum' });
  const notes = h('button', { class: 'bx-tile bx-notes', type: 'button', onClick: () => openNote() },
    h('div', { class: 'bx-cap' }, 'Notizen', kbd('N')), h('div', { class: 'bx-note-row' }, noteNum, noteLast));
  const swNum = h('span', { class: 'bx-num tnum' });
  const sw = h('section', { class: 'bx-tile bx-sw' }, h('div', { class: 'bx-cap' }, 'Fensterwechsel'), swNum);
  const soundText = h('span', { class: 'bx-sound-text' });
  const sound = h('button', { class: 'bx-tile bx-sound', type: 'button', onClick: (e) => noiseMenu(e.currentTarget) }, h('div', { class: 'bx-cap' }, 'Geräusch', kbd('M')), h('div', { class: 'bx-sound-row' }, glyph('sound', 18), soundText));
  noteChip.remove();
  switchEl.classList.add('bx-hide');
  const grid = h('div', { class: 'bx-grid' }, main, task, notes, sw, sound);
  el.append(top, grid);
  const tiles = [main, task, notes, sw, sound];

  let cells = []; let cellsSig = ''; let doneN = -1; let totalMs = 0;
  function buildCells(n) {
    // an even block where possible (25 → 5 × 5, 50 → 10 × 5, 15 → 5 × 3), otherwise close to a square
    const root = Math.sqrt(n);
    let cols = n <= 6 ? n : 0;
    for (let c = Math.ceil(root); !cols && c <= Math.floor(root * 2.1); c++) if (n % c === 0) cols = c;
    if (!cols) cols = Math.ceil(root);
    cellsEl.style.setProperty('--cols', String(cols));
    cellsEl.style.setProperty('--rows', String(Math.ceil(n / cols)));
    cells = Array.from({ length: n }, (_, i) => h('i', { style: { '--i': String(i) } }, h('b')));
    cellsEl.replaceChildren(...cells);
    doneN = -1;
    if (!reduce()) cells.forEach((x, i) => x.animate([{ transform: 'scale(.4)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 420, delay: 120 + i * 12, easing: 'cubic-bezier(.2,.9,.3,1.2)', fill: 'backwards' }));
  }

  function fold() {
    if (reduce()) return;
    // start from an even 3 × 2 grid (the tiles of a dashboard) and spring into the focus layout
    const g = grid.getBoundingClientRect();
    const cols = g.width < 640 ? 2 : 3, rows = Math.ceil(tiles.length / cols), gap = 14;
    const cw = (g.width - gap * (cols - 1)) / cols, ch = Math.min((g.height - gap * (rows - 1)) / rows, cw * 0.8);
    tiles.forEach((t, i) => {
      const to = t.getBoundingClientRect();
      const fx = g.left + (i % cols) * (cw + gap), fy = g.top + Math.floor(i / cols) * (ch + gap);
      const kf = [{ transformOrigin: 'top left', transform: `translate(${fx - to.left}px, ${fy - to.top}px) scale(${cw / to.width}, ${ch / to.height})` }, { transformOrigin: 'top left', transform: 'none' }];
      springTo(t, kf, 'snappy', { delay: i * 34, fill: 'backwards' });
      t.firstElementChild?.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: 260, delay: 160 + i * 34, fill: 'backwards' });
    });
  }
  return {
    mounted() { requestAnimationFrame(fold); },
    update({ r, text, progress }) {
      if (timeEl.dataset.text !== text) { timeEl.textContent = text; timeEl.dataset.text = text; }
      bar.style.transform = `scaleX(${progress.toFixed(4)})`;
      phasePill.textContent = !r ? 'Bereit' : !r.running ? 'Pausiert' : r.mode === 'pomodoro' ? PHASE[r.phase] : 'Timer';
      const n = r?.rounds || timer.getPomodoro().rounds;
      const doneR = r ? (r.phase === 'long' && r.focusDone ? n : r.focusDone % n) : 0;
      if (dots.childElementCount !== n) dots.replaceChildren(...Array.from({ length: n }, () => h('i')));
      [...dots.children].forEach((d, i) => { d.className = i < doneR ? 'done' : i === doneR && r?.phase === 'focus' ? 'now' : ''; });
      dots.hidden = r?.mode === 'timer';

      // one tile per minute of the phase (the free timer: one per minute of the hour)
      if (!r) totalMs = timer.getPomodoro().focusMin * 60000;
      else if (r.mode === 'timer') totalMs = 3600000;
      else if (progress < 0.995) totalMs = r.leftMs / Math.max(0.005, 1 - progress);
      const count = Math.max(1, Math.min(90, Math.round(totalMs / 60000)));
      const sig = `${r?.mode}|${r?.phase}|${count}`;
      if (sig !== cellsSig) { cellsSig = sig; buildCells(count); }
      const exact = progress * count;
      const full = Math.min(count, Math.floor(exact + 1e-6));
      cells.forEach((x, i) => {
        x.className = i < full ? 'done' : i === full ? 'now' : '';
        x.firstChild.style.transform = `scaleY(${i < full ? 1 : i === full ? (exact - full).toFixed(4) : 0})`;
      });
      if (doneN >= 0 && full === doneN + 1 && cells[full - 1] && !reduce()) springTo(cells[full - 1], [{ transform: 'scale(.78)' }, { transform: 'none' }], 'celebrate');
      doneN = full;
    },
    notes(list) {
      noteNum.textContent = String(list.length);
      noteLast.textContent = list.length ? list[list.length - 1].text : 'Gedanken parken';
      notes.classList.toggle('is-empty', !list.length);
    },
    noteOrigin() { return notes.getBoundingClientRect(); },
    sheetRect() {
      // the notes tile is pulled open over the whole side column (wide screens)
      if (window.matchMedia('(max-width: 760px)').matches) return null;
      const a = task.getBoundingClientRect(), b = sound.getBoundingClientRect(), o = el.getBoundingClientRect();
      return { left: a.left - o.left, top: a.top - o.top, width: a.width, height: b.bottom - a.top };
    },
    switches(n, bump) {
      swNum.textContent = String(n);
      if (bump && !reduce()) springTo(swNum, [{ transform: 'scale(1.25)' }, { transform: 'none' }], 'celebrate');
    },
    sound(p) { soundText.textContent = noiseText(p); sound.classList.toggle('on', p.kind !== 'off'); },
    phase() { if (!reduce()) springTo(main, [{ transform: 'scale(.97)' }, { transform: 'none' }], 'celebrate'); },
  };
}
