import { applyRemoteOperations, flush, getData } from './store.js';
import { legacyBaselineConflicts, CALENDAR_ENTITIES, CHECKIN_ENTITIES, STUDY_ENTITIES, isV3Op, isV4Op } from './oplog.js';
import { syncBlobs } from './blobs.js';

const MAX_PUSH_OPS = 500;
const MAX_PUSH_BYTES = 1_500_000;

function pushBatches(ops) {
  const batches = [];
  let batch = [];
  let bytes = 2; // []
  for (const op of ops) {
    const opBytes = new TextEncoder().encode(JSON.stringify(op)).length;
    const nextBytes = bytes + opBytes + (batch.length ? 1 : 0);
    if (batch.length && (batch.length >= MAX_PUSH_OPS || nextBytes > MAX_PUSH_BYTES)) {
      batches.push(batch);
      batch = [];
      bytes = 2;
    }
    if (opBytes + 2 > MAX_PUSH_BYTES) throw new Error('Ein Sync-Eintrag ist zu gross');
    bytes += opBytes + (batch.length ? 1 : 0);
    batch.push(op);
  }
  if (batch.length) batches.push(batch);
  return batches;
}

/** Operations an older sync server accepts (pre-2.0: no deck colours, pre-2.3: no calendar entities, pre-2.5: no check-ins, pre-2.6: no study sessions, pre-3.0: no 3.0 entities, fields or review retention). */
export const isLegacyCompatible = (op) => !(op.entity === 'decks' && op.field === 'color') && !CALENDAR_ENTITIES.has(op.entity) && !CHECKIN_ENTITIES.has(op.entity) && !STUDY_ENTITIES.has(op.entity) && !isV3Op(op) && !isV4Op(op);

/** Schema level the server reports: 3 from Studyless 3.0 on, 2 for older servers (their /v1/health has no schema field), null if unknown. */
async function serverSchema(api) {
  if (typeof api.sync.health !== 'function') return null;
  try { const h = await api.sync.health(); return h && typeof h === 'object' ? (Number.isInteger(h.schema) ? h.schema : 2) : null; } catch { return null; }
}

/** Electron prefixes rejected IPC calls with implementation detail that is useless in the sidebar. */
export function syncErrorMessage(error) {
  const fallback = 'Sync offline oder fehlgeschlagen';
  let message = typeof error?.message === 'string' ? error.message.trim() : '';
  message = message.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i, '').trim();
  return message || fallback;
}

