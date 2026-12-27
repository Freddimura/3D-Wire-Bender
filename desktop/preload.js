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
const earlyEvents = new Map();
let opening = 0;

function queueEarly(id, ev) {
  let list = earlyEvents.get(id);
  if (!list) earlyEvents.set(id, (list = []));
  list.push(ev);
}

ipcRenderer.on('serial:data', (_ev, id, bytes) => {
  const cb = dataListeners.get(id);
  if (cb) cb(bytes);
  else if (opening > 0) queueEarly(id, { t: 'data', bytes });
});

ipcRenderer.on('serial:close', (_ev, id, reason) => {
  const cb = closeListeners.get(id);
  if (cb) {
    dataListeners.delete(id);
    closeListeners.delete(id);
    cb(reason);
  } else if (opening > 0) queueEarly(id, { t: 'close', reason });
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
      opening++;
      let res;
      try {
        res = await ipcRenderer.invoke('serial:open', opts);
      } finally {
        opening--;
      }
      if (onData) dataListeners.set(res.id, onData);
      if (onClose) closeListeners.set(res.id, onClose);
      const pending = earlyEvents.get(res.id);
      earlyEvents.delete(res.id);
      if (opening === 0) earlyEvents.clear();
      if (pending) {
        for (const ev of pending) {
          if (ev.t === 'data' && dataListeners.has(res.id)) dataListeners.get(res.id)(ev.bytes);
          else if (ev.t === 'close') {
            const cb = closeListeners.get(res.id);
            dataListeners.delete(res.id);
            closeListeners.delete(res.id);
            if (cb) cb(ev.reason);
          }
        }
      }
      return res.id;
    },
    write(id, bytes) {
      ipcRenderer.send('serial:write', id, bytes);
    },
    async close(id) {
      dataListeners.delete(id);
      closeListeners.delete(id);
      earlyEvents.delete(id);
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
