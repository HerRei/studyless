import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyOperations, bootstrapOperations, makeOperation, mergeOperations, operationsForDiff } from '../src/renderer/lib/oplog.js';
import { createSyncScheduler, runSyncCycle, syncErrorMessage } from '../src/renderer/lib/sync-controller.js';
import { newCardFields, schedule } from '../src/renderer/lib/scheduler.js';
const require = createRequire(import.meta.url);
const { createServer, openDatabase, tokenHash } = require('../server/server.js');

function op(deviceId, type, entity, entityId, extra = {}, physical = 1000, counter = 0) {
  const label = String(extra.field || type).replace(/[^\w:-]/g, '_');
  const tail = String(extra.value ?? extra.payload?.id ?? entityId).replace(/[^\w:-]/g, '_');
  return { opId: `${deviceId}-${label}-${tail}`, deviceId,
    hlc: { physical, counter, deviceId }, ts: physical, type, entity, entityId, ...extra };
}
function baseData() { return { version: 3, settings: { theme: 'system', dayStartHour: 4, targetRetention: .92 }, exams: [], decks: [], cards: [], todos: [], reviews: [], ops: [] }; }

test('operation idempotency, per-field LWW and delete tombstones', () => {
  const initial = baseData();
  const ops = [
    op('a', 'entity.set', 'todos', 't', { field: 'title', value: 'old' }, 100),
    op('b', 'entity.set', 'todos', 't', { field: 'title', value: 'new' }, 101),
    op('a', 'entity.set', 'todos', 't', { field: 'notes', value: 'kept' }, 99),
    op('b', 'entity.delete', 'todos', 't', {}, 90),
    op('a', 'entity.set', 'todos', 't', { field: 'title', value: 'resurrection attempt' }, 999),
  ];
  const state = applyOperations(initial, mergeOperations(ops, ops));
  assert.deepEqual(state.todos, []);
  assert.deepEqual(state.tombstones.todos.map((x) => x.id), ['t']);
  assert.equal(state.ops.length, 5);
});

test('HLC observes remote future clocks and advances monotonically despite local clock skew', () => {
  const future = op('remote', 'entity.set', 'todos', 't', { field: 'title', value: 'x' }, 9_000_000);
  const generated = makeOperation({ deviceId: 'local', previous: [future], type: 'entity.set', entity: 'todos', entityId: 't', field: 'notes', value: 'y', ts: 500, now: 200 });
  assert.ok(generated.hlc.physical >= future.hlc.physical);
  const later = makeOperation({ deviceId: 'local', previous: [future, generated], type: 'entity.set', entity: 'todos', entityId: 't', field: 'dueDate', value: '2026-01-01', ts: 600, now: 300 });
  assert.ok(later.hlc.physical >= generated.hlc.physical);
  assert.ok(later.hlc.counter > generated.hlc.counter);
});

test('two-device same-card concurrent reviews replay identically in shuffled order', () => {
  const base = baseData();
  const common = [
    op('bootstrap', 'entity.set', 'decks', 'd', { field: 'name', value: 'D' }, 1),
    ...Object.entries({ id: 'c', deckId: 'd', front: 'Q', back: 'A', createdAt: 1, ...newCardFields() }).filter(([k]) => k !== 'id').map(([field, value], i) => op('bootstrap', 'entity.set', 'cards', 'c', { field, value }, i + 1)),
  ];
  const mkReview = (deviceId, grade, physical, counter) => op(deviceId, 'review.add', 'reviews', `${deviceId}-r`, { payload: { id: `${deviceId}-r`, cardId: 'c', grade, ts: physical, context: { examDay: null, dayStartHour: 4, settings: {} } } }, physical, counter);
  const reviewA = mkReview('a', 4, 1000, 0);
  const reviewB = mkReview('b', 1, 1000, 0);
  const expectedOps = mergeOperations(common, [reviewA, reviewB]);
  const expected = applyOperations(base, expectedOps);
  assert.equal(expected.reviews.length, 2);
  const expectedCard = { ...newCardFields() };
  for (const review of expected.reviews) Object.assign(expectedCard, schedule(expectedCard, review.grade, review.ts, review.context).fields);
  assert.deepEqual(Object.fromEntries(Object.keys(expectedCard).map((k) => [k, expected.cards[0][k]])), expectedCard);
  for (let i = 0; i < 20; i++) {
    const shuffled = [...expectedOps].sort(() => Math.random() - .5);
    assert.deepEqual(applyOperations(base, shuffled), expected);
  }
});

