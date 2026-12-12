// Command palette (Mod+K: ⌘ on macOS, Ctrl elsewhere): searches cards, decks and exams and runs commands
// (navigation, timer, planning, import, assistant, style/mode, focus mode, check-in); mock exam, image cards and
// planning register their own entries.
// Other modules contribute commands with registerCommands(() => [{id, label, sub, run, keys, icon, keywords, section}]).
// ↑↓ select · ↵ run · Tab hands the input to the assistant · Esc closes.
import { h, plainText } from '../lib/render.js';
import { getData, settings as storeSettings, updateSettings } from '../lib/store.js';
import { openDialog, icon, dot, nav, kbd, toast } from './ui.js';
import { deckExam, examName, examDaysLeft, countdownShort, sortedExams, upcomingExams } from './calc.js';
import { STYLES, setStyle } from '../lib/accent.js';
import * as timer from '../lib/timer.js';
import { checkinEnabled } from '../lib/checkin.js';

let openInstance = null;
const providers = new Set();

/**
 * Contribute commands to the palette. fn is called each time the palette opens and returns
 * [{id, label, sub?, run, keys?, icon?, keywords?, section?}] – section defaults to 'Aktionen'.
 * Returns an unregister function.
 */
export function registerCommands(fn) { providers.add(fn); return () => providers.delete(fn); }

function score(text, tokens) {
  const t = text.toLowerCase();
  let s = 0;
  for (const tok of tokens) {
    const i = t.indexOf(tok);
    if (i < 0) return -1;
    s += i === 0 ? 3 : (/[\s·(-]/.test(t[i - 1]) ? 2 : 1);
  }
  return s;
}

/** Best upcoming exam matching the free words of the query (for «timer 25 statistik»). */
function matchExam(data, words) {
  if (!words.length) return null;
  const ups = upcomingExams(data, Date.now());
  let best = null, bestS = -1;
  for (const e of ups) { const s = score(`${e.course} ${e.title} ${examName(e)}`, words); if (s > bestS) { best = e; bestS = s; } }
  return bestS >= 0 ? best : null;
}

function setTheme(mode) { updateSettings({ theme: mode }); }

function builtinCommands(data, query) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const minutes = Number(words.find((w) => /^\d{1,3}$/.test(w)));
  const rest = words.filter((w) => !/^\d+$/.test(w) && !/^(timer|pomodoro|starten|start|min\.?|minuten|lernblock|planen)$/.test(w));
  const exam = matchExam(data, rest);
  const examSub = exam ? `${examName(exam)}` : '';
  const meta = exam ? { title: examName(exam), examId: exam.id, notes: '', plannedId: null } : { title: '', examId: null, notes: '', plannedId: null };
  const pomo = timer.getPomodoro();
  const focusMin = Number.isFinite(minutes) && minutes > 0 ? Math.min(180, minutes) : pomo.focusMin;
  const startTimer = (mode) => () => {
    if (timer.getTimer()) { toast('Es läuft bereits ein Timer.'); nav.go('study'); return; }
    if (mode === 'pomodoro' && focusMin !== pomo.focusMin) timer.setPomodoro({ ...pomo, focusMin });
    timer.start(mode, meta);
    nav.go('study');
  };
  const cmds = [
    { id: 'timer.pomodoro', icon: 'play', label: `Pomodoro ${focusMin} Min. starten`, sub: examSub, keywords: 'timer pomodoro fokus starten lernzeit', run: startTimer('pomodoro') },
    { id: 'timer.free', icon: 'timer', label: 'Freien Timer starten', sub: examSub, keywords: 'timer stoppuhr starten lernzeit', run: startTimer('timer') },
    { id: 'plan.block', icon: 'plus', label: 'Lernblock planen', sub: examSub, keywords: 'session planen kalender lernblock', run: () => import('./study.js').then((m) => m.planSession(exam ? { examId: exam.id } : {})).catch((e) => console.error(e)) },
    { id: 'session.start', icon: 'layers', label: 'Lernen starten', keywords: 'lernen sitzung karten fällig', run: () => nav.startSession({}) },
    { id: 'card.new', icon: 'plus', label: 'Neue Karte', keys: 'mod+n', keywords: 'karte erstellen', run: () => nav.go('decks', { newCard: true }) },
    { id: 'deck.new', icon: 'plus', label: 'Neues Deck', keywords: 'deck erstellen', run: () => nav.go('decks', { newDeck: true }) },
    { id: 'import', icon: 'download', label: 'Karten importieren', keys: 'mod+i', keywords: 'import apkg anki csv txt', run: () => nav.openImport() },
    { id: 'assistant', icon: 'sparkle', label: 'Assistent öffnen', keys: 'mod+j', keywords: 'ai ki chat assistent', run: () => nav.openAssistant() },
    { id: 'focus', icon: 'focus', label: 'Fokusmodus', sub: examSub, keywords: 'fokus konzentration vollbild', run: () => import('./study.js').then((m) => m.enterFocus(undefined, exam ? { examId: exam.id } : {})).catch((e) => console.error(e)) },
    ...(checkinEnabled(data) ? [{ id: 'checkin', icon: 'pulse', label: 'Check-in', keywords: 'stimmung tag check-in', run: () => nav.go('checkin') }] : []),
    { id: 'sync', icon: 'sync', label: 'Synchronisieren', keywords: 'sync abgleichen', run: () => nav.syncNow?.() },
    ...STYLES.map((st) => ({ id: `style.${st.id}`, icon: 'palette', label: `Stil: ${st.label}`, keywords: 'stil design aussehen', run: () => { const mode = setStyle(st.id); if (mode && storeSettings().theme !== 'system') setTheme(mode); } })),
    { id: 'mode.light', icon: 'palette', label: 'Modus: Hell', keywords: 'hell light theme', run: () => setTheme('light') },
    { id: 'mode.dark', icon: 'moon', label: 'Modus: Dunkel', keywords: 'dunkel dark theme', run: () => setTheme('dark') },
    { id: 'mode.system', icon: 'palette', label: 'Modus: System', keywords: 'system theme', run: () => setTheme('system') },
  ];
  return cmds;
}

