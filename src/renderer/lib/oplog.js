// Shared operation log reducer. The renderer and sync tests import this ESM module;
// only deterministic app data and operation payloads enter it.
import { schedule, newCardFields } from './scheduler.js';

export const ENTITY_TYPES = ['exams', 'decks', 'cards', 'todos', 'calendars', 'events', 'blocks', 'checkins', 'studysessions', 'dayreviews', 'quizzes', 'quizresults', 'blobs'];
/** Entities a pre-2.3 sync server does not know; clients hold their ops back until the server is updated. */
export const CALENDAR_ENTITIES = new Set(['calendars', 'events', 'blocks']);
/** Daily check-ins: unknown to a pre-2.5 sync server, held back the same way. */
export const CHECKIN_ENTITIES = new Set(['checkins']);
/** Study sessions: unknown to a pre-2.6 sync server, held back the same way. */
export const STUDY_ENTITIES = new Set(['studysessions']);
/** Studyless 3.0: entities and fields a pre-3.0 sync server does not know; clients hold their ops back until the server reports schema 3.
 * dayreviews, settings.ritualModel and the studysessions source 'ritual' belong to the removed evening review (Abendritual):
 * the app no longer writes them, but they stay valid so logs and devices from older versions keep syncing. */
export const V3_ENTITIES = new Set(['dayreviews', 'quizzes', 'quizresults', 'blobs']);
export const V3_FIELDS = {
  exams: new Set(['retention']),
  cards: new Set(['stability', 'difficulty', 'kind', 'occlusion']),
  studysessions: new Set(['focusNote', 'switches', 'source']),
  settings: new Set(['fsrsWeights', 'studyWindowStart', 'studyWindowEnd', 'quizBoost', 'ritualModel']),
};
const SCHEDULE_FIELDS = new Set(['state', 'due', 'interval', 'ease', 'reps', 'lapses', 'step', 'lastReview', 'stability', 'difficulty']);
const ENTITY_FIELDS = {
  exams: new Set(['course', 'title', 'date', 'time', 'location', 'note', 'color', 'tentative', 'retention']),
  decks: new Set(['name', 'examId', 'createdAt', 'color']),
  cards: new Set(['deckId', 'front', 'back', 'createdAt', 'state', 'due', 'interval', 'ease', 'reps', 'lapses', 'step', 'lastReview', 'suspended', 'stability', 'difficulty', 'kind', 'occlusion', 'starred']),
  todos: new Set(['title', 'dueDate', 'notes', 'completed', 'createdAt']),
  calendars: new Set(['name', 'color', 'icloudUrl', 'primary', 'hidden', 'createdAt']),
  events: new Set(['calendarId', 'title', 'start', 'end', 'allDay', 'location', 'notes', 'color', 'icloudUid', 'recurring', 'createdAt']),
  blocks: new Set(['title', 'day', 'startTime', 'endTime', 'color', 'until', 'createdAt']),
  studysessions: new Set(['title', 'notes', 'examId', 'status', 'start', 'end', 'seconds', 'mode', 'eventId', 'createdAt', 'focusNote', 'switches', 'source']),
  checkins: new Set(['date', 'mood', 'energy', 'tension', 'sleepHours', 'sleepQuality', 'factors', 'note', 'createdAt']),
  dayreviews: new Set(['date', 'items', 'note', 'status', 'aiStatus', 'changes', 'createdAt']),
  quizzes: new Set(['title', 'source', 'examId', 'deckIds', 'questions', 'cacheKey', 'createdAt']),
  quizresults: new Set(['quizId', 'examId', 'start', 'end', 'seconds', 'score', 'max', 'answers', 'config', 'createdAt']),
  blobs: new Set(['mime', 'size', 'name', 'createdAt']),
  settings: new Set(['targetRetention', 'maxNewPerDay', 'dayStartHour', 'fsrsWeights', 'studyWindowStart', 'studyWindowEnd', 'quizBoost', 'ritualModel']),
};
// ---- Studyless 3.0 schema rules (identical in src/renderer/lib/oplog.js and server/server.js; test/schema3.test.mjs checks parity) ----
const V3_ID = /^[\w:-]{1,180}$/;
const V3_HEX64 = /^[a-f0-9]{64}$/;
const V3_HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const V3_DATE = /^\d{4}-\d{2}-\d{2}$/;
const V3_BLOB_MIMES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
const V3_MAX_BLOB = 12 * 1024 * 1024;
/** Longest allowed string per field; every other string is capped at 4000 characters (cards front/back: 225000). */
const V3_STRING_MAX = { 'cards.front': 225_000, 'cards.back': 225_000, 'cards.occlusion': 20_000, 'dayreviews.items': 60_000, 'dayreviews.changes': 60_000, 'quizzes.questions': 225_000, 'quizresults.answers': 120_000 };
const v3MaxLength = (entity, field) => V3_STRING_MAX[`${entity}.${field}`] || 4_000;
const v3Num = (v) => typeof v === 'number' && Number.isFinite(v);
function v3Json(value) { try { return { ok: true, v: JSON.parse(value) }; } catch (_) { return { ok: false }; } }
const v3Obj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
function v3Occlusion(value) {
  if (value === '') return true;
  const j = v3Json(value);
  if (!j.ok || !v3Obj(j.v) || !V3_HEX64.test(j.v.blob || '') || !Array.isArray(j.v.masks) || j.v.masks.length > 200) return false;
  if (j.v.mode !== undefined && !['one', 'all'].includes(j.v.mode)) return false;
  for (const k of ['w', 'h']) if (j.v[k] !== undefined && !(v3Num(j.v[k]) && j.v[k] > 0)) return false;
  return j.v.masks.every((m) => v3Obj(m) && ['rect', 'ellipse', 'poly'].includes(m.type) && Array.isArray(m.points) && m.points.length <= 400 && m.points.every((p) => v3Num(p) && p >= 0 && p <= 1));
}
const V3_ITEM_KINDS = ['session', 'todo', 'cards'], V3_ITEM_STATUS = ['done', 'partial', 'open'];
/** Field rules of the 3.0 additions. Returns true for every field it does not own. */
function validV3Field(entity, field, value) {
  switch (`${entity}.${field}`) {
    case 'exams.retention': return v3Num(value) && value >= 0.7 && value <= 0.97;
    case 'cards.stability': return value === null || (v3Num(value) && value >= 0);
    case 'cards.difficulty': return value === null || (v3Num(value) && value >= 1 && value <= 10);
    case 'cards.kind': return ['basic', 'occlusion'].includes(value);
    case 'cards.occlusion': return typeof value === 'string' && v3Occlusion(value);
    case 'studysessions.switches': return Number.isInteger(value) && value >= 0 && value <= 100_000;
    case 'studysessions.source': return ['', 'autoplan', 'ritual'].includes(value);
    case 'studysessions.focusNote': return typeof value === 'string';
    case 'settings.fsrsWeights': { const j = v3Json(value); return typeof value === 'string' && j.ok && Array.isArray(j.v) && j.v.length === 21 && j.v.every(v3Num); }
    case 'settings.studyWindowStart': case 'settings.studyWindowEnd': return typeof value === 'string' && V3_HHMM.test(value);
    case 'settings.quizBoost': return typeof value === 'boolean';
    case 'settings.ritualModel': return typeof value === 'string' && value.length <= 80;
    case 'dayreviews.date': return typeof value === 'string' && V3_DATE.test(value);
    case 'dayreviews.note': return typeof value === 'string';
    case 'dayreviews.status': return ['draft', 'done'].includes(value);
    case 'dayreviews.aiStatus': return ['', 'ok', 'skipped', 'error'].includes(value);
    case 'dayreviews.items': {
      const j = v3Json(value);
      return typeof value === 'string' && j.ok && Array.isArray(j.v) && j.v.length <= 500 && j.v.every((i) => v3Obj(i) && V3_ITEM_KINDS.includes(i.kind) && (i.status === undefined || V3_ITEM_STATUS.includes(i.status)));
    }
    case 'dayreviews.changes': { const j = v3Json(value); return typeof value === 'string' && j.ok && !!j.v && typeof j.v === 'object'; }
    case 'quizzes.title': return typeof value === 'string' && value.length <= 240;
    case 'quizzes.source': return ['upload', 'generated', 'fallback'].includes(value);
    case 'quizzes.deckIds': { const j = v3Json(value); return typeof value === 'string' && j.ok && Array.isArray(j.v) && j.v.length <= 500 && j.v.every((id) => typeof id === 'string' && V3_ID.test(id)); }
    case 'quizzes.questions': {
      const j = v3Json(value);
      return typeof value === 'string' && j.ok && Array.isArray(j.v) && j.v.length <= 500 && j.v.every((q) => v3Obj(q) && ['sc', 'mc', 'kprim'].includes(q.type) && Array.isArray(q.options) && q.options.length <= 20 && q.options.every(v3Obj));
    }
    case 'quizzes.cacheKey': return typeof value === 'string' && value.length <= 200;
    case 'quizresults.quizId': return typeof value === 'string' && V3_ID.test(value);
    case 'quizresults.start': case 'quizresults.end': case 'quizresults.seconds': case 'quizresults.score': case 'quizresults.max': return v3Num(value) && value >= 0;
    case 'quizresults.answers': { const j = v3Json(value); return typeof value === 'string' && j.ok && !!j.v && typeof j.v === 'object'; }
    case 'quizresults.config': { const j = v3Json(value); return typeof value === 'string' && j.ok && v3Obj(j.v); }
    case 'blobs.mime': return V3_BLOB_MIMES.includes(value);
    case 'blobs.size': return Number.isInteger(value) && value >= 0 && value <= V3_MAX_BLOB;
    case 'blobs.name': return typeof value === 'string' && value.length <= 240;
    default: return true;
  }
}
/** dayreviews are keyed by their ISO date, blobs by their SHA-256. */
function validV3EntityId(entity, id) {
  if (entity === 'dayreviews') return typeof id === 'string' && V3_DATE.test(id) && new Date(`${id}T00:00:00Z`).toISOString().slice(0, 10) === id;
  if (entity === 'blobs') return typeof id === 'string' && V3_HEX64.test(id);
  return true;
}
/** Review context retention (0.70-0.97). */
const v3Retention = (r) => v3Num(r) && r >= 0.7 && r <= 0.97;
// ---- end of 3.0 rules ----

