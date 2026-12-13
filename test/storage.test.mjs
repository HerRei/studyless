import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';

const require = createRequire(import.meta.url);

function loadStorage(userDataDir) {
  const electronId = require.resolve('electron');
  const storageId = require.resolve('../src/main/storage.js');
  const prevElectron = require.cache[electronId];
  const prevStorage = require.cache[storageId];
  require.cache[electronId] = {
    id: electronId,
    filename: electronId,
    loaded: true,
    exports: { app: { getPath: () => userDataDir } },
  };
  delete require.cache[storageId];
  const storage = require(storageId);
  return {
    storage,
    restore() {
      if (prevStorage) require.cache[storageId] = prevStorage;
      else delete require.cache[storageId];
      if (prevElectron) require.cache[electronId] = prevElectron;
      else delete require.cache[electronId];
    },
  };
}

test('backupBeforeSync keeps only the newest 3 sync backups and leaves other files alone', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'studyless-storage-'));
  const { storage, restore } = loadStorage(dir);
  t.after(() => {
    restore();
    rmSync(dir, { recursive: true, force: true });
  });

  const mainContent = JSON.stringify({ version: 4, exams: [], decks: [], cards: [], marker: 'live' });
  writeFileSync(join(dir, 'data.json'), mainContent);
  writeFileSync(join(dir, 'data.pre-v3-1000.json'), '{"pre":"v3"}');
  writeFileSync(join(dir, 'data.pre-pair-2000.json'), '{"pre":"pair"}');
  writeFileSync(join(dir, 'data.backup.json'), '{"periodic":true}');
  writeFileSync(join(dir, 'device.json'), '{"deviceId":"dev-1"}');

  // Pre-seed older sync backups with distinct timestamps (including differing digit lengths).
  for (const name of [
    'data.sync-backup-900-a.json',
    'data.sync-backup-1000-b.json',
    'data.sync-backup-2000-c.json',
    'data.sync-backup-3000-d.json',
  ]) {
    writeFileSync(join(dir, name), `{"old":"${name}"}`);
  }

  const created = storage.backupBeforeSync();
  assert.ok(created);
  const syncBackups = readdirSync(dir).filter((n) => n.startsWith('data.sync-backup-')).sort();
  assert.equal(syncBackups.length, 3);
  assert.ok(syncBackups.includes('data.sync-backup-2000-c.json'));
  assert.ok(syncBackups.includes('data.sync-backup-3000-d.json'));
  assert.ok(syncBackups.includes(basename(created)));
  assert.equal(readFileSync(created, 'utf8'), mainContent);

  // Rapid repeated calls within the same millisecond also stay bounded at 3 and keep the latest copy.
  let latest = null;
  for (let i = 0; i < 4; i++) latest = storage.backupBeforeSync();
  const afterBurst = readdirSync(dir).filter((n) => n.startsWith('data.sync-backup-'));
  assert.equal(afterBurst.length, 3);
  assert.ok(afterBurst.includes(basename(latest)));

  // data.json, data.pre-* and other files remain untouched.
  assert.equal(readFileSync(join(dir, 'data.json'), 'utf8'), mainContent);
  assert.equal(readFileSync(join(dir, 'data.pre-v3-1000.json'), 'utf8'), '{"pre":"v3"}');
  assert.equal(readFileSync(join(dir, 'data.pre-pair-2000.json'), 'utf8'), '{"pre":"pair"}');
  assert.equal(readFileSync(join(dir, 'data.backup.json'), 'utf8'), '{"periodic":true}');
  assert.equal(readFileSync(join(dir, 'device.json'), 'utf8'), '{"deviceId":"dev-1"}');
});
