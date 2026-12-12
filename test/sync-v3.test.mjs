import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runSyncCycle } from '../src/renderer/lib/sync-controller.js';
import { isV3Op } from '../src/renderer/lib/oplog.js';
const require = createRequire(import.meta.url);
const { createServer, openDatabase, tokenHash } = require('../server/server.js');

const op = (deviceId, entity, entityId, field, value, physical) => ({ opId: `${deviceId}-${entity}-${field}-${physical}`, deviceId, hlc: { physical, counter: 0, deviceId }, ts: physical, type: 'entity.set', entity, entityId, field, value });
const noBlobs = { syncBlobs: async () => ({ up: 0, down: 0 }) };
function fakeApi({ health, pushFails = (ops) => false, deviceId = 'device-a' }) {
  const pushed = [];
  return { pushed, deviceId, sync: {
    getConfig: async () => ({ configured: true }), begin: async () => true, getCursor: async () => 0, ack: async () => true,
    pull: async () => ({ ops: [], cursor: 0, hasMore: false }),
    push: async (ops) => { if (pushFails(ops)) throw new Error('Sync-Daten wurden vom Server abgelehnt'); pushed.push(...ops); return { accepted: ops.length, cursor: 0 }; },
    ...(health ? { health } : {}),
  } };
}
const storeOf = (ops) => ({ getData: () => ({ ops }), flush: async () => true, applyRemoteOperations: () => {} });
const mixed = () => [
  op('device-a', 'todos', 't1', 'title', 'Normal', 10),
  op('device-a', 'cards', 'c1', 'stability', 3.2, 11),
  op('device-a', 'dayreviews', '2026-11-16', 'note', 'x', 12),
  op('device-a', 'blobs', 'a'.repeat(64), 'mime', 'image/png', 13),
];

test('a server that reports no schema (pre-3.0) never receives 3.0 operations and the user is told', async () => {
  const api = fakeApi({ health: async () => ({ ok: true }), pushFails: (ops) => ops.some(isV3Op) });
  let blobCalls = 0;
  const result = await runSyncCycle(api, storeOf(mixed()), { syncBlobs: async () => { blobCalls++; return { up: 0, down: 0 }; } });
  assert.deepEqual(api.pushed.map((o) => o.entityId), ['t1']);
  assert.equal(result.state, 'warning');
  assert.match(result.message, /Server-Update nötig, 3 Änderungen warten/);
  assert.equal(result.heldBack, 3);
  assert.equal(blobCalls, 0, 'no blob traffic towards an old server');
});

test('schema 3 sends everything and syncs blobs; a rejected op is an error, not a silent hold', async () => {
  const api = fakeApi({ health: async () => ({ ok: true, version: '3.0.0', schema: 3 }) });
  let blobCalls = 0;
  const result = await runSyncCycle(api, storeOf(mixed()), { syncBlobs: async () => { blobCalls++; return { up: 2, down: 1 }; } });
  assert.equal(api.pushed.length, 4);
  assert.equal(result.state, 'synced');
  assert.deepEqual([blobCalls, result.blobs], [1, { up: 2, down: 1 }]);
  const strict = fakeApi({ health: async () => ({ ok: true, schema: 3 }), pushFails: () => true });
  await assert.rejects(runSyncCycle(strict, storeOf(mixed()), noBlobs), /abgelehnt/);
});

test('without a health call the old push-failure fallback still holds 3.0 operations back', async () => {
  const api = fakeApi({ pushFails: (ops) => ops.some(isV3Op) });
  const result = await runSyncCycle(api, storeOf(mixed()), noBlobs);
  assert.deepEqual(api.pushed.map((o) => o.entityId), ['t1']);
  assert.match(result.message, /Server-Update nötig, 3/);
  const failing = fakeApi({ health: async () => { throw new Error('offline'); }, pushFails: (ops) => ops.some(isV3Op) });
  assert.equal((await runSyncCycle(failing, storeOf(mixed()), noBlobs)).state, 'warning');
});

test('a failing blob transfer does not fail the sync cycle', async () => {
  const api = fakeApi({ health: async () => ({ schema: 3 }) });
  const result = await runSyncCycle(api, storeOf(mixed()), { syncBlobs: async () => { throw new Error('disk full'); } });
  assert.equal(result.state, 'synced');
});

// ---- two devices through a real sync server ---------------------------------------------------------------------
const emptyProfile = () => ({ version: 4, settings: { targetRetention: .92, maxNewPerDay: 40, dayStartHour: 4, theme: 'system' }, exams: [], decks: [], cards: [], reviews: [], todos: [], ops: [] });

