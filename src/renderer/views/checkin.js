// "Check-in" — the daily check-in as a guided flow (one question at a time) plus its own statistics:
// day, week and month scores, history chart, answer averages. Statistics live only in this tab.
// Factors are neither shown nor recorded any more;
// old factor data stays in the entry and is carried along on every save.
import * as store from '../lib/store.js';
import { h } from '../lib/render.js';
import { getLang } from '../lib/i18n.js';
import { countUp, transition, sharedElement } from '../lib/motion.js';
import { icon, pageHead, segmented, confirmDialog, toast, emptyState } from './ui.js';
import { bars, ring } from './charts.js';
import {
  SCALES, byDate, entryForDate, score, scoreWord, period, series, streak, averages, checkinFields,
  addDays, addMonths, monthEnd, weekStart, weekdayOf, localIso, diffDays,
} from '../lib/checkin.js';

const STEPS = [
  { type: 'scale', key: 'mood' },
  { type: 'scale', key: 'energy' },
  { type: 'scale', key: 'tension' },
  { type: 'sleep' },
  { type: 'note' },
];
const ADVANCE_MS = 280;   // pause after picking an answer, so the choice is seen before the next question slides in
const DEFAULT_SLEEP = 7.5;
const UNITS = [{ value: 'day', label: 'Tag' }, { value: 'week', label: 'Woche' }, { value: 'month', label: 'Monat' }];
const WEEKDAYS = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];

