// Browser bridge for the same renderer and operation log used by the desktop app.
/** App version; scripts/build-web.mjs writes the version from package.json here. */
const WEB_VERSION = '3.0.0';
// The assistant gets every entity, but not the op log; card text and history shrink until the request fits the server's 2 MiB body limit.
const noImages = (html) => String(html ?? '').replace(/<img[^>]*>/gi, '[Bild]');
const ASSISTANT_BUDGET = 1_800_000;
const assistantData = (d = {}) => {
  const insights = d.insights || null;
  const cut = (v, n) => String(v ?? '').slice(0, n);
  const rows = (k) => d[k] || [];
  const build = (textMax, reviewMax) => ({
    settings: d.settings || {}, exams: rows('exams'), decks: rows('decks'), todos: rows('todos'), blocks: rows('blocks'), calendars: rows('calendars').map(({ icloudUrl, ...c }) => ({ ...c, icloudUrl: icloudUrl ? 'yes' : '' })),
    events: rows('events').map((e) => ({ id: e.id, calendarId: e.calendarId, title: cut(e.title, 240), start: e.start, end: e.end, allDay: !!e.allDay, location: cut(e.location, 200), notes: cut(e.notes, 600), recurring: !!e.recurring })),
    studysessions: rows('studysessions').map((x) => ({ ...x, notes: cut(x.notes, 800), focusNote: cut(x.focusNote, 800) })),
    checkins: rows('checkins'), quizresults: rows('quizresults').map(({ answers, ...r }) => r),
    quizzes: rows('quizzes').map((q) => ({ id: q.id, title: q.title, examId: q.examId, source: q.source, createdAt: q.createdAt, questions: (() => { try { return JSON.stringify(JSON.parse(q.questions || '[]').map(() => 0)); } catch { return '[]'; } })() })),
    reviews: rows('reviews').slice(-reviewMax).map((r) => ({ id: r.id, cardId: r.cardId, grade: r.grade, ts: r.ts })),
    cards: rows('cards').slice(0, 8000).map((c) => ({ id: c.id, deckId: c.deckId, front: noImages(c.front).slice(0, textMax), back: noImages(c.back).slice(0, textMax), state: c.state, due: c.due, suspended: !!c.suspended, starred: !!c.starred })),
    insights,
  });
  for (const [textMax, reviewMax] of [[1500, 3000], [600, 1500], [250, 500], [100, 0]]) {
    const out = build(textMax, reviewMax);
    if (JSON.stringify(out).length < ASSISTANT_BUDGET) return out;
  }
  return { ...build(60, 0), events: [] };
};
(() => {
  'use strict';
  const prefix = 'studyless-web-v1-';
  const get = (key) => localStorage.getItem(prefix + key);
  const put = (key, value) => localStorage.setItem(prefix + key, value);
  const linkedDevice = new URLSearchParams(location.search).get('device');
  let deviceId = (!get('token') && /^web-[\w-]{8,80}$/.test(linkedDevice || '') ? linkedDevice : get('device-id')) || `web-${crypto.randomUUID()}`;
  put('device-id', deviceId);
  const empty = () => ({ version: 4, settings: { targetRetention: .92, maxNewPerDay: 40, dayStartHour: 4, theme: 'system' }, exams: [], decks: [], cards: [], reviews: [], todos: [], dayreviews: [], quizzes: [], quizresults: [], blobs: [], ops: [], tombstones: { exams: [], decks: [], cards: [], todos: [] }, reviewTombstones: [] });
  const base = location.origin;
  const database = new Promise((resolve, reject) => {
    const opening = indexedDB.open('studyless-mobile', 1);
    opening.onupgradeneeded = () => opening.result.createObjectStore('records');
    opening.onsuccess = () => resolve(opening.result);
    opening.onerror = () => reject(opening.error);
  });
  async function readRecord(key) {
    const db = await database;
    return new Promise((resolve, reject) => {
      const request = db.transaction('records', 'readonly').objectStore('records').get(key);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }
  async function writeRecord(key, value) {
    const db = await database;
    return new Promise((resolve, reject) => {
      const tx = db.transaction('records', 'readwrite');
      tx.objectStore('records').put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async function listKeys(prefix) {
    const db = await database;
    return new Promise((resolve, reject) => {
      const request = db.transaction('records', 'readonly').objectStore('records').getAllKeys(IDBKeyRange.bound(prefix, `${prefix}\uffff`));
      request.onsuccess = () => resolve(request.result.map(String));
      request.onerror = () => reject(request.error);
    });
  }
  async function deleteRecord(key) {
    const db = await database;
    return new Promise((resolve, reject) => {
      const tx = db.transaction('records', 'readwrite');
      tx.objectStore('records').delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }
  const authHeaders = () => {
    const token = get('token');
    if (!token) throw new Error('Gerätetoken fehlt');
    return { 'authorization': `Bearer ${token}`, 'x-studyless-device-id': deviceId };
  };
  const HASH = /^[a-f0-9]{64}$/;
  const hashOf = (h) => { if (!HASH.test(h || '')) throw new Error('Ungültiger Bild-Hash'); return h; };
  /** Image bytes: local IndexedDB records `blob:<sha256>`; remote through /v1/blob/<sha256>. */
  const blobs = {
    put: async (hash, bytes, mime) => { await writeRecord(`blob:${hashOf(hash)}`, { bytes: new Uint8Array(bytes), mime }); return true; },
    get: async (hash) => { const r = await readRecord(`blob:${hashOf(hash)}`); return r ? { bytes: new Uint8Array(r.bytes), mime: r.mime } : null; },
    has: async (hash) => !!(await readRecord(`blob:${hashOf(hash)}`)),
    list: async () => (await listKeys('blob:')).map((k) => k.slice(5)).filter((h) => HASH.test(h)),
    remote: {
      has: async (hash) => {
        const r = await fetch(`/v1/blob/${hashOf(hash)}`, { method: 'HEAD', cache: 'no-store', headers: authHeaders() });
        if (r.status === 404) return false;
        if (!r.ok) throw new Error(`Bild-Prüfung fehlgeschlagen (${r.status})`);
        return true;
      },
      put: async (hash, bytes, mime) => {
        const r = await fetch(`/v1/blob/${hashOf(hash)}`, { method: 'PUT', cache: 'no-store', headers: { ...authHeaders(), 'content-type': mime || 'application/octet-stream' }, body: bytes });
        if (!r.ok) throw new Error(`Bild-Upload fehlgeschlagen (${r.status})`);
        return true;
      },
      get: async (hash) => {
        const r = await fetch(`/v1/blob/${hashOf(hash)}`, { cache: 'no-store', headers: authHeaders() });
        if (r.status === 404) return null;
        if (!r.ok) throw new Error(`Bild-Download fehlgeschlagen (${r.status})`);
        return { bytes: new Uint8Array(await r.arrayBuffer()), mime: r.headers.get('content-type') || undefined };
      },
    },
  };
  /** Generic AI channel through the server proxy (same session key as the web assistant). Never throws. */
  async function aiCall(kind, req, onChunk) {
    const key = sessionStorage.getItem(prefix + 'assistant-key');
    if (!key) return { ok: false, error: 'API-Key im Assistenten hinterlegen', status: 400 };
    try {
      const response = await fetch('/dashboard/assistant/ai', { method: 'POST', cache: 'no-store', headers: { ...authHeaders(), 'content-type': 'application/json' }, body: JSON.stringify({ ...req, kind, key, model: req?.model || get('assistant-model') || undefined }) });
      if (!response.ok) return { ok: false, error: response.status === 401 ? 'Gerätetoken ungültig oder widerrufen' : 'KI-Anfrage vom Server abgelehnt', status: response.status };
      if (kind === 'json') return await response.json();
      const reader = response.body.getReader(), decoder = new TextDecoder(); let buffer = '', result = { ok: false, error: 'KI-Antwort abgebrochen', status: 0 };
      const feed = (line) => { if (!line.trim()) return; let m; try { m = JSON.parse(line); } catch { return; } if (typeof m.t === 'string') { try { onChunk?.(m.t); } catch { /* caller error */ } } else if (m.done) result = m.ok ? { ok: true } : { ok: false, error: m.error, status: m.status }; };
      for (;;) { const { value, done } = await reader.read(); if (done) break; buffer += decoder.decode(value, { stream: true }); const lines = buffer.split('\n'); buffer = lines.pop(); lines.forEach(feed); }
      feed(buffer);
      return result;
    } catch { return { ok: false, error: 'KI nicht erreichbar', status: 0 }; }
  }

  async function request(path, options = {}) {
    const token = get('token');
    if (!token) throw new Error('Gerätetoken fehlt');
    const response = await fetch(path, {
      ...options,
      cache: 'no-store',
      headers: { 'authorization': `Bearer ${token}`, 'x-studyless-device-id': deviceId, ...(options.body ? { 'content-type': 'application/json' } : {}) },
    });
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      throw new Error(response.status === 401 ? 'Gerätetoken ungültig oder widerrufen' : (body.error || `Anfrage fehlgeschlagen (${response.status})`));
    }
    return response.json();
  }

  async function configure({ url, token }) {
    if (new URL(url).origin !== base) throw new Error('Die Sync-Adresse muss dieser Studyless-Website entsprechen.');
    const candidate = token || get('token');
    if (!/^[A-Za-z0-9._~-]{32,256}$/.test(candidate || '')) throw new Error('Bitte ein gültiges Gerätetoken eingeben.');
    const paired = await fetch('/dashboard/pair', { method: 'POST', cache: 'no-store', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: candidate }) });
    if (!paired.ok) throw new Error(paired.status === 401 ? 'Gerätetoken ungültig oder widerrufen' : `Kopplung fehlgeschlagen (${paired.status})`);
    const { deviceId: canonicalId } = await paired.json();
    if (!/^[\w:-]{1,180}$/.test(canonicalId || '')) throw new Error('Ungültige Geräte-ID vom Server.');
    const old = get('token'), oldDeviceId = deviceId;
    put('token', candidate);
    deviceId = canonicalId;
    put('device-id', deviceId);
    window.api.deviceId = deviceId;
    try { await request('/v1/health'); }
    catch (error) {
      if (old) put('token', old); else localStorage.removeItem(prefix + 'token');
      deviceId = oldDeviceId; put('device-id', deviceId); window.api.deviceId = deviceId;
      throw error;
    }
    document.getElementById('web-pairing')?.remove();
    return { configured: true, secureStorage: false, message: 'Verbunden, Token in diesem Browser gespeichert' };
  }

  function download(name, data) {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
    link.download = name;
    document.body.append(link);
    link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }

  window.api = {
    platform: 'web', version: WEB_VERSION, deviceId,
    load: async () => {
      try {
        const saved = await readRecord('data');
        if (saved) return saved;
        const previous = get('data');
        if (previous) { const migrated = JSON.parse(previous); await writeRecord('data', migrated); localStorage.removeItem(prefix + 'data'); return migrated; }
      } catch { /* local storage fallback below */ }
      try { return JSON.parse(get('data')) || empty(); } catch { return empty(); }
    },
    save: async (data) => { try { await writeRecord('data', data); } catch { put('data', JSON.stringify(data)); } },
    sync: {
      getConfig: async () => ({ configured: !!get('token'), url: base, secureStorage: false }),
      configure,
      unpair: async () => { localStorage.removeItem(prefix + 'token'); localStorage.removeItem(prefix + 'cursor'); showPairing(); },
      begin: async () => {
        try { if (!await readRecord('pre-sync-backup')) await writeRecord('pre-sync-backup', await window.api.load()); }
        catch { if (!get('pre-sync-backup')) put('pre-sync-backup', JSON.stringify(await window.api.load())); }
      },
      getCursor: async () => Number(get('cursor') || 0),
      ack: async (cursor) => put('cursor', String(cursor)),
      pull: (cursor) => request(`/v1/pull?since=${cursor}&limit=250`),
      push: (ops) => request('/v1/push', { method: 'POST', body: JSON.stringify({ ops }) }),
      health: () => request('/v1/health'),
    },
    /** Rolling copy of the profile before a risky step; the newest three per label stay in IndexedDB. */
    backupBefore: async (label, snapshot) => {
      const clean = String(label || '').replace(/[^\w-]/g, '').slice(0, 40);
      if (!clean) throw new Error('Ungültige Backup-Bezeichnung');
      const data = snapshot || await window.api.load();
      try {
        await writeRecord(`backup:${clean}:${Date.now()}`, data);
        const keys = (await listKeys(`backup:${clean}:`)).sort();
        for (const old of keys.slice(0, -3)) await deleteRecord(old);
      } catch { put(`backup-${clean}`, JSON.stringify(data)); }
      return true;
    },
    blobs,
    ai: {
      available: async () => !!sessionStorage.getItem(prefix + 'assistant-key'),
      json: (req) => aiCall('json', req),
      stream: (req, onChunk) => aiCall('stream', req, onChunk),
    },
    calendar: {
      status: () => request('/v1/icloud').catch((e) => { if (/404|not found/i.test(e.message)) throw new Error('Der Sync-Server kennt den Kalender-Abgleich noch nicht (Server-Update nötig)'); throw e; }),
      configure: (body) => request('/v1/icloud/configure', { method: 'POST', body: JSON.stringify(body || {}) }),
      discover: () => request('/v1/icloud/discover', { method: 'POST', body: '{}' }),
      sync: () => request('/v1/icloud/sync', { method: 'POST', body: '{}' }),
      disconnect: () => request('/v1/icloud/disconnect', { method: 'POST', body: '{}' }),
    },
    assistant: {
      getConfig: async () => ({ configured: !!sessionStorage.getItem(prefix + 'assistant-key'), provider: 'OpenAI', baseURL: 'https://api.openai.com', model: get('assistant-model') || '', secureStorage: false }),
      configure: async ({ baseURL, model, key }) => {
        if (new URL(baseURL).origin !== 'https://api.openai.com') throw new Error('Im Web-Assistenten ist derzeit api.openai.com verfügbar.');
        if (!model || model.length > 200 || (!key && !sessionStorage.getItem(prefix + 'assistant-key'))) throw new Error('Modell und API-Key eingeben.');
        put('assistant-model', model);
        if (key) sessionStorage.setItem(prefix + 'assistant-key', key);
        return { secureStorage: false, message: 'API-Key nur in diesem Browser-Tab gespeichert' };
      },
      plan: ({ question, history, data }) => request('/dashboard/assistant/plan', {
        method: 'POST', body: JSON.stringify({ question, history, data: assistantData(data), model: get('assistant-model'), key: sessionStorage.getItem(prefix + 'assistant-key') }),
      }),
    },
    exportBackup: async (data) => { download('studyless-backup.json', JSON.stringify(data, null, 2)); return true; },
    importBackup: async () => new Promise((resolve) => {
      const input = document.createElement('input'); input.type = 'file'; input.accept = '.json,application/json';
      input.onchange = async () => { try { const data = JSON.parse(await input.files[0].text()); resolve(data); } catch { resolve(null); } };
      input.click();
    }),
    setTheme: async (mode) => mode === 'dark' || (mode === 'system' && matchMedia('(prefers-color-scheme: dark)').matches),
    isDark: async () => matchMedia('(prefers-color-scheme: dark)').matches,
  };

  function showPairing() {
    if (get('token') || document.getElementById('web-pairing')) return;
    const host = document.createElement('div'); host.id = 'web-pairing'; host.className = 'web-pairing';
    host.innerHTML = '<form class="web-pairing-card"><img class="web-pairing-mark" src="icon.png" alt=""><p class="eyebrow">STUDYLESS MOBIL</p><h1>Unterwegs lernen.</h1><p>Verbinde dieses Gerät einmalig mit deinem Studyless-Sync. Danach stehen deine Karten und Prüfungen auch offline bereit.</p><label for="web-token">Gerätetoken</label><input id="web-token" type="password" autocomplete="off" required placeholder="Token für dieses Handy"><button type="submit">Verbinden</button><p class="web-pairing-error" role="alert"></p><small>Geräte-ID: <span></span></small></form>';
    host.querySelector('small span').textContent = deviceId;
    host.querySelector('form').addEventListener('submit', async (event) => {
      event.preventDefault(); const button = host.querySelector('button'); button.disabled = true;
      try { await configure({ url: base, token: host.querySelector('input').value.trim() }); await window.runStudylessSync?.(); }
      catch (error) { host.querySelector('.web-pairing-error').textContent = error.message; }
      finally { button.disabled = false; }
    });
    document.body.append(host);
  }
  addEventListener('DOMContentLoaded', showPairing);
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === '127.0.0.1')) {
    addEventListener('load', () => navigator.serviceWorker.register('/dashboard/app/sw.js', { scope: '/dashboard/' }).catch(() => {}));
  }
})();
