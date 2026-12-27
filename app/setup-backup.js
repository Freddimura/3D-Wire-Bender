/* Wire Bender: the setup backup (File › Export the whole setup… / Import a setup…). Which settings go into the
   file, and how each one is checked when it is read back, so a damaged or foreign file cannot break the app.
   Pure; runs in Node for the tests. */
(function (root) {
  'use strict';
  /* ---------- setup backup helpers (pure; also exported for Node tests) ---------- */
  const isPlainObject = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
  const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
  const MACH_GROUP_VALUES = new Set(['head', 'lift', 'fixed', 'ignore', 'disc']);
  function stripUnsafeKeys(v, depth = 0) {
    if (depth > 32) return undefined;
    if (v == null || typeof v !== 'object') return v;
    if (Array.isArray(v)) return v.map((item) => stripUnsafeKeys(item, depth + 1));
    const out = {};
    for (const [k, val] of Object.entries(v)) {
      if (UNSAFE_KEYS.has(k)) continue;
      out[k] = stripUnsafeKeys(val, depth + 1);
    }
    return out;
  }
  const cleanPlainObject = (v) => (isPlainObject(v) ? stripUnsafeKeys(v) : undefined);
  function cleanObjectMap(v, checkVal) {
    if (!isPlainObject(v)) return undefined;
    const keys = Object.keys(v);
    const out = {};
    let kept = 0;
    for (const k of keys) {
      if (UNSAFE_KEYS.has(k)) continue;
      if (checkVal(v[k], k)) {
        out[k] = v[k];
        kept++;
      }
    }
    if (keys.length > 0 && kept === 0) return undefined;
    return out;
  }
  function cleanBoolPick(v, allowed) {
    if (!isPlainObject(v)) return undefined;
    const keys = Object.keys(v);
    const out = {};
    let kept = 0;
    for (const k of allowed) {
      if (typeof v[k] === 'boolean') {
        out[k] = v[k];
        kept++;
      }
    }
    if (keys.length > 0 && kept === 0) return undefined;
    return out;
  }
  function cleanSetupSnap(v) {
    if (!isPlainObject(v) || !isPlainObject(v.settings)) return undefined;
    return stripUnsafeKeys(v);
  }
  function cleanSetupBackups(v) {
    if (!Array.isArray(v)) return undefined;
    const out = [];
    for (const item of v) {
      const cleaned = cleanSetupSnap(item);
      if (cleaned) out.push(cleaned);
      if (out.length >= 5) break;
    }
    if (v.length > 0 && out.length === 0) return undefined;
    return out;
  }
  function cleanFeedHist(v) {
    if (!Array.isArray(v)) return undefined;
    const out = [];
    for (const item of v) {
      if (
        isPlainObject(item) &&
        typeof item.e === 'number' &&
        Number.isFinite(item.e) &&
        typeof item.L === 'number' &&
        Number.isFinite(item.L)
      ) {
        out.push(stripUnsafeKeys(item));
      }
    }
    if (v.length > 0 && out.length === 0) return undefined;
    return out.slice(-300);
  }
  function cleanDrawingOpt(v) {
    if (!isPlainObject(v)) return undefined;
    return {
      tolL: typeof v.tolL === 'number' && Number.isFinite(v.tolL) && v.tolL >= 0 ? v.tolL : 0.5,
      tolA: typeof v.tolA === 'number' && Number.isFinite(v.tolA) && v.tolA >= 0 ? v.tolA : 1,
      by: typeof v.by === 'string' ? v.by.slice(0, 40) : '',
      notes: typeof v.notes === 'string' ? v.notes.slice(0, 160) : '',
    };
  }
  const SETUP_BACKUP_KEYS = [
    { field: 'program', key: 'wirecam.program', clean: cleanPlainObject },
    { field: 'control', key: 'wirecam.control', clean: cleanPlainObject },
    { field: 'machine', key: 'wirecam.machine', clean: cleanPlainObject },
    { field: 'app_settings', key: 'wirecam.app', clean: cleanPlainObject },
    { field: 'hwstats', key: 'wirecam.hwstats', clean: cleanPlainObject },
    { field: 'shapes', key: 'wirecam.shapes', clean: cleanPlainObject },
    {
      field: 's100cal',
      key: 'wirecam.s100cal',
      clean: (v) => cleanObjectMap(v, (n) => typeof n === 'number' && Number.isFinite(n) && n > 0),
    },
    { field: 'feed', key: 'wirecam.feed', clean: cleanPlainObject },
    { field: 'feed_hist', key: 'wirecam.feed.hist', clean: cleanFeedHist },
    { field: 'setup', key: 'wirecam.setup', clean: cleanSetupSnap },
    { field: 'setup_backups', key: 'wirecam.setup.backups', clean: cleanSetupBackups },
    {
      field: 'setup_offered',
      key: 'wirecam.setup.offered',
      clean: (v) => (v === 1 || v === true ? 1 : v === 0 || v === false ? 0 : undefined),
    },
    { field: 'mtest', key: 'wirecam.mtest', clean: cleanPlainObject },
    /* bring-up progress; bringup.js reads it through WBBringup.cleanBringup */
    { field: 'bringup', key: 'wirecam.bringup', clean: cleanPlainObject },
    { field: 'drawing', key: 'wirecam.drawing', clean: cleanDrawingOpt },
    {
      field: 'machgroups',
      key: 'wirecam.machgroups',
      clean: (v) => cleanObjectMap(v, (g) => typeof g === 'string' && MACH_GROUP_VALUES.has(g)),
    },
    {
      field: 'ins',
      key: 'wirecam.ins',
      clean: (v) => cleanBoolPick(v, ['col', 'rng', 'strip', 'reach']),
    },
    {
      field: 'ui',
      key: 'wirecam.ui',
      clean: (v) => cleanBoolPick(v, ['browser', 'insp']),
    },
    {
      field: 'program_fc',
      key: 'wirecam.program.fc',
      clean: (v) => (v === 'follow' || v === 'cab' ? v : undefined),
    },
    {
      field: 'program_cab',
      key: 'wirecam.program.cab',
      clean: (v) => (typeof v === 'boolean' ? v : undefined),
    },
    {
      field: 'fpcheck',
      key: 'wirecam.fpcheck',
      clean: (v) => (typeof v === 'boolean' ? v : undefined),
    },
    {
      field: 'shop',
      key: 'wirecam.shop',
      clean: (v) => (typeof v === 'boolean' ? v : undefined),
    },
    {
      field: 'no_risk',
      key: 'wirecam.noRisk',
      read: (s) => (s.getItem('wirecam.noRisk') === '1' ? true : null),
      clean: (v) => (v === true || v === 1 || v === '1' ? '1' : v === false ? '' : undefined),
      write: (s, v) =>
        v === '1' ? s.setItem('wirecam.noRisk', '1') : s.removeItem('wirecam.noRisk'),
    },
    {
      field: 'first_run_tour',
      key: 'wirecam.firstRunTour',
      read: (s) => (s.getItem('wirecam.firstRunTour') === 'dismissed' ? 'dismissed' : null),
      clean: (v) => (v === 'dismissed' ? 'dismissed' : undefined),
      write: (s, v) => s.setItem('wirecam.firstRunTour', v),
    },
  ];
  function readJsonStorage(storage, key) {
    try {
      const raw = storage.getItem(key);
      return raw == null ? null : JSON.parse(raw);
    } catch (e) {
      return null;
    }
  }
  function exportSetupBackup(storage, library = [], now = new Date()) {
    const out = {
      app: 'Wire Bender setup',
      v: 2,
      date: now instanceof Date ? now.toISOString() : String(now),
    };
    for (const entry of SETUP_BACKUP_KEYS) {
      out[entry.field] = entry.read ? entry.read(storage) : readJsonStorage(storage, entry.key);
    }
    out.library = Array.isArray(library) ? library : [];
    return out;
  }
  function validateSetupBackup(o) {
    if (!isPlainObject(o) || o.app !== 'Wire Bender setup') {
      throw new Error('not a setup file');
    }
    if (o.v != null && (!Number.isInteger(o.v) || o.v < 1)) {
      throw new Error('unsupported setup version');
    }
    if (o.library != null && !Array.isArray(o.library)) {
      throw new Error('invalid library list');
    }
    const entries = [];
    const skipped = [];
    for (const entry of SETUP_BACKUP_KEYS) {
      const raw = o[entry.field];
      if (raw == null) continue;
      const cleaned = entry.clean(raw);
      if (cleaned === undefined) skipped.push(entry.field);
      else entries.push([entry, cleaned]);
    }
    const library = [];
    if (Array.isArray(o.library)) {
      for (const r of o.library) {
        if (!isPlainObject(r) || !Array.isArray(r.pts)) continue;
        const cleanRec = stripUnsafeKeys(r);
        if (
          typeof cleanRec.id !== 'string' ||
          cleanRec.id === '.' ||
          cleanRec.id === '..' ||
          !/^[\w.~:@+-]{1,80}$/.test(cleanRec.id)
        ) {
          delete cleanRec.id;
        }
        library.push(cleanRec);
      }
    }
    const date = typeof o.date === 'string' && o.date.trim() ? o.date.trim().slice(0, 10) : null;
    return {
      version: o.v == null ? 1 : o.v,
      date,
      entries,
      skipped,
      library,
    };
  }
  function applySetupBackup(validated, storage) {
    const written = [];
    for (const [entry, val] of validated.entries) {
      try {
        if (entry.write) entry.write(storage, val);
        else storage.setItem(entry.key, JSON.stringify(val));
        written.push(entry.key);
      } catch (e) {
        /* this key could not be stored: it is left out of the returned list */
      }
    }
    return written;
  }
  function retryLibraryImport(query) {
    const input = query('#libImp') || query('#imp');
    if (input) input.click();
    return input;
  }

  const API = {
    SETUP_BACKUP_KEYS,
    exportSetupBackup,
    validateSetupBackup,
    applySetupBackup,
    retryLibraryImport,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.WBSetupBackup = API;
})(typeof window !== 'undefined' ? window : globalThis);
