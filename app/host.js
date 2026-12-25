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

  // Hydrate localStorage synchronously from disk settings.json before any app scripts run
  const diskKV = host.kv.all();
  for (const [k, v] of Object.entries(diskKV)) {
    try {
      origSet.call(window.localStorage, k, v);
    } catch (_) {
      /* localStorage full or blocked: the value stays on disk and is tried again at the next start */
    }
  }

  // Persist every wirecam.* localStorage write straight to disk
  const shouldPersist = (key) =>
    typeof key === 'string' &&
    key.startsWith('wirecam.') &&
    key !== 'wirecam.selftest' &&
    key !== 'wirecam.lib';

  Storage.prototype.setItem = function setItem(key, value) {
    origSet.call(this, key, value);
    if (this === window.localStorage && shouldPersist(key)) {
      host.kv.set(key, String(value));
    }
  };

  Storage.prototype.removeItem = function removeItem(key) {
    origRemove.call(this, key);
    if (this === window.localStorage && shouldPersist(key)) {
      host.kv.del(key);
    }
  };

  Storage.prototype.clear = function clear() {
    if (this === window.localStorage) {
      for (const k of Object.keys(host.kv.all())) {
        if (shouldPersist(k)) host.kv.del(k);
      }
    }
    origClear.call(this);
  };

  if (host.kv.onSaveFailed)
    host.kv.onSaveFailed((reason) => {
      if (window.WBMsg)
        window.WBMsg(
          `The settings could not be saved to disk (${reason}). Check the free space and the rights of the data folder; changes are lost when the app closes.`,
          { pop: 1 },
        );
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
