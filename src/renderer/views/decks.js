// "Decks" — deck list, card browser, and the new card / new deck / edit dialogs.
import { h, isMod, shortcut, cardField, renderCardField, htmlToEditable, editableToHtml, plainText } from '../lib/render.js';
import * as store from '../lib/store.js';
import { countsByDeck } from '../lib/queue.js';
import { dayNumber, startOfDayMs, formatDateDe } from '../lib/dates.js';
import { icon, dot, nav, openDialog, openMenu, select, field, toast, emptyState, segmented, pageHead, readinessMini, readinessTitle } from './ui.js';
import { shortDeckName, sortedExams, examName, examById, deckExam, deckById, nearestExam, examDaysLeft, cardsOfDeck, dayStartOf, deckColor, readinessFor, countdownShort, isSoon } from './calc.js';
import { isoShort } from './today.js';
import { countsByExam } from '../lib/queue.js';
import { colorPicker } from './colorpicker.js';

// ---------------------------------------------------------------- shared form pieces
const NEW = '__new';

export function examOptions(data, { include = null, allowNone = false } = {}) {
  const now = Date.now();
  const opts = sortedExams(data)
    .filter((e) => examDaysLeft(data, e, now) >= 0 || e.id === include)
    .map((e) => ({ value: e.id, label: examName(e), color: e.color, hint: formatDateDe(e.date).slice(0, 6) }));
  if (allowNone || !opts.length) opts.push({ value: '', label: 'Keine Prüfung' });
  return opts;
}

/**
 * Deck + exam selectors used by import and "Neue Karte".
 * Returns {el, getValue(), validate()}; value = {deckId|null, newDeckName, examId, isNew}
 */
export function deckExamFields({ initialDeckId = null, newName = '', onChange } = {}) {
  const data = store.getData();
  const decks = [...data.decks].sort((a, b) => a.name.localeCompare(b.name));
  const deckOpts = [...decks.map((d) => ({ value: d.id, label: d.name })), ...(decks.length ? [{ sep: true }] : []), { value: NEW, label: 'Neues Deck …' }];
  let deckVal = initialDeckId && decks.some((d) => d.id === initialDeckId) ? initialDeckId : (newName || !decks.length ? NEW : decks[0].id);
  const near = nearestExam(data);
  const exOf = (id) => (id === NEW ? null : deckExam(data, deckById(data, id)));
  let examVal = exOf(deckVal)?.id ?? near?.id ?? '';
  const exSel = select({ options: examOptions(data, { include: examVal }), value: examVal, placeholder: 'Prüfung wählen …', ariaLabel: 'Gehört zu Prüfung', onChange: (v) => { examVal = v; onChange?.(); } });
  const nameInput = h('input', { class: 'input', type: 'text', placeholder: 'Name des neuen Decks', value: newName, 'aria-label': 'Deckname', onInput: () => { nameInput.classList.remove('invalid'); onChange?.(); } });
  const nameField = h('div', { class: 'full' }, field('Name des neuen Decks', nameInput));
  const deckSel = select({
    options: deckOpts, value: deckVal, ariaLabel: 'Deck',
    onChange: (v) => {
      deckVal = v;
      const e = exOf(v);
      if (e) { exSel.setOptions(examOptions(data, { include: e.id })); exSel.value = e.id; examVal = e.id; }
      paint();
      onChange?.();
    },
  });
  function paint() { nameField.hidden = deckVal !== NEW; if (deckVal === NEW) setTimeout(() => nameInput.focus(), 0); }
  const el = h('div', { class: 'form-grid' }, field('Deck', deckSel.el), field('Gehört zu Prüfung', exSel.el), nameField);
  nameField.hidden = deckVal !== NEW;
  return {
    el,
    getValue() { return { deckId: deckVal === NEW ? null : deckVal, isNew: deckVal === NEW, newDeckName: nameInput.value.trim(), examId: examVal || null }; },
    validate() {
      let ok = true;
      if (deckVal === NEW && !nameInput.value.trim()) { nameInput.classList.add('invalid'); nameInput.focus(); ok = false; }
      if (!examVal && data.exams.length) { exSel.setInvalid(true); ok = ok && false; }
      return ok;
    },
    /** Create the deck when needed / sync its exam. Returns the deck id. */
    commit() {
      const v = this.getValue();
      if (v.isNew) return store.addDeck({ name: v.newDeckName, examId: v.examId }).id;
      const deck = deckById(store.getData(), v.deckId);
      if (deck && deck.examId !== v.examId) store.updateDeck(deck.id, { examId: v.examId });
      return v.deckId;
    },
    setNewName(n) { nameInput.value = n; },
  };
}

