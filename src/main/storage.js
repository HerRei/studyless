'use strict';
const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');
const { app } = require('electron');
const { migrateWithBackup, migrateToV4, backupBeforeV4, CURRENT_VERSION, DATA_VERSION } = require('./migrate');

const BACKUP_INTERVAL_MS = 10 * 60 * 1000;
let lastBackupAt = 0;
let writeChain = Promise.resolve();

const dir = () => app.getPath('userData');
const file = (n) => path.join(dir(), n);

function readJson(p) {
  return JSON.parse(fs.readFileSync(p, 'utf8').replace(/^﻿/, ''));
}
function valid(d) {
  return d && typeof d === 'object' && Array.isArray(d.exams) && Array.isArray(d.decks) && Array.isArray(d.cards);
}

// Device identity: device.json next to data.json. Created once, never synced
// (data.json is what gets synced; the deviceId must stay local to each machine).
function deviceId() {
  const p = file('device.json');
  try {
    const d = readJson(p);
    if (d && typeof d.deviceId === 'string' && d.deviceId) return d.deviceId;
  } catch (_) {}
  const id = randomUUID();
  fs.mkdirSync(dir(), { recursive: true });
  fs.writeFileSync(p, JSON.stringify({ deviceId: id }));
  return id;
}

/** Take over the device id a sync token was issued for (pairing). The caller has moved the operations already. */
function setDeviceId(id) {
  if (typeof id !== 'string' || !/^[\w:-]{1,180}$/.test(id)) throw new Error('Ungültige Geräte-ID');
  fs.mkdirSync(dir(), { recursive: true });
  const p = file('device.json'), tmp = `${p}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ deviceId: id }));
  fs.renameSync(tmp, p);
}

// Migrate to the current schema; first writes a one-time data.v1-backup.json.
function upgrade(d) {
  const version = d.version || 1;
  if (version < DATA_VERSION) {
    // Studyless 3.0 (data version 4): keep the untouched profile as data.pre-v3-<ts>.json first.
    backupBeforeV4(d, file(`data.pre-v3-${Date.now()}.json`));
    if (version < CURRENT_VERSION) migrateWithBackup(d, file('data.pre-v3-backup.json'));
    migrateToV4(d);
    saveSync(d, true);
  }
  return d;
}

function load() {
  deviceId();
  fs.mkdirSync(dir(), { recursive: true });
  const main = file('data.json');
  if (fs.existsSync(main)) {
    try {
      const d = readJson(main);
      if (valid(d)) return upgrade(d);
      throw new Error('invalid structure');
    } catch (err) {
      if (err?.code === 'PREMIGRATION_BACKUP_FAILED') throw err;
      console.error('data.json unreadable:', err.message);
      try { fs.copyFileSync(main, file(`data.corrupt-${Date.now()}.json`)); } catch (_) {}
      const bak = file('data.backup.json');
      if (fs.existsSync(bak)) {
        try {
          const d = readJson(bak);
          if (valid(d)) { upgrade(d); saveSync(d, true); return d; }
        } catch (e) { console.error('backup unreadable:', e.message); }
      }
    }
  }
  const fresh = require('./seed').emptyData();
  saveSync(fresh, true);
  return fresh;
}

function saveSync(data, skipBackup) {
  fs.mkdirSync(dir(), { recursive: true });
  const main = file('data.json');
  const tmp = file('data.json.tmp');
  const now = Date.now();
  if (!skipBackup && now - lastBackupAt >= BACKUP_INTERVAL_MS && fs.existsSync(main)) {
    try { fs.copyFileSync(main, file('data.backup.json')); lastBackupAt = now; } catch (e) { console.error('backup failed:', e.message); }
  }
  const fd = fs.openSync(tmp, 'w');
  try {
    fs.writeFileSync(fd, JSON.stringify(data));
    fs.fsyncSync(fd);
  } finally { fs.closeSync(fd); }
  fs.renameSync(tmp, main);
}

// Serialised so concurrent saves never interleave.
function save(data) {
  writeChain = writeChain.then(() => saveSync(data));
  return writeChain;
}

function backupBeforeSync() {
  fs.mkdirSync(dir(), { recursive: true });
  const main = file('data.json');
  if (!fs.existsSync(main)) return null;
  const target = file(`data.sync-backup-${Date.now()}-${randomUUID()}.json`);
  fs.copyFileSync(main, target, fs.constants.COPYFILE_EXCL);
  const newest = path.basename(target);
  const tsOf = (n) => Number(/^data\.sync-backup-(\d+)-/.exec(n)?.[1] || 0);
  const mine = fs.readdirSync(dir())
    .filter((n) => /^data\.sync-backup-\d+-.+\.json$/.test(n))
    .sort((a, b) => tsOf(a) - tsOf(b) || (a === newest ? 1 : b === newest ? -1 : a.localeCompare(b)));
  for (const old of mine.slice(0, -3)) { try { fs.rmSync(file(old)); } catch (_) {} }
  return target;
}

/** Rolling backup before a risky step: userData/data.pre-<label>-<ts>.json, the newest three per label are kept. */
function backupBefore(label) {
  const clean = String(label || '').replace(/[^\w-]/g, '').slice(0, 40);
  if (!clean) throw new Error('Ungültige Backup-Bezeichnung');
  fs.mkdirSync(dir(), { recursive: true });
  const main = file('data.json');
  if (!fs.existsSync(main)) return null;
  const target = file(`data.pre-${clean}-${Date.now()}.json`);
  fs.copyFileSync(main, target, fs.constants.COPYFILE_EXCL);
  const mine = fs.readdirSync(dir()).filter((n) => n.startsWith(`data.pre-${clean}-`) && /-\d+\.json$/.test(n)).sort();
  for (const old of mine.slice(0, -3)) { try { fs.rmSync(file(old)); } catch (_) {} }
  return target;
}

module.exports = { load, save, saveSync, valid, deviceId, setDeviceId, backupBeforeSync, backupBefore };
