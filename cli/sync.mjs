// Sync from the command line: the app's own sync cycle (runSyncCycle) and sync client, run on data.json.
// Images are left to the app, which sends and fetches them on its next sync.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { applyOperations, mergeOperations, reassignDevice } from '../src/renderer/lib/oplog.js';
import { runSyncCycle } from '../src/renderer/lib/sync-controller.js';
import { CliError, backup, deviceId, lock, notRunning, readData, writeAtomic } from './datafile.mjs';

const require = createRequire(import.meta.url);
const client = require('../src/main/sync.js');

// The packaged app's rules (src/main/main.js): HTTPS under *.ts.net. Plain HTTP only on this machine, for tests.
const URL_RULES = { allowHttpLoopback: true, requireTailnet: true };

const fileIn = (dir, name) => path.join(dir, name);
const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
const cursorOf = (dir) => readJson(fileIn(dir, 'sync-state.json'))?.cursor || 0;

/** Written like the app writes sync-config.json and sync-state.json: private, replaced atomically. */
function writePrivate(file, value) {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

function syncError(error) {
  if (error instanceof CliError) return error;
  if (error?.status === 401) return new CliError('UNAUTHORIZED', 'The server does not accept this token for this device (wrong, revoked, or issued for another device).');
  if (error?.status === 409) return new CliError('CONFLICT', 'The server already has these changes with different content. Nothing was lost; data.json was backed up before the sync.');
  if (error?.status) return new CliError('SERVER', `The sync server answered ${error.status}.`);
  if (error?.name === 'AbortError' || error?.name === 'TimeoutError' || error?.cause) return new CliError('OFFLINE', 'The sync server is not reachable. Is Tailscale on?');
  return new CliError('SYNC_FAILED', error?.message || String(error));
}

export function syncStatus(dir) {
  const cursor = cursorOf(dir);
  return { url: readJson(fileIn(dir, 'sync-config.json'))?.url || '', deviceId: deviceId(dir), cursor, hasSynced: cursor > 0 };
}

/**
 * A token belongs to one device id on the server. Data that never synced takes that id: its operations were never sent
 * anywhere. Data that already synced under another id keeps it, or the server would get the same changes twice.
 */
function adoptDeviceId(dir, from, to) {
  if (cursorOf(dir) > 0) {
    throw new CliError('OTHER_DEVICE', `This data already syncs as "${from}", but the token belongs to "${to}". On the server, create a token for this device: node server/cli.js provision ${from} <name>`);
  }
  const data = readData(dir);
  backup(dir);
  writeAtomic(dir, reassignDevice(data, from, to));
  writePrivate(fileIn(dir, 'device.json'), { deviceId: to });
}

/** Connect this data folder to a sync server (the app's address setting) and sync once. */
export async function connect(dir, { url, token }) {
  let base;
  try { base = client.validateSyncUrl(url, URL_RULES); } catch (e) { throw new CliError('INVALID', e.message); }
  let serverId;
  try { serverId = (await client.pairDevice({ url: base, token, ...URL_RULES })).deviceId; } catch (e) { throw syncError(e); }

  notRunning(dir);
  const release = lock(dir);
  const previousId = deviceId(dir);
  try {
    if (serverId !== previousId) adoptDeviceId(dir, previousId, serverId);
    writePrivate(fileIn(dir, 'sync-config.json'), { url: base });
  } finally { release(); }
  return { url: base, deviceId: serverId, previousDeviceId: previousId === serverId ? undefined : previousId, ...(await syncNow(dir, { token })) };
}

/** One sync cycle against the connected server, exactly as the app runs it. */
export async function syncNow(dir, { token }) {
  const url = readJson(fileIn(dir, 'sync-config.json'))?.url;
  if (!url) throw new CliError('NOT_CONNECTED', 'No sync server set. Run: studyless sync connect --url <address> --token <token>');
  if (!token) throw new CliError('USAGE', 'Pass --token or set STUDYLESS_SYNC_TOKEN.');
  notRunning(dir);
  const release = lock(dir);
  try {
    let data = readData(dir);
    const opsBefore = data.ops.length;
    const conn = { url, token, deviceId: deviceId(dir), ...URL_RULES };
    const statePath = fileIn(dir, 'sync-state.json');
    const api = {
      deviceId: conn.deviceId,
      sync: {
        getConfig: async () => ({ configured: true }),
        begin: async () => backup(dir),
        getCursor: async () => cursorOf(dir),
        ack: async (cursor) => writePrivate(statePath, { cursor }),
        pull: (cursor) => client.pullPage({ ...conn, cursor }),
        push: (operations) => client.pushOperations({ ...conn, operations }),
        health: () => client.health(conn),
      },
    };
    const store = {
      getData: () => data,
      applyRemoteOperations(incoming) {
        data.ops = mergeOperations(data.ops, incoming);
        data = applyOperations(data, data.ops, { localTheme: data.settings.theme });
      },
      flush: async () => writeAtomic(dir, data),
    };
    let result;
    try { result = await runSyncCycle(api, store, { syncBlobs: async () => ({ up: 0, down: 0 }) }); } catch (e) { throw syncError(e); }
    return { state: result.state, sent: result.pushed, received: data.ops.length - opsBefore, cursor: result.cursor, heldBack: result.heldBack };
  } finally { release(); }
}
