/* Wire Bender Desktop host bridge: hydrates localStorage from disk and syncs all wirecam.* writes atomically to disk. */
(() => {
  'use strict';

  const host = window.WBHost;
  if (!host) {
    console.error('WBHost preload bridge not found. Launch Wire Bender via Electron.');
    return;
  }

  const origSet = Storage.prototype.setItem;
  const origRemove = Storage.prototype.removeItem;
  const origClear = Storage.prototype.clear;

  // Persist every wirecam.* localStorage write straight to disk
  const shouldPersist = (key) =>
    typeof key === 'string' &&
    key.startsWith('wirecam.') &&
    key !== 'wirecam.selftest' &&
    key !== 'wirecam.lib';

  // Hydrate localStorage synchronously from disk settings.json before any app scripts run.
  // In the browser version (webhost.js), localStorage itself is the store and kv.all() returns {}.
  if (host.isDesktop) {
    const diskKV = host.kv.all();
    try {
      const stale = [];
      for (let i = 0; i < window.localStorage.length; i++) {
        const k = window.localStorage.key(i);
        if (k && shouldPersist(k) && !Object.prototype.hasOwnProperty.call(diskKV, k))
          stale.push(k);
      }
      for (const k of stale) origRemove.call(window.localStorage, k);
    } catch (_) {
      /* localStorage blocked: skip stale key cleanup */
    }
    for (const [k, v] of Object.entries(diskKV)) {
      try {
        origSet.call(window.localStorage, k, v);
      } catch (_) {
        /* localStorage full or blocked: the value stays on disk and is tried again at the next start */
      }
    }
  }

  Storage.prototype.setItem = function setItem(key, value) {
    try {
      origSet.call(this, key, value);
    } catch (_) {
      /* localStorage full or blocked: still persist wirecam.* keys to disk */
    }
    if (this === window.localStorage && shouldPersist(key)) {
      host.kv.set(key, String(value));
    }
  };

  Storage.prototype.removeItem = function removeItem(key) {
    try {
      origRemove.call(this, key);
    } catch (_) {
      /* localStorage blocked: still delete wirecam.* keys from disk */
    }
    if (this === window.localStorage && shouldPersist(key)) {
      host.kv.del(key);
    }
  };

  Storage.prototype.clear = function clear() {
    if (this === window.localStorage && host.isDesktop) {
      for (const k of Object.keys(host.kv.all())) {
        if (shouldPersist(k)) host.kv.del(k);
      }
    }
    try {
      origClear.call(this);
    } catch (_) {
      /* localStorage blocked */
    }
  };

  const pendingSaveErrors = [];
  const showSaveFailed = (reason) => {
    window.WBMsg(
      `The settings could not be saved to disk (${reason}). Check the free space and the rights of the data folder; changes are lost when the app closes.`,
      { pop: 1 },
    );
  };
  if (host.kv.onSaveFailed)
    host.kv.onSaveFailed((reason) => {
      if (window.WBMsg) showSaveFailed(reason);
      else pendingSaveErrors.push(reason);
    });
  window.addEventListener('DOMContentLoaded', () => {
    if (!window.WBMsg) return;
    while (pendingSaveErrors.length) showSaveFailed(pendingSaveErrors.shift());
  });

  // Unified native Save dialog helper used across Design, Program, and Control
  window.WBSaveFile = async (filename, data, opts = {}) => {
    let res;
    try {
      res = await host.dialog.saveFile({
        filename,
        data,
        encoding: opts.encoding || 'utf8',
      });
    } catch (err) {
      /* a full disk or a read-only folder: say so, instead of leaving the user to think it was saved */
      const why = err && err.message ? err.message : String(err);
      if (window.WBMsg) window.WBMsg(`Could not save ${filename}: ${why}`, { pop: 1 });
      return { canceled: true, error: why };
    }
    if (res && !res.canceled && window.WBMsg && !opts.quiet) {
      window.WBMsg(`Saved ${res.basename}`);
    }
    return res;
  };
})();