test('three replicas converge through shuffled pairwise sync and keep card history after deletion', () => {
  const base = baseData();
  const ops = [
    op('a', 'entity.set', 'decks', 'd', { field: 'name', value: 'Deck' }, 1),
    op('a', 'entity.set', 'cards', 'c', { field: 'deckId', value: 'd' }, 2),
    op('b', 'review.add', 'reviews', 'r', { payload: { id: 'r', cardId: 'c', grade: 3, ts: 10, context: { examDay: null, dayStartHour: 4, settings: {} } } }, 10),
    op('c', 'entity.delete', 'cards', 'c', {}, 11),
  ];
  const replicas = [[], [], []];
  const rng = (n) => [...n].sort(() => Math.random() - .5);
  for (let step = 0; step < 50; step++) {
    const i = step % 3, j = (i + 1 + (step % 2)) % 3;
    replicas[i] = mergeOperations(replicas[i], rng(ops), replicas[j]);
    replicas[j] = mergeOperations(replicas[j], rng(ops), replicas[i]);
  }
  const states = replicas.map((x) => applyOperations(base, x));
  assert.deepEqual(states[0], states[1]); assert.deepEqual(states[1], states[2]);
  assert.deepEqual(states[0].cards, []);
  assert.equal(states[0].reviews.length, 1);
});

test('legacy bootstrap produces stable ids and idempotent ops', () => {
  const old = { version: 2, settings: { dayStartHour: 4, theme: 'dark' }, exams: [], decks: [{ id: 'd', name: 'D', createdAt: 1 }], cards: [], reviews: [{ id: 'r', cardId: 'c', grade: 4, ts: 20, examDay: null, dayStartHour: 4 }], todos: [] };
  const a = bootstrapOperations(structuredClone(old));
  const b = bootstrapOperations(structuredClone(old));
  assert.deepEqual(a, b);
  const state = applyOperations(old, a, { localTheme: 'dark' });
  assert.equal(state.decks[0].name, 'D');
  assert.equal(state.settings.theme, 'dark');
  assert.equal(mergeOperations(a, a).length, a.length);
});

test('v2 bootstrap preserves the current learning baseline before new post-migration reviews', () => {
  const old = { version: 2, settings: { dayStartHour: 4, targetRetention: .92, maxNewPerDay: 40 }, exams: [], decks: [{ id: 'd', name: 'D' }],
    cards: [{ id: 'c', deckId: 'd', front: 'Q', back: 'A', createdAt: 1, state: 'review', due: 1_700_000_000_000, interval: 17, ease: 2.2, reps: 9, lapses: 1, step: 0, lastReview: 1_699_000_000_000, suspended: false }],
    reviews: [{ id: 'old-r', cardId: 'c', grade: 1, ts: 1_699_000_000_000, examDay: null, dayStartHour: 4 }], todos: [] };
  const expected = structuredClone(old.cards[0]);
  const boot = applyOperations(old, bootstrapOperations(old));
  for (const k of ['state', 'due', 'interval', 'ease', 'reps', 'lapses', 'step', 'lastReview']) assert.equal(boot.cards[0][k], expected[k]);
  const next = op('new-device', 'review.add', 'reviews', 'new-r', { payload: { id: 'new-r', cardId: 'c', grade: 4, ts: 1_700_000_000_000, context: { examDay: null, dayStartHour: 4, settings: {} } } }, 1_700_000_000_000);
  const reduced = applyOperations(old, mergeOperations(boot.ops, [next]));
  const scheduledOnce = schedule(expected, 4, next.ts, next.payload.context).fields;
  for (const [k, v] of Object.entries(scheduledOnce)) assert.equal(reduced.cards[0][k], v);
  assert.equal(reduced.reviews.length, 2);
});

test('delete then recreate requires a new id; old tombstone remains authoritative', () => {
  const ops = [op('a', 'entity.set', 'todos', 'old', { field: 'title', value: 'Old' }, 1), op('a', 'entity.delete', 'todos', 'old', {}, 2), op('b', 'entity.set', 'todos', 'new', { field: 'title', value: 'Replacement' }, 3)];
  const state = applyOperations(baseData(), ops);
  assert.deepEqual(state.todos, [{ id: 'new', title: 'Replacement' }]);
  assert.deepEqual(state.tombstones.todos, [{ id: 'old' }]);
});

