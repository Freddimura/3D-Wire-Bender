/* Wire Bender: crash catcher and diagnostics report. Catches errors the page did not handle (a script error or
   a rejected promise), keeps the last ones in localStorage (`wirecam.errors`, mirrored to disk by host.js, so they
   survive a reload), tells the user once, and builds the report that File › Save diagnostics… saves: app version,
   errors, crashes the desktop shell logged (desktop/crashlog.js), GRBL state and console, and the settings.
   The parts library is left out (File › Export the whole setup… has it). The report builder is pure and runs in
   Node for the tests. */
(function (root) {
  'use strict';
  const KEY = 'wirecam.errors';
  const MAX_ERRORS = 30;
  const MAX_VALUE = 100 * 1024;
  /* noise from the browser itself, not a fault of the app */
  const IGNORE = /ResizeObserver loop|^Script error\.?$/i;

  const clip = (s, n) => {
    s = String(s == null ? '' : s);
    return s.length > n ? s.slice(0, n) + '…' : s;
  };
  const shortSrc = (s) =>
    String(s || '')
      .replace(/^app:\/\/wire-bender\//, '')
      .replace(/^https?:\/\/[^/]+\//, '');

  /* one error record from an 'error' or 'unhandledrejection' event (or anything thrown) */
  function describeError(ev, now = new Date()) {
    let kind = 'error',
      e = ev,
      msg = '',
      src = '';
    if (ev && ev.type === 'unhandledrejection') {
      kind = 'promise';
      e = ev.reason;
    } else if (ev && ev.type === 'error') {
      e = ev.error;
      msg = ev.message || '';
      if (ev.filename) src = `${shortSrc(ev.filename)}:${ev.lineno || 0}:${ev.colno || 0}`;
    }
    if (e && typeof e === 'object') msg = msg || `${e.name || 'Error'}: ${e.message || ''}`;
    else if (e != null && !msg) msg = String(e);
    const stack =
      e && e.stack
        ? shortSrc(String(e.stack)).replace(/(app:\/\/wire-bender\/|https?:\/\/[^/\s)]+\/)/g, '')
        : '';
    return {
      at: now.toISOString(),
      kind,
      msg: clip(msg || 'Unknown error', 500),
      src,
      stack: clip(stack, 2000),
      n: 1,
    };
  }

  /* add a record to the list: a repeat of the last different error counts up instead of filling the list */
  function addError(list, rec, max = MAX_ERRORS) {
    const out = Array.isArray(list) ? list.slice() : [];
    const same = out.find(
      (r) => r && r.msg === rec.msg && r.src === rec.src && r.stack === rec.stack,
    );
    if (same) {
      same.n = (same.n || 1) + 1;
      same.last = rec.at;
      out.splice(out.indexOf(same), 1);
      out.push(same);
    } else out.push(rec);
    return out.slice(-max);
  }

  const SKIP_KEYS = new Set([KEY, 'wirecam.draft', 'wirecam.queue']);

  /* every wirecam.* setting, parsed where it is JSON; a very large value is cut and marked */
  function readSettings(storage) {
    const out = {};
    if (!storage) return out;
    const keys = [];
    try {
      for (let i = 0; i < storage.length; i++) {
        const k = storage.key(i);
        if (k && k.startsWith('wirecam.') && !SKIP_KEYS.has(k)) keys.push(k);
      }
    } catch (e) {
      return out;
    }
    keys.sort();
    for (const k of keys) {
      let raw;
      try {
        raw = storage.getItem(k);
      } catch (e) {
        continue;
      }
      if (raw == null) continue;
      if (raw.length > MAX_VALUE) {
        out[k] = { truncated: true, bytes: raw.length, start: raw.slice(0, 2000) };
        continue;
      }
      try {
        out[k] = JSON.parse(raw);
      } catch (e) {
        out[k] = raw;
      }
    }
    return out;
  }

  function buildReport(o = {}) {
    const sources = {};
    for (const [name, fn] of Object.entries(o.sources || {})) {
      try {
        sources[name] = fn();
      } catch (e) {
        sources[name] = { failed: String((e && e.message) || e) };
      }
    }
    return {
      app: 'Wire Bender diagnostics',
      v: 1,
      date: (o.now || new Date()).toISOString(),
      version: o.version || '',
      platform: o.platform || '',
      desktop: !!o.desktop,
      userAgent: o.userAgent || '',
      screen: o.screen || null,
      note: 'Errors, crashes, machine state and settings. The parts library is not included.',
      errors: Array.isArray(o.errors) ? o.errors : [],
      crashes: Array.isArray(o.crashes) ? o.crashes : [],
      sources,
      settings: readSettings(o.storage),
    };
  }

  function reportName(now = new Date()) {
    const p = (n) => String(n).padStart(2, '0');
    return `wire-bender-diagnostics-${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}.json`;
  }

  const api = { describeError, addError, readSettings, buildReport, reportName, KEY, MAX_ERRORS };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
    return;
  }

  /* ---------- in the page ---------- */
  const sources = {};
  const load = () => {
    try {
      const v = JSON.parse(root.localStorage.getItem(KEY));
      return Array.isArray(v) ? v : [];
    } catch (e) {
      return [];
    }
  };
  let told = 0,
    busy = false;
  function record(ev) {
    if (busy) return;
    busy = true;
    try {
      const rec = describeError(ev);
      if (IGNORE.test(rec.msg)) return;
      try {
        root.localStorage.setItem(KEY, JSON.stringify(addError(load(), rec)));
      } catch (e) {
        /* storage full or blocked: the toast below still tells the user */
      }
      tell(rec);
    } catch (e) {
      // the catcher itself must never throw
    } finally {
      busy = false;
    }
  }
  /* say so once a minute at most, with the action that helps */
  function tell(rec) {
    const now = Date.now();
    if (now - told < 60000) return;
    if (typeof root.WBMsg !== 'function') {
      // an error while the page loads: say it once the message line exists
      root.addEventListener('load', () => tell(rec), { once: true });
      return;
    }
    told = now;
    root.WBMsg(
      `Something went wrong in the app (${clip(rec.msg, 90)}). Save a diagnostics report to send.`,
      {
        label: 'Save report',
        fn: () => api.save(),
      },
    );
  }
  root.addEventListener(
    'error',
    (ev) => {
      // a missing image or other resource fires 'error' on the element, not a script error: skip it
      const target = /** @type {any} */ (ev && ev.target);
      if (target && target !== root && target.tagName) return;
      record(ev);
    },
    true,
  );
  root.addEventListener('unhandledrejection', record);

  api.source = (name, fn) => {
    if (typeof fn === 'function') sources[String(name)] = fn;
  };
  api.errors = load;
  api.clear = () => {
    try {
      root.localStorage.removeItem(KEY);
    } catch (e) {
      /* storage blocked: nothing was stored to clear */
    }
  };
  api.report = async () => {
    const host = root.WBHost || {};
    let crashes = [];
    try {
      if (host.app && host.app.crashLog) crashes = await host.app.crashLog();
    } catch (e) {
      /* no crash log from the desktop shell: the report goes out without it */
    }
    let storage = null;
    try {
      storage = root.localStorage;
    } catch (e) {
      /* storage blocked */
    }
    return buildReport({
      version: host.version || '',
      platform: host.platform || '',
      desktop: !!host.isDesktop,
      userAgent: root.navigator ? root.navigator.userAgent : '',
      screen: root.screen
        ? {
            w: root.screen.width,
            h: root.screen.height,
            dpr: root.devicePixelRatio || 1,
            lang: document.documentElement.lang || '',
          }
        : null,
      errors: load(),
      crashes,
      sources,
      storage,
    });
  };
  api.save = async () => {
    try {
      const rep = await api.report();
      const res = await root.WBSaveFile(reportName(), JSON.stringify(rep, null, 1), {
        quiet: true,
      });
      if (res && !res.canceled && root.WBMsg)
        root.WBMsg(
          `Diagnostics saved: ${rep.errors.length} error${rep.errors.length === 1 ? '' : 's'}, ${rep.crashes.length} crash${rep.crashes.length === 1 ? '' : 'es'}. Send the file with a note of what you were doing.`,
        );
      return res;
    } catch (e) {
      console.warn('Diagnostics save failed:', e);
      if (root.WBMsg) root.WBMsg('Diagnostics could not be saved.', { pop: true });
      return { canceled: true };
    }
  };
  root.WBDiag = api;
})(typeof window !== 'undefined' ? window : globalThis);
