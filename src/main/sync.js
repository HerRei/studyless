'use strict';

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);
const MAX_OPS = 500;
function validateSyncUrl(raw, { allowHttpLoopback = false, requireTailnet = false } = {}) {
  let u;
  try { u = new URL(raw); } catch (_) { throw new Error('Ungültige Sync-Adresse'); }
  if (u.username || u.password || u.search || u.hash) throw new Error('Sync-Adresse darf keine Zugangsdaten oder Zusatzparameter enthalten');
  const loopback = LOOPBACK.has(u.hostname.toLowerCase());
  if (u.protocol !== 'https:' && !(allowHttpLoopback && loopback && u.protocol === 'http:')) throw new Error('Sync benötigt HTTPS; HTTP ist nur für localhost/127.0.0.1 in Entwicklung erlaubt');
  if (requireTailnet && !loopback && !u.hostname.toLowerCase().endsWith('.ts.net')) throw new Error('Produktive Sync-Adressen müssen unter *.ts.net liegen');
  return u.origin;
}
async function request(url, options = {}, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { ...options, redirect: 'error', signal: controller.signal, headers: { 'content-type': 'application/json', ...(options.headers || {}) } });
    return response;
  } finally { clearTimeout(timer); }
}
function safeMessage(err) {
  if (err?.name === 'AbortError') return 'Sync-Zeitüberschreitung';
  if (err?.status === 401) return 'Sync-Anmeldung fehlgeschlagen (Gerätetoken prüfen)';
  if (err?.status === 413) return 'Sync-Daten sind zu gross';
  if (err?.status === 400) return 'Sync-Daten wurden vom Server abgelehnt';
  return 'Sync offline oder nicht erreichbar';
}
async function pullPage({ url, token, deviceId, cursor, allowHttpLoopback = false, requireTailnet = false }) {
  const base = validateSyncUrl(url, { allowHttpLoopback, requireTailnet });
  const response = await request(`${base}/v1/pull?since=${encodeURIComponent(cursor)}&limit=250`, { headers: { authorization: `Bearer ${token}`, 'x-studyless-device-id': deviceId } });
  if (!response.ok) throw Object.assign(new Error('pull failed'), { status: response.status });
  const page = await response.json();
  if (!Array.isArray(page.ops) || !Number.isSafeInteger(page.cursor) || page.cursor < cursor || typeof page.hasMore !== 'boolean') throw new Error('Invalid sync response');
  return page;
}
async function pushOperations({ url, token, deviceId, operations, allowHttpLoopback = false, requireTailnet = false }) {
  const base = validateSyncUrl(url, { allowHttpLoopback, requireTailnet });
  let cursor = 0; let accepted = 0;
  for (let i = 0; i < operations.length; i += MAX_OPS) {
    const batch = operations.slice(i, i + MAX_OPS);
    const response = await request(`${base}/v1/push`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'x-studyless-device-id': deviceId }, body: JSON.stringify({ ops: batch }) });
    if (!response.ok) throw Object.assign(new Error('push failed'), { status: response.status });
    const result = await response.json();
    if (!Number.isSafeInteger(result.cursor) || !Number.isInteger(result.accepted)) throw new Error('Invalid sync response');
    cursor = result.cursor; accepted += result.accepted;
  }
  return { cursor, accepted };
}
/** GET /v1/health: `{ok, version, schema}`. Servers before 3.0 answer `{ok:true}` only (no schema field). */
async function health({ url, token, deviceId, allowHttpLoopback = false, requireTailnet = false }) {
  const base = validateSyncUrl(url, { allowHttpLoopback, requireTailnet });
  const response = await request(`${base}/v1/health`, { headers: { authorization: `Bearer ${token}`, 'x-studyless-device-id': deviceId } });
  if (!response.ok) throw Object.assign(new Error('health failed'), { status: response.status });
  const body = await response.json().catch(() => ({}));
  return { ok: body?.ok === true, version: typeof body?.version === 'string' ? body.version.slice(0, 40) : null, schema: Number.isInteger(body?.schema) ? body.schema : 2 };
}
const TOKEN = /^[A-Za-z0-9._~-]{32,256}$/;
const DEVICE_ID = /^[\w:-]{1,180}$/;
/**
 * The pairing link `node server/cli.js provision` prints when SYNC_URL is set (the one the iPhone app opens):
 * studyless://pair?server=<address>#token=<token>. Accepts it anywhere in pasted text. Returns {url, token};
 * the address is not checked here (validateSyncUrl does that with the caller's rules).
 */
function parsePairLink(text) {
  const match = /studyless:\/\/pair[^\s<>"']*/i.exec(String(text || ''));
  if (!match) throw new Error('Kein Pairing-Link gefunden (studyless://pair?server=…#token=…)');
  let link;
  try { link = new URL(match[0]); } catch (_) { throw new Error('Pairing-Link ist ungültig'); }
  const fragment = new URLSearchParams(link.hash.replace(/^#/, ''));
  const url = (link.searchParams.get('server') || '').trim();
  const token = (fragment.get('token') || link.searchParams.get('token') || '').trim();
  if (!url) throw new Error('Im Pairing-Link fehlt die Server-Adresse');
  if (!TOKEN.test(token)) throw new Error('Im Pairing-Link fehlt ein gültiges Gerätetoken');
  return { url, token };
}
/** POST /dashboard/pair: the device id the server issued this token for. */
async function pairDevice({ url, token, allowHttpLoopback = false, requireTailnet = false }) {
  const base = validateSyncUrl(url, { allowHttpLoopback, requireTailnet });
  const response = await request(`${base}/dashboard/pair`, { method: 'POST', body: JSON.stringify({ token }) });
  if (!response.ok) throw Object.assign(new Error('pair failed'), { status: response.status });
  const body = await response.json().catch(() => ({}));
  if (typeof body?.deviceId !== 'string' || !DEVICE_ID.test(body.deviceId)) throw new Error('Invalid pair response');
  return { url: base, deviceId: body.deviceId };
}
module.exports = { validateSyncUrl, pullPage, pushOperations, health, safeMessage, parsePairLink, pairDevice, MAX_OPS };