test('diff creates review add and retract operations; repeated diff is idempotent', () => {
  const before = { ...baseData(), cards: [{ id: 'c', deckId: 'd', ...newCardFields() }], decks: [{ id: 'd', name: 'D' }] };
  const after = structuredClone(before); after.reviews.push({ id: 'r', cardId: 'c', grade: 4, ts: 10, examDay: null, dayStartHour: 4 });
  const once = operationsForDiff(structuredClone(before), after, 'device');
  assert.ok(once.some((x) => x.type === 'review.add'));
  const snapshot = structuredClone(after);
  const twice = operationsForDiff(snapshot, after, 'device');
  assert.deepEqual(twice, once);
  const undone = structuredClone(after); undone.reviews = [];
  const removed = operationsForDiff(snapshot, undone, 'device');
  assert.ok(removed.some((x) => x.type === 'review.retract' && x.entityId === 'r'));
});

test('sync uploads only local and bootstrap operations after pulling another device', async () => {
  const local = op('device-a', 'entity.set', 'todos', 'local', { field: 'title', value: 'Local' }, 10);
  const remote = op('device-b', 'entity.set', 'todos', 'remote', { field: 'title', value: 'Remote' }, 11);
  const bootstrap = op('bootstrap', 'entity.set', 'todos', 'seed', { field: 'title', value: 'Seed' }, 1);
  let state = { ...baseData(), ops: [local, bootstrap] };
  let pulls = 0;
  const pushed = [];
  const api = {
    deviceId: 'device-a',
    sync: {
      getConfig: async () => ({ configured: true }), begin: async () => true,
      getCursor: async () => 0, ack: async () => true,
      pull: async () => (++pulls === 1 ? { ops: [remote], cursor: 1, hasMore: false } : { ops: [], cursor: 1, hasMore: false }),
      push: async (ops) => { pushed.push(...ops); return { accepted: ops.length, cursor: 1 }; },
    },
  };
  const store = {
    getData: () => state,
    flush: async () => true,
    applyRemoteOperations: (ops) => { state = { ...state, ops: mergeOperations(state.ops, ops) }; },
  };
  await runSyncCycle(api, store);
  assert.deepEqual(pushed.map((x) => x.deviceId).sort(), ['bootstrap', 'device-a']);
});

test('sync falls back for a pre-2.3 server and tells the user which changes are waiting', async () => {
  const local = op('device-a', 'entity.set', 'todos', 'local', { field: 'title', value: 'Local' }, 10);
  const block = op('device-a', 'entity.set', 'blocks', 'block', { field: 'title', value: 'Lecture' }, 11);
  let state = { ...baseData(), blocks: [{ id: 'block', title: 'Lecture' }], ops: [local, block] };
  let pulls = 0; const attempts = [];
  const api = {
    deviceId: 'device-a',
    sync: {
      getConfig: async () => ({ configured: true }), begin: async () => true,
      getCursor: async () => 0, ack: async () => true,
      pull: async () => ({ ops: [], cursor: 0, hasMore: false, call: ++pulls }),
      push: async (ops) => {
        attempts.push(ops);
        if (ops.some((x) => x.entity === 'blocks')) throw new Error("Error invoking remote method 'sync:push': Error: Sync-Daten wurden vom Server abgelehnt");
        return { accepted: ops.length, cursor: 0 };
      },
    },
  };
  const result = await runSyncCycle(api, { getData: () => state, flush: async () => true, applyRemoteOperations: () => {} });
  assert.equal(result.state, 'warning');
  assert.match(result.message, /Server-Update/);
  assert.match(result.message, /1/);
  assert.deepEqual(attempts.at(-1).map((x) => x.entity), ['todos']);
});

test('sync errors hide Electron IPC boilerplate and keep the useful cause', () => {
  assert.equal(syncErrorMessage(new Error("Error invoking remote method 'sync:pull': Error: Sync offline oder nicht erreichbar")), 'Sync offline oder nicht erreichbar');
  assert.equal(syncErrorMessage(null), 'Sync offline oder fehlgeschlagen');
});

test('sync does not call begin when a cycle pulls no operations', async () => {
  const local = op('device-a', 'entity.set', 'todos', 'local', { field: 'title', value: 'Local' }, 10);
  const state = { ...baseData(), ops: [local] };
  let beginCalls = 0;
  const api = {
    deviceId: 'device-a',
    sync: {
      getConfig: async () => ({ configured: true }),
      begin: async () => { beginCalls++; return true; },
      getCursor: async () => 5,
      ack: async () => true,
      pull: async () => ({ ops: [], cursor: 5, hasMore: false }),
      push: async (ops) => ({ accepted: ops.length, cursor: 5 }),
    },
  };
  await runSyncCycle(api, { getData: () => state, flush: async () => true, applyRemoteOperations: () => {} });
  assert.equal(beginCalls, 0);
});