function cardEditor({ front = '', back = '' }) {
  const f = h('textarea', { class: 'input', rows: 3, placeholder: 'Frage, z. B. Wann sind A und B unabhängig?', value: htmlToEditable(front), 'aria-label': 'Vorderseite', spellcheck: 'false' });
  const b = h('textarea', { class: 'input', rows: 3, placeholder: 'Antwort, z. B. Wenn $P(A \\cap B) = P(A)\\,P(B)$', value: htmlToEditable(back), 'aria-label': 'Rückseite', spellcheck: 'false' });
  const pvF = h('div', { class: 'pv-front cardtext' });
  const pvB = h('div', { class: 'pv-back cardtext' });
  const preview = h('div', { class: 'preview-box' }, h('div', { class: 'eyebrow-sm' }, 'Vorschau'), pvF, pvB);
  let t = null;
  const paint = () => {
    renderCardField(pvF, editableToHtml(f.value) || '…');
    renderCardField(pvB, editableToHtml(b.value) || '…');
  };
  const sched = () => { clearTimeout(t); t = setTimeout(paint, 120); };
  f.addEventListener('input', sched); b.addEventListener('input', sched);
  paint();
  const el = h('div', { class: 'dlg-fields', style: { display: 'flex', flexDirection: 'column', gap: '14px' } },
    field('Vorderseite', f), field('Rückseite', b, { hint: 'Math: $…$ inline, $$…$$ abgesetzt. HTML: <b>, <i>, <sub>, <sup>, <br>' }), preview);
  return { el, f, b, get: () => ({ front: editableToHtml(f.value), back: editableToHtml(b.value) }), clear() { f.value = ''; b.value = ''; paint(); f.focus(); } };
}

export function openNewCard({ deckId = null } = {}) {
  const data = store.getData();
  if (!data) return;
  const fields = deckExamFields({ initialDeckId: deckId });
  const editor = cardEditor({});
  let added = 0;
  const note = h('span', { class: 'note' }, shortcut('Enter', ' + ') + ': hinzufügen');
  const dlg = openDialog({
    title: 'Neue Karte', subtitle: 'Wird zum gewählten Deck hinzugefügt', width: 640,
    body: h('div', { style: { display: 'flex', flexDirection: 'column', gap: '18px' } }, fields.el, editor.el),
    footer: [
      note,
      h('button', { class: 'btn', onClick: () => dlg.close() }, added ? 'Fertig' : 'Schliessen'),
      h('button', { class: 'btn primary', onClick: submit }, 'Hinzufügen'),
    ],
  });
  function submit() {
    const v = editor.get();
    if (!fields.validate()) return;
    if (!v.front || !v.back) { (!v.front ? editor.f : editor.b).classList.add('invalid'); (!v.front ? editor.f : editor.b).focus(); return; }
    const id = fields.commit();
    store.addCards(id, [v]);
    added++;
    note.textContent = `${added} ${added === 1 ? 'Karte' : 'Karten'} hinzugefügt`;
    dlg.footer.querySelector('.btn').textContent = 'Fertig';
    editor.clear();
    // after the first card the deck exists: lock selection to it
  }
  [editor.f, editor.b].forEach((t) => {
    t.addEventListener('input', () => t.classList.remove('invalid'));
    t.addEventListener('keydown', (e) => { if (e.key === 'Enter' && isMod(e)) { e.preventDefault(); submit(); } });
  });
  setTimeout(() => (deckId || data.decks.length ? editor.f : null)?.focus(), 40);
  return dlg;
}

export function openEditCard(cardId, onSaved) {
  const data = store.getData();
  const card = data.cards.find((c) => c.id === cardId);
  if (!card) return null;
  if (card.kind === 'occlusion') { occlusion().then((m) => m?.openOcclusionEditor({ cardId })); return null; }
  const editor = cardEditor({ front: card.front, back: card.back });
  const dlg = openDialog({
    title: 'Karte bearbeiten', subtitle: deckById(data, card.deckId)?.name, width: 640,
    body: editor.el,
    footer: [
      h('span', { class: 'note' }, shortcut('Enter', ' + ') + ': speichern'),
      h('button', { class: 'btn', onClick: () => dlg.close() }, 'Abbrechen'),
      h('button', { class: 'btn primary', onClick: save }, 'Speichern'),
    ],
    focus: 'textarea',
  });
  function save() {
    const v = editor.get();
    if (!v.front || !v.back) return;
    store.updateCard(cardId, v);
    dlg.close();
    onSaved?.();
  }
  [editor.f, editor.b].forEach((t) => t.addEventListener('keydown', (e) => { if (e.key === 'Enter' && isMod(e)) { e.preventDefault(); save(); } }));
  return dlg;
}

