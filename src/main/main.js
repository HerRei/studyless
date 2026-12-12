'use strict';
const { app, BrowserWindow, ipcMain, dialog, nativeTheme, shell, Menu, safeStorage, powerSaveBlocker } = require('electron');
const fs = require('fs');
const path = require('path');
const storage = require('./storage');
const syncClient = require('./sync');
const blobStore = require('./blob-store');

const isWin = process.platform === 'win32';
const COLORS = {
  light: { bg: '#F7F7F5', color: '#EDEDEA', symbolColor: '#3A3A40' },
  dark: { bg: '#161618', color: '#1A1A1D', symbolColor: '#EDEDEF' },
};
let win = null;
let overlayOverride = null;
let syncSecretSession = {};
let syncStatus = { state: 'local', message: 'Nur auf diesem Gerät gespeichert' };

// must match build.appId: Windows only shows notifications for the id of the installed shortcut
app.setAppUserModelId(app.isPackaged ? 'app.studyless.desktop' : 'app.studyless.dev');
// Preserve existing profiles when the product name changes.
const legacyDataDirectory = path.join(app.getPath('appData'), 'Exam-Anki');
// STUDYLESS_DATA_DIR: separate profile, e.g. to try the onboarding without touching the real data.
const customDataDirectory = process.env.STUDYLESS_DATA_DIR ? path.resolve(process.env.STUDYLESS_DATA_DIR) : null;
const userDataDirectory = customDataDirectory || path.join(app.getPath('appData'), 'Studyless');
if (customDataDirectory) fs.mkdirSync(customDataDirectory, { recursive: true });
app.setPath('userData', userDataDirectory);
function migrateLegacyData() {
  if (customDataDirectory) return;
  try {
    fs.mkdirSync(userDataDirectory, { recursive: true });
    for (const filename of ['data.json', 'data.backup.json', 'window.json']) {
      const oldPath = path.join(legacyDataDirectory, filename);
      const newPath = path.join(userDataDirectory, filename);
      if (fs.existsSync(oldPath) && !fs.existsSync(newPath)) fs.copyFileSync(oldPath, newPath);
    }
  } catch (error) {
    console.error('Could not migrate the previous Studyless profile:', error);
  }
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
  });
}

const boundsFile = () => path.join(app.getPath('userData'), 'window.json');
function readBounds() {
  try { return JSON.parse(fs.readFileSync(boundsFile(), 'utf8')); } catch (_) { return null; }
}
function writeBounds() {
  if (!win || win.isDestroyed()) return;
  try {
    const b = win.isMaximized() || win.isFullScreen() ? win.getNormalBounds() : win.getBounds();
    fs.writeFileSync(boundsFile(), JSON.stringify({ ...b, maximized: win.isMaximized() }));
  } catch (_) {}
}

function themeKey() { return nativeTheme.shouldUseDarkColors ? 'dark' : 'light'; }
function overlay() {
  const c = COLORS[themeKey()];
  return { color: c.color, symbolColor: c.symbolColor, height: 44, ...(overlayOverride || {}) };
}
function applyOverlay() {
  if (win && !win.isDestroyed() && isWin && typeof win.setTitleBarOverlay === 'function') {
    try { win.setTitleBarOverlay(overlay()); } catch (_) {}
  }
}

function visibleOnSomeDisplay(b) {
  const { screen } = require('electron');
  return screen.getAllDisplays().some((d) => {
    const a = d.workArea;
    return b.x < a.x + a.width - 50 && b.x + b.width > a.x + 50 && b.y >= a.y - 10 && b.y < a.y + a.height - 50;
  });
}