test('sync calls begin once right before the first remote apply across pages and pulls', async () => {
  const remote1 = op('device-b', 'entity.set', 'todos', 'r1', { field: 'title', value: 'One' }, 11);
  const remote2 = op('device-b', 'entity.set', 'todos', 'r2', { field: 'title', value: 'Two' }, 12);
  const remote3 = op('device-b', 'entity.set', 'todos', 'r3', { field: 'title', value: 'Three' }, 13);
  let state = { ...baseData(), ops: [] };
  const events = [];
  let pulls = 0;
  const api = {
    deviceId: 'device-a',
    sync: {
      getConfig: async () => ({ configured: true }),
      begin: async () => { events.push('begin'); return true; },
      getCursor: async () => 0,
      ack: async () => true,
      pull: async () => {
        pulls++;
        events.push(`pull:${pulls}`);
        if (pulls === 1) return { ops: [remote1], cursor: 1, hasMore: true };
        if (pulls === 2) return { ops: [remote2], cursor: 2, hasMore: false };
        if (pulls === 3) return { ops: [remote3], cursor: 3, hasMore: false };
        return { ops: [], cursor: 3, hasMore: false };
      },
      push: async () => ({ accepted: 0, cursor: 2 }),
    },
  };
  const store = {
    getData: () => state,
    flush: async () => true,
    applyRemoteOperations: (ops) => {
      events.push(`apply:${ops.map((x) => x.entityId).join(',')}`);
      state = { ...state, ops: mergeOperations(state.ops, ops) };
    },
  };
  await runSyncCycle(api, store);
  assert.deepEqual(events, ['pull:1', 'begin', 'apply:r1', 'pull:2', 'apply:r2', 'pull:3', 'apply:r3']);

  // Also when only the post-push pull returns operations: begin runs once right before that apply.
  const secondEvents = [];
  let secondPulls = 0;
  const secondApi = {
    deviceId: 'device-a',
    sync: {
      getConfig: async () => ({ configured: true }),
      begin: async () => { secondEvents.push('begin'); return true; },
      getCursor: async () => 0,
      ack: async () => true,
      pull: async () => {
        secondPulls++;
        secondEvents.push(`pull:${secondPulls}`);
        return secondPulls === 1 ? { ops: [], cursor: 0, hasMore: false } : { ops: [remote1], cursor: 1, hasMore: false };
      },
      push: async () => ({ accepted: 0, cursor: 0 }),
    },
  };
  let secondState = { ...baseData(), ops: [] };
  await runSyncCycle(secondApi, {
    getData: () => secondState,
    flush: async () => true,
    applyRemoteOperations: (ops) => {
      secondEvents.push(`apply:${ops.map((x) => x.entityId).join(',')}`);
      secondState = { ...secondState, ops: mergeOperations(secondState.ops, ops) };
    },
  });
  assert.deepEqual(secondEvents, ['pull:1', 'pull:2', 'begin', 'apply:r1']);
});

