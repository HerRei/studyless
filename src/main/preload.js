'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  load: () => ipcRenderer.invoke('data:load'),
  save: (data) => ipcRenderer.invoke('data:save', data),
  sync: {
    getConfig: () => ipcRenderer.invoke('sync:config:get'),
    configure: (cfg) => ipcRenderer.invoke('sync:configure', cfg),
    unpair: () => ipcRenderer.invoke('sync:unpair'),
    pairCheck: (link) => ipcRenderer.invoke('sync:pair:check', link),
    pairAdopt: (deviceId) => ipcRenderer.invoke('sync:pair:adopt', deviceId),
    begin: () => ipcRenderer.invoke('sync:begin'),
    getCursor: () => ipcRenderer.invoke('sync:cursor:get'),
    ack: (cursor) => ipcRenderer.invoke('sync:cursor:ack', cursor),
    pull: (cursor) => ipcRenderer.invoke('sync:pull', cursor),
    push: (ops) => ipcRenderer.invoke('sync:push', ops),
    health: () => ipcRenderer.invoke('sync:health'),
  },
  backupBefore: (label) => ipcRenderer.invoke('data:backupBefore', label),
  blobs: {
    put: (hash, bytes, mime) => ipcRenderer.invoke('blobs:put', hash, bytes, mime),
    get: (hash) => ipcRenderer.invoke('blobs:get', hash),
    has: (hash) => ipcRenderer.invoke('blobs:has', hash),
    list: () => ipcRenderer.invoke('blobs:list'),
    remote: {
      has: (hash) => ipcRenderer.invoke('blobs:remote:has', hash),
      put: (hash, bytes, mime) => ipcRenderer.invoke('blobs:remote:put', hash, bytes, mime),
      get: (hash) => ipcRenderer.invoke('blobs:remote:get', hash),
    },
  },
  ai: {
    available: () => ipcRenderer.invoke('ai:available'),
    json: (req) => ipcRenderer.invoke('ai:json', req),
    stream: async (req, onChunk) => {
      const id = `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
      const listener = (_e, chunkId, text) => { if (chunkId === id) { try { onChunk?.(text); } catch (_) {} } };
      ipcRenderer.on('ai:chunk', listener);
      try { return await ipcRenderer.invoke('ai:stream', req, id); }
      catch (e) { return { ok: false, error: 'KI nicht erreichbar', status: 0 }; }
      finally { ipcRenderer.removeListener('ai:chunk', listener); }
    },
  },
  calendar: {
    status: () => ipcRenderer.invoke('calendar:request', { action: 'status' }),
    configure: (body) => ipcRenderer.invoke('calendar:request', { action: 'configure', body }),
    discover: () => ipcRenderer.invoke('calendar:request', { action: 'discover' }),
    sync: () => ipcRenderer.invoke('calendar:request', { action: 'sync' }),
    disconnect: () => ipcRenderer.invoke('calendar:request', { action: 'disconnect' }),
  },
  assistant: {
    getConfig: () => ipcRenderer.invoke('assistant:config:get'),
    configure: (cfg) => ipcRenderer.invoke('assistant:configure', cfg),
    plan: (input) => ipcRenderer.invoke('assistant:plan', input),
  },
  openTxt: () => ipcRenderer.invoke('dialog:openTxt'),
  exportBackup: (data) => ipcRenderer.invoke('backup:export', data),
  importBackup: () => ipcRenderer.invoke('backup:import'),
  setTheme: (mode) => ipcRenderer.invoke('theme:set', mode),
  isDark: () => ipcRenderer.invoke('theme:isDark'),
  onThemeChanged: (cb) => { ipcRenderer.on('theme-changed', (_e, isDark) => cb(!!isDark)); },
  setTitleBarOverlay: (o) => ipcRenderer.send('titlebar:overlay', o),
  window: {
    setFullScreen: (on) => ipcRenderer.invoke('window:setFullScreen', !!on),
    isFullScreen: () => ipcRenderer.invoke('window:isFullScreen'),
    show: () => ipcRenderer.invoke('window:show'),
    onBlur: (fn) => { const l = () => fn(); ipcRenderer.on('window:blur', l); return () => ipcRenderer.removeListener('window:blur', l); },
    onFocus: (fn) => { const l = () => fn(); ipcRenderer.on('window:focus', l); return () => ipcRenderer.removeListener('window:focus', l); },
    onFullScreen: (fn) => { const l = (_e, on) => fn(!!on); ipcRenderer.on('window:fullscreen', l); return () => ipcRenderer.removeListener('window:fullscreen', l); },
  },
  power: {
    keepAwake: (on) => ipcRenderer.invoke('power:keepAwake', !!on),
  },
  platform: process.platform,
  version: ipcRenderer.sendSync('app:version'),
  deviceId: ipcRenderer.sendSync('app:deviceId'),
});
