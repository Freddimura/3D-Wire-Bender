'use strict';

const { contextBridge, ipcRenderer } = require('electron');

// Synchronously hydrate KV store from disk before any app script runs
const kvCache = ipcRenderer.sendSync('store:loadSync') || {};
const appInfo = ipcRenderer.sendSync('app:infoSync') || {
  platform: process.platform,
  version: '0.1.0',
  dataDir: '',
};

const dataListeners = new Map();
const closeListeners = new Map();

ipcRenderer.on('serial:data', (_ev, id, bytes) => {
  const cb = dataListeners.get(id);
  if (cb) cb(bytes);
});

ipcRenderer.on('serial:close', (_ev, id, reason) => {
  const cb = closeListeners.get(id);
  dataListeners.delete(id);
  closeListeners.delete(id);
  if (cb) cb(reason);
});

// File menu commands from the native menu (desktop/main.js), handled by the page (design.js)
let menuHandler = null;
ipcRenderer.on('menu:cmd', (_ev, cmd) => {
  if (menuHandler && typeof cmd === 'string') menuHandler(cmd);
});

// The settings could not be written to disk (desktop/store.js): the page says so (app/host.js)
let saveFailedListener = null;
ipcRenderer.on('store:saveFailed', (_ev, reason) => {
  if (saveFailedListener) saveFailedListener(String(reason));
});

// The app's own updates (desktop/updater.js): the page shows the state (app/updates.js)
let updateListener = null;
ipcRenderer.on('update:state', (_ev, state) => {
  if (updateListener) updateListener(state);
});

contextBridge.exposeInMainWorld('WBHost', {
  isDesktop: true,
  platform: appInfo.platform,
  version: appInfo.version,
  dataDir: appInfo.dataDir,
  onMenu(cb) {
    menuHandler = typeof cb === 'function' ? cb : null;
  },

  kv: {
    all() {
      return { ...kvCache };
    },
    get(key) {
      return Object.prototype.hasOwnProperty.call(kvCache, key) ? kvCache[key] : null;
    },
    set(key, value) {
      const str = String(value);
      kvCache[key] = str;
      ipcRenderer.send('store:setKV', key, str);
    },
    del(key) {
      delete kvCache[key];
      ipcRenderer.send('store:delKV', key);
    },
    onSaveFailed(cb) {
      saveFailedListener = typeof cb === 'function' ? cb : null;
    },
  },

  parts: {
    list() {
      return ipcRenderer.invoke('store:listParts');
    },
    save(id, record) {
      return ipcRenderer.invoke('store:savePart', id, record);
    },
    delete(id) {
      return ipcRenderer.invoke('store:deletePart', id);
    },
  },

  serial: {
    list() {
      return ipcRenderer.invoke('serial:list');
    },
    async open(opts, onData, onClose) {
      const res = await ipcRenderer.invoke('serial:open', opts);
      if (onData) dataListeners.set(res.id, onData);
      if (onClose) closeListeners.set(res.id, onClose);
      return res.id;
    },
    write(id, bytes) {
      ipcRenderer.send('serial:write', id, bytes);
    },
    async close(id) {
      dataListeners.delete(id);
      closeListeners.delete(id);
      return ipcRenderer.invoke('serial:close', id);
    },
  },

  dialog: {
    saveFile(opts) {
      return ipcRenderer.invoke('dialog:saveFile', opts);
    },
  },

  updates: {
    state() {
      return ipcRenderer.invoke('update:state');
    },
    onState(cb) {
      updateListener = typeof cb === 'function' ? cb : null;
    },
    check() {
      return ipcRenderer.invoke('update:check');
    },
    install() {
      return ipcRenderer.invoke('update:install');
    },
  },

  app: {
    openDataDir() {
      return ipcRenderer.invoke('app:openDataDir');
    },
    // crashes the page could not report itself (desktop/crashlog.js), for File › Save diagnostics…
    crashLog() {
      return ipcRenderer.invoke('app:crashLog');
    },
  },
});
