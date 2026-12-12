// One-button pairing (issue #2): the pairing link, the server's answer to "whose token is this?", and data that never
// synced taking over the token's device id, so its first sync is accepted.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { reassignDevice, makeOperation, applyOperations } from '../src/renderer/lib/oplog.js';
import { runSyncCycle } from '../src/renderer/lib/sync-controller.js';

const require = createRequire(import.meta.url);
const { parsePairLink, pairDevice } = require('../src/main/sync.js');
const { createServer, openDatabase, tokenHash } = require('../server/server.js');

const TOKEN = 'a'.repeat(43);

test('parsePairLink reads the link provision prints, also inside pasted text', () => {
  const link = `studyless://pair?server=${encodeURIComponent('https://studyless.tail1234.ts.net')}#token=${TOKEN}`;
  assert.deepEqual(parsePairLink(link), { url: 'https://studyless.tail1234.ts.net', token: TOKEN });
  assert.deepEqual(parsePairLink(`Device: laptop\nToken (shown once): ${TOKEN}\niOS: ${link}\n`), { url: 'https://studyless.tail1234.ts.net', token: TOKEN });
  assert.deepEqual(parsePairLink(`  ${link.replace('studyless://pair', 'STUDYLESS://PAIR')}  `).token, TOKEN);
  assert.equal(parsePairLink(`studyless://pair?server=https%3A%2F%2Fx.ts.net&token=${TOKEN}`).token, TOKEN, 'token as a query parameter');
});

test('parsePairLink rejects text without a usable link', () => {
  assert.throws(() => parsePairLink(''), /Kein Pairing-Link/);
  assert.throws(() => parsePairLink(`https://x.ts.net#token=${TOKEN}`), /Kein Pairing-Link/);
  assert.throws(() => parsePairLink(`studyless://pair#token=${TOKEN}`), /Server-Adresse/);
  assert.throws(() => parsePairLink('studyless://pair?server=https%3A%2F%2Fx.ts.net#token=short'), /Gerätetoken/);
  assert.throws(() => parsePairLink('studyless://pair?server=https%3A%2F%2Fx.ts.net'), /Gerätetoken/);
});

test('reassignDevice moves only the given device\'s operations and leaves the input alone', () => {
  const settings = { targetRetention: .92, maxNewPerDay: 40, dayStartHour: 4, theme: 'system' };
  const base = { version: 4, settings, exams: [], decks: [], cards: [], reviews: [], todos: [], ops: [] };
  const mine = makeOperation({ deviceId: 'local-1', type: 'entity.set', entity: 'todos', entityId: 't1', field: 'title', value: 'Blatt 5', now: 10 });
  const other = makeOperation({ deviceId: 'phone', previous: [mine], type: 'entity.set', entity: 'todos', entityId: 't2', field: 'title', value: 'Blatt 6', now: 11 });
  const data = applyOperations(base, [mine, other]);
  const before = structuredClone(data);
  const next = reassignDevice(data, 'local-1', 'laptop');
  assert.deepEqual(data, before, 'input untouched');
  const moved = next.ops.find((o) => o.opId === mine.opId);
  assert.deepEqual([moved.deviceId, moved.hlc.deviceId], ['laptop', 'laptop']);
  assert.deepEqual(next.ops.find((o) => o.opId === other.opId), other);
  assert.deepEqual(next.todos.map((t) => t.title).sort(), ['Blatt 5', 'Blatt 6']);
  assert.throws(() => reassignDevice(data, 'local-1', 'bad id!'), /Invalid device id/);
});

// ---- through a real server ----------------------------------------------------------------------------------------
const emptyProfile = () => ({ version: 4, settings: { targetRetention: .92, maxNewPerDay: 40, dayStartHour: 4, theme: 'system' }, exams: [], decks: [], cards: [], reviews: [], todos: [], ops: [] });