function createWindow() {
  try {
    const t = JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'data.json'), 'utf8')).settings?.theme;
    if (t === 'light' || t === 'dark' || t === 'system') nativeTheme.themeSource = t;
  } catch (_) {}

  const saved = readBounds();
  const opts = {
    width: 1280, height: 820, minWidth: 1000, minHeight: 680,
    show: false,
    backgroundColor: COLORS[themeKey()].bg,
    title: 'Studyless',
    ...(app.isPackaged ? {} : { icon: path.join(__dirname, '..', '..', 'build', 'icon.png') }),
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'hidden',
    ...(process.platform === 'darwin' ? { trafficLightPosition: { x: 14, y: 13 } } : {}),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true,
      spellcheck: false,
    },
  };
  if (isWin) opts.titleBarOverlay = overlay();
  if (saved && saved.width >= 1000 && saved.height >= 680 && Number.isFinite(saved.x) && Number.isFinite(saved.y) && visibleOnSomeDisplay(saved)) {
    Object.assign(opts, { x: saved.x, y: saved.y, width: saved.width, height: saved.height });
  } else if (saved && saved.width >= 1000 && saved.height >= 680) {
    Object.assign(opts, { width: saved.width, height: saved.height });
  }
  win = new BrowserWindow(opts);
  if (saved && saved.maximized) win.maximize();

  win.once('ready-to-show', () => win.show());
  win.on('close', writeBounds);
  win.on('closed', () => { win = null; });
  // focus mode: window switches and full screen state reach the renderer
  win.on('blur', () => { try { win?.webContents.send('window:blur'); } catch (_) {} });
  win.on('focus', () => { try { win?.webContents.send('window:focus'); } catch (_) {} });
  win.on('enter-full-screen', () => { try { win?.webContents.send('window:fullscreen', true); } catch (_) {} });
  win.on('leave-full-screen', () => { try { win?.webContents.send('window:fullscreen', false); } catch (_) {} });

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('file://')) { e.preventDefault(); if (/^https?:\/\//i.test(url)) shell.openExternal(url); }
    else e.preventDefault();
  });
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return;
    const k = (input.key || '').toLowerCase();
    if (input.control && input.shift && k === 'i') { win.webContents.toggleDevTools(); e.preventDefault(); }
    else if (input.control && !input.shift && k === 'r' && !app.isPackaged) { win.webContents.reload(); e.preventDefault(); }
  });

  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
}

function decode(buf) {
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) return new TextDecoder('utf-16le').decode(buf.subarray(2));
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    const sw = Buffer.from(buf.subarray(2));
    sw.swap16();
    return new TextDecoder('utf-16le').decode(sw);
  }
  let b = buf;
  if (b.length >= 3 && b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) b = b.subarray(3);
  const s = new TextDecoder('utf-8').decode(b);
  if (s.includes('�')) return new TextDecoder('windows-1252').decode(b);
  return s;
}