async function startDevice(base, deviceId, token) {
  let saved = null;
  const headers = { authorization: `Bearer ${token}`, 'x-studyless-device-id': deviceId, 'content-type': 'application/json' };
  const call = async (path, init) => { const r = await fetch(`${base}${path}`, { headers, ...init }); if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); };
  let cursor = 0;
  const api = { deviceId, load: async () => structuredClone(saved || emptyProfile()), save: async (d) => { saved = structuredClone(d); },
    sync: { getConfig: async () => ({ configured: true }), begin: async () => true, getCursor: async () => cursor, ack: async (c) => { cursor = c; },
      pull: (c) => call(`/v1/pull?since=${c}&limit=250`), push: (ops) => call('/v1/push', { method: 'POST', body: JSON.stringify({ ops }) }), health: () => call('/v1/health') } };
  const window = { api, addEventListener() {} };
  // each device gets its own store instance (the store is a module-level singleton)
  const store = await import(`../src/renderer/lib/store.js?device=${deviceId}`);
  const run = async (fn) => { globalThis.window = window; return fn(store); };
  await run((s) => s.load());
  return { api, store, run, saved: () => saved, sync: () => run((s) => runSyncCycle(api, { applyRemoteOperations: s.applyRemoteOperations, flush: s.flush, getData: s.getData }, noBlobs)) };
}

test('two devices: a day review left by an older version, a quiz and a result written on A arrive intact on a fresh B', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'studyless-sync-v3-'));
  const db = openDatabase(join(dir, 'sync.sqlite'));
  const tokenA = `token-${'a'.repeat(40)}`, tokenB = `token-${'b'.repeat(40)}`;
  for (const [id, token] of [['device-a', tokenA], ['device-b', tokenB]]) db.prepare('INSERT INTO devices(id,name,token_hash,created_at) VALUES(?,?,?,?)').run(id, id, tokenHash(token), Date.now());
  const server = createServer({ db, port: 0, blobDir: join(dir, 'blobs') });
  t.after(async () => { delete globalThis.window; await new Promise((resolve) => server.close(resolve)); db.close(); rmSync(dir, { recursive: true, force: true }); });
  await server.listenOn();
  const base = `http://127.0.0.1:${server.address().port}`;
  const health = await (await fetch(`${base}/v1/health`, { headers: { authorization: `Bearer ${tokenA}`, 'x-studyless-device-id': 'device-a' } })).json();
  assert.equal(health.schema, 4); assert.equal(health.ok, true); assert.equal(typeof health.version, 'string');

  const A = await startDevice(base, 'device-a', tokenA);
  const items = [{ kind: 'session', refId: 's1', title: 'Analysis', planned: 60, status: 'partial' }, { kind: 'todo', refId: 't1', title: 'Blatt 5', planned: 0, status: 'open' }];
  // The evening review is gone from the app, but day reviews written by older versions still sync.
  const row = await A.run((s) => s.addRow('dayreviews', { id: '2026-11-16', date: '2026-11-16', items: JSON.stringify(items), note: 'halb fertig', status: 'draft', aiStatus: '', changes: '[]' }));
  assert.equal(row.id, '2026-11-16'); assert.equal(row.items, JSON.stringify(items));
  await A.run((s) => s.updateRow('dayreviews', '2026-11-16', { aiStatus: 'skipped' }));
  await A.run((s) => s.flush());
  assert.equal(A.saved().dayreviews[0].status, 'draft');
  const quiz = await A.run((s) => s.addQuiz({ title: 'Probeklausur Analysis', source: 'generated', examId: null, deckIds: ['d1'], questions: [{ id: 'q1', type: 'sc', text: 'Was ist 1+1?', options: [{ text: '2', correct: true, why: 'Addition' }, { text: '3', correct: false }], sources: [] }], cacheKey: 'k1' }));
  await A.run((s) => s.addQuizResult({ quizId: quiz.id, start: 1000, end: 2000, seconds: 1, score: 1, max: 1, answers: [{ q: 'q1', picked: [0] }], config: { n: 1 } }));
  assert.equal((await A.sync()).state, 'synced');

  const B = await startDevice(base, 'device-b', tokenB);
  assert.equal((await B.sync()).state, 'synced');
  const data = B.store.getData();
  assert.equal(data.dayreviews.length, 1);
  const got = data.dayreviews[0];
  assert.deepEqual([got.id, got.date, got.status, got.aiStatus, got.note], ['2026-11-16', '2026-11-16', 'draft', 'skipped', 'halb fertig']);
  assert.deepEqual(JSON.parse(got.items), items);
  assert.equal(data.quizzes[0].title, 'Probeklausur Analysis');
  assert.equal(JSON.parse(data.quizzes[0].questions)[0].options[0].why, 'Addition');
  assert.deepEqual([data.quizresults[0].quizId, data.quizresults[0].score, JSON.parse(data.quizresults[0].config)], [quiz.id, 1, { n: 1 }]);
  assert.equal(B.saved().dayreviews[0].status, 'draft', 'the synced state was persisted on B');

  await B.run((s) => s.updateRow('dayreviews', '2026-11-16', { status: 'done', changes: JSON.stringify([{ action: 'todo.update', undo: { id: 't1', patch: { dueDate: '' } } }]) }));
  await B.sync(); await A.sync();
  const back = A.store.getData().dayreviews[0];
  assert.equal(back.status, 'done');
  assert.equal(JSON.parse(back.changes)[0].action, 'todo.update');
  assert.equal(await A.run((s) => s.deleteQuiz(quiz.id)), true);
  await A.sync(); await B.sync();
  assert.equal(B.store.getData().quizzes.length, 0);
  assert.equal(B.store.getData().quizresults.length, 1, 'results outlive their quiz');
});