/** Studyless 3.4 (server schema 4): starred cards. A schema-3 server rejects the field; clients hold these ops back. */
export const V4_FIELDS = { cards: new Set(['starred']) };
export function isV4Op(op) { return !!op && op.type === 'entity.set' && !!V4_FIELDS[op.entity]?.has(op.field); }

/** True if an older (pre-3.0) sync server would reject the operation: new entity, new field, or a review with a retention context. */
export function isV3Op(op) {
  if (!op) return false;
  if (V3_ENTITIES.has(op.entity)) return true;
  if (op.type === 'entity.set' && V3_FIELDS[op.entity]?.has(op.field)) return true;
  if (op.type === 'review.add' && (op.payload?.context?.retention !== undefined || op.payload?.retention !== undefined)) return true;
  return false;
}
const ID = /^[\w:-]{1,180}$/;
const OP_KEYS = new Set(['opId', 'deviceId', 'hlc', 'type', 'entity', 'entityId', 'field', 'value', 'payload', 'ts']);
const plain = (x) => JSON.parse(JSON.stringify(x));
const opCompare = (a, b) => (a.hlc?.physical || 0) - (b.hlc?.physical || 0)
  || (a.hlc?.counter || 0) - (b.hlc?.counter || 0)
  || String(a.hlc?.deviceId || a.deviceId).localeCompare(String(b.hlc?.deviceId || b.deviceId))
  || String(a.opId).localeCompare(String(b.opId));