function registerIpc() {
  ipcMain.on('app:version', (e) => { e.returnValue = app.getVersion(); });
  ipcMain.on('app:deviceId', (e) => { e.returnValue = storage.deviceId(); });
  ipcMain.handle('data:load', () => storage.load());
  ipcMain.handle('data:save', (_e, data) => storage.save(data));
  ipcMain.handle('sync:config:get', () => {
    let cfg = {}; try { cfg = JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'sync-config.json'), 'utf8')); } catch (_) {}
    let configured = !!syncSecretSession.token;
    if (!configured && safeStorage.isEncryptionAvailable()) { try { safeStorage.decryptString(fs.readFileSync(path.join(app.getPath('userData'), 'sync-secret.bin'))); configured = true; } catch (_) {} }
    return { url: cfg.url || '', configured, secureStorage: safeStorage.isEncryptionAvailable() };
  });
  ipcMain.handle('sync:configure', (_e, config) => {
    const url = typeof config?.url === 'string' ? config.url.trim().slice(0, 500) : '';
    const token = typeof config?.token === 'string' ? config.token.trim().slice(0, 500) : '';
    const cfgFile = path.join(app.getPath('userData'), 'sync-config.json');
    if (url) syncClient.validateSyncUrl(url, { allowHttpLoopback: !app.isPackaged, requireTailnet: app.isPackaged });
    fs.writeFileSync(cfgFile, JSON.stringify({ url }), { mode: 0o600 });
    if (token) {
      if (safeStorage.isEncryptionAvailable()) {
        fs.writeFileSync(path.join(app.getPath('userData'), 'sync-secret.bin'), safeStorage.encryptString(token), { mode: 0o600 });
        syncSecretSession.token = token;
      } else {
        syncSecretSession.token = token;
      }
    }
    return { configured: !!url && !!(token || syncSecretSession.token), secureStorage: safeStorage.isEncryptionAvailable(), message: safeStorage.isEncryptionAvailable() ? 'Token verschlüsselt gespeichert' : 'Token nur für diese Sitzung gespeichert' };
  });
  // One-button pairing (Einstellungen → Synchronisation): read the pairing link and ask the server which device id the
  // token belongs to. Nothing changes yet; the renderer moves its operations, then calls sync:pair:adopt and sync:configure.
  const syncCursor = () => { try { return JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'sync-state.json'), 'utf8')).cursor || 0; } catch (_) { return 0; } };
  ipcMain.handle('sync:pair:check', async (_e, text) => {
    const { url, token } = syncClient.parsePairLink(typeof text === 'string' ? text.slice(0, 4000) : '');
    const rules = { allowHttpLoopback: !app.isPackaged, requireTailnet: app.isPackaged };
    syncClient.validateSyncUrl(url, rules);
    let paired;
    try { paired = await syncClient.pairDevice({ url, token, ...rules }); }
    catch (e) { throw new Error(e?.status === 401 ? 'Der Server kennt dieses Gerätetoken nicht (falsch oder widerrufen)' : syncClient.safeMessage(e)); }
    return { url: paired.url, token, deviceId: paired.deviceId, currentDeviceId: storage.deviceId(), hasSynced: syncCursor() > 0 };
  });
  ipcMain.handle('sync:pair:adopt', (_e, id) => {
    if (syncCursor() > 0) throw new Error('Diese Daten wurden schon synchronisiert; ihre Geräte-ID bleibt.');
    storage.setDeviceId(id);
    return true;
  });
  ipcMain.handle('sync:unpair', () => {
    for (const f of ['sync-config.json', 'sync-secret.bin', 'sync-state.json']) { try { fs.rmSync(path.join(app.getPath('userData'), f), { force: true }); } catch (_) {} }
    delete syncSecretSession.token;
    return true;
  });
  function readSyncConfig() {
    const cfg = (() => { try { return JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'sync-config.json'), 'utf8')); } catch (_) { return {}; } })();
    let token = syncSecretSession.token;
    if (!token && safeStorage.isEncryptionAvailable()) {
      try { token = safeStorage.decryptString(fs.readFileSync(path.join(app.getPath('userData'), 'sync-secret.bin'))); } catch (_) {}
    }
    if (!cfg.url || !token) throw new Error('Sync-URL und Token müssen in den Einstellungen gesetzt werden');
    return { url: cfg.url, token };
  }
  // iCloud bridge on the sync server (credentials never touch this device beyond the one request).
  ipcMain.handle('calendar:request', async (_e, input) => {
    const routes = { status: ['GET', '/v1/icloud'], configure: ['POST', '/v1/icloud/configure'], discover: ['POST', '/v1/icloud/discover'], sync: ['POST', '/v1/icloud/sync'], disconnect: ['POST', '/v1/icloud/disconnect'] };
    const route = routes[input?.action];
    if (!route) throw new Error('Unbekannte Kalender-Aktion');
    let c; try { c = readSyncConfig(); } catch (_) { throw new Error('Zuerst die Synchronisation mit dem Server einrichten'); }
    const base = syncClient.validateSyncUrl(c.url, { allowHttpLoopback: !app.isPackaged, requireTailnet: app.isPackaged });
    const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 120_000);
    try {
      const res = await fetch(`${base}${route[1]}`, { method: route[0], redirect: 'error', signal: controller.signal, headers: { authorization: `Bearer ${c.token}`, 'x-studyless-device-id': storage.deviceId(), ...(route[0] === 'POST' ? { 'content-type': 'application/json' } : {}) }, body: route[0] === 'POST' ? JSON.stringify(input.body || {}) : undefined });
      const body = await res.json().catch(() => ({}));
      if (res.status === 404 && route[1] === '/v1/icloud') throw new Error('Der Sync-Server kennt den Kalender-Abgleich noch nicht (Server-Update nötig)');
      if (!res.ok) throw new Error(body.error || `Anfrage fehlgeschlagen (HTTP ${res.status})`);
      return body;
    } catch (e) { throw new Error(e.name === 'AbortError' ? 'Zeitüberschreitung beim Kalender-Abgleich' : (e.message || 'Server nicht erreichbar')); }
    finally { clearTimeout(timer); }
  });
  ipcMain.handle('sync:health', async () => {
    try { const c = readSyncConfig(); return await syncClient.health({ ...c, deviceId: storage.deviceId(), allowHttpLoopback: !app.isPackaged, requireTailnet: app.isPackaged }); }
    catch (e) { throw new Error(syncClient.safeMessage(e)); }
  });
  ipcMain.handle('data:backupBefore', (_e, label) => { storage.backupBefore(label); return true; });
  // Image blobs: local content-addressed files plus the server endpoints (token stays in this process).
  const localBlobs = () => blobStore.createLocalStore(path.join(app.getPath('userData'), 'blobs'));
  const remoteBlobs = () => {
    const c = readSyncConfig();
    return blobStore.createRemoteClient({ base: syncClient.validateSyncUrl(c.url, { allowHttpLoopback: !app.isPackaged, requireTailnet: app.isPackaged }), token: c.token, deviceId: storage.deviceId() });
  };
  const hashArg = (h) => { if (typeof h !== 'string' || !/^[a-f0-9]{64}$/.test(h)) throw new Error('Ungültiger Bild-Hash'); return h; };
  ipcMain.handle('blobs:put', (_e, hash, bytes) => localBlobs().put(hashArg(hash), bytes));
  ipcMain.handle('blobs:get', (_e, hash) => localBlobs().get(hashArg(hash)));
  ipcMain.handle('blobs:has', (_e, hash) => localBlobs().has(hashArg(hash)));
  ipcMain.handle('blobs:list', () => localBlobs().list());
  ipcMain.handle('blobs:remote:has', (_e, hash) => remoteBlobs().has(hashArg(hash)));
  ipcMain.handle('blobs:remote:put', (_e, hash, bytes, mime) => remoteBlobs().put(hashArg(hash), bytes, typeof mime === 'string' ? mime : undefined));
  ipcMain.handle('blobs:remote:get', (_e, hash) => remoteBlobs().get(hashArg(hash)));
  ipcMain.handle('sync:begin', () => { storage.backupBeforeSync(); return true; });
  ipcMain.handle('sync:cursor:get', () => { try { return JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'sync-state.json'), 'utf8')).cursor || 0; } catch (_) { return 0; } });
  ipcMain.handle('sync:cursor:ack', (_e, cursor) => {
    if (!Number.isSafeInteger(cursor) || cursor < 0) throw new Error('Ungültiger Sync-Cursor');
    const p = path.join(app.getPath('userData'), 'sync-state.json'), tmp = `${p}.tmp`;
    let prior = 0; try { prior = JSON.parse(fs.readFileSync(p, 'utf8')).cursor || 0; } catch (_) {}
    if (cursor < prior) throw new Error('Sync-Cursor darf nicht zurückgesetzt werden');
    fs.writeFileSync(tmp, JSON.stringify({ cursor }), { mode: 0o600 }); fs.renameSync(tmp, p); return cursor;
  });
  ipcMain.handle('sync:pull', async (_e, cursor) => {
    if (!Number.isSafeInteger(cursor) || cursor < 0) throw new Error('Ungültiger Sync-Cursor');
    try { const c = readSyncConfig(); return await syncClient.pullPage({ ...c, deviceId: storage.deviceId(), cursor, allowHttpLoopback: !app.isPackaged, requireTailnet: app.isPackaged }); }
    catch (e) { throw new Error(syncClient.safeMessage(e)); }
  });
  ipcMain.handle('sync:push', async (_e, ops) => {
    if (!Array.isArray(ops) || ops.length > 100_000) throw new Error('Ungültiges Sync-Protokoll');
    const ownDeviceId = storage.deviceId();
    const ownOps = ops.filter((op) => op?.deviceId === ownDeviceId || op?.deviceId === 'bootstrap');
    if (ownOps.length !== ops.length) throw new Error('Sync-Protokoll enthält fremde Geräteoperationen');
    try { const c = readSyncConfig(); return await syncClient.pushOperations({ ...c, deviceId: ownDeviceId, operations: ownOps, allowHttpLoopback: !app.isPackaged, requireTailnet: app.isPackaged }); }
    catch (e) { throw new Error(syncClient.safeMessage(e)); }
  });
  ipcMain.handle('assistant:configure', (_e, config) => {
    const provider = typeof config?.provider === 'string' ? config.provider.trim().slice(0, 100) : 'OpenAI compatible';
    const baseURL = typeof config?.baseURL === 'string' ? config.baseURL.trim().slice(0, 500) : '';
    const model = typeof config?.model === 'string' ? config.model.trim().slice(0, 200) : '';
    const key = typeof config?.key === 'string' ? config.key.trim().slice(0, 1000) : '';
    const p = path.join(app.getPath('userData'), 'assistant-config.json');
    fs.writeFileSync(p, JSON.stringify({ provider, baseURL, model }), { mode: 0o600 });
    if (key) {
      if (!safeStorage.isEncryptionAvailable()) { syncSecretSession.apiKey = key; return { secureStorage: false, message: 'API-Key bleibt nur bis zum Beenden aktiv' }; }
      fs.writeFileSync(path.join(app.getPath('userData'), 'assistant-secret.bin'), safeStorage.encryptString(key), { mode: 0o600 });
      syncSecretSession.apiKey = key;
    }
    return { secureStorage: safeStorage.isEncryptionAvailable(), message: safeStorage.isEncryptionAvailable() ? 'API-Key verschlüsselt gespeichert' : 'API-Key bleibt nur bis zum Beenden aktiv' };
  });
  ipcMain.handle('assistant:config:get', () => {
    let cfg = {}; try { cfg = JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'assistant-config.json'), 'utf8')); } catch (_) {}
    let configured = !!syncSecretSession.apiKey;
    if (!configured && safeStorage.isEncryptionAvailable()) { try { safeStorage.decryptString(fs.readFileSync(path.join(app.getPath('userData'), 'assistant-secret.bin'))); configured = true; } catch (_) {} }
    return { provider: cfg.provider || 'OpenAI compatible', baseURL: cfg.baseURL || '', model: cfg.model || '', configured, secureStorage: safeStorage.isEncryptionAvailable() };
  });
  ipcMain.handle('assistant:plan', async (_e, input) => {
    const cfg = (() => { try { return JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'assistant-config.json'), 'utf8')); } catch (_) { return {}; } })();
    let key = syncSecretSession.apiKey;
    if (!key && safeStorage.isEncryptionAvailable()) { try { key = safeStorage.decryptString(fs.readFileSync(path.join(app.getPath('userData'), 'assistant-secret.bin'))); } catch (_) {} }
    if (!cfg.baseURL || !cfg.model || !key) throw new Error('Assistent konfigurieren: API-Adresse, Modell und Schlüssel erforderlich');
    try {
      const { requestPlan } = require('./assistant');
      return await requestPlan({ ...cfg, key, question: input?.question, history: input?.history, data: input?.data, deviceId: storage.deviceId(), development: !app.isPackaged });
    } catch (e) { throw new Error(e.safeMessage || 'Assistent momentan nicht erreichbar'); }
  });

  // Generic AI channel (Probeklausur): same key, endpoint and GPT-6 handling as the assistant.
  function aiSetup() {
    const cfg = (() => { try { return JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'assistant-config.json'), 'utf8')); } catch (_) { return {}; } })();
    let key = syncSecretSession.apiKey;
    if (!key && safeStorage.isEncryptionAvailable()) { try { key = safeStorage.decryptString(fs.readFileSync(path.join(app.getPath('userData'), 'assistant-secret.bin'))); } catch (_) {} }
    return { baseURL: cfg.baseURL || '', model: cfg.model || '', key: key || '', development: !app.isPackaged };
  }
  ipcMain.handle('ai:available', () => { const c = aiSetup(); return !!(c.baseURL && c.key); });
  ipcMain.handle('ai:json', (_e, req) => require('./assistant').aiJson(req, aiSetup()));
  ipcMain.handle('ai:stream', (e, req, id) => {
    const sender = e.sender, streamId = typeof id === 'string' ? id.slice(0, 64) : '';
    return require('./assistant').aiStream(req, (text) => { if (streamId && !sender.isDestroyed()) sender.send('ai:chunk', streamId, text); }, aiSetup());
  });

  ipcMain.handle('dialog:openTxt', async () => {
    const r = await dialog.showOpenDialog(win, {
      title: 'Karten importieren',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Anki-Pakete und Textdateien', extensions: ['apkg', 'colpkg', 'txt', 'tsv', 'csv'] }],
    });
    if (r.canceled || !r.filePaths.length) return null;
    return r.filePaths.map((p) => (/\.(apkg|colpkg)$/i.test(p)
      ? { name: path.basename(p), bytes: new Uint8Array(fs.readFileSync(p)) }
      : { name: path.basename(p), content: decode(fs.readFileSync(p)) }));
  });

  ipcMain.handle('backup:export', async (_e, data) => {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const r = await dialog.showSaveDialog(win, {
      title: 'Backup exportieren',
      defaultPath: `Studyless-Backup-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}.json`,
      filters: [{ name: 'JSON', extensions: ['json'] }],
    });
    if (r.canceled || !r.filePath) return null;
    fs.writeFileSync(r.filePath, JSON.stringify(data, null, 2), 'utf8');
    return r.filePath;
  });

  ipcMain.handle('backup:import', async () => {
    const r = await dialog.showOpenDialog(win, {
      title: 'Backup importieren',
      properties: ['openFile'],
      filters: [{ name: 'JSON', extensions: ['json'] }],
    });
    if (r.canceled || !r.filePaths.length) return null;
    let parsed;
    try { parsed = JSON.parse(decode(fs.readFileSync(r.filePaths[0]))); } catch (_) { parsed = null; }
    if (!storage.valid(parsed)) {
      await dialog.showMessageBox(win, { type: 'error', message: 'Ungültige Backup-Datei', detail: 'Die Datei enthält keine gültigen Studyless-Daten.' });
      return null;
    }
    return parsed;
  });

  ipcMain.handle('theme:set', (_e, mode) => {
    nativeTheme.themeSource = ['light', 'dark', 'system'].includes(mode) ? mode : 'system';
    overlayOverride = null;
    applyOverlay();
    return nativeTheme.shouldUseDarkColors;
  });
  ipcMain.handle('theme:isDark', () => nativeTheme.shouldUseDarkColors);
  ipcMain.handle('window:setFullScreen', (_e, on) => { if (!win) return false; win.setFullScreen(!!on); return win.isFullScreen(); });
  ipcMain.handle('window:isFullScreen', () => !!(win && win.isFullScreen()));
  ipcMain.handle('window:show', () => { if (!win) return false; if (win.isMinimized()) win.restore(); win.show(); win.focus(); return true; });
  let awakeId = null;
  ipcMain.handle('power:keepAwake', (_e, on) => {
    try {
      if (on && (awakeId === null || !powerSaveBlocker.isStarted(awakeId))) awakeId = powerSaveBlocker.start('prevent-display-sleep');
      else if (!on && awakeId !== null) { if (powerSaveBlocker.isStarted(awakeId)) powerSaveBlocker.stop(awakeId); awakeId = null; }
    } catch (_) { return false; }
    return awakeId !== null;
  });
  ipcMain.on('titlebar:overlay', (_e, o) => {
    if (process.platform === 'darwin') return;
    if (!o || typeof o !== 'object') return;
    overlayOverride = {};
    if (typeof o.color === 'string') overlayOverride.color = o.color;
    if (typeof o.symbolColor === 'string') overlayOverride.symbolColor = o.symbolColor;
    applyOverlay();
  });

  nativeTheme.on('updated', () => {
    overlayOverride = null;
    applyOverlay();
    if (win && !win.isDestroyed()) win.webContents.send('theme-changed', nativeTheme.shouldUseDarkColors);
  });
}

app.whenReady().then(() => {
  if (process.platform === 'darwin') {
    const tpl = [{ role: 'appMenu' }, { role: 'editMenu' }];
    if (!app.isPackaged) tpl.push({ role: 'viewMenu' });
    tpl.push({ role: 'windowMenu' });
    Menu.setApplicationMenu(Menu.buildFromTemplate(tpl));
  } else {
    Menu.setApplicationMenu(null);
  }
  migrateLegacyData();
  registerIpc();
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