export function openDeckDialog({ deck = null, focus = 'name' } = {}) {
  const data = store.getData();
  const nameInput = h('input', { class: 'input', type: 'text', value: deck?.name || '', placeholder: 'z. B. Wahrscheinlichkeit Grundbegriffe', 'aria-label': 'Deckname' });
  const current = deck?.examId ?? nearestExam(data)?.id ?? '';
  let examVal = current;
  let color = deck ? deckColor(data, deck) : (examById(data, current)?.color || '#4F46E5');
  let colorTouched = !!deck?.color;
  const picker = colorPicker({ value: color.startsWith('#') ? color : '#4F46E5', onChange: (v) => { color = v; colorTouched = true; } });
  const exSel = select({ options: examOptions(data, { include: current, allowNone: true }), value: examVal, placeholder: 'Prüfung wählen …', ariaLabel: 'Gehört zu Prüfung', onChange: (v) => { examVal = v; const ec = examById(data, v)?.color; if (!colorTouched && ec) { picker.value = ec; color = ec; } } });
  const dlg = openDialog({
    title: deck ? 'Deck bearbeiten' : 'Neues Deck', width: 560,
    body: h('div', { style: { display: 'flex', flexDirection: 'column', gap: '14px' } }, field('Name', nameInput), field('Gehört zu Prüfung', exSel.el), field('Farbe', picker.el)),
    footer: [h('span', { class: 'spacer' }), h('button', { class: 'btn', onClick: () => dlg.close() }, 'Abbrechen'), h('button', { class: 'btn primary', onClick: save }, deck ? 'Speichern' : 'Deck anlegen')],
    focus: focus === 'exam' ? '.select-btn' : 'input',
  });
  function save() {
    const name = nameInput.value.trim();
    if (!name) { nameInput.classList.add('invalid'); nameInput.focus(); return; }
    if (deck) store.updateDeck(deck.id, { name, examId: examVal || null, color });
    else { const d = store.addDeck({ name, examId: examVal || null, color }); nav.go('decks', { deckId: d.id }); }
    dlg.close();
  }
  nameInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') save(); });
  return dlg;
}

/** A deck is archived once the exam it belongs to is over. */
export function isArchivedDeck(data, deck, now = Date.now()) {
  const e = deckExam(data, deck);
  return !!e && examDaysLeft(data, e, now) < 0;
}
let archiveOpen = false;

// ---------------------------------------------------------------- browser state
const bs = { deckId: null, q: '', filter: 'all', limit: 100 };

function cardStatus(c, endMs, startDay, h24) {
  if (c.suspended) return { label: 'Pausiert', due: '' };
  if (c.state === 'new') return { label: 'Neu', due: '' };
  const label = c.state === 'review' ? 'Wiederholung' : 'Lernen';
  if ((c.due ?? 0) < endMs) return { label, due: 'fällig' };
  const days = dayNumber(c.due, h24) - startDay;
  return { label, due: days === 1 ? 'morgen' : `in ${days} T` };
}

function deleteCardUndoable(card) {
  const data = store.getData();
  const reviews = data.reviews.filter((r) => r.cardId === card.id);
  store.deleteCard(card.id);
  toast('Karte gelöscht', { action: { label: 'Rückgängig', onClick: () => { data.cards.push(card); data.reviews.push(...reviews); store.commit('cards'); } } });
}

// ---------------------------------------------------------------- views
export function mount(params = {}) {
  if (params.newCard) setTimeout(() => openNewCard({ deckId: params.deckId }), 30);
  if (params.newDeck) setTimeout(() => openDeckDialog({}), 30);
  if (params.deckId && store.getData().decks.some((d) => d.id === params.deckId)) return mountBrowser(params);
  return mountList();
}

// Optional wave-2 modules (strand D: image occlusion). Resolved once; null when the module is not there.
let occlusionP = null;
let occlusionMod = null;
const occlusion = () => (occlusionP ||= import('./occlusion.js').then((m) => (occlusionMod = typeof m.openOcclusionEditor === 'function' ? m : null)).catch(() => null));
export function openOcclusion(deckId) { occlusion().then((m) => m?.openOcclusionEditor({ deckId })); }
/** Button that only appears once the image occlusion editor is available. */
function occlusionButton(deckId) {
  const b = h('button', { class: 'btn', type: 'button', hidden: true, onClick: () => openOcclusion(deckId) }, icon('grid', 14), 'Bildkarte');
  occlusion().then((m) => { b.hidden = !m; });
  return b;
}

// Readiness per deck is a simulation: keep results while the inputs stay the same.
let rdCache = { key: '', map: new Map() };
function deckReadiness(data, decks, now) {
  const key = `${dayNumber(now, dayStartOf(data))}|${data.reviews.length}|${data.cards.length}|${decks.map((d) => `${d.id}:${d.examId}`).join(',')}`;
  if (rdCache.key !== key) {
    const map = new Map();
    for (const d of decks) {
      try {
        const cards = cardsOfDeck(data, d.id); const exam = deckExam(data, d);
        map.set(d.id, { now: readinessFor(data, cards, exam, now, { plan: false }), plan: readinessFor(data, cards, exam, now) });
      } catch (e) { console.error(e); map.set(d.id, { now: null, plan: null }); }
    }
    rdCache = { key, map };
  }
  return rdCache.map;
}

// Deck list: one group per exam (collapsible, remembered per device), decks as cards in a grid. The course prefix
// repeated in imported deck names («Computer Architecture - T01 …») is dropped inside its group.
const COLLAPSE_KEY = 'studyless.decks.collapsed';
const readCollapsed = () => { try { return new Set(JSON.parse(localStorage.getItem(COLLAPSE_KEY) || '[]')); } catch { return new Set(); } };
const writeCollapsed = (set) => { try { localStorage.setItem(COLLAPSE_KEY, JSON.stringify([...set])); } catch { /* ignore */ } };
const listState = { filter: 'all', q: '' };
export { shortDeckName };