/** A desktop app as the renderer sees it: window.api with a device id, its data file and the sync calls. */
async function startApp(base, { deviceId, token, tag }) {
  let saved = null; const backups = [];
  let cursor = 0;
  const api = { deviceId, load: async () => structuredClone(saved || emptyProfile()), save: async (d) => { saved = structuredClone(d); }, backupBefore: async (label) => { backups.push(label); } };
  const call = async (path, init) => {
    const r = await fetch(`${base}${path}`, { ...init, headers: { authorization: `Bearer ${token}`, 'x-studyless-device-id': api.deviceId, 'content-type': 'application/json' } });
    if (!r.ok) throw Object.assign(new Error(`HTTP ${r.status}`), { status: r.status });
    return r.json();
  };
  api.sync = { getConfig: async () => ({ configured: true }), begin: async () => true, getCursor: async () => cursor, ack: async (c) => { cursor = c; },
    pull: (c) => call(`/v1/pull?since=${c}&limit=250`), push: (ops) => call('/v1/push', { method: 'POST', body: JSON.stringify({ ops }) }), health: () => call('/v1/health') };
  const window = { api, addEventListener() {} };
  const store = await import(`../src/renderer/lib/store.js?pair=${tag}`);
  const run = async (fn) => { globalThis.window = window; return fn(store); };
  await run((s) => s.load());
  const sync = () => run((s) => runSyncCycle(api, { applyRemoteOperations: s.applyRemoteOperations, flush: s.flush, getData: s.getData }, { syncBlobs: async () => ({ up: 0, down: 0 }) }));
  return { api, store, run, sync, saved: () => saved, backups };
}

test('data that never synced takes the token\'s device id and its first sync is accepted', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'studyless-pair-'));
  const db = openDatabase(join(dir, 'sync.sqlite'));
  const phoneToken = 'p'.repeat(43);
  for (const [id, token] of [['laptop', TOKEN], ['phone', phoneToken]]) db.prepare('INSERT INTO devices(id,name,token_hash,created_at) VALUES(?,?,?,?)').run(id, id, tokenHash(token), Date.now());
  const server = createServer({ db, port: 0, blobDir: join(dir, 'blobs') });
  t.after(async () => { delete globalThis.window; await new Promise((resolve) => server.close(resolve)); db.close(); rmSync(dir, { recursive: true, force: true }); });
  await server.listenOn();
  const base = `http://127.0.0.1:${server.address().port}`;

  // the app has worked offline under its random id
  const app = await startApp(base, { deviceId: 'local-5f2c', token: TOKEN, tag: 'laptop' });
  await app.run((s) => { s.addExam({ course: 'Analysis', date: '2027-01-20' }); return s.flush(); });
  assert.ok(app.saved().ops.some((o) => o.deviceId === 'local-5f2c'));

  // with its own id the server refuses the push: the token belongs to "laptop"
  await assert.rejects(app.sync(), (e) => e.status === 401);

  // the button: ask the server, then move the operations (backup first)
  const paired = await pairDevice({ url: base, token: TOKEN, allowHttpLoopback: true });
  assert.deepEqual(paired, { url: base, deviceId: 'laptop' });
  await app.run((s) => s.adoptDeviceId('local-5f2c', 'laptop'));
  assert.deepEqual(app.backups, ['pair']);
  assert.ok(app.saved().ops.every((o) => o.deviceId !== 'local-5f2c'), 'on disk under the new id');
  // an edit before the reload is written under the new id as well
  await app.run((s) => { s.addExam({ course: 'Physik', date: '2027-02-02' }); return s.flush(); });
  assert.ok(app.saved().ops.filter((o) => o.deviceId !== 'bootstrap').every((o) => o.deviceId === 'laptop'));

  app.api.deviceId = 'laptop'; // main wrote device.json; after the reload window.api carries it
  assert.equal((await app.sync()).state, 'synced');

  const phone = await startApp(base, { deviceId: 'phone', token: phoneToken, tag: 'phone' });
  assert.equal((await phone.sync()).state, 'synced');
  assert.deepEqual(phone.store.getData().exams.map((e) => e.course).sort(), ['Analysis', 'Physik']);

  await assert.rejects(pairDevice({ url: base, token: 'x'.repeat(43), allowHttpLoopback: true }), (e) => e.status === 401);
  await assert.rejects(pairDevice({ url: 'http://example.org', token: TOKEN, allowHttpLoopback: true }), /HTTPS/);
});
