// In-memory data store with debounced persistence (window.api, or localStorage when previewed in a browser).
import { newCardFields } from './scheduler.js';
import { applyOperations, bootstrapOperations, mergeOperations, operationsForDiff, reassignDevice, ENTITY_TYPES } from './oplog.js';
import { confirmDialog } from '../views/ui.js';
import { normBlock, pickBlock } from './blocks.js';
import { normCheckin, entryForDate } from './checkin.js';
import { normSession } from './study.js';

const LS_KEY = 'studyless-data';
export const DATA_VERSION = 4;
const LEGACY_LS_KEY = 'exam-anki-data';
const hasApi = () => typeof window !== 'undefined' && !!window.api && typeof window.api.load === 'function';

let data = null;
const subs = new Set();
let timer = null;
let dirty = false;
let lastObserved = null;

const uuid = () => (globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`);

export const EXAM_COLORS = ['#4F46E5', '#0EA5E9', '#10B981', '#F59E0B', '#F43F5E', '#8B5CF6', '#14B8A6', '#EC4899'];

const DEFAULT_SETTINGS = { targetRetention: 0.92, maxNewPerDay: 40, dayStartHour: 4, theme: 'dark' };

function iso(offsetDays) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

const emptyData = () => ({ version: DATA_VERSION, settings: { ...DEFAULT_SETTINGS, theme: 'system' }, exams: [], decks: [], cards: [], reviews: [] });

function normalise(d) {
  d = d && typeof d === 'object' ? d : emptyData();
  d.version ||= 1;
  d.settings = { ...DEFAULT_SETTINGS, ...(d.settings || {}) };
  for (const k of ['reviews', ...ENTITY_TYPES]) if (!Array.isArray(d[k])) d[k] = [];
  d.tombstones ||= Object.fromEntries(ENTITY_TYPES.map((k) => [k, []]));
  if (!Array.isArray(d.reviewTombstones)) d.reviewTombstones = [];
  if (!Array.isArray(d.ops)) d.ops = [];
  for (const k of ENTITY_TYPES) if (!Array.isArray(d.tombstones[k])) d.tombstones[k] = [];
  return d;
}

export async function load() {
  let d = null;
  if (hasApi()) {
    d = await window.api.load();
  } else {
    try {
      let stored = localStorage.getItem(LS_KEY);
      if (!stored) {
        stored = localStorage.getItem(LEGACY_LS_KEY);
        if (stored) {
          localStorage.setItem(LS_KEY, stored);
          localStorage.removeItem(LEGACY_LS_KEY);
        }
      }
      d = JSON.parse(stored || 'null');
    } catch { d = null; }
    if (!d) d = emptyData();
  }
  // Data version 4 (Studyless 3.0): keep one copy of the untouched profile before it is raised. Electron already did this in the main process.
  const raisesVersion = d && typeof d === 'object' && (d.version || 1) < DATA_VERSION;
  if (raisesVersion && (d.exams?.length || d.cards?.length || d.ops?.length)) { try { await backupBefore('v3', d); } catch (e) { console.error('pre-3.0 backup failed', e); } }
  data = normalise(d);
  const hadOperationLog = Array.isArray(data.ops) && data.ops.length > 0;
  if (!data.ops.length) data.ops = bootstrapOperations(data);
  data = applyOperations(data, data.ops, { localTheme: data.settings.theme });
  lastObserved = structuredClone(data);
  if (hasApi() && (!hadOperationLog || raisesVersion)) { dirty = true; timer = setTimeout(flush, 400); }
  if (!hasApi()) markDirty();
  return data;
}

export const getData = () => data;
export const settings = () => data.settings;

export function subscribe(fn) { subs.add(fn); return () => subs.delete(fn); }
export function notify(reason) { for (const fn of [...subs]) { try { fn(reason); } catch (e) { console.error(e); } } }

export async function flush() {
  clearTimeout(timer);
  timer = null;
  if (!dirty || !data) return;
  dirty = false;
  try {
    if (hasApi()) await window.api.save(data);
    else localStorage.setItem(LS_KEY, JSON.stringify(data));
  } catch (e) { console.error('save failed', e); dirty = true; }
}

/** Mark data as changed (debounced save, 400 ms) without notifying subscribers. */
export function markDirty() {
  if (data) {
    const previous = lastObserved || structuredClone(data);
    operationsForDiff(previous, data, currentDeviceId() || 'browser');
    lastObserved = structuredClone(data);
  }
  dirty = true;
  clearTimeout(timer);
  timer = setTimeout(flush, 400);
}
export const save = markDirty;

/** The id new operations are written under: window.api.deviceId, or the one taken over when pairing (until the reload). */
let adoptedDeviceId = null;
const currentDeviceId = () => adoptedDeviceId || globalThis.window?.api?.deviceId;
function stamp(record) { record.updatedAt = Date.now(); record.updatedBy = currentDeviceId() || 'local'; }
function tombstone(type, id) {
  const list = data.tombstones[type] || (data.tombstones[type] = []);
  list.push({ id, updatedAt: Date.now(), updatedBy: currentDeviceId() || 'local' });
}

/** Mark dirty and notify subscribers (views re-render). */
export function commit(reason) { markDirty(); notify(reason); }

export function replaceData(next) {
  const profile = data?.profile;
  data = normalise(next);
  if (profile) data.profile = { ...data.profile, ...profile }; // who uses this device does not change with a backup
  if (!data.ops.length) data.ops = bootstrapOperations(data);
  data = applyOperations(data, data.ops, { localTheme: data.settings.theme });
  lastObserved = structuredClone(data);
  commit('replace');
}

/**
 * Pairing with a sync token issued for another device id: this device's operations move to that id (data that never
 * synced only; the caller checks). A backup of data.json comes first, the result is on disk when this resolves.
 */
export async function adoptDeviceId(from, to) {
  if (!hasApi()) throw new Error('Nur in der Desktop-App verfügbar');
  await flush(); // pending edits go into the backup too
  await backupBefore('pair', data);
  const next = reassignDevice(data, from, to);
  await window.api.save(next);
  data = next;
  lastObserved = structuredClone(data);
  dirty = false;
  adoptedDeviceId = to;
  return data;
}

export function applyRemoteOperations(incoming) {
  const theme = data.settings.theme;
  data.ops = mergeOperations(data.ops || [], incoming || []);
  data = applyOperations(data, data.ops, { localTheme: theme });
  lastObserved = structuredClone(data);
  commit('sync');
  return data;
}

if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', () => { flush(); });
  window.addEventListener('pagehide', () => { flush(); });
}

// ---- exams ----------------------------------------------------------------
export function addExam(fields) {
  const exam = {
    id: uuid(), course: '', title: '', date: iso(30), time: '', location: '', note: '',
    color: EXAM_COLORS.find((c) => !data.exams.some((e) => e.color === c)) || EXAM_COLORS[0], tentative: false, ...fields,
  };
  stamp(exam);
  data.exams.push(exam);
  commit('exam');
  return exam;
}
export function updateExam(id, patch) {
  const e = data.exams.find((x) => x.id === id);
  if (e) { Object.assign(e, patch); stamp(e); commit('exam'); }
  return e;
}
export async function deleteExam(id) {
  const e = data.exams.find((x) => x.id === id);
  if (!e) return false;
  const linked = data.decks.filter((d) => d.examId === id);
  const ok = await confirmDialog({
    title: 'Prüfung löschen?',
    message: linked.length
      ? `„${e.course}, ${e.title}“ wird gelöscht. ${linked.length === 1 ? 'Das zugehörige Deck bleibt' : `Die ${linked.length} zugehörigen Decks bleiben`} erhalten, hat aber keine Prüfung mehr.`
      : `„${e.course}, ${e.title}“ wird gelöscht.`,
    confirmLabel: 'Löschen', danger: true,
  });
  if (!ok) return false;
  deleteExamNow(id);
  return true;
}
export function deleteExamNow(id) {
  if (!data.exams.some((x) => x.id === id)) return false;
  const linked = data.decks.filter((d) => d.examId === id);
  linked.forEach((d) => { d.examId = null; });
  linked.forEach(stamp);
  tombstone('exams', id);
  data.exams = data.exams.filter((x) => x.id !== id);
  commit('exam');
  return true;
}

// ---- decks ----------------------------------------------------------------
export function addDeck({ name, examId = null, color = null }) {
  const deck = { id: uuid(), name: name.trim(), examId: examId || null, createdAt: Date.now(), ...(color ? { color } : {}) };
  stamp(deck);
  data.decks.push(deck);
  commit('deck');
  return deck;
}
export function updateDeck(id, patch) {
  const d = data.decks.find((x) => x.id === id);
  if (d) { Object.assign(d, patch); stamp(d); commit('deck'); }
  return d;
}
/** Delete a deck with all its cards and their reviews (asks for confirmation). */
export async function deleteDeck(id) {
  const d = data.decks.find((x) => x.id === id);
  if (!d) return false;
  const n = data.cards.filter((c) => c.deckId === id).length;
  const ok = await confirmDialog({
    title: 'Deck löschen?',
    message: `„${d.name}“ und ${n === 1 ? 'die 1 Karte' : `alle ${n} Karten`} samt Lernverlauf werden unwiderruflich gelöscht.`,
    confirmLabel: 'Deck löschen', danger: true,
  });
  if (!ok) return false;
  removeDeckNow(id);
  return true;
}
/** Reset a deck's learning progress without deleting its cards or deck. */
export async function resetDeck(id) {
  const deck = data.decks.find((x) => x.id === id);
  if (!deck) return false;
  const cards = data.cards.filter((c) => c.deckId === id);
  if (!cards.length) return false;
  const cardIds = new Set(cards.map((c) => c.id));
  const reviews = data.reviews.filter((r) => cardIds.has(r.cardId));
  const ok = await confirmDialog({
    title: 'Lernfortschritt zurücksetzen?',
    message: `Alle ${cards.length} Karten in „${deck.name}“ werden wieder auf „Neu“ gesetzt. ${reviews.length ? `${reviews.length} Lernverläufe werden gelöscht. ` : ''}Kartentexte und Pausierungen bleiben erhalten.`,
    confirmLabel: 'Deck zurücksetzen', danger: true,
  });
  if (!ok) return false;
  for (const card of cards) {
    const suspended = !!card.suspended;
    Object.assign(card, newCardFields(), { suspended });
    stamp(card);
  }
  const retracted = new Set(data.reviewTombstones);
  reviews.forEach((review) => { if (review.id) retracted.add(review.id); });
  data.reviewTombstones = [...retracted];
  data.reviews = data.reviews.filter((r) => !cardIds.has(r.cardId));
  commit('deck-reset');
  return { cards: cards.length, reviews: reviews.length };
}
export function removeDeckNow(id) {
  const ids = new Set(data.cards.filter((c) => c.deckId === id).map((c) => c.id));
  data.cards = data.cards.filter((c) => c.deckId !== id);
  data.reviews = data.reviews.filter((r) => !ids.has(r.cardId));
  data.decks = data.decks.filter((x) => x.id !== id);
  tombstone('decks', id);
  ids.forEach((cardId) => tombstone('cards', cardId));
  commit('deck');
}

// ---- cards ----------------------------------------------------------------
/** Add cards to a deck. Returns the new card ids. */
export function addCards(deckId, items) {
  const now = Date.now();
  const ids = [];
  for (const it of items) {
    const card = { id: uuid(), deckId, front: it.front, back: it.back, createdAt: now, ...newCardFields() };
    // image occlusion cards carry their kind and mask spec from the start (one commit, one set of ops)
    if (it.kind === 'occlusion' && typeof it.occlusion === 'string') { card.kind = 'occlusion'; card.occlusion = it.occlusion; }
    stamp(card);
    data.cards.push(card);
    ids.push(card.id);
  }
  commit('cards');
  return ids;
}
export function updateCard(id, patch) {
  const c = data.cards.find((x) => x.id === id);
  if (c) { Object.assign(c, patch); stamp(c); commit('cards'); }
  return c;
}
/** Star or unstar a card (Markiert). Returns the new state. */
export function toggleStar(id) {
  const c = data.cards.find((x) => x.id === id);
  if (!c) return false;
  updateCard(id, { starred: !c.starred });
  return !!c.starred;
}
export function deleteCard(id) { return deleteCards([id]); }
export function deleteCards(ids) {
  const set = new Set(ids);
  data.cards = data.cards.filter((c) => !set.has(c.id));
  data.reviews = data.reviews.filter((r) => !set.has(r.cardId));
  set.forEach((id) => tombstone('cards', id));
  commit('cards');
}

// ---- todos ----------------------------------------------------------------
export function addTodo({ title, dueDate = '', notes = '' }) {
  const todo = { id: uuid(), title: String(title || '').trim(), dueDate, notes, completed: false, createdAt: Date.now() };
  stamp(todo); data.todos.push(todo); commit('todos'); return todo;
}
export function updateTodo(id, patch) {
  const todo = data.todos.find((x) => x.id === id);
  if (todo) { Object.assign(todo, patch); stamp(todo); commit('todos'); }
  return todo;
}
export function deleteTodo(id) {
  if (!data.todos.some((x) => x.id === id)) return false;
  data.todos = data.todos.filter((x) => x.id !== id); tombstone('todos', id); commit('todos'); return true;
}

// ---- calendar: calendars, events, Wochenplan blocks -------------------------
const CAL_KINDS = { calendars: 'calendars', events: 'events', blocks: 'blocks' };
/** Run a mutation and persist it. If the operation log rejects the result, restore the previous rows and rethrow,
 *  so one bad value can never leave the store in a state where every later change fails too. */
function transact(kind, fn) {
  const rows = structuredClone(data[kind]);
  const tombs = structuredClone(data.tombstones[kind] || []);
  try { const out = fn(); commit(kind); return out; }
  catch (e) { data[kind] = rows; data.tombstones[kind] = tombs; throw e; }
}
const known = (kind) => { if (!ENTITY_TYPES.includes(kind) || !Array.isArray(data?.[kind])) throw new Error(`Unbekannte Entität: ${kind}`); };
/** Add a row to any synced entity. `fields.id` sets the id (dayreviews: ISO date, blobs: SHA-256); otherwise a UUID is used. */
export function addRow(kind, fields) {
  known(kind);
  return transact(kind, () => { const row = { id: uuid(), ...fields, createdAt: Date.now() }; stamp(row); data[kind].push(row); return row; });
}
export function updateRow(kind, id, patch) {
  known(kind);
  return transact(kind, () => { const row = data[kind].find((x) => x.id === id); if (row) { Object.assign(row, patch); stamp(row); } return row; });
}
export function deleteRow(kind, id) {
  known(kind);
  if (!data[kind].some((x) => x.id === id)) return false;
  return transact(kind, () => { data[kind] = data[kind].filter((x) => x.id !== id); tombstone(kind, id); return true; });
}
export const addCalendar = ({ name, color = '#5458E8', icloudUrl = '', primary = false }) => addRow(CAL_KINDS.calendars, { name: String(name || 'Kalender').trim().slice(0, 240), color, icloudUrl, primary: !!primary, hidden: false });
export const updateCalendar = (id, patch) => updateRow(CAL_KINDS.calendars, id, patch);
export function deleteCalendar(id) {
  for (const e of data.events.filter((x) => x.calendarId === id)) { data.events = data.events.filter((x) => x.id !== e.id); tombstone('events', e.id); }
  commit('events');
  return deleteRow(CAL_KINDS.calendars, id);
}
/** Mark one calendar as primary (where new events go by default). */
export function setPrimaryCalendar(id) {
  for (const c of data.calendars) { const want = c.id === id; if (!!c.primary !== want) { c.primary = want; stamp(c); } }
  commit('calendars');
}
export const addEvent = (fields) => addRow(CAL_KINDS.events, { calendarId: '', title: '', start: '', end: '', allDay: false, location: '', notes: '', color: '', icloudUid: '', recurring: false, ...fields });
export const updateEvent = (id, patch) => updateRow(CAL_KINDS.events, id, patch);
export const deleteEvent = (id) => deleteRow(CAL_KINDS.events, id);
/** Blocks are validated before they reach the log; invalid input throws an Error with a readable message. */
export const addBlock = (fields) => addRow(CAL_KINDS.blocks, normBlock(fields));
export function updateBlock(id, patch) {
  const row = data.blocks.find((x) => x.id === id);
  if (!row) return undefined;
  return updateRow(CAL_KINDS.blocks, id, normBlock({ ...row, ...patch }));
}
export const deleteBlock = (id) => deleteRow(CAL_KINDS.blocks, id);
/** Delete several blocks in one step. Returns snapshots that restoreBlocks() can bring back. */
export function deleteBlocks(ids) {
  const set = new Set(ids);
  const gone = data.blocks.filter((b) => set.has(b.id));
  if (!gone.length) return [];
  transact(CAL_KINDS.blocks, () => { data.blocks = data.blocks.filter((b) => !set.has(b.id)); gone.forEach((b) => tombstone(CAL_KINDS.blocks, b.id)); });
  return gone.map((b) => ({ ...pickBlock(b), createdAt: b.createdAt }));
}
/** Re-create blocks from deleteBlocks() snapshots (new ids, a deleted id stays deleted in the log). */
export function restoreBlocks(snapshots) {
  return transact(CAL_KINDS.blocks, () => snapshots.map((snap) => {
    const row = { id: uuid(), ...normBlock(snap), createdAt: snap.createdAt || Date.now() };
    stamp(row); data.blocks.push(row); return row;
  }));
}

// ---- daily check-ins --------------------------------------------------------
/** Save the check-in of one day. A day has one entry: an existing one is updated, duplicates from other devices are removed. */
export function saveCheckin(date, fields) {
  const clean = normCheckin({ ...fields, date });
  const current = entryForDate(data.checkins, date);
  return transact('checkins', () => {
    for (const other of data.checkins.filter((c) => c.date === date && c.id !== current?.id)) tombstone('checkins', other.id);
    data.checkins = data.checkins.filter((c) => c.date !== date || c.id === current?.id);
    if (current) { Object.assign(current, clean); stamp(current); return current; }
    const row = { id: uuid(), ...clean, createdAt: Date.now() };
    stamp(row); data.checkins.push(row); return row;
  });
}
export function deleteCheckin(date) {
  const ids = data.checkins.filter((c) => c.date === date).map((c) => c.id);
  if (!ids.length) return false;
  return transact('checkins', () => { data.checkins = data.checkins.filter((c) => c.date !== date); ids.forEach((id) => tombstone('checkins', id)); return true; });
}

// ---- study sessions ---------------------------------------------------------
/** Calendar event of a planned session, in the primary calendar (created on first use like in the calendar view). */
function plannedEventFields(session) {
  let calendar = data.calendars.find((c) => c.primary) || data.calendars[0];
  if (!calendar) calendar = addCalendar({ name: 'Persönlich', color: '#5458E8', primary: true });
  return { calendarId: calendar.id, title: session.title || 'Lernen', start: session.start, end: session.end, allDay: false, notes: session.notes };
}
/** Add a tracked ("done") or planned session. A planned session also gets a calendar event. */
export function addStudySession(fields) {
  const clean = normSession(fields);
  if (clean.status === 'planned') clean.eventId = addEvent(plannedEventFields(clean)).id;
  return addRow('studysessions', clean);
}
/** Update a session. While it is planned, its calendar event follows title, time and notes. */
export function updateStudySession(id, patch) {
  const row = data.studysessions.find((x) => x.id === id);
  if (!row) return undefined;
  const clean = normSession({ ...row, ...patch });
  const event = clean.eventId ? data.events.find((e) => e.id === clean.eventId) : null;
  if (clean.status === 'planned' && event) {
    const { title, start, end, notes } = plannedEventFields(clean);
    updateEvent(event.id, { title, start, end, notes });
  }
  return updateRow('studysessions', id, clean);
}
/** Delete a session; a planned one takes its calendar event with it. */
export function deleteStudySession(id) {
  const row = data.studysessions.find((x) => x.id === id);
  if (!row) return false;
  if (row.status === 'planned' && row.eventId) deleteEvent(row.eventId);
  return deleteRow('studysessions', id);
}

// ---- quizzes, blobs (Studyless 3.0) -----------------------------------------------------------
/** Callers may pass arrays or objects for JSON columns; the log stores them as strings. */
const jsonFields = (fields, keys) => Object.fromEntries(Object.entries(fields || {}).map(([k, v]) => [k, keys.includes(k) && typeof v !== 'string' ? JSON.stringify(v) : v]));
const QUIZ_JSON = ['deckIds', 'questions'], RESULT_JSON = ['answers', 'config'];
export const addQuiz = (fields) => addRow('quizzes', { title: '', source: 'upload', examId: null, cacheKey: '', ...jsonFields({ deckIds: [], questions: [], ...fields }, QUIZ_JSON) });
export const updateQuiz = (id, patch) => updateRow('quizzes', id, jsonFields(patch, QUIZ_JSON));
export const deleteQuiz = (id) => deleteRow('quizzes', id);
export const addQuizResult = (fields) => addRow('quizresults', { quizId: '', examId: null, start: 0, end: 0, seconds: 0, score: 0, max: 0, ...jsonFields({ answers: [], config: {}, ...fields }, RESULT_JSON) });

/** Rolling copy of the profile before a risky step (Electron: data.pre-<label>-<ts>.json, web: IndexedDB). */
export async function backupBefore(label, snapshot = data) {
  const clean = String(label || '').replace(/[^\w-]/g, '').slice(0, 40);
  if (!clean) throw new Error('Ungültige Backup-Bezeichnung');
  if (hasApi() && typeof window.api.backupBefore === 'function') { await window.api.backupBefore(clean, snapshot); return; }
  try { localStorage.setItem(`${LS_KEY}.pre-${clean}`, JSON.stringify(snapshot)); } catch { /* storage full: best effort in the browser preview */ }
}

// ---- profile (per device, never part of the operation log) ------------------
/** {name, onboarded} of the person using this device. */
export const profile = () => data?.profile || {};
export function setProfile(patch) {
  data.profile = { ...(data.profile || {}), ...patch };
  commit('profile');
}
const CONTENT = ['exams', 'decks', 'cards', 'todos', 'calendars', 'events', 'blocks', 'studysessions'];
export const hasContent = (d = data) => CONTENT.some((k) => d?.[k]?.length > 0);
/** First start: nothing in the profile yet and the onboarding was never finished. */
export const needsOnboarding = (d = data) => !d?.profile?.onboarded && !hasContent(d);

// ---- settings -------------------------------------------------------------
export function updateSettings(patch) {
  Object.assign(data.settings, patch);
  commit('settings');
}