function mountList() {
  occlusion();
  const data = store.getData();
  const now = Date.now();
  const counts = countsByDeck(data, now);
  const decks = [...data.decks].sort((a, b) => {
    const ea = deckExam(data, a)?.date || '9999'; const eb = deckExam(data, b)?.date || '9999';
    return ea.localeCompare(eb) || a.name.localeCompare(b.name, 'de', { numeric: true });
  });
  const anyDue = Object.values(counts).some((c) => c.due + c.new > 0);
  // Decks whose exam date has passed are archived: hidden here unless the archive is opened. Statistics keep counting them.
  const archived = decks.filter((d) => isArchivedDeck(data, d, now));
  const active = decks.filter((d) => !archived.includes(d));
  const moreBtn = h('button', { class: 'icon-btn lg', type: 'button', 'aria-label': 'Weitere Aktionen', title: 'Weitere Aktionen', onClick: () => {
    occlusion().then((occ) => openMenu(moreBtn, [
      { label: 'Neues Deck', icon: 'plus', onClick: () => openDeckDialog({}) },
      occ ? { label: 'Bildkarte', icon: 'grid', onClick: () => occ.openOcclusionEditor({ deckId: null }) } : null,
      { label: 'Probeklausur', icon: 'quiz', onClick: () => nav.go('quiz', { deckIds: active.map((d) => d.id) }) },
    ].filter(Boolean)));
  } }, icon('more', 16));
  const dueAll = active.reduce((sum, d) => sum + (counts[d.id]?.due || 0) + (counts[d.id]?.new || 0), 0);
  const header = pageHead({
    eyebrow: `${active.length} ${active.length === 1 ? 'Deck' : 'Decks'}, ${data.cards.length} Karten`, title: 'Decks',
    actions: [
      h('button', { class: 'btn', disabled: !anyDue, title: 'Mehrere Fächer abwechselnd lernen', onClick: () => openMixDialog() }, icon('shuffle', 14), 'Mix'),
      h('button', { class: 'btn', onClick: () => nav.openImport() }, icon('download', 14), 'Importieren'),
      moreBtn,
      h('button', { class: 'btn primary', onClick: () => openNewCard() }, 'Neue Karte', h('span', { class: 'hint' }, shortcut('N'))),
    ],
  });
  const rd = deckReadiness(data, decks, now);
  const collapsed = readCollapsed();
  const q = listState.q.toLowerCase();
  const visibleDeck = (d) => {
    const c = counts[d.id] || { due: 0, new: 0 };
    if (listState.filter === 'due' && !(c.due + c.new)) return false;
    if (q && !`${d.name} ${deckExam(data, d)?.course || ''} ${deckExam(data, d)?.title || ''}`.toLowerCase().includes(q)) return false;
    return true;
  };

  const starredBy = new Map();
  for (const c of data.cards) if (c.starred && !c.suspended) starredBy.set(c.deckId, (starredBy.get(c.deckId) || 0) + 1);
  // prefix: optional word before the count («Markierte»), hidden on phones so the button shrinks to star + count
  const starBtn = (n, deckIds, prefix = '', cls = '') => h('button', { class: `btn dk2-star ${cls}`.trim(), type: 'button', title: `${n} markierte ${n === 1 ? 'Karte' : 'Karten'} üben, ohne Einfluss auf den Lernplan`, 'aria-label': `${n} markierte Karten üben`, onClick: (ev) => { ev.stopPropagation(); nav.startSession({ practice: true, deckIds }); } }, icon('star', 13), prefix ? h('span', { class: 'dk2-star-l' }, prefix) : null, h('span', null, String(n)));
  const learnBtn = (n, label, onClick, cls = '') => h('button', { class: `btn dk2-learn ${cls}`.trim(), type: 'button', disabled: !n, onClick: (ev) => { ev.stopPropagation(); onClick(); } },
    icon('play', 12), h('span', null, label), n ? h('span', { class: 'dk2-learn-n' }, String(n)) : null);

  const deckCard = (d, exam) => {
    const c = counts[d.id] || { due: 0, new: 0 };
    const n = c.due + c.new;
    const { now: r = null, plan = null } = rd.get(d.id) || {};
    const total = cardsOfDeck(data, d.id).length;
    const menuBtn = h('button', { class: 'icon-btn plain dk2-menu', type: 'button', 'aria-label': 'Mehr', onClick: (ev) => { ev.stopPropagation(); openMenu(menuBtn, deckMenu(d, () => nav.go('decks'))); } }, icon('more', 16));
    const pct = r === null ? null : Math.round(r * 100);
    const open = () => nav.go('decks', { deckId: d.id });
    return h('div', { class: `dk2-card${n ? '' : ' done'}`, role: 'button', tabindex: '0', style: { '--c': deckColor(data, d) }, title: d.name, onClick: open, onKeydown: (ev) => { if (ev.key === 'Enter' && ev.target === ev.currentTarget) open(); } },
      h('div', { class: 'dk2-top' }, h('i', { class: 'dk2-dot' }), h('span', { class: 'dk2-name' }, shortDeckName(d.name, exam?.course)), menuBtn),
      h('div', { class: 'dk2-ready', title: readinessTitle(r, plan) },
        h('span', { class: 'dk2-bar' }, plan != null ? h('b', { style: { width: `${Math.round(Math.max(plan, r ?? 0) * 100)}%` } }) : null, h('i', { style: { width: `${pct ?? 0}%` } })),
        h('span', { class: `dk2-pct${r != null && r < 0.7 ? ' weak' : ''}` }, pct === null ? '–' : `${pct} %`)),
      h('div', { class: 'dk2-foot' },
        h('span', { class: 'dk2-counts' },
          n ? [c.due ? h('span', { class: 'due' }, h('b', null, String(c.due)), ' fällig') : null, c.new ? h('span', null, h('b', null, String(c.new)), ' neu') : null]
            : h('span', { class: 'dk2-ok' }, icon('check', 12), `${total} ${total === 1 ? 'Karte' : 'Karten'}`)),
        h('span', { class: 'dk2-acts' },
          starredBy.get(d.id) ? starBtn(starredBy.get(d.id), [d.id]) : null,
          n ? learnBtn(n, 'Lernen', () => nav.startSession({ deckIds: [d.id] })) : null)));
  };

  const renderGroups = (list, extra = '') => {
    const groups = [];
    for (const d of list) {
      const e = deckExam(data, d);
      const key = e?.id || 'none';
      let g = groups.find((x) => x.key === key);
      if (!g) { g = { key, exam: e, items: [] }; groups.push(g); }
      g.items.push(d);
    }
    const sections = groups.map((g) => {
      const shown = g.items.filter(visibleDeck);
      if (!shown.length) return null;
      const left = g.exam ? examDaysLeft(data, g.exam, now) : null;
      const due = g.items.reduce((sum, d) => sum + (counts[d.id]?.due || 0), 0);
      const neu = g.items.reduce((sum, d) => sum + (counts[d.id]?.new || 0), 0);
      const cards = g.items.reduce((sum, d) => sum + cardsOfDeck(data, d.id).length, 0);
      const stars = g.items.reduce((sum, d) => sum + (starredBy.get(d.id) || 0), 0);
      const isOpen = !!q || !collapsed.has(g.key);
      const toggle = () => { if (collapsed.has(g.key)) collapsed.delete(g.key); else collapsed.add(g.key); writeCollapsed(collapsed); store.notify('decks'); };
      return h('section', { class: `dk2-group${isOpen ? ' open' : ''}`, style: { '--c': g.exam?.color || 'var(--faint)' } },
        h('div', { class: 'dk2-ghead', role: 'button', tabindex: '0', 'aria-expanded': String(isOpen), onClick: toggle, onKeydown: (ev) => { if ((ev.key === 'Enter' || ev.key === ' ') && ev.target === ev.currentTarget) { ev.preventDefault(); toggle(); } } },
          h('span', { class: 'dk2-chev' }, icon('chevR', 14)),
          h('i', { class: 'dk2-gbar' }),
          h('div', { class: 'dk2-gtitle' },
            h('b', { class: 'ellip' }, g.exam ? g.exam.course : 'Ohne Prüfung'),
            h('span', { class: 'dk2-gsub ellip' }, [g.exam?.title || null, `${g.items.length} ${g.items.length === 1 ? 'Deck' : 'Decks'}`, `${cards} Karten`].filter(Boolean).join(', '))),
          g.exam ? h('span', { class: `dk2-when${isSoon(left) ? ' soon' : ''}` }, h('b', null, left < 0 ? formatDateDe(g.exam.date) : countdownShort(left)), left >= 0 ? h('small', null, isoShort(g.exam.date)) : null) : h('span'),
          h('span', { class: 'dk2-gnums' },
            h('span', { class: due ? 'due' : 'zero' }, h('b', null, String(due)), h('small', null, 'fällig')),
            h('span', { class: neu ? '' : 'zero' }, h('b', null, String(neu)), h('small', null, 'neu'))),
          h('span', { class: 'dk2-gact' },
            g.exam && left >= 0 ? h('button', { class: 'icon-btn', type: 'button', title: 'Probeklausur', 'aria-label': 'Probeklausur', onClick: (ev) => { ev.stopPropagation(); nav.go('quiz', { examId: g.exam.id }); } }, icon('quiz', 15)) : null,
            stars ? starBtn(stars, g.items.map((d) => d.id), 'Markierte', 'lg') : null,
            learnBtn(due + neu, 'Alle lernen', () => nav.startSession({ deckIds: g.items.map((d) => d.id) }), 'lg'))),
        isOpen ? h('div', { class: 'dk2-grid' }, shown.map((d) => deckCard(d, g.exam))) : null);
    }).filter(Boolean);
    return h('div', { class: `dk2-groups ${extra}`.trim() }, sections.length ? sections : h('div', { class: 'dk2-none' }, listState.filter === 'due' ? 'Nichts fällig.' : 'Keine Decks gefunden.'));
  };

  const search = h('input', { class: 'input', type: 'search', placeholder: 'Decks filtern', value: listState.q, 'aria-label': 'Decks filtern', spellcheck: 'false' });
  let searchT = null;
  search.addEventListener('input', () => { clearTimeout(searchT); searchT = setTimeout(() => { listState.q = search.value.trim(); store.notify('decks'); requestAnimationFrame(() => { const el = document.querySelector('.dk2-tools input'); if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } }); }, 160); });
  const tools = h('div', { class: 'dk2-tools' },
    segmented([{ value: 'all', label: 'Alle' }, { value: 'due', label: dueAll ? `Fällig ${dueAll}` : 'Fällig' }], listState.filter, (v) => { listState.filter = v; store.notify('decks'); }),
    h('div', { class: 'search' }, icon('search', 14), search),
    h('span', { class: 'spacer' }),
    h('button', { class: 'btn ghost sm', type: 'button', onClick: () => {
      const keys = [...new Set(active.map((d) => deckExam(data, d)?.id || 'none'))];
      const allClosed = keys.every((k) => collapsed.has(k));
      keys.forEach((k) => (allClosed ? collapsed.delete(k) : collapsed.add(k)));
      writeCollapsed(collapsed); store.notify('decks');
    } }, icon('chevD', 13), 'Alle auf/zu'));

  let body;
  if (!decks.length) {
    body = emptyState({ iconName: 'layers', title: 'Noch keine Decks', text: 'Anki-Paket, Textdatei oder ein eigenes Deck.',
      actions: [h('button', { class: 'btn', onClick: () => nav.openImport() }, icon('download', 14), 'Importieren'), h('button', { class: 'btn', onClick: () => openDeckDialog({}) }, 'Neues Deck')] });
  } else {
    body = h('div', { class: 'deck-sections' });
    if (active.length) body.append(tools, renderGroups(active));
    else body.append(emptyState({ iconName: 'layers', title: 'Keine aktiven Decks', text: 'Alle Prüfungen sind vorbei, die Decks liegen im Archiv.', actions: [h('button', { class: 'btn', onClick: () => openDeckDialog({}) }, 'Neues Deck')] }));
    if (archived.length) {
      const open = archiveOpen;
      const toggle = h('button', { class: 'archive-toggle', 'aria-expanded': String(open), onClick: () => { archiveOpen = !archiveOpen; store.notify('decks'); } },
        icon(open ? 'chevD' : 'chevR', 14), h('span', null, 'Archiv'), h('span', { class: 'small tnum' }, (() => { const n = archived.reduce((c, d) => c + cardsOfDeck(data, d.id).length, 0); return `${archived.length} ${archived.length === 1 ? 'Deck' : 'Decks'}, ${n} ${n === 1 ? 'Karte' : 'Karten'}`; })()));
      body.append(h('section', { class: 'archive' }, toggle, open ? renderGroups(archived, 'archived') : null));
    }
  }
  return { el: h('div', { class: 'page dk-page dk2-page' }, header, body) };
}

