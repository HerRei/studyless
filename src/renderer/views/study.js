// "Lernzeit" — track study time independent of cards: stopwatch or Pomodoro, label what was learned and browse
// the history. Totals also feed the Statistik tab.
// The running timer can be shown full window as the focus mode (views/focus.js): same timer, another view.
// Entry points for other modules: startTimer(mode, meta), enterFocus(), openFinish().
import * as store from '../lib/store.js';
import { h } from '../lib/render.js';
import { getLang } from '../lib/i18n.js';
import * as timer from '../lib/timer.js';
import { clock, duration, doneSessions, parseNotes, DEFAULT_POMODORO } from '../lib/study.js';
import { sharedElement } from '../lib/motion.js';
import { icon, pageHead, segmented, select, field, openDialog, confirmDialog, toast, emptyState, dot, nav, kbd, statStrip } from './ui.js';
import { upcomingExams, examName } from './calc.js';

const MODES = [{ value: 'timer', label: 'Timer' }, { value: 'pomodoro', label: 'Pomodoro' }];
const PHASE_LABEL = { focus: 'Fokus', break: 'Pause', long: 'Lange Pause' };
const HISTORY_LIMIT = 40;
export const FOCUS_TIME = 'focus-time';

// Kept across re-renders (the app re-mounts views on every store change).
const state = { mode: 'timer', title: '', examId: null, settingsOpen: false, morph: false };

const pad = (n) => String(n).padStart(2, '0');
const locale = () => (getLang() === 'en' ? 'en-GB' : 'de-CH');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const hm = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const hours = (sec) => { const m = Math.round(sec / 60); return `${Math.floor(m / 60)}:${pad(m % 60)}`; };
const dayLabel = (d, now = new Date()) => {
  const diff = Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()) - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 86400000);
  if (diff === 0) return 'Heute';
  if (diff === 1) return 'Gestern';
  if (diff === -1) return 'Morgen';
  return new Intl.DateTimeFormat(locale(), { weekday: 'short', day: 'numeric', month: 'short' }).format(d);
};
/** Clock text with the colons in their own span (Graphit tightens the monospaced colon). */
function setClock(el, text) {
  if (el.dataset.text === text) return;
  el.dataset.text = text;
  el.setAttribute('aria-label', text);
  el.replaceChildren(...text.split(/(:)/).filter(Boolean).map((part) => (part === ':' ? h('span', { class: 'lz-colon', 'aria-hidden': 'true' }, ':') : part)));
}
const at = (dateStr, timeStr) => { const [y, m, d] = dateStr.split('-').map(Number); const [hh, mm] = timeStr.split(':').map(Number); return new Date(y, m - 1, d, hh, mm); };

/** Exams a session can be assigned to: upcoming ones only. An exam that has passed stays listed only where it is already assigned (keepId). */
function examOptions(data, keepId = null) {
  const exams = upcomingExams(data);
  const kept = keepId && !exams.some((e) => e.id === keepId) ? data.exams.find((e) => e.id === keepId) : null;
  return [{ value: '', label: 'Keine Prüfung' }, ...[...(kept ? [kept] : []), ...exams].map((e) => ({ value: e.id, label: examName(e), color: e.color }))];
}
const examOf = (data, id) => (id ? data.exams.find((e) => e.id === id) : null);
const examChip = (data, id) => { const e = examOf(data, id); return e ? h('span', { class: 'lz-exam' }, dot(e.color), h('span', { class: 'ellip' }, examName(e))) : null; };
const switchesText = (n) => `${n} Fensterwechsel`;