export async function runSyncCycle(api = window.api, store = { applyRemoteOperations, flush, getData }, { syncBlobs: blobSync = syncBlobs } = {}) {
  if (!api?.sync || !store.getData) return { state: 'local', message: 'Nur auf diesem Gerät gespeichert' };
  const config = await api.sync.getConfig();
  if (!config.configured) return { state: 'local', message: 'Lokal gespeichert' };
  await store.flush();
  let backedUp = false;
  const ensureBackup = async () => {
    if (backedUp) return;
    await api.sync.begin(); // backup before applying the first remote operation
    backedUp = true;
  };
  let cursor = await api.sync.getCursor();
  let pulled = 0; const legacyConflicts = new Set(); let completed = false;
  for (let pageNo = 0; pageNo < 10_000; pageNo++) {
    const page = await api.sync.pull(cursor);
    if (page.ops.length) {
      await ensureBackup();
      legacyBaselineConflicts(store.getData().ops, page.ops).forEach((id) => legacyConflicts.add(id));
      store.applyRemoteOperations(page.ops);
      await store.flush(); // persist operations and materialized data before cursor ack
      pulled += page.ops.length;
    }
    if (page.cursor > cursor) { await api.sync.ack(page.cursor); cursor = page.cursor; }
    if (!page.hasMore) { completed = true; break; }
  }
  if (!completed) throw new Error('Sync-Paginierung hat das Ende nicht erreicht');
  // A device may only upload operations it authored. Pulled operations remain in
  // the local log for replay, but forwarding them would fail server attribution
  // checks (and would let a stolen device token impersonate another device).
  const deviceId = api.deviceId;
  const ops = (store.getData().ops || []).filter((op) => op.deviceId === deviceId || op.deviceId === 'bootstrap');
  const schema = await serverSchema(api);
  const upToDate = schema !== null && schema >= 3;
  const outdated = schema !== null && schema < 3;
  // A server that reports schema < 3 never sees 3.0 operations, one below 4 never sees 3.4 operations (starred cards);
  // with an unknown schema everything is tried and the fallback below applies.
  const sendable = schema === null ? ops : ops.filter((op) => !(schema < 3 && isV3Op(op)) && !(schema < 4 && isV4Op(op)));
  let heldBack = ops.length - sendable.length;
  let pushedCount = 0; let usedLegacyFallback = false;
  try {
    for (const batch of pushBatches(sendable)) pushedCount += (await api.sync.push(batch)).accepted;
  } catch (error) {
    // Older sync servers reject fields they do not know yet. Push everything else;
    // the held-back operations stay in the log and go up once the server is updated.
    const legacy = sendable.filter(isLegacyCompatible);
    if (upToDate || legacy.length === sendable.length) throw error;
    usedLegacyFallback = true;
    heldBack = ops.length - legacy.length;
    for (const batch of pushBatches(legacy)) pushedCount += (await api.sync.push(batch)).accepted;
  }
  // Pull the newly allocated server sequences so next-run cursor is current.
  completed = false;
  for (let pageNo = 0; pageNo < 10_000; pageNo++) {
    const page = await api.sync.pull(cursor);
    if (page.ops.length) {
      await ensureBackup();
      legacyBaselineConflicts(store.getData().ops, page.ops).forEach((id) => legacyConflicts.add(id));
      store.applyRemoteOperations(page.ops);
      await store.flush(); pulled += page.ops.length;
    }
    if (page.cursor > cursor) { await api.sync.ack(page.cursor); cursor = page.cursor; }
    if (!page.hasMore) { completed = true; break; }
  }
  if (!completed) throw new Error('Sync-Paginierung hat das Ende nicht erreicht');
  // Images travel after the operations so a `blobs` row never reaches a device before its bytes can be fetched. Failures never fail the cycle.
  let blobs = { up: 0, down: 0 };
  if (!outdated) { try { blobs = (await blobSync()) || blobs; } catch { /* retried on the next cycle */ } }
  const waitingForServer = (usedLegacyFallback || (schema !== null && schema < 4)) && heldBack > 0;
  const message = legacyConflicts.size
    ? 'Altbestände unterschieden; Backup vor Zusammenführung gesichert'
    : waitingForServer
      ? `Server-Update nötig, ${heldBack} Änderungen warten`
      : `Synchronisiert, ${pulled} Änderungen empfangen`;
  return { state: legacyConflicts.size || waitingForServer ? 'warning' : 'synced', message, cursor, pushed: pushedCount, legacyConflicts: [...legacyConflicts], heldBack: waitingForServer ? heldBack : 0, blobs };
}

export function createSyncScheduler({ run, onStatus, intervalMs = 5 * 60_000, focusDebounceMs = 1800, timers = globalThis } = {}) {
  let active = null, interval = null, focusTimer = null, retryTimer = null, retryMs = 15_000, stopped = true;
  const clearRetry = () => { if (retryTimer !== null) { timers.clearTimeout(retryTimer); retryTimer = null; } };
  const execute = (reason) => {
    if (stopped) return Promise.resolve(null);
    if (active) return active;
    clearRetry();
    active = Promise.resolve().then(() => run(reason)).then((s) => {
      retryMs = 15_000; onStatus?.(s); return s;
    }).catch((err) => {
      const message = syncErrorMessage(err);
      onStatus?.({ state: 'error', message });
      const wait = retryMs; retryMs = Math.min(retryMs * 2, 15 * 60_000);
      if (!stopped) {
        clearRetry();
        retryTimer = timers.setTimeout(() => { retryTimer = null; if (!stopped) execute('retry'); }, wait);
      }
      return { state: 'error', message };
    }).finally(() => { active = null; });
    return active;
  };
  return {
    start() {
      if (!stopped) return;
      stopped = false;
      interval = timers.setInterval(() => { if (retryTimer === null) execute('interval'); }, intervalMs);
      timers.setTimeout(() => execute('startup'), 0); // caller never awaits this; window is already ready
    },
    manual() { return execute('manual'); },
    focus() { timers.clearTimeout(focusTimer); focusTimer = timers.setTimeout(() => execute('focus'), focusDebounceMs); },
    sessionComplete() { return execute('session-complete'); },
    stop() { stopped = true; timers.clearInterval(interval); timers.clearTimeout(focusTimer); clearRetry(); interval = null; focusTimer = null; },
    get busy() { return !!active; },
  };
}