/** Mix mode as a compact add-on: pick subjects, interleave them in one session. */
let mixSelected = null;
export function openMixDialog() {
  const data = store.getData();
  const now = Date.now();
  const counts = countsByExam(data, now);
  const keysWithDecks = new Set(data.decks.map((d) => (d.examId && data.exams.some((e) => e.id === d.examId) ? d.examId : 'none')));
  const items = sortedExams(data).filter((e) => keysWithDecks.has(e.id) && examDaysLeft(data, e, now) >= -7).map((e) => ({ key: e.id, exam: e, c: counts[e.id] }));
  if (keysWithDecks.has('none')) items.push({ key: 'none', exam: null, c: counts.none });
  if (!mixSelected) mixSelected = new Set(items.filter((i) => i.c.due + i.c.new > 0).map((i) => i.key));
  mixSelected = new Set([...mixSelected].filter((k) => items.some((i) => i.key === k)));
  const grid = h('div', { class: 'mix-chips' });
  const startBtn = h('button', { class: 'btn primary', onClick: start });
  function paint() {
    grid.replaceChildren(...items.map((i) => {
      const on = mixSelected.has(i.key);
      const n = i.c.due + i.c.new;
      return h('button', { class: `mix-chip ${on ? 'on' : ''}`, role: 'checkbox', 'aria-checked': String(on), disabled: !n, style: { '--c': i.exam?.color || 'var(--faint)' },
        onClick: () => { if (on) mixSelected.delete(i.key); else mixSelected.add(i.key); paint(); } },
      h('span', { class: `check ${on ? 'on' : ''}` }, icon('check', 11)),
      h('span', { class: 'grow ellip' }, i.exam ? examName(i.exam) : 'Ohne Prüfung'),
      h('span', { class: 'tnum small' }, String(n)));
    }));
    let n = 0;
    items.forEach((i) => { if (mixSelected.has(i.key)) n += i.c.due + i.c.new; });
    startBtn.replaceChildren(icon('shuffle', 14), n ? `${n} Karten mischen` : 'Mix starten');
    startBtn.disabled = !n;
  }
  function start() {
    const examIds = items.filter((i) => mixSelected.has(i.key)).map((i) => i.key);
    if (!examIds.length) return;
    dlg.close();
    nav.startSession({ mix: true, examIds });
  }
  const dlg = openDialog({
    title: 'Mix-Sitzung', subtitle: 'Fächer abwechselnd lernen', width: 480,
    body: items.length ? grid : h('div', { class: 'small' }, 'Noch keine Decks mit Prüfung.'),
    footer: [h('button', { class: 'btn ghost', onClick: () => { mixSelected = mixSelected.size === items.length ? new Set() : new Set(items.map((i) => i.key)); paint(); } }, 'Alle'), h('span', { class: 'spacer' }), h('button', { class: 'btn', onClick: () => dlg.close() }, 'Abbrechen'), startBtn],
  });
  paint();
  return dlg;
}