/** Enter a past session by hand, or edit one from the history. */
function sessionDialog({ session = null } = {}) {
  const data = store.getData();
  const now = new Date();
  const startDefault = session ? new Date(session.start) : new Date(now.getTime() - 60 * 60000);
  const minutesDefault = session ? Math.max(1, Math.round(session.seconds / 60)) : 60;

  const title = h('input', { class: 'input', type: 'text', maxlength: '240', value: session?.title ?? '', placeholder: 'z. B. Analysis, Kapitel 4', 'aria-label': 'Titel' });
  const exam = select({ options: examOptions(data, session?.examId), value: session?.examId ?? '', ariaLabel: 'Prüfung' });
  const date = h('input', { class: 'input', type: 'date', value: ymd(startDefault), 'aria-label': 'Datum' });
  const time = h('input', { class: 'input', type: 'time', value: hm(startDefault), 'aria-label': 'Beginn' });
  const minutes = h('input', { class: 'input', type: 'number', min: '1', max: '1440', step: '5', value: String(minutesDefault), 'aria-label': 'Dauer in Minuten' });
  const notes = h('textarea', { class: 'input lz-textarea', rows: 4, maxlength: '4000', 'aria-label': 'Was du gelernt hast' });
  notes.value = session?.notes ?? '';
  // focus mode data of a finished session: notes stay editable, the switch count is shown
  const hasFocus = session && (session.focusNote || session.switches);
  const focusNote = hasFocus ? h('textarea', { class: 'input lz-textarea mono', rows: 4, maxlength: '4000', 'aria-label': 'Notizen aus dem Fokusmodus' }) : null;
  if (focusNote) focusNote.value = session.focusNote || '';
  const err = h('div', { class: 'small lz-err', role: 'alert' });
  let dlg;

  const save = () => {
    const mins = Math.round(Number(minutes.value));
    if (!date.value || !time.value) { err.textContent = 'Datum und Beginn fehlen.'; return; }
    if (!(mins >= 1 && mins <= 1440)) { err.textContent = 'Dauer: 1 bis 1440 Minuten.'; minutes.classList.add('invalid'); return; }
    const start = at(date.value, time.value);
    const fields = {
      title: title.value, notes: notes.value, examId: exam.value || null, status: 'done',
      start, end: new Date(start.getTime() + mins * 60000), seconds: mins * 60, mode: session?.mode || 'manual',
    };
    if (focusNote) fields.focusNote = focusNote.value;
    try {
      if (session) store.updateStudySession(session.id, fields); else store.addStudySession(fields);
    } catch (e) { err.textContent = e.message; return; }
    dlg.close();
    toast(session ? 'Session gespeichert' : 'Session eingetragen');
  };
  const remove = async () => {
    const ok = await confirmDialog({ title: 'Session löschen?', message: 'Die Session wird aus dem Verlauf gelöscht.', confirmLabel: 'Löschen', danger: true });
    if (!ok) return;
    store.deleteStudySession(session.id);
    dlg.close();
  };

  dlg = openDialog({
    title: session ? 'Session bearbeiten' : 'Session nachtragen',
    subtitle: session?.switches ? switchesText(session.switches) : '',
    width: 520,
    body: h('div', { class: 'lz-form' },
      field('Titel', title),
      field('Prüfung', exam.el),
      h('div', { class: 'lz-form-row' }, field('Datum', date), field('Beginn', time), field('Dauer (Min.)', minutes)),
      field('Was hast du gelernt?', notes),
      focusNote ? field('Notizen aus dem Fokusmodus', focusNote, { hint: session.switches ? switchesText(session.switches) : '' }) : null,
      err),
    footer: [
      session ? h('button', { class: 'btn ghost danger', type: 'button', onClick: remove }, 'Löschen') : null,
      h('span', { class: 'spacer' }),
      h('button', { class: 'btn', type: 'button', onClick: () => dlg.close() }, 'Abbrechen'),
      h('button', { class: 'btn primary', type: 'button', onClick: save }, session ? 'Speichern' : 'Eintragen'),
    ],
    focus: 'input',
  });
  return dlg;
}