export function validateOperation(op) {
  if (!op || typeof op !== 'object' || !ID.test(op.opId || '') || !ID.test(op.deviceId || '') || Object.keys(op).some((k) => !OP_KEYS.has(k) || ['__proto__', 'constructor', 'prototype'].includes(k))) return false;
  if (!Number.isSafeInteger(op.hlc?.physical) || op.hlc.physical < 0 || !Number.isSafeInteger(op.hlc?.counter) || op.hlc.counter < 0 || op.hlc.deviceId !== op.deviceId) return false;
  if (!Number.isFinite(op.ts) || !['entity.set', 'entity.delete', 'review.add', 'review.retract'].includes(op.type)) return false;
  try { if (new TextEncoder().encode(JSON.stringify(op)).length > 250_000) return false; } catch { return false; }
  if (ENTITY_TYPES.includes(op.entity)) return ID.test(op.entityId || '') && validV3EntityId(op.entity, op.entityId) && (op.entity !== 'dayreviews' || op.field !== 'date' || op.value === op.entityId) && (op.type === 'entity.delete' || (op.type === 'entity.set' && ENTITY_FIELDS[op.entity].has(op.field) && validField(op.entity, op.field, op.value)));
  if (op.entity === 'settings') return op.type === 'entity.set' && op.entityId === 'global' && ENTITY_FIELDS.settings.has(op.field) && validField('settings', op.field, op.value);
  if (op.entity === 'reviews') return ['review.add', 'review.retract'].includes(op.type) && ID.test(op.entityId || '') && (op.type !== 'review.add' || validReview(op.payload));
  return false;
}