function deckMenu(d, afterDelete, afterReset = afterDelete) {
  return [
    occlusionMod ? { label: 'Bildkarte', icon: 'grid', onClick: () => occlusionMod.openOcclusionEditor({ deckId: d.id }) } : null,
    { label: 'Probeklausur', icon: 'quiz', onClick: () => nav.go('quiz', { deckIds: [d.id] }) },
    { sep: true },
    { label: 'Umbenennen', icon: 'edit', onClick: () => openDeckDialog({ deck: d, focus: 'name' }) },
    { label: 'Prüfung ändern', icon: 'calendar', onClick: () => openDeckDialog({ deck: d, focus: 'exam' }) },
    { label: 'Farbe ändern', icon: 'palette', onClick: () => openDeckDialog({ deck: d, focus: 'name' }) },
    { label: 'Lernfortschritt zurücksetzen …', icon: 'undo', danger: true, onClick: async () => {
      const result = await store.resetDeck(d.id);
      if (result) { toast(`${result.cards} ${result.cards === 1 ? 'Karte' : 'Karten'} zurückgesetzt`); afterReset?.(); }
    } },
    { sep: true },
    { label: 'Deck löschen …', icon: 'trash', danger: true, onClick: async () => { if (await store.deleteDeck(d.id)) (afterDelete || (() => {}))(); } },
  ].filter(Boolean);
}