const GOTO = [
  { id: 'today', label: 'Heute', icon: 'home', keys: 'mod+1' },
  { id: 'decks', label: 'Decks', icon: 'decks', keys: 'mod+2' },
  { id: 'study', label: 'Lernzeit', icon: 'timer', keys: 'mod+3' },
  { id: 'agenda', label: 'Kalender', icon: 'calendar', keys: 'mod+4' },
  { id: 'weekplan', label: 'Wochenplan', icon: 'repeat' },
  { id: 'calendar', label: 'Prüfungen', icon: 'cap', keys: 'mod+5' },
  { id: 'todos', label: 'Aufgaben', icon: 'check', keys: 'mod+6' },
  { id: 'checkin', label: 'Check-in', icon: 'pulse', keys: 'mod+7' },
  { id: 'stats', label: 'Statistik', icon: 'chart', keys: 'mod+8' },
  { id: 'settings', label: 'Einstellungen', icon: 'settings', keys: 'mod+9' },
];

export function openSearch(initial = '') {
  if (openInstance) { openInstance.input.focus(); return; }
  const data = getData();
  const goTo = GOTO.filter((g) => g.id !== 'checkin' || checkinEnabled(data));
  let hl = 0;
  let results = [];
  const input = h('input', { type: 'text', placeholder: 'Suchen oder Befehl eingeben …', spellcheck: 'false', 'aria-label': 'Befehl', autocomplete: 'off', role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'pal-list' });
  input.value = initial;
  const list = h('div', { class: 'pal-list', id: 'pal-list', role: 'listbox' });
  const foot = h('div', { class: 'pal-foot' },
    h('span', null, kbd('up+down'), 'wählen'), h('span', null, kbd('enter'), 'ausführen'), h('span', null, kbd('Tab'), 'Assistent fragen'));
  const body = h('div', null, h('div', { class: 'pal-input' }, icon('search', 16), input, kbd('Esc')), list, foot);
  const dlg = openDialog({ title: 'Befehlspalette', bare: true, body, onClose: () => { openInstance = null; } });
  openInstance = { input };

  function extraCommands() {
    const out = [];
    for (const fn of providers) { try { out.push(...(fn() || [])); } catch (e) { console.error(e); } }
    return out;
  }

  function compute(q) {
    const tokens = q.toLowerCase().split(/\s+/).filter(Boolean);
    const textTokens = tokens.filter((t) => !/^\d+$/.test(t));
    const sections = [];
    const cmdMatch = (c) => {
      if (!textTokens.length) return 0;
      const hay = `${c.label} ${c.sub || ''} ${c.keywords || ''}`;
      // a command matches when its first word or keywords match the first token; the remaining words may name an exam
      const s = score(hay, textTokens);
      if (s >= 0) return s + 2;
      return score(hay, textTokens.slice(0, 1)) >= 0 ? 1 : -1;
    };
    const all = [...builtinCommands(data, q), ...extraCommands()];
    if (tokens.length) {
      const bySection = new Map();
      all.map((c) => ({ c, s: cmdMatch(c) })).filter((x) => x.s >= 0).sort((a, b) => b.s - a.s).slice(0, 8)
        .forEach(({ c }) => { const sec = c.section || 'Aktionen'; if (!bySection.has(sec)) bySection.set(sec, []); bySection.get(sec).push({ ...c, cmd: true }); });
      for (const [title, items] of bySection) sections.push({ title, items });
      const go = goTo.filter((g) => score(g.label, textTokens) >= 0).map((g) => ({ ...g, cmd: true, run: () => nav.go(g.id) }));
      if (go.length) sections.push({ title: 'Gehe zu', items: go });
    } else {
      sections.push({ title: 'Aktionen', items: all.filter((c) => ['session.start', 'timer.pomodoro', 'plan.block', 'import', 'assistant'].includes(c.id) || c.pinned).map((c) => ({ ...c, cmd: true })) });
      sections.push({ title: 'Gehe zu', items: goTo.map((g) => ({ ...g, cmd: true, run: () => nav.go(g.id) })) });
    }
    const decks = data.decks
      .map((d) => ({ d, s: textTokens.length ? score(d.name, textTokens) : -1 }))
      .filter((x) => x.s >= 0).sort((a, b) => b.s - a.s).slice(0, 6);
    if (decks.length) sections.push({
      title: 'Decks',
      items: decks.map(({ d }, i) => {
        const ex = deckExam(data, d);
        return { glyph: 'D', label: d.name, sub: ex ? `${examName(ex)}` : '', run: () => nav.go('decks', { deckId: d.id }) };
      }),
    });
    const exams = sortedExams(data)
      .map((e) => ({ e, s: textTokens.length ? score(examName(e), textTokens) : -1 }))
      .filter((x) => x.s >= 0).sort((a, b) => b.s - a.s).slice(0, 5);
    if (exams.length) sections.push({
      title: 'Prüfungen',
      items: exams.map(({ e }) => ({ color: e.color, label: examName(e), meta: countdownShort(examDaysLeft(data, e)), run: () => nav.go('calendar', { editExam: e.id }) })),
    });
    if (textTokens.length) {
      const cards = [];
      for (const c of data.cards) {
        const s = score(`${plainText(c.front)} ${plainText(c.back)}`, textTokens);
        if (s >= 0) cards.push({ c, s });
        if (cards.length > 400) break;
      }
      cards.sort((a, b) => b.s - a.s);
      if (cards.length) sections.push({
        title: 'Karten',
        items: cards.slice(0, 6).map(({ c }) => {
          const deck = data.decks.find((d) => d.id === c.deckId);
          return { icon: 'file', label: plainText(c.front, 70), sub: deck ? `${deck.name}` : '', run: () => nav.go('decks', { deckId: c.deckId, q: input.value.trim() }) };
        }),
      });
    }
    return sections;
  }

  function glyph(it) {
    if (it.color) return h('span', { class: 'pal-glyph' }, dot(it.color));
    if (it.glyph) return h('span', { class: 'pal-glyph mono' }, it.glyph);
    return h('span', { class: 'pal-glyph' }, icon(it.icon || 'arrowR', 13));
  }

  function paint() {
    const sections = compute(input.value);
    results = sections.flatMap((s) => s.items);
    hl = Math.min(hl, Math.max(0, results.length - 1));
    list.textContent = '';
    if (!results.length) { list.append(h('div', { class: 'pal-empty' }, 'Keine Treffer. ', kbd('Tab'), ' Assistent fragen')); return; }
    let idx = 0;
    for (const s of sections) {
      if (!s.items.length) continue;
      list.append(h('div', { class: 'pal-sec' }, s.title));
      for (const it of s.items) {
        const i = idx++;
        list.append(h('div', {
          class: `pal-item${it.cmd ? ' cmd' : ''}${i === hl ? ' hl' : ''}`, role: 'option', 'aria-selected': String(i === hl), dataset: { i },
          onClick: () => choose(i),
          onMouseMove: () => { if (hl !== i) { hl = i; markHl(false); } },
        }, glyph(it), h('span', { class: 'pal-label' }, it.label, it.sub ? h('span', { class: 'pal-sub' }, ` ${it.sub}`) : null),
        it.meta ? h('span', { class: 'meta' }, it.meta) : null,
        it.keys ? kbd(it.keys) : null));
      }
    }
  }
  function markHl(scroll = true) {
    list.querySelectorAll('.pal-item').forEach((el) => {
      const on = Number(el.dataset.i) === hl;
      el.classList.toggle('hl', on);
      el.setAttribute('aria-selected', String(on));
      if (on && scroll) el.scrollIntoView({ block: 'nearest' });
    });
  }
  function choose(i) {
    const it = results[i];
    if (!it) return;
    dlg.close();
    setTimeout(it.run, 0);
  }
  input.addEventListener('input', () => { hl = 0; paint(); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); hl = Math.min(results.length - 1, hl + 1); markHl(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); hl = Math.max(0, hl - 1); markHl(); }
    else if (e.key === 'Enter') { e.preventDefault(); choose(hl); }
    else if (e.key === 'Tab' && !e.shiftKey) {
      e.preventDefault();
      const text = input.value.trim();
      dlg.close();
      setTimeout(() => nav.openAssistant(text), 0);
    }
  });
  paint();
}