function validDate(s, empty = false) { return (empty && s === '') || (typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s); }
function validField(entity, field, value) {
  if (typeof value === 'string') {
    if (value.length > v3MaxLength(entity, field)) return false;
  } else if (value !== null && !['number', 'boolean'].includes(typeof value)) return false;
  if (['course', 'title', 'time', 'location', 'note', 'name', 'front', 'back', 'title', 'notes', 'color', 'dueDate', 'date', 'state'].includes(field) && typeof value !== 'string') return false;
  if (field === 'date' && !validDate(value)) return false;
  if (field === 'dueDate' && !validDate(value, true)) return false;
  if (['tentative', 'completed', 'suspended', 'starred'].includes(field) && typeof value !== 'boolean') return false;
  if (['createdAt', 'due', 'interval', 'ease', 'reps', 'lapses', 'step', 'lastReview', 'targetRetention', 'maxNewPerDay', 'dayStartHour'].includes(field) && value !== null && (typeof value !== 'number' || !Number.isFinite(value))) return false;
  if (field === 'targetRetention' && (value < .8 || value > .98)) return false;
  if (field === 'maxNewPerDay' && (!Number.isInteger(value) || value < 1 || value > 500)) return false;
  if (field === 'dayStartHour' && (!Number.isInteger(value) || value < 0 || value > 8)) return false;
  if (field === 'state' && !['new', 'learning', 'review', 'relearning'].includes(value)) return false;
  if (['examId', 'deckId'].includes(field) && value !== null && !ID.test(value)) return false;
  return validCalendarField(entity, field, value) && validCheckinField(entity, field, value) && validStudyField(entity, field, value) && validV3Field(entity, field, value);
}
function validStudyField(entity, field, value) {
  if (entity !== 'studysessions') return true;
  if (field === 'title') return typeof value === 'string' && value.length <= 240;
  if (field === 'status') return ['planned', 'done'].includes(value);
  if (field === 'mode') return ['timer', 'pomodoro', 'manual'].includes(value);
  if (['start', 'end'].includes(field)) return typeof value === 'string' && ISO_TIME.test(value) && value.length > 10 && Number.isFinite(Date.parse(value));
  if (field === 'seconds') return Number.isInteger(value) && value >= 0 && value <= 86400;
  if (field === 'eventId') return typeof value === 'string' && (value === '' || ID.test(value));
  return true;
}
function validCheckinField(entity, field, value) {
  if (entity !== 'checkins') return true;
  if (['mood', 'energy', 'tension'].includes(field)) return Number.isInteger(value) && value >= 1 && value <= 5;
  if (field === 'sleepQuality') return value === null || (Number.isInteger(value) && value >= 1 && value <= 5);
  if (field === 'sleepHours') return value === null || (typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 24);
  if (field === 'factors') return typeof value === 'string' && value.length <= 2000;
  return true;
}
const ISO_TIME = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})?)?$/;
function validCalendarField(entity, field, value) {
  if (!['calendars', 'events', 'blocks'].includes(entity)) return true;
  if (['primary', 'hidden', 'allDay', 'recurring'].includes(field)) return typeof value === 'boolean';
  if (['name', 'title'].includes(field)) return typeof value === 'string' && value.length <= 240;
  if (field === 'icloudUrl') return typeof value === 'string' && (value === '' || (value.length <= 600 && /^https:\/\/[a-z0-9.-]+\.icloud\.com\//i.test(value)));
  if (field === 'calendarId') return typeof value === 'string' && (value === '' || ID.test(value));
  if (['start', 'end'].includes(field)) return typeof value === 'string' && ISO_TIME.test(value) && Number.isFinite(Date.parse(value.length === 10 ? `${value}T00:00:00Z` : value));
  if (field === 'icloudUid') return typeof value === 'string' && value.length <= 600;
  if (['startTime', 'endTime'].includes(field)) return typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
  if (field === 'day') return Number.isInteger(value) && value >= 0 && value <= 6;
  if (field === 'until') return validDate(value, true);
  if (field === 'color') return value === '' || /^#[0-9a-f]{6}$/i.test(value);
  return true;
}
function validReview(payload) {
  const fields = new Set(['id', 'cardId', 'grade', 'ts', 'prevState', 'prevInterval', 'newInterval', 'prevDue', 'examDay', 'dayStartHour', 'settings', 'historyOnly', 'context', 'retention']);
  if (!payload || typeof payload !== 'object' || Array.isArray(payload) || Object.keys(payload).some((k) => !fields.has(k) || ['__proto__', 'constructor', 'prototype'].includes(k)) || !ID.test(payload.id || '') || !ID.test(payload.cardId || '') || !Number.isInteger(payload.grade) || payload.grade < 1 || payload.grade > 5 || !Number.isFinite(payload.ts) || JSON.stringify(payload).length > 250_000) return false;
  const ctx = payload.context || {};
  if (payload.retention !== undefined && !v3Retention(payload.retention)) return false;
  if (ctx.retention !== undefined && !v3Retention(ctx.retention)) return false;
  if (Object.keys(ctx).some((k) => !['examDay', 'dayStartHour', 'settings', 'retention'].includes(k) || ['__proto__', 'constructor', 'prototype'].includes(k))) return false;
  if (!(ctx.examDay === null || Number.isFinite(ctx.examDay)) || !Number.isInteger(ctx.dayStartHour) || ctx.dayStartHour < 0 || ctx.dayStartHour > 8) return false;
  const allowedSettings = new Set(['learningSteps', 'relearnSteps', 'graduatingInterval', 'easyInterval', 'startEase', 'minEase', 'hardFactor', 'easyBonus', 'maxInterval', 'dayStartHour']);
  if (ctx.settings) {
    if (typeof ctx.settings !== 'object' || Array.isArray(ctx.settings) || JSON.stringify(ctx.settings).length > 2000 || Object.keys(ctx.settings).some((k) => !allowedSettings.has(k) || ['__proto__', 'constructor', 'prototype'].includes(k))) return false;
    for (const v of Object.values(ctx.settings)) if (!(typeof v === 'number' && Number.isFinite(v)) && !(Array.isArray(v) && v.length <= 10 && v.every((n) => Number.isFinite(n)))) return false;
  }
  return true;
}

export function makeOperation({ deviceId, previous = [], type, entity, entityId, field, value, payload, ts = Date.now(), now = Date.now(), bootstrap = false }) {
  const prev = previous.filter((o) => o.deviceId === deviceId).sort(opCompare).at(-1);
  const observed = previous.reduce((m, o) => Math.max(m, o.hlc?.physical || 0), 0);
  const physical = bootstrap ? Math.max(1, Number(ts) || 1) : Math.max(Number(now) || Date.now(), observed, prev?.hlc?.physical || 0);
  const counter = prev && physical === prev.hlc.physical ? prev.hlc.counter + 1 : 0;
  const operation = { opId: uuid(), deviceId, hlc: { physical, counter, deviceId }, type, entity, entityId, ...(field ? { field } : {}), ...(value !== undefined ? { value } : {}), ...(payload !== undefined ? { payload } : {}), ts: Number(ts) || physical };
  if (!validateOperation(operation)) throw new TypeError('Invalid operation');
  return operation;
}

function uuid() { return globalThis.crypto?.randomUUID?.() || `op-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`; }
function stableStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`;
  return JSON.stringify(value);
}
function stableId(input) {
  const out = [];
  for (const seed of [2166136261, 2246822519, 3266489917, 668265263]) {
    let h = seed >>> 0;
    for (const c of input) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); h ^= h >>> 13; }
    out.push((h >>> 0).toString(16).padStart(8, '0'));
  }
  return `boot-${out.join('')}`;
}

/** Bootstrap v1.1/v2 state exactly once; identical old content makes identical opIds on every device. */
export function bootstrapOperations(data) {
  if (Array.isArray(data.ops) && data.ops.length) return data.ops;
  const ops = [];
  const add = (spec, stamp = 1) => {
    const fieldData = stableStringify([spec.type, spec.entity, spec.entityId, spec.field || '', spec.value ?? null, spec.payload ?? null, stamp || 1]);
    const op = { opId: stableId(fieldData), deviceId: 'bootstrap', hlc: { physical: Math.max(1, stamp || 1), counter: 0, deviceId: 'bootstrap' }, ts: Math.max(1, stamp || 1), ...spec };
    if (!validateOperation(op)) throw new TypeError('Invalid bootstrap operation');
    ops.push(op);
  };
  for (const type of ENTITY_TYPES) for (const row of [...(data[type] || [])].sort((a,b) => String(a.id).localeCompare(String(b.id)))) {
    const stamp = Number(row.updatedAt || row.createdAt) || 1;
    for (const field of Object.keys(row).filter((k) => k !== 'id' && k !== 'updatedAt' && k !== 'updatedBy').sort()) add({ type: 'entity.set', entity: type, entityId: row.id, field, value: row[field] }, stamp);
  }
  for (const r of [...(data.reviews || [])].sort((a,b) => (a.ts || 0) - (b.ts || 0) || String(a.id).localeCompare(String(b.id)))) {
    const payload = { ...r, id: r.id || stableId(stableStringify(r)), historyOnly: true, context: { examDay: r.examDay ?? null, dayStartHour: r.dayStartHour ?? data.settings?.dayStartHour ?? 4, settings: r.settings || selectSchedulerSettings(data.settings), ...(v3Retention(r.retention) ? { retention: r.retention } : {}) } };
    add({ type: 'review.add', entity: 'reviews', entityId: payload.id, payload }, Number(r.ts) || 1);
  }
  for (const [field, value] of Object.entries(data.settings || {}).filter(([k]) => k !== 'theme').sort(([a],[b]) => a.localeCompare(b))) add({ type: 'entity.set', entity: 'settings', entityId: 'global', field, value }, 1);
  for (const t of Object.entries(data.tombstones || {}).flatMap(([entity, list]) => list.map((row) => ({ entity, row })))) add({ type: 'entity.delete', entity: t.entity, entityId: t.row.id }, Number(t.row.updatedAt) || 1);
  for (const id of data.reviewTombstones || []) add({ type: 'review.retract', entity: 'reviews', entityId: id }, 1);
  return ops.sort(opCompare);
}
function selectSchedulerSettings(s = {}) {
  return Object.fromEntries(Object.entries({ learningSteps: s.learningSteps, relearnSteps: s.relearnSteps, graduatingInterval: s.graduatingInterval, easyInterval: s.easyInterval, startEase: s.startEase, minEase: s.minEase, hardFactor: s.hardFactor, easyBonus: s.easyBonus, maxInterval: s.maxInterval, dayStartHour: s.dayStartHour }).filter(([, value]) => value !== undefined));
}

export function mergeOperations(...lists) {
  const byId = new Map();
  for (const op of lists.flat()) {
    if (!validateOperation(op)) throw new TypeError('Invalid operation in log');
    const old = byId.get(op.opId);
    if (old && stableStringify(old) !== stableStringify(op)) throw new Error('Operation id collision');
    byId.set(op.opId, op);
  }
  return [...byId.values()].sort(opCompare);
}

export function legacyBaselineConflicts(localOps, remoteOps) {
  const fields = new Set(['state', 'due', 'interval', 'ease', 'reps', 'lapses', 'step', 'lastReview']);
  const local = new Map(); const conflicts = new Set();
  for (const op of localOps || []) if (op.deviceId === 'bootstrap' && op.entity === 'cards' && op.type === 'entity.set' && fields.has(op.field)) local.set(`${op.entityId}:${op.field}`, op.value);
  for (const op of remoteOps || []) if (op.deviceId === 'bootstrap' && op.entity === 'cards' && op.type === 'entity.set' && fields.has(op.field)) {
    const key = `${op.entityId}:${op.field}`;
    if (local.has(key) && stableStringify(local.get(key)) !== stableStringify(op.value)) conflicts.add(op.entityId);
  }
  return [...conflicts].sort();
}

/**
 * Hand this device's operations to another device id: pairing with a token the server issued for that id. Only for
 * data that never synced (its operations were never sent anywhere), or the server would get the same changes twice.
 * Returns the rebuilt profile; `data` is left as it was.
 */
export function reassignDevice(data, from, to) {
  if (!ID.test(from || '') || !ID.test(to || '')) throw new TypeError('Invalid device id');
  const ops = (data.ops || []).map((op) => (op.deviceId !== from ? op
    : { ...op, deviceId: to, ...(op.hlc?.deviceId === from ? { hlc: { ...op.hlc, deviceId: to } } : {}) }));
  return applyOperations({ ...data, ops }, ops, { localTheme: data.settings?.theme });
}

export function applyOperations(base, operations, { localTheme = base?.settings?.theme || 'system' } = {}) {
  const ops = mergeOperations(operations);
  const records = Object.fromEntries(ENTITY_TYPES.map((t) => [t, new Map()]));
  const clocks = new Map(); const deleted = Object.fromEntries(ENTITY_TYPES.map((t) => [t, new Set()]));
  const reviewAdds = new Map(); const reviewRetracts = new Set(); const settings = {};
  for (const op of ops) {
    if (op.type === 'entity.delete') { deleted[op.entity]?.add(op.entityId); continue; }
    if (op.type === 'review.add') { if (!reviewAdds.has(op.entityId)) reviewAdds.set(op.entityId, op); continue; }
    if (op.type === 'review.retract') { reviewRetracts.add(op.entityId); continue; }
    const key = `${op.entity}:${op.entityId}:${op.field}`;
    const prior = clocks.get(key);
    if (prior && opCompare(prior, op) >= 0) continue;
    clocks.set(key, op);
    if (op.entity === 'settings') settings[op.field] = plain(op.value);
    else { const row = records[op.entity].get(op.entityId) || { id: op.entityId }; row[op.field] = plain(op.value); records[op.entity].set(op.entityId, row); }
  }
  const arrays = {};
  for (const type of ENTITY_TYPES) arrays[type] = [...records[type].values()].filter((r) => !deleted[type].has(r.id));
  const examIds = new Set(arrays.exams.map((x) => x.id));
  const deckIds = new Set(arrays.decks.map((x) => x.id));
  arrays.decks.forEach((d) => { if (d.examId && !examIds.has(d.examId)) d.examId = null; });
  arrays.cards = arrays.cards.filter((c) => deckIds.has(c.deckId));

  const allReviews = [...reviewAdds.entries()].filter(([id]) => !reviewRetracts.has(id)).map(([, op]) => ({ ...plain(op.payload), id: op.entityId, _hlc: op.hlc, _opId: op.opId })).sort((a,b) => opCompare({ hlc: a._hlc, deviceId: a._hlc.deviceId, opId: a._opId }, { hlc: b._hlc, deviceId: b._hlc.deviceId, opId: b._opId }));
  const cardMap = new Map(arrays.cards.map((c) => [c.id, { ...newCardFields(), ...c }]));
  const byCard = new Map();
  for (const r of allReviews) if (!r.historyOnly) { if (!byCard.has(r.cardId)) byCard.set(r.cardId, []); byCard.get(r.cardId).push(r); }
  for (const [cardId, logs] of byCard) {
    const card = cardMap.get(cardId); if (!card) continue;
    for (const review of logs) {
      const ctx = review.context || { examDay: review.examDay ?? null, dayStartHour: review.dayStartHour ?? settings.dayStartHour ?? 4, settings: {} };
      Object.assign(card, schedule(card, review.grade, Number(review.ts) || review._hlc.physical, { examDay: ctx.examDay, dayStartHour: ctx.dayStartHour, settings: { ...(ctx.settings || {}), ...(settings.fsrsWeights !== undefined ? { fsrsWeights: settings.fsrsWeights } : {}) }, retention: ctx.retention }).fields);
    }
  }
  arrays.cards = [...cardMap.values()];
  const reviews = allReviews.map(({ _hlc, _opId, context, ...review }) => ({ ...review, examDay: context?.examDay ?? review.examDay ?? null, dayStartHour: context?.dayStartHour ?? review.dayStartHour ?? 4, ...(context?.retention !== undefined ? { retention: context.retention } : {}) }));
  const outSettings = { ...(base?.settings || {}), ...settings, theme: localTheme };
  return { ...(base || {}), version: 4, settings: outSettings, ...arrays, reviews, ops, tombstones: Object.fromEntries(ENTITY_TYPES.map((t) => [t, [...deleted[t]].map((id) => ({ id }))])), reviewTombstones: [...reviewRetracts].sort() };
}

/** Diff the editable materialized view into per-field ops and immutable review operations. */
export function operationsForDiff(previous, next, deviceId, now = Date.now()) {
  const ops = [...(next.ops || [])];
  const emit = (spec, ts = now) => ops.push(makeOperation({ deviceId, previous: ops, ...spec, ts }));
  const oldRows = (p, t) => new Map((p?.[t] || []).map((r) => [r.id, r]));
  for (const type of ENTITY_TYPES) {
    const before = oldRows(previous, type), after = oldRows(next, type);
    for (const [id, row] of after) {
      const prev = before.get(id);
      for (const field of Object.keys(row).filter((k) => k !== 'id' && k !== 'updatedAt' && k !== 'updatedBy' && ENTITY_FIELDS[type].has(k))) {
        if (type === 'cards' && SCHEDULE_FIELDS.has(field) && (next.reviews || []).length !== (previous?.reviews || []).length) continue;
        if (!prev || JSON.stringify(prev[field]) !== JSON.stringify(row[field])) emit({ type: 'entity.set', entity: type, entityId: id, field, value: row[field] }, Number(row.updatedAt) || now);
      }
    }
    for (const id of before.keys()) if (!after.has(id) && !(next.ops || []).some((o) => o.type === 'entity.delete' && o.entity === type && o.entityId === id)) emit({ type: 'entity.delete', entity: type, entityId: id });
  }
  const oldReviews = new Map((previous?.reviews || []).map((r) => [r.id, r]));
  const newReviews = new Map((next.reviews || []).map((r) => [r.id, r]));
  for (const [id, r] of newReviews) if (!oldReviews.has(id) && !ops.some((o) => o.type === 'review.add' && o.entityId === id)) emit({ type: 'review.add', entity: 'reviews', entityId: id, payload: { ...r, context: { examDay: r.examDay ?? null, dayStartHour: r.dayStartHour ?? next.settings?.dayStartHour ?? 4, settings: r.settings || selectSchedulerSettings(next.settings), ...(v3Retention(r.retention) ? { retention: r.retention } : {}) } } }, Number(r.ts) || now);
  for (const id of oldReviews.keys()) if (!newReviews.has(id) && !ops.some((o) => o.type === 'review.retract' && o.entityId === id)) emit({ type: 'review.retract', entity: 'reviews', entityId: id });
  for (const [field, value] of Object.entries(next.settings || {})) if (field !== 'theme' && JSON.stringify(value) !== JSON.stringify(previous?.settings?.[field])) emit({ type: 'entity.set', entity: 'settings', entityId: 'global', field, value });
  next.ops = mergeOperations(ops);
  return next.ops;
}