test('sync scheduler keeps a single retry timer across failing intervals and focus triggers', async () => {
  let now = 0;
  let nextId = 1;
  const pending = new Map();
  const timers = {
    setTimeout(fn, ms) {
      const id = nextId++;
      pending.set(id, { id, fn, at: now + Math.max(0, ms), interval: null });
      return id;
    },
    clearTimeout(id) { pending.delete(id); },
    setInterval(fn, ms) {
      const id = nextId++;
      pending.set(id, { id, fn, at: now + ms, interval: ms });
      return id;
    },
    clearInterval(id) { pending.delete(id); },
  };
  const flushMicrotasks = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
  const advanceTo = async (target) => {
    while (true) {
      let earliest = null;
      for (const task of pending.values()) {
        if (task.at <= target && (!earliest || task.at < earliest.at || (task.at === earliest.at && task.id < earliest.id))) earliest = task;
      }
      if (!earliest) break;
      now = earliest.at;
      if (earliest.interval !== null) earliest.at = now + earliest.interval;
      else pending.delete(earliest.id);
      earliest.fn();
      await flushMicrotasks();
    }
    now = target;
  };
  const timeoutCount = () => [...pending.values()].filter((t) => t.interval === null).length;

  let failing = true;
  let runs = 0;
  let maxTimeouts = 0;
  const scheduler = createSyncScheduler({
    run: async () => {
      runs++;
      maxTimeouts = Math.max(maxTimeouts, timeoutCount());
      if (failing) throw new Error('offline');
      return { state: 'synced', message: 'ok' };
    },
    intervalMs: 5 * 60_000,
    focusDebounceMs: 1800,
    timers,
  });

  scheduler.start();
  // Simulate 2 hours offline with periodic focus switches: retry timers must never multiply.
  await advanceTo(30 * 60_000);
  scheduler.focus();
  await advanceTo(30 * 60_000 + 5_000);
  scheduler.focus();
  await advanceTo(2 * 60 * 60_000);

  maxTimeouts = Math.max(maxTimeouts, timeoutCount());
  assert.ok(timeoutCount() <= 1, `expected at most 1 pending retry timeout, got ${timeoutCount()}`);
  assert.ok(maxTimeouts <= 2, `expected bounded pending timeouts (retry + optional focus), got ${maxTimeouts}`);
  assert.ok(runs <= 20, `expected bounded backoff retries over 2 hours, got ${runs}`);

  // Once the server recovers, a manual sync cancels any pending retry and normal interval resumes.
  failing = false;
  await scheduler.manual();
  await flushMicrotasks();
  assert.equal(timeoutCount(), 0);
  const runsAfterRecover = runs;
  await advanceTo(now + 10 * 60_000);
  assert.equal(runs, runsAfterRecover + 2);

  // Stopping while failing leaves no dangling timers behind.
  failing = true;
  await scheduler.manual();
  await flushMicrotasks();
  scheduler.stop();
  assert.equal(pending.size, 0);
});

test('SQLite API requires per-device auth, attributes operations, paginates, de-duplicates, and revokes', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'studyless-sync-test-'));
  const db = openDatabase(join(dir, 'sync.sqlite'));
  const token = `token-${'a'.repeat(40)}`;
  const device = 'device-a';
  db.prepare('INSERT INTO devices(id,name,token_hash,created_at) VALUES(?,?,?,?)').run(device, 'Device A', tokenHash(token), Date.now());
  const server = createServer({ db, port: 0 });
  t.after(async () => { await new Promise((resolve) => server.close(resolve)); db.close(); rmSync(dir, { recursive: true, force: true }); });
  await server.listenOn();
  const base = `http://127.0.0.1:${server.address().port}`;
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'x-studyless-device-id': device };
  assert.equal((await fetch(`${base}/v1/health`)).status, 401);
  assert.equal((await fetch(`${base}/v1/health`, { headers })).status, 200);
  const validOp = (id) => op(device, 'entity.set', 'todos', id, { field: 'title', value: id }, 100);
  const one = validOp('t1'), two = validOp('t2');
  assert.equal((await fetch(`${base}/v1/push`, { method: 'POST', headers, body: JSON.stringify({ ops: [{ ...one, deviceId: 'spoofed' }] }) })).status, 400);
  const pushed = await fetch(`${base}/v1/push`, { method: 'POST', headers, body: JSON.stringify({ ops: [one, two] }) });
  assert.equal((await pushed.json()).accepted, 2);
  const again = await fetch(`${base}/v1/push`, { method: 'POST', headers, body: JSON.stringify({ ops: [one] }) });
  assert.equal((await again.json()).accepted, 0);
  const firstPage = await fetch(`${base}/v1/pull?since=0&limit=1`, { headers }).then((x) => x.json());
  assert.equal(firstPage.ops.length, 1); assert.equal(firstPage.hasMore, true); assert.equal(firstPage.ops[0].deviceId, device);
  const secondPage = await fetch(`${base}/v1/pull?since=${firstPage.cursor}&limit=1`, { headers }).then((x) => x.json());
  assert.equal(secondPage.ops.length, 1); assert.ok(secondPage.cursor > firstPage.cursor);
  assert.equal((await fetch(`${base}/v1/health`, { headers: { ...headers, 'x-studyless-device-id': 'another-device' } })).status, 401);
  db.prepare('UPDATE devices SET revoked_at=? WHERE id=?').run(Date.now(), device);
  assert.equal((await fetch(`${base}/v1/pull?since=0`, { headers })).status, 401);
});