test('store helpers reject bad input and roll back', async () => {
  const A = await startDevice('http://127.0.0.1:1', 'device-x', 'unused');
  await A.run(async (s) => {
    assert.throws(() => s.addRow('dayreviews', { id: '16.11.2026', date: '16.11.2026', status: 'draft' }), /Invalid operation/);
    assert.throws(() => s.addRow('dayreviews', { id: '2026-11-16', date: '2026-11-16', status: 'finished' }), /Invalid operation/);
    assert.equal(s.getData().dayreviews.length, 0, 'failed add leaves no row behind');
    assert.throws(() => s.addRow('nonsense', {}), /Unbekannte Entität/);
    assert.throws(() => s.addRow('blobs', { id: 'x'.repeat(64), mime: 'image/png', size: 1, name: '' }), /Invalid operation/);
    const dr = s.addRow('dayreviews', { id: '2026-11-17', date: '2026-11-17', items: '[]', note: '', status: 'draft', aiStatus: '', changes: '[]' });
    assert.deepEqual([dr.status, dr.items, dr.changes, dr.aiStatus], ['draft', '[]', '[]', '']);
    assert.equal(s.deleteRow('dayreviews', '2026-11-17'), true);
    assert.equal(s.deleteRow('dayreviews', '2026-11-17'), false);
  });
});

// Supervisor check: a live answer and the replay of its op must produce the same card state.
import { test as replayTest } from 'node:test';
import replayAssert from 'node:assert/strict';
import { Session as ReplaySession } from '../src/renderer/lib/queue.js';
import { applyOperations as replayApply, operationsForDiff as replayDiff } from '../src/renderer/lib/oplog.js';
import { newCardFields as replayNew } from '../src/renderer/lib/scheduler.js';

replayTest('live schedule equals replay (target retention and FSRS weights frozen/synced)', () => {
  const now = Date.UTC(2026, 10, 16, 12);
  const base = { version: 4, settings: { targetRetention: 0.92, maxNewPerDay: 40, dayStartHour: 4 }, exams: [{ id: 'e1', course: 'S', title: 'K', date: '2027-03-01', time: '', location: '', note: '', color: '#112233', tentative: false }], decks: [{ id: 'd1', name: 'D', examId: 'e1', createdAt: 1 }], cards: [{ id: 'c1', deckId: 'd1', front: 'f', back: 'b', createdAt: 1, ...replayNew() }], reviews: [], todos: [], calendars: [], events: [], blocks: [], checkins: [], studysessions: [], ops: [] };
  const seeded = JSON.parse(JSON.stringify(base));
  replayDiff(null, seeded, 'devA', now - 1000);
  const before = replayApply(seeded, seeded.ops);
  const live = JSON.parse(JSON.stringify(before));
  const s = new ReplaySession(live, { nowMs: now });
  s.answer(5, now); // graduates directly
  const liveCard = live.cards.find((c) => c.id === 'c1');
  replayDiff(before, live, 'devA', now);
  const replayed = replayApply(before, live.ops).cards.find((c) => c.id === 'c1');
  for (const f of ['state', 'due', 'interval', 'stability', 'difficulty', 'reps', 'lapses']) replayAssert.deepEqual(replayed[f], liveCard[f], f);
});
