/* Wire Bender in a browser tab (npm run web): stands in for the desktop app's preload bridge (desktop/preload.js)
   when there is none. Settings stay in localStorage, the parts library goes to IndexedDB, and saving a
   file downloads it. There is no serial here on purpose, so Control offers only the built-in simulator:
   the real machine is driven from the desktop app. */
(() => {
  'use strict';

  // The desktop app's preload has already put the real bridge here
  if (window.WBHost) return;

  /* ---------- parts library: one IndexedDB record per part, like data/parts/*.json on disk ---------- */
  const DB_NAME = 'wire-bender',
    STORE = 'parts';
  let dbOpen = null;
  const db = () => {
    if (!dbOpen) {
      dbOpen = new Promise((resolve, reject) => {
        const rq = window.indexedDB.open(DB_NAME, 1);
        rq.onupgradeneeded = () => rq.result.createObjectStore(STORE, { keyPath: 'id' });
        rq.onsuccess = () => {
          const conn = rq.result;
          conn.onclose = () => {
            dbOpen = null;
          };
          conn.onversionchange = () => {
            conn.close();
            dbOpen = null;
          };
          resolve(conn);
        };
        rq.onerror = () => reject(rq.error);
        rq.onblocked = () => reject(new Error('The parts library is open in another tab.'));
      });
      // a failed open must not stick: the next call tries again
      dbOpen.catch(() => {
        dbOpen = null;
      });
    }
    return dbOpen;
  };
  const run = async (mode, fn) => {
    const d = await db();
    return new Promise((resolve, reject) => {
      const tx = d.transaction(STORE, mode);
      const rq = fn(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(rq.result);
      tx.onerror = tx.onabort = () => reject(tx.error || rq.error);
    });
  };
  const partId = (id) => {
    const s = String(id || '');
    if (!s) throw new Error('Invalid part ID');
    return s;
  };

  /* ---------- saving a file: the browser downloads it ---------- */
  const bytesFor = (data, encoding) => {
    if (typeof data !== 'string') return data;
    if (encoding === 'base64' || encoding === 'latin1' || encoding === 'binary') {
      const bin = encoding === 'base64' ? atob(data) : data;
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i) & 255;
      return out;
    }
    return data;
  };

  window.WBHost = {
    isDesktop: false,
    platform: 'web',
    version: '',
    dataDir: '',
    // no onMenu: there is no native File menu, the page's own File button and Ctrl/Cmd+S do the work
    // no serial: see the note at the top

    // localStorage is the store here, so there is nothing to hydrate or mirror (host.js)
    kv: {
      all() {
        return {};
      },
      get(key) {
        return window.localStorage.getItem(key);
      },
      set() {},
      del() {},
    },

    parts: {
      async list() {
        const all = await run('readonly', (s) => s.getAll());
        all.sort((a, b) => (Number(b.updated) || 0) - (Number(a.updated) || 0));
        return all;
      },
      async save(id, record) {
        const doc = { ...record, id: partId(id) };
        await run('readwrite', (s) => s.put(doc));
        return doc;
      },
      async delete(id) {
        await run('readwrite', (s) => s.delete(partId(id)));
        return true;
      },
    },

    dialog: {
      async saveFile(opts) {
        const filename = String((opts && opts.filename) || 'export.txt');
        const data = opts && opts.data != null ? opts.data : '';
        const blob = new Blob([bytesFor(data, opts && opts.encoding)], {
          type: 'application/octet-stream',
        });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = filename;
        a.hidden = true;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 60000);
        return { canceled: false, filePath: filename, basename: filename };
      },
    },

    app: {
      // the data lives in the browser, there is no folder to open
      async openDataDir() {
        return '';
      },
    },
  };
})();