/** After "Beenden": name the session, say what was learned, adjust the time if the timer ran too long. */
function finishDialog(result) {
  const data = store.getData();
  const title = h('input', { class: 'input', type: 'text', maxlength: '240', value: result.meta.title || '', placeholder: 'z. B. Analysis, Kapitel 4', 'aria-label': 'Titel' });
  const exam = select({ options: examOptions(data, result.meta.examId), value: result.meta.examId || '', ariaLabel: 'Prüfung' });
  const minutes = h('input', { class: 'input', type: 'number', min: '0', max: '1440', value: String(Math.max(0, Math.round(result.seconds / 60))), 'aria-label': 'Dauer in Minuten' });
  const notes = h('textarea', { class: 'input lz-textarea', rows: 4, maxlength: '4000', 'aria-label': 'Was du gelernt hast' });
  notes.value = result.meta.notes || '';
  const switches = Number(result.meta.switches) || 0;
  const hasFocus = !!(result.meta.focusNote || result.meta.focus);
  const focusNote = hasFocus ? h('textarea', { class: 'input lz-textarea mono', rows: 4, maxlength: '4000', 'aria-label': 'Notizen aus dem Fokusmodus' }) : null;
  if (focusNote) focusNote.value = result.meta.focusNote || '';
  const err = h('div', { class: 'small lz-err', role: 'alert' });
  let dlg;

  const save = () => {
    const mins = Math.round(Number(minutes.value));
    if (!(mins >= 0 && mins <= 1440)) { err.textContent = 'Dauer: 0 bis 1440 Minuten.'; return; }
    // Keep the tracked seconds unless the minutes were edited.
    const seconds = mins === Math.round(result.seconds / 60) ? Math.min(86400, result.seconds) : mins * 60;
    const fields = {
      title: title.value, notes: notes.value, examId: exam.value || null, status: 'done',
      start: new Date(result.startedAt), end: new Date(Math.max(result.endedAt, result.startedAt + seconds * 1000)), seconds, mode: result.mode,
    };
    if (focusNote) fields.focusNote = focusNote.value;
    if (hasFocus || switches) fields.switches = switches;
    try {
      store.addStudySession(fields);
    } catch (e) { err.textContent = e.message; return; }
    state.title = ''; state.examId = null;
    timer.clear();
    dlg.close();
    toast(`Session gespeichert, ${duration(seconds)}`);
  };

  dlg = openDialog({
    title: 'Session abschliessen',
    subtitle: [`${duration(result.seconds)} gelernt`, hasFocus ? switchesText(switches) : ''].filter(Boolean).join(', '),
    width: 520,
    body: h('div', { class: 'lz-form' },
      field('Titel', title),
      h('div', { class: 'lz-form-row two' }, field('Prüfung', exam.el), field('Dauer (Min.)', minutes)),
      field('Was hast du gelernt?', notes),
      focusNote ? field('Notizen aus dem Fokusmodus', focusNote) : null,
      err),
    footer: [
      h('span', { class: 'spacer' }),
      h('button', { class: 'btn', type: 'button', onClick: () => { dlg.close(); timer.resume(); } }, 'Weiterlernen'),
      h('button', { class: 'btn primary', type: 'button', onClick: save }, 'Speichern'),
    ],
    focus: 'textarea',
  });
  return dlg;
}

// ---------------------------------------------------------------- entry points
/** Start the timer ('timer' | 'pomodoro'). meta: { title, examId, notes }. false when a timer already runs. */
export function startTimer(mode = 'pomodoro', meta = {}) {
  if (timer.getTimer()) { toast('Es läuft bereits ein Timer.'); return false; }
  timer.start(mode === 'timer' ? 'timer' : 'pomodoro', { title: '', examId: null, notes: '', ...meta });
  return true;
}

/** Stop counting and open the save dialog (also used by the focus mode). */
export function openFinish() { const result = timer.finish(); return result ? finishDialog(result) : null; }

/** Show the timer full window; the clock morphs into the large focus time (view transition). */
export async function enterFocus(fromEl = document.querySelector('.lz-clock'), params = {}) {
  // the focus route is loaded lazily: load it first so its time exists in the new snapshot of the view transition
  try { await import('./focus.js'); } catch { /* the route shows its own fallback */ }
  if (fromEl?.isConnected) sharedElement(fromEl, FOCUS_TIME);
  nav.go('focus', params);
}
/** Called by the focus mode before it navigates back, so the large time morphs into the Lernzeit clock. */
export function expectFocusReturn() { state.morph = true; }

