// The running study timer of this device. Lives in localStorage (not in the synced data), so it survives
// tab changes and restarts; only the finished session is saved to the store.
import { DEFAULT_POMODORO, normPomodoro, startTimer, advance, pauseTimer, resumeTimer, skipPhase, readTimer, appendNote, SWITCHES_MAX } from './study.js';

const TIMER_KEY = 'studyless.timer';
const CONFIG_KEY = 'studyless.pomodoro';
const subs = new Set();
let timer = null;
let interval = null;
let loaded = false;

const read = (key) => { try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; } };
const write = (key, value) => { try { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode: timer lasts until reload */ } };

function load() {
  if (loaded) return;
  loaded = true;
  const stored = read(TIMER_KEY);
  if (stored && Number.isFinite(stored.startedAt) && Number.isFinite(stored.since)) timer = { ...stored, config: normPomodoro(stored.config) };
  schedule();
}
function persist() { write(TIMER_KEY, timer); schedule(); emit(); }
function emit() { for (const fn of [...subs]) { try { fn(); } catch (e) { console.error(e); } } }
function schedule() {
  const need = !!timer?.running;
  if (need && !interval) interval = setInterval(tick, 1000);
  if (!need && interval) { clearInterval(interval); interval = null; }
}

/** Once a second while running: cross Pomodoro phase boundaries, announce them, repaint listeners. */
function tick() {
  if (!timer) return;
  const { timer: next, events } = advance(timer, Date.now());
  if (events.length) {
    timer = next;
    write(TIMER_KEY, timer);
    schedule();
    announce(events.at(-1).phase);
  }
  emit();
}

const PHASE_TEXT = { focus: 'Pause vorbei – weiter geht’s', break: 'Fokus geschafft – kurze Pause', long: 'Runde geschafft – lange Pause' };
function announce(phase) {
  chime(phase === 'focus' ? 660 : 520);
  try {
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted' && document.hidden) new Notification('Studyless', { body: PHASE_TEXT[phase], silent: true });
  } catch { /* notifications are optional */ }
}
let audio = null;
function chime(freq) {
  try {
    audio ||= new (window.AudioContext || window.webkitAudioContext)();
    const t0 = audio.currentTime;
    [freq, freq * 1.5].forEach((f, i) => {
      const osc = audio.createOscillator(), gain = audio.createGain();
      osc.type = 'sine'; osc.frequency.value = f;
      gain.gain.setValueAtTime(0.0001, t0 + i * 0.16);
      gain.gain.exponentialRampToValueAtTime(0.16, t0 + i * 0.16 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + i * 0.16 + 0.5);
      osc.connect(gain).connect(audio.destination);
      osc.start(t0 + i * 0.16); osc.stop(t0 + i * 0.16 + 0.55);
    });
  } catch { /* no audio device */ }
}

export function onTimer(fn) { load(); subs.add(fn); return () => subs.delete(fn); }
export function getTimer() { load(); return timer; }
/** Current reading (time worked, phase, remaining) or null when no timer is active. */
export function reading(now = Date.now()) { load(); return timer ? { ...readTimer(timer, now), meta: timer.meta || {}, startedAt: timer.startedAt } : null; }
export const phaseText = (phase) => PHASE_TEXT[phase];

export function getPomodoro() { return normPomodoro(read(CONFIG_KEY) || DEFAULT_POMODORO); }
export function setPomodoro(config) { const clean = normPomodoro(config); write(CONFIG_KEY, clean); emit(); return clean; }

/** meta: { title, notes, examId } – what the session is about; editable while the timer runs. */
export function start(mode, meta = {}) {
  load();
  timer = { ...startTimer({ mode, config: getPomodoro(), now: Date.now() }), meta };
  if (mode === 'pomodoro' && typeof Notification !== 'undefined' && Notification.permission === 'default') {
    try { Notification.requestPermission(); } catch { /* optional */ }
  }
  persist();
}
export function setMeta(patch) { if (!timer) return; timer = { ...timer, meta: { ...timer.meta, ...patch } }; write(TIMER_KEY, timer); }
/** Focus mode: append a time-stamped quick note to the running session (meta.focusNote). Returns the whole note. */
export function addNote(text, at = Date.now()) {
  if (!timer) return '';
  const focusNote = appendNote(timer.meta?.focusNote, text, at);
  setMeta({ focusNote });
  return focusNote;
}
/** Focus mode: window switches counted so far (meta.switches). */
export function setSwitches(n) { if (timer) setMeta({ switches: Math.max(0, Math.min(SWITCHES_MAX, Math.round(n) || 0)) }); }
export function pause() { if (!timer) return; timer = { ...pauseTimer(timer, Date.now()), meta: timer.meta }; persist(); }
export function resume() { if (!timer) return; timer = { ...resumeTimer(timer, Date.now()), meta: timer.meta }; persist(); }
export function skip() { if (!timer) return; timer = { ...skipPhase(timer, Date.now()), meta: timer.meta }; persist(); }

/** Stop counting and return what was tracked. The timer stays (paused) until save or discard clears it. */
export function finish() {
  if (!timer) return null;
  pause();
  const r = readTimer(timer, Date.now());
  return { startedAt: timer.startedAt, endedAt: Date.now(), seconds: Math.round(r.workMs / 1000), mode: timer.mode, meta: timer.meta || {} };
}
export function clear() { timer = null; persist(); }