function mountBrowser(params) {
  const data = store.getData();
  if (!occlusionMod) occlusion();
  const deck = deckById(data, params.deckId);
  if (bs.deckId !== deck.id || params.q !== undefined || params.cardId) {
    bs.deckId = deck.id; bs.q = params.q || ''; bs.filter = 'all'; bs.limit = 100;
  }
  const target = params.cardId ? data.cards.find((c) => c.id === params.cardId && c.deckId === deck.id) : null;
  const exam = deckExam(data, deck);
  const now = Date.now();
  const hr = dayStartOf(data);
  const startDay = dayNumber(now, hr);
  const endMs = startOfDayMs(startDay + 1, hr);
  const all = cardsOfDeck(data, deck.id);
  if (target) bs.limit = Math.max(bs.limit, all.indexOf(target) + 1);
  const cnt = {
    all: all.length,
    due: all.filter((c) => !c.suspended && c.state !== 'new' && (c.due ?? 0) < endMs).length,
    new: all.filter((c) => !c.suspended && c.state === 'new').length,
    susp: all.filter((c) => c.suspended).length,
    star: all.filter((c) => c.starred).length,
  };
  const starLive = all.filter((c) => c.starred && !c.suspended).length;

  const menuBtn = h('button', { class: 'icon-btn lg', 'aria-label': 'Mehr', onClick: () => openMenu(menuBtn, deckMenu(deck, () => nav.go('decks'), () => nav.go('decks', { deckId: deck.id }))) }, icon('more', 16));
  const header = h('header', { class: 'page-head' },
    h('div', null,
      h('div', { class: 'crumbs' }, h('button', { onClick: () => nav.go('decks') }, icon('chevL', 12), 'Decks')),
      h('h1', { class: 'h1' }, deck.name),
      h('div', { class: 'dk-meta' }, h('i', { class: 'td-sq', style: { '--c': deckColor(data, deck) } }), h('span', null, `${exam ? `${examName(exam)}, ${isoShort(exam.date)}` : 'Keine Prüfung'}, `, h('span', { class: 'tnum' }, `${cnt.all} Karten`)))),
    h('div', { class: 'head-actions' },
      starLive ? h('button', { class: 'btn dk2-star', title: 'Nur die markierten Karten üben, auch wenn sie nicht fällig sind. Der Lernplan bleibt unverändert.', onClick: () => nav.startSession({ practice: true, deckIds: [deck.id] }) }, icon('star', 13), `Markierte ${starLive}`) : null,
      h('button', { class: 'btn', disabled: cnt.due + cnt.new === 0, onClick: () => nav.startSession({ deckIds: [deck.id] }) }, icon('play', 12), 'Lernen'),
      h('button', { class: 'btn', disabled: !cnt.all, onClick: () => nav.go('quiz', { deckIds: [deck.id] }) }, icon('quiz', 14), 'Probeklausur'),
      occlusionButton(deck.id),
      h('button', { class: 'btn primary', onClick: () => openNewCard({ deckId: deck.id }) }, icon('plus', 14), 'Neue Karte'),
      menuBtn));

  const search = h('input', { class: 'input', type: 'search', placeholder: 'In diesem Deck suchen', value: bs.q, 'aria-label': 'Karten durchsuchen', spellcheck: 'false' });
  const filterSeg = segmented([
    { value: 'all', label: `Alle ${cnt.all}` }, { value: 'due', label: `Fällig ${cnt.due}` },
    { value: 'new', label: `Neu ${cnt.new}` }, { value: 'star', label: `Markiert ${cnt.star}` }, { value: 'susp', label: `Pausiert ${cnt.susp}` },
  ], bs.filter, (v) => { bs.filter = v; bs.limit = 100; paintList(); });
  const toolbar = h('div', { class: 'toolbar' }, h('div', { class: 'search' }, icon('search', 14), search), filterSeg);
  const list = h('div', { class: 'card-list' });
  const panel = h('section', { class: 'panel' }, h('div', { class: 'card-head' }, h('span', null, 'Vorderseite'), h('span', null, 'Rückseite'), h('span', null, 'Status'), h('span')), list);

  function matches(c) {
    if (bs.filter === 'due' && !(!c.suspended && c.state !== 'new' && (c.due ?? 0) < endMs)) return false;
    if (bs.filter === 'new' && !(!c.suspended && c.state === 'new')) return false;
    if (bs.filter === 'susp' && !c.suspended) return false;
    if (bs.filter === 'star' && !c.starred) return false;
    if (bs.q) {
      const t = `${plainText(c.front)} ${plainText(c.back)}`.toLowerCase();
      if (!bs.q.toLowerCase().split(/\s+/).every((tok) => t.includes(tok))) return false;
    }
    return true;
  }
  function paintList() {
    const rows = all.filter(matches);
    list.textContent = '';
    if (!rows.length) {
      list.append(h('div', { class: 'pal-empty' }, !all.length ? 'Dieses Deck ist noch leer.' : bs.filter === 'star' && !bs.q ? 'Noch keine Karte markiert. Markieren geht mit dem Stern hier oder mit S in der Lernsitzung.' : 'Keine Karten gefunden.'));
      if (!all.length) list.append(h('div', { style: 'text-align:center;padding-bottom:28px' }, h('button', { class: 'btn', onClick: () => openNewCard({ deckId: deck.id }) }, 'Erste Karte hinzufügen')));
      return;
    }
    rows.slice(0, bs.limit).forEach((c) => {
      const st = cardStatus(c, endMs, startDay, hr);
      const occ = c.kind === 'occlusion' && occlusionMod;
      const row = h('div', { class: `card-row ${c.suspended ? 'susp' : ''}${occ ? ' occ' : ''}${target === c ? ' hl' : ''}`, dataset: { cardId: c.id }, onDblclick: () => openEditCard(c.id) },
        occ ? h('div', { class: 'cr-text cr-occ', title: plainText(c.front) }, occlusionMod.occlusionThumb(c), h('span', null, plainText(c.front, 80)))
          : renderCardField(h('div', { class: 'cr-text cardtext', title: plainText(c.front) }), c.front),
        renderCardField(h('div', { class: 'cr-text back cardtext' }), c.back),
        h('div', { class: 'cr-meta' }, h('span', { class: `tag ${c.suspended ? 'warn' : c.state === 'new' ? 'accent' : ''}` }, st.label), st.due ? h('span', null, st.due) : null),
        h('div', { class: 'cr-actions' },
          h('button', { class: `icon-btn plain cr-star${c.starred ? ' on' : ''}`, title: c.starred ? 'Markierung entfernen' : 'Markieren', 'aria-label': c.starred ? 'Markierung entfernen' : 'Markieren', 'aria-pressed': String(!!c.starred), onClick: () => store.toggleStar(c.id) }, icon('star', 14)),
          h('button', { class: 'icon-btn plain', title: 'Bearbeiten', 'aria-label': 'Bearbeiten', onClick: () => openEditCard(c.id) }, icon('edit', 14)),
          h('button', { class: 'icon-btn plain', title: c.suspended ? 'Fortsetzen' : 'Pausieren', 'aria-label': c.suspended ? 'Fortsetzen' : 'Pausieren', onClick: () => store.updateCard(c.id, { suspended: !c.suspended }) }, icon(c.suspended ? 'play' : 'pause', 14)),
          h('button', { class: 'icon-btn plain', title: 'Löschen', 'aria-label': 'Löschen', onClick: () => deleteCardUndoable(c) }, icon('trash', 14))));
      list.append(row);
      if (target === c) requestAnimationFrame(() => setTimeout(() => row.scrollIntoView({ block: 'center', behavior: 'smooth' }), 60));
    });
    if (rows.length > bs.limit) list.append(h('div', { style: 'padding:12px;text-align:center' }, h('button', { class: 'btn sm', onClick: () => { bs.limit += 200; paintList(); } }, `Weitere ${Math.min(200, rows.length - bs.limit)} anzeigen (${rows.length - bs.limit} übrig)`)));
  }
  search.addEventListener('input', () => { bs.q = search.value.trim(); bs.limit = 100; paintList(); });
  paintList();
  return { el: h('div', { class: 'page' }, header, toolbar, panel) };
}