// ---------------------------------------------------------------- view
export function mount(params = {}) {
  const data = store.getData();
  const now = new Date();
  const done = doneSessions(data.studysessions).sort((a, b) => Date.parse(b.start) - Date.parse(a.start));

  // a new timer cannot be started for an exam that has passed
  if (state.examId && !upcomingExams(data).some((e) => e.id === state.examId)) state.examId = null;
  if (params.examId && !timer.getTimer() && params._fresh !== false && upcomingExams(data).some((e) => e.id === params.examId)) state.examId = params.examId;

  const todayKey = ymd(now);
  const weekStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7));
  const secondsToday = done.filter((s) => ymd(new Date(s.start)) === todayKey).reduce((sum, s) => sum + s.seconds, 0);
  const week = done.filter((s) => new Date(s.start) >= weekStart);
  const secondsWeek = week.reduce((sum, s) => sum + s.seconds, 0);

  const head = pageHead({
    eyebrow: new Intl.DateTimeFormat(locale(), { weekday: 'long', day: 'numeric', month: 'long' }).format(now),
    title: 'Lernzeit',
    actions: [
      h('button', { class: 'btn', type: 'button', onClick: () => sessionDialog() }, icon('plus', 14), 'Nachtragen'),
    ],
  });

  const strip = statStrip([
    { label: 'Heute', value: hours(secondsToday), unit: 'h' },
    { label: 'Diese Woche', value: hours(secondsWeek), unit: 'h' },
    { label: 'Sessions', value: week.length, unit: 'diese Woche', count: week.length },
  ]);

  // ------------------------------------------------------------------ timer card
  const card = h('section', { class: 'lz-timer', 'aria-label': 'Timer' });
  let clockEl = null; let subEl = null; let barEl = null; let signature = '';

  const metaFields = (meta, onChange, keepExam = false) => {
    const title = h('input', { class: 'input lz-title', type: 'text', maxlength: '240', value: meta.title || '', placeholder: 'Woran arbeitest du?', 'aria-label': 'Woran arbeitest du?' });
    title.addEventListener('input', () => onChange({ title: title.value }));
    const exam = select({ options: examOptions(data, keepExam ? meta.examId : null), value: meta.examId || '', ariaLabel: 'Prüfung', onChange: (v) => onChange({ examId: v || null }) });
    return h('div', { class: 'lz-meta' }, title, exam.el);
  };

  const pomodoroSettings = () => {
    const cfg = timer.getPomodoro();
    const num = (key, label, max) => {
      const input = h('input', { class: 'input sm', type: 'number', min: '1', max: String(max), value: String(cfg[key]), 'aria-label': label });
      input.addEventListener('change', () => { timer.setPomodoro({ ...timer.getPomodoro(), [key]: Number(input.value) }); paintCard(true); });
      return h('label', { class: 'lz-set' }, h('span', null, label), input);
    };
    const auto = h('input', { type: 'checkbox', checked: cfg.auto });
    auto.addEventListener('change', () => { timer.setPomodoro({ ...timer.getPomodoro(), auto: auto.checked }); });
    return h('div', { class: 'lz-settings' },
      h('div', { class: 'lz-settings-row' },
        num('focusMin', 'Fokus', 180), num('breakMin', 'Pause', 60), num('longBreakMin', 'Lange Pause', 120), num('rounds', 'Runden', 12)),
      h('div', { class: 'lz-settings-foot' },
        h('label', { class: 'lz-check' }, auto, h('span', null, 'Phasen automatisch starten')),
        h('button', { class: 'btn sm ghost', type: 'button', onClick: () => { timer.setPomodoro(DEFAULT_POMODORO); paintCard(true); } }, 'Zurücksetzen')));
  };

  const roundDots = (r) => h('span', { class: 'lz-rounds', 'aria-label': `Runde ${r.round} von ${r.rounds}` },
    Array.from({ length: r.rounds }, (_, i) => h('i', { class: i < r.focusDone % r.rounds || (r.focusDone && r.focusDone % r.rounds === 0 && r.phase === 'long') ? 'done' : i === r.round - 1 && r.phase === 'focus' ? 'now' : '' })));
  const focusBtn = (onClick) => h('button', { class: 'btn ghost lz-focus-btn', type: 'button', title: 'Fokusmodus', onClick }, icon('focus', 14), 'Fokus', kbd('F'));

  function paintCard(force = false) {
    const r = timer.reading();
    const sig = r ? `${r.mode}|${r.running}|${r.phase}|${r.waiting}` : `idle|${state.mode}|${state.settingsOpen}`;
    if (!force && sig === signature) { updateClock(r); return; }
    signature = sig;
    clockEl = h('div', { class: 'lz-clock tnum' });
    subEl = h('div', { class: 'lz-sub' });
    barEl = null;

    if (!r) {
      const cfg = timer.getPomodoro();
      const pomodoro = state.mode === 'pomodoro';
      clockEl.textContent = pomodoro ? clock(cfg.focusMin * 60000) : '00:00';
      subEl.textContent = pomodoro
        ? `${cfg.rounds} Runden, ${cfg.breakMin} Min. Pause, ${cfg.longBreakMin} Min. lange Pause`
        : 'Stoppuhr, ohne Pausen';
      card.className = 'lz-timer idle';
      card.dataset.phase = 'focus';
      const begin = () => startTimer(state.mode, { title: state.title, examId: state.examId });
      card.replaceChildren(...[
        h('div', { class: 'lz-top' },
          segmented(MODES, state.mode, (mode) => { state.mode = mode; state.settingsOpen = false; paintCard(true); }),
          pomodoro ? h('button', { class: `btn sm ghost ${state.settingsOpen ? 'on' : ''}`, type: 'button', 'aria-expanded': String(state.settingsOpen), onClick: () => { state.settingsOpen = !state.settingsOpen; paintCard(true); } }, icon('settings', 14), 'Zeiten') : null),
        h('div', { class: 'lz-face' }, clockEl, subEl),
        pomodoro && state.settingsOpen ? pomodoroSettings() : null,
        metaFields({ title: state.title, examId: state.examId }, (patch) => Object.assign(state, patch)),
        h('div', { class: 'lz-actions' },
          focusBtn(() => { if (begin()) enterFocus(clockEl); }),
          h('span', { class: 'spacer' }),
          h('button', { class: 'btn primary lz-start', type: 'button', onClick: begin }, icon('play', 14), 'Starten')),
      ].filter(Boolean));
      setClock(clockEl, clockEl.textContent);
      applyMorph();
      return;
    }

    const pomodoro = r.mode === 'pomodoro';
    card.className = `lz-timer active ${r.running ? 'running' : 'paused'}`;
    card.dataset.phase = pomodoro ? r.phase : 'focus';
    const face = h('div', { class: 'lz-face' }, clockEl, subEl);
    if (pomodoro) {
      barEl = h('i');
      face.append(h('div', { class: 'lz-progress' }, h('span', { class: 'lz-bar' }, barEl), roundDots(r)));
    }
    card.replaceChildren(
      h('div', { class: 'lz-top' },
        h('span', { class: 'lz-live' }, h('i'), r.running ? (pomodoro ? `${PHASE_LABEL[r.phase]}, Runde ${r.round} / ${r.rounds}` : 'Timer läuft') : r.waiting ? timer.phaseText(r.phase) : 'Pausiert'),
        h('span', { class: 'lz-begin tnum' }, `Beginn ${hm(new Date(r.startedAt))}`),
        focusBtn(() => enterFocus(clockEl))),
      face,
      metaFields(r.meta, (patch) => timer.setMeta(patch), true),
      h('div', { class: 'lz-actions' },
        r.running
          ? h('button', { class: 'btn', type: 'button', onClick: () => timer.pause() }, icon('pause', 14), 'Pause')
          : h('button', { class: 'btn', type: 'button', onClick: () => timer.resume() }, icon('play', 14), r.waiting ? (r.phase === 'focus' ? 'Fokus starten' : 'Pause starten') : 'Fortsetzen'),
        pomodoro ? h('button', { class: 'btn ghost', type: 'button', onClick: () => timer.skip() }, r.phase === 'focus' ? 'Zur Pause' : 'Pause überspringen') : null,
        h('span', { class: 'spacer' }),
        h('button', { class: 'btn ghost danger', type: 'button', onClick: async () => {
          if (await confirmDialog({ title: 'Timer verwerfen?', message: 'Die bisher gemessene Zeit wird nicht gespeichert.', confirmLabel: 'Verwerfen', danger: true })) timer.clear();
        } }, 'Verwerfen'),
        h('button', { class: 'btn primary', type: 'button', onClick: () => openFinish() }, icon('check', 14), 'Beenden')));
    updateClock(r);
    applyMorph();
  }

  function applyMorph() {
    if (!state.morph || !clockEl) return;
    state.morph = false;
    sharedElement(clockEl, FOCUS_TIME);
    const el = clockEl;
    setTimeout(() => sharedElement(el, null), 900);
  }

  function updateClock(r) {
    if (!r || !clockEl) return;
    if (r.mode === 'pomodoro') {
      setClock(clockEl, clock(r.leftMs));
      subEl.textContent = `Gelernt ${clock(r.workMs)}`;
      if (barEl) barEl.style.transform = `scaleX(${Math.min(1, Math.max(0, r.progress))})`;
    } else {
      setClock(clockEl, clock(r.workMs));
      subEl.textContent = r.running ? 'Lernzeit' : 'Pausiert';
    }
  }

  paintCard(true);
  const off = timer.onTimer(() => paintCard());

  // ------------------------------------------------------------------ history
  const groups = new Map();
  for (const s of done.slice(0, HISTORY_LIMIT)) {
    const key = ymd(new Date(s.start));
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(s);
  }
  const historyPanel = h('section', { class: 'panel lz-panel' },
    h('div', { class: 'panel-head' }, h('h2', null, 'Verlauf'), h('button', { class: 'btn sm ghost', type: 'button', onClick: () => nav.go('stats') }, icon('chart', 13), 'Statistik')),
    done.length
      ? h('div', { class: 'lz-list' }, [...groups.entries()].map(([key, list]) => [
        h('div', { class: 'lz-day' }, h('span', null, dayLabel(new Date(list[0].start), now)), h('span', { class: 'tnum' }, duration(done.filter((s) => ymd(new Date(s.start)) === key).reduce((sum, s) => sum + s.seconds, 0)))),
        list.map((s) => h('div', { class: 'lz-row' },
          h('button', { class: 'lz-row-main', type: 'button', onClick: () => sessionDialog({ session: s }) },
            h('span', { class: 'lz-when' }, h('span', { class: 'tnum' }, `${hm(new Date(s.start))}–${hm(new Date(s.end))}`), s.mode === 'pomodoro' ? h('span', { class: 'lz-tag' }, 'Pomodoro') : null),
            h('span', { class: 'lz-what' },
              h('span', { class: 'lz-name-line' }, h('span', { class: 'lz-name ellip' }, s.title || 'Ohne Titel')),
              h('span', { class: 'lz-sub-line' }, examChip(data, s.examId),
                s.focusNote ? h('span', { class: 'lz-mark', title: 'Notizen aus dem Fokusmodus' }, icon('edit', 11), parseNotes(s.focusNote).length) : null,
                s.switches ? h('span', { class: 'lz-mark tnum', title: switchesText(s.switches) }, icon('repeat', 11), s.switches) : null,
                s.notes ? h('span', { class: 'lz-note ellip' }, s.notes) : null)),
            h('span', { class: 'lz-dur tnum' }, duration(s.seconds))))),
      ]))
      : emptyState({ iconName: 'timer', title: 'Noch keine Lernzeit', text: 'Starte den Timer oder trage eine Session nach.' }));

  const el = h('div', { class: 'page lz-page' }, head, card, strip, historyPanel);
  return {
    el,
    destroy: off,
    onKey(e) {
      if (e.ctrlKey || e.metaKey || e.altKey) return false;
      if (e.key === 'f' || e.key === 'F') {
        if (!timer.getTimer() && !startTimer(state.mode, { title: state.title, examId: state.examId })) return true;
        enterFocus(clockEl);
        return true;
      }
      return false;
    },
  };
}