// Kept across re-renders (the app re-mounts views on every store change).
const state = { tab: 'checkin', date: null, draft: null, step: 0, unit: 'day', enter: 0, celebrate: false, sealed: null };
/** The mounted instance's repaint (the app re-mounts this view on store changes; async work must reach the live one). */
let live = null;
const DRAFT_KEY = 'studyless.checkinDraft';
const readLocalDraft = () => { try { const v = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null'); return v && v.draft && /^\d{4}-\d{2}-\d{2}$/.test(v.date) ? v : null; } catch { return null; } };
const writeLocalDraft = () => { if (!state.draft || state.sealed === state.date) return; try { localStorage.setItem(DRAFT_KEY, JSON.stringify({ date: state.date, step: state.step, draft: state.draft })); } catch { /* storage unavailable */ } };
const clearLocalDraft = () => { try { localStorage.removeItem(DRAFT_KEY); } catch { /* storage unavailable */ } };

const locale = () => (getLang() === 'en' ? 'en-GB' : 'de-CH');
const fmt = (iso, options) => new Intl.DateTimeFormat(locale(), { timeZone: 'UTC', ...options }).format(new Date(`${iso}T00:00:00Z`));
const longDate = (iso) => fmt(iso, { weekday: 'long', day: 'numeric', month: 'long' });
const shortDate = (iso) => fmt(iso, { day: 'numeric', month: 'short' });
const hours = (v) => `${new Intl.NumberFormat('de-CH', { maximumFractionDigits: 2 }).format(v)} h`;
const one = (v) => new Intl.NumberFormat('de-CH', { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(v);
const signed = (v) => `${v > 0 ? '+' : v < 0 ? '−' : '±'}${Math.abs(v)}`;

function isoWeek(iso) {
  const thursday = addDays(weekStart(iso), 3);
  return Math.floor(diffDays(`${thursday.slice(0, 4)}-01-01`, thursday) / 7) + 1;
}

function relativeDay(date, today) {
  if (date === today) return 'Heute';
  if (date === addDays(today, -1)) return 'Gestern';
  return fmt(date, { weekday: 'long' });
}

const emptyDraft = () => ({ mood: null, energy: null, tension: null, sleepHours: null, sleepQuality: null, note: '' });
const draftFrom = (entry) => ({
  mood: entry.mood, energy: entry.energy, tension: entry.tension,
  sleepHours: entry.sleepHours ?? null, sleepQuality: entry.sleepQuality ?? null, note: entry.note || '',
});

export function mount(params = {}) {
  const today = localIso();
  if (params.focus && /^\d{4}-\d{2}-\d{2}$/.test(params.focus) && params.focus <= today) {
    state.date = params.focus; state.tab = 'checkin'; state.draft = null; state.step = 0;
  }
  if (!state.date || state.date > today) state.date = today;
  // resume a check-in that was cut off (window closed, reload): the answers so far are kept per device
  if (!state.draft && state.sealed !== state.date) {
    const saved = readLocalDraft();
    if (saved && saved.date === state.date && saved.date === today) { state.draft = { ...emptyDraft(), ...saved.draft }; state.step = Math.min(Math.max(0, saved.step | 0), STEPS.length - 1); }
    else if (saved && saved.date !== today) clearLocalDraft();
  }

  const root = h('div', { class: 'page ci-page' });
  const view = { el: root, onKey: null };
  let advanceTimer = null;

  const paint = () => {
    clearTimeout(advanceTimer);
    const data = store.getData();
    const map = byDate(data.checkins);
    const run = streak(map, today);
    const tabs = segmented([{ value: 'checkin', label: 'Check-in' }, { value: 'history', label: 'Verlauf' }], state.tab, (tab) => { state.tab = tab; paint(); });
    const head = pageHead({
      eyebrow: state.tab === 'checkin' ? longDate(state.date) : (run === 1 ? '1 Tag in Folge' : `${run} Tage in Folge`),
      title: 'Check-in',
      actions: [tabs],
    });
    view.onKey = null;
    root.replaceChildren(head, ...(state.tab === 'checkin' ? checkinTab(map, today) : historyTab(map, today)));
    if (state.celebrate) { state.celebrate = false; countUp(root); }
  };

  live = () => paint();
  const openDate = (date) => { state.date = date; state.draft = null; state.step = 0; state.tab = 'checkin'; paint(); };

  // ------------------------------------------------------------------ check-in tab
  function checkinTab(map, today) {
    const date = state.date;
    const entry = map.get(date) || null;
    if (!entry && !state.draft) { state.draft = emptyDraft(); state.step = 0; state.sealed = null; }

    const dayBar = h('div', { class: 'ci-daybar' },
      h('button', { class: 'icon-btn lg', type: 'button', 'aria-label': 'Vorheriger Tag', onClick: () => openDate(addDays(date, -1)) }, icon('chevL', 16)),
      h('div', { class: 'ci-day' }, h('b', null, relativeDay(date, today)), h('span', null, shortDate(date))),
      h('button', { class: 'icon-btn lg', type: 'button', 'aria-label': 'Nächster Tag', disabled: date >= today, onClick: () => openDate(addDays(date, 1)) }, icon('chevR', 16)),
      date !== today ? h('button', { class: 'btn sm ghost', type: 'button', onClick: () => openDate(today) }, 'Zu heute') : null);

    return [dayBar, state.draft ? flow(entry, today) : result(entry, map, today), weekStrip(map, today)];
  }

  // The seven days of the selected week with their scores; a tap opens that day.
  function weekStrip(map, today) {
    const start = weekStart(state.date);
    const week = period(map, start, addDays(start, 6));
    return h('section', { class: 'ci-week' },
      h('div', { class: 'ci-week-head' },
        h('span', null, `Woche ${isoWeek(start)}`),
        week.score === null ? null : h('span', { class: 'ci-week-score' }, 'Wochen-Score ', h('b', { class: 'tnum' }, String(week.score)))),
      h('div', { class: 'ci-week-days' }, WEEKDAYS.map((name, i) => {
        const day = addDays(start, i);
        const value = score(map.get(day));
        return h('button', {
          class: `ci-wd ${day === state.date ? 'on' : ''} ${value === null ? 'empty' : ''}`, type: 'button', disabled: day > today,
          'aria-label': `${longDate(day)}${value === null ? '' : `, Score ${value}`}`, onClick: () => openDate(day),
        }, h('span', { class: 'ci-wd-name' }, name), h('span', { class: 'ci-wd-val tnum', style: { '--v': value === null ? 0 : value / 100 } }, value === null ? '' : String(value)));
      })));
  }

  // ------------------------------------------------------------------ guided flow
  function flow(entry) {
    const draft = state.draft;
    const step = STEPS[state.step];
    const last = state.step === STEPS.length - 1;
    const answered = () => step.type !== 'scale' || draft[step.key] !== null;

    const currentEntry = () => entryForDate(store.getData().checkins, state.date);
    const complete = () => draft.mood !== null && draft.energy !== null && draft.tension !== null;
    /** Save the answers so far as soon as the three required ones exist; before that they stay on this device only. */
    const saveStep = () => {
      writeLocalDraft();
      if (!complete()) return;
      try { store.saveCheckin(state.date, checkinFields(currentEntry(), draft)); store.flush(); } catch (e) { toast(e.message, { kind: 'warn' }); }
    };
    const go = (delta) => {
      clearTimeout(advanceTimer);
      const next = state.step + delta;
      if (next < 0 || (delta > 0 && !answered())) return;
      if (next >= STEPS.length) return finish();
      state.step = next; state.enter = delta;
      if (delta > 0) saveStep(); else writeLocalDraft();
      paint();
    };
    let finishing = false;
    const finish = async () => {
      if (finishing) return;
      finishing = true;
      // the check-in is on disk before the result shows
      try {
        store.saveCheckin(state.date, checkinFields(currentEntry(), draft));
        await store.flush();
      } catch (e) { finishing = false; toast(e.message, { kind: 'warn' }); return; }
      state.sealed = state.date;
      clearLocalDraft();
      sharedElement(document.querySelector('.ci-stage'), 'checkin-head');
      transition(() => {
        state.draft = null; state.step = 0; state.celebrate = true;
        try { live?.(); } catch (e) { console.error(e); }
      }, { name: 'page' });
    };
    const cancel = () => { state.sealed = state.date; clearLocalDraft(); state.draft = null; state.step = 0; paint(); };

    const body = h('div', { class: 'ci-step' });
    let question = '';
    let nextLabel = last ? 'Abschliessen' : 'Weiter';

    if (step.type === 'scale') {
      question = SCALES[step.key].question;
      body.append(scaleOptions(step.key, draft[step.key], (n) => {
        draft[step.key] = n;
        clearTimeout(advanceTimer);
        advanceTimer = setTimeout(() => go(1), ADVANCE_MS);
      }));
    } else if (step.type === 'sleep') {
      question = 'Wie war dein Schlaf?';
      const value = h('output', { class: 'ci-sleep-val tnum' });
      const clear = h('button', { class: 'btn sm ghost', type: 'button', onClick: () => set(null) }, 'Entfernen');
      const set = (v) => {
        draft.sleepHours = v === null ? null : Math.min(16, Math.max(0, v));
        value.textContent = draft.sleepHours === null ? '–' : hours(draft.sleepHours);
        clear.hidden = draft.sleepHours === null;
        paintNext();
      };
      const nudge = (d) => () => set(draft.sleepHours === null ? DEFAULT_SLEEP : draft.sleepHours + d);
      body.append(
        h('div', { class: 'ci-sub' }, 'Dauer'),
        h('div', { class: 'ci-sleep' },
          h('button', { class: 'ci-round', type: 'button', 'aria-label': 'Eine halbe Stunde weniger', onClick: nudge(-0.5) }, icon('minus', 18)),
          value,
          h('button', { class: 'ci-round', type: 'button', 'aria-label': 'Eine halbe Stunde mehr', onClick: nudge(0.5) }, icon('plus', 18)),
          clear),
        h('div', { class: 'ci-sub' }, 'Qualität'),
        scaleOptions('sleepQuality', draft.sleepQuality, (n) => { draft.sleepQuality = n; paintNext(); }, { optional: true, compact: true }));
      queueMicrotask(() => set(draft.sleepHours));
    } else {
      question = 'Möchtest du etwas festhalten?';
      const note = h('textarea', { class: 'input ci-note', rows: 4, maxlength: '4000', placeholder: 'Notiz', 'aria-label': 'Notiz' });
      note.value = draft.note;
      note.addEventListener('input', () => { draft.note = note.value; });
      note.addEventListener('change', () => { draft.note = note.value; writeLocalDraft(); });
      note.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); go(1); } });
      body.append(note);
    }

    const next = h('button', { class: 'btn primary', type: 'button', onClick: () => go(1) }, nextLabel);
    function paintNext() {
      if (step.type === 'scale') { next.hidden = true; return; }
      if (step.type === 'sleep') next.textContent = draft.sleepHours === null && draft.sleepQuality === null ? 'Überspringen' : 'Weiter';
    }
    paintNext();

    const stage = h('section', { class: 'ci-stage' },
      h('div', { class: 'ci-progress', role: 'progressbar', 'aria-valuemin': '1', 'aria-valuemax': String(STEPS.length), 'aria-valuenow': String(state.step + 1), 'aria-label': `Frage ${state.step + 1} von ${STEPS.length}` },
        STEPS.map((_, i) => h('span', { class: i < state.step ? 'done' : i === state.step ? 'on' : '' }))),
      h('div', { class: 'ci-content' },
        h('div', { class: 'ci-count tnum' }, `${state.step + 1} / ${STEPS.length}`),
        h('h2', { class: 'ci-question' }, question),
        body),
      h('div', { class: 'ci-foot' },
        state.step > 0 ? h('button', { class: 'btn ghost', type: 'button', onClick: () => go(-1) }, icon('chevL', 14), 'Zurück') : null,
        entry ? h('button', { class: 'btn ghost', type: 'button', onClick: cancel }, 'Abbrechen') : null,
        h('span', { class: 'spacer' }),
        step.type === 'scale' ? h('span', { class: 'ci-keys' }, 'Tasten 1–5') : null,
        next));

    if (state.enter) {
      const from = state.enter > 0 ? 28 : -28;
      state.enter = 0;
      stage.querySelector('.ci-content').animate?.(
        [{ opacity: 0, transform: `translateX(${from}px)` }, { opacity: 1, transform: 'none' }],
        { duration: 420, easing: 'cubic-bezier(.22, 1.2, .36, 1)' });
    }

    view.onKey = (e) => {
      if (e.key === 'ArrowLeft') { go(-1); return true; }
      if (e.key === 'Enter' || e.key === 'ArrowRight') { go(1); return true; }
      const scaleKey = step.type === 'scale' ? step.key : step.type === 'sleep' ? 'sleepQuality' : null;
      if (scaleKey && /^[1-5]$/.test(e.key)) {
        stage.querySelectorAll('.ci-opt')[Number(e.key) - 1]?.click();
        return true;
      }
      return false;
    };
    return stage;
  }

  /** Five answers of a 1–5 scale; the chosen one fills with the accent. With `optional` a second click clears it. */
  function scaleOptions(key, current, onPick, { optional = false, compact = false } = {}) {
    const words = SCALES[key].words;
    const group = h('div', { class: `ci-opts ${compact ? 'compact' : ''}`, role: 'radiogroup', 'aria-label': SCALES[key].label });
    const buttons = words.map((word, i) => h('button', {
      class: 'ci-opt', type: 'button', role: 'radio', style: { '--lvl': i },
      onClick: () => {
        current = optional && current === i + 1 ? null : i + 1;
        update();
        onPick(current);
      },
    }, h('span', { class: 'ci-opt-n tnum' }, String(i + 1)), h('span', { class: 'ci-opt-w' }, word)));
    const update = () => buttons.forEach((b, i) => {
      const on = current === i + 1;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', String(on));
    });
    update();
    group.append(...buttons);
    return group;
  }

  // ------------------------------------------------------------------ result of a day
  function result(entry) {
    const value = score(entry);
    const meter = (label, n, word) => h('div', { class: 'ci-meter' },
      h('span', { class: 'ci-meter-l' }, label),
      h('span', { class: 'ci-meter-bar', 'aria-hidden': 'true' }, [1, 2, 3, 4, 5].map((i) => h('i', { class: i <= n ? 'on' : '' }))),
      h('span', { class: 'ci-meter-v' }, word));
    const sleep = [entry.sleepHours === null || entry.sleepHours === undefined ? null : hours(entry.sleepHours),
      Number.isInteger(entry.sleepQuality) ? SCALES.sleepQuality.words[entry.sleepQuality - 1] : null].filter(Boolean);

    const scoreRing = h('div', { class: 'ci-score' },
      ring(value / 100, { size: 176, stroke: 12 }),
      h('div', { class: 'ci-score-in' },
        h('b', { class: 'tnum', 'data-count': String(value) }, String(value)),
        h('span', null, scoreWord(value))));

    sharedElement(scoreRing, 'checkin-head');
    return h('section', { class: 'ci-result card' },
      h('div', { class: 'ci-result-main' },
        h('div', { class: 'ci-score-wrap' }, scoreRing, h('div', { class: 'ci-score-label' }, 'Tages-Score')),
        h('div', { class: 'ci-answers' },
          meter('Stimmung', entry.mood, SCALES.mood.words[entry.mood - 1]),
          meter('Energie', entry.energy, SCALES.energy.words[entry.energy - 1]),
          meter('Anspannung', entry.tension, SCALES.tension.words[entry.tension - 1]),
          sleep.length ? h('div', { class: 'ci-meter' },
            h('span', { class: 'ci-meter-l' }, 'Schlaf'),
            Number.isInteger(entry.sleepQuality)
              ? h('span', { class: 'ci-meter-bar', 'aria-hidden': 'true' }, [1, 2, 3, 4, 5].map((i) => h('i', { class: i <= entry.sleepQuality ? 'on' : '' })))
              : h('span', { class: 'ci-meter-bar' }),
            h('span', { class: 'ci-meter-v' }, sleep.join(', '))) : null,
          entry.note ? h('p', { class: 'ci-result-note selectable' }, entry.note) : null)),
      h('div', { class: 'ci-result-foot' },
        h('button', { class: 'btn', type: 'button', onClick: () => { state.draft = draftFrom(entry); state.sealed = null; state.step = 0; state.enter = 1; paint(); } }, icon('edit', 14), 'Bearbeiten'),
        h('button', { class: 'btn ghost', type: 'button', onClick: () => { state.tab = 'history'; paint(); } }, icon('chart', 14), 'Verlauf'),
        h('span', { class: 'spacer' }),
        h('button', { class: 'btn ghost danger', type: 'button', onClick: async () => {
          const ok = await confirmDialog({ title: 'Check-in löschen?', message: `Der Check-in vom ${longDate(entry.date)} wird gelöscht.`, confirmLabel: 'Löschen', danger: true });
          if (ok) { store.deleteCheckin(entry.date); toast('Check-in gelöscht'); }
        } }, 'Löschen')));
  }

  // ------------------------------------------------------------------ statistics tab
  function historyTab(map, today) {
    if (!map.size) {
      return [emptyState({
        iconName: 'pulse', title: 'Noch kein Check-in', text: 'Scores und Verlauf erscheinen nach dem ersten Check-in.',
        actions: [h('button', { class: 'btn primary', type: 'button', onClick: () => openDate(today) }, 'Check-in starten')],
      })];
    }
    const day = period(map, today, today);
    const week = period(map, weekStart(today), addDays(weekStart(today), 6));
    const lastWeek = period(map, addDays(weekStart(today), -7), addDays(weekStart(today), -1));
    const month = period(map, addMonths(today, 0), monthEnd(today));
    const lastMonth = period(map, addMonths(today, -1), monthEnd(addMonths(today, -1)));
    const delta = (now, before, label) => (now.score === null || before.score === null ? null : `${signed(now.score - before.score)} ${label}`);

    const scoreCard = (label, p, detail, change) => h('div', { class: 'card ci-kpi' },
      h('div', { class: 'card-label' }, label),
      p.score === null
        ? h('div', { class: 'big ci-kpi-none' }, '–')
        : h('div', { class: 'row base' }, h('span', { class: 'big', 'data-count': String(p.score) }, String(p.score)), h('span', { class: 'ci-kpi-word' }, scoreWord(p.score))),
      h('div', { class: 'small' }, [detail, change].filter(Boolean).join(', ')));

    const cards = h('div', { class: 'grid3 ci-kpis' },
      scoreCard('Tages-Score', day, day.n ? longDate(today) : 'Heute noch offen', null),
      scoreCard('Wochen-Score', week, `${week.n} von 7 Tagen`, delta(week, lastWeek, 'zur Vorwoche')),
      scoreCard('Monats-Score', month, `${month.n} von ${month.days} Tagen`, delta(month, lastMonth, 'zum Vormonat')));

    // history chart
    const counts = { day: 30, week: 12, month: 12 };
    const points = series(map, state.unit, counts[state.unit], today);
    const title = (p) => (state.unit === 'day' ? longDate(p.from)
      : state.unit === 'week' ? `Woche ${isoWeek(p.from)}, ${shortDate(p.from)} – ${shortDate(p.to)}`
        : fmt(p.from, { month: 'long', year: 'numeric' }));
    const tick = (p) => (state.unit === 'day' ? shortDate(p.from) : state.unit === 'week' ? `KW ${isoWeek(p.from)}` : fmt(p.from, { month: 'short' }));
    const every = state.unit === 'day' ? 5 : state.unit === 'week' ? 2 : 1;
    const chart = bars(points.map((p) => ({
      label: title(p), title: title(p),
      value: p.score ?? '–',
      segs: [{ n: p.score ?? 0, color: 'var(--accent)', label: p.n === 0 ? 'Kein Check-in' : state.unit === 'day' ? 'Score' : `Score, ${p.n} ${p.n === 1 ? 'Tag' : 'Tage'}` }],
    })), {
      height: 190, W: 720, highlight: points.length - 1,
      xLabels: points.map((p, i) => [i, tick(p)]).filter(([i]) => (points.length - 1 - i) % every === 0),
      onClick: state.unit === 'day' ? (i) => openDate(points[i].from) : undefined,
    });
    const historyPanel = h('section', { class: 'panel' },
      h('div', { class: 'panel-head' }, h('h2', null, 'Verlauf'), segmented(UNITS, state.unit, (unit) => { state.unit = unit; paint(); })),
      h('div', { class: 'ci-chart' }, chart));

    // answers, last 30 days
    const recent = period(map, addDays(today, -29), today);
    const avg = averages(recent.entries);
    const avgRow = (label, v, low, high) => h('div', { class: 'ci-avg' },
      h('span', { class: 'ci-avg-l' }, label),
      h('span', { class: 'ci-avg-track', title: `${low} – ${high}` }, h('i', { style: { width: `${v === null ? 0 : ((v - 1) / 4) * 100}%` } })),
      h('b', { class: 'tnum' }, v === null ? '–' : one(v)));
    const answersPanel = h('section', { class: 'panel' },
      h('div', { class: 'panel-head' }, h('h2', null, 'Antworten im Mittel'), h('span', { class: 'small' }, `Letzte 30 Tage, ${recent.n} ${recent.n === 1 ? 'Check-in' : 'Check-ins'}`)),
      h('div', { class: 'ci-avgs' },
        avgRow('Stimmung', avg.mood, 'Sehr tief', 'Sehr gut'),
        avgRow('Energie', avg.energy, 'Erschöpft', 'Voller Energie'),
        avgRow('Anspannung', avg.tension, 'Ganz ruhig', 'Sehr angespannt'),
        avgRow('Schlafqualität', avg.sleepQuality, 'Sehr unruhig', 'Erholsam'),
        h('div', { class: 'ci-avg' }, h('span', { class: 'ci-avg-l' }, 'Schlafdauer'), h('span', null), h('b', { class: 'tnum' }, avg.sleepHours === null ? '–' : hours(Math.round(avg.sleepHours * 10) / 10)))));

    // entries
    const entries = [...map.values()].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 14);
    const listPanel = h('section', { class: 'panel' },
      h('div', { class: 'panel-head' }, h('h2', null, 'Letzte Check-ins')),
      h('div', { class: 'ci-list' }, entries.map((c) => h('button', { class: 'ci-row', type: 'button', onClick: () => openDate(c.date) },
        h('span', { class: 'ci-row-date' }, h('b', null, `${WEEKDAYS[weekdayOf(c.date)]} ${shortDate(c.date)}`)),
        h('span', { class: 'ci-row-text ellip' }, c.note || ''),
        h('span', { class: 'ci-pill tnum', style: { '--v': score(c) / 100 } }, String(score(c)))))));

    return [cards, historyPanel, answersPanel, listPanel,
      h('p', { class: 'ci-hint ci-formula' }, 'Der Score gewichtet Stimmung 40 %, Energie 25 %, Ruhe 20 % und Schlafqualität 15 %. Wochen- und Monats-Score sind der Durchschnitt der Tage.')];
  }

  paint();
  view.destroy = () => clearTimeout(advanceTimer);
  return view;
}
