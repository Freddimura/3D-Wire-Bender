(() => {
  /* ---------- setup backup helpers (pure; also exported for Node tests) ---------- */
  const isPlainObject = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
  const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
  const MACH_GROUP_VALUES = new Set(['head', 'lift', 'fixed', 'ignore', 'disc']);
  function stripUnsafeKeys(v, depth = 0) {
    if (depth > 32 || v == null || typeof v !== 'object') return v;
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
      for (const r of o.library.slice(0, 1000)) {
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
      } catch (e) {}
    }
    return written;
  }
  function retryLibraryImport(query) {
    const input = query('#libImp') || query('#imp');
    if (input) input.click();
    return input;
  }
  if (typeof module !== 'undefined' && typeof document === 'undefined') {
    module.exports = {
      SETUP_BACKUP_KEYS,
      exportSetupBackup,
      validateSetupBackup,
      applySetupBackup,
      retryLibraryImport,
    };
    return;
  }

  const $ = (s) => document.querySelector(s),
    $$ = (s) => [...document.querySelectorAll(s)];
  const esc = (s) =>
    String(s).replace(
      /[&<>"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
    );
  const fmt = (v, d = 2) => {
    if (v == null || !isFinite(v)) return '—';
    let s = (+v).toFixed(d);
    if (s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, '');
    return s === '-0' ? '0' : s;
  };
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const num = (v, d = 0) => {
    const n = parseFloat(v);
    return isFinite(n) ? n : d;
  };
  const DEG = Math.PI / 180,
    EPS = 0.05 * DEG;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const LS = {
    get(k) {
      try {
        return JSON.parse(localStorage.getItem(k));
      } catch (e) {
        return null;
      }
    },
    set(k, v) {
      try {
        localStorage.setItem(k, JSON.stringify(v));
      } catch (e) {}
    },
  };
  /* toasts can carry one action, so a problem message always offers the way out */
  let toastT;
  function toast(t, o) {
    window.WBMsg(t, o);
  }
  window.WBToast = toast;
  /* finished long jobs: a short chime, a system notification when the page is in the background, a mark in the tab title */
  const APP = Object.assign(
    {
      theme: 'light',
      notify: true,
      sound: true,
      contrast: false,
      motion: 'system',
      lang: 'en',
      expert: false,
      shop: false,
    },
    LS.get('wirecam.app') || {},
  );
  function appSave() {
    LS.set('wirecam.app', APP);
  }
  let baseTitle = document.title;
  window.WBNotify = (title, body, o = {}) => {
    try {
      if (APP.sound) {
        const A =
          window.__ac || (window.__ac = new (window.AudioContext || window.webkitAudioContext)());
        const t = A.currentTime;
        [o.bad ? 330 : 660, o.bad ? 262 : 880].forEach((f, i) => {
          const g = A.createGain(),
            os = A.createOscillator();
          os.frequency.value = f;
          os.connect(g);
          g.connect(A.destination);
          g.gain.setValueAtTime(0.0001, t + i * 0.12);
          g.gain.exponentialRampToValueAtTime(0.12, t + i * 0.12 + 0.02);
          g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.12 + 0.25);
          os.start(t + i * 0.12);
          os.stop(t + i * 0.12 + 0.3);
        });
      }
    } catch (e) {}
    if (document.hidden) {
      document.title = (o.bad ? '! ' : '✓ ') + baseTitle;
      if (APP.notify && window.Notification && Notification.permission === 'granted')
        try {
          new Notification(title, { body, tag: 'wirecam' });
        } catch (e) {}
    }
  };
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) document.title = baseTitle;
  });
  const isClean = (deg) => {
    const k = Math.round(deg / 45);
    return k > 0 && Math.abs(deg - k * 45) < 0.05;
  };

  if (!window.THREE || !THREE.OrbitControls) {
    $('#glmsg').textContent =
      'The 3D engine could not load. Check your connection and reload the page.';
    throw new Error('three missing');
  }
  const V3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
  const AX = [V3(1, 0, 0), V3(0, 1, 0), V3(0, 0, 1)];
  const axName = (v) => {
    for (let k = 0; k < 3; k++)
      if (Math.abs(Math.abs(v.getComponent(k)) - 1) < 1e-6)
        return (v.getComponent(k) < 0 ? '−' : '') + 'XYZ'[k];
    return '';
  };

  /* ---------- state ---------- */
  const MDEF = {
    wireD: 2,
    minR: 3,
    defR: 5,
    minFeed: 15,
    minEnd: 20,
    maxBend: 150,
    bidir: true,
    rotLimit: 0,
    maxStock: 2500,
  };
  const MFIELDS = [
    ['minFeed', 'Min straight between bends', 'mm'],
    ['minEnd', 'Min lead-in / tail', 'mm'],
    ['maxBend', 'Max bend angle', '°'],
    ['minR', 'Min bend radius', 'mm'],
    ['defR', 'Default bend radius', 'mm'],
    ['rotLimit', 'Rotation limit (0 = endless)', '± °'],
    ['maxStock', 'Max wire length', 'mm'],
  ];
  const cleanM = (o) => {
    const m = { ...MDEF };
    for (const k in MDEF) {
      if (k === 'bidir') m.bidir = o && o.bidir !== undefined ? !!o.bidir : MDEF.bidir;
      else if (o && isFinite(+o[k])) m[k] = Math.max(0, +o[k]);
    }
    return m;
  };
  let M = cleanM(LS.get('wirecam.machine'));
  const sample = () => ({
    name: 'Sample bracket',
    material: 'Spring steel',
    wireD: 2,
    pts: [
      [0, 0, 0],
      [60, 0, 0],
      [60, 40, 0],
      [60, 40, 35],
      [20, 40, 35],
      [20, 75, 35],
    ].map((p) => ({ x: p[0], y: p[1], z: p[2], r: 2.5 })),
  });
  const cleanPart = (o) => {
    const p = {
      name: String((o && o.name) || 'Untitled part').slice(0, 80),
      material: String((o && o.material) || '').slice(0, 60),
      wireD: Math.max(0.05, num(o && o.wireD, 2)),
      pts: [],
    };
    if (o && typeof o.id === 'string' && /^[\w.~:@+-]{1,80}$/.test(o.id)) p.id = o.id;
    if (o && o.corr && typeof o.corr === 'object') {
      const c = {};
      for (const k in o.corr) {
        const v = +o.corr[k];
        if (/^\d{1,4}$/.test(k) && isFinite(v) && v && Math.abs(v) < 30) c[k] = +v.toFixed(3);
      }
      if (Object.keys(c).length) p.corr = c;
    }
    if (o && Array.isArray(o.pts))
      for (const q of o.pts.slice(0, 2000)) {
        if (q && isFinite(+q.x) && isFinite(+q.y) && isFinite(+q.z)) {
          const pt = { x: +q.x, y: +q.y, z: +q.z, r: Math.max(0, num(q.r, M.defR)) };
          if (typeof q.k === 'string' && /^[a-z0-9]{1,12}$/.test(q.k)) pt.k = q.k;
          p.pts.push(pt);
        }
      }
    if (o && Array.isArray(o.params)) {
      const seen = new Set();
      p.params = o.params
        .filter(
          (q) =>
            q &&
            /^[A-Za-z_]\w{0,11}$/.test(q.n) &&
            isFinite(+q.v) &&
            !seen.has(q.n) &&
            seen.add(q.n),
        )
        .slice(0, 40)
        .map((q) => ({ n: q.n, v: +q.v }));
      if (!p.params.length) delete p.params;
    }
    if (o && Array.isArray(o.cons)) {
      p.cons = o.cons
        .filter((q) => q && ['len', 'ang', 'ax'].includes(q.t))
        .slice(0, 200)
        .map((q) => {
          const c = { t: q.t };
          for (const k of ['a', 'b', 'v'])
            if (typeof q[k] === 'string' && /^[a-z0-9]{1,12}$/.test(q[k])) c[k] = q[k];
          if (q.t === 'ax') c.ax = ['x', 'y', 'z'].includes(q.ax) ? q.ax : 'x';
          else c.e = String(q.e == null ? '' : q.e).slice(0, 60);
          return c;
        });
      if (!p.cons.length) delete p.cons;
    }
    if (o && typeof o.folder === 'string' && o.folder.trim())
      p.folder = o.folder.trim().slice(0, 40);
    if (o && Array.isArray(o.tags)) {
      const t = o.tags
        .map((x) => String(x).trim().slice(0, 24))
        .filter(Boolean)
        .slice(0, 12);
      if (t.length) p.tags = t;
    }
    if (o && typeof o.notes === 'string' && o.notes.trim()) p.notes = o.notes.slice(0, 2000);
    /* what may change (geometry helper), measured history per bend, family table, closed shape */
    if (o && o.tol && typeof o.tol === 'object') {
      const t = o.tol,
        q = {};
      if (t.len === 'free' || isFinite(+t.len))
        q.len = t.len === 'free' ? 'free' : Math.max(0, +t.len);
      for (const k of ['ang', 'roll']) if (isFinite(+t[k])) q[k] = Math.max(0, Math.min(45, +t[k]));
      for (const k of ['rad', 'locks']) if (typeof t[k] === 'boolean') q[k] = t[k];
      if (t.crit && typeof t.crit === 'object') {
        q.crit = {};
        for (const k in t.crit)
          if (/^(len|ang|roll|rad):[a-z0-9-]{1,30}$/.test(k)) q.crit[k] = true;
      }
      p.tol = q;
    }
    if (o && o.corrLog && typeof o.corrLog === 'object') {
      const L = {};
      for (const k in o.corrLog)
        if (/^\d{1,4}$/.test(k) && Array.isArray(o.corrLog[k]))
          L[k] = o.corrLog[k]
            .filter((x) => x && isFinite(+x.m) && isFinite(+x.d))
            .slice(-12)
            .map((x) => ({ m: +x.m, d: +x.d, t: +x.t || 0 }));
      if (Object.keys(L).length) p.corrLog = L;
    }
    if (o && o.family && Array.isArray(o.family.rows)) {
      const rows = o.family.rows
        .filter((r) => r && typeof r.name === 'string')
        .slice(0, 60)
        .map((r) => {
          const v = {};
          for (const k in r.v || {})
            if (/^[A-Za-z_]\w{0,11}$/.test(k) && isFinite(+r.v[k])) v[k] = +r.v[k];
          return { name: r.name.slice(0, 40), v };
        });
      if (rows.length) p.family = { rows };
    }
    if (o && o.closed) p.closed = true;
    return p;
  };
  let part = LS.get('wirecam.draft');
  part = part ? cleanPart(part) : sample();
  let sel = -1,
    hov = -1,
    mode = 'select',
    planeK = 2,
    lastPlane = 2,
    hoverK = null,
    snap = 1,
    showLabels = true,
    tabMode = 'xyz',
    C = null;
  let hist = [],
    fut = [],
    lastSig = JSON.stringify(part),
    savedSig = LS.get('wirecam.savedSig') || '';
  const sig = () => {
    const { id, ...r } = part;
    return JSON.stringify(r);
  };
  const P3 = (i) => {
    const q = part.pts[i];
    return V3(q.x, q.y, q.z);
  };
  const rnd = (v) => +(+v).toFixed(4);

  /* ---------- geometry ---------- */
  function perp(d) {
    const a = Math.abs(d.z) < 0.9 ? V3(0, 0, 1) : V3(1, 0, 0);
    return a.sub(d.clone().multiplyScalar(a.dot(d))).normalize();
  }
  function sang(a, b, ax) {
    return Math.atan2(ax.dot(a.clone().cross(b)), a.dot(b));
  }
  function segDist(p1, q1, p2, q2) {
    const d1 = q1.clone().sub(p1),
      d2 = q2.clone().sub(p2),
      r = p1.clone().sub(p2);
    const a = d1.dot(d1),
      e = d2.dot(d2),
      f = d2.dot(r);
    let s = 0,
      t = 0;
    if (a < 1e-12 && e < 1e-12) return r.length();
    if (a < 1e-12) {
      t = clamp(f / e, 0, 1);
    } else {
      const c = d1.dot(r);
      if (e < 1e-12) {
        s = clamp(-c / a, 0, 1);
      } else {
        const b = d1.dot(d2),
          den = a * e - b * b;
        s = den > 1e-12 ? clamp((b * f - c * e) / den, 0, 1) : 0;
        t = (b * s + f) / e;
        if (t < 0) {
          t = 0;
          s = clamp(-c / a, 0, 1);
        } else if (t > 1) {
          t = 1;
          s = clamp((b - c) / a, 0, 1);
        }
      }
    }
    return p1.clone().addScaledVector(d1, s).distanceTo(p2.clone().addScaledVector(d2, t));
  }

  function compute() {
    const P = part.pts.map((p) => V3(p.x, p.y, p.z)),
      n = P.length,
      segs = [];
    for (let i = 0; i < n - 1; i++) {
      const v = P[i + 1].clone().sub(P[i]),
        len = v.length();
      segs.push({
        len,
        dir: len > 1e-9 ? v.divideScalar(len) : i ? segs[i - 1].dir.clone() : V3(1, 0, 0),
      });
    }
    const V = P.map((p, i) => ({
      p,
      theta: 0,
      nrm: null,
      r: i > 0 && i < n - 1 ? part.pts[i].r : 0,
      t: 0,
      L: i > 0 ? segs[i - 1].len : null,
      R: null,
      A: null,
      cum: 0,
      lvl: null,
    }));
    for (let i = 1; i < n - 1; i++) {
      const a = segs[i - 1].dir,
        b = segs[i].dir,
        c = a.clone().cross(b),
        s = c.length(),
        th = Math.atan2(s, clamp(a.dot(b), -1, 1)),
        v = V[i];
      v.theta = th;
      if (th > EPS) {
        v.nrm = s > 1e-9 ? c.divideScalar(s) : perp(a);
        v.t = v.r * Math.tan(Math.min(th, 179.5 * DEG) / 2);
      }
    }
    const d0 = n > 1 ? segs[0].dir.clone() : V3(1, 0, 0);
    let m = null;
    for (let i = 1; i < n - 1; i++)
      if (V[i].nrm) {
        m = V[i].nrm.clone();
        break;
      }
    if (!m) m = perp(d0);
    const m0 = m.clone();
    let cum = 0,
      maxCum = 0;
    for (let i = 1; i < n - 1; i++) {
      const v = V[i],
        d = segs[i - 1].dir;
      m.addScaledVector(d, -m.dot(d)).normalize();
      if (!(v.theta > EPS)) {
        v.R = 0;
        v.A = 0;
        v.cum = cum;
        continue;
      }
      let R = sang(m, v.nrm, d),
        A = v.theta,
        tg = v.nrm;
      if (M.bidir) {
        const ng = v.nrm.clone().negate(),
          R2 = sang(m, ng, d);
        if (Math.abs(R2) < Math.abs(R) - 1e-9) {
          R = R2;
          A = -v.theta;
          tg = ng;
        }
      }
      v.R = R / DEG;
      v.A = A / DEG;
      cum += v.R;
      v.cum = cum;
      maxCum = Math.max(maxCum, Math.abs(cum));
      m = tg.clone();
    }
    const S = segs.map((s, i) => ({
      len: s.len,
      straight: s.len - V[i].t - V[i + 1].t,
      lvl: null,
    }));
    let dev = 0,
      bends = 0,
      maxB = 0,
      minS = Infinity;
    S.forEach((s) => (dev += s.straight));
    V.forEach((v, i) => {
      if (i > 0 && i < n - 1 && v.theta > EPS) {
        dev += v.r * v.theta;
        bends++;
        maxB = Math.max(maxB, v.theta / DEG);
      }
    });

    const iss = [],
      rank = { info: 1, warn: 2, err: 3 };
    /* every issue carries a recommendation (rec) and, where the change is safe to make for you, a fix */
    const add = (lvl, w, msg, rec, fix) => {
      iss.push({ lvl, ...w, msg, rec, fix });
      const o = w.v != null ? V[w.v] : S[w.s];
      if (o && (!o.lvl || rank[lvl] > rank[o.lvl])) o.lvl = lvl;
    };
    const up = (x) => Math.ceil(x * 100 - 1e-6) / 100;
    if (n < 2) iss.push({ lvl: 'info', msg: 'Add at least two points to make a wire.' });
    /* between two step-bent curves (a coil, an S-curve) the machine only feeds half a step on each side plus the straight,
     like between steps, so the step-bending minimum applies instead of the one for a fresh bend */
    const stT = typeof stepTool === 'function' ? stepTool() : {},
      halfF = (v) => {
        if (!stT.T || !window.WBSim || !(v.theta > EPS) || !(v.r > stT.T.Rc + 0.01)) return null;
        const sp = WBSim.stepPlan(v.r, v.theta, stT.T, stT.P);
        return sp ? sp.feed / 2 : null;
      };
    S.forEach((s, i) => {
      if (i > 0 && i < S.length - 1) {
        const a = halfF(V[i]),
          b = halfF(V[i + 1]);
        if (a != null && b != null) {
          s.cont = true;
          s.eff = s.straight + a + b;
        }
      }
    });
    S.forEach((s, i) => {
      if (i > 0 && i < S.length - 1 && !s.cont) minS = Math.min(minS, s.straight);
    });
    S.forEach((s, i) => {
      const nm = `Segment ${i}–${i + 1}`,
        end = i === 0 || i === S.length - 1,
        need = end && S.length > 1 ? M.minEnd : M.minFeed,
        Lfix = up(need + V[i].t + V[i + 1].t);
      const lenFix =
        i === 0 && S.length > 1
          ? { k: 'lead', L: up(need + V[1].t) }
          : i === S.length - 1 && S.length > 1
            ? { k: 'tail', L: up(need + V[i].t) }
            : { k: 'len', s: i, L: Lfix };
      const lenRec =
        i === 0 && S.length > 1
          ? `Extend the lead-in: move point 0 out to ${fmt(lenFix.L, 2)} mm from point 1. Nothing else moves.`
          : i === S.length - 1 && S.length > 1
            ? `Extend the tail: move the end point out to ${fmt(lenFix.L, 2)} mm. Nothing else moves.`
            : `Lengthen it to ${fmt(Lfix, 2)} mm (${fmt(need, 1)} mm straight). Everything after it moves along.`;
      if (s.len < 1e-6)
        add(
          'err',
          { s: i },
          `${nm} has zero length (duplicate point).`,
          `Remove the duplicate point ${i + 1 < n - 1 ? i + 1 : i}.`,
          { k: 'del', i: i + 1 < n - 1 ? i + 1 : i },
        );
      else if (s.straight < -1e-6)
        add(
          'err',
          { s: i },
          `${nm}: the bends at each end overlap by ${fmt(-s.straight)} mm.`,
          lenRec,
          lenFix,
        );
      else if (s.cont) {
        const mf = Math.max(0.05, +(stT.P && stT.P.stepMinFeed) || 0.3);
        if (s.eff < mf - 1e-6)
          add(
            'err',
            { s: i },
            `${nm}: the two step-bent curves leave only ${fmt(s.eff, 2)} mm of feed between them, below the ${fmt(mf, 2)} mm step minimum.`,
            lenRec,
            lenFix,
          );
      } else if (i > 0 && i < S.length - 1 && s.straight < M.minFeed)
        add(
          'err',
          { s: i },
          `${nm}: straight is ${fmt(s.straight)} mm, below the ${fmt(M.minFeed)} mm minimum between bends.`,
          lenRec,
          lenFix,
        );
      else if (end && S.length > 1 && s.straight < M.minEnd)
        add(
          'warn',
          { s: i },
          `${nm}: ${i === 0 ? 'lead-in' : 'tail'} straight is ${fmt(s.straight)} mm, below the ${fmt(M.minEnd)} mm minimum.`,
          lenRec,
          lenFix,
        );
    });
    const off = [],
      big = [];
    V.forEach((v, i) => {
      if (i === 0 || i === n - 1) return;
      const a = v.theta / DEG,
        lim = Math.floor(M.maxBend * 10) / 10;
      if (!(v.theta > EPS)) {
        add(
          'info',
          { v: i },
          `Point ${i} has no bend.`,
          `Remove point ${i}; the wire stays the same.`,
          { k: 'del', i },
        );
        return;
      }
      if (a > 179)
        add(
          'err',
          { v: i },
          `Point ${i}: the wire folds back on itself (${fmt(a, 1)}°).`,
          `Open the bend to ${fmt(lim, 1)}°. The part after point ${i} turns with it.`,
          { k: 'bend', v: i, A: lim },
        );
      else if (a > M.maxBend)
        add(
          'err',
          { v: i },
          `Point ${i}: bend of ${fmt(a, 1)}° exceeds the ${fmt(M.maxBend)}° limit.`,
          `Open the bend to ${fmt(lim, 1)}°. The part after point ${i} turns with it.`,
          { k: 'bend', v: i, A: lim },
        );
      const rr = Math.max(M.defR, M.minR, part.wireD);
      if (v.r < M.minR)
        add(
          'warn',
          { v: i },
          `Point ${i}: radius ${fmt(v.r)} mm is below the machine minimum of ${fmt(M.minR)} mm.`,
          `Set it to R ${fmt(rr, 2)}.`,
          { k: 'rad', v: i, r: rr },
        );
      else if (v.r < part.wireD)
        add(
          'warn',
          { v: i },
          `Point ${i}: radius ${fmt(v.r)} mm is smaller than the wire diameter, so it may crack.`,
          `Set it to R ${fmt(rr, 2)}.`,
          { k: 'rad', v: i, r: rr },
        );
      else if (locked.has('defR') && v.r > M.defR + 0.01) big.push(i);
      else if (locked.has('defR') && Math.abs(v.r - M.defR) > 0.01) off.push(i);
      if (M.rotLimit > 0 && Math.abs(v.cum) > M.rotLimit)
        add(
          'warn',
          { v: i },
          `Point ${i}: total rotation reaches ${fmt(v.cum, 1)}°, past the ±${fmt(M.rotLimit)}° limit.`,
          'The Program workspace keeps the head within its limit by bending from either side, so this only matters with two-sided bending off.',
        );
    });
    if (off.length)
      iss.push({
        lvl: 'info',
        v: off[0],
        msg: `${off.length} bend${off.length > 1 ? 's use' : ' uses'} another radius than the machine's R ${fmt(M.defR, 2)} (point${off.length > 1 ? 's' : ''} ${off.slice(0, 6).join(', ')}${off.length > 6 ? '…' : ''}).`,
        rec: `Set every bend to R ${fmt(M.defR, 2)} so the drawing matches what the machine bends. Bend points stay where they are.`,
        fix: { k: 'radAll', r: M.defR },
      });
    if (big.length)
      iss.push({
        lvl: 'info',
        v: big[0],
        msg: `${big.length} bend${big.length > 1 ? 's have' : ' has'} a larger radius than the machine's R ${fmt(M.defR, 2)} (point${big.length > 1 ? 's' : ''} ${big.slice(0, 6).join(', ')}${big.length > 6 ? '…' : ''}). Program makes ${big.length > 1 ? 'each one' : 'it'} from small steps (step bending).`,
        rec: `Nothing to change. To bend ${big.length > 1 ? 'them' : 'it'} in one stroke at R ${fmt(M.defR, 2)} instead, use the button.`,
        fix: { k: 'radSet', pts: big, r: M.defR, opt: true },
        fixLbl: `Use R ${fmt(M.defR, 2)}`,
      });
    if (dev > M.maxStock)
      iss.push({
        lvl: 'err',
        msg: `Developed length ${fmt(dev, 1)} mm is longer than the ${fmt(M.maxStock)} mm maximum.`,
        rec: `Shorten the part by ${fmt(dev - M.maxStock, 1)} mm or split it into pieces; the rod is ${fmt(M.maxStock)} mm.`,
      });
    if (n <= 400)
      for (let i = 0; i < n - 1; i++)
        for (let j = i + 2; j < n - 1; j++) {
          if (part.closed && i === 0 && j === n - 2) continue;
          const dd = segDist(P[i], P[i + 1], P[j], P[j + 1]);
          if (dd < part.wireD * 1.05) {
            add(
              'warn',
              { s: j },
              `Segments ${i}–${i + 1} and ${j}–${j + 1} come within ${fmt(dd)} mm of each other. The wire touches itself.`,
              `Move one of them at least ${fmt(part.wireD * 1.05 - dd + 0.5, 1)} mm further away, or change the bend between them.`,
            );
            break;
          }
        }
    iss.sort((a, b) => rank[b.lvl] - rank[a.lvl]);
    return { P, V, S, segs, d0, m0, dev, bends, maxB, minS, maxCum, iss, n };
  }
  /* ---------- fixes for check issues ---------- */
  const FIXRANK = { del: 1, radAll: 2, radSet: 2, rad: 3, bend: 4, len: 5, lead: 6, tail: 7 };
  function applyFix(f) {
    const rows = lraRows();
    switch (f.k) {
      case 'del':
        if (part.pts.length > 2) part.pts.splice(f.i, 1);
        break;
      case 'rad':
        part.pts[f.v].r = f.r;
        break;
      case 'radAll':
        part.pts.forEach((p) => (p.r = f.r));
        break;
      case 'radSet':
        f.pts.forEach((i) => {
          if (part.pts[i]) part.pts[i].r = f.r;
        });
        break;
      case 'bend':
        rows[f.v].A = (Math.sign(rows[f.v].A) || 1) * f.A;
        rebuildLRA(rows);
        break;
      case 'len':
        rows[f.s + 1].L = f.L;
        rebuildLRA(rows);
        break;
      case 'lead': {
        const p1 = P3(1),
          d = P3(0).sub(p1).normalize(),
          q = p1.addScaledVector(d, f.L);
        Object.assign(part.pts[0], { x: rnd(q.x), y: rnd(q.y), z: rnd(q.z) });
        break;
      }
      case 'tail': {
        const n = part.pts.length,
          pb = P3(n - 2),
          d = P3(n - 1)
            .sub(pb)
            .normalize(),
          q = pb.addScaledVector(d, f.L);
        Object.assign(part.pts[n - 1], { x: rnd(q.x), y: rnd(q.y), z: rnd(q.z) });
        break;
      }
    }
  }
  function fixOne(j) {
    const x = C.iss[j];
    if (!x || !x.fix) return;
    applyFix(x.fix);
    sel = -1;
    commit(x.fixLbl || fixName(x.fix));
    toast(x.fix.opt ? x.fixLbl : 'Fixed: ' + x.msg.replace(/\.$/, ''));
  }
  const fixName = (f) =>
    ({
      del: `Fix: remove point ${f.i}`,
      rad: `Fix: R ${fmt(f.r, 2)} at point ${f.v}`,
      radAll: `Fix: every bend R ${fmt(f.r, 2)}`,
      radSet: `R ${fmt(f.r, 2)} at ${f.pts && f.pts.length} bends`,
      bend: `Fix: open bend ${f.v} to ${fmt(f.A, 1)}°`,
      len: `Fix: segment ${f.s}–${f.s + 1} to ${fmt(f.L, 2)} mm`,
      lead: 'Fix: longer lead-in',
      tail: 'Fix: longer tail',
    })[f.k] || 'Fix';
  function fixAll() {
    const before = JSON.stringify(part);
    let done = 0,
      guard = 0,
      last = '';
    for (; guard < 80; guard++) {
      C = compute();
      const f = C.iss
        .filter((x) => x.fix && !x.fix.opt)
        .sort((a, b) => FIXRANK[a.fix.k] - FIXRANK[b.fix.k])[0];
      if (!f) break;
      const key = f.msg + JSON.stringify(f.fix);
      if (key === last) break;
      last = key;
      applyFix(f.fix);
      done++;
    }
    C = compute();
    const left = C.iss.filter((x) => x.lvl !== 'info').length;
    if (JSON.stringify(part) === before) {
      toast('Nothing to fix automatically');
      update();
      return;
    }
    sel = -1;
    commit(`Fix all (${done})`);
    toast(
      `Applied ${done} fix${done > 1 ? 'es' : ''}` +
        (left
          ? `; ${left} issue${left > 1 ? 's' : ''} need${left > 1 ? '' : 's'} your decision`
          : '; no issues left') +
        '. Undo reverts all of them.',
    );
  }
  function rebuildLRA(rows) {
    const n = rows.length,
      p0 = part.pts[0];
    let p = V3(p0.x, p0.y, p0.z),
      d = C.d0.clone(),
      m = C.m0.clone();
    const out = [{ ...p0 }];
    for (let i = 1; i < n; i++) {
      p = p.clone().addScaledVector(d, rows[i].L);
      out.push({
        x: rnd(p.x),
        y: rnd(p.y),
        z: rnd(p.z),
        r: part.pts[i] ? part.pts[i].r : M.defR,
        ...(part.pts[i] && part.pts[i].k ? { k: part.pts[i].k } : {}),
      });
      if (i < n - 1) {
        m.applyAxisAngle(d, (rows[i].R || 0) * DEG);
        d.applyAxisAngle(m, (rows[i].A || 0) * DEG).normalize();
        m.addScaledVector(d, -m.dot(d)).normalize();
      }
    }
    part.pts = out;
  }
  const lraRows = () => C.V.map((v) => ({ L: v.L, R: v.R || 0, A: v.A || 0 }));

  /* ---------- parameters and dimension locks ----------
   Points carry a short id (k) so locks survive edits. Locks: segment length, bend angle, segment along an axis.
   Values are numbers or expressions of the part's parameters (W, W/2+5). The solver keeps the point being edited
   fixed and moves the rest of the part rigidly: straights slide, bends turn the far side. */
  const newK = () => Math.random().toString(36).slice(2, 9);
  function ensureIds() {
    const seen = new Set();
    for (const p of part.pts) {
      if (!p.k || seen.has(p.k)) p.k = newK();
      seen.add(p.k);
    }
  }
  function evalExpr(e) {
    const s = String(e == null ? '' : e).trim();
    if (!s) return NaN;
    if (/^[-+]?\d*\.?\d+(e[-+]?\d+)?$/i.test(s)) return +s;
    if (!/^[\w\s.+\-*/()]+$/.test(s)) return NaN;
    const ps = part.params || [],
      names = ps.map((q) => q.n);
    for (const w of s.match(/[A-Za-z_]\w*/g) || []) if (!names.includes(w)) return NaN;
    try {
      const v = Function(...names, '"use strict";return (' + s + ')')(...ps.map((q) => q.v));
      return isFinite(v) ? +v : NaN;
    } catch (err) {
      return NaN;
    }
  }
  function consResolve() {
    const ix = new Map();
    part.pts.forEach((p, i) => ix.set(p.k, i));
    const out = [],
      bad = [];
    for (const c of part.cons || []) {
      if (c.t === 'ang') {
        const v = ix.get(c.v);
        if (v > 0 && v < part.pts.length - 1) out.push({ c, v });
        else bad.push(c);
      } else {
        const a = ix.get(c.a),
          b = ix.get(c.b);
        if (a != null && b != null && Math.abs(a - b) === 1) out.push({ c, s: Math.min(a, b) });
        else bad.push(c);
      }
    }
    if (bad.length) {
      part.cons = part.cons.filter((c) => !bad.includes(c));
      if (!part.cons.length) delete part.cons;
      toast(
        `${bad.length} dimension lock${bad.length > 1 ? 's were' : ' was'} removed: the points ${bad.length > 1 ? 'they belong' : 'it belongs'} to changed`,
      );
    }
    return out;
  }
  let consErr = 0;
  function consSolve(fix) {
    if (!part.cons || !part.cons.length) {
      consErr = 0;
      return 0;
    }
    ensureIds();
    const cs = consResolve(),
      P = part.pts,
      n = P.length;
    if (!cs.length) {
      consErr = 0;
      return 0;
    }
    fix = clamp(fix == null || fix < 0 ? 0 : fix, 0, n - 1);
    const v = (i) => V3(P[i].x, P[i].y, P[i].z),
      put = (i, q) => {
        P[i].x = q.x;
        P[i].y = q.y;
        P[i].z = q.z;
      },
      shift = (a, b, d) => {
        for (let i = a; i <= b; i++) put(i, v(i).add(d));
      },
      turn = (a, b, c0, ax, t) => {
        for (let i = a; i <= b; i++) put(i, v(i).sub(c0).applyAxisAngle(ax, t).add(c0));
      };
    let res = 0;
    for (let it = 0; it < 80; it++) {
      res = 0;
      for (const q of cs) {
        const c = q.c;
        if (c.t === 'len' || c.t === 'ax') {
          const s = q.s,
            a = v(s),
            b = v(s + 1),
            w = b.clone().sub(a),
            L = w.length();
          let d;
          if (c.t === 'len') {
            const T = evalExpr(c.e);
            if (!(T > 0)) continue;
            d = L > 1e-9 ? w.clone().multiplyScalar((T - L) / L) : V3(T, 0, 0);
          } else {
            const e = V3(c.ax === 'x' ? 1 : 0, c.ax === 'y' ? 1 : 0, c.ax === 'z' ? 1 : 0),
              sg = Math.sign(w.dot(e)) || 1;
            d = e.multiplyScalar(sg * L).sub(w);
          }
          const m = d.length();
          res = Math.max(res, m);
          if (m < 1e-9) continue;
          if (fix <= s) shift(s + 1, n - 1, d);
          else shift(0, s, d.negate());
        } else {
          const i = q.v,
            a = v(i).sub(v(i - 1)),
            b = v(i + 1).sub(v(i)),
            T = evalExpr(c.e);
          if (!isFinite(T)) continue;
          const th = a.angleTo(b) / DEG,
            dl = clamp(T, 0, 179.9) - th;
          res = Math.max(res, Math.abs(dl) * 0.05);
          if (Math.abs(dl) < 1e-7) continue;
          let ax = a.clone().cross(b);
          if (ax.length() < 1e-9) {
            ax = a.clone().cross(V3(0, 0, 1));
            if (ax.length() < 1e-9) ax = a.clone().cross(V3(0, 1, 0));
          }
          ax.normalize();
          if (fix <= i) turn(i + 1, n - 1, v(i), ax, dl * DEG);
          else turn(0, i - 1, v(i), ax, -dl * DEG);
        }
      }
      if (res < 1e-6) break;
    }
    P.forEach((p) => {
      p.x = rnd(p.x);
      p.y = rnd(p.y);
      p.z = rnd(p.z);
    });
    consErr = res > 0.01 ? res : 0;
    return res;
  }
  function consAt(t, i) {
    const P = part.pts;
    return (part.cons || []).find(
      (c) =>
        c.t === t &&
        (t === 'ang'
          ? c.v === (P[i] && P[i].k)
          : P[i] &&
            P[i + 1] &&
            ((c.a === P[i].k && c.b === P[i + 1].k) || (c.a === P[i + 1].k && c.b === P[i].k))),
    );
  }
  function consAdd(t) {
    ensureIds();
    const P = part.pts,
      n = P.length;
    if (n < 2) return toast('Draw the part first');
    let i = sel;
    if (t === 'ang') {
      if (!(i > 0 && i < n - 1)) return toast('Select a bend point first');
      if (consAt('ang', i)) return toast('That bend is already locked');
      part.cons = [...(part.cons || []), { t: 'ang', v: P[i].k, e: fmt(C.V[i].theta / DEG, 3) }];
      return commit(`Lock bend ${i}`);
    }
    if (i < 0 && n > 2) return toast('Select a point first: the segment ending at it is used');
    const s = i > 0 ? i - 1 : 0;
    if (t === 'len') {
      if (consAt('len', s)) return toast('That length is already locked');
      part.cons = [
        ...(part.cons || []),
        { t: 'len', a: P[s].k, b: P[s + 1].k, e: fmt(C.S[s].len, 3) },
      ];
      return commit(`Lock length ${s}–${s + 1}`);
    }
    const w = V3(P[s + 1].x - P[s].x, P[s + 1].y - P[s].y, P[s + 1].z - P[s].z),
      ax =
        Math.abs(w.x) >= Math.abs(w.y) && Math.abs(w.x) >= Math.abs(w.z)
          ? 'x'
          : Math.abs(w.y) >= Math.abs(w.z)
            ? 'y'
            : 'z';
    part.cons = [...(part.cons || []), { t: 'ax', a: P[s].k, b: P[s + 1].k, ax }];
    consSolve(s);
    commit(`Segment ${s}–${s + 1} along ${ax.toUpperCase()}`);
  }
  let consBusy = false;
  function renderCons() {
    if (consBusy) return;
    consBusy = true;
    try {
      renderCons0();
    } finally {
      consBusy = false;
    }
  }
  function renderCons0() {
    const box = $('#consList');
    if (!box) return;
    const ix = new Map();
    part.pts.forEach((p, i) => ix.set(p.k, i));
    const cs = part.cons || [];
    box.innerHTML = cs.length
      ? cs
          .map((c, j) => {
            let what,
              cur = '';
            if (c.t === 'ang') {
              const i = ix.get(c.v);
              what = `Bend at point ${i}`;
              cur = C.V[i] ? fmt(C.V[i].theta / DEG, 2) + '°' : '';
            } else {
              const a = ix.get(c.a),
                b = ix.get(c.b),
                s = Math.min(a, b);
              what = c.t === 'len' ? `Length ${s}–${s + 1}` : `Segment ${s}–${s + 1} along`;
              cur = c.t === 'len' && C.S[s] ? fmt(C.S[s].len, 2) + ' mm' : '';
            }
            const val =
              c.t === 'ax'
                ? `<select class="ti" data-cax="${j}">${['x', 'y', 'z'].map((a) => `<option value="${a}"${c.ax === a ? ' selected' : ''}>${a.toUpperCase()}</option>`).join('')}</select>`
                : `<input class="ti mono${isFinite(evalExpr(c.e)) ? '' : ' bad'}" data-ce="${j}" value="${esc(c.e)}" aria-label="${esc(what)} value" spellcheck="false">`;
            return `<li><span class="cwh">${esc(what)}<small>${esc(cur)}</small></span>${val}<button class="btn sm" data-cdel="${j}" aria-label="Remove lock" data-tip="Remove lock"><svg class="ic" aria-hidden="true"><use href="#i-x"/></svg></button></li>`;
          })
          .join('')
      : '<li class="hint">No locks yet. Select a point, then lock the segment ending there or its bend.</li>';
    const ps = part.params || [];
    $('#parList').innerHTML = ps
      .map(
        (q, j) =>
          `<div class="prow"><input class="ti mono" data-pn="${j}" value="${esc(q.n)}" aria-label="Parameter name" spellcheck="false"><span>=</span><input class="ti mono" type="number" step="any" data-pv="${j}" value="${fmt(q.v, 4)}" aria-label="${esc(q.n)} value"><button class="btn sm" data-pdel="${j}" aria-label="Remove parameter" data-tip="Remove parameter"><svg class="ic" aria-hidden="true"><use href="#i-x"/></svg></button></div>`,
      )
      .join('');
    $('#consErr').hidden = !consErr;
    $('#consErr').textContent = consErr
      ? `The locks don't agree with each other (off by ${fmt(consErr, 2)}). Remove or change one.`
      : '';
  }
  $('#cLen').onclick = () => consAdd('len');
  $('#cAng').onclick = () => consAdd('ang');
  $('#cAx').onclick = () => consAdd('ax');
  $('#parAdd').onclick = () => {
    const ps = part.params || [];
    let k = 0,
      nm;
    do {
      nm = ['W', 'H', 'D', 'L', 'A', 'B'][k] || 'P' + k;
      k++;
    } while (ps.some((q) => q.n === nm));
    part.params = [...ps, { n: nm, v: 50 }];
    commit(`Parameter ${nm}`);
    renderCons();
  };
  $('#consBox').addEventListener('change', (e) => {
    const t = e.target,
      ps = part.params || [];
    if (t.dataset.ce != null) {
      const c = part.cons[+t.dataset.ce];
      c.e = t.value.trim();
      if (!isFinite(evalExpr(c.e))) {
        toast('Use a number or a parameter formula like W/2');
        renderCons();
        return;
      }
      const ix = part.pts.findIndex((p) => p.k === (c.v || c.a));
      consSolve(Math.max(0, ix));
      commit('Change lock');
      renderCons();
    } else if (t.dataset.cax != null) {
      const c = part.cons[+t.dataset.cax];
      c.ax = t.value;
      const ix = part.pts.findIndex((p) => p.k === c.a);
      consSolve(Math.max(0, ix));
      commit(`Segment along ${c.ax.toUpperCase()}`);
      renderCons();
    } else if (t.dataset.pv != null) {
      const q = ps[+t.dataset.pv],
        v = parseFloat(t.value);
      if (!isFinite(v)) {
        renderCons();
        return;
      }
      q.v = v;
      consSolve(0);
      commit(`${q.n} = ${fmt(v, 3)}`);
      renderCons();
    } else if (t.dataset.pn != null) {
      const q = ps[+t.dataset.pn],
        nm = t.value.trim();
      if (!/^[A-Za-z_]\w{0,11}$/.test(nm) || ps.some((x) => x !== q && x.n === nm)) {
        toast('Names start with a letter, up to 12 letters or digits, no repeats');
        renderCons();
        return;
      }
      const old = q.n,
        re = new RegExp('\\b' + old + '\\b', 'g');
      (part.cons || []).forEach((c) => {
        if (c.e) c.e = c.e.replace(re, nm);
      });
      q.n = nm;
      commit(`Rename ${old} to ${nm}`);
      renderCons();
    }
  });
  $('#consBox').addEventListener('click', (e) => {
    const d = e.target.closest('[data-cdel]'),
      pd = e.target.closest('[data-pdel]');
    if (d) {
      part.cons.splice(+d.dataset.cdel, 1);
      if (!part.cons.length) delete part.cons;
      commit('Remove lock');
      renderCons();
    }
    if (pd) {
      const q = part.params[+pd.dataset.pdel],
        used = (part.cons || []).some((c) => c.e && new RegExp('\\b' + q.n + '\\b').test(c.e));
      if (used) return toast(`${q.n} is used by a lock. Change that lock first.`);
      part.params.splice(+pd.dataset.pdel, 1);
      if (!part.params.length) delete part.params;
      commit(`Remove ${q.n}`);
      renderCons();
    }
  });
  /* a typed length or angle on a locked dimension changes the lock */
  function consEdit(k, i, v) {
    const c = k === 'L' ? consAt('len', i - 1) : consAt('ang', i);
    if (!c) return false;
    if (c.e && !/^[-+]?[\d.]+$/.test(c.e.trim()))
      toast(`This value followed “${c.e}”; it is now a fixed number`);
    c.e = fmt(v, 4);
    consSolve(k === 'L' ? i - 1 : i);
    commit(k === 'L' ? `Length ${i - 1}–${i}: ${fmt(v, 2)}` : `Bend ${i}: ${fmt(v, 2)}°`);
    renderCons();
    return true;
  }

  /* ---------- history ---------- */
  /* every state keeps a short name for the change that made it; History lists them and jumps to any one */
  let curLabel = 'Opened “' + part.name + '”';
  function diffLabel(a, b) {
    if (!a) return 'Edit';
    const P = (x) => x.pts || [];
    if (a.name !== b.name) return `Rename to “${b.name}”`;
    if (a.wireD !== b.wireD) return `Wire Ø${fmt(b.wireD)}`;
    if (a.material !== b.material) return `Material: ${b.material || 'none'}`;
    if (JSON.stringify(a.corr || {}) !== JSON.stringify(b.corr || {})) return 'Bend corrections';
    const pa = P(a),
      pb = P(b),
      fd = () => {
        for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
          const p = pa[i],
            q = pb[i];
          if (!p || !q || p.x !== q.x || p.y !== q.y || p.z !== q.z) return i;
        }
        return 0;
      };
    if (pb.length > pa.length)
      return pb.length - pa.length === 1
        ? `Add point ${fd()}`
        : `Add ${pb.length - pa.length} points`;
    if (pb.length < pa.length)
      return pa.length - pb.length === 1
        ? `Delete point ${fd()}`
        : `Delete ${pa.length - pb.length} points`;
    const mv = [],
      rr = [];
    pa.forEach((p, i) => {
      const q = pb[i];
      if (p.x !== q.x || p.y !== q.y || p.z !== q.z) mv.push(i);
      if (p.r !== q.r) rr.push(i);
    });
    if (mv.length === 1) return `Move point ${mv[0]}`;
    if (mv.length) return `Change ${mv.length} points`;
    if (rr.length === 1) return `R ${fmt(pb[rr[0]].r, 2)} at point ${rr[0]}`;
    if (rr.length) return `Change ${rr.length} radii`;
    return 'Edit';
  }
  function commit(label) {
    ensureIds();
    if (part.cons && part.cons.length) consSolve(sel >= 0 ? sel : 0);
    const s = JSON.stringify(part);
    if (s !== lastSig) {
      let prev = null;
      try {
        prev = JSON.parse(lastSig);
      } catch (e) {}
      hist.push({ s: lastSig, l: curLabel });
      if (hist.length > 300) hist.shift();
      fut = [];
      curLabel = label || diffLabel(prev, part);
      lastSig = s;
    }
    update();
    if (!$('#histPop').hidden) renderHist();
  }
  function stepBack() {
    fut.push({ s: JSON.stringify(part), l: curLabel });
    const x = hist.pop();
    part = JSON.parse(x.s);
    curLabel = x.l;
    lastSig = JSON.stringify(part);
  }
  function stepFwd() {
    hist.push({ s: JSON.stringify(part), l: curLabel });
    const x = fut.pop();
    part = JSON.parse(x.s);
    curLabel = x.l;
    lastSig = JSON.stringify(part);
  }
  function afterJump() {
    sel = Math.min(sel, part.pts.length - 1);
    update();
    if (mode === 'draw') drawPreview();
    if (!$('#histPop').hidden) renderHist();
  }
  function undo() {
    if (!hist.length) return;
    stepBack();
    afterJump();
  }
  function redo() {
    if (!fut.length) return;
    stepFwd();
    afterJump();
  }
  function jumpTo(k) {
    if (k === hist.length) return;
    while (hist.length > k && hist.length) stepBack();
    while (hist.length < k && fut.length) stepFwd();
    afterJump();
  }
  /* a small picture of the part at each step, seen from the current view direction */
  const histPics = new Map();
  function histPic(js) {
    let vk = '';
    try {
      const q = camera.quaternion;
      vk = [q.x, q.y, q.z, q.w].map((v) => v.toFixed(2)).join();
    } catch (e) {}
    const key = vk + '|' + js;
    if (histPics.has(key)) return histPics.get(key);
    let svg = '';
    try {
      const pt = JSON.parse(js).pts || [];
      if (pt.length >= 2) {
        const R = V3(1, 0, 0).applyQuaternion(camera.quaternion),
          U = V3(0, 1, 0).applyQuaternion(camera.quaternion);
        const xy = pt.map((p) => [
            p.x * R.x + p.y * R.y + p.z * R.z,
            p.x * U.x + p.y * U.y + p.z * U.z,
          ]),
          xs = xy.map((a) => a[0]),
          ys = xy.map((a) => a[1]),
          x0 = Math.min(...xs),
          x1 = Math.max(...xs),
          y0 = Math.min(...ys),
          y1 = Math.max(...ys),
          W = 56,
          H = 40,
          pd = 5,
          sc = Math.min(
            (W - 2 * pd) / Math.max(x1 - x0, 1e-6),
            (H - 2 * pd) / Math.max(y1 - y0, 1e-6),
          );
        const ox = (W - (x1 - x0) * sc) / 2,
          oy = (H - (y1 - y0) * sc) / 2,
          P = xy.map(([x, y]) => [
            (ox + (x - x0) * sc).toFixed(1),
            (H - oy - (y - y0) * sc).toFixed(1),
          ]);
        svg = `<svg class="hthumb" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" aria-hidden="true"><polyline points="${P.map((a) => a.join(',')).join(' ')}"/><circle cx="${P[0][0]}" cy="${P[0][1]}" r="1.8"/></svg>`;
      }
    } catch (e) {}
    if (!svg)
      svg =
        '<svg class="hthumb" viewBox="0 0 56 40" width="56" height="40" aria-hidden="true"></svg>';
    if (histPics.size > 800) histPics.clear();
    histPics.set(key, svg);
    return svg;
  }
  function renderHist() {
    const tl = [
        ...hist.map((x) => ({ l: x.l, s: x.s })),
        { l: curLabel, cur: 1, s: JSON.stringify(part) },
        ...fut
          .slice()
          .reverse()
          .map((x) => ({ l: x.l, f: 1, s: x.s })),
      ],
      pop = $('#histPop');
    pop.innerHTML = `<div class="hh">History<small>${hist.length} back · ${fut.length} forward</small></div><ol>${tl.map((x, k) => `<li><button data-hk="${k}" class="${x.cur ? 'cur' : x.f ? 'fut' : ''}" title="${x.cur ? 'Now' : 'Go back to this step'}">${histPic(x.s)}<span>${esc(x.l)}</span></button></li>`).join('')}</ol>`;
    const c = pop.querySelector('.cur');
    if (c) c.scrollIntoView({ block: 'nearest' });
  }
  function histOpen(on) {
    const pop = $('#histPop'),
      b = $('#bHist');
    pop.hidden = !on;
    b.setAttribute('aria-expanded', on);
    b.classList.toggle('on', on);
    if (!on) return;
    renderHist();
    const r = b.getBoundingClientRect();
    pop.style.top = r.bottom + 6 + 'px';
    pop.style.left = Math.max(8, Math.min(innerWidth - 328, r.right - 320)) + 'px';
  }
  $('#bHist').onclick = (e) => {
    e.stopPropagation();
    histOpen($('#histPop').hidden);
  };
  $('#histPop').addEventListener('click', (e) => {
    e.stopPropagation();
    const b = e.target.closest('[data-hk]');
    if (b) jumpTo(+b.dataset.hk);
  });
  document.addEventListener('click', (e) => {
    if (!$('#histPop').hidden && !e.target.closest('#histPop,#bHist')) histOpen(false);
  });

  /* ---------- 3D scene ---------- */
  const vp = $('#vp'),
    host = $('#gl');
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.outputEncoding = THREE.sRGBEncoding;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  host.appendChild(renderer.domElement);
  $('#glmsg').remove();
  const scene = new THREE.Scene(),
    camera = new THREE.PerspectiveCamera(35, 1, 0.1, 50000);
  camera.up.set(0, 0, 1);
  camera.position.set(220, -260, 200);
  const el = renderer.domElement;
  const orbit = new THREE.OrbitControls(camera, el);
  orbit.enableDamping = true;
  orbit.dampingFactor = 0.14;
  if (THREE.RoomEnvironment) {
    try {
      const pm = new THREE.PMREMGenerator(renderer);
      scene.environment = pm.fromScene(new THREE.RoomEnvironment(), 0.04).texture;
    } catch (e) {}
  }
  scene.add(new THREE.HemisphereLight(0xffffff, 0x555555, 0.5));
  const sun = new THREE.DirectionalLight(0xffffff, 0.7);
  sun.position.set(1, -1.5, 2);
  scene.add(sun);
  const G = {
    grid: new THREE.Group(),
    axes: new THREE.Group(),
    wire: new THREE.Group(),
    glyph: new THREE.Group(),
    marks: new THREE.Group(),
    draw: new THREE.Group(),
    prev: new THREE.Group(),
    meas: new THREE.Group(),
    hdl: new THREE.Group(),
  };
  Object.values(G).forEach((g) => scene.add(g));
  const tc = new THREE.TransformControls(camera, el);
  tc.setSize(0.75);
  scene.add(tc);
  const handle = new THREE.Object3D();
  scene.add(handle);
  try {
    const pk = tc._gizmo.picker.translate;
    pk.children.filter((c) => c.name === 'XYZ').forEach((c) => pk.remove(c));
  } catch (e) {}
  const sphere = new THREE.SphereGeometry(1, 16, 12);
  /* Screen-pixel billboard geometries for Design bend nodes (v1.2):
     8px --ink circular dot with 1px --viewport-bg outer keyline;
     active bend adds centered 16x16px square reticle with 2px --ink stroke and 1px --viewport-bg outer keyline. */
  const dotKeyGeo = new THREE.CircleGeometry(5, 32);
  const dotGeo = new THREE.CircleGeometry(4, 32);
  const sqFrameGeo = (o, i) => {
    const pos = [
      -o, o, 0, o, o, 0, o, i, 0, -o, o, 0, o, i, 0, -o, i, 0,
      -o, -i, 0, o, -i, 0, o, -o, 0, -o, -i, 0, o, -o, 0, -o, -o, 0,
      -o, i, 0, -i, i, 0, -i, -i, 0, -o, i, 0, -i, -i, 0, -o, -i, 0,
      i, i, 0, o, i, 0, o, -i, 0, i, i, 0, o, -i, 0, i, -i, 0,
    ];
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    return g;
  };
  const reticleKeyGeo = sqFrameGeo(9, 8);
  const reticleGeo = sqFrameGeo(8, 6);
  const sharedGeos = new Set([sphere, dotKeyGeo, dotGeo, reticleKeyGeo, reticleGeo]);
  const probe = document.createElement('i');
  probe.style.display = 'none';
  document.body.appendChild(probe);
  const css = (v, raw) => {
    probe.style.color = `var(${v})`;
    const c = new THREE.Color(getComputedStyle(probe).color);
    return raw ? c : c.convertSRGBToLinear();
  };
  const cssStr = (v) => {
    probe.style.color = `var(${v})`;
    return getComputedStyle(probe).color;
  };
  let TH = {};
  function theme() {
    TH = {
      vp: css('--viewport-bg', 1),
      vpLin: css('--viewport-bg'),
      gridMinor: css('--viewport-grid-minor'),
      gridMajor: css('--viewport-grid-major'),
      line: css('--line'),
      mute: css('--mute'),
      acc: css('--ink'),
      err: css('--collision'),
      warn: css('--warn-bg'),
      ok: css('--ok'),
      ink: css('--ink'),
      steel: css('--steel'),
      wire: css('--wire-design'),
      panel: css('--panel'),
    };
    scene.background = TH.vp;
    if (typeof updateCubeTheme === 'function') updateCubeTheme();
    if (GHM && GHM.mat && GHM.emat) {
      GHM.mat.color.copy(TH.line);
      GHM.emat.color.copy(TH.mute);
    }
    gridKey = '';
    rebuild3D();
    if (mode === 'draw') drawPreview();
  }
  // Geometry and vertex colors change on edits. Keep the viewport's wire shader alive.
  // Moderate roughness (~0.45) preserves crisp cylindrical shading on shared purple wire (#6B2FA0 light / #C28FF0 dark).
  const wireMaterial = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    metalness: 0.12,
    roughness: 0.45,
    envMapIntensity: 0.35,
  });
  const disposeG = (g) => {
    for (const o of [...g.children]) {
      g.remove(o);
      o.traverse((x) => {
        if (x.geometry && !sharedGeos.has(x.geometry)) x.geometry.dispose();
        if (x.material && x.material !== wireMaterial) x.material.dispose();
      });
    }
  };
  const lineMat = (color, dashed, op = 1) =>
    dashed
      ? new THREE.LineDashedMaterial({
          color,
          dashSize: 1,
          gapSize: 1,
          toneMapped: false,
          transparent: true,
          opacity: op,
          depthTest: false,
        })
      : new THREE.LineBasicMaterial({
          color,
          toneMapped: false,
          transparent: op < 1,
          opacity: op,
          depthTest: false,
        });
  function mkLine(pts, color, dashed, op, dash) {
    const g = new THREE.BufferGeometry().setFromPoints(pts),
      l = new THREE.Line(g, lineMat(color, dashed, op));
    if (dashed) {
      l.material.dashSize = dash;
      l.material.gapSize = dash * 0.7;
      l.computeLineDistances();
    }
    l.renderOrder = 8;
    return l;
  }
  function wpp(p) {
    return (
      (2 * camera.position.distanceTo(p) * Math.tan((camera.fov * DEG) / 2)) /
      Math.max(1, vp.clientHeight)
    );
  }
  const pv = V3();
  function scr(p) {
    pv.copy(p).project(camera);
    return {
      x: ((pv.x + 1) / 2) * vp.clientWidth,
      y: ((1 - pv.y) / 2) * vp.clientHeight,
      ok: pv.z < 1 && pv.z > -1,
    };
  }

  /* tube with per-point colours; consecutive equal points are kept when colour changes so sections switch sharply */
  function tubeGeo(pts, cols, rad, radial = 14) {
    if (!cols) {
      const w = new THREE.Color(1, 1, 1);
      cols = pts.map(() => w);
    }
    const q = [pts[0]],
      qc = [cols[0]];
    for (let i = 1; i < pts.length; i++) {
      if (pts[i].distanceTo(q[q.length - 1]) > 1e-6 || !cols[i].equals(qc[qc.length - 1])) {
        q.push(pts[i]);
        qc.push(cols[i]);
      }
    }
    const n = q.length;
    if (n < 2) return null;
    const T = [];
    const pre = (i) => {
        for (let j = i - 1; j >= 0; j--) if (q[j].distanceTo(q[i]) > 1e-6) return j;
        return -1;
      },
      nxt = (i) => {
        for (let j = i + 1; j < n; j++) if (q[j].distanceTo(q[i]) > 1e-6) return j;
        return -1;
      };
    for (let i = 0; i < n; i++) {
      const a = pre(i),
        b = nxt(i);
      let t;
      if (a < 0 && b < 0) t = V3(1, 0, 0);
      else if (a < 0) t = q[b].clone().sub(q[i]);
      else if (b < 0) t = q[i].clone().sub(q[a]);
      else t = q[b].clone().sub(q[i]).normalize().add(q[i].clone().sub(q[a]).normalize());
      if (t.lengthSq() < 1e-12) t = b >= 0 ? q[b].clone().sub(q[i]) : V3(1, 0, 0);
      T.push(t.normalize());
    }
    const N = [];
    let nr = perp(T[0]);
    N.push(nr.clone());
    for (let i = 1; i < n; i++) {
      const ax = T[i - 1].clone().cross(T[i]),
        s = ax.length();
      if (s > 1e-9)
        nr.applyAxisAngle(ax.divideScalar(s), Math.acos(clamp(T[i - 1].dot(T[i]), -1, 1)));
      nr.addScaledVector(T[i], -nr.dot(T[i])).normalize();
      N.push(nr.clone());
    }
    const pos = [],
      nor = [],
      col = [],
      idx = [];
    for (let i = 0; i < n; i++) {
      const B = T[i].clone().cross(N[i]);
      for (let j = 0; j <= radial; j++) {
        const a = (j / radial) * Math.PI * 2,
          d = N[i].clone().multiplyScalar(Math.cos(a)).addScaledVector(B, Math.sin(a));
        pos.push(q[i].x + d.x * rad, q[i].y + d.y * rad, q[i].z + d.z * rad);
        nor.push(d.x, d.y, d.z);
        col.push(qc[i].r, qc[i].g, qc[i].b);
      }
    }
    for (let i = 0; i < n - 1; i++)
      for (let j = 0; j < radial; j++) {
        const a = i * (radial + 1) + j,
          b = a + radial + 1;
        idx.push(a, b, a + 1, b, b + 1, a + 1);
      }
    for (const [i, sg] of [
      [0, -1],
      [n - 1, 1],
    ]) {
      const c = pos.length / 3,
        B = T[i].clone().cross(N[i]);
      pos.push(q[i].x, q[i].y, q[i].z);
      nor.push(T[i].x * sg, T[i].y * sg, T[i].z * sg);
      col.push(qc[i].r, qc[i].g, qc[i].b);
      for (let j = 0; j <= radial; j++) {
        const a = (j / radial) * Math.PI * 2,
          d = N[i].clone().multiplyScalar(Math.cos(a)).addScaledVector(B, Math.sin(a));
        pos.push(q[i].x + d.x * rad, q[i].y + d.y * rad, q[i].z + d.z * rad);
        nor.push(T[i].x * sg, T[i].y * sg, T[i].z * sg);
        col.push(qc[i].r, qc[i].g, qc[i].b);
      }
      for (let j = 0; j < radial; j++)
        sg < 0 ? idx.push(c, c + 2 + j, c + 1 + j) : idx.push(c, c + 1 + j, c + 2 + j);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setIndex(idx);
    return g;
  }

  function pieces() {
    const { V, segs, n } = C,
      arcs = [],
      str = [];
    for (let i = 1; i < n - 1; i++) {
      const v = V[i];
      if (!(v.theta > EPS)) {
        arcs[i] = null;
        continue;
      }
      const a = segs[i - 1].dir,
        b = segs[i].dir,
        Tin = v.p.clone().addScaledVector(a, -v.t),
        u = b.clone().addScaledVector(a, -a.dot(b));
      if (u.lengthSq() < 1e-12) {
        arcs[i] = null;
        continue;
      }
      u.normalize();
      const c = Tin.clone().addScaledVector(u, v.r),
        K = Math.max(4, Math.ceil(v.theta / (5 * DEG))),
        pts = [];
      for (let k = 0; k <= K; k++) {
        const f = (v.theta * k) / K;
        pts.push(
          c
            .clone()
            .addScaledVector(u, -v.r * Math.cos(f))
            .addScaledVector(a, v.r * Math.sin(f)),
        );
      }
      arcs[i] = { pts, u };
    }
    for (let i = 0; i < n - 1; i++) {
      const s = arcs[i] ? arcs[i].pts[arcs[i].pts.length - 1] : V[i].p,
        e = arcs[i + 1] ? arcs[i + 1].pts[0] : V[i + 1].p;
      str[i] = C.S[i].straight >= 0 ? [s.clone(), e.clone()] : [V[i].p.clone(), V[i + 1].p.clone()];
    }
    return { arcs, str };
  }

  let gridKey = '',
    labelData = [],
    ms = 2;
  function bounds() {
    const b = new THREE.Box3();
    if (C && C.n) C.P.forEach((p) => b.expandByPoint(p));
    else b.set(V3(-50, -50, 0), V3(50, 50, 0));
    return b;
  }
  function rebuildGrid(b) {
    const c = b.getCenter(V3()),
      sz = b.getSize(V3()),
      size = Math.max(200, Math.ceil((Math.max(sz.x, sz.y) * 1.6 + 40) / 100) * 100),
      cx = Math.round(c.x / 50) * 50,
      cy = Math.round(c.y / 50) * 50,
      key = [size, cx, cy].join();
    if (key === gridKey) return;
    gridKey = key;
    disposeG(G.grid);
    disposeG(G.axes);
    const mk = (div, col, op) => {
      const g = new THREE.GridHelper(size, div, col, col);
      g.rotation.x = Math.PI / 2;
      g.position.set(cx, cy, 0);
      g.material.transparent = true;
      g.material.toneMapped = false;
      g.material.opacity = op;
      g.material.depthWrite = false;
      return g;
    };
    G.grid.add(mk(size / 10, TH.gridMinor, 1), mk(size / 50, TH.gridMajor, 1));
    const L = Math.max(20, size * 0.12);
    [
      [1, 0, 0, TH.ink],
      [0, 1, 0, TH.mute],
      [0, 0, 1, TH.line],
    ].forEach(([x, y, z, c]) => {
      const g = new THREE.BufferGeometry().setFromPoints([V3(), V3(x * L, y * L, z * L)]);
      G.axes.add(
        new THREE.Line(
          g,
          new THREE.LineBasicMaterial({
            color: c,
            depthTest: false,
            toneMapped: false,
          }),
        ),
      );
    });
  }

  function rebuild3D() {
    rebuild3D0.apply(this, arguments);
    try {
      drawMsel();
      drawSteps();
    } catch (e) {}
    try {
      insBar();
      drawGhost();
      stripMark();
    } catch (e) {
      console.warn(e);
    }
  }
  function drawSteps() {
    const g =
      G.steps ||
      (G.steps = (() => {
        const x = new THREE.Group();
        scene.add(x);
        return x;
      })());
    disposeG(g);
    if (!C || !C.V || BE) return;
    const st = stepTool();
    if (!st.T) return;
    const Rc = st.T.Rc;
    for (let i = 1; i < C.n - 1; i++) {
      const v = C.V[i];
      if (!(v.theta > EPS)) continue;
      const r = +part.pts[i].r || M.defR;
      if (r > Rc + 0.01) {
        const si = stepInfo(i, r);
        if (!si || si.N < 2 || !C.segs[i - 1] || !C.segs[i]) continue;
        const a = C.segs[i - 1].dir,
          b = C.segs[i].dir,
          n = a.clone().cross(b).normalize(),
          tR = r * Math.tan(v.theta / 2),
          h = r * Math.tan(si.d / 2);
        let q = v.p.clone().addScaledVector(a, -tR + h),
          dir = a.clone();
        const mat = new THREE.MeshBasicMaterial({
            color: TH.acc,
            transparent: true,
            opacity: 0.8,
            toneMapped: false,
          }),
          ds = Math.max(part.wireD * 0.32, wpp(v.p) * 1.6);
        for (let k = 1; k <= si.N; k++) {
          const m = new THREE.Mesh(sphere, mat);
          m.scale.setScalar(ds);
          m.position.copy(q);
          g.add(m);
          if (k < si.N) {
            dir.applyAxisAngle(n, si.d).normalize();
            q.addScaledVector(dir, 2 * h);
          }
        }
      } else if (r < Rc - 0.05) {
        const m = new THREE.Mesh(
          new THREE.TorusGeometry(
            Math.max(part.wireD * 1.6, wpp(v.p) * 9),
            Math.max(part.wireD * 0.12, wpp(v.p) * 0.8),
            8,
            28,
          ),
          new THREE.MeshBasicMaterial({
            color: TH.warn || TH.acc,
            transparent: true,
            opacity: 0.85,
            depthTest: false,
            toneMapped: false,
          }),
        );
        m.position.copy(v.p);
        m.quaternion.copy(camera.quaternion);
        m.renderOrder = 17;
        g.add(m);
      }
    }
  }
  function rebuild3D0() {
    if (!C) return;
    disposeG(G.wire);
    disposeG(G.glyph);
    disposeG(G.marks);
    labelData = [];
    const b = bounds();
    rebuildGrid(b);
    const diag = Math.max(60, b.getSize(V3()).length());
    ms = Math.max(part.wireD * 0.75, diag * 0.007) * (C.n > 40 ? 0.7 : 1);
    const n = C.n;
    if (n >= 2) {
      const { arcs, str } = pieces(),
        path = [],
        cols = [],
        lc = (l) => (l === 'err' ? TH.err : l === 'warn' ? TH.warn : TH.wire);
      const io = insOK();
      for (let i = 0; i < n - 1; i++) {
        const c1 = io && !C.S[i].lvl ? insCol('s' + i) : lc(C.S[i].lvl);
        for (const p of str[i]) {
          path.push(p);
          cols.push(c1);
        }
        if (i + 1 < n - 1 && arcs[i + 1]) {
          const c2 = io && !C.V[i + 1].lvl ? insCol('p' + (i + 1)) : lc(C.V[i + 1].lvl);
          for (const p of arcs[i + 1].pts) {
            path.push(p);
            cols.push(c2);
          }
        }
      }
      const g = tubeGeo(path, cols, part.wireD / 2);
      if (g) G.wire.add(new THREE.Mesh(g, wireMaterial));
      const ln = mkLine(C.P, TH.mute, true, 0.5, Math.max(1.2, diag * 0.01));
      ln.material.depthTest = true;
      ln.renderOrder = 0;
      G.wire.add(ln);
      /* clean-angle glyphs: a right-angle square in the inside corner of every 90° bend */
      for (let i = 1; i < n - 1; i++) {
        const v = C.V[i],
          deg = v.theta / DEG;
        if (!(v.theta > EPS) || !isClean(deg) || Math.abs(deg - 90) > 0.05) continue;
        const s = Math.min(ms * 3.2, C.S[i - 1].len * 0.3, C.S[i].len * 0.3),
          a = C.segs[i - 1].dir.clone().negate(),
          d = C.segs[i].dir;
        G.glyph.add(
          mkLine(
            [
              v.p.clone().addScaledVector(a, s),
              v.p.clone().addScaledVector(a, s).addScaledVector(d, s),
              v.p.clone().addScaledVector(d, s),
            ],
            TH.mute,
            false,
            1,
          ),
        );
      }
      /* labels */
      const many = n > 24,
        act = (i) => sel >= 0 && (i === sel || i === sel - 1);
      C.S.forEach((s, i) => {
        const near = sel >= 0 && i >= sel - 1 && i <= sel;
        if (many && !near) return;
        const lk = consAt('len', i);
        labelData.push({
          p: C.P[i]
            .clone()
            .add(C.P[i + 1])
            .multiplyScalar(0.5),
          t: (lk && !/^[-+]?[\d.]+$/.test(lk.e) ? lk.e + ' = ' : '') + fmt(s.len, 2),
          c: 'lbl ed' + (act(i) ? ' act' : '') + (lk ? ' lk' : ''),
          edit: 'L:' + (i + 1),
          act: act(i) || !!lk,
        });
      });
      for (let i = 1; i < n - 1; i++) {
        const v = C.V[i];
        if (!(v.theta > EPS)) continue;
        const near = sel >= 0 && Math.abs(i - sel) <= 1;
        if (many && !near) continue;
        const deg = v.theta / DEG,
          cl = isClean(deg);
        const off = arcs[i] ? arcs[i].u.clone().multiplyScalar(ms * 4.5) : V3();
        const lk = consAt('ang', i);
        labelData.push({
          p: v.p.clone().add(off),
          t: (cl && Math.abs(deg - 90) < 0.05 ? '⟂ ' : '') + fmt(deg, 1) + '°',
          c: 'lbl ed ' + (cl ? 'ok' : 'bd') + (near ? ' act' : '') + (lk ? ' lk' : ''),
          edit: 'A:' + i,
          act: near || !!lk,
        });
      }
    }
    C.P.forEach((p, i) => {
      const mk = new THREE.Group();
      const baseOrder = i === sel ? 12 : 10;
      const dotKey = new THREE.Mesh(
        dotKeyGeo,
        new THREE.MeshBasicMaterial({
          color: TH.vpLin,
          side: THREE.DoubleSide,
          depthTest: false,
          depthWrite: false,
          toneMapped: false,
        }),
      );
      dotKey.renderOrder = baseOrder;
      mk.add(dotKey);
      const dot = new THREE.Mesh(
        dotGeo,
        new THREE.MeshBasicMaterial({
          color: TH.ink,
          side: THREE.DoubleSide,
          depthTest: false,
          depthWrite: false,
          toneMapped: false,
        }),
      );
      dot.renderOrder = baseOrder + 1;
      mk.add(dot);
      /* active bend node: centered 16x16px square reticle with 2px --ink stroke and 1px --viewport-bg outer keyline */
      if (i === sel) {
        const retKey = new THREE.Mesh(
          reticleKeyGeo,
          new THREE.MeshBasicMaterial({
            color: TH.vpLin,
            side: THREE.DoubleSide,
            depthTest: false,
            depthWrite: false,
            toneMapped: false,
          }),
        );
        retKey.renderOrder = baseOrder + 2;
        mk.add(retKey);
        const reticle = new THREE.Mesh(
          reticleGeo,
          new THREE.MeshBasicMaterial({
            color: TH.ink,
            side: THREE.DoubleSide,
            depthTest: false,
            depthWrite: false,
            toneMapped: false,
          }),
        );
        reticle.renderOrder = baseOrder + 3;
        mk.add(reticle);
      }
      mk.position.copy(p);
      mk.userData.i = i;
      markScale(mk);
      G.marks.add(mk);
      if (n <= 24 || Math.abs(i - sel) <= 1)
        labelData.push({ p, t: String(i), c: 'lbl ix', dx: 15, dy: -15 });
    });
    drawMeasures();
    /* issue markers: one per point or segment, coloured by the worst issue there */
    const spots = new Map(),
      rk = { info: 1, warn: 2, err: 3 };
    C.iss.forEach((x, j) => {
      if (x.lvl === 'info' && (!x.fix || x.fix.opt)) return;
      let key, p;
      if (x.v != null && C.P[x.v]) {
        key = 'v' + x.v;
        p = C.P[x.v];
      } else if (x.s != null && C.P[x.s + 1]) {
        key = 's' + x.s;
        p = C.P[x.s]
          .clone()
          .add(C.P[x.s + 1])
          .multiplyScalar(0.5);
      } else return;
      const o = spots.get(key) || { p, js: [], lvl: 'info', v: key[0] === 'v' };
      o.js.push(j);
      if (rk[x.lvl] > rk[o.lvl]) o.lvl = x.lvl;
      spots.set(key, o);
    });
    spots.forEach((o, key) =>
      labelData.push({
        p: o.p,
        t: '!',
        c: 'lbl isb ' + o.lvl + (issOpen === key ? ' open' : ''),
        iss: o.js,
        key,
        keep: true,
        dx: o.v ? -15 : 0,
        dy: o.v ? -17 : -24,
      }),
    );
    issSpots = spots;
    if (issOpen && !spots.has(issOpen)) issOpen = null;
    buildLabels();
    syncHandle();
    renderIssPop();
  }
  function markScale(only) {
    const f = (m) => {
      const i = m.userData.i,
        k = i === hov ? 1.125 : 1;
      m.scale.setScalar(wpp(m.position) * k);
      m.quaternion.copy(camera.quaternion);
    };
    if (only) f(only);
    else G.marks.children.forEach(f);
  }
  function setHover(i) {
    if (i === hov) return;
    hov = i;
    markScale();
    el.style.cursor = i >= 0 && mode === 'select' ? 'grab' : '';
  }

  const labEl = $('#labels'),
    labelNav = vp.querySelector('.fnav'),
    labelBends = $('#fbb');
  let labDivs = [];
  function buildLabels() {
    labEl.textContent = '';
    labKey = '';
    const ro = rngOK();
    labDivs = labelData.map((d) => {
      const e = document.createElement('div');
      e.className = d.c;
      e.textContent = d.t;
      if (d.edit) {
        e.dataset.edit = d.edit;
        e.title =
          (d.edit[0] === 'L' ? 'Length' : 'Bend angle') +
          ': click to type a new value (Tab goes to the next one)';
        const g = ro && RNG.d[d.edit];
        if (g) {
          const r = document.createElement('small');
          r.className = 'rng' + (g.tight ? ' tight' : '');
          if (
            sel > 0 &&
            (d.edit === 'L:' + sel || d.edit === 'L:' + (sel + 1) || d.edit === 'A:' + sel)
          )
            e.classList.add('rsel');
          r.textContent = rngTxt(g);
          e.appendChild(r);
          e.title = rngSay(d.edit, g) + '\n' + e.title;
        }
      }
      if (d.key) {
        e.dataset.key = d.key;
        e.setAttribute('role', 'button');
        e.tabIndex = 0;
        e.title = C.iss[d.iss[0]].msg;
      }
      labEl.appendChild(e);
      return e;
    });
  }
  let issOpen = null,
    issSpots = new Map();
  const issPop = $('#issPop');
  function renderIssPop() {
    if (!issOpen || !issSpots.has(issOpen)) {
      issPop.hidden = true;
      return;
    }
    const o = issSpots.get(issOpen);
    issPop.innerHTML =
      `<div class="ih"><span>${issOpen[0] === 'v' ? 'Point ' + issOpen.slice(1) : 'Segment ' + issOpen.slice(1) + '–' + (+issOpen.slice(1) + 1)}</span><button class="btn sm" data-ipx="1" aria-label="Close">Close</button></div>` +
      o.js
        .map((j) => {
          const x = C.iss[j];
          return `<div class="it ${x.lvl}"><b>${x.lvl === 'err' ? 'Error' : x.lvl === 'warn' ? 'Warning' : 'Note'}</b> ${esc(x.msg)}${x.rec ? `<p>${esc(x.rec)}</p>` : ''}${x.fix ? `<button class="btn sm pri" data-fix="${j}">${esc(x.fixLbl || 'Fix')}</button>` : ''}</div>`;
        })
        .join('');
    issPop.hidden = false;
    placeIssPop();
  }
  function placeIssPop() {
    if (issPop.hidden || !issOpen) return;
    const o = issSpots.get(issOpen);
    if (!o) return;
    const s = scr(o.p);
    if (!s.ok) {
      issPop.style.visibility = 'hidden';
      return;
    }
    issPop.style.visibility = '';
    const w = vp.clientWidth,
      h = vp.clientHeight,
      pw = issPop.offsetWidth,
      ph = issPop.offsetHeight;
    let x = s.x + 18,
      y = s.y - 20;
    if (x + pw > w - 10) x = s.x - pw - 18;
    x = Math.max(10, x);
    y = Math.max(10, Math.min(h - ph - 10, y));
    issPop.style.transform = `translate(${Math.round(x)}px,${Math.round(y)}px)`;
  }
  function issToggle(key) {
    issOpen = issOpen === key ? null : key;
    labDivs.forEach((e) => {
      if (e.dataset.key) e.classList.toggle('open', e.dataset.key === issOpen);
    });
    renderIssPop();
  }
  labEl.addEventListener('click', (e) => {
    const b = e.target.closest('[data-key]');
    if (!b) return;
    e.stopPropagation();
    issToggle(b.dataset.key);
  });
  labEl.addEventListener('keydown', (e) => {
    const b = e.target.closest('[data-key]');
    if (b && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      issToggle(b.dataset.key);
    }
  });
  issPop.addEventListener('pointerdown', (e) => e.stopPropagation());
  issPop.addEventListener('click', (e) => {
    e.stopPropagation();
    const f = e.target.closest('[data-fix]');
    if (f) {
      fixOne(+f.dataset.fix);
      return;
    }
    if (e.target.closest('[data-ipx]')) issToggle(issOpen);
  });
  /* labels make room for each other and for the point dots: each one tries its own spot first, then nearby spots in rings;
   one that had to move gets a thin leader line back to what it labels. Index numbers that find no room are left out. */
  let labKey = '',
    labLines = null;
  function placeLabels() {
    const w = vp.clientWidth,
      h = vp.clientHeight,
      items = [];
    const canvas = labEl.getBoundingClientRect(),
      navRect = labelNav.getBoundingClientRect(),
      nav = {
        left: navRect.left - canvas.left,
        right: navRect.right - canvas.left,
        top: navRect.top - canvas.top,
        bottom: navRect.bottom - canvas.top,
      },
      bends = labelBends.getBoundingClientRect(),
      edge = 4,
      bottom = bends.height ? Math.min(h, bends.top - canvas.top) : h;
    labelData.forEach((d, i) => {
      const e = labDivs[i];
      if (!e) return;
      if (!showLabels && !d.act && !d.keep) {
        e.style.display = 'none';
        return;
      }
      const s = scr(d.p);
      if (!s.ok) {
        e.style.display = 'none';
        return;
      }
      if (e.style.display === 'none') {
        e.style.display = '';
        e._w = 0;
      }
      const readout = d.edit || e.classList.contains('ms');
      if (readout || !e._w) {
        e._w = e.offsetWidth || 20;
        e._h = e.offsetHeight || 14;
      }
      items.push({ d, e, readout, ax: s.x + (d.dx || 0), ay: s.y + (d.dy || 0) });
    });
    const dots = [];
    if (C && C.P)
      for (let i = 0; i < C.P.length; i++) {
        const s = scr(C.P[i]);
        if (s.ok) dots.push(s);
      }
    const key =
      items.map((t) => [t.ax | 0, t.ay | 0, t.e._w, t.e._h].join(',')).join(';') +
      '|' +
      dots.map((s) => (s.x | 0) + ',' + (s.y | 0)).join(';') +
      '|' +
      [w, h, bottom, nav.left, nav.right, nav.top, nav.bottom].join(',') +
      '|' +
      (edit ? edit.k + edit.i : '');
    if (key === labKey) return;
    labKey = key;
    const pri = (t) =>
      t.d.keep
        ? 0
        : t.d.act
          ? 1
          : t.e.classList.contains('ix')
            ? 4
            : t.d.edit && t.d.edit[0] === 'A'
              ? 2
              : 3;
    items.sort((a, b) => pri(a) - pri(b));
    const placed = [],
      pad = 2,
      hit = (x, y, W, H) => {
        const x0 = x - W / 2 - pad,
          x1 = x + W / 2 + pad,
          y0 = y - H / 2 - pad,
          y1 = y + H / 2 + pad;
        for (const r of placed) if (x0 < r[2] && x1 > r[0] && y0 < r[3] && y1 > r[1]) return true;
        for (const s of dots) {
          const cx = Math.max(x0, Math.min(s.x, x1)),
            cy = Math.max(y0, Math.min(s.y, y1));
          if ((cx - s.x) ** 2 + (cy - s.y) ** 2 < 81) return true;
        }
        return false;
      },
      ring = [[0, 0]];
    for (const r of [14, 24, 36, 50, 66, 84])
      for (let k = 0; k < 8; k++) {
        const a = (k * Math.PI) / 4 + (r === 24 || r === 50 ? Math.PI / 8 : 0);
        ring.push([Math.cos(a) * r, Math.sin(a) * r]);
      }
    const lines = [];
    for (const t of items) {
      const W = t.e._w,
        H = t.e._h,
        ix = t.e.classList.contains('ix');
      // Keep anchors that are well outside the view offscreen when panning or zooming.
      if (t.readout && (t.ax < -W || t.ax > w + W || t.ay < -H || t.ay > h + H)) {
        t.e.style.visibility = 'hidden';
        continue;
      }
      const candidate = (ox, oy) => {
        let x = t.ax + ox,
          y = t.ay + oy;
        if (t.readout) {
          x = clamp(x, edge + W / 2, w - edge - W / 2);
          y = clamp(y, edge + H / 2, bottom - edge - H / 2);
          if (
            navRect.height &&
            x + W / 2 + edge > nav.left &&
            x - W / 2 - edge < nav.right &&
            y + H / 2 + edge > nav.top &&
            y - H / 2 - edge < nav.bottom
          ) {
            y = nav.top - edge - H / 2;
          }
        }
        return [x, y];
      };
      let best = null;
      if (t.d.keep && !t.d.edit) {
        best = candidate(0, 0);
      } else
        for (const [ox, oy] of ix ? ring.slice(0, 17) : ring) {
          const pos = candidate(ox, oy);
          if (!hit(...pos, W, H)) {
            best = pos;
            break;
          }
        }
      if (!best) {
        if (ix) {
          t.e.style.visibility = 'hidden';
          continue;
        }
        /* nowhere free: the spot that covers the least (issue badges count most, then dots) */
        let bs = Infinity;
        for (const [ox, oy] of ring) {
          const [x, y] = candidate(ox, oy),
            x0 = x - W / 2,
            x1 = x + W / 2,
            y0 = y - H / 2,
            y1 = y + H / 2;
          let sc = Math.hypot(x - t.ax, y - t.ay) * 0.5;
          for (const r of placed) {
            const ow = Math.min(x1, r[2]) - Math.max(x0, r[0]),
              oh = Math.min(y1, r[3]) - Math.max(y0, r[1]);
            if (ow > 0 && oh > 0) sc += ow * oh * (r[4] ? 4 : 1);
          }
          for (const d of dots) {
            const cx = Math.max(x0, Math.min(d.x, x1)),
              cy = Math.max(y0, Math.min(d.y, y1));
            if ((cx - d.x) ** 2 + (cy - d.y) ** 2 < 81) sc += 150;
          }
          if (sc < bs) {
            bs = sc;
            best = [x, y];
          }
        }
      }
      t.e.style.visibility = '';
      const [x, y] = best,
        moved = !ix && Math.hypot(x - t.ax, y - t.ay) > 15;
      placed.push([x - W / 2, y - H / 2, x + W / 2, y + H / 2, t.d.keep ? 1 : 0]);
      t.e.style.transform = `translate(${Math.round(x)}px,${Math.round(y)}px) translate(-50%,-50%)`;
      t.e.classList.toggle('moved', moved);
      if (moved) {
        const ex = Math.max(x - W / 2, Math.min(t.ax, x + W / 2)),
          ey = Math.max(y - H / 2, Math.min(t.ay, y + H / 2));
        lines.push(
          `<line x1="${t.ax.toFixed(1)}" y1="${t.ay.toFixed(1)}" x2="${ex.toFixed(1)}" y2="${ey.toFixed(1)}"/><circle cx="${t.ax.toFixed(1)}" cy="${t.ay.toFixed(1)}" r="1.6"/>`,
        );
      }
    }
    if (!labLines) {
      labLines = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      labLines.setAttribute('class', 'lablines');
      labLines.setAttribute('aria-hidden', 'true');
      labEl.parentNode.insertBefore(labLines, labEl);
    }
    labLines.innerHTML = lines.join('');
  }
  function syncHandle() {
    if (typeof msel !== 'undefined' && msel.size > 1) {
      tc.detach();
      return;
    }
    if (sel >= 0 && sel < part.pts.length && mode === 'select' && !pdrag && !BE) {
      const p = part.pts[sel];
      if (!tc.dragging) handle.position.set(p.x, p.y, p.z);
      if (tc.object !== handle) tc.attach(handle);
    } else if (tc.object && !tc.dragging) tc.detach();
    tc.setTranslationSnap(snap > 0 ? snap : null);
  }

  /* ---------- ViewCube ---------- */
  const cube = {
    scene: new THREE.Scene(),
    cam: new THREE.PerspectiveCamera(30, 1, 0.1, 20),
    S: 96,
    m: 10,
  };
  const CUBEFACES = ['RIGHT', 'LEFT', 'TOP', 'BOTTOM', 'FRONT', 'BACK'];
  function drawCubeFace(canvas, label, hovered) {
    const g = canvas.getContext('2d');
    g.fillStyle = cssStr('--bg');
    g.fillRect(0, 0, 128, 128);
    g.strokeStyle = hovered ? cssStr('--ink') : cssStr('--rule');
    g.lineWidth = hovered ? 10 : 4;
    const inset = hovered ? 5 : 2;
    g.strokeRect(inset, inset, 128 - inset * 2, 128 - inset * 2);
    g.fillStyle = cssStr('--ink');
    g.font = `${hovered ? '600' : '500'} 22px "Inter","Helvetica Neue","IBM Plex Sans",system-ui,sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(label, 64, 66);
  }
  const cubeCanvases = CUBEFACES.map(() => {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    return c;
  });
  const cubeMats = CUBEFACES.map((t, idx) => {
    const c = cubeCanvases[idx];
    drawCubeFace(c, t, false);
    const tx = new THREE.CanvasTexture(c);
    tx.encoding = THREE.sRGBEncoding;
    tx.anisotropy = 4;
    return new THREE.MeshBasicMaterial({ map: tx, toneMapped: false });
  });
  const cubeEdgeMat = new THREE.LineBasicMaterial({ color: 0x000000, toneMapped: false });
  function updateCubeTheme() {
    CUBEFACES.forEach((t, idx) => {
      drawCubeFace(cubeCanvases[idx], t, idx === cubeHov);
      cubeMats[idx].map.needsUpdate = true;
    });
    if (TH.ink) cubeEdgeMat.color.copy(TH.ink);
  }
  const cubeGeo = new THREE.BoxGeometry(2, 2, 2),
    cubeMesh = new THREE.Mesh(cubeGeo, cubeMats);
  cubeMesh.rotation.x = Math.PI / 2;
  cubeMesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(cubeGeo), cubeEdgeMat));
  cube.scene.add(cubeMesh);
  const cubeRect = () => ({ x: vp.clientWidth - cube.S - cube.m, y: cube.m });
  function cubePick(mx, my) {
    const r = cubeRect();
    if (mx < r.x || mx > r.x + cube.S || my < r.y || my > r.y + cube.S) return null;
    const nd = new THREE.Vector2(((mx - r.x) / cube.S) * 2 - 1, -(((my - r.y) / cube.S) * 2 - 1));
    const rc = new THREE.Raycaster();
    rc.setFromCamera(nd, cube.cam);
    const h = rc.intersectObject(cubeMesh, false)[0];
    if (!h) return { miss: true };
    const p = h.point,
      d = V3(...['x', 'y', 'z'].map((k) => (Math.abs(p[k]) > 0.62 ? Math.sign(p[k]) : 0)));
    return { dir: d.normalize(), face: h.face.materialIndex };
  }
  let cubeHov = -1;
  function cubeHover(f) {
    if (f === cubeHov) return;
    const prev = cubeHov;
    cubeHov = f;
    if (prev >= 0 && prev < CUBEFACES.length) {
      drawCubeFace(cubeCanvases[prev], CUBEFACES[prev], false);
      cubeMats[prev].map.needsUpdate = true;
    }
    if (f >= 0 && f < CUBEFACES.length) {
      drawCubeFace(cubeCanvases[f], CUBEFACES[f], true);
      cubeMats[f].map.needsUpdate = true;
    }
  }

  /* ---------- camera ---------- */
  let anim = null;
  function fitDist(b) {
    const r = Math.max(30, b.getSize(V3()).length() / 2);
    return ((r / Math.sin((camera.fov * DEG) / 2)) * 1.05) / Math.min(1, camera.aspect);
  }
  function goView(dir, doFit, instant) {
    dir = (dir || camera.position.clone().sub(orbit.target)).clone().normalize();
    if (Math.abs(dir.z) > 0.9999) {
      dir.y = -0.0005;
      dir.normalize();
    }
    const b = bounds(),
      to = {
        t: doFit ? b.getCenter(V3()) : orbit.target.clone(),
        d: dir,
        dist: doFit ? fitDist(b) : camera.position.distanceTo(orbit.target),
      };
    const from = {
      t: orbit.target.clone(),
      d: camera.position.clone().sub(orbit.target).normalize(),
      dist: camera.position.distanceTo(orbit.target),
    };
    if (instant || reduced) {
      applyView(from, to, 1);
    } else anim = { from, to, t0: performance.now(), dur: 380 };
  }
  function applyView(f, t, k) {
    const e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
    let d = f.d.clone().lerp(t.d, e);
    if (d.lengthSq() < 1e-6) d = t.d.clone();
    d.normalize();
    const tg = f.t.clone().lerp(t.t, e),
      dist = f.dist + (t.dist - f.dist) * e;
    orbit.target.copy(tg);
    camera.position.copy(tg).addScaledVector(d, dist);
    camera.near = dist / 200;
    camera.far = dist * 200;
    camera.updateProjectionMatrix();
  }
  const fit = (dir) => goView(dir, true);
  const HOME = V3(1, -1.1, 1.3).normalize();

  let sized = false;
  new ResizeObserver(() => {
    const w = vp.clientWidth,
      h = vp.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    try {
      camOffset();
    } catch (e) {}
    if (!sized) {
      sized = true;
      goView(HOME, true, true);
    }
  }).observe(vp);
  /* back in Design after Program/Control: the canvas was hidden, so size it again and draw at once; if the browser dropped
   the WebGL context meanwhile (GPU memory, many 3D views), restore it and rebuild the scene */
  renderer.domElement.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    console.warn('Design 3D: WebGL context lost');
  });
  renderer.domElement.addEventListener('webglcontextrestored', () => {
    try {
      rebuild3D();
    } catch (e) {}
  });
  function wake3D() {
    const w = vp.clientWidth,
      h = vp.clientHeight;
    if (!w || !h) return;
    try {
      const gl = renderer.getContext();
      if (gl && gl.isContextLost && gl.isContextLost()) renderer.forceContextRestore();
    } catch (e) {}
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    try {
      camOffset();
    } catch (e) {}
    try {
      frame3D();
    } catch (e) {}
  }
  {
    let wasAway = false;
    new MutationObserver(() => {
      const away =
        document.body.classList.contains('ws-control') ||
        document.body.classList.contains('ws-program');
      if (wasAway && !away) {
        wake3D();
        requestAnimationFrame(wake3D);
      }
      wasAway = away;
    }).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  }
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) requestAnimationFrame(wake3D);
  });
  let loopErr = 0;
  function loop() {
    requestAnimationFrame(loop);
    if (
      document.body.classList.contains('ws-control') ||
      document.body.classList.contains('ws-program')
    )
      return;
    try {
      frame3D();
    } catch (e) {
      if (loopErr++ < 3) console.error('Design 3D frame', e);
    }
  }
  function frame3D() {
    if (anim) {
      const k = Math.min(1, (performance.now() - anim.t0) / anim.dur);
      applyView(anim.from, anim.to, k);
      if (k >= 1) anim = null;
    }
    /* zoom and pan limits: the part always stays in view (at most 2.5× the fit distance, target kept on the part) */
    if (!anim) {
      const b = bounds(),
        c = b.getCenter(V3()),
        R = Math.max(30, b.getSize(V3()).length() / 2);
      orbit.maxDistance = fitDist(b) * 2.5;
      orbit.minDistance = Math.max(2, part.wireD * 4);
      const d = orbit.target.clone().sub(c),
        L = d.length();
      if (L > R * 1.1) {
        const s = d.multiplyScalar((R * 1.1 - L) / L);
        orbit.target.add(s);
        camera.position.add(s);
      }
    }
    orbit.update();
    markScale();
    const w = vp.clientWidth,
      h = vp.clientHeight;
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, w, h);
    renderer.autoClear = true;
    renderer.render(scene, camera);
    const off = camera.position.clone().sub(orbit.target).normalize().multiplyScalar(5.4);
    cube.cam.position.copy(off);
    cube.cam.up.copy(camera.up);
    cube.cam.lookAt(0, 0, 0);
    const r = cubeRect();
    renderer.autoClear = false;
    renderer.clearDepth();
    renderer.setScissorTest(true);
    renderer.setScissor(r.x, h - r.y - cube.S, cube.S, cube.S);
    renderer.setViewport(r.x, h - r.y - cube.S, cube.S, cube.S);
    renderer.render(cube.scene, cube.cam);
    renderer.setScissorTest(false);
    renderer.autoClear = true;
    placeLabels();
    placeDims();
    placeTriad();
    placeIssPop();
    placeFixChip();
  }

  /* ---------- sketch helpers ---------- */
  const ray = new THREE.Raycaster(),
    mouse = new THREE.Vector2();
  const evXY = (e) => {
    const r = el.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };
  const setMouse = (e) => {
    const r = el.getBoundingClientRect();
    mouse.set(((e.clientX - r.left) / r.width) * 2 - 1, (-(e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(mouse, camera);
  };
  function planeInfo(k) {
    if (k == null) {
      const v = camera.position.clone().sub(orbit.target),
        a = [Math.abs(v.x), Math.abs(v.y), Math.abs(v.z)];
      k = a.indexOf(Math.max(...a));
    }
    const ip = [0, 1, 2].filter((j) => j !== k);
    return {
      k,
      n: AX[k].clone(),
      u: AX[ip[0]].clone(),
      w: AX[ip[1]].clone(),
      name: ['YZ', 'XZ', 'XY'][k],
    };
  }
  function nearPt(mx, my, ex, tol = 14) {
    let b = -1,
      bd = tol;
    part.pts.forEach((q, i) => {
      if (ex.includes(i)) return;
      const s = scr(V3(q.x, q.y, q.z));
      const d = Math.hypot(s.x - mx, s.y - my);
      if (s.ok && d < bd) {
        bd = d;
        b = i;
      }
    });
    return b;
  }
  const refDir = (prev, P) => {
    if (prev) {
      const r = prev.clone().addScaledVector(P.n, -prev.dot(P.n));
      if (r.length() > 0.2) return r.normalize();
    }
    return P.u.clone();
  };
  /* Fusion-style inference: point snap → angle/axis snap → alignment guides → grid */
  function sketchSnap(ev, a, prev, P, ex, through) {
    const out = { p: null, tag: '', clean: false, guides: [], pi: -1 },
      [mx, my] = evXY(ev);
    const pi = nearPt(mx, my, ex);
    if (pi >= 0) {
      out.p = P3(pi);
      out.pi = pi;
      out.tag = `On point ${pi}`;
      out.clean = true;
      return out;
    }
    setMouse(ev);
    const pl = new THREE.Plane().setFromNormalAndCoplanarPoint(P.n, through || a || V3()),
      hit = V3();
    if (!ray.ray.intersectPlane(pl, hit)) return null;
    const grid = (p) => {
      if (snap > 0)
        for (const ax of [P.u, P.w]) {
          const c = p.dot(ax);
          p.addScaledVector(ax, Math.round(c / snap) * snap - c);
        }
      return p;
    };
    const align = (p) => {
      const tol = wpp(p) * 8;
      for (const ax of [P.u, P.w]) {
        let bq = null,
          bd = tol;
        part.pts.forEach((q, i) => {
          if (ex.includes(i) || (!a && false)) return;
          const d = Math.abs(P3(i).sub(p).dot(ax));
          if (d < bd) {
            bd = d;
            bq = i;
          }
        });
        if (bq != null) {
          const q = P3(bq);
          p.addScaledVector(ax, q.clone().sub(p).dot(ax));
          out.guides.push(bq);
        }
      }
      return p;
    };
    if (!a) {
      out.p = align(grid(hit));
      if (out.guides.length) out.tag = 'Aligned';
      return out;
    }
    const v = hit.clone().sub(a);
    v.addScaledVector(P.n, -v.dot(P.n));
    if (v.length() < 1e-9) {
      out.p = a.clone();
      return out;
    }
    const roundL = (L) => (snap > 0 ? Math.max(snap, Math.round(L / snap) * snap) : L);
    if (ev.shiftKey) {
      const best = Math.abs(v.dot(P.u)) >= Math.abs(v.dot(P.w)) ? P.u : P.w,
        s = Math.sign(v.dot(best)) || 1;
      out.p = a.clone().addScaledVector(best, s * roundL(Math.abs(v.dot(best))));
      out.tag = 'Locked ∥ ' + axName(best);
      out.clean = true;
      return out;
    }
    const ref = prev ? refDir(prev, P) : null,
      cands = [];
    if (ref)
      for (let k = 0; k < 8; k++)
        cands.push({
          c: ref.clone().applyAxisAngle(P.n, (k * Math.PI) / 4),
          ang: Math.min(k, 8 - k) * 45,
        });
    for (const ax of [P.u, P.w])
      for (const s of [1, -1]) cands.push({ c: ax.clone().multiplyScalar(s), ang: null });
    const vn = v.clone().normalize(),
      tol = Math.max(3, Math.min(6, (40 * wpp(a)) / v.length() / DEG)) * DEG;
    let best = null,
      bd = tol;
    for (const c of cands) {
      const d = Math.acos(clamp(vn.dot(c.c), -1, 1));
      if (d < bd - 1e-6 || (best && Math.abs(d - bd) < 1e-6 && best.ang == null)) {
        bd = d;
        best = c;
      }
    }
    if (best) {
      const L0 = v.dot(best.c);
      out.p = a.clone().addScaledVector(best.c, roundL(L0));
      const axn = axName(best.c);
      out.tag =
        best.ang != null
          ? (best.ang === 0
              ? 'Straight on'
              : best.ang === 90
                ? '⟂ 90° bend'
                : best.ang + '° bend') + (axn ? ' · ∥ ' + axn : '')
          : '∥ ' + axn;
      out.clean = true;
      return out;
    }
    out.p = align(grid(hit));
    if (out.guides.length) out.tag = 'Aligned with point ' + out.guides.join(', ');
    return out;
  }

  /* ---------- line tool (draw mode) ---------- */
  let DS = null,
    lastEvt = null,
    drawFrom = 'end',
    placed = 0,
    lockL = null,
    lockA = null;
  const dimL = $('#dimL'),
    dimA = $('#dimA'),
    dimTag = $('#dimTag'),
    hud = $('#hud');
  const anchorIdx = () => (part.pts.length ? (drawFrom === 'start' ? 0 : part.pts.length - 1) : -1);
  function prevDirAt(i, j) {
    /* direction arriving at point i from point j */ if (i < 0 || j < 0 || j >= part.pts.length)
      return null;
    const d = P3(i).sub(P3(j));
    return d.length() > 1e-9 ? d.normalize() : null;
  }
  const drawPrev = () => {
    const n = part.pts.length;
    if (n < 2) return null;
    return drawFrom === 'start' ? prevDirAt(0, 1) : prevDirAt(n - 1, n - 2);
  };
  function drawPreview(e) {
    if (e) lastEvt = { clientX: e.clientX, clientY: e.clientY, shiftKey: e.shiftKey };
    disposeG(G.prev);
    DS = null;
    try {
      reachStart();
    } catch (er) {}
    const ai = anchorIdx(),
      a = ai >= 0 ? P3(ai) : null;
    hoverK = null;
    triadSync(a);
    if (mode !== 'draw') return;
    if (a && planeK == null) {
      hoverK = lastEvt ? triadHit(lastEvt) : null;
      triadSync(a);
      if (hoverK == null) {
        planeGrid(null);
        showPrevStatic();
        hudIdle();
        return;
      }
    } else if (a && lastEvt) {
      hoverK = triadHit(lastEvt, true);
      triadSync(a);
    }
    const P = planeInfo(a ? (hoverK != null ? hoverK : planeK) : 2),
      prev = drawPrev();
    planeGrid(a, planeInfo(planeK != null ? planeK : P.k));
    let r;
    if (lastEvt) r = sketchSnap(lastEvt, a, prev, P, ai >= 0 ? [ai] : [], a);
    if (!r) {
      if (!a) return showPrevStatic(null);
      r = {
        p: a.clone().addScaledVector(prev || P.u, 30),
        tag: '',
        clean: false,
        guides: [],
        pi: -1,
      };
    }
    if (!a) {
      DS = { p: r.p, pi: r.pi };
      previewVis(null, null, r, P);
      return;
    }
    const ref = refDir(prev, P);
    let v = r.p.clone().sub(a),
      L = v.length(),
      d = L > 1e-9 ? v.clone().divideScalar(L) : ref.clone();
    if (lockA != null) {
      const s = Math.sign(P.n.dot(ref.clone().cross(d))) || 1;
      d = ref.clone().applyAxisAngle(P.n, s * lockA * DEG);
      if (lockL == null) {
        L = Math.max(snap || 0.1, v.dot(d));
        if (snap > 0) L = Math.round(L / snap) * snap;
      }
    }
    if (lockL != null) L = lockL;
    if (lockA != null || lockL != null) {
      r.p = a.clone().addScaledVector(d, L);
      r.pi = -1;
      r.guides = [];
      r.tag = [lockL != null ? 'Length locked' : '', lockA != null ? 'angle locked' : '']
        .filter(Boolean)
        .join(', ');
      r.clean = true;
    }
    if (lockA == null && lockL == null && r.pi < 0 && !(lastEvt && lastEvt.altKey)) {
      const g = sketchGuides(a, r.p, P);
      if (g) {
        r.p = g.p;
        r.tag = [r.tag, g.tag].filter(Boolean).join(', ');
        r.segG = g.seg;
        r.mirG = g.mir;
        r.clean = true;
      }
    }
    L = r.p.distanceTo(a);
    if (L > 1e-9) d = r.p.clone().sub(a).divideScalar(L);
    const bend = prev
      ? Math.acos(clamp(prev.dot(d), -1, 1)) / DEG
      : (Math.atan2(d.dot(P.w), d.dot(P.u)) / DEG + 360) % 360;
    DS = {
      a,
      p: r.p,
      d,
      L,
      bend,
      prev,
      pi: r.pi,
      clean: isClean(bend) || (!prev && bend % 45 < 0.05),
    };
    previewVis(a, prev, r, P);
  }
  /* drawing guides: parallel or square to an earlier straight (in the drawing plane), the same length as one, or the
   mirror image of a point about the part's middle plane. Within 3° / 2 % / 10 px; hold Alt to draw freely. */
  function sketchGuides(a, p, P) {
    const n = part.pts.length;
    if (n < 2) return null;
    let v = p.clone().sub(a),
      L = v.length();
    if (L < 1e-6) return null;
    let d = v.clone().divideScalar(L),
      tag = [],
      seg = [],
      mir = null,
      ok = false;
    const tol = 3 * DEG;
    let bestA = tol,
      dirS = null,
      ti = -1,
      kind = '';
    for (let i = 0; i < n - 1; i++) {
      const s0 = P3(i),
        s1 = P3(i + 1),
        u = s1.clone().sub(s0);
      if (u.length() < 1e-6) continue;
      u.normalize();
      const pu = u.clone().addScaledVector(P.n, -u.dot(P.n));
      if (pu.length() < 0.5) continue;
      pu.normalize();
      for (const [cand, k] of [
        [pu, 'parallel'],
        [pu.clone().negate(), 'parallel'],
        [P.n.clone().cross(pu).normalize(), 'square'],
        [pu.clone().cross(P.n).normalize(), 'square'],
      ]) {
        const ang = Math.acos(clamp(cand.dot(d), -1, 1));
        if (ang < bestA) {
          bestA = ang;
          dirS = cand;
          ti = i;
          kind = k;
        }
      }
    }
    if (dirS) {
      d = dirS;
      L = v.dot(d);
      seg.push(ti);
      tag.push(`${kind} to ${ti}–${ti + 1}`);
      ok = true;
    }
    let bestL = Infinity,
      li = -1;
    for (let i = 0; i < n - 1; i++) {
      const Li = P3(i).distanceTo(P3(i + 1)),
        dl = Math.abs(Li - L);
      if (dl < Math.max(0.6, L * 0.02) && dl < bestL) {
        bestL = dl;
        li = i;
      }
    }
    if (li >= 0) {
      L = P3(li).distanceTo(P3(li + 1));
      if (!seg.includes(li)) seg.push(li);
      tag.push(`same length as ${li}–${li + 1}`);
      ok = true;
    }
    let q = a.clone().addScaledVector(d, L);
    const bb = new THREE.Box3();
    for (let i = 0; i < n; i++) bb.expandByPoint(P3(i));
    const c = bb.getCenter(V3()),
      px = wpp(q) * 10;
    for (let i = 0; i < n && !mir; i++)
      for (const k of ['x', 'y', 'z']) {
        const m = P3(i);
        m[k] = 2 * c[k] - m[k];
        if (m.distanceTo(q) < px && m.distanceTo(P3(i)) > 1) {
          q = m;
          mir = P3(i);
          tag.push(`mirror of point ${i}`);
          ok = true;
          break;
        }
      }
    return ok ? { p: V3(rnd(q.x), rnd(q.y), rnd(q.z)), tag: tag.join(', '), seg, mir } : null;
  }
  function showPrevStatic() {
    dimL.classList.remove('on');
    dimA.classList.remove('on');
    dimTag.style.display = 'none';
  }
  function previewVis(a, prev, r, P) {
    const p = r.p,
      s = wpp(p),
      col = TH.acc;
    const gh = new THREE.Mesh(
      sphere,
      new THREE.MeshBasicMaterial({
        color: r.pi >= 0 ? TH.acc : col,
        transparent: true,
        opacity: 0.85,
        depthTest: false,
        toneMapped: false,
      }),
    );
    gh.position.copy(p);
    gh.scale.setScalar(s * 4);
    gh.renderOrder = 9;
    G.prev.add(gh);
    r.guides.forEach((i) => G.prev.add(mkLine([P3(i), p.clone()], TH.acc, true, 0.9, s * 6)));
    (r.segG || []).forEach((i) => {
      const l = mkLine([P3(i), P3(i + 1)], TH.acc, false, 0.9);
      l.renderOrder = 8;
      G.prev.add(l);
    });
    if (r.mirG) G.prev.add(mkLine([r.mirG.clone(), p.clone()], TH.acc, true, 0.9, s * 6));
    if (a) {
      G.prev.add(mkLine([a, p.clone()], col, false, 1));
      const rr = clamp(DS.L * 0.3, s * 22, s * 70),
        ref = prev ? prev.clone() : P.u.clone(),
        gc = DS.clean ? TH.acc : TH.mute;
      G.prev.add(mkLine([a, a.clone().addScaledVector(ref, rr * 1.35)], TH.mute, true, 0.9, s * 5));
      if (DS.L > 1e-6) {
        const ang = Math.acos(clamp(ref.dot(DS.d), -1, 1));
        let ax = ref.clone().cross(DS.d);
        if (ax.length() > 1e-9 && ang > EPS) {
          ax.normalize();
          if (Math.abs(ang / DEG - 90) < 0.05) {
            const q = s * 12;
            G.prev.add(
              mkLine(
                [
                  a.clone().addScaledVector(ref, q),
                  a.clone().addScaledVector(ref, q).addScaledVector(DS.d, q),
                  a.clone().addScaledVector(DS.d, q),
                ],
                gc,
                false,
                1,
              ),
            );
          }
          const arc = [];
          for (let k = 0; k <= 32; k++)
            arc.push(a.clone().addScaledVector(ref.clone().applyAxisAngle(ax, (ang * k) / 32), rr));
          G.prev.add(mkLine(arc, gc, false, 1));
          DS.arcPos = a.clone().addScaledVector(ref.clone().applyAxisAngle(ax, ang / 2), rr * 1.3);
        } else DS.arcPos = a.clone().addScaledVector(ref, rr * 1.3);
      }
    }
    const hv = a ? `<b>${fmt(DS.L, 2)} mm</b> · bend <b>${fmt(DS.bend, 1)}°</b> · ` : 'Start at ';
    hud.innerHTML =
      (planeK != null && hoverK != null && hoverK !== planeK
        ? `<b style="color:var(--acc)">Click to switch to ${P.name}</b> · `
        : '') +
      `${hv}<b>${fmt(p.x)}, ${fmt(p.y)}, ${fmt(p.z)}</b> · plane ${P.name}${r.tag ? ' · ' + esc(r.tag) : ''}`;
    dimTag.textContent = r.tag || '';
    dimTag.style.background =
      r.pi >= 0 || (!DS.prev && !a) ? 'var(--acc)' : DS && DS.clean ? 'var(--acc)' : 'var(--mute)';
  }
  function placeDims() {
    const on = mode === 'draw' && DS && DS.a && DS.L > 1e-6;
    dimL.classList.toggle('on', !!on);
    dimA.classList.toggle('on', !!(on && DS.arcPos));
    if (DS && DS.p && dimTag.textContent) {
      const s = scr(DS.p);
      dimTag.style.display = s.ok ? 'block' : 'none';
      dimTag.style.transform = `translate(${s.x + 16}px,${s.y + 14}px)`;
    } else dimTag.style.display = 'none';
    if (!on) return;
    const sa = scr(DS.a),
      sp = scr(DS.p),
      m = { x: (sa.x + sp.x) / 2, y: (sa.y + sp.y) / 2 };
    let dx = sp.x - sa.x,
      dy = sp.y - sa.y;
    const dl = Math.hypot(dx, dy) || 1;
    dx /= dl;
    dy /= dl;
    let nx = -dy,
      ny = dx;
    if (ny > 0) {
      nx = -nx;
      ny = -ny;
    }
    const lx = m.x + nx * 30,
      ly = m.y + ny * 30;
    dimL.style.transform = `translate(${lx - 44}px,${ly - 16}px)`;
    if (DS.arcPos) {
      const q = scr(DS.arcPos);
      let ax = q.x,
        ay = q.y;
      if (Math.hypot(ax - lx, ay - ly) < 70) {
        ax = sa.x - nx * 34 - dx * 50;
        ay = sa.y - ny * 34 - dy * 50;
      }
      dimA.style.transform = `translate(${ax - 44}px,${ay - 16}px)`;
    }
    if (document.activeElement !== dimL) {
      const t = fmt(DS.L, 2);
      if (dimL.value !== t) dimL.value = t;
    }
    if (document.activeElement !== dimA) {
      const t = fmt(DS.bend, 1) + '°';
      if (dimA.value !== t) dimA.value = t;
    }
    dimL.classList.toggle('lock', lockL != null);
    dimA.classList.toggle('lock', lockA != null);
  }
  function placeDraw() {
    if (!DS || !DS.p) return;
    const n = part.pts.length;
    if (
      DS.pi >= 0 &&
      n > 1 &&
      placed === 0 &&
      (DS.pi === 0 || DS.pi === n - 1) &&
      DS.pi !== anchorIdx()
    ) {
      drawFrom = DS.pi === 0 ? 'start' : 'end';
      toast(`Drawing from the ${drawFrom} point`);
      drawPreview();
      hudIdle();
      return;
    }
    if (DS.a && DS.L < 1e-6) return;
    const q = { x: rnd(DS.p.x), y: rnd(DS.p.y), z: rnd(DS.p.z), r: M.defR };
    if (drawFrom === 'start' && n) {
      part.pts.unshift(q);
      sel = 0;
    } else {
      part.pts.push(q);
      sel = part.pts.length - 1;
    }
    placed++;
    lockL = lockA = null;
    dimL.blur();
    dimA.blur();
    commit();
    drawPreview();
  }
  dimL.addEventListener('input', () => {
    const v = parseFloat(dimL.value.replace(',', '.'));
    lockL = v > 0 ? v : null;
    drawPreview();
  });
  dimA.addEventListener('input', () => {
    const v = parseFloat(dimA.value.replace(',', '.'));
    lockA = isFinite(v) ? clamp(Math.abs(v), 0, 180) : null;
    drawPreview();
  });
  for (const inp of [dimL, dimA])
    inp.addEventListener('keydown', (e) => {
      if (e.shiftKey && /^Digit[123]$/.test(e.code) && mode === 'draw') {
        e.preventDefault();
        pickPlane({ 1: 2, 2: 1, 3: 0 }[e.code.slice(-1)]);
        inp.focus();
        return;
      }
      if (e.key === 'Tab') {
        e.preventDefault();
        const o = inp === dimL ? dimA : dimL;
        if (o.classList.contains('on')) {
          o.focus();
          o.select();
        }
      } else if (e.key === 'Enter') {
        e.preventDefault();
        placeDraw();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        lockL = lockA = null;
        inp.blur();
        drawPreview();
      }
    });
  for (const inp of [dimL, dimA]) inp.addEventListener('focus', () => inp.select());

  /* ---------- plane picker: three planes at the last point ---------- */
  const PCOL = [0xe5484d, 0x2f9e68, 0x3e8ef7];
  const triad = new THREE.Group();
  triad.visible = false;
  scene.add(triad);
  const triMeshes = [0, 1, 2].map((k) => {
    const g = new THREE.PlaneGeometry(1, 1),
      col = new THREE.Color(PCOL[k]).convertSRGBToLinear();
    const m = new THREE.Mesh(
      g,
      new THREE.MeshBasicMaterial({
        color: col,
        transparent: true,
        opacity: 0.18,
        side: THREE.DoubleSide,
        depthTest: false,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    if (k === 1) m.rotation.x = Math.PI / 2;
    else if (k === 0) m.rotation.y = Math.PI / 2;
    const ed = new THREE.LineSegments(
      new THREE.EdgesGeometry(g),
      new THREE.LineBasicMaterial({
        color: col,
        transparent: true,
        opacity: 0.9,
        depthTest: false,
        toneMapped: false,
      }),
    );
    ed.renderOrder = 7;
    m.add(ed);
    m.userData.k = k;
    m.renderOrder = 6;
    triad.add(m);
    return m;
  });
  const plbl = [0, 1, 2].map((k) => $('#pl' + k));
  let triAnchor = null;
  function triadSync(a) {
    triAnchor = mode === 'draw' && a ? a.clone() : null;
    triad.visible = !!triAnchor;
    if (!triAnchor) {
      plbl.forEach((l) => (l.style.display = 'none'));
      return;
    }
    triad.position.copy(triAnchor);
    triMeshes.forEach((m) => {
      const k = m.userData.k,
        on = k === planeK,
        hv = k === hoverK;
      m.visible = true;
      m.material.opacity = hv ? 0.45 : on ? 0.26 : planeK == null ? 0.16 : 0.08;
      m.children[0].material.opacity = hv || on ? 1 : planeK == null ? 0.75 : 0.45;
    });
  }
  function triadHit(ev, others) {
    if (!triad.visible) return null;
    setMouse(ev);
    triad.updateMatrixWorld(true);
    const hs = ray.intersectObjects(triMeshes, false);
    if (!others) return hs[0] ? hs[0].object.userData.k : null;
    if (hs.some((h) => h.object.userData.k === planeK)) return null;
    const h = hs.find((h) => h.object.userData.k !== planeK);
    return h ? h.object.userData.k : null;
  }
  function placeTriad() {
    if (!triAnchor) {
      return;
    }
    const s = wpp(triAnchor) * 240;
    triad.scale.setScalar(s);
    triMeshes.forEach((m) => {
      const k = m.userData.k,
        l = plbl[k];
      if (!m.visible) {
        l.style.display = 'none';
        return;
      }
      const ip = [0, 1, 2].filter((j) => j !== k),
        c = triAnchor
          .clone()
          .addScaledVector(AX[ip[0]], s * 0.42)
          .addScaledVector(AX[ip[1]], s * 0.42),
        q = scr(c);
      l.style.display = q.ok ? 'block' : 'none';
      l.style.opacity =
        k === planeK || k === hoverK || (planeK == null && hoverK == null) ? 1 : 0.55;
      l.style.outline = k === planeK ? '2px solid var(--ink)' : 'none';
      l.style.transform = `translate(${q.x - 12}px,${q.y - 10}px)`;
    });
  }
  let pgKey = '',
    pgrid = null;
  function planeGrid(a, P) {
    const key = a && P && planeK != null ? [a.x, a.y, a.z, P.k].join() : '';
    if (key === pgKey) return;
    pgKey = key;
    if (pgrid) {
      scene.remove(pgrid);
      pgrid.geometry.dispose();
      pgrid.material.dispose();
      pgrid = null;
    }
    if (!key) return;
    const size = Math.max(200, Math.ceil((bounds().getSize(V3()).length() * 1.4) / 50) * 50),
      col = new THREE.Color(PCOL[P.k]).convertSRGBToLinear();
    pgrid = new THREE.GridHelper(size, size / 10, col, col);
    pgrid.material.transparent = true;
    pgrid.material.opacity = 0.2;
    pgrid.material.depthWrite = false;
    pgrid.material.toneMapped = false;
    if (P.k === 2) pgrid.rotation.x = Math.PI / 2;
    else if (P.k === 0) pgrid.rotation.z = Math.PI / 2;
    pgrid.position.copy(a);
    scene.add(pgrid);
  }
  plbl.forEach((l, k) => {
    l.addEventListener('click', () => pickPlane(k));
    l.addEventListener('pointerenter', () => {
      if (planeK == null) {
        hoverK = k;
        triadSync(triAnchor);
      }
    });
  });
  function planeBtns() {
    $$('[data-pl]').forEach((b) => {
      const on = mode === 'draw' && +b.dataset.pl === planeK;
      b.classList.toggle('on', on);
      if (b.tagName === 'BUTTON') b.setAttribute('aria-pressed', String(on));
    });
  }
  function pickPlane(k) {
    planeK = k;
    lastPlane = k;
    hoverK = null;
    planeBtns();
    lockL = lockA = null;
    drawPreview();
    hudIdle();
  }

  function hudIdle() {
    if (mode === 'measure') return measHud();
    if (mode === 'select' && !BE && sel > 0 && C && sel < C.n - 1 && C.V[sel].theta > EPS) {
      hud.innerHTML = `<b>Bend ${bendDn(sel)}</b> · ${fmt(C.V[sel].theta / DEG, 1)}° · R ${fmt(part.pts[sel].r, 2)}${part.pts[sel].r > stepTool().T?.Rc + 0.01 ? ' (step bent)' : ''} · <b>R</b> or double-click for the bend radius · right-click for more`;
      return;
    }
    if (mode === 'draw') {
      if (part.pts.length && planeK == null)
        hud.innerHTML =
          '<b>Pick a plane</b> · hover XY, XZ or YZ at the last point to preview, click to choose · right-click or Esc to finish';
      else if (!DS || !lastEvt)
        hud.innerHTML = part.pts.length
          ? `<b>Line on ${planeInfo(planeK).name}</b> · click to place · click another plane at the point (or Shift+1/2/3) to switch · type a length, Tab for the angle, Enter to place`
          : '<b>Line</b> · click on the grid to place the start point';
    } else if (sel >= 0 && part.pts[sel]) {
      const p = part.pts[sel];
      hud.innerHTML = `<b>Point ${sel}</b> · ${fmt(p.x)}, ${fmt(p.y)}, ${fmt(p.z)} mm · drag it, or drag an arrow to move along one axis`;
    } else
      hud.innerHTML =
        'Click or drag a point · drag empty space to orbit · right-drag to pan · L to draw';
  }

  /* ---------- pointer handling ---------- */
  let down = null,
    tcDragged = false,
    pdrag = null,
    cubeDown = null;
  var msel = new Set(),
    boxSel = null;
  function drawMsel() {
    disposeG(
      G.msel ||
        (G.msel = (() => {
          const g = new THREE.Group();
          scene.add(g);
          return g;
        })()),
    );
    if (msel.size < 2) return;
    for (const i of msel) {
      if (!part.pts[i]) continue;
      const p = P3(i),
        m = new THREE.Mesh(
          sphere,
          new THREE.MeshBasicMaterial({
            color: TH.acc,
            transparent: true,
            opacity: 0.55,
            depthTest: false,
            toneMapped: false,
          }),
        );
      m.position.copy(p);
      m.scale.setScalar(Math.max(part.wireD * 1.1, wpp(p) * 7));
      m.renderOrder = 18;
      G.msel.add(m);
    }
  }
  function mselHud() {
    if (msel.size > 1)
      hud.innerHTML = `<b>${msel.size} points selected</b> · drag one to move them together · Delete removes them · Esc clears`;
  }
  const boxEl = document.createElement('div');
  boxEl.style.cssText =
    'position:absolute;border:1.5px dashed var(--acc);background:color-mix(in srgb,var(--acc) 10%,transparent);pointer-events:none;z-index:4;display:none';
  vp.appendChild(boxEl);
  el.addEventListener(
    'pointerdown',
    (e) => {
      const [mx, my] = evXY(e);
      const cp = cubePick(mx, my);
      if (cp) {
        e.stopImmediatePropagation();
        cubeDown = cp.dir ? cp : null;
        return;
      }
      if (e.button === 0 && BE && hdlHit(mx, my) && hdlStart(e, mx, my)) {
        e.stopImmediatePropagation();
        return;
      }
      down = { x: e.clientX, y: e.clientY, b: e.button, tc: !!(tc.object && tc.axis) };
      if (mode === 'measure' && e.button === 0 && !down.tc) {
        if (measClick(mx, my)) e.stopImmediatePropagation();
        return;
      }
      if (e.button !== 0 || mode !== 'select' || down.tc) return;
      const i = nearPt(mx, my, []);
      if (e.shiftKey) {
        e.stopImmediatePropagation();
        el.setPointerCapture(e.pointerId);
        if (i >= 0) {
          if (!msel.size && sel >= 0) msel.add(sel);
          msel.has(i) ? msel.delete(i) : msel.add(i);
          sel = i;
          down = null;
          syncHandle();
          rebuild3D();
          renderTable();
          hudIdle();
          mselHud();
          return;
        }
        boxSel = { x: mx, y: my };
        down = null;
        return;
      }
      if (i < 0) return;
      e.stopImmediatePropagation();
      el.setPointerCapture(e.pointerId);
      if (!msel.has(i)) msel.clear();
      sel = i;
      tc.detach();
      pdrag = {
        i,
        moved: false,
        origin: P3(i),
        x: e.clientX,
        y: e.clientY,
        group: msel.size > 1 ? [...msel].map((k) => ({ k, p: P3(k) })) : null,
      };
      rebuild3D();
      renderTable();
      hudIdle();
      mselHud();
    },
    true,
  );
  el.addEventListener('pointermove', (e) => {
    const [mx, my] = evXY(e);
    if (boxSel) {
      const x0 = Math.min(boxSel.x, mx),
        y0 = Math.min(boxSel.y, my);
      Object.assign(boxEl.style, {
        display: 'block',
        left: x0 + 'px',
        top: y0 + 'px',
        width: Math.abs(mx - boxSel.x) + 'px',
        height: Math.abs(my - boxSel.y) + 'px',
      });
      return;
    }
    if (pdrag && pdrag.group) {
      if (!pdrag.moved && Math.hypot(e.clientX - pdrag.x, e.clientY - pdrag.y) < 4) return;
      pdrag.moved = true;
      el.style.cursor = 'grabbing';
      const P = planeInfo(),
        r = sketchSnap(
          e,
          null,
          null,
          P,
          pdrag.group.map((g) => g.k),
          pdrag.origin,
        );
      if (!r) return;
      const dv = r.p.clone().sub(pdrag.origin);
      for (const g of pdrag.group) {
        const q = part.pts[g.k];
        q.x = rnd(g.p.x + dv.x);
        q.y = rnd(g.p.y + dv.y);
        q.z = rnd(g.p.z + dv.z);
      }
      update(true);
      dragCheck(mx, my);
      hud.innerHTML = `<b>${pdrag.group.length} points</b> moved by ${fmt(dv.x)}, ${fmt(dv.y)}, ${fmt(dv.z)} mm · plane ${P.name}`;
      return;
    }
    if (pdrag) {
      if (!pdrag.moved && Math.hypot(e.clientX - pdrag.x, e.clientY - pdrag.y) < 4) return;
      pdrag.moved = true;
      el.style.cursor = 'grabbing';
      const i = pdrag.i,
        n = part.pts.length,
        P = planeInfo(),
        ai = i > 0 ? i - 1 : n > 1 ? 1 : -1,
        a = ai >= 0 ? P3(ai) : null,
        prev = i > 0 ? prevDirAt(i - 1, i - 2) : n > 2 ? prevDirAt(1, 2) : null;
      const r = sketchSnap(e, a, prev, P, [i], pdrag.origin);
      if (!r) return;
      part.pts[i].x = rnd(r.p.x);
      part.pts[i].y = rnd(r.p.y);
      part.pts[i].z = rnd(r.p.z);
      update(true);
      dragCheck(mx, my);
      disposeG(G.prev);
      DS = null;
      if (r.guides.length)
        r.guides.forEach((j) =>
          G.prev.add(mkLine([P3(j), r.p.clone()], TH.acc, true, 0.9, wpp(r.p) * 6)),
        );
      dimTag.textContent = r.tag || '';
      dimTag.style.background = 'var(--acc)';
      const s = scr(r.p);
      dimTag.style.display = r.tag ? 'block' : 'none';
      dimTag.style.transform = `translate(${s.x + 16}px,${s.y + 14}px)`;
      const L1 = i > 0 ? C.S[i - 1].len : null,
        L2 = i < n - 1 ? C.S[i].len : null;
      hud.innerHTML = `<b>Point ${i}</b> · ${fmt(r.p.x)}, ${fmt(r.p.y)}, ${fmt(r.p.z)}${L1 != null ? ` · in <b>${fmt(L1, 2)} mm</b>` : ''}${L2 != null ? ` · out <b>${fmt(L2, 2)} mm</b>` : ''} · plane ${P.name}`;
      return;
    }
    const cp = cubePick(mx, my);
    cubeHover(cp && cp.dir ? cp.face : -1);
    if (cp) {
      el.style.cursor = 'pointer';
      return;
    }
    if (mode === 'draw') {
      if (e.pointerType !== 'touch' || e.buttons === 0) drawPreview(e);
      return;
    }
    if (e.buttons === 0) {
      setHover(nearPt(mx, my, []));
      insHover(mx, my);
    }
  });
  el.addEventListener('pointerleave', () => insHover(-1e9, -1e9));
  el.addEventListener('pointerup', (e) => {
    const [mx, my] = evXY(e);
    if (cubeDown) {
      const cp = cubePick(mx, my);
      if (cp && cp.dir) goView(cp.dir, false);
      cubeDown = null;
      return;
    }
    if (boxSel) {
      const x0 = Math.min(boxSel.x, mx),
        x1 = Math.max(boxSel.x, mx),
        y0 = Math.min(boxSel.y, my),
        y1 = Math.max(boxSel.y, my);
      boxSel = null;
      boxEl.style.display = 'none';
      if (x1 - x0 > 4 || y1 - y0 > 4) {
        for (let k = 0; k < part.pts.length; k++) {
          const s = scr(P3(k));
          if (s.ok && s.x >= x0 && s.x <= x1 && s.y >= y0 && s.y <= y1) msel.add(k);
        }
        if (msel.size) sel = [...msel][0];
        rebuild3D();
        renderTable();
        hudIdle();
        mselHud();
      }
      return;
    }
    if (pdrag) {
      const moved = pdrag.moved;
      pdrag = null;
      down = null;
      dragEnd();
      el.style.cursor = '';
      disposeG(G.prev);
      dimTag.style.display = 'none';
      dimTag.textContent = '';
      if (moved) commit();
      else {
        rebuild3D();
      }
      syncHandle();
      hudIdle();
      return;
    }
    if (!down) return;
    const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y),
      d = down;
    down = null;
    if (d.b === 2) {
      if (moved < 6 && mode === 'draw') setMode('select');
      else if (moved < 6 && mode === 'select') ctxOpen(e, mx, my);
      return;
    }
    if (moved > 6 || d.tc || tcDragged) {
      tcDragged = false;
      return;
    }
    if (mode === 'draw') {
      drawPreview(e);
      if (anchorIdx() >= 0 && planeK == null) {
        const n = part.pts.length,
          pi = nearPt(mx, my, [anchorIdx()]);
        if (placed === 0 && n > 1 && (pi === 0 || pi === n - 1)) {
          drawFrom = pi === 0 ? 'start' : 'end';
          toast(`Drawing from the ${drawFrom} point`);
          drawPreview(e);
          hudIdle();
          return;
        }
        if (hoverK != null) pickPlane(hoverK);
        else
          toast(
            'Pick a plane first: click XY, XZ or YZ at the last point, or press 1 (XY), 2 (XZ), 3 (YZ)',
          );
        return;
      }
      if (anchorIdx() >= 0 && hoverK != null) {
        pickPlane(hoverK);
        return;
      }
      placeDraw();
      return;
    }
    select(nearPt(mx, my, []));
  });
  el.addEventListener('pointerleave', (e) => {
    if (e.relatedTarget && vp.contains(e.relatedTarget)) return;
    cubeHover(-1);
    if (!pdrag) setHover(-1);
    if (mode === 'draw' && !dimL.matches(':focus') && !dimA.matches(':focus')) {
      lastEvt = null;
      disposeG(G.prev);
      DS = null;
      hudIdle();
    }
  });
  el.addEventListener('dblclick', () => {
    if (mode === 'draw') setMode('select');
  });
  el.addEventListener('contextmenu', (e) => e.preventDefault());
  tc.addEventListener('dragging-changed', (e) => {
    orbit.enabled = !e.value;
    if (!e.value) {
      tcDragged = true;
      commit();
    }
  });
  tc.addEventListener('objectChange', () => {
    if (sel < 0 || !part.pts[sel]) return;
    const p = handle.position,
      q = part.pts[sel];
    q.x = rnd(p.x);
    q.y = rnd(p.y);
    q.z = rnd(p.z);
    update(true);
    const n = part.pts.length;
    hud.innerHTML = `<b>Point ${sel}</b> · ${fmt(q.x)}, ${fmt(q.y)}, ${fmt(q.z)}${sel > 0 ? ` · in <b>${fmt(C.S[sel - 1].len, 2)} mm</b>` : ''}${sel < n - 1 ? ` · out <b>${fmt(C.S[sel].len, 2)} mm</b>` : ''}`;
  });

  /* click a dimension label to type a new value in place (Enter applies, Esc cancels, Tab goes to the next one; clicking away applies a changed value) */
  const edIn = $('#edIn');
  let edit = null,
    edV0 = '';
  function labEditOpen(e) {
    const t = e.target.closest('[data-edit]');
    if (!t) return;
    e.stopPropagation();
    const [k, is] = t.dataset.edit.split(':'),
      i = +is,
      v = C.V[i];
    if (!v) return;
    if (edit && edit.k === k && edit.i === i) return;
    if (edit) endEdit(true);
    edit = { k, i };
    edIn.value = k === 'L' ? fmt(v.L, 3) : fmt(Math.abs(v.A), 3);
    edIn.classList.add('on');
    const r = t.getBoundingClientRect(),
      vr = vp.getBoundingClientRect();
    edIn.style.transform = `translate(${r.left - vr.left + r.width / 2 - 44}px,${r.top - vr.top + r.height / 2 - 16}px)`;
    edIn.focus();
    edIn.select();
    edV0 = edIn.value;
  }
  labEl.addEventListener('click', labEditOpen);
  labEl.addEventListener('dblclick', labEditOpen);
  function endEdit(apply) {
    if (!edit) return;
    const e = edit;
    edit = null;
    edIn.classList.remove('on');
    if (!apply) return;
    const v = parseFloat(String(edIn.value).replace(',', '.'));
    if (!isFinite(v)) return;
    if (consEdit(e.k, e.i, e.k === 'A' ? Math.abs(v) : v)) return;
    const rows = lraRows();
    if (e.k === 'L') {
      if (!(v > 0)) return toast('Length must be more than 0');
      rows[e.i].L = v;
    } else {
      rows[e.i].A = (Math.sign(rows[e.i].A) || 1) * clamp(Math.abs(v), 0, 179.9);
      if (Math.abs(rows[e.i].A) < 1e-9) rows[e.i].A = 0;
    }
    rebuildLRA(rows);
    commit();
  }
  edIn.addEventListener('keydown', (e) => {
    if (e.key === 'Tab') {
      e.preventDefault();
      const cur = edit ? edit.k + ':' + edit.i : null;
      endEdit(true);
      setTimeout(() => {
        const L = [...labEl.querySelectorAll('[data-edit]')].filter(
          (x) => x.style.display !== 'none',
        );
        let k = L.findIndex((x) => x.dataset.edit === cur);
        const nx = L[(k + (e.shiftKey ? -1 : 1) + L.length) % L.length];
        if (nx) nx.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      }, 30);
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      endEdit(true);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      endEdit(false);
    }
  });
  edIn.addEventListener('blur', () => {
    if (!edit) return;
    endEdit(String(edIn.value).trim() !== String(edV0).trim());
  });

  function select(i) {
    msel.clear();
    sel = i;
    rebuild3D();
    renderTable();
    hudIdle();
    $$('#ftree [data-ti]').forEach((x) => x.classList.toggle('sel', +x.dataset.ti === i));
    $$('#fbbS [data-bi]').forEach((x) => {
      const on =
        +x.dataset.bi === i &&
        (x.classList.contains('bbb') || !document.querySelector(`#fbbS .bbb[data-bi="${i}"]`));
      x.classList.toggle('sel', on);
      x.setAttribute('aria-pressed', String(on));
      if (on) x.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    });
  }
  function setMode(m) {
    mode = m;
    setTimeout(addSegVis, 0);
    setTimeout(() => {
      try {
        reachStart();
      } catch (e) {}
    }, 0);
    vp.classList.toggle('m-draw', m === 'draw');
    vp.classList.toggle('m-meas', m === 'measure');
    if (m !== 'select' && typeof cmdS !== 'undefined' && cmdS) cmdClose(false);
    $('#mSel').classList.toggle('on', m === 'select');
    $('#mDraw').classList.toggle('on', m === 'draw');
    $('#mMeas').classList.toggle('on', m === 'measure');
    $('#mSel').setAttribute('aria-pressed', String(m === 'select'));
    $('#mDraw').setAttribute('aria-pressed', String(m === 'draw'));
    $('#mMeas').setAttribute('aria-pressed', String(m === 'measure'));
    $('#msBar').hidden = m !== 'measure';
    if (m !== 'measure' && mCur.length) {
      mCur = [];
      rebuild3D();
    }
    lockL = lockA = null;
    placed = 0;
    drawFrom = 'end';
    planeK = lastPlane;
    planeBtns();
    if (m !== 'draw') {
      disposeG(G.prev);
      DS = null;
      dimL.blur();
      dimA.blur();
      triadSync(null);
      planeGrid(null);
    } else {
      setHover(-1);
      drawPreview();
    }
    syncHandle();
    hudIdle();
  }

  /* ---------- panels ---------- */
  function renderTable() {
    const t = $('#ptab'),
      act = document.activeElement,
      key = act && act.dataset && act.dataset.key;
    const n = part.pts.length;
    const lv = (i) => (C.V[i] && C.V[i].lvl ? C.V[i].lvl : 'ok');
    const inp = (i, k, v, d = 2) =>
      `<td><input type="text" inputmode="decimal" data-i="${i}" data-k="${k}" data-key="${i}-${k}" value="${fmt(v, d)}" aria-label="${k} of point ${i}"></td>`;
    const na = (t) => `<td class="na">${t}</td>`;
    let h;
    if (tabMode === 'xyz') {
      h =
        '<thead><tr><th>#</th><th>X</th><th>Y</th><th>Z</th><th>Radius</th></tr></thead><tbody>' +
        part.pts
          .map(
            (p, i) =>
              `<tr class="${i === sel ? 'sel' : ''}" aria-selected="${i === sel ? 'true' : 'false'}"><td class="ix" data-row="${i}"><span class="dot ${lv(i)}"></span>${i}</td>${inp(i, 'x', p.x)}${inp(i, 'y', p.y)}${inp(i, 'z', p.z)}${i > 0 && i < n - 1 ? inp(i, 'r', p.r) : na(i === 0 ? 'start' : 'end')}</tr>`,
          )
          .join('') +
        '</tbody>';
    } else {
      h =
        '<thead><tr><th>#</th><th>Length</th><th>Rotate °</th><th>Bend °</th><th>Radius</th></tr></thead><tbody>' +
        part.pts
          .map((p, i) => {
            const v = C.V[i];
            return `<tr class="${i === sel ? 'sel' : ''}" aria-selected="${i === sel ? 'true' : 'false'}"><td class="ix" data-row="${i}"><span class="dot ${lv(i)}"></span>${i}</td>${i === 0 ? na('start') + na('') + na('') : inp(i, 'L', v.L) + (i < n - 1 ? inp(i, 'R', v.R, 2) + inp(i, 'A', v.A, 2) : na('end') + na(''))}${i > 0 && i < n - 1 ? inp(i, 'r', p.r) : na('')}</tr>`;
          })
          .join('') +
        '</tbody>';
    }
    t.innerHTML = n
      ? h
      : '<tbody><tr><td class="na" style="text-align:left;padding:10px 4px">No points yet. Press L to sketch, or use Add, the axis buttons or a shape from the ribbon.</td></tr></tbody>';
    $('#tabHint').textContent =
      tabMode === 'xyz'
        ? 'X Y Z are the bend points (where the straight lines would meet), in mm. Radius is the bend radius at that point.'
        : 'Length runs between bend points. Changing a value here re-bends everything after it, and the start stays put.';
    if (key) {
      const ni = t.querySelector(`[data-key="${key}"]`);
      if (ni) {
        ni.focus();
        try {
          ni.select();
        } catch (e) {}
      }
    }
    $('#pIns').disabled = sel < 0;
    $('#pDel').disabled = sel < 0;
  }
  $('#ptab').addEventListener('click', (e) => {
    const r = e.target.closest('[data-row]');
    if (r) select(+r.dataset.row);
  });
  $('#ptab').addEventListener('focusin', (e) => {
    const i = e.target.dataset && e.target.dataset.i;
    if (i != null && +i !== sel) {
      sel = +i;
      const curRow = e.target.closest('tr');
      $$('#ptab tbody tr').forEach((tr) => {
        const isSel = tr === curRow;
        tr.classList.toggle('sel', isSel);
        tr.setAttribute('aria-selected', String(isSel));
      });
      rebuild3D();
      hudIdle();
      $('#pIns').disabled = $('#pDel').disabled = false;
    }
  });
  $('#ptab').addEventListener('change', (e) => {
    const t = e.target,
      i = +t.dataset.i,
      k = t.dataset.k,
      v = parseFloat(t.value);
    if (!isFinite(v)) {
      renderTable();
      return;
    }
    if ('xyz'.includes(k) && k.length === 1) part.pts[i][k] = v;
    else if (k === 'r') part.pts[i].r = Math.max(0, v);
    else {
      if (k === 'L' && v <= 0) {
        toast('Length must be more than 0');
        renderTable();
        return;
      }
      if ((k === 'L' || k === 'A') && consEdit(k, i, k === 'A' ? Math.abs(v) : v)) return;
      const rows = lraRows();
      rows[i][k] = v;
      rebuildLRA(rows);
    }
    setTimeout(commit, 0);
  });

  /* ---------- Design 3D issues warning triangle & popover (v1.2) ---------- */
  const dWarnEl = $('#dWarn'),
    dWarnBtn = $('#dWarnBtn'),
    dWarnPop = $('#dWarnPop'),
    dWarnClose = $('#dWarnClose'),
    dWarnCnt = $('#dWarnCnt'),
    dWarnPopN = $('#dWarnPopN');
  let dWarnPinned = false,
    dWarnTimer = 0;
  function dWarnSize() {
    if (!dWarnPop || !dWarnBtn || !vp) return;
    const vpr = vp.getBoundingClientRect();
    const btnr = dWarnBtn.getBoundingClientRect();
    dWarnPop.style.maxWidth = Math.max(200, Math.floor(vpr.width - 24)) + 'px';
    dWarnPop.style.maxHeight = Math.max(140, Math.floor(btnr.top - vpr.top - 20)) + 'px';
  }
  function dWarnSet(open, pinned) {
    clearTimeout(dWarnTimer);
    if (pinned != null) dWarnPinned = !!pinned;
    if (!open) dWarnPinned = false;
    const show = !!open && !!dWarnEl && !dWarnEl.hidden;
    if (dWarnPop) {
      dWarnPop.hidden = !show;
      if (show) dWarnSize();
    }
    if (dWarnBtn) {
      dWarnBtn.setAttribute('aria-expanded', String(show && dWarnPinned));
      dWarnBtn.classList.toggle('pinned', show && dWarnPinned);
    }
    if (dWarnClose) dWarnClose.hidden = !(show && dWarnPinned);
  }
  function openIssuesPopover(opt = {}) {
    if (!C || !C.iss || !C.iss.length) {
      dWarnSet(false, false);
      const tr = (s) => (window.WBI18N && typeof window.WBI18N.t === 'function' ? window.WBI18N.t(s) : s);
      toast(tr('No issues found for this machine.'));
      return;
    }
    if (opt.toggle && dWarnPinned && dWarnPop && !dWarnPop.hidden) {
      dWarnSet(false, false);
      return;
    }
    dWarnSet(true, true);
  }
  if (dWarnEl && dWarnBtn && dWarnPop) {
    dWarnEl.addEventListener('pointerenter', () => {
      clearTimeout(dWarnTimer);
      if (!dWarnEl.hidden) dWarnSet(true);
    });
    dWarnEl.addEventListener('pointerleave', () => {
      if (dWarnPinned) return;
      clearTimeout(dWarnTimer);
      dWarnTimer = setTimeout(() => {
        if (!dWarnPinned) dWarnSet(false, false);
      }, 150);
    });
    dWarnBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (dWarnPinned) dWarnSet(false, false);
      else dWarnSet(true, true);
    });
    if (dWarnClose) {
      dWarnClose.addEventListener('click', (e) => {
        e.stopPropagation();
        dWarnSet(false, false);
        dWarnBtn.focus();
      });
    }
    document.addEventListener('pointerdown', (e) => {
      if (dWarnPop.hidden) return;
      if (dWarnEl.contains(e.target) || e.target.closest('#rChk')) return;
      dWarnSet(false, false);
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !dWarnPop.hidden) {
        const fromWithin = dWarnPop.contains(document.activeElement);
        e.stopPropagation();
        e.stopImmediatePropagation();
        dWarnSet(false, false);
        if (fromWithin || document.activeElement === dWarnBtn) dWarnBtn.focus();
      }
    });
  }

  function renderChecks() {
    const { iss } = C,
      n = iss.length,
      tr = (s) => (window.WBI18N && typeof window.WBI18N.t === 'function' ? window.WBI18N.t(s) : s);
    if (dWarnEl) dWarnEl.hidden = n === 0;
    if (dWarnCnt) dWarnCnt.textContent = String(n);
    if (dWarnPopN) dWarnPopN.textContent = String(n);
    if (dWarnBtn) {
      const lbl = `${tr('Design issues')} (${n})`;
      dWarnBtn.setAttribute('aria-label', lbl);
      dWarnBtn.setAttribute('title', lbl);
    }
    if (!n) dWarnSet(false, false);
    const nfix = iss.filter((x) => x.fix && !x.fix.opt).length;
    const fixBtn = $('#fixAll');
    if (fixBtn) {
      fixBtn.hidden = !nfix;
      fixBtn.textContent = `Fix all (${nfix})`;
    }
    const issEl = $('#iss');
    if (issEl) {
      issEl.innerHTML = iss.length
        ? iss
            .map((x, j) => {
              const sev = x.lvl === 'err' ? tr('Error') : x.lvl === 'warn' ? tr('Warning') : tr('Note');
              const ico = x.lvl === 'info' ? '#i-info' : '#i-warn';
              const hasTarget = x.v != null || x.s != null;
              const focusBtn = hasTarget
                ? `<button class="btn sm" type="button" data-focus="${j}">${esc(tr('Focus'))}</button>`
                : '';
              const fixOneBtn = x.fix
                ? `<button class="btn sm" type="button" data-fix="${j}">${esc(tr(x.fixLbl || 'Fix'))}</button>`
                : '';
              const recHtml = x.rec
                ? `<div class="rec"><span>${esc(x.rec)}</span><span class="rec-btns">${focusBtn}${fixOneBtn}</span></div>`
                : focusBtn || fixOneBtn
                  ? `<div class="dwarn-acts">${focusBtn}${fixOneBtn}</div>`
                  : '';
              return `<li class="${x.lvl}" data-j="${j}"><div class="dwarn-sev"><svg class="ic" aria-hidden="true"><use href="${ico}"/></svg><span>${esc(sev)}</span></div><span class="dwarn-msg">${esc(x.msg)}</span>${recHtml}</li>`;
            })
            .join('')
        : '';
    }
  }
  if ($('#fixAll')) $('#fixAll').onclick = fixAll;
  if ($('#iss')) {
    $('#iss').addEventListener('click', (e) => {
      const fb = e.target.closest('[data-fix]');
      if (fb) {
        e.stopPropagation();
        fixOne(+fb.dataset.fix);
        return;
      }
      const foc = e.target.closest('[data-focus]');
      const li = foc ? foc.closest('[data-j]') : e.target.closest('[data-j]');
      if (!li) return;
      const x = C.iss[+li.dataset.j];
      const i = x.v != null ? x.v : x.s != null ? x.s : -1;
      if (i >= 0) {
        select(i);
        fit();
      }
    });
  }

  function renderFoot() {
    const ne = C.iss.filter((x) => x.lvl === 'err').length,
      nw = C.iss.filter((x) => x.lvl === 'warn').length;
    $('#foot').innerHTML =
      `<span>Developed <b>${fmt(C.dev, 1)} mm</b></span><span>Bends <b>${C.bends}</b></span><span>Points <b>${C.n}</b></span><span>${ne ? `<b style="color:var(--err)">${ne} error${ne > 1 ? 's' : ''}</b>` : 'No errors'}${nw ? ` · <b style="color:var(--warn)">${nw} warning${nw > 1 ? 's' : ''}</b>` : ''}</span><span>Units: mm, degrees</span>`;
    $('#bUndo').disabled = !hist.length;
    $('#bRedo').disabled = !fut.length;
    $('#bUndo').title = hist.length ? `Undo: ${curLabel} (Ctrl+Z)` : 'Nothing to undo';
    $('#bRedo').title = fut.length
      ? `Redo: ${fut[fut.length - 1].l} (Ctrl+Shift+Z)`
      : 'Nothing to redo';
    $('#dirty').textContent = sig() !== savedSig ? 'unsaved' : '';
    if (document.activeElement !== $('#pname')) $('#pname').value = part.name;
    renderMat();
    renderWire();
  }
  /* material dropdown: the common wires (springback presets) plus any other name the part uses */
  let matOther = false;
  function renderMat() {
    const s = $('#wMatSel'),
      m = part.material || '',
      base = [...s.options].filter((o) => !o.dataset.extra);
    const known = base.some((o) => o.value === m);
    [...s.options].filter((o) => o.dataset.extra).forEach((o) => o.remove());
    if (!known) {
      const o = document.createElement('option');
      o.value = m;
      o.textContent = m || 'Choose a material';
      o.dataset.extra = '1';
      s.insertBefore(o, s.lastElementChild);
    }
    s.value = matOther ? '__other' : m;
    $('#wMatOther').hidden = !matOther;
    if (document.activeElement !== $('#wMat')) $('#wMat').value = matOther ? m : '';
  }
  /* wire bar: the machine's gauges (0.5 to 5 mm in 0.25 steps) and what each gauge sets */
  const GAUGES = Array.from({ length: 19 }, (_, i) => +(0.5 + i * 0.25).toFixed(2));
  function renderWire() {
    const s = $('#wD'),
      d = +(+part.wireD).toFixed(3),
      list = GAUGES.includes(d) ? GAUGES : [...GAUGES, d].sort((a, b) => a - b);
    const tool = (g) => (window.WBTool ? window.WBTool(g, part.material || '') : null),
      lbl = (g) => {
        const t = tool(g);
        return `Ø${g.toFixed(2)}` + (t ? ` · R ${fmt(t.Rc, 2)}` : '');
      };
    const key = list.join() + '|' + (window.WBTool ? window.WBTool.key || 1 : 0);
    if (s.dataset.k !== key) {
      s.innerHTML = list
        .map(
          (g) =>
            `<option value="${g}">${lbl(g)}${GAUGES.includes(g) ? '' : ' (not a machine gauge)'}</option>`,
        )
        .join('');
      s.dataset.k = key;
    }
    s.value = String(d);
    const t = tool(d);
    $('#wInfo').innerHTML = t
      ? `<span class="rad">Bend radius <b>R ${fmt(t.Rc, 2)}</b></span><span>Tooling set <b>${t.set || 'none'}</b></span><span>Nozzle <b>${fmt(t.bore, 2)} × ${t.bushOD}</b></span><span>Max bend <b>${fmt(t.maxDesign, 1)}°</b></span><span>Min straight <b>${t.minFeed}</b></span>`
      : '<span>Machine tooling not loaded</span>';
  }

  let draftT;
  /* live machine check while drawing: after each settled change, the part is simulated in a worker (first collision only) */
  let mcT = null,
    mcJob = null,
    mcRes = null,
    mcSig = '',
    mcPart = null,
    mcR = null;
  function machCheckSoon() {
    clearTimeout(mcT);
    mcT = setTimeout(machCheck, 900);
    try {
      if (FXA.st === 'busy' && FXA.base !== JSON.stringify(part.pts) && FX && FX.headless)
        fxAutoCancel();
      fixChipRender();
    } catch (e) {}
    try {
      if (RNG.sig !== curSig()) rngStop();
    } catch (e) {}
  }
  function machCheck() {
    const el = $('#dMach');
    if (!el) return;
    if (part.pts.length < 3 || !window.WBProgram || !WBProgram.check) {
      el.hidden = true;
      return;
    }
    const sig = JSON.stringify([part.pts, part.wireD, part.material, part.corr]);
    if (sig === mcSig && mcRes) {
      machShow();
      rngStart();
      return;
    }
    if (mcJob && mcJob.cancel) mcJob.cancel();
    try {
      WBBusy.set('check', null);
    } catch (e) {}
    el.hidden = false;
    el.className = 'dmach run';
    el.textContent = 'Machine: checking…';
    const pp = {
        name: part.name,
        material: part.material,
        wireD: part.wireD,
        pts: part.pts.map((p) => ({ x: p.x, y: p.y, z: p.z, r: p.r })),
        ...(part.corr ? { corr: part.corr } : {}),
      },
      job = WBProgram.inspect ? WBProgram.inspect(pp) : WBProgram.check(pp, null, { dir: 'auto' });
    mcJob = job;
    mcPart = pp;
    job
      .then((r) => {
        if (mcJob !== job || !r) return;
        mcJob = null;
        try {
          WBBusy.clear('check');
        } catch (e) {}
        mcRes = r;
        mcSig = sig;
        mcR = null;
        machShow();
        rebuild3D();
        renderBendBar();
        rngStart();
        stripSoon();
        fixChipSoon();
        if (mode === 'draw')
          try {
            reachStart();
          } catch (e) {}
      })
      .catch(() => {
        if (mcJob === job) {
          mcJob = null;
          el.hidden = true;
          try {
            WBBusy.clear('check');
          } catch (e) {}
        }
      });
  }
  function machShow() {
    const el = $('#dMach'),
      r = mcRes;
    if (!el || !r) return;
    el.hidden = false;
    setTimeout(() => {
      if (!el.querySelector('.dcar'))
        el.insertAdjacentHTML('beforeend', '<span class="dcar" aria-hidden="true">▾</span>');
    }, 0);
    setTimeout(() => {
      try {
        insTRender();
      } catch (e) {}
    }, 0);
    if (r.errors.length) {
      el.className = 'dmach err';
      el.textContent = `Machine: ${r.errAt && r.errAt.dn ? `bend ${r.errAt.dn} can't be made` : "can't be bent"}`;
      el.title = r.errors[0] + ' Click for the geometry helper.';
    } else if (r.coll) {
      el.className = 'dmach err';
      el.textContent = `Machine: bend ${(r.hit && r.hit.dn) || '?'} hits the ${r.hit ? r.hit.prim : 'machine'}`;
      el.title = 'Click for the geometry helper: it finds the smallest change that clears.';
    } else {
      el.className = 'dmach ' + (r.warn ? 'warn' : 'ok');
      el.textContent = r.warn
        ? `Machine: clears, ${r.warn} close call${r.warn > 1 ? 's' : ''}`
        : `Machine: clears · ${Math.floor(r.time / 60)}:${String(Math.round(r.time % 60)).padStart(2, '0')}`;
      {
        let mc = null;
        if (r.ins)
          for (const k in r.ins) {
            const o = r.ins[k];
            if (!mc || o.c < mc.c) mc = o;
          }
        el.title = mc
          ? `Closest ${fmt(mc.c, 1)} mm, to the ${primName(mc.prim)}. Simulated on the machine in the background.`
          : r.ins
            ? 'Nothing of the machine comes within 30 mm. Simulated on the machine in the background.'
            : `Closest ${fmt(r.minC, 1)} mm${r.minPrim ? ' to the ' + r.minPrim : ''}. Simulated on the machine in the background.`;
      }
      if (typeof RNG !== 'undefined' && RNG.busy && RNG.sig === mcSig && RNG.total)
        el.textContent += ` · safe ranges ${Math.round((RNG.done / RNG.total) * 100)} %`;
    }
  }
  $('#dMach').onclick = (e) => {
    e.stopPropagation();
    dMenuToggle();
  };
  /* the machine chip's menu: what to do about the result, and the collision helpers */
  const dMenu = document.createElement('div');
  dMenu.className = 'dmenu';
  dMenu.hidden = true;
  dMenu.setAttribute('role', 'menu');
  vp.appendChild(dMenu);
  function dMenuToggle(force) {
    const open = force != null ? force : dMenu.hidden;
    if (!open) {
      dMenu.hidden = true;
      $('#dMach').setAttribute('aria-expanded', 'false');
      return;
    }
    const r = mcRes,
      bad = r && (r.coll || r.errors.length);
    const tg = (k, t, sub) =>
      `<button class="dmi" role="menuitemcheckbox" aria-checked="${!!INS[k]}" data-dm="${k}"><span class="dck"></span><span>${t}<small>${sub}</small></span><span class="swi" aria-hidden="true"></span></button>`;
    dMenu.innerHTML = `<div class="dmh">${esc($('#dMach').title || 'Simulated on the machine in the background.')}</div>
    ${bad ? '<button class="dmi pri" data-dm="fix" role="menuitem"><span class="dck">→</span><span>Fix the geometry…<small>the smallest change that clears</small></span></button>' : ''}
    <button class="dmi" data-dm="prog" role="menuitem"><span class="dck">→</span><span>Open the plan in Program</span></button><div class="dmsep"></div>
    ${tg('col', 'Clearance colours', 'amber and red where the part comes close or hits')}${tg('strip', 'Bend strip', 'appears when a bend comes close')}${tg('rng', 'Safe ranges', 'on the dimension you point at or select')}${tg('reach', 'Where next', 'while drawing a line')}
    <div class="dmsep"></div><button class="dmi" data-dm="rules" role="menuitem"><span class="dck">?</span><span>How this machine collides</span></button>`;
    dMenu.hidden = false;
    $('#dMach').setAttribute('aria-expanded', 'true');
    const f = dMenu.querySelector('button');
    if (f) f.focus();
  }
  dMenu.addEventListener('click', (e) => {
    const b = e.target.closest('[data-dm]');
    if (!b) return;
    const k = b.dataset.dm;
    if (k === 'fix') {
      dMenuToggle(false);
      fxOpen();
      return;
    }
    if (k === 'prog') {
      dMenuToggle(false);
      location.hash = 'program';
      return;
    }
    if (k === 'rules') {
      dMenuToggle(false);
      rulesOpen();
      return;
    }
    $({ col: '#tCol', strip: '#tStrip', rng: '#tRng', reach: '#tReach' }[k]).click();
    b.setAttribute('aria-checked', !!INS[k]);
  });
  dMenu.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      dMenuToggle(false);
      $('#dMach').focus();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const L = [...dMenu.querySelectorAll('button')],
        i = L.indexOf(document.activeElement);
      L[(i + (e.key === 'ArrowDown' ? 1 : -1) + L.length) % L.length].focus();
    }
  });
  document.addEventListener(
    'pointerdown',
    (e) => {
      if (!dMenu.hidden && !e.target.closest('.dmenu,#dMach')) dMenuToggle(false);
    },
    true,
  );
  /* ---------- understanding collisions in Design ---------- */
  /* 1. every straight and bend coloured by how close it comes to the machine (red: hits, amber: under 5 mm, green: clear),
      with a sentence on hover. 2. the machine at the selected bend, at its closest moment, around the part as it is then.
   4. safe ranges: the range of each length and bend angle that still clears, found by simulating in the background. */
  const INS = Object.assign(
    { col: true, rng: true, ghost: false, strip: innerWidth >= 1200, reach: true },
    LS.get('wirecam.ins') || {},
  );
  INS.ghost = false;
  const insSave = () =>
    LS.set('wirecam.ins', { col: INS.col, rng: INS.rng, strip: INS.strip, reach: INS.reach });
  const curSig = () => JSON.stringify([part.pts, part.wireD, part.material, part.corr]);
  function insOK() {
    return INS.col && !!(mcRes && mcRes.ins) && !mcJob && mcSig === curSig();
  }
  function insCol(k) {
    const o = mcRes.ins[k];
    return !o ? TH.wire : o.c < 0 ? TH.err : o.c < 5 ? TH.warn : TH.wire;
  }
  const primName = (n) => String(n || 'machine').replace(/^[A-Z]{2}-\d+\s+/, '');
  function insWhen(o) {
    const b = o.bend != null ? o.bend : '';
    return o.tail
      ? 'while the tail feeds out'
      : o.kind === 'feed'
        ? `while the wire feeds out for bend ${b}`
        : o.kind === 'rot'
          ? `while the head turns for bend ${b}`
          : o.kind === 'lift'
            ? `while the pins move for bend ${b}`
            : o.kind === 'disc'
              ? `while the disc moves for bend ${b}`
              : o.kind === 'bend'
                ? `while bend ${b} is made`
                : o.kind === 'release'
                  ? `while bend ${b} springs back`
                  : `while the machine moves to bend ${b}`;
  }
  function insSay(k, o) {
    const what =
      k[0] === 's'
        ? `This straight (${+k.slice(1)}–${+k.slice(1) + 1})`
        : `The bend at point ${k.slice(1)}`;
    if (!o) return `${what} stays more than 30 mm from the machine all the way.`;
    const where =
      {
        below: ' At that moment it hangs below the wire, over the bend tower.',
        behind: ' At that moment it swings back towards the head.',
        side: ' At that moment it passes beside the head.',
      }[o.where] || '';
    return o.c < 0
      ? `${what} hits the ${primName(o.prim)} ${insWhen(o)} (${fmt(-o.c, 1)} mm into it).${where}`
      : o.c < 5
        ? `${what} comes within ${fmt(o.c, 1)} mm of the ${primName(o.prim)} ${insWhen(o)}.${where}`
        : `${what} clears the machine. Closest ${fmt(o.c, 0)} mm, to the ${primName(o.prim)}, ${insWhen(o)}.`;
  }
  const insTip = document.createElement('div');
  insTip.className = 'instip';
  insTip.hidden = true;
  vp.appendChild(insTip);
  function insHover(mx, my) {
    if (!insOK() || mode !== 'select' || pdrag || BE) {
      insTip.hidden = true;
      return;
    }
    const n = C.n;
    let best = null,
      bd = 9;
    for (let i = 1; i < n - 1; i++) {
      if (!(C.V[i] && C.V[i].theta > EPS)) continue;
      const s = scr(C.P[i]);
      if (!s.ok) continue;
      const d = Math.hypot(s.x - mx, s.y - my);
      if (d < bd + 3) {
        bd = d - 3;
        best = 'p' + i;
      }
    }
    for (let i = 0; i < n - 1; i++) {
      const a = scr(C.P[i]),
        b = scr(C.P[i + 1]);
      if (!a.ok || !b.ok) continue;
      const vx = b.x - a.x,
        vy = b.y - a.y,
        L2 = vx * vx + vy * vy || 1,
        t = Math.max(0, Math.min(1, ((mx - a.x) * vx + (my - a.y) * vy) / L2)),
        d = Math.hypot(a.x + vx * t - mx, a.y + vy * t - my);
      if (d < bd) {
        bd = d;
        best = 's' + i;
      }
    }
    if (!best) {
      insTip.hidden = true;
      return;
    }
    const o = mcRes.ins[best];
    insTip.className = 'instip ' + (!o ? 'ok' : o.c < 0 ? 'err' : o.c < 5 ? 'warn' : 'ok');
    insTip.textContent = insSay(best, o);
    insTip.hidden = false;
    const w = vp.clientWidth;
    insTip.style.left = Math.min(mx + 14, w - 300) + 'px';
    insTip.style.top = my + 16 + 'px';
  }
  /* the bar under the view when a bend is selected: its closest moment, and the machine around it */
  const insBarEl = document.createElement('div');
  insBarEl.className = 'insbar';
  insBarEl.hidden = true;
  insBarEl.setAttribute('role', 'region');
  insBarEl.setAttribute('aria-label', 'The machine at this bend');
  vp.appendChild(insBarEl);
  let GH = { i: -1, list: [], k: 0, sn: null };
  function insRplan() {
    if (!mcR && mcRes && mcRes.trace && WBProgram.replay) mcR = WBProgram.replay(mcPart, mcRes);
    return mcR;
  }
  function insMoves(i) {
    const R = insRplan();
    if (!R) return [];
    const out = [];
    R.moves.forEach((m, mi) => {
      if (m.bend != null && !m.tail && R.Pts.idx[m.bend] === i) out.push(mi);
    });
    return out;
  }
  function insBar() {
    const n = C ? C.n : 0,
      ok =
        insOK() &&
        mcRes.trace &&
        sel > 0 &&
        sel < n - 1 &&
        C.V[sel] &&
        C.V[sel].theta > EPS &&
        !BE &&
        mode === 'select' &&
        msel.size < 2;
    if (!ok) {
      insBarEl.hidden = true;
      if (GH.i >= 0) {
        GH = { i: -1, list: [], k: 0, sn: null };
      }
      return;
    }
    if (GH.i !== sel) {
      const L = insMoves(sel),
        R = mcR,
        mc = R
          ? L.map((mi) => {
              const r = R.moves[mi].res,
                x = WBSim.moveClear(R, mi) || { c: Infinity };
              return r.min < 0 && r.min < x.c ? { c: r.min, prim: r.prim } : x;
            })
          : [];
      let k = 0;
      mc.forEach((x, j) => {
        if (x.c < mc[k].c) k = j;
      });
      GH = { i: sel, list: L, mc, k, sn: null };
    }
    const R = mcR;
    if (!R || !GH.list.length) {
      insBarEl.hidden = true;
      return;
    }
    const mi = GH.list[GH.k],
      m = R.moves[mi],
      r = GH.mc[GH.k] || { c: Infinity },
      dn = (R.bends.find((b) => b.i === m.bend) || {}).dn || '';
    const pn = r.prim ? primName(r.prim.n) : 'machine',
      txt =
        !isFinite(r.c) || r.c >= 30
          ? 'nothing of the machine within 30 mm'
          : r.c < 0
            ? `<b class="c err">hits the ${esc(pn)}</b> (${fmt(-r.c, 1)} mm into it)`
            : `closest <b>${fmt(r.c, 1)} mm</b> to the ${esc(pn)}`;
    insBarEl.hidden = false;
    insBarEl.innerHTML = `<span class="ib-t"><b>Bend ${dn} on the machine</b> · ${esc(WBSim.moveName(m, R).replace(/^Bend \d+, /, ''))}: ${txt}</span>
    <span class="ib-n"><button class="btn sm" id="ibPrev" aria-label="Previous move" data-tip="Previous move"${GH.k ? '' : ' disabled'}><svg class="ic" aria-hidden="true"><use href="#i-prev"/></svg></button><span>move ${GH.k + 1} of ${GH.list.length}</span><button class="btn sm" id="ibNext" aria-label="Next move" data-tip="Next move"${GH.k < GH.list.length - 1 ? '' : ' disabled'}><svg class="ic" aria-hidden="true"><use href="#i-next"/></svg></button></span>
    <button class="btn sm ${INS.ghost ? '' : 'pri'}" id="ibShow">${INS.ghost ? 'Hide the machine' : 'Show the machine'}</button><button class="btn sm" id="ibWhy">Why?</button>`;
  }
  insBarEl.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.id === 'ibWhy') return rulesOpen();
    if (b.id === 'ibShow') {
      INS.ghost = !INS.ghost;
      if (INS.ghost && GH.i >= 0 && C.P[GH.i]) {
        /* centre the bend (the nozzle) in the view */ const d = C.P[GH.i]
          .clone()
          .sub(orbit.target);
        orbit.target.add(d);
        camera.position.add(d);
        orbit.update && orbit.update();
      }
    } else if (b.id === 'ibPrev') GH.k = Math.max(0, GH.k - 1);
    else if (b.id === 'ibNext') GH.k = Math.min(GH.list.length - 1, GH.k + 1);
    insBar();
    drawGhost();
  });
  /* ghost machine: the real machine meshes (cached), posed for the chosen moment and placed around the drawing */
  let GHM = null;
  function ghostBuild() {
    const src = WBProgram.ghostSrc ? WBProgram.ghostSrc() : null;
    if (!src) return null;
    if (GHM && GHM.key === src.key) return GHM;
    if (GHM) {
      scene.remove(GHM.root);
      GHM.root.traverse((x) => {
        if (x.geometry) x.geometry.dispose();
        if (x.material) x.material.dispose();
      });
    }
    const root = new THREE.Group(),
      fixed = new THREE.Group(),
      head = new THREE.Group(),
      lift = new THREE.Group(),
      disc = new THREE.Group();
    root.add(fixed, head);
    head.add(lift);
    lift.add(disc);
    root.matrixAutoUpdate = false;
    root.renderOrder = 3;
    const mat = new THREE.MeshStandardMaterial({
        color: TH.line || 0x8a8172,
        metalness: 0.05,
        roughness: 0.85,
        transparent: true,
        opacity: 0.16,
        depthWrite: false,
        side: THREE.FrontSide,
      }),
      emat = new THREE.LineBasicMaterial({
        color: TH.mute || 0x524c42,
        transparent: true,
        opacity: 0.45,
      }),
      byPart = new Map();
    if (src.parts)
      for (const p of src.parts) {
        let far = true;
        for (let k = 0; k < p.pos.length; k += 3 * 37) {
          if (Math.hypot(p.pos[k], p.pos[k + 1], p.pos[k + 2]) < 330) {
            far = false;
            break;
          }
        }
        if (far) continue;
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(p.pos, 3));
        geo.setIndex(new THREE.BufferAttribute(p.idx, 1));
        geo.computeVertexNormals();
        const m = new THREE.Mesh(geo, mat);
        m.renderOrder = 3;
        if (p.group === 'lift') m.position.z = src.liftOffset || 0;
        if (p.tris < 40000) {
          const e = new THREE.LineSegments(new THREE.EdgesGeometry(geo, 32), emat);
          e.renderOrder = 4;
          m.add(e);
        }
        ({ fixed, head, lift, disc })[p.group].add(m);
        byPart.set(p.id, m);
      }
    scene.add(root);
    root.visible = false;
    GHM = {
      key: src.key,
      root,
      fixed,
      head,
      lift,
      disc,
      mat,
      emat,
      byPart,
      real: !!src.parts,
      lift0: src.lift,
      extra: new THREE.Group(),
      hl: null,
    };
    root.add(GHM.extra);
    return GHM;
  }
  function primMesh(q, mat) {
    let geo, pos;
    if (q.t === 'box') {
      geo = new THREE.BoxGeometry(q.max[0] - q.min[0], q.max[1] - q.min[1], q.max[2] - q.min[2]);
      pos = [0, 1, 2].map((k) => (q.min[k] + q.max[k]) / 2);
    } else {
      geo = new THREE.CylinderGeometry(q.r, q.r, q.hi - q.lo, 36);
      if (q.ax === 0) geo.rotateZ(-Math.PI / 2);
      else if (q.ax === 2) geo.rotateX(Math.PI / 2);
      pos = [0, 0, 0];
      pos[q.ax] = (q.lo + q.hi) / 2;
      pos[q.i1] = q.c[0];
      pos[q.i2] = q.c[1];
    }
    const m = new THREE.Mesh(geo, mat);
    m.position.set(...pos);
    m.renderOrder = 3;
    if (GHM && GHM.emat) {
      const e = new THREE.LineSegments(new THREE.EdgesGeometry(geo, 25), GHM.emat);
      e.renderOrder = 4;
      m.add(e);
    }
    return m;
  }
  function drawGhost() {
    const g =
      G.ghw ||
      (G.ghw = (() => {
        const x = new THREE.Group();
        scene.add(x);
        return x;
      })());
    disposeG(g);
    const on = INS.ghost && GH.i >= 0 && !insBarEl.hidden && mcR;
    if (GHM) GHM.root.visible = false;
    if (!on) return;
    const H = ghostBuild();
    if (!H) return;
    const mi = GH.list[GH.k],
      R = mcR;
    let sn;
    try {
      sn = WBSim.snapshot(R, mi);
    } catch (e) {
      console.warn(e);
      return;
    }
    GH.sn = sn;
    /* tooling made for this wire size (bushing, disc, pins) and, without real meshes, every collision shape */
    H.extra.traverse((x) => {
      if (x.geometry) x.geometry.dispose();
    });
    [H.extra, H.head, H.lift, H.disc].forEach((gr) =>
      [...gr.children]
        .filter((c) => c.userData.gen)
        .forEach((c) => {
          gr.remove(c);
          c.geometry && c.geometry.dispose();
        }),
    );
    const hit = (GH.mc[GH.k] || {}).c < 0,
      hm = new THREE.MeshStandardMaterial({
        color: hit ? TH.err : TH.warn,
        transparent: true,
        opacity: 0.55,
        depthWrite: false,
        side: THREE.FrontSide,
      });
    if (H.hl) {
      H.hl.material = H.mat;
      H.hl = null;
    }
    const m = R.moves[mi],
      cl = GH.mc[GH.k] || {},
      pr = cl.prim || null;
    for (const q of R.M.prims) {
      if (q.table) continue;
      if (H.real && !q.gen && q.part != null) continue;
      if (H.real && q.gen && q.n === 'Bend disc') continue;
      if (Math.hypot(...(q.t === 'box' ? q.min : [q.lo, 0, 0])) > 600 && q.g === 'fixed') continue;
      const mm = primMesh(q, q === pr ? hm : H.mat);
      mm.userData.gen = 1;
      ({ fixed: H.extra, head: H.head, lift: H.lift, disc: H.disc })[q.g].add(mm);
    }
    if (pr && pr.part != null && H.byPart.has(+pr.part)) {
      H.hl = H.byPart.get(+pr.part);
      H.hl.material = hm;
    }
    /* only the machine near the nozzle (a box around it, sized to the part), so the view isn't washed out */
    renderer.localClippingEnabled = true;
    const nz = new THREE.Vector3(0, 0, 0).applyMatrix4(new THREE.Matrix4().fromArray(sn.mat)),
      bb = bounds(),
      Hc = Math.min(260, Math.max(80, bb.getSize(V3()).length() * 0.9));
    const planes = [
      [1, 0, 0],
      [-1, 0, 0],
      [0, 1, 0],
      [0, -1, 0],
      [0, 0, 1],
      [0, 0, -1],
    ].map(([x, y, z]) => {
      const n = new THREE.Vector3(x, y, z);
      return new THREE.Plane(n, -(n.dot(nz) - Hc));
    });
    H.mat.clippingPlanes = planes;
    hm.clippingPlanes = planes;
    H.emat.clippingPlanes = planes;
    H.mat.needsUpdate = true;
    hm.needsUpdate = true;
    H.emat.needsUpdate = true;
    H.root.matrix.fromArray(sn.mat);
    H.root.matrixWorldNeedsUpdate = true;
    H.head.rotation.x = sn.A * DEG;
    H.lift.position.z = sn.Y - H.lift0;
    H.disc.rotation.z = sn.Z * DEG;
    H.root.visible = true;
    /* the wire as it is at that moment (the formed part lies on the drawing; the rest is still straight stock in the machine) */
    const pts = sn.wire.map((p) => V3(p[0], p[1], p[2])),
      tg = tubeGeo(pts, null, (part.wireD / 2) * 1.04, 10);
    if (tg) {
      const wm = new THREE.Mesh(
        tg,
        new THREE.MeshBasicMaterial({
          color: TH.acc,
          transparent: true,
          opacity: 0.95,
          depthTest: false,
          toneMapped: false,
        }),
      );
      wm.renderOrder = 16;
      g.add(wm);
    }
    const stock = pts[0].clone(),
      dir = pts[0]
        .clone()
        .sub(pts[1] || pts[0])
        .normalize();
    if (dir.lengthSq() > 0.5)
      g.add(mkLine([stock, stock.clone().addScaledVector(dir, 220)], TH.acc, true, 0.7, 4));
    const hp = hit && sn.hit ? sn.hit : sn.mc && sn.mc.c < 30 ? sn.mc.p : null;
    if (hp) {
      const s = new THREE.Mesh(
        sphere,
        new THREE.MeshBasicMaterial({
          color: hit ? TH.err : TH.warn,
          depthTest: false,
          toneMapped: false,
        }),
      );
      s.position.set(...hp);
      s.scale.setScalar(Math.max(part.wireD * 1.2, wpp(s.position) * 6));
      s.renderOrder = 20;
      g.add(s);
    }
  }
  /* 4. safe ranges */
  let RNG = { sig: '', d: {}, tok: 0, busy: false, done: 0, total: 0 };
  /* last found range per dimension: the next search starts there (two probes confirm an unchanged range) */
  const RNG_PREV = new Map();
  const rngDragging = () => {
    try {
      return !!(pdrag && pdrag.moved) || !!tc.dragging;
    } catch (e) {
      return false;
    }
  };
  const rngOK = () => INS.rng && RNG.sig === curSig() && !mcJob;
  function rngTxt(g) {
    const u = g.t === 'len' ? '' : '°',
      lo = Math.ceil(+(g.lo.v * 100).toFixed(8)) / 100,
      hi = Math.floor(+(g.hi.v * 100).toFixed(8)) / 100;
    if (lo > hi) return 'Current value';
    return lo === hi ? `${fmt(lo)}${u}` : `${fmt(lo)}–${fmt(hi)}${u}`;
  }
  function rngSay(k, g) {
    const nm = k[0] === 'L' ? 'Length (mm)' : 'Bend angle';
    return `${nm}: ${rngTxt(g)}. Estimated from sampled simulations with everything after this dimension moving along.`;
  }
  function rngStart() {
    const sig = mcSig;
    if (!INS.rng || !mcRes || mcRes.coll || mcRes.errors.length || sig !== curSig()) {
      return;
    }
    if (rngDragging()) return;
    if (RNG.sig === sig) return;
    const tok = RNG.tok + 1,
      run = { sig, d: {}, tok, busy: true, done: 0, total: 0, jobs: new Set(), pending: new Set() };
    RNG = run;
    try {
      WBBusy.set('rng', 0);
    } catch (e) {}
    const rows = lraRows(),
      dims = [];
    for (let i = 0; i < C.n - 1; i++)
      dims.push({ t: 'len', i, v0: rows[i + 1].L, key: 'L:' + (i + 1) });
    for (let i = 1; i < C.n - 1; i++)
      if (C.V[i] && C.V[i].theta > EPS && Math.abs(rows[i].A) > 0.5)
        dims.push({ t: 'ang', i, v0: rows[i].A, key: 'A:' + i });
    /* the selected point's bend and lengths first */ const near = (d) =>
      sel < 0 ? 0 : d.t === 'ang' ? (d.i === sel ? 0 : 1) : d.i === sel || d.i === sel - 1 ? 0 : 1;
    dims.sort((a, b) => near(a) - near(b));
    dims.splice(24);
    run.pending = new Set(dims.map((d) => d.key));
    RNG.total = dims.length;
    if (!dims.length) {
      rngStop();
      return;
    }
    const alive = () => RNG.tok === tok && curSig() === sig && !mcJob,
      maxA = Math.min(179, (M && M.maxBend) || 179);
    const probe = async (d, v) => {
      if (!alive()) return null;
      let x;
      try {
        x = fxPts([{ d, v }]);
      } catch (e) {
        return false;
      }
      if (x.errs) return false;
      const job = fxCheck(x.pts, null, 'auto', { quick: true, bg: true });
      if (!job) return null;
      run.jobs.add(job);
      const r = await job.catch(() => null);
      run.jobs.delete(job);
      if (!alive() || !r) return null;
      return !r.coll && !r.errors.length;
    };
    const side = async (d, dir) => {
      const abs = Math.abs(d.v0),
        sg = d.t === 'ang' ? Math.sign(d.v0) || 1 : 1,
        lim =
          d.t === 'len'
            ? dir < 0
              ? Math.min(abs, 0.5)
              : abs + 150
            : dir < 0
              ? Math.min(abs, 1)
              : Math.max(abs, maxA),
        steps = d.t === 'len' ? [3, 10, 30, 80, 150] : [5, 15, 40, 90, 180];
      let ok = abs,
        fail = null;
      const rounded = (v) =>
          dir * (v - lim) >= 0 ? lim : clamp(+v.toFixed(2), Math.min(abs, lim), Math.max(abs, lim)),
        beyond = (v) => dir * (v - abs) > 1e-6 && dir * (v - lim) <= 1e-6,
        pv = RNG_PREV.get(d.key),
        pr = pv && pv.t === d.t ? pv[dir] : null;
      /* start from the last range: if its edge still passes and the point just past it still fails, that is the answer */
      if (pr && beyond(pr.v)) {
        const r = await probe(d, pr.v * sg);
        if (r == null) return null;
        if (!r) fail = pr.v;
        else {
          ok = pr.v;
          if (pr.fail != null && beyond(pr.fail)) {
            const r2 = await probe(d, pr.fail * sg);
            if (r2 == null) return null;
            if (r2) ok = pr.fail;
            else fail = pr.fail;
          }
        }
      }
      if (fail == null)
        for (const st of steps) {
          if (Math.abs(ok - lim) < 1e-6) break;
          const v = rounded(abs + dir * st);
          if (dir * (v - ok) <= 1e-6) continue;
          const r = await probe(d, v * sg);
          if (r == null) return null;
          if (r) ok = v;
          else {
            fail = v;
            break;
          }
        }
      if (fail != null)
        for (let k = 0; k < 3 && Math.abs(fail - ok) > (d.t === 'len' ? 1.5 : 2); k++) {
          const mid = rounded((ok + fail) / 2),
            r = await probe(d, mid * sg);
          if (r == null) return null;
          if (r) ok = mid;
          else fail = mid;
        }
      return { v: ok, open: fail == null, fail };
    };
    /* one dimension at a time (both directions in parallel, as many as there are workers), so ranges appear one by one */
    const K = Math.max(2, WBProgram.par ? WBProgram.par() : 2),
      tasks = [];
    dims.forEach((d) => {
      const res = {};
      tasks.push({ d, dir: -1, res }, { d, dir: 1, res });
    });
    let ti = 0,
      redraw = 0;
    const fin = (d, res) => {
      if (!alive()) return;
      const lo = res[-1],
        hi = res[1],
        span = hi.v - lo.v;
      RNG.d[d.key] = {
        t: d.t,
        lo,
        hi,
        tight: !lo.open && !hi.open && span < (d.t === 'len' ? 6 : 8),
      };
      RNG_PREV.set(d.key, { t: d.t, [-1]: lo, [1]: hi });
      run.pending.delete(d.key);
      RNG.done++;
      if (RNG.done >= RNG.total) RNG.busy = false;
      try {
        RNG.busy ? WBBusy.set('rng', RNG.done / RNG.total) : WBBusy.clear('rng');
      } catch (e) {}
      if (!redraw)
        redraw = requestAnimationFrame(() => {
          redraw = 0;
          if (!alive()) return;
          machShow();
          rebuild3D();
        });
    };
    const stop = () => {
      if (!alive()) return;
      rngStop();
      machShow();
      rebuild3D();
    };
    const worker = async () => {
      while (ti < tasks.length && alive()) {
        const t = tasks[ti++],
          r = await side(t.d, t.dir);
        if (r == null) {
          stop();
          return;
        }
        t.res[t.dir] = r;
        if (t.res[-1] && t.res[1]) fin(t.d, t.res);
      }
    };
    for (let k = 0; k < K; k++) worker().catch(stop);
    machShow();
  }
  function rngWaiting() {
    if (!INS.rng || !RNG.busy || mcJob || sel <= 0 || sel >= part.pts.length - 1 || rngDragging())
      return false;
    const bend = C.V && C.V[sel];
    return (
      bend &&
      bend.theta > EPS &&
      (RNG.pending.has('A:' + sel) ||
        RNG.pending.has('L:' + sel) ||
        RNG.pending.has('L:' + (sel + 1))) &&
      RNG.sig === curSig()
    );
  }
  {
    const gizmo = tc._gizmo;
    const arrows = gizmo.gizmo.translate.children
      .filter((mesh) => mesh.geometry.type === 'CylinderGeometry' && mesh.geometry.parameters.radiusTop === 0)
      .map((mesh) => {
        mesh.geometry.computeBoundingBox();
        // The vendor shares axis materials with the shafts. Keep the arrowhead tint local.
        mesh.material = mesh.material.clone();
        return { mesh, center: mesh.geometry.boundingBox.getCenter(V3()), angle: 0 };
      });
    const update = gizmo.updateMatrixWorld.bind(gizmo);
    const grey = new THREE.Color(0x808080);
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    const offset = V3();
    const dot = V3();
    const visible = [];
    let activeBend = -1;
    let activeRun = null;
    let started = 0;
    gizmo.updateMatrixWorld = (force) => {
      // TransformControls lays out the original heads and restores its axis colours each frame.
      update(force);
      if (!tc.object || !tc.visible || !rngWaiting()) {
        activeBend = -1;
        activeRun = null;
        return;
      }
      const now = performance.now();
      if (activeBend !== sel || activeRun !== RNG) {
        activeBend = sel;
        activeRun = RNG;
        started = now;
      }
      visible.length = 0;
      dot.copy(handle.position).project(camera);
      for (const arrow of arrows) {
        const mesh = arrow.mesh;
        if (!mesh.visible) continue;
        mesh.material.color.copy(grey);
        if (reducedMotion.matches) continue;
        offset.copy(arrow.center).applyMatrix4(mesh.matrixWorld).project(camera);
        arrow.angle = Math.atan2((dot.y - offset.y) * vp.clientHeight, (offset.x - dot.x) * vp.clientWidth);
        visible.push(arrow);
      }
      if (!visible.length) return;
      visible.sort((a, b) => a.angle - b.angle);
      const step = (now - started) / 140;
      const { mesh, center } = visible[Math.floor(step) % visible.length];
      const extra = 0.45 * Math.sin(Math.PI * (step % 1));
      // Geometry includes the baked axis offset. Scale about the head's own center.
      offset.copy(center).multiply(mesh.scale).applyQuaternion(mesh.quaternion);
      mesh.position.addScaledVector(offset, -extra);
      mesh.scale.multiplyScalar(1 + extra);
      mesh.updateMatrixWorld(true);
    };
  }
  function rngStop() {
    try {
      WBBusy.clear('rng');
    } catch (e) {}
    RNG.tok++;
    if (RNG.busy) RNG.sig = '';
    if (RNG.jobs) RNG.jobs.forEach((j) => j.cancel && j.cancel());
    RNG.jobs = new Set();
    RNG.busy = false;
  }
  /* toggles beside the machine chip */
  const insT = document.createElement('div');
  insT.className = 'dins';
  insT.innerHTML =
    '<button class="chipt" id="tCol" title="Colour the part by how close each piece comes to the machine (red hits, amber under 5 mm, green clear). Hover a piece to see why.">Clearance colours</button><button class="chipt" id="tRng" title="Show the range of each length and bend angle that still clears the machine (simulated in the background).">Safe ranges</button><button class="chipt" id="tStrip" title="One small picture per bend in bending order, with the machine around it.">Bend strip</button><button class="chipt" id="tReach" title="While drawing, shade where the next point can go: green clears, red hits the machine.">Where next</button><button class="chipt" id="tRules" title="The ways this machine collides, with fixes">Why?</button>';
  vp.appendChild(insT);
  function insTRender() {
    $('#tCol').classList.toggle('on', INS.col);
    $('#tRng').classList.toggle('on', INS.rng);
    $('#tStrip').classList.toggle('on', INS.strip);
    $('#tReach').classList.toggle('on', INS.reach);
    $('#tCol').setAttribute('aria-pressed', String(INS.col));
    $('#tRng').setAttribute('aria-pressed', String(INS.rng));
    $('#tStrip').setAttribute('aria-pressed', String(INS.strip));
    $('#tReach').setAttribute('aria-pressed', String(INS.reach));
    insT.hidden = true;
  }
  $('#tCol').onclick = () => {
    INS.col = !INS.col;
    insSave();
    insTRender();
    rebuild3D();
  };
  $('#tStrip').onclick = () => {
    INS.strip = !INS.strip;
    insSave();
    insTRender();
    stripSoon();
  };
  $('#tReach').onclick = () => {
    INS.reach = !INS.reach;
    insSave();
    insTRender();
    RM.key = '';
    reachStart();
  };
  $('#tRules').onclick = () => rulesOpen();
  $('#tRng').onclick = () => {
    INS.rng = !INS.rng;
    insSave();
    insTRender();
    if (INS.rng) rngStart();
    else rngStop();
    rebuild3D();
  };
  insTRender();
  /* ---------- machine silhouettes as small SVG views in the head's frame: top (x,y), end (y,z, along the wire), side (x,z) ---------- */
  function primRect(q, S, P, view) {
    const ax = view === 'top' ? [0, 1] : view === 'end' ? [1, 2] : [0, 2],
      along = view === 'top' ? 2 : view === 'end' ? 0 : 1;
    const cz = Math.cos(S.Z * DEG),
      sz = Math.sin(S.Z * DEG),
      dz = S.Y - P.lift,
      tf = (pt) => {
        if (q.g === 'fixed') return WBSim.toGroup(pt, 'head', S, P);
        if (q.g === 'head') return pt;
        if (q.g === 'lift') return [pt[0], pt[1], pt[2] + dz];
        return [pt[0] * cz - pt[1] * sz, pt[0] * sz + pt[1] * cz, pt[2] + dz];
      };
    if (q.t === 'cyl' && +q.ax === along && q.g !== 'fixed') {
      const c = [0, 0, 0];
      c[q.ax] = (q.lo + q.hi) / 2;
      c[q.i1] = q.c[0];
      c[q.i2] = q.c[1];
      const w = tf(c);
      return { circ: true, cx: w[ax[0]], cy: w[ax[1]], r: q.r };
    }
    const lo = q.bmin,
      hi = q.bmax,
      pts = [];
    for (let k = 0; k < 8; k++)
      pts.push(tf([k & 1 ? hi[0] : lo[0], k & 2 ? hi[1] : lo[1], k & 4 ? hi[2] : lo[2]]));
    const xs = pts.map((p) => p[ax[0]]),
      ys = pts.map((p) => p[ax[1]]);
    return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
  }
  function machSVG(view, M, S, P, wires, o = {}) {
    const ax = view === 'top' ? [0, 1] : view === 'end' ? [1, 2] : [0, 2],
      W = o.w || 84,
      H = o.h || 66;
    let x0 = -36,
      x1 = 36,
      y0 = -36,
      y1 = 36;
    for (const w of wires)
      for (const p of w.pts) {
        x0 = Math.min(x0, p[ax[0]]);
        x1 = Math.max(x1, p[ax[0]]);
        y0 = Math.min(y0, p[ax[1]]);
        y1 = Math.max(y1, p[ax[1]]);
      }
    if (o.win) {
      [x0, x1, y0, y1] = o.win;
    } else {
      const pad = 10;
      x0 -= pad;
      x1 += pad;
      y0 -= pad;
      y1 += pad;
      const cx = (x0 + x1) / 2,
        cy = (y0 + y1) / 2;
      let hw = Math.min(240, (x1 - x0) / 2),
        hh = Math.min(240, (y1 - y0) / 2);
      if (hw / hh < W / H) hw = (hh * W) / H;
      else hh = (hw * H) / W;
      x0 = cx - hw;
      x1 = cx + hw;
      y0 = cy - hh;
      y1 = cy + hh;
    }
    const sx = W / (x1 - x0),
      X = (v) => ((v - x0) * sx).toFixed(1),
      Y = (v) => ((y1 - v) * sx).toFixed(1),
      out = [];
    for (const q of M.prims) {
      if (q.table || /cabinet/i.test(q.n)) continue;
      const r = primRect(q, S, P, view),
        hl = o.hl && q === o.hl;
      const cls = hl
        ? o.hit
          ? 'mh'
          : 'mw'
        : q.pin
          ? 'mp'
          : q.die
            ? 'md'
            : q.g === 'fixed'
              ? 'mf'
              : 'mm';
      if (r.circ) {
        if (r.cx + r.r < x0 || r.cx - r.r > x1 || r.cy + r.r < y0 || r.cy - r.r > y1) continue;
        out.push(
          `<circle class="${cls}" cx="${X(r.cx)}" cy="${Y(r.cy)}" r="${(r.r * sx).toFixed(1)}"/>`,
        );
      } else {
        if (r.x1 < x0 || r.x0 > x1 || r.y1 < y0 || r.y0 > y1) continue;
        out.push(
          `<rect class="${cls}" x="${X(Math.max(r.x0, x0 - 5))}" y="${Y(Math.min(r.y1, y1 + 5))}" width="${((Math.min(r.x1, x1 + 5) - Math.max(r.x0, x0 - 5)) * sx).toFixed(1)}" height="${((Math.min(r.y1, y1 + 5) - Math.max(r.y0, y0 - 5)) * sx).toFixed(1)}"/>`,
        );
      }
    }
    for (const w of wires)
      out.push(
        `<polyline class="${w.cls || 'mwire'}" points="${w.pts.map((p) => X(p[ax[0]]) + ',' + Y(p[ax[1]])).join(' ')}"/>`,
      );
    if (o.mark)
      out.push(
        `<circle class="mmark ${o.hit ? 'h' : ''}" cx="${X(o.mark[ax[0]])}" cy="${Y(o.mark[ax[1]])}" r="3.2"/>`,
      );
    out.push(`<circle class="mnoz" cx="${X(0)}" cy="${Y(0)}" r="1.6"/>`);
    return `<svg class="msil" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${o.label || view + ' view'}">${out.join('')}</svg>`;
  }

  /* ---------- 3. bend strip: each bend in bending order at its closest moment, seen from above and along the wire ---------- */
  const stripEl = document.createElement('div');
  stripEl.className = 'bstrip';
  stripEl.hidden = true;
  stripEl.setAttribute('role', 'region');
  stripEl.setAttribute('aria-label', 'Bends in bending order');
  vp.appendChild(stripEl);
  let stripT = null,
    stripSig = '';
  /* while the strip is open the view is centred in the space left of it */
  function camOffset() {
    const w = vp.clientWidth,
      h = vp.clientHeight;
    if (!w || !h) return;
    const on = !stripEl.hidden && w > 700,
      dx = on ? Math.round((stripEl.offsetWidth + 12) / 2) : 0;
    if (dx) camera.setViewOffset(w, h, dx, 0, w, h);
    else camera.clearViewOffset();
    camera.updateProjectionMatrix();
    try {
      rebuild3D0();
    } catch (e) {}
  }
  new MutationObserver(() => camOffset()).observe(stripEl, {
    attributes: true,
    attributeFilter: ['hidden'],
  });
  function stripSoon() {
    clearTimeout(stripT);
    stripT = setTimeout(stripBuild, 60);
  }
  function stripBuild() {
    if (!INS.strip || !insOK() || !mcRes.trace) {
      stripEl.hidden = true;
      return;
    }
    const sig = mcSig;
    if (stripSig === sig && !stripEl.hidden) return;
    const R = insRplan();
    if (!R) {
      stripEl.hidden = true;
      return;
    }
    const P = R.P,
      groups = [];
    R.bends.forEach((b) => {
      if (!groups.some((g) => g.pt === b.pt)) groups.push({ pt: b.pt, dn: b.dn });
    });
    const many = R.moves.length > 160;
    const items = groups
      .map((g) => {
        const L = [];
        R.moves.forEach((m, mi) => {
          if (m.bend != null && !m.tail && R.Pts.idx[m.bend] === g.pt) L.push(mi);
        });
        let best = null;
        for (const mi of L) {
          const r = R.moves[mi].res;
          let c, prim;
          if (many) {
            c = r.min;
            prim = r.prim;
          } else {
            const x = WBSim.moveClear(R, mi) || { c: Infinity };
            if (r.min < 0 && r.min < x.c) {
              c = r.min;
              prim = r.prim;
            } else {
              c = x.c;
              prim = x.prim;
            }
          }
          if (!best || c < best.c) best = { mi, c, prim };
        }
        if (!best) return null;
        const m = R.moves[best.mi];
        let S0;
        try {
          S0 = m.at(m.res.t || 0);
        } catch (e) {
          return null;
        }
        const wire = S0.W.p.map((p) => WBSim.toGroup(p, 'head', S0, P));
        let mark = null;
        if (best.prim && best.c < 30) {
          const sc = WBSim.segClear(S0, { P, T: R.T, M: R.M });
          let mn = null;
          sc.forEach((x) => {
            if (x && (!mn || x.c < mn.c)) mn = x;
          });
          if (best.c < 0 && m.res.p) mark = WBSim.toGroup(m.res.p, 'head', S0, P);
          else if (mn) mark = WBSim.toGroup(mn.p, 'head', S0, P);
        }
        return {
          ...g,
          ...best,
          what: WBSim.moveName(m, R).replace(/^Bend \d+, /, ''),
          S: S0,
          wire,
          mark,
        };
      })
      .filter(Boolean);
    stripSig = sig;
    if (!items.length || !items.some((it) => it.c < 5)) {
      stripEl.hidden = true;
      return;
    }
    stripEl.innerHTML =
      `<div class="bsh"><b>Bends in order</b><button class="fnb" id="bsX" aria-label="Hide the bend strip" data-tip="Hide"><svg class="ic" aria-hidden="true"><use href="#i-x"/></svg></button></div>` +
      items
        .map((it) => {
          const cls = it.c < 0 ? 'err' : it.c < 5 ? 'warn' : 'ok',
            pn = it.prim ? primName(it.prim.n) : '',
            hit = it.c < 0;
          const w = [{ pts: it.wire, cls: 'mwire' + (hit ? ' h' : '') }],
            o = { hl: it.prim, hit, mark: it.mark };
          return `<button class="bsi ${cls}" data-pt="${it.pt}" title="Bend ${it.dn} (point ${it.pt}), ${esc(it.what)}: ${hit ? 'hits the ' + esc(pn) : isFinite(it.c) && it.c < 30 ? 'closest ' + fmt(it.c, 1) + ' mm to the ' + esc(pn) : 'nothing within 30 mm'}. Click to select it."><span class="bsl"><b>${it.dn}</b><span>${hit ? 'hits' : isFinite(it.c) && it.c < 30 ? fmt(it.c, 0) + ' mm' : 'clear'}</span></span>${machSVG('top', R.M, it.S, P, w, { ...o, label: 'From above' })}${machSVG('end', R.M, it.S, P, w, { ...o, label: 'Along the wire' })}</button>`;
        })
        .join('') +
      `<div class="bsf">Left: from above · right: along the wire. Blue: the wire then; grey: the machine.</div>`;
    stripEl.hidden = false;
    stripMark();
  }
  function stripMark() {
    if (stripEl.hidden) return;
    if (stripSig !== curSig() || !insOK()) {
      stripEl.hidden = true;
      return;
    }
    stripEl
      .querySelectorAll('.bsi')
      .forEach((b) => b.classList.toggle('on', +b.dataset.pt === sel));
  }
  stripEl.addEventListener('click', (e) => {
    if (e.target.closest('#bsX')) {
      INS.strip = false;
      insSave();
      insTRender();
      stripEl.hidden = true;
      return;
    }
    const b = e.target.closest('.bsi');
    if (!b) return;
    if (mode !== 'select') setMode('select');
    select(+b.dataset.pt);
    const d = C.P[+b.dataset.pt].clone().sub(orbit.target);
    orbit.target.add(d);
    camera.position.add(d);
  });

  /* ---------- 5. live check while dragging a point: a quick simulation (first collision only) in a worker ---------- */
  const dragTag = document.createElement('div');
  dragTag.className = 'dragtag';
  dragTag.hidden = true;
  dragTag.setAttribute('aria-live', 'polite');
  vp.appendChild(dragTag);
  let DC = { job: null, pending: false, sig: '', x: 0, y: 0, hideT: null };
  function dragCheck(x, y) {
    DC.x = x;
    DC.y = y;
    dragTag.style.transform = `translate(${Math.min(x + 18, vp.clientWidth - 240)}px,${Math.max(4, y - 40)}px)`;
    if (!window.WBProgram || !WBProgram.check || part.pts.length < 3) return;
    clearTimeout(DC.hideT);
    if (DC.job) {
      DC.pending = true;
      return;
    }
    const sig = curSig();
    if (sig === DC.sig) return;
    DC.sig = sig;
    const pp = {
      name: part.name,
      material: part.material,
      wireD: part.wireD,
      pts: part.pts.map((p) => ({ x: p.x, y: p.y, z: p.z, r: p.r })),
      ...(part.corr ? { corr: part.corr } : {}),
    };
    const job = WBProgram.check(pp, null, { dir: 'auto' });
    DC.job = job;
    if (dragTag.hidden) {
      dragTag.hidden = false;
      dragTag.className = 'dragtag run';
      dragTag.textContent = 'Checking on the machine…';
    }
    job.then(
      (r) => {
        if (DC.job !== job) return;
        DC.job = null;
        if (r && (pdrag || !dragTag.hidden)) {
          const ok = !r.coll && !r.errors.length;
          dragTag.className = 'dragtag ' + (ok ? 'ok' : 'err');
          dragTag.textContent = ok
            ? '✓ Clears the machine'
            : r.errors.length
              ? `✕ ${r.errAt && r.errAt.dn ? 'Bend ' + r.errAt.dn + ' can’t be made' : 'Can’t be bent'}`
              : `✕ Bend ${(r.hit && r.hit.dn) || '?'} hits the ${primName(r.hit && r.hit.prim)}`;
        }
        if (DC.pending && pdrag) {
          DC.pending = false;
          dragCheck(DC.x, DC.y);
        } else DC.pending = false;
      },
      () => {
        DC.job = null;
      },
    );
  }
  function dragEnd() {
    DC.sig = '';
    if (DC.job) {
      DC.job.cancel && DC.job.cancel();
      DC.job = null;
    }
    clearTimeout(DC.hideT);
    DC.hideT = setTimeout(() => (dragTag.hidden = true), 1600);
  }

  /* ---------- 6. where the next point can go: while drawing, the plane around the end is shaded by simulating candidate points ---------- */
  let RM = { key: '', tok: 0, res: {}, jobs: new Set(), dirs: [], Ls: [], a: null, P: null };
  const reachLeg = document.createElement('div');
  reachLeg.className = 'reachleg';
  reachLeg.hidden = true;
  vp.appendChild(reachLeg);
  function reachStop() {
    RM.tok++;
    RM.jobs.forEach((j) => j.cancel && j.cancel());
    RM.jobs = new Set();
  }
  function reachClear() {
    reachStop();
    RM.key = '';
    disposeG(
      G.reach ||
        (G.reach = (() => {
          const g = new THREE.Group();
          scene.add(g);
          return g;
        })()),
    );
    reachLeg.hidden = true;
  }
  function reachStart() {
    const ai = anchorIdx();
    if (
      mode !== 'draw' ||
      !INS.reach ||
      ai < 0 ||
      part.pts.length < 2 ||
      planeK == null ||
      !window.WBProgram ||
      !WBProgram.check
    ) {
      if (RM.key || reachLeg.hidden === false) reachClear();
      return;
    }
    const key = curSig() + '|' + planeK + '|' + drawFrom + '|' + part.wireD + '|' + part.material;
    if (RM.key === key) return;
    /* only meaningful when the part so far clears: wait for the live check, and say so when it doesn't */
    if (!(mcRes && mcSig === curSig() && !mcJob)) {
      if (reachLeg.hidden || !/Checking/.test(reachLeg.textContent)) {
        reachClear();
        reachLeg.hidden = false;
        reachLeg.innerHTML = '<b>Where next</b> · checking the part first…';
      }
      machCheckSoon();
      return;
    }
    if (mcRes.coll || mcRes.errors.length) {
      reachClear();
      RM.key = key;
      reachLeg.hidden = false;
      reachLeg.innerHTML =
        '<b>Where next</b> · the part already hits the machine; fix that first, then the shading shows where the next point can go';
      return;
    }
    reachClear();
    RM.key = key;
    const tok = ++RM.tok;
    const P = planeInfo(planeK),
      a = P3(ai),
      prev = drawPrev(),
      ref = refDir(prev, P),
      ort = P.n.clone().cross(ref).normalize(),
      T = window.WBTool ? WBTool(+part.wireD || 2, part.material || '') : null;
    const lens = [];
    for (let i = 0; i < C.n - 1; i++) lens.push(C.S[i].len);
    lens.sort((x, y) => x - y);
    const med = lens.length ? lens[lens.length >> 1] : 40,
      mf = (T && T.minFeed) || 27,
      L1 = Math.max(mf + 4, Math.min(60, med * 0.6));
    RM.Ls = [L1, L1 * 2, L1 * 3.4];
    RM.dirs = [];
    for (let k = 0; k < 16; k++) {
      const ph = k * 22.5 * DEG,
        d = ref.clone().multiplyScalar(Math.cos(ph)).addScaledVector(ort, Math.sin(ph)).normalize();
      if (prev && d.dot(prev.clone().normalize()) < -0.97) continue;
      RM.dirs.push({ ph, d });
    }
    RM.a = a;
    RM.P = P;
    RM.res = {};
    reachDraw();
    reachLeg.hidden = false;
    reachLeg.innerHTML = '<b>Where next</b> · simulating…';
    const q = [];
    RM.Ls.forEach((L, j) => RM.dirs.forEach((d, k) => q.push({ k, j, L })));
    let qi = 0,
      done = 0;
    const K = Math.max(2, WBProgram.par ? WBProgram.par() : 2),
      alive = () => RM.tok === tok && mode === 'draw';
    const one = async () => {
      while (qi < q.length && alive()) {
        const t = q[qi++];
        if (t.j === 2 && RM.res[t.k + ':1'] === 'hit') {
          RM.res[t.k + ':2'] = 'hit';
          done++;
          continue;
        }
        const pnt = a.clone().addScaledVector(RM.dirs[t.k].d, t.L),
          np = { x: rnd(pnt.x), y: rnd(pnt.y), z: rnd(pnt.z), r: M.defR },
          src = part.pts.map((p) => ({ x: p.x, y: p.y, z: p.z, r: p.r })),
          pts = drawFrom === 'start' ? [np, ...src] : [...src, np];
        const job = WBProgram.check(
          { name: part.name, material: part.material, wireD: part.wireD, pts },
          null,
          { dir: 'auto' },
        );
        RM.jobs.add(job);
        const r = await job.catch(() => null);
        RM.jobs.delete(job);
        if (!alive()) return;
        RM.res[t.k + ':' + t.j] = !r ? 'err' : r.coll ? 'hit' : r.errors.length ? 'err' : 'ok';
        done++;
        reachDraw();
        reachLeg.innerHTML = `<b>Where next</b> · green: the next point can go there · red: the machine would hit · grey: can't be bent${done < q.length ? ` · ${Math.round((done / q.length) * 100)} %` : ''}`;
      }
    };
    for (let k = 0; k < K; k++) one();
  }
  function reachDraw() {
    const g =
      G.reach ||
      (G.reach = (() => {
        const x = new THREE.Group();
        scene.add(x);
        return x;
      })());
    disposeG(g);
    if (!RM.a) return;
    const a = RM.a,
      P = RM.P,
      ref0 = RM.dirs.length ? RM.dirs[0] : null;
    if (!ref0) return;
    const col = { ok: TH.ok, hit: TH.err, err: TH.mute };
    const half = 11.25 * DEG * 0.94;
    RM.dirs.forEach((dd, k) => {
      const base = RM.dirs[0].d,
        ort = P.n.clone().cross(base).normalize();
      RM.Ls.forEach((L, j) => {
        const st = RM.res[k + ':' + j];
        if (!st)
          return; /* an annular slice with rounded corners and a small gap to its neighbours, built in the plane (x along the first direction, y across) */
        let r0 = j ? RM.Ls[j - 1] : Math.min(6, RM.Ls[0] * 0.2),
          r1 = L;
        const gap = Math.min(1.2, (r1 - r0) * 0.05);
        if (j) r0 += gap;
        r1 -= gap;
        const a0 = dd.ph - half,
          a1 = dd.ph + half,
          ro = Math.min((r1 - r0) * 0.3, r1 * half * 0.7),
          ri = Math.min((r1 - r0) * 0.3, r0 * half * 0.7),
          at = (r, ph) => [r * Math.cos(ph), r * Math.sin(ph)];
        const sh = new THREE.Shape();
        sh.moveTo(...at(r0 + ri, a0));
        sh.lineTo(...at(r1 - ro, a0));
        sh.quadraticCurveTo(...at(r1, a0), ...at(r1, a0 + ro / r1));
        sh.absarc(0, 0, r1, a0 + ro / r1, a1 - ro / r1, false);
        sh.quadraticCurveTo(...at(r1, a1), ...at(r1 - ro, a1));
        sh.lineTo(...at(r0 + ri, a1));
        if (ri > 1e-3) {
          sh.quadraticCurveTo(...at(r0, a1), ...at(r0, a1 - ri / r0));
          sh.absarc(0, 0, r0, a1 - ri / r0, a0 + ri / r0, true);
          sh.quadraticCurveTo(...at(r0, a0), ...at(r0 + ri, a0));
        } else sh.lineTo(...at(r0, a0));
        const geo = new THREE.ShapeGeometry(sh, 6),
          pa = geo.attributes.position;
        for (let v = 0; v < pa.count; v++) {
          const x = pa.getX(v),
            y = pa.getY(v);
          pa.setXYZ(
            v,
            a.x + base.x * x + ort.x * y,
            a.y + base.y * x + ort.y * y,
            a.z + base.z * x + ort.z * y,
          );
        }
        pa.needsUpdate = true;
        geo.computeBoundingSphere();
        const m = new THREE.Mesh(
          geo,
          new THREE.MeshBasicMaterial({
            color: col[st],
            transparent: true,
            opacity: st === 'ok' ? 0.32 : st === 'hit' ? 0.3 : 0.14,
            depthWrite: false,
            side: THREE.DoubleSide,
            toneMapped: false,
          }),
        );
        m.renderOrder = 1;
        g.add(m);
      });
    });
  }

  /* ---------- 7. how this machine collides: rules from the machine model, with small drawings ---------- */
  function rulesData() {
    const prof = WBProgram.profile ? WBProgram.profile() : null;
    if (!prof) return null;
    const T = WBSim.tooling(prof, +part.wireD || 2, part.material || ''),
      M2 = (mcR && mcR.M) || WBSim.buildModel(prof, T);
    const by = (re) => M2.prims.filter((q) => re.test(q.n)),
      tw = by(/tower/i),
      nz = by(/nozzle holder/i).filter((q) => q.t === 'cyl'),
      pl = by(/head plate/i);
    const decks = [...new Set(tw.map((q) => (q.t === 'box' ? q.max[2] : q.hi)))].sort(
        (a, b) => b - a,
      ),
      twR = Math.max(0, ...tw.filter((q) => q.t === 'cyl').map((q) => q.r));
    const noseF = nz.length ? nz.reduce((a, q) => (q.hi > a.hi ? q : a)) : null,
      noseM = nz.length ? nz.reduce((a, q) => (q.r > a.r ? q : a)) : null,
      plX = pl.length ? Math.max(...pl.map((q) => (q.t === 'box' ? q.max[0] : q.hi))) : null,
      boss = pl.find((q) => q.t === 'cyl');
    return {
      prof,
      T,
      M: M2,
      pinClear: Math.ceil(T.pinX + T.hr + T.wr + 0.5),
      decks,
      twR,
      noseF,
      noseM,
      plX,
      boss,
    };
  }
  function rulesOpen() {
    const d = rulesData();
    if (!d) return toast('The machine model is not loaded yet');
    const { prof, M: M2, T } = d,
      S0 = { A: 0, Y: prof.lift, Z: 0, X: 0 },
      f = (v) => fmt(v, 0);
    const svg = (view, wires, win, lbl) =>
      machSVG(view, M2, S0, prof, wires, { w: 220, h: 150, win, label: lbl });
    const pinW = [
        {
          pts: [
            [-60, 0, 0],
            [d.pinClear - 8, 0, 0],
            [d.pinClear - 8, 45, 0],
          ],
          cls: 'mwire h',
        },
      ],
      pinOK = [
        {
          pts: [
            [-60, 0, 0],
            [d.pinClear + 4, 0, 0],
            [d.pinClear + 4, 45, 0],
          ],
          cls: 'mwire',
        },
      ];
    const hang = [
        {
          pts: [
            [20, 0, 0],
            [20, 0, -70],
          ],
          cls: 'mwire h',
        },
      ],
      up = [
        {
          pts: [
            [20, 0, 0],
            [20, 18, 60],
          ],
          cls: 'mwire',
        },
      ];
    const back = [
      {
        pts: [
          [-40, 0, 0],
          [25, 0, 0],
          [25 - 110 * Math.cos(30 * DEG), 110 * Math.sin(30 * DEG), 0],
        ],
        cls: 'mwire h',
      },
    ];
    const round = [
      {
        pts: [
          [-60, 0, 0],
          [0, 0, 0],
          [20, 0, 0],
          [20, 40, 0],
          [-35, 40, 0],
          [-35, 12, 0],
        ],
        cls: 'mwire h',
      },
    ];
    const rule = (n, t, body, pic, fix) =>
      `<section class="rule"><div class="rpic">${pic}</div><div><h4>${n}. ${t}</h4><p>${body}</p><p class="fix"><b>Fix:</b> ${fix}</p></div></section>`;
    const decks = d.decks.length
      ? `its top is ${d.decks.map((z) => f(-z)).join(', ')} mm under the wire${d.twR ? ` (round, R ${f(d.twR)}, around the bend axis)` : ''}`
      : 'it sits under the wire';
    const nose =
      d.noseF && d.noseM
        ? `The nozzle holder is Ø${f(d.noseF.r * 2)} at the front and widens to Ø${f(d.noseM.r * 2)} ${f(-d.noseM.lo)} mm behind the nozzle`
        : 'The nozzle holder widens behind the nozzle';
    openModal(
      'How this machine collides',
      `<p class="hint" style="margin-top:0">The part is bent at the nozzle and swings around it with every bend and every turn of the head. On this machine (${esc(WBProgram.machineName ? WBProgram.machineName() : 'built-in model')}, Ø${fmt(+part.wireD || 2, 2)} wire, tooling set ${T.set || '?'}) almost every collision is one of these. The drawings show the head from above or along the wire; red is a leg that hits, blue one that clears.</p>
   ${rule(1, 'A leg lying where the pins rise', `For the next bend the pins rise next to the wire, ${fmt(T.pinX, 1)} mm in front of the nozzle, ${fmt(T.hr * 2, 1)} mm across. A leg bent sideways less than about <b>${d.pinClear} mm</b> before the next bend lies right over them, so they come up into it.`, svg('top', [...pinW, ...pinOK], [-50, 70, -40, 60], 'From above: pins and a sideways leg'), `keep the straight before such a bend at ${d.pinClear} mm or more, or turn that leg up or down instead of sideways.`)}
   ${rule(2, 'Legs hanging below the wire hit the bend tower', `The bend tower is under the wire; ${decks}. A leg that points down when the head turns, or that the head turns towards it, swings into the tower.`, svg('end', [...hang, ...up], [-90, 90, -120, 70], 'Along the wire: the tower under the wire'), `draw the part so legs point up or sideways while the following bends are made; make the hanging leg the last one (bend from the other end); or keep it shorter than the tower top below the wire.`)}
   ${rule(3, 'Legs bent back towards the head reach the cone and the head plate', `${nose}${d.plX != null ? `, and the head plate starts ${f(-d.plX)} mm behind it${d.boss ? ` with a Ø${f(d.boss.r * 2)} boss around the wire` : ''}` : ''}. A leg bent back (more than 90°) and longer than its distance from the wire reaches them.`, svg('top', back, [-140, 60, -40, 110], 'From above: a leg bent back over the cone'), `open the bend to 90° or less, keep back-pointing legs short, or make them the last bend.`)}
   ${rule(4, 'Shapes that come round meet the nozzle', `Closed or nearly closed shapes (frames, rings, hooks that curl in) bring the first leg back to the nozzle when the last bends are made.`, svg('top', round, [-90, 60, -40, 70], 'From above: a frame closing on the nozzle'), `leave a gap where the shape closes, make the side that ends up beside the wire long (it then passes outside the cone), or split the part in two and join it.`)}
   <p class="hint">Colours in Design, the bend strip and “Show the machine” point at the rule that applies. Coils are checked by the Coil tool for each size.</p>`,
    );
  }

  /* ---------- 8. examples that bend well ---------- */
  const EXAMPLES = window.WBExamples;
  function isoSVG(pts, w = 150, h = 96) {
    const P2 = pts.map(([x, y, z]) => [x * 0.866 - y * 0.866, -(x * 0.5 + y * 0.5) - z]);
    const xs = P2.map((p) => p[0]),
      ys = P2.map((p) => p[1]),
      x0 = Math.min(...xs),
      x1 = Math.max(...xs),
      y0 = Math.min(...ys),
      y1 = Math.max(...ys),
      k = Math.min((w - 16) / Math.max(1, x1 - x0), (h - 16) / Math.max(1, y1 - y0));
    const pp = P2.map((p) => [
      (8 + (p[0] - x0) * k + (w - 16 - (x1 - x0) * k) / 2).toFixed(1),
      (8 + (p[1] - y0) * k + (h - 16 - (y1 - y0) * k) / 2).toFixed(1),
    ]);
    return `<svg viewBox="0 0 ${w} ${h}" class="exsvg" aria-hidden="true"><polyline points="${pp.map((p) => p.join(',')).join(' ')}"/><circle cx="${pp[0][0]}" cy="${pp[0][1]}" r="2.6"/></svg>`;
  }
  function examplesOpen() {
    openModal(
      'Examples that bend well',
      `<p class="hint" style="margin-top:0">Starter parts with a note on why they clear. Each is checked on this machine with your wire (Ø${fmt(+part.wireD || 2, 2)} ${esc(part.material || '')}); opening one replaces the part (Undo brings yours back). The dot marks the first point.</p><div class="exgrid">${EXAMPLES.map((e, i) => `<div class="excard"><div class="exh"><b>${esc(e.n)}</b><span class="exst run" id="exs${i}">checking…</span></div>${isoSVG(e.p)}<p>${esc(e.t)}</p><button class="btn sm pri" data-ex="${i}">Open</button></div>`).join('')}</div>`,
    );
    $('#mbody').onclick = (ev) => {
      const b = ev.target.closest('[data-ex]');
      if (!b) return;
      const e = EXAMPLES[+b.dataset.ex];
      part.name = e.n;
      part.pts = e.p.map(([x, y, z]) => ({ x, y, z, r: M.defR }));
      sel = -1;
      if (part.cons) part.cons = [];
      closeModal();
      commit('Example: ' + e.n);
      goView(null, true);
      toast(`Opened “${e.n}”`, { label: 'Undo', fn: () => undo && undo() });
    };
    if (!window.WBProgram || !WBProgram.check) return;
    EXAMPLES.forEach((e, i) => {
      const job = WBProgram.check(
        {
          name: e.n,
          material: part.material,
          wireD: part.wireD,
          pts: e.p.map(([x, y, z]) => ({ x, y, z, r: M.defR })),
        },
        null,
        { dir: 'auto' },
      );
      job.then((r) => {
        const el = $('#exs' + i);
        if (!el || !r) return;
        const ok = !r.coll && !r.errors.length;
        el.className = 'exst ' + (ok ? 'ok' : 'err');
        el.textContent = ok
          ? `✓ clears · ${Math.floor(r.time / 60)}:${String(Math.round(r.time % 60)).padStart(2, '0')}`
          : r.errors.length
            ? '✕ can’t be bent with this wire'
            : `✕ bend ${(r.hit && r.hit.dn) || '?'} hits the ${primName(r.hit && r.hit.prim)}`;
      });
    });
  }
  $('#bEx').onclick = examplesOpen;
  function addSegVis() {
    const b = document.getElementById('addSeg');
    if (b)
      b.classList.toggle(
        'hid',
        !(mode === 'draw' || part.pts.length < 2 || document.body.classList.contains('expert')),
      );
  }
  function update(live) {
    if (!live) setTimeout(addSegVis, 0);
    if (!live) machCheckSoon();
    if (part.cons && part.cons.length && live) consSolve(sel >= 0 ? sel : 0);
    C = compute();
    rebuild3D();
    if (!live || tabMode === 'lra') renderTable();
    renderChecks();
    renderFoot();
    if (!live) renderCons();
    renderTree();
    renderTimeline();
    if (BE) drawHandle();
    if (window.WBStatus) {
      const ne = C.iss.filter((x) => x.lvl === 'err').length,
        nw = C.iss.filter((x) => x.lvl === 'warn').length;
      WBStatus.set(
        'design',
        C.n < 2
          ? 'No part yet'
          : ne
            ? `${ne} error${ne > 1 ? 's' : ''}`
            : nw
              ? `${nw} warning${nw > 1 ? 's' : ''}`
              : `${C.bends} bend${C.bends === 1 ? '' : 's'} · ready`,
        C.n < 2 ? '' : ne ? 'err' : nw ? 'warn' : 'ok',
      );
    }
    if (!live) hudIdle();
    clearTimeout(draftT);
    draftT = setTimeout(() => LS.set('wirecam.draft', part), 400);
    if (!live) window.dispatchEvent(new Event('wb:part'));
  }

  /* ---------- shape tools ---------- */
  function addSeg(L, R, A) {
    if (!(L > 0)) {
      toast('Enter a length above 0');
      return;
    }
    const n = part.pts.length;
    if (n === 0) {
      part.pts.push({ x: 0, y: 0, z: 0, r: M.defR }, { x: L, y: 0, z: 0, r: M.defR });
    } else if (n === 1) {
      const p = part.pts[0];
      part.pts.push({ x: p.x + L, y: p.y, z: p.z, r: M.defR });
    } else {
      const rows = lraRows();
      rows[n - 1].R = R;
      rows[n - 1].A = A;
      rows.push({ L, R: 0, A: 0 });
      part.pts.push({ x: 0, y: 0, z: 0, r: M.defR });
      part.pts[n - 1].r = part.pts[n - 1].r || M.defR;
      rebuildLRA(rows);
    }
    sel = part.pts.length - 1;
    commit();
  }
  $('#qAdd').onclick = () => addSeg(num($('#qL').value), num($('#qR').value), num($('#qA').value));
  $$('[data-dir]').forEach(
    (b) =>
      (b.onclick = () => {
        const L = num($('#qL').value);
        if (!(L > 0)) return toast('Enter a length above 0');
        const d = b.dataset.dir.split(',').map(Number),
          n = part.pts.length;
        if (!n) part.pts.push({ x: 0, y: 0, z: 0, r: M.defR });
        const p = part.pts[part.pts.length - 1];
        part.pts.push({ x: p.x + d[0] * L, y: p.y + d[1] * L, z: p.z + d[2] * L, r: M.defR });
        sel = part.pts.length - 1;
        commit();
      }),
  );
  $('#pIns').onclick = () => {
    if (sel < 0) return;
    const n = part.pts.length,
      p = part.pts[sel];
    let q;
    if (sel < n - 1) {
      const o = part.pts[sel + 1];
      q = { x: (p.x + o.x) / 2, y: (p.y + o.y) / 2, z: (p.z + o.z) / 2, r: M.defR };
    } else {
      const d = n > 1 ? C.segs[n - 2].dir : V3(1, 0, 0);
      q = { x: p.x + d.x * 20, y: p.y + d.y * 20, z: p.z + d.z * 20, r: M.defR };
    }
    part.pts.splice(sel + 1, 0, q);
    sel++;
    commit();
  };
  function delSel() {
    if (msel.size > 1) {
      const ks = [...msel].sort((a, b) => b - a);
      ks.forEach((k) => part.pts.splice(k, 1));
      const n = ks.length;
      msel.clear();
      sel = -1;
      commit(`Delete ${n} points`);
      return;
    }
    if (sel < 0) return;
    part.pts.splice(sel, 1);
    sel = Math.min(sel, part.pts.length - 1);
    commit();
  }
  $('#pDel').onclick = delSel;
  const TOOLS = {
    reverse() {
      part.pts.reverse();
      if (sel >= 0) sel = part.pts.length - 1 - sel;
    },
    origin() {
      const o = { ...part.pts[0] };
      part.pts.forEach((p) => {
        p.x -= o.x;
        p.y -= o.y;
        p.z -= o.z;
      });
    },
    clean() {
      const keep = part.pts.filter((p, i) => i === 0 || i === C.n - 1 || C.V[i].theta > EPS);
      if (keep.length === part.pts.length) toast('No straight points to remove');
      part.pts = keep;
      sel = -1;
    },
    mx() {
      part.pts.forEach((p) => (p.x = -p.x));
    },
    my() {
      part.pts.forEach((p) => (p.y = -p.y));
    },
    mz() {
      part.pts.forEach((p) => (p.z = -p.z));
    },
    rx() {
      part.pts.forEach((p) => {
        [p.y, p.z] = [-p.z, p.y];
      });
    },
    ry() {
      part.pts.forEach((p) => {
        [p.x, p.z] = [p.z, -p.x];
      });
    },
    rz() {
      part.pts.forEach((p) => {
        [p.x, p.y] = [-p.y, p.x];
      });
    },
    scale() {
      const f = num($('#tScale').value, 100) / 100;
      if (!(f > 0)) return toast('Scale must be above 0');
      part.pts.forEach((p) => {
        p.x *= f;
        p.y *= f;
        p.z *= f;
      });
    },
    rall() {
      const r = Math.max(0, num($('#tRad').value, M.defR));
      part.pts.forEach((p) => (p.r = r));
    },
  };
  $$('[data-tool]').forEach(
    (b) =>
      (b.onclick = () => {
        if (!part.pts.length) return toast('Nothing to transform yet');
        TOOLS[b.dataset.tool]();
        part.pts.forEach((p) => {
          ['x', 'y', 'z'].forEach((k) => {
            p[k] = rnd(p[k]);
            if (Object.is(p[k], -0)) p[k] = 0;
          });
        });
        commit(b.textContent.trim());
      }),
  );
  $('#wD').onchange = (e) => {
    const v = num(e.target.value);
    if (!(v > 0)) return renderFoot();
    const t0 = window.WBTool ? window.WBTool(part.wireD, part.material || '') : null;
    part.wireD = v;
    /* bends at the old gauge's machine radius move to the new one; larger radii stay (they are step-bent); smaller ones come up to it */
    const t = window.WBTool ? window.WBTool(v, part.material || '') : null;
    if (t && part.pts.length) {
      const r = +t.Rc.toFixed(3),
        r0 = t0 ? t0.Rc : null,
        n = part.pts.length;
      let kept = 0;
      part.pts.forEach((p, i) => {
        if ((r0 != null && Math.abs(p.r - r0) < 0.011) || p.r < r || i === 0 || i === n - 1)
          p.r = r;
        else kept++;
      });
      toast(
        kept
          ? `Ø${fmt(v)} wire: machine-radius bends now R ${fmt(r, 2)}; ${kept} larger radi${kept > 1 ? 'i' : 'us'} kept (step-bent)`
          : `Ø${fmt(v)} wire: every bend set to R ${fmt(r, 2)}`,
      );
    }
    commit();
  };
  $('#wMatSel').onchange = (e) => {
    const v = e.target.value;
    if (v === '__other') {
      matOther = true;
      renderMat();
      $('#wMat').value = '';
      $('#wMat').focus();
      return;
    }
    matOther = false;
    part.material = v;
    commit();
  };
  $('#wMat').onchange = (e) => {
    const v = e.target.value.trim().slice(0, 60);
    if (!v) return;
    matOther = false;
    part.material = v;
    commit();
  };
  $('#pname').onchange = (e) => {
    part.name = e.target.value.trim().slice(0, 80) || 'Untitled part';
    commit();
  };
  $('#tXYZ').onclick = () => {
    tabMode = 'xyz';
    $('#tXYZ').classList.add('on');
    $('#tLRA').classList.remove('on');
    $('#tXYZ').setAttribute('aria-pressed', 'true');
    $('#tLRA').setAttribute('aria-pressed', 'false');
    renderTable();
  };
  $('#tLRA').onclick = () => {
    tabMode = 'lra';
    $('#tLRA').classList.add('on');
    $('#tXYZ').classList.remove('on');
    $('#tLRA').setAttribute('aria-pressed', 'true');
    $('#tXYZ').setAttribute('aria-pressed', 'false');
    renderTable();
  };

  function openModal(title, html) {
    $('#mtitle').textContent = title;
    $('#mbody').innerHTML = html;
    $('#modal').hidden = false;
    const f = $('#mbody').querySelector('button,input,textarea');
    if (f) f.focus();
  }
  const closeModal = () => {
    $('#modal').hidden = true;
  };
  $('#mclose').onclick = closeModal;
  $('#modal').addEventListener('click', (e) => {
    if (e.target.id === 'modal') closeModal();
  });
  $('#bNew').onclick = newBlank;
  /* ---------- File menu ---------- */
  $('#bFile').onclick = (e) => {
    let m = $('#fileM');
    if (m) {
      m.remove();
      $('#bFile').setAttribute('aria-expanded', 'false');
      return;
    }
    m = document.createElement('div');
    m.id = 'fileM';
    m.className = 'filem';
    m.setAttribute('role', 'menu');
    const r = e.currentTarget.getBoundingClientRect();
    m.style.left = Math.min(window.innerWidth - 260, r.left) + 'px';
    m.style.top = r.bottom + 4 + 'px';
    const it = [
      ['new', 'New part', 'Start an empty part'],
      ['lib', 'Open from the library…', 'Your saved parts: search, folders, versions'],
      ['copy', 'Save as a copy', ''],
      ['-'],
      ['imp', 'Import a file…', 'STEP, DXF, SVG, LRA, JSON, CSV'],
      ['exp', 'Export…', 'JSON, CSV, LRA, DXF, STL, drawing'],
      ['-'],
      ['share', 'Copy a share code', 'Paste it into Open a share code on another computer'],
      ['open', 'Open a share code…', ''],
      ['-'],
      ['setx', 'Export the whole setup…', 'Machine, tooling, calibration, library, settings'],
      ['seti', 'Import a setup…', ''],
    ];
    m.innerHTML = it
      .map(([k, t, d]) =>
        k === '-'
          ? '<hr>'
          : `<button class="frmi" role="menuitem" data-fm="${k}" title="${esc(d || '')}"><span>${esc(t)}</span></button>`,
      )
      .join('');
    document.body.appendChild(m);
    $('#bFile').setAttribute('aria-expanded', 'true');
    m.querySelector('button').focus();
    m.onclick = (ev) => {
      const b = ev.target.closest('[data-fm]');
      if (!b) return;
      m.remove();
      $('#bFile').setAttribute('aria-expanded', 'false');
      fileAct(b.dataset.fm);
    };
    m.onkeydown = (ev) => {
      const bs = [...m.querySelectorAll('button')],
        i = bs.indexOf(document.activeElement);
      if (ev.key === 'ArrowDown') {
        ev.preventDefault();
        bs[(i + 1) % bs.length].focus();
      } else if (ev.key === 'ArrowUp') {
        ev.preventDefault();
        bs[(i - 1 + bs.length) % bs.length].focus();
      } else if (ev.key === 'Escape') {
        m.remove();
        $('#bFile').focus();
      }
    };
    setTimeout(
      () =>
        document.addEventListener(
          'pointerdown',
          function f(ev) {
            if (!ev.target.closest('#fileM,#bFile')) {
              const x = $('#fileM');
              if (x) x.remove();
              document.removeEventListener('pointerdown', f, true);
            }
          },
          true,
        ),
      0,
    );
  };
  /* share code: the part as compact text (base64 of its JSON), for a chat message or an e-mail */
  const b64e = (s) => btoa(unescape(encodeURIComponent(s))),
    b64d = (s) => decodeURIComponent(escape(atob(s)));
  function shareCode() {
    const p = {
      n: part.name,
      m: part.material,
      d: part.wireD,
      p: part.pts.map((q) => [q.x, q.y, q.z, q.r]),
      ...(part.params ? { a: part.params } : {}),
      ...(part.cons ? { c: part.cons } : {}),
      ...(part.closed ? { z: 1 } : {}),
    };
    return 'WB1:' + b64e(JSON.stringify(p));
  }
  document.addEventListener('paste', (e) => {
    const t = e.target;
    if (t && (/INPUT|TEXTAREA|SELECT/.test(t.tagName) || t.isContentEditable)) return;
    const txt = (e.clipboardData && e.clipboardData.getData('text')) || '';
    if (!/WB1:[A-Za-z0-9+/=]{8,}/.test(txt.replace(/\s+/g, ''))) return;
    e.preventDefault();
    try {
      const p = fromShare(txt);
      if (!p.pts.length) throw 0;
      toast(`Pasted a share code: “${p.name}” (${p.pts.length} points)`, {
        label: 'Open it',
        fn: () => {
          part = p;
          sel = -1;
          commit('Open ' + p.name);
          location.hash = 'design';
          fit(HOME);
        },
      });
    } catch (er) {
      toast('That share code could not be read');
    }
  });
  function fromShare(code) {
    const m = /WB1:([A-Za-z0-9+/=]+)/.exec(code.replace(/\s+/g, ''));
    if (!m) throw new Error('not a share code');
    const o = JSON.parse(b64d(m[1]));
    return cleanPart({
      name: o.n,
      material: o.m,
      wireD: o.d,
      pts: o.p.map(([x, y, z, r]) => ({ x, y, z, r })),
      params: o.a,
      cons: o.c,
      closed: o.z,
    });
  }
  async function fileAct(k) {
    if (k === 'new') newBlank();
    else if (k === 'lib') showTab('lib');
    else if (k === 'copy') savePart(true);
    else if (k === 'imp') $('#imp').click();
    else if (k === 'exp') {
      showTab('lib');
      setTimeout(() => {
        const e = [...document.querySelectorAll('#ip-lib h3,.blk h3')].find((h) =>
          /^Export/.test(h.textContent),
        );
        if (e) e.scrollIntoView({ block: 'start' });
      }, 60);
    } else if (k === 'share') {
      const c = shareCode();
      try {
        await navigator.clipboard.writeText(c);
        toast('Share code copied. Paste it into File › Open a share code.');
      } catch (e) {
        openModal(
          'Share code',
          `<p class="hint">Copy this text and send it:</p><textarea class="ti mono" style="width:100%;height:140px" readonly>${esc(c)}</textarea>`,
        );
      }
    } else if (k === 'open') {
      openModal(
        'Open a share code',
        '<p class="hint" style="margin:0 0 6px">Paste the code someone sent you (it starts with WB1:).</p><textarea class="ti mono" id="shIn" style="width:100%;height:120px"></textarea><div class="row" style="margin-top:8px"><button class="btn pri" id="shGo">Open</button></div><p class="hint" id="shMsg"></p>',
      );
      $('#shGo').onclick = () => {
        try {
          const p = fromShare($('#shIn').value);
          if (!p.pts.length) throw 0;
          part = p;
          sel = -1;
          commit('Open ' + p.name);
          fit(HOME);
          closeModal();
          toast(`Opened “${p.name}”. Save it to keep it.`);
        } catch (e) {
          $('#shMsg').textContent =
            'That is not a valid share code. Copy the whole text, starting with WB1:.';
        }
      };
    } else if (k === 'setx') {
      const all = libList();
      const out = exportSetupBackup(localStorage, all);
      const res = await window.WBSaveFile(
        `wire-bender-setup-${new Date().toISOString().slice(0, 10)}.json`,
        JSON.stringify(out, null, 1),
        { quiet: true },
      );
      if (!res || !res.canceled)
        toast(`Setup exported: ${all.length} part${all.length === 1 ? '' : 's'} and all settings`);
    } else if (k === 'seti') {
      const inp = document.createElement('input');
      inp.type = 'file';
      inp.accept = '.json,application/json';
      inp.onchange = async () => {
        const f = inp.files[0];
        if (!f) return;
        try {
          const parsed = validateSetupBackup(JSON.parse(await f.text()));
          if (
            !(await WBAsk({
              title: 'Import setup',
              text: `Import this setup from ${parsed.date || 'an unknown date'}? Machine, tooling, calibration and app settings are replaced; ${parsed.library.length} parts are added to the library.`,
              ok: 'Import',
            }))
          )
            return;
          applySetupBackup(parsed, localStorage);
          let n = 0;
          for (const r of parsed.library) {
            const id = r.id || newId(),
              rec = { ...r };
            delete rec.id;
            try {
              await diskSavePart(id, rec);
              n++;
            } catch (e) {}
          }
          toast(`Imported ${n} parts and the settings. Reloading…`);
          setTimeout(() => location.reload(), 1200);
        } catch (e) {
          toast('That file is not a Wire Bender setup.', {
            label: 'Choose another',
            fn: () => fileAct('seti'),
          });
        }
      };
      inp.click();
    }
  }
  /* ---------- Settings: one place; the panels are moved in while it is open, so everything keeps working ---------- */
  const SETS = [
    [
      'machine',
      'Machine and tooling',
      ['#pp-tool .blk:has(#pTool)', '#pp-tool .blk:has(h3:is(*))'],
    ],
    ['motion', 'Motion'],
    ['safety', 'Safety and prompts'],
    ['material', 'Material'],
    ['board', 'Board (GRBL)'],
    ['app', 'App'],
  ];
  let setMoved = [];
  function setBlocks() {
    const byH = (pane, re) =>
      [...document.querySelectorAll(pane + ' > .blk')].filter((b) =>
        re.test((b.querySelector('h3') || {}).textContent || ''),
      );
    return {
      machine: [
        ...byH('#p-mach', /^Machine limits/),
        ...byH('#pp-tool', /^Tooling for this wire|^Step bending/),
        ...byH('#pp-model', /^Which machine|^Machine from CAD|^Clearances|^Bend head geometry/),
      ],
      motion: byH('#pp-tool', /^Speeds|^Faster motion/),
      safety: byH('#pp-tool', /^Options/),
      material: byH('#pp-tool', /^Springback|^Material data|^Bending force/),
      board: [$('#cp-fw')].filter(Boolean),
      app: [],
    };
  }
  function setOpen(sec) {
    const ov = $('#setOv');
    if (window.WBProgram && WBProgram.refreshUI)
      try {
        WBProgram.refreshUI();
      } catch (e) {}
    const B = setBlocks(),
      main = $('#setMain');
    main.innerHTML = '';
    setMoved = [];
    for (const [k, t] of SETS) {
      const d = document.createElement('section');
      d.className = 'setsec';
      d.id = 'set-' + k;
      d.innerHTML = `<h3>${esc(t.toUpperCase())}</h3>`;
      main.appendChild(d);
      for (const b of B[k] || []) {
        const ph = document.createComment('set');
        b.parentNode.insertBefore(ph, b);
        setMoved.push({ b, ph, hid: b.hidden });
        b.hidden = false;
        d.appendChild(b);
      }
      if (k === 'board') {
        const x = document.createElement('p');
        x.className = 'hint';
        x.textContent = G2().connected
          ? 'Edit a value and press Enter to write it to the board. Machine setup… in Control checks them against this machine.'
          : 'Connect the machine in Control to read and change the board settings ($$).';
        d.insertBefore(x, d.children[1]);
      }
      if (k === 'app') d.insertAdjacentHTML('beforeend', appSetHTML());
    }
    $('#setNav').innerHTML = SETS.map(([k, t]) => `<button data-sn="${k}">${esc(t)}</button>`).join(
      '',
    );
    ov.hidden = false;
    setNav(sec || 'machine');
    bindAppSet();
    $('#setQ').value = '';
    setTimeout(() => $('#setQ').focus(), 0);
  }
  function setNav(k) {
    const el = $('#set-' + k);
    if (el) el.scrollIntoView({ block: 'start' });
    $('#setNav')
      .querySelectorAll('button')
      .forEach((b) => b.setAttribute('aria-current', b.dataset.sn === k));
  }
  function setClose() {
    for (const { b, ph, hid } of setMoved) {
      ph.parentNode.insertBefore(b, ph);
      ph.remove();
      b.hidden = hid;
    }
    setMoved = [];
    $('#setOv').hidden = true;
    if (window.WBProgram && WBProgram.refreshUI)
      try {
        WBProgram.refreshUI();
      } catch (e) {}
  }
  const G2 = () => (window.WBControl ? WBControl._G : {});
  function appSetHTML() {
    return `<div class="blk"><div class="pform"><label class="f">Interface<select class="ti" data-app="expert"><option value="">Simple: the everyday tools</option><option value="1">Expert: every tool and panel</option></select></label><label class="f">Theme<select class="ti" data-app="theme"><option value="light">Light</option><option value="dark">Dark</option><option value="system">Follow the system</option></select></label>
  <label class="f">Language<select class="ti" data-app="lang"><option value="en">English</option><option value="de">Deutsch (Dezimalkomma)</option></select></label></div>
  <label class="chk"><input type="checkbox" data-app="shop"> Shop mode: dark, high contrast, bigger text and buttons for use at the machine</label><label class="chk"><input type="checkbox" data-app="contrast"> High contrast</label><label class="chk"><input type="checkbox" data-app="reduce"> Reduce motion (no animations)</label>
  <label class="chk"><input type="checkbox" data-app="sound"> Chime when a long task finishes</label><label class="chk"><input type="checkbox" data-app="notify"> System notification when a long task finishes in the background</label>
  <p class="hint" id="appMsg"></p><div class="row"><button class="btn sm" id="appUndo">Undo the last settings change</button><button class="btn sm" id="appTour">Take the tour again</button><button class="btn sm" id="appDataDir">Open data folder</button></div></div>`;
  }
  function bindAppSet() {
    document.querySelectorAll('[data-app]').forEach((i) => {
      const k = i.dataset.app;
      if (i.type === 'checkbox') i.checked = !!APP[k];
      else i.value = k === 'expert' ? (APP.expert ? '1' : '') : APP[k] || '';
      i.onchange = async () => {
        APP[k] = i.type === 'checkbox' ? i.checked : k === 'expert' ? !!i.value : i.value;
        appSave();
        appApply();
        if (
          k === 'notify' &&
          APP.notify &&
          window.Notification &&
          Notification.permission === 'default'
        ) {
          const r = await Notification.requestPermission();
          $('#appMsg').textContent =
            r === 'granted'
              ? 'Notifications are on.'
              : 'Notifications were declined; the chime still plays.';
        }
        if (k === 'lang')
          (toast(
            APP.lang === 'de' ? 'Sprache: Deutsch. Lädt neu…' : 'Language: English. Reloading…',
          ),
            setTimeout(() => location.reload(), 900));
      };
    });
    const u = $('#appUndo');
    if (u)
      u.onclick = () => {
        const r = window.WBProgram && WBProgram.undoSettings ? WBProgram.undoSettings() : null;
        toast(r || 'Nothing to undo in the settings');
      };
    const t = $('#appTour');
    if (t)
      t.onclick = () => {
        setClose();
        tourStart();
      };
    const d = $('#appDataDir');
    if (d) d.onclick = () => window.WBHost && window.WBHost.app.openDataDir();
  }
  function resolvedTheme() {
    if (APP.shop || APP.theme === 'dark') return 'dark';
    if (APP.theme === 'system')
      return matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    return 'light';
  }
  function appApply() {
    const r = document.documentElement;
    const activeTheme = resolvedTheme();
    r.dataset.theme = activeTheme;
    const csMeta = document.querySelector('meta[name="color-scheme"]');
    if (csMeta) csMeta.content = activeTheme;
    r.classList.toggle('shop', !!APP.shop);
    r.classList.toggle('hc', !!APP.contrast && !APP.shop);
    r.classList.toggle('reduce', !!APP.reduce);
    document.body.classList.toggle('simple', !APP.expert);
    setTimeout(() => {
      try {
        addSegVis();
      } catch (e) {}
    }, 0);
    document.body.classList.toggle('expert', !!APP.expert);
    const b = document.getElementById('rMode');
    if (b) {
      b.querySelector('span').textContent = APP.expert ? 'Fewer tools' : 'More tools';
      b.setAttribute('aria-pressed', !!APP.expert);
    }
    const tb = document.getElementById('bTheme');
    if (tb) {
      const dark = activeTheme === 'dark';
      const tr = (s) => (window.WBI18N && typeof window.WBI18N.t === 'function' ? window.WBI18N.t(s) : s);
      const tip = tr(dark ? 'Switch to Light mode' : 'Switch to Dark mode');
      tb.setAttribute('aria-pressed', String(dark));
      tb.setAttribute('title', tip);
      tb.setAttribute('aria-label', tip);
      const use = tb.querySelector('use');
      if (use) use.setAttribute('href', dark ? '#i-sun' : '#i-moon');
    }
    const selTheme = document.querySelector('[data-app="theme"]');
    if (selTheme && selTheme.value !== (APP.theme || 'light')) {
      selTheme.value = APP.theme || 'light';
    }
  }
  appApply();
  const themeBtn = $('#bTheme');
  if (themeBtn) {
    themeBtn.onclick = () => {
      const next = resolvedTheme() === 'dark' ? 'light' : 'dark';
      APP.theme = next;
      if (next === 'light' && APP.shop) APP.shop = false;
      appSave();
      appApply();
    };
  }
  $('#rMode').onclick = () => {
    APP.expert = !APP.expert;
    appSave();
    appApply();
    toast(
      APP.expert
        ? 'Expert: every tool is shown'
        : 'Simple: the everyday tools. “More tools” brings the rest back',
    );
  };
  $('#bSet').onclick = () => setOpen();
  $('#setClose').onclick = setClose;
  $('#setOv').addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      setClose();
    }
  });
  $('#setNav').onclick = (e) => {
    const b = e.target.closest('[data-sn]');
    if (b) setNav(b.dataset.sn);
  };
  $('#setMain').addEventListener('scroll', () => {
    let cur = SETS[0][0];
    for (const [k] of SETS) {
      const el = $('#set-' + k);
      if (el && el.offsetTop - $('#setMain').scrollTop < 60) cur = k;
    }
    $('#setNav')
      .querySelectorAll('button')
      .forEach((b) => b.setAttribute('aria-current', b.dataset.sn === cur));
  });
  /* find a setting: every word must match a setting's label, its help text, its options or its section; the rest is hidden */
  $('#setQ').oninput = (e) => {
    const words = e.target.value.trim().toLowerCase().split(/\s+/).filter(Boolean),
      main = $('#setMain');
    main.classList.toggle('sq', words.length > 0);
    const txt = (el) =>
      (
        el.textContent +
        ' ' +
        [...el.querySelectorAll('[data-tip]')].map((x) => x.dataset.tip).join(' ') +
        ' ' +
        ((el.dataset && el.dataset.tip) || '')
      ).toLowerCase();
    const has = (t) => words.every((w) => t.includes(w));
    let n = 0,
      first = null;
    main.querySelectorAll('.sqhit,.sqin').forEach((x) => x.classList.remove('sqhit', 'sqin'));
    if (words.length) {
      for (const sec of main.querySelectorAll('.setsec')) {
        const secT = (sec.querySelector('h3') || {}).textContent || '';
        for (const b of sec.querySelectorAll(
          ':scope > .blk, :scope > .cpane, :scope > p, :scope > div',
        )) {
          const bh = b.querySelector('h3'),
            bT = (secT + ' ' + (bh ? bh.textContent : '')).toLowerCase();
          const items = [...b.querySelectorAll('label, tr, .chk')];
          let hitB = false;
          if (words.every((w) => bT.includes(w))) {
            hitB = true;
            items.forEach((x) => x.classList.add('sqhit'));
            n += Math.max(1, items.length);
          } else
            for (const it of items) {
              if (has(txt(it) + ' ' + bT)) {
                it.classList.add('sqhit');
                hitB = true;
                n++;
                first = first || it;
              }
            }
          if (hitB) {
            b.classList.add('sqin');
            sec.classList.add('sqin');
            first = first || b;
          }
        }
      }
    }
    $('#setNone').hidden = !words.length || n > 0;
    $('#setNone').textContent = n ? '' : 'No setting matches “' + e.target.value.trim() + '”.';
    if (first) first.scrollIntoView({ block: 'center' });
  };
  /* ---------- the next step: one button that always says what to do next and does it ---------- */
  let nxtT = null;
  function nextSoon() {
    clearTimeout(nxtT);
    nxtT = setTimeout(nextRender, 250);
  }
  function nextState() {
    const G = G2(),
      j = G.job,
      R = window.WBProgram ? WBProgram.plan() : null,
      ws = document.body.classList.contains('ws-control')
        ? 'control'
        : document.body.classList.contains('ws-program')
          ? 'program'
          : 'design';
    if (j && (j.state === 'run' || j.state === 'paused'))
      return {
        k: 'Running',
        t: j.state === 'paused' ? 'Paused: open the run screen' : 'Open the run screen',
        cls: '',
        fn: () => {
          location.hash = 'control';
          setTimeout(() => {
            const b = document.querySelector('#cRun,#jOpenRun');
            if (window.WBControl && WBControl.openRun) WBControl.openRun();
            else if (b) b.click();
          }, 80);
        },
      };
    if (part.pts.length < 2)
      return {
        k: 'Next',
        t: 'Draw the part (or pick a shape)',
        fn: () => {
          location.hash = 'design';
          setMode('draw');
        },
      };
    const derr = C.iss.filter((x) => x.lvl === 'err');
    if (derr.length)
      return {
        k: 'Fix',
        t: `${derr.length} problem${derr.length > 1 ? 's' : ''} in the drawing`,
        cls: 'err',
        fn: () => {
          location.hash = 'design';
          showTab('check');
        },
      };
    if (mcJob) return { k: 'Wait', t: 'Checking on the machine…', dis: true };
    if (mcRes && (mcRes.coll || mcRes.errors.length))
      return {
        k: 'Fix',
        t: mcRes.coll
          ? `Bend at point ${mcRes.hit && mcRes.hit.pt} hits the ${mcRes.hit ? mcRes.hit.prim : 'machine'}`
          : "A bend can't be made",
        cls: 'err',
        fn: () => {
          location.hash = 'design';
          setTimeout(fxOpen, 100);
        },
      };
    const sent = j && j.meta && j.meta.plan && R && WBProgram.gcode() === j.meta.sig;
    if (!sent) {
      if (ws !== 'program')
        return {
          k: 'Next',
          t: 'Check the plan in Program',
          fn: () => {
            location.hash = 'program';
          },
        };
      if (!R) return { k: 'Wait', t: 'Simulating…', dis: true };
      if (R.coll)
        return {
          k: 'Fix',
          t: 'Find a better plan or change the part',
          cls: 'err',
          fn: () => {
            const b = document.querySelector('[data-adv="search"]');
            if (b) b.click();
          },
        };
      return { k: 'Next', t: 'Send to Control', fn: () => $('#pSend').click() };
    }
    if (!G.connected)
      return {
        k: 'Next',
        t: 'Connect the machine',
        fn: () => {
          location.hash = 'control';
          setTimeout(() => {
            const b = $('#cConnect');
            if (b) b.focus();
          }, 100);
        },
      };
    if (j && j.state === 'done')
      return {
        k: 'Done',
        t: 'Part finished: measure it or run another',
        cls: 'ok',
        fn: () => {
          location.hash = 'control';
          if (WBControl.openRun) WBControl.openRun();
        },
      };
    return {
      k: 'Next',
      t: 'Start the part (check list first)',
      fn: () => {
        location.hash = 'control';
        if (WBControl.openRun) WBControl.openRun();
        setTimeout(() => {
          const b = $('#rStart');
          if (b) b.click();
        }, 150);
      },
    };
  }
  function nextRender() {
    const b = $('#bNext');
    if (!b) return;
    let s;
    try {
      s = nextState();
    } catch (e) {
      b.hidden = true;
      return;
    }
    b.hidden = false;
    b.className = 'nxt' + (s.cls ? ' ' + s.cls : '');
    b.disabled = !!s.dis;
    $('#bNextK').textContent = s.k;
    $('#bNextT').textContent = s.t;
    b.title = s.t;
    b.onclick = s.fn || null;
  }
  setInterval(nextRender, 1500);
  window.addEventListener('hashchange', nextSoon);
  window.addEventListener('wb:plan', nextSoon);
  /* ---------- family table: rows of parameter values; apply one, or save each as its own part ---------- */
  function famOpen() {
    const ps = part.params || [];
    if (!ps.length) return toast('Add a parameter first (for example W), and use it in a lock');
    const fam = part.family || { rows: [] };
    const head = `<tr><th>Name</th>${ps.map((q) => `<th class="mono">${esc(q.n)}</th>`).join('')}<th></th></tr>`;
    const row = (r, i) =>
      `<tr><td><input class="ti" data-fn="${i}" value="${esc(r.name)}" aria-label="Row name"></td>${ps.map((q) => `<td><input class="ti mono" type="number" step="any" data-fr="${i}" data-fk="${esc(q.n)}" value="${r.v[q.n] != null ? fmt(r.v[q.n], 4) : ''}" aria-label="${esc(q.n)} in ${esc(r.name)}"></td>`).join('')}<td style="white-space:nowrap"><button class="btn sm" data-fa="${i}">Apply</button> <button class="btn sm danger" data-fd="${i}" aria-label="Delete row" data-tip="Delete row"><svg class="ic" aria-hidden="true"><use href="#i-x"/></svg></button></td></tr>`;
    openModal(
      'Family table',
      `<p class="hint" style="margin:0 0 8px">Each row is one size of this part. Apply shows it here; Save every row adds them all to the library as separate parts. Empty cells keep the current value.</p>
    <div class="scroll" style="max-height:50vh;overflow:auto"><table class="ptab" id="famT"><thead>${head}</thead><tbody>${fam.rows.map(row).join('')}</tbody></table></div>
    <div class="row" style="margin-top:8px"><button class="btn sm" id="famAdd">Add a row with the current values</button><span style="flex:1"></span><button class="btn sm pri" id="famSave"${fam.rows.length ? '' : ' disabled'}>Save every row to the library</button></div><p class="hint" id="famMsg"></p>`,
    );
  }
  function famSet(fn) {
    const f = JSON.parse(JSON.stringify(part.family || { rows: [] }));
    fn(f);
    part.family = f.rows.length ? f : undefined;
    if (!part.family) delete part.family;
    commit('Family table');
    famOpen();
  }
  function famApplyRow(r) {
    for (const q of part.params || []) if (r.v[q.n] != null) q.v = r.v[q.n];
    consSolve(0);
  }
  $('#mbody').addEventListener('change', (e) => {
    const t = e.target;
    if (t.dataset.fn != null)
      famSet((f) => {
        f.rows[+t.dataset.fn].name = t.value.trim().slice(0, 40) || 'Size';
      });
    else if (t.dataset.fr != null) {
      const v = parseFloat(t.value);
      famSet((f) => {
        const r = f.rows[+t.dataset.fr];
        if (isFinite(v)) r.v[t.dataset.fk] = v;
        else delete r.v[t.dataset.fk];
      });
    }
  });
  $('#mbody').addEventListener('click', async (e) => {
    const t = e.target.closest('button');
    if (!t || !$('#famT')) return;
    if (t.id === 'famAdd')
      famSet((f) => {
        const v = {};
        for (const q of part.params || []) v[q.n] = q.v;
        f.rows.push({ name: 'Size ' + (f.rows.length + 1), v });
      });
    else if (t.dataset.fd != null)
      famSet((f) => {
        f.rows.splice(+t.dataset.fd, 1);
      });
    else if (t.dataset.fa != null) {
      const r = (part.family || { rows: [] }).rows[+t.dataset.fa];
      if (!r) return;
      famApplyRow(r);
      commit(`Family: ${r.name}`);
      closeModal();
      toast(`Showing “${r.name}”`);
    } else if (t.id === 'famSave') {
      const keep = JSON.stringify(part),
        rows = (part.family || { rows: [] }).rows;
      let n = 0,
        bad = [];
      for (const r of rows) {
        part = JSON.parse(keep);
        famApplyRow(r);
        C = compute();
        if (consErr || C.iss.some((x) => x.lvl === 'err')) bad.push(r.name);
        try {
          await libSaveRaw(part.pts, `${JSON.parse(keep).name} ${r.name}`);
          n++;
        } catch (err) {
          bad.push(r.name);
        }
      }
      part = JSON.parse(keep);
      update();
      renderLib();
      $('#famMsg').textContent =
        `Saved ${n} part${n === 1 ? '' : 's'} to the library.${bad.length ? ` Check ${bad.join(', ')}: the drawing has errors at that size.` : ''}`;
    }
  });
  $('#famOpen').onclick = famOpen;
  /* ---------- mirrored copy, duplicate, close the shape ---------- */
  function newFrom(pts, name, label) {
    const keep = part;
    part = {
      name,
      material: keep.material,
      wireD: keep.wireD,
      pts,
      ...(keep.params ? { params: JSON.parse(JSON.stringify(keep.params)) } : {}),
      ...(keep.closed ? { closed: true } : {}),
    };
    sel = -1;
    commit(label);
    fit(HOME);
    toast(`${label}. Ctrl+Z goes back to “${keep.name}”.`);
  }
  $('#tMirCopy').onclick = () => {
    if (part.pts.length < 2) return toast('Nothing to mirror yet');
    newFrom(
      part.pts.map((p) => ({ x: p.x, y: rnd(-p.y) || 0, z: p.z, r: p.r })),
      part.name + ' (mirrored)',
      'Mirrored copy',
    );
  };
  $('#tDup').onclick = () => {
    if (!part.pts.length) return toast('Nothing to copy yet');
    newFrom(
      part.pts.map((p) => ({ x: p.x, y: p.y, z: p.z, r: p.r })),
      part.name + ' copy',
      'Duplicate',
    );
  };
  $('#tClose').onclick = () => {
    const n = part.pts.length;
    if (n < 3) return toast('Draw at least two straights first');
    const a = part.pts[0],
      b = part.pts[n - 1],
      d = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
    if (d > 0.01) part.pts.push({ x: a.x, y: a.y, z: a.z, r: M.defR });
    part.closed = true;
    sel = -1;
    commit('Close the shape');
    toast(
      'The ends meet at the first point. Leave a small gap or overlap there for the joint if you need one.',
    );
  };
  /* ---------- help: tour, keyboard shortcuts, self-test ---------- */
  $('#bHelp').onclick = (e) => {
    let m = $('#helpM');
    if (m) {
      m.remove();
      return;
    }
    m = document.createElement('div');
    m.id = 'helpM';
    m.className = 'helpm';
    const r = e.currentTarget.getBoundingClientRect();
    m.style.right = Math.max(8, innerWidth - r.right) + 'px';
    m.style.top = r.bottom + 4 + 'px';
    m.style.position = 'fixed';
    m.innerHTML =
      '<button class="frmi" data-h="first-run"><span>Replay getting started tour</span></button><button class="frmi" data-h="rules"><span>How this machine collides</span></button><button class="frmi" data-h="tour"><span>Tour of this workspace</span></button><button class="frmi" data-h="keys"><span>Keyboard shortcuts</span><kbd>?</kbd></button><button class="frmi" data-h="test"><span>Run the self-test</span></button>';
    document.body.appendChild(m);
    m.firstElementChild.focus();
    m.onclick = (ev) => {
      const b = ev.target.closest('[data-h]');
      if (!b) return;
      m.remove();
      if (b.dataset.h === 'first-run') window.dispatchEvent(new Event('wb:first-run-tour'));
      else ({ tour: tourStart, keys: keysOpen, test: selfTest, rules: rulesOpen })[b.dataset.h]();
    };
    setTimeout(
      () =>
        document.addEventListener(
          'pointerdown',
          function f(ev) {
            if (!ev.target.closest('#helpM,#bHelp')) {
              const x = $('#helpM');
              if (x) x.remove();
              document.removeEventListener('pointerdown', f, true);
            }
          },
          true,
        ),
      0,
    );
  };
  function keysOpen() {
    const K = (k) =>
      k
        .split('+')
        .map((x) => `<kbd>${esc(x)}</kbd>`)
        .join('+');
    const grp = (t, rows) =>
      `<div><h4>${t}</h4><dl>${rows.map(([k, d]) => `<dt>${K(k)}</dt><dd style="margin:0">${esc(d)}</dd>`).join('')}</dl></div>`;
    openModal(
      'Keyboard shortcuts',
      `<div class="keys">${grp('Design', [
        ['S', 'Select'],
        ['L', 'Line (draw)'],
        ['M', 'Measure'],
        ['R', 'Bend radius of the selected bend'],
        ['F', 'Fit the view'],
        ['H', 'Home view'],
        ['Delete', 'Delete the selected point'],
        ['Ctrl+Z', 'Undo'],
        ['Ctrl+Shift+Z', 'Redo'],
        ['Ctrl+Y', 'Redo'],
        ['Ctrl+S', 'Save the part'],
        ['?', 'This sheet'],
      ])}
    ${grp('While drawing', [
      ['0-9', 'Type a length for the next straight'],
      ['Enter', 'Place the point'],
      ['P', 'Pick another plane'],
      ['Esc', 'Stop drawing'],
    ])}
    ${grp('Dialogs', [
      ['Enter', 'OK / Apply'],
      ['Esc', 'Cancel'],
      ['Tab', 'Next field'],
    ])}
    ${grp('Program', [
      ['Space', 'Play / pause the simulation'],
      ['←', 'One move back'],
      ['→', 'One move on'],
      ['PageUp', 'Previous bend'],
      ['PageDown', 'Next bend'],
      ['Home', 'To the start'],
      ['End', 'To the end'],
    ])}
    ${grp('Run screen and searches', [
      ['Esc', 'Cancel a search / leave the run screen'],
      ['Enter', 'Resume at a prompt (when focused)'],
    ])}</div>`,
    );
  }
  /* one short tour per workspace (Help › Tour of this workspace); steps whose element isn't on screen are skipped */
  const TOURS = {
    design: [
      [
        '#ribbon .frg',
        'Draw the part',
        'Line draws point by point; Shapes adds coils, frames and zigzags. Press 1, 2 or 3 to pick the sketch plane.',
      ],
      [
        '#labels',
        'Change any dimension',
        'Click a length or angle on the part and type the new value. Enter applies, Tab goes to the next one.',
      ],
      [
        '#dMach',
        'Live machine check',
        'Every change is simulated on the machine in the background. When a bend hits, a suggestion with Apply appears next to it.',
      ],
      [
        '#fbb',
        'Bends in order',
        'The bar lists every straight and bend in wire order. Click one to select it; History (top) shows a picture of each step.',
      ],
    ],
    program: [
      [
        '#pTiles',
        'The plan at a glance',
        'Whether the part bends without hitting the machine, the closest approach and the cycle time.',
      ],
      [
        '#pTL',
        'Timeline',
        'Drag to scrub. Amber marks are close calls; a red mark replays the hit in slow motion from the best angle.',
      ],
      [
        '#pFC',
        'Follow or Cabinet',
        'Follow keeps the camera on the bend head; Cabinet shows the fixed parts of the machine.',
      ],
      [
        '#pSend',
        'Send to Control',
        'When the plan is clean, send it to the machine. The … menu adds it to the job queue or downloads the G-code.',
      ],
    ],
    control: [
      [
        '#cConn',
        'Connect',
        'Pick the board’s port (or try the simulator first). The first time, Automatic first setup writes every GRBL setting.',
      ],
      [
        '#cBig',
        'One button',
        'It always offers the next step: Connect, Home, Run…, Pause or Resume. Stop is beside it.',
      ],
      ['#cJog', 'Jog', 'Move each axis by hand in small steps to check positions.'],
      [
        '#cQueue',
        'Job queue',
        'Parts waiting to be made, with rod planning to use the wire with the least scrap.',
      ],
    ],
  };
  let TOUR = TOURS.design;
  /* ---------- keyboard path: toolbars are one Tab stop with arrow keys inside; Tab stays inside an open dialog ---------- */
  (function () {
    const FOC =
      'button:not([disabled]),[href],input:not([disabled]):not([type=hidden]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
    const vis = (e) => !!(e.offsetWidth || e.offsetHeight || e.getClientRects().length);
    const items = (tb) =>
      [...tb.querySelectorAll('button:not([disabled])')].filter(
        (b) => vis(b) && b.closest('[role=toolbar]') === tb,
      );
    function rove(tb, keep) {
      const L = items(tb);
      if (!L.length) return;
      let cur = L.find((b) => b.tabIndex === 0 && b !== L[0] && b.dataset.rv) || L[0];
      if (keep && L.includes(keep)) cur = keep;
      L.forEach((b) => {
        b.tabIndex = b === cur ? 0 : -1;
        b.dataset.rv = '1';
      });
    }
    const init = () => document.querySelectorAll('[role=toolbar]').forEach((tb) => rove(tb));
    setTimeout(init, 600);
    setInterval(init, 4000);
    document.addEventListener('focusin', (e) => {
      const tb = e.target.closest && e.target.closest('[role=toolbar]');
      if (tb && e.target.tagName === 'BUTTON') rove(tb, e.target);
    });
    document.addEventListener(
      'keydown',
      (e) => {
        const tb = e.target.closest && e.target.closest('[role=toolbar]');
        if (
          tb &&
          e.target.tagName === 'BUTTON' &&
          ['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(e.key)
        ) {
          const L = items(tb),
            i = L.indexOf(e.target);
          if (i < 0) return;
          e.preventDefault();
          const n =
            e.key === 'Home'
              ? 0
              : e.key === 'End'
                ? L.length - 1
                : (i + (e.key === 'ArrowRight' ? 1 : -1) + L.length) % L.length;
          L[n].focus();
          return;
        }
        if (e.key !== 'Tab') return;
        const open = ['#srchOv', '#setOv', '#modal', '#wiz', '#pfOv', '#cw', '#run', '#cmd']
          .map((q) => document.querySelector(q))
          .filter((d) => d && !d.hidden && vis(d));
        const d = document.querySelector('#tourCard') || open[0];
        if (!d) return;
        const F = [...d.querySelectorAll(FOC)].filter(vis);
        if (!F.length) return;
        const a = document.activeElement;
        if (!d.contains(a)) {
          e.preventDefault();
          F[0].focus();
          return;
        }
        if (e.shiftKey && a === F[0]) {
          e.preventDefault();
          F[F.length - 1].focus();
        } else if (!e.shiftKey && a === F[F.length - 1]) {
          e.preventDefault();
          F[0].focus();
        }
      },
      true,
    );
  })();
  let tourI = -1;
  function tourWs() {
    const b = document.body.classList;
    return b.contains('ws-program') ? 'program' : b.contains('ws-control') ? 'control' : 'design';
  }
  function tourStart(ws) {
    ws = ws || tourWs();
    TOUR = TOURS[ws] || TOURS.design;
    tourI = 0;
    setTimeout(tourShow, 200);
  }
  function tourEnd() {
    tourI = -1;
    ['tourBox', 'tourCard'].forEach((id) => {
      const e = $('#' + id);
      if (e) e.remove();
    });
    document.querySelectorAll('.tourdim').forEach((e) => e.remove());
  }
  function tourShow() {
    if (tourI < 0) return;
    if (tourI >= TOUR.length) return tourEnd();
    const [sel, t, d] = TOUR[tourI],
      el = document.querySelector(sel);
    if (!el || !el.getClientRects().length) {
      tourI++;
      return tourShow();
    }
    let box = $('#tourBox'),
      card = $('#tourCard');
    if (!box) {
      box = document.createElement('div');
      box.id = 'tourBox';
      box.className = 'tour';
      document.body.appendChild(box);
    }
    if (!card) {
      card = document.createElement('div');
      card.id = 'tourCard';
      card.className = 'tourc';
      card.setAttribute('role', 'dialog');
      card.setAttribute('aria-live', 'polite');
      document.body.appendChild(card);
    }
    const r = el.getBoundingClientRect(),
      pad = 6;
    Object.assign(box.style, {
      left: r.left - pad + 'px',
      top: r.top - pad + 'px',
      width: r.width + 2 * pad + 'px',
      height: r.height + 2 * pad + 'px',
    });
    /* dim everything except the spotlight with four panels around it */
    let dims = [...document.querySelectorAll('.tourdim')];
    while (dims.length < 4) {
      const d = document.createElement('div');
      d.className = 'tourdim';
      document.body.appendChild(d);
      dims.push(d);
    }
    const L = Math.max(0, r.left - pad),
      T = Math.max(0, r.top - pad),
      R = Math.min(innerWidth, r.right + pad),
      B = Math.min(innerHeight, r.bottom + pad);
    [
      [0, 0, innerWidth, T],
      [0, B, innerWidth, innerHeight - B],
      [0, T, L, B - T],
      [R, T, innerWidth - R, B - T],
    ].forEach(([x, y, w, h], k) =>
      Object.assign(dims[k].style, {
        left: x + 'px',
        top: y + 'px',
        width: Math.max(0, w) + 'px',
        height: Math.max(0, h) + 'px',
      }),
    );
    card.innerHTML = `<h4>${esc(t)} <span class="hint">${tourI + 1} of ${TOUR.length}</span></h4><p>${esc(d)}</p><div class="row"><button class="btn sm" id="tourX">Skip</button>${tourI ? '<button class="btn sm" id="tourB">Back</button>' : ''}<button class="btn sm pri" id="tourN">${tourI === TOUR.length - 1 ? 'Done' : 'Next'}</button></div>`;
    const cw = card.offsetWidth,
      ch = card.offsetHeight;
    let x = Math.min(window.innerWidth - cw - 12, Math.max(12, r.left)),
      y = r.bottom + 14;
    if (y + ch > window.innerHeight - 12) y = Math.max(12, r.top - ch - 14);
    card.style.left = x + 'px';
    card.style.top = y + 'px';
    $('#tourN').onclick = () => {
      tourI++;
      tourShow();
    };
    $('#tourX').onclick = tourEnd;
    const b = $('#tourB');
    if (b)
      b.onclick = () => {
        tourI--;
        tourShow();
      };
    $('#tourN').focus();
  }
  window.addEventListener('resize', () => {
    if (tourI >= 0) tourShow();
  });
  document.addEventListener(
    'keydown',
    (e) => {
      if (tourI < 0) return;
      if (e.key === 'Escape') tourEnd();
      else if (
        e.key === 'ArrowRight' &&
        !/INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)
      ) {
        e.preventDefault();
        tourI++;
        tourShow();
      } else if (
        e.key === 'ArrowLeft' &&
        tourI > 0 &&
        !/INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)
      ) {
        e.preventDefault();
        tourI--;
        tourShow();
      }
    },
    true,
  );
  /* self-test: quick checks of the parts that matter, so an update that breaks something shows up */
  async function selfTest() {
    const res = [],
      T0 = performance.now();
    openModal(
      'Self-test',
      '<ul class="stl" id="stl"><li><span></span><span>Running…</span><span></span></li></ul>',
    );
    const show = () => {
      const e = $('#stl');
      if (e)
        e.innerHTML =
          res
            .map(
              (r) =>
                `<li><span class="${r.ok ? 'ok' : 'bad'}">${r.ok ? '✓' : '✕'}</span><span>${esc(r.t)}${r.d ? ` <span class="hint">${esc(r.d)}</span>` : ''}</span><span class="hint">${r.ms != null ? r.ms + ' ms' : ''}</span></li>`,
            )
            .join('') +
          (res.length < 9
            ? '<li><span></span><span class="hint">Running…</span><span></span></li>'
            : '');
    };
    const t = async (name, fn) => {
      const a = performance.now();
      let ok = false,
        d = '';
      try {
        const r = await fn();
        ok = r !== false;
        d = typeof r === 'string' ? r : '';
      } catch (e) {
        d = e.message || String(e);
      }
      res.push({ t: name, ok, d, ms: Math.round(performance.now() - a) });
      show();
    };
    const ref = {
      name: 'Self-test bracket',
      material: 'Spring steel',
      wireD: 2,
      pts: [
        [0, 0, 0],
        [60, 0, 0],
        [60, 40, 0],
        [60, 40, 35],
        [20, 40, 35],
        [20, 75, 35],
      ].map((p) => ({ x: p[0], y: p[1], z: p[2], r: 2.5 })),
    };
    await t('Storage works', () => {
      localStorage.setItem('wirecam.selftest', '1');
      const ok = localStorage.getItem('wirecam.selftest') === '1';
      localStorage.removeItem('wirecam.selftest');
      return ok;
    });
    await t('Design checks a reference part', () => {
      const keep = part;
      part = JSON.parse(JSON.stringify(ref));
      const c = compute();
      part = keep;
      C = compute();
      const e = c.iss.filter((x) => x.lvl === 'err');
      return e.length ? false : `${c.bends} bends, ${fmt(c.dev, 1)} mm`;
    });
    const P = WBProgram.profile();
    let R1 = null;
    await t('Simulation plans the reference part', () => {
      R1 = WBSim.plan(ref, P, { record: true });
      return R1.moves.length > 5
        ? `${R1.moves.length} moves, ${R1.coll} collision${R1.coll === 1 ? '' : 's'}`
        : false;
    });
    await t('Replay gives the same plan', () => {
      const R2 = WBSim.plan(ref, P, { replay: JSON.parse(JSON.stringify(R1.trace)) });
      return (
        R2.moves.length === R1.moves.length &&
        R2.coll === R1.coll &&
        Math.abs(R2.time - R1.time) < 1e-9
      );
    });
    await t('G-code is plain ASCII with a feed on every move', () => {
      const g = WBSim.gcode(R1);
      if (/[^\x00-\x7f]/.test(g)) return false;
      const bad = g.split('\n').filter((l) => /^G1 /.test(l) && !/ F\d/.test(l));
      return bad.length ? false : `${g.split('\n').length} lines`;
    });
    await t('Coordinated moves keep each axis inside its range', () => {
      for (const m of R1.moves) {
        const r = WBSim.moveRange(m);
        for (const a in r) if (!r[a].every(isFinite)) return false;
      }
      return `${R1.moves.filter((m) => m.multi).length} coordinated`;
    });
    await t(
      'A worker plans in the background',
      () =>
        new Promise((ok, no) => {
          const j = WBProgram.check(ref, null, { dir: 'auto' });
          const to = setTimeout(() => {
            j.cancel && j.cancel();
            no(new Error('no answer in 30 s'));
          }, 30000);
          j.then(
            (r) => {
              clearTimeout(to);
              ok(r ? `collisions ${r.coll}, closest ${fmt(r.minC, 1)} mm` : false);
            },
            (e) => {
              clearTimeout(to);
              no(e);
            },
          );
        }),
    );
    await t('Coil shape builds and passes the checks', () => {
      const g = coilGeom({ D: 30, dm: 'out', p: 12, t: 2, hand: 1, k: 8, Li: 30, Lo: 30 });
      const keep = part;
      part = { ...ref, pts: g.pts.map((q) => ({ x: rnd(q.x), y: rnd(q.y), z: rnd(q.z), r: q.r })) };
      const c = compute();
      part = keep;
      C = compute();
      return c.iss.some((x) => x.lvl === 'err') ? false : `${g.N} arcs`;
    });
    await t('Machine model loaded', () => {
      const r = R1 && R1.M && R1.M.prims ? R1.M.prims.length : 0;
      return r >= 25 &&
        R1.M.prims.some((q) => /tower cover|BH-21/i.test(q.n) || /^(BH-|RQ-)/.test(q.n))
        ? `${r} collision shapes`
        : false;
    });
    show();
    const all = res.every((r) => r.ok),
      e = $('#stl');
    if (e)
      e.insertAdjacentHTML(
        'beforeend',
        `<li><span class="${all ? 'ok' : 'bad'}">${all ? '✓' : '✕'}</span><b>${all ? 'All checks passed' : 'Some checks failed'}</b><span class="hint">${Math.round(performance.now() - T0)} ms</span></li>`,
      );
  }
  function newBlank() {
    if (typeof cmdS !== 'undefined' && cmdS) cmdClose(false);
    const had = part.pts.length;
    part = { name: 'Untitled part', material: part.material, wireD: part.wireD, pts: [] };
    measL = [];
    mCur = [];
    sel = -1;
    commit('New part');
    fit(HOME);
    setMode('draw');
    toast(had ? 'New empty part. Ctrl+Z brings the previous one back.' : 'New empty part');
  }

  /* ---------- SHAPES (ribbon): parametric shapes with a live preview in the view; OK replaces the wire ---------- */
  const shLS = () => LS.get('wirecam.shapes') || {};
  const legD = () => Math.max(30, Math.ceil((M.minEnd || 0) + 5));
  const SHAPES = {
    coil: {
      name: 'Coil',
      f: () => [
        ['D', 'Coil Ø', 'mm', 30],
        [
          'dm',
          'Ø measured',
          '',
          'out',
          [
            ['out', 'Outside'],
            ['mean', 'Mean'],
            ['in', 'Inside'],
          ],
        ],
        ['p', 'Pitch', 'mm', 12],
        ['t', 'Turns', '', 2],
        [
          'hand',
          'Winding',
          '',
          1,
          [
            [1, 'Right hand'],
            [-1, 'Left hand'],
          ],
        ],
        [
          'k',
          'Arcs per turn',
          '',
          8,
          [
            [4, '4'],
            [6, '6'],
            [8, '8'],
            [12, '12'],
          ],
        ],
        ['Li', 'Lead-in leg', 'mm', legD()],
        ['Lo', 'Tail leg', 'mm', legD()],
      ],
      gen: (o) => coilGeom(o).pts,
    },
    rect: {
      name: 'Rectangle frame',
      f: () => [
        ['W', 'Width', 'mm', 80],
        ['H', 'Height', 'mm', 50],
        ['g', 'End gap', 'mm', 4],
      ],
      gen: (p) =>
        [
          [p.W / 2, 0],
          [p.W, 0],
          [p.W, p.H],
          [0, p.H],
          [0, 0],
          [p.W / 2 - p.g, 0],
        ].map(([x, y]) => V3(x, y, 0)),
    },
    poly: {
      name: 'Polygon',
      f: () => [
        ['N', 'Sides', '', 6],
        ['s', 'Side', 'mm', 40],
        ['g', 'End gap', 'mm', 4],
      ],
      gen: (p) => {
        const N = clamp(Math.round(p.N), 3, 40),
          R = p.s / (2 * Math.sin(Math.PI / N)),
          v = [];
        for (let k = 0; k < N; k++) {
          const a = -Math.PI / 2 - Math.PI / N + (k * 2 * Math.PI) / N;
          v.push(V3(R * Math.cos(a), R * Math.sin(a), 0));
        }
        const u = v[1].clone().sub(v[0]).normalize(),
          h = p.s / 2,
          g = clamp(p.g, 0, h * 0.9),
          pts = [v[0].clone().addScaledVector(u, h)];
        for (let k = 1; k < N; k++) pts.push(v[k]);
        pts.push(v[0]);
        pts.push(v[0].clone().addScaledVector(u, h - g));
        return pts;
      },
    },
    zig: {
      name: 'Zigzag',
      f: () => [
        ['A', 'Height', 'mm', 40],
        ['P', 'Pitch', 'mm', 60],
        ['n', 'Peaks', '', 4],
        ['L', 'End legs', 'mm', legD()],
      ],
      gen: (p) => {
        const k = Math.max(1, Math.round(p.n)) * 2,
          pts = [V3(-p.L, 0, 0)];
        for (let i = 0; i <= k; i++) pts.push(V3((i * p.P) / 2, i % 2 ? p.A : 0, 0));
        pts.push(V3((k * p.P) / 2 + p.L, 0, 0));
        return pts;
      },
    },
    brk: {
      name: 'Bracket',
      f: () => [
        ['a', 'First leg', 'mm', 60],
        ['b', 'Width', 'mm', 40],
        ['c', 'Height', 'mm', 35],
        ['d', 'Return', 'mm', 40],
        ['e', 'Last leg', 'mm', 35],
      ],
      gen: (p) =>
        [
          [0, 0, 0],
          [p.a, 0, 0],
          [p.a, p.b, 0],
          [p.a, p.b, p.c],
          [p.a - p.d, p.b, p.c],
          [p.a - p.d, p.b + p.e, p.c],
        ].map((q) => V3(...q)),
    },
  };

  /* Coil: the helix is drawn as k arcs per turn. Each arc is one bend whose radius is the coil radius, so Program makes it
   by step bending; arcs meet tangentially at the middle of each polygon side (no straight in between), and the head rolls
   a little between arcs to lay in the pitch. */
  function coilGeom(o) {
    const d = part.wireD,
      Dm = o.dm === 'out' ? o.D - d : o.dm === 'in' ? o.D + d : o.D,
      Rh = Math.max(0.5, Dm / 2),
      k = clamp(Math.round(o.k || 8), 3, 36),
      N = Math.max(1, Math.round(o.t * k)),
      h = +o.hand < 0 ? -1 : 1,
      p = Math.max(0, o.p);
    const Rv = Rh / Math.cos(Math.PI / k),
      V = (i) => {
        const a = (h * i * 2 * Math.PI) / k;
        return V3(Rv * Math.cos(a), Rv * Math.sin(a), (p * i) / k);
      };
    const v0 = V(0),
      v1 = V(1),
      v2 = V(2),
      v3 = V(3),
      u = v1.clone().sub(v0).normalize(),
      w = v2.clone().sub(v1).normalize(),
      th = u.angleTo(w),
      l = v1.distanceTo(v0);
    const R = l / 2 / Math.tan(th / 2),
      r = Math.floor((R - 0.005) * 1000) / 1000;
    const n1 = u.clone().cross(w).normalize(),
      n2 = w.clone().cross(v3.clone().sub(v2).normalize()).normalize(),
      roll = n1.angleTo(n2) / DEG;
    const pts = [v0.clone().add(v1).multiplyScalar(0.5).addScaledVector(u, -Math.max(0, o.Li))];
    for (let i = 1; i <= N; i++) pts.push(V(i));
    const a = V(N),
      b = V(N + 1);
    pts.push(
      a
        .clone()
        .add(b)
        .multiplyScalar(0.5)
        .addScaledVector(b.clone().sub(a).normalize(), Math.max(0, o.Lo)),
    );
    pts.forEach((q, i) => (q.r = i === 0 || i === pts.length - 1 ? M.defR : r));
    return { pts, r, R, th, k, N, turns: N / k, Dm, Rh, roll, p };
  }

  var SH = null;
  function shapeOpen(id) {
    const def = SHAPES[id];
    if (!def) return;
    if (mode !== 'select') setMode('select');
    if (typeof cmdS !== 'undefined' && cmdS) cmdClose(false);
    const saved = shLS()[id] || {},
      o = {};
    def.f().forEach(([k, , , v]) => (o[k] = saved[k] != null ? saved[k] : v));
    SH = {
      id,
      o,
      snap: JSON.stringify(part),
      had: part.pts.length > 0,
      fitB: 0,
      chk: null,
      chkRes: null,
      search: null,
    };
    cmdOpen(
      def.name,
      'shape',
      '<div id="shBody"></div>',
      () => {
        const s = SH;
        shCancelChk();
        SH = null;
        const x = shLS();
        x[s.id] = s.o;
        LS.set('wirecam.shapes', x);
        if (!part.name || part.name === 'Untitled part' || !s.had) part.name = def.name;
        commit(shLabel(s));
        fit(HOME);
        return true;
      },
      () => {
        shCancelChk();
        part = JSON.parse(SH.snap);
        SH = null;
        update();
      },
    );
    cmdPlace('right');
    shapeRender(true);
    shapeApply(true);
  }
  function shLabel(s) {
    const o = s.o;
    if (s.id === 'coil') {
      const g = coilGeom(o);
      return `Coil Ø${fmt(o.D, 1)} × ${fmt(g.turns, 2)} turns, pitch ${fmt(o.p, 1)}`;
    }
    return 'Shape: ' + SHAPES[s.id].name;
  }
  function shapeApply(first) {
    if (!SH) return;
    const g = SHAPES[SH.id].gen(SH.o),
      r0 = M.defR;
    part.pts = g.map((q) => ({
      x: rnd(q.x),
      y: rnd(q.y),
      z: rnd(q.z),
      r: +(q.r != null ? q.r : r0),
    }));
    part.cons = [];
    part.corr = null;
    delete part.id;
    sel = -1;
    update(true);
    const b = bounds(),
      sz = b.getSize(V3()).length();
    if (first || !SH.fitB || sz > SH.fitB * 1.35 || sz < SH.fitB * 0.6) {
      SH.fitB = sz;
      fit(HOME);
    }
    shapeInfo();
    shCheckSoon();
  }
  function shapeRender() {
    if (!SH) return;
    const def = SHAPES[SH.id],
      o = SH.o;
    $('#shBody').innerHTML =
      (SH.had
        ? `<p class="hint" style="margin:0">Replaces the current wire. Ctrl+Z brings it back.</p>`
        : '') +
      `<div class="fcf">${def
        .f()
        .map(([k, l, u, , opts]) =>
          opts
            ? opts.length <= 3
              ? `<div class="besel sm${opts.length === 3 ? ' b3' : ''}" role="radiogroup" aria-label="${esc(l)}">${opts.map(([v, t]) => `<button role="radio" aria-checked="${String(o[k]) === String(v)}" class="${String(o[k]) === String(v) ? 'on' : ''}" data-shk="${k}" data-shv="${v}"><b>${esc(t)}</b></button>`).join('')}</div>`
              : `<label>${esc(l)}<span><select class="ti" data-shk="${k}">${opts.map(([v, t]) => `<option value="${v}"${String(o[k]) === String(v) ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select></span></label>`
            : `<label>${esc(l)}<span><input class="ti" type="number" step="any" min="0" data-shk="${k}" value="${fmt(o[k], 3)}">${u ? ' ' + u : ''}</span></label>`,
        )
        .join('')}</div>` +
      (SH.id === 'coil'
        ? `<div class="shsec">STEP BENDING</div><div class="beinfo" id="shInfo"></div><div class="shsec">ON THE MACHINE</div><div class="shchk" id="shChk"></div>`
        : `<div class="beinfo" id="shInfo"></div>`);
  }
  function shapeInfo() {
    const el = $('#shInfo');
    if (!el || !SH) return;
    if (SH.id !== 'coil') {
      el.innerHTML = `<span>${C.bends} bends · ${fmt(C.dev, 1)} mm of wire</span>${C.iss
        .filter((x) => x.lvl === 'err')
        .slice(0, 2)
        .map((x) => `<span class="err">${esc(x.msg)}</span>`)
        .join('')}`;
      return;
    }
    const o = SH.o,
      g = coilGeom(o),
      { T, P } = stepTool(),
      d = part.wireD,
      Rc = T ? T.Rc : M.defR,
      mOf = (Dm) => (o.dm === 'out' ? Dm + d : o.dm === 'in' ? Dm - d : Dm),
      out = [];
    const sp = T && window.WBSim ? WBSim.stepPlan(g.r, g.th, T, P) : null;
    if (g.r <= Rc + 0.01)
      out.push(
        `<span class="err">Too tight to step-bend: with Ø${fmt(d)} wire the machine radius is R ${fmt(Rc, 2)}, so the smallest coil is Ø${fmt(mOf(2 * Rc + 0.1), 1)} (${o.dm === 'out' ? 'outside' : o.dm === 'in' ? 'inside' : 'mean'}). Below that every arc comes out at R ${fmt(Rc, 2)}.</span>`,
      );
    else if (sp) {
      out.push(
        `<span><b>${g.N} arcs</b> of ${fmt(g.th / DEG, 1)}° at R ${fmt(g.r, 2)} · <b>${sp.N} steps</b> each of ${fmt(sp.d / DEG, 2)}°</span>`,
        `<span>${g.N * sp.N} steps in all · ${fmt(sp.feed, 2)} mm feed between steps · within ${fmt(sp.dev, 3)} mm of the arc</span>`,
        `<span>Head rolls ${fmt(g.roll, 2)}° between arcs to lay in the pitch</span>`,
      );
      const pr = +(P && P.pinR) || 25,
        R2 = g.Rh;
      if (2 * R2 <= pr)
        out.push(
          `<span class="err">The pins sit ${fmt(pr, 1)} mm from the bend axis and a coil this small never reaches them: mean Ø must be over ${fmt(pr, 1)} mm.</span>`,
        );
      else {
        const phi = (2 * Math.asin(pr / (2 * R2))) / DEG;
        out.push(
          phi > 100
            ? `<span class="warn">The pins push ${fmt(phi, 0)}° back along the coil (they sit ${fmt(pr, 1)} mm from the bend axis), so the finished part of the coil carries the force. Expect the Ø to open a little; measure and correct after the first part.</span>`
            : `<span class="mute">The pins push ${fmt(phi, 0)}° back along the coil.</span>`,
        );
      }
    } else
      out.push(
        '<span class="mute">Step plan not available: open the Program workspace once.</span>',
      );
    out.push(
      `<span class="mute">${fmt(g.turns, 3)} turns · mean Ø ${fmt(g.Dm, 2)} · ${fmt(C.dev, 1)} mm of wire</span>`,
    );
    if (o.p < d * 1.05)
      out.push(
        `<span class="warn">Pitch below ${fmt(d * 1.05, 2)} mm: the turns touch each other.</span>`,
      );
    if (Math.abs(g.turns - o.t) > 1e-6)
      out.push(`<span class="mute">Turns round to whole arcs (1/${g.k} turn).</span>`);
    const e = C.iss.find((x) => x.lvl === 'err');
    if (e) out.push(`<span class="err">${esc(e.msg)}</span>`);
    el.innerHTML = out.join('');
  }
  /* machine check: runs the Program planner on the previewed coil, chunked so the page stays responsive */
  let shT = null;
  function shCancelChk() {
    clearTimeout(shT);
    if (SH && SH.chk && SH.chk.cancel) SH.chk.cancel();
    if (SH) SH.chk = null;
  }
  function shCheckSoon() {
    if (!SH || SH.id !== 'coil' || SH.search) return;
    shCancelChk();
    const el = $('#shChk');
    if (el) {
      el.className = 'shchk';
      el.innerHTML = '<span class="mute">Simulating…</span>';
    }
    shT = setTimeout(shCheck, 600);
  }
  function shRun(pts, onp) {
    if (!window.WBProgram || !WBProgram.check) return null;
    return WBProgram.check(
      {
        name: part.name,
        material: part.material,
        wireD: part.wireD,
        pts: pts.map((p) => ({ ...p })),
      },
      onp,
    );
  }
  function shCheck() {
    if (!SH) return;
    const el = $('#shChk');
    if (!el) return;
    const c = shRun(part.pts, (f) => {
      if (el.isConnected)
        el.innerHTML = `<span class="mute">Simulating… ${Math.round(f * 100)} %</span>`;
    });
    if (!c) {
      el.innerHTML =
        '<span class="mute">Open the Program workspace once to check the coil against the machine.</span>';
      return;
    }
    SH.chk = c;
    const me = SH;
    c.then((r) => {
      if (!r || SH !== me || me.chk !== c) return;
      me.chk = null;
      me.chkRes = r;
      shChkRender();
    }).catch((err) => {
      if (SH === me)
        el.innerHTML = `<span class="err">Check failed: ${esc(err.message || String(err))}</span>`;
    });
  }
  function shTurnOf(pt) {
    const g = coilGeom(SH.o);
    return clamp((pt - 1) / g.k, 0, g.turns);
  }
  function shChkRender() {
    const el = $('#shChk'),
      r = SH && SH.chkRes;
    if (!el || !r) return;
    const o = SH.o,
      g = coilGeom(o);
    if (!r.coll && !r.errors.length) {
      el.className = 'shchk ' + (r.warn ? 'warn' : 'ok');
      el.innerHTML = `<span class="ok"><b>Clears the machine</b>${r.warn ? ` · ${r.warn} tight spot${r.warn > 1 ? 's' : ''} (under ${fmt(r.margin, 1)} mm)` : ''}</span><span class="mute">Closest ${fmt(r.minC, 1)} mm${r.minPrim ? ' to the ' + esc(r.minPrim) : ''} · run time ${Math.floor(r.time / 60)}:${String(Math.round(r.time % 60)).padStart(2, '0')}</span>`;
      return;
    }
    el.className = 'shchk err';
    const h = r.hit,
      out = [];
    if (h) {
      const inCoil = h.pt >= 1 && h.pt <= g.N,
        tu = inCoil ? shTurnOf(h.pt) : null;
      out.push(
        `<span class="err"><b>${inCoil ? `At ${fmt(tu, 2)} turns` : h.pt > g.N ? 'On the tail feed' : 'Early'}</b>, the wire hits the ${esc(h.prim)}.</span>`,
      );
      if (/^pin/i.test(h.prim))
        out.push(
          `<span class="mute">A pin rises into the wire made so far, usually the lead-in leg swinging round. A shorter lead-in or another Ø usually clears it.</span>`,
        );
      else if (inCoil)
        out.push(
          `<span class="mute">As the coil winds, the lead-in leg and the finished turns swing round behind the nozzle. A shorter lead-in, more pitch, another Ø or fewer turns can clear it.</span>`,
        );
    }
    if (r.errors.length) out.push(`<span class="err">${esc(r.errors[0])}</span>`);
    const btn = [];
    if (r.coll)
      btn.push(`<button class="btn sm pri" data-shfix="pitch">Find settings that clear</button>`);
    if (h && h.pt > 1 && h.pt <= g.N) {
      const tt = (h.pt - 1) / g.k;
      if (tt > 0 && tt < g.turns)
        btn.push(
          `<button class="btn sm" data-shfix="turns" data-v="${tt}">Use ${fmt(tt, 2)} turns</button>`,
        );
    }
    const lmin = Math.ceil(M.minEnd || 25);
    if (h && o.Li > lmin + 0.5)
      btn.push(
        `<button class="btn sm" data-shfix="lead" data-v="${lmin}">Lead-in ${lmin} mm</button>`,
      );
    el.innerHTML = out.join('') + (btn.length ? `<div class="row">${btn.join('')}</div>` : '');
  }
  /* settings search: keeps Ø and turns, tries pitches around the current one and the shortest lead-in, nearest first.
   Failing tries stop at the first collision, so most cost a fraction of a second. */
  async function shFind() {
    if (!SH || SH.search) return;
    const me = SH,
      o = me.o,
      el = $('#shChk'),
      d = part.wireD,
      lmin = Math.ceil(M.minEnd || 25);
    me.search = true;
    shCancelChk();
    const ps = [
        ...new Set(
          [1, 0.8, 1.25, 0.65, 1.5, 2, 2.5, 3]
            .map((f) => +(o.p * f).toFixed(1))
            .filter((p) => p >= d * 1.1),
        ),
      ],
      ls = [...new Set([o.Li, lmin].filter((l) => l >= lmin - 1e-9))];
    const cands = [];
    for (const Li of ls)
      for (const p of ps)
        if (!(Li === o.Li && p === o.p))
          cands.push({ Li, p, cost: Math.abs(Math.log(p / o.p)) + (Li !== o.Li ? 0.25 : 0) });
    cands.sort((a, b) => a.cost - b.cost);
    const g0 = coilGeom(o);
    let best = null,
      bestT = me.chkRes && me.chkRes.hit && me.chkRes.hit.pt ? (me.chkRes.hit.pt - 1) / g0.k : 0,
      bestAt = null,
      n = 0;
    for (const c of cands) {
      n++;
      const q = { ...o, p: c.p, Li: c.Li },
        pts = coilGeom(q).pts.map((v) => ({ x: rnd(v.x), y: rnd(v.y), z: rnd(v.z), r: v.r }));
      const r = await new Promise((res) => {
        const ch = shRun(pts, (f) => {
          if (el.isConnected)
            el.innerHTML = `<span class="mute">Try ${n} of ${cands.length}: pitch ${fmt(c.p, 1)} mm, lead-in ${fmt(c.Li, 0)} mm… ${Math.round(f * 100)} %</span><div class="row"><button class="btn sm" data-shfix="stop">Stop</button></div>`;
        });
        if (!ch) return res(null);
        me.chk = ch;
        ch.then((x) => res(SH === me && me.search ? x : null)).catch(() => res(null));
      });
      if (SH !== me || !me.search) return;
      if (!r) break;
      if (!r.coll && !r.errors.length) {
        best = c;
        break;
      }
      if (r.hit && r.hit.pt) {
        const t = (r.hit.pt - 1) / g0.k;
        if (t > bestT) {
          bestT = t;
          bestAt = c;
        }
      }
    }
    me.search = false;
    me.chk = null;
    if (best) {
      o.p = best.p;
      o.Li = best.Li;
      shapeRender();
      shapeApply();
      toast(`Clears with pitch ${fmt(best.p, 1)} mm and a ${fmt(best.Li, 0)} mm lead-in`);
      return;
    }
    if (me.chkRes) shChkRender();
    const tt = Math.floor(bestT * g0.k + 1e-9) / g0.k;
    el.insertAdjacentHTML(
      'beforeend',
      `<span class="err">Nothing near these settings clears ${fmt(g0.turns, 2)} turns.${tt > 0 ? ` The most that clears is ${fmt(tt, 2)} turns${bestAt ? ` (pitch ${fmt(bestAt.p, 1)} mm, lead-in ${fmt(bestAt.Li, 0)} mm)` : ''}.` : ''} Another Ø often helps.</span>${tt > 0 ? `<div class="row"><button class="btn sm pri" data-shfix="set" data-t="${tt}" data-p="${bestAt ? bestAt.p : o.p}" data-l="${bestAt ? bestAt.Li : o.Li}">Use ${fmt(tt, 2)} turns</button></div>` : ''}`,
    );
  }
  $('#cmdB').addEventListener('click', (e) => {
    if (!SH) return;
    const b = e.target.closest('[data-shv]');
    if (b) {
      const k = b.dataset.shk,
        v = b.dataset.shv;
      SH.o[k] = isNaN(+v) ? v : +v;
      shapeRender();
      shapeApply();
      return;
    }
    const f = e.target.closest('[data-shfix]');
    if (!f) return;
    if (f.dataset.shfix === 'pitch') shFind();
    else if (f.dataset.shfix === 'stop') {
      SH.search = false;
      shCancelChk();
      shCheckSoon();
    } else if (f.dataset.shfix === 'turns') {
      SH.o.t = +f.dataset.v;
      shapeRender();
      shapeApply();
    } else if (f.dataset.shfix === 'lead') {
      SH.o.Li = +f.dataset.v;
      shapeRender();
      shapeApply();
    } else if (f.dataset.shfix === 'set') {
      Object.assign(SH.o, { t: +f.dataset.t, p: +f.dataset.p, Li: +f.dataset.l });
      shapeRender();
      shapeApply();
    }
  });
  $('#cmdB').addEventListener('change', (e) => {
    if (!SH) return;
    const x = e.target.closest('[data-shk]');
    if (!x || x.dataset.shv != null) return;
    const k = x.dataset.shk;
    let v = x.tagName === 'SELECT' ? x.value : num(x.value);
    if (x.tagName !== 'SELECT' && !(v >= 0)) {
      x.value = fmt(SH.o[k], 3);
      return;
    }
    if (!isNaN(+v)) v = +v;
    SH.o[k] = v;
    if (SH.search) {
      SH.search = false;
    }
    shapeApply();
  });
  $('#cmdB').addEventListener('input', (e) => {
    if (!SH) return;
    const x = e.target.closest('input[data-shk]');
    if (!x) return;
    const v = num(x.value);
    if (v >= 0 && v !== SH.o[x.dataset.shk]) {
      SH.o[x.dataset.shk] = v;
      shapeApply();
    }
  });
  $('#ribbon').addEventListener('click', (e) => {
    const b = e.target.closest('[data-shape]');
    if (b) shapeOpen(b.dataset.shape);
    if (e.target.closest('#rFix')) fxOpen();
  });
  /* ---------- geometry helper: simulates the part, finds what hits, and searches for the smallest change to the drawing
   that lets the machine bend it. Each suggestion is simulated before it is shown; picking one previews it. ---------- */
  var FX = null;
  G.fx = new THREE.Group();
  scene.add(G.fx);
  function fxCheck(pts, onp, dir, o) {
    if (!window.WBProgram || !WBProgram.check) return null;
    return WBProgram.check(
      {
        name: part.name,
        material: part.material,
        wireD: part.wireD,
        ...(part.corr ? { corr: part.corr } : {}),
        pts: pts.map((p) => ({ x: p.x, y: p.y, z: p.z, r: p.r })),
      },
      onp,
      { dir: dir || 'auto', bg: !!(FX && FX.headless) || !!(o && o.bg), quick: !!(o && o.quick) },
    );
  }
  function fxOpen() {
    if (FX && FX.headless) {
      fxStop();
      FX = null;
      FXA.st = 'idle';
      fxaEmit();
    }
    if (part.pts.length < 3) return toast('Draw a part with at least one bend first');
    if (!window.WBProgram || !WBProgram.check)
      return toast('Open the Program workspace once, then try again');
    if (mode !== 'select') setMode('select');
    if (typeof cmdS !== 'undefined' && cmdS) cmdClose(false);
    FX = {
      base: JSON.stringify(part.pts),
      fixed: 0,
      st: 'diag',
      job: null,
      cands: [],
      pick: -1,
      tok: 0,
    };
    cmdOpen(
      'Geometry helper',
      'fix',
      '<div id="fxBody" class="fxb"></div>',
      () => fxOK(),
      () => {
        fxStop();
        part.pts = JSON.parse(FX.base);
        const f = FX;
        FX = null;
        disposeG(G.fx);
        update();
        if (f.fixed)
          toast(
            `Kept ${f.fixed} change${f.fixed > 1 ? 's' : ''}. Undo reverts ${f.fixed > 1 ? 'them' : 'it'}.`,
          );
      },
    );
    cmdPlace('right');
    fxDiag();
  }
  function fxStop() {
    if (FX) {
      FX.tok++;
      if (FX.job && FX.job.cancel) FX.job.cancel();
      FX.job = null;
      if (FX.jobs) {
        FX.jobs.forEach((j) => j.cancel && j.cancel());
        FX.jobs.clear();
      }
    }
  }
  function fxBtn(t) {
    if (FX && FX.headless) return;
    $('#cmdOK').textContent = t || 'OK';
  }
  /* ---------- automatic fixes: the geometry helper run in the background when Program's best plan still fails.
   Same search as the dialog (smallest length, angle, plane or radius change; two changes together; a split), but it
   draws and changes nothing; Program lists what it found with Apply buttons (undoable). ---------- */
  let FXT = 1;
  const FXA = { st: 'idle', key: null, base: null, cands: [], split: null, second: null };
  function fxaEmit() {
    try {
      FXA.st === 'busy' ? WBBusy.set('fix', null) : WBBusy.clear('fix');
    } catch (e) {}
    try {
      window.WBProgram && WBProgram.fixUpdate && WBProgram.fixUpdate();
    } catch (e) {}
    try {
      fixChipRender();
    } catch (e) {}
  }
  /* ---------- fix chip: when the part hits the machine, the smallest change that clears is shown on the part, next to the hit ---------- */
  const fixChip = document.createElement('div');
  fixChip.className = 'fixchip';
  fixChip.hidden = true;
  fixChip.setAttribute('role', 'status');
  vp.appendChild(fixChip);
  let fixChipT = null,
    fixChipNo = '';
  const fixBad = () =>
    !!(
      mcRes &&
      mcSig === curSig() &&
      C &&
      !C.iss.some((x) => x.lvl === 'err') &&
      (mcRes.coll || mcRes.errors.some((x) => x.bend != null) || mcRes.errAt)
    );
  function fixChipSoon() {
    clearTimeout(fixChipT);
    fixChipRender();
    if (!fixBad()) return;
    fixChipT = setTimeout(() => {
      if (!fixBad() || rngDragging() || (FX && !FX.headless)) return;
      const b = JSON.stringify(part.pts);
      if (FXA.base === b && FXA.st !== 'idle') return fixChipRender();
      fxAuto('D:' + b);
    }, 500);
  }
  function fixChipAt() {
    const r = mcRes;
    if (!r) return -1;
    const pt = r.hit ? r.hit.pt : r.errAt ? r.errAt.pt : null;
    return pt != null && pt >= 0 && pt < C.n ? pt : -1;
  }
  function fixChipRender() {
    const b = JSON.stringify(part.pts),
      show =
        fixBad() &&
        FXA.base === b &&
        FXA.st !== 'idle' &&
        !(FX && !FX.headless) &&
        fixChipNo !== b &&
        fixChipAt() >= 0;
    fixChip.hidden = !show;
    if (!show) return;
    const x = `<button class="fcx" data-fc="x" aria-label="Hide this suggestion"><svg class="ic" aria-hidden="true"><use href="#i-x"/></svg></button>`;
    if (FXA.st === 'busy') {
      fixChip.className = 'fixchip busy';
      fixChip.innerHTML = `<span class="fcs" aria-hidden="true"></span><span>Looking for the smallest change that clears…</span>${x}`;
      return;
    }
    const c = FXA.cands[0];
    if (c) {
      fixChip.className = 'fixchip ok';
      fixChip.innerHTML = `<span class="fct"><b>✓ ${esc(c.desc)}</b><small>clears the machine${c.warn ? ` · ${c.warn} close call${c.warn > 1 ? 's' : ''}` : ''}</small></span><button class="btn sm pri" data-fc="0">Apply</button>${FXA.cands.length > 1 ? `<button class="btn sm" data-fc="more">${FXA.cands.length - 1} more…</button>` : ''}${x}`;
    } else {
      fixChip.className = 'fixchip none';
      fixChip.innerHTML = `<span class="fct"><b>No small change clears</b>${FXA.split ? `<small>${esc(FXA.split.desc)}</small>` : ''}</span><button class="btn sm" data-fc="helper">Geometry helper…</button>${x}`;
    }
    placeFixChip();
  }
  function placeFixChip() {
    if (fixChip.hidden) return;
    const i = fixChipAt();
    if (i < 0 || !C.P[i]) return;
    const s = scr(C.P[i]);
    if (!s.ok) {
      fixChip.style.visibility = 'hidden';
      return;
    }
    fixChip.style.visibility = '';
    const w = vp.clientWidth,
      h = vp.clientHeight,
      cw = fixChip.offsetWidth,
      ch = fixChip.offsetHeight;
    let x = s.x + 22,
      y = s.y + 18;
    if (x + cw > w - 8) x = s.x - cw - 22;
    if (y + ch > h - 60) y = s.y - ch - 18;
    x = Math.max(8, x);
    y = Math.max(8, y);
    fixChip.style.transform = `translate(${Math.round(x)}px,${Math.round(y)}px)`;
  }
  fixChip.addEventListener('click', (e) => {
    const b = e.target.closest('[data-fc]');
    if (!b) return;
    e.stopPropagation();
    const k = b.dataset.fc;
    if (k === 'x') {
      fixChipNo = JSON.stringify(part.pts);
      fixChipRender();
    } else if (k === 'more' || k === 'helper') fxOpen();
    else fxAutoApply(+k);
  });
  fixChip.addEventListener('pointerdown', (e) => e.stopPropagation());
  function fxAutoCancel() {
    if (FX && FX.headless) {
      fxStop();
      FX = null;
    }
    if (FXA.st === 'busy') FXA.st = 'idle';
  }
  function fxAuto(key) {
    if (FXA.key === key && FXA.st !== 'idle') return;
    if (FX && !FX.headless) return;
    fxAutoCancel();
    if (part.pts.length < 3 || !window.WBProgram || !WBProgram.check) return;
    const me = {
      base: JSON.stringify(part.pts),
      fixed: 0,
      st: 'diag',
      job: null,
      cands: [],
      pick: -1,
      tok: ++FXT * 1e6,
      headless: true,
    };
    FX = me;
    Object.assign(FXA, { st: 'busy', key, base: me.base, cands: [], split: null, second: null });
    fxaEmit();
    fxDiag();
    const tm = setInterval(() => {
      if (FX !== me) {
        clearInterval(tm);
        if (FXA.key === key && FXA.st === 'busy') {
          FXA.st = 'idle';
          fxaEmit();
        }
        return;
      }
      if (!['list', 'done', 'design'].includes(me.st)) return;
      clearInterval(tm);
      FX = null;
      if (JSON.stringify(part.pts) !== me.base) {
        FXA.st = 'idle';
        fxaEmit();
        return;
      }
      Object.assign(FXA, {
        st: 'done',
        cands: me.cands
          .filter((c) => c.ok)
          .slice(0, 3)
          .map((c) => ({ desc: fxDesc(c), pts: c.pts, warn: c.r.warn || 0, cost: c.c })),
        split: me.split ? { desc: fxDesc({ split: me.split.i }) } : null,
        second: me.second,
      });
      fxaEmit();
    }, 250);
  }
  function fxAutoApply(k) {
    const c = FXA.cands[k];
    if (!c || FXA.base !== JSON.stringify(part.pts)) return false;
    part.pts = JSON.parse(JSON.stringify(c.pts));
    sel = -1;
    commit(c.desc);
    update();
    FXA.st = 'idle';
    FXA.cands = [];
    toast('Changed: ' + c.desc + '. Undo puts it back.');
    return true;
  }
  function fxOK() {
    if (!FX) return true;
    if (FX.st === 'list' && FX.pick >= 0) {
      fxApply();
      return false;
    }
    if (FX.st === 'busy') return false;
    fxStop();
    FX = null;
    disposeG(G.fx);
    fxBtn();
    return true;
  }
  /* simulate the current drawing */
  async function fxDiag() {
    if (!FX) return;
    fxStop();
    const tok = FX.tok;
    FX.st = 'busy';
    FX.cands = [];
    FX.pick = -1;
    if (!FX.headless) disposeG(G.fx);
    fxBtn('Working…');
    C = compute();
    const derr = C.iss.filter((x) => x.lvl === 'err');
    if (derr.length) {
      FX.st = 'design';
      fxRender({ derr });
      return;
    }
    fxRender({ busy: 'Simulating the part on the machine…', f: 0 });
    const job = fxCheck(part.pts, (f) => {
      if (FX && FX.tok === tok) fxProg(f);
    });
    FX.job = job;
    let r = null;
    try {
      r = await job;
    } catch (e) {}
    if (!FX || FX.tok !== tok) return;
    FX.job = null;
    if (!r) {
      FX.st = 'done';
      fxRender({ fail: true });
      return;
    }
    FX.res = r;
    if (!r.coll && !r.errors.length) {
      FX.st = 'done';
      fxBtn('Done');
      fxRender({ clear: r });
      return;
    }
    FX.prob = fxProblem(r);
    fxMark(FX.prob);
    fxSearch();
  }
  /* which straight of the drawing touches the machine (from the contact's distance along the wire) and which ones could change */
  function fxSegAt(dev, rev) {
    const n = C.n,
      ord = [...Array(n - 1).keys()];
    if (rev) ord.reverse();
    let pos = 0;
    for (let j = 0; j < ord.length; j++) {
      const i = ord[j],
        L = Math.max(0, C.S[i].straight);
      if (dev <= pos + L + 1e-6) return i;
      pos += L;
      const k = rev ? i : i + 1;
      if (k > 0 && k < n - 1) {
        const v = C.V[k],
          arc = v.theta > EPS ? v.r * v.theta : 0;
        if (dev <= pos + arc) return dev - pos < arc / 2 || j === ord.length - 1 ? i : ord[j + 1];
        pos += arc;
      }
    }
    return ord[ord.length - 1];
  }
  /* ---- what may change: part.tol = {len:'free'|±mm|0, ang:±°, roll:±°, rad:bool, locks:bool, crit:{key:true}} ---- */
  const TOLDEF = { len: 'free', ang: 2, roll: 0, rad: false, locks: false };
  const tolOf = () => ({
    ...TOLDEF,
    ...(part.tol || {}),
    crit: { ...((part.tol || {}).crit || {}) },
  });
  const dimKey = (t, i) => {
    ensureIds();
    const P = part.pts;
    return t === 'len' ? `len:${P[i].k}-${P[i + 1].k}` : `${t}:${P[i].k}`;
  };
  function isCrit(t, i, tl) {
    if (tl.crit[dimKey(t, i)]) return true;
    if (!tl.locks && ((t === 'len' && consAt('len', i)) || (t === 'ang' && consAt('ang', i))))
      return true;
    return false;
  }
  function toggleCrit(t, i) {
    ensureIds();
    const tl = tolOf(),
      k = dimKey(t, i);
    if (tl.crit[k]) delete tl.crit[k];
    else tl.crit[k] = true;
    part.tol = tl;
    if (
      !Object.keys(tl.crit).length &&
      JSON.stringify({ ...tl, crit: {} }) === JSON.stringify({ ...TOLDEF, crit: {} })
    )
      delete part.tol;
    commit(
      `${tl.crit[k] ? 'Critical' : 'Flexible'}: ${t === 'len' ? `length ${i}–${i + 1}` : `bend ${i} ${t === 'ang' ? 'angle' : t === 'roll' ? 'plane' : 'radius'}`}`,
    );
  }
  function fxProblem(r) {
    const n = C.n,
      rev = !!r.rev,
      h = r.hit,
      o = { rev, res: r, dims: [], skipped: [] },
      tl = tolOf();
    if (h) {
      o.pb = h.pt;
      o.dn = h.dn;
      o.prim = h.prim;
      o.tool = h.tool;
      o.kind = h.kind;
      o.seg = h.dev != null ? fxSegAt(h.dev, rev) : null;
    } else {
      const e = r.errAt || {};
      o.pb = e.pt;
      o.dn = e.dn;
      o.err = r.errors[0];
      o.tool = true;
    }
    const isB = (k) => k > 0 && k < n - 1 && C.V[k] && C.V[k].theta > EPS;
    const add = (t, i, why) => {
      if (i == null || i < 0) return;
      if (t === 'len' && i > n - 2) return;
      if (t !== 'len' && !isB(i)) return;
      if (o.dims.some((d) => d.t === t && d.i === i)) return;
      if (isCrit(t, i, tl)) {
        o.skipped.push({ t, i });
        return;
      }
      const rows = lraRows();
      if (t === 'len') {
        if (tl.len === 0 || C.S[i].cont) return;
        const S = C.S[i],
          end = i === 0 || i === n - 2,
          Lmin = (end ? M.minEnd : M.minFeed) + C.V[i].t + C.V[i + 1].t + 0.05,
          L0 = S.len,
          lim = tl.len === 'free' ? Infinity : +tl.len;
        o.dims.push({
          t,
          i,
          why,
          v0: L0,
          lo: Math.max(Math.min(L0, Lmin), L0 - lim),
          hi: L0 + Math.min(lim, Math.max(20, L0 * 0.6)),
          unit: 'mm',
        });
      } else if (t === 'ang') {
        if (!(tl.ang > 0)) return;
        const a0 = rows[i].A;
        o.dims.push({ t, i, why, v0: a0, lo: a0 - tl.ang, hi: a0 + tl.ang, unit: '°' });
      } else if (t === 'roll') {
        if (!(tl.roll > 0)) return;
        const r0 = rows[i].R || 0;
        o.dims.push({ t, i, why, v0: r0, lo: r0 - tl.roll, hi: r0 + tl.roll, unit: '°' });
      } else if (t === 'rad') {
        if (!tl.rad) return;
        const r0 = +part.pts[i].r || M.defR;
        o.dims.push({
          t,
          i,
          why,
          v0: r0,
          lo: M.defR,
          hi: Math.max(r0 * 3, M.defR * 6),
          unit: 'mm',
        });
      }
    };
    if (o.tool && o.pb != null) add('len', rev ? o.pb : o.pb - 1, 'room');
    if (o.seg != null) {
      add('len', o.seg, 'hit');
      if (o.pb != null) {
        if (!rev)
          for (let i = o.seg + 1; i < o.pb && o.dims.length < 5; i++) add('len', i, 'between');
        else for (let i = o.seg - 1; i >= o.pb && o.dims.length < 5; i--) add('len', i, 'between');
      }
    }
    if (o.pb != null && !o.dims.some((d) => d.t === 'len'))
      add('len', rev ? o.pb : o.pb - 1, 'room');
    /* bends that set where the swinging part goes: the bend being made and the ones between it and the part that hits */
    const bends = [];
    if (o.pb != null) {
      bends.push(o.pb);
      if (o.seg != null) {
        if (!rev) {
          for (let k = o.seg + 1; k < o.pb; k++) bends.push(k);
        } else for (let k = o.pb + 1; k <= o.seg; k++) bends.push(k);
      }
    }
    for (const k of bends.slice(0, 4)) {
      add('ang', k, 'bend');
      add('roll', k, 'bend');
      add('rad', k, 'bend');
    }
    return o;
  }
  function segName(i) {
    const n = C.n;
    return i === 0
      ? 'the lead-in (0–1)'
      : i === n - 2
        ? `the tail (${n - 2}–${n - 1})`
        : `straight ${i}–${i + 1}`;
  }
  function dimName(d) {
    return d.t === 'len'
      ? segName(d.i)
      : d.t === 'ang'
        ? `the angle at point ${d.i}`
        : d.t === 'roll'
          ? `the bend plane at point ${d.i}`
          : `the radius at point ${d.i}`;
  }
  /* a drawing with some dimensions changed; everything after a change moves along, other dimensions stay */
  function fxPts(chs) {
    const sp = part.pts,
      sc = C;
    const rows = lraRows();
    for (const c of chs) {
      if (c.d.t === 'len') rows[c.d.i + 1].L = c.v;
      else if (c.d.t === 'ang') rows[c.d.i].A = c.v;
      else if (c.d.t === 'roll') rows[c.d.i].R = c.v;
    }
    rebuildLRA(rows);
    for (const c of chs) if (c.d.t === 'rad') part.pts[c.d.i].r = +c.v.toFixed(3);
    const pts = part.pts;
    C = compute();
    const errs = C.iss.filter((x) => x.lvl === 'err').length;
    part.pts = sp;
    C = sc;
    return { pts, errs };
  }
  function chDesc(c) {
    const d = c.d,
      u = d.unit;
    if (d.t === 'len')
      return `${c.v < d.v0 ? 'Shorten' : 'Lengthen'} ${segName(d.i)} from ${fmt(d.v0, 1)} to ${fmt(c.v, 1)} mm`;
    if (d.t === 'ang')
      return `Bend at point ${d.i}: ${fmt(Math.abs(d.v0), 1)}° → ${fmt(Math.abs(c.v), 1)}°`;
    if (d.t === 'roll')
      return `Roll the bend plane at point ${d.i} by ${c.v - d.v0 > 0 ? '+' : ''}${fmt(c.v - d.v0, 1)}°`;
    return `Bend at point ${d.i}: radius R ${fmt(d.v0, 1)} → R ${fmt(c.v, 1)}${c.v > M.defR + 0.01 ? ' (step bent)' : ''}`;
  }
  function fxDesc(c) {
    return c.split
      ? `Split at ${segName(c.split)} into two parts`
      : c.chs.map(chDesc).join(' and ');
  }
  async function fxSearch() {
    if (!FX) return;
    const tok = FX.tok,
      o = FX.prob,
      cands = [];
    FX.st = 'busy';
    const K = FX.headless
      ? Math.max(1, Math.floor((WBProgram.par ? WBProgram.par() : 2) / 2))
      : Math.max(1, WBProgram.par ? WBProgram.par() : 1);
    const cost = (d, v) => {
      const dv = Math.abs(v - d.v0);
      return d.t === 'len'
        ? (dv / Math.max(1, d.v0)) * (d.why === 'room' && v < d.v0 ? 1.6 : 1)
        : d.t === 'ang'
          ? 0.22 + (dv / Math.max(0.1, d.hi - d.v0)) * 0.3
          : d.t === 'roll'
            ? 0.3 + (dv / Math.max(0.1, d.hi - d.v0)) * 0.4
            : 0.65;
    };
    const q = [];
    for (const d of o.dims) {
      const vals = [];
      if (d.t === 'rad') {
        if (d.v0 > M.defR + 0.01) vals.push(M.defR);
        for (const f of [1.6, 2.5]) vals.push(+Math.min(d.hi, d.v0 * f).toFixed(1));
      } else {
        for (const f of [0.15, 0.35, 0.6, 1]) {
          if (d.v0 - d.lo > 0.3) vals.push(+(d.v0 - f * (d.v0 - d.lo)).toFixed(2));
          if (d.hi - d.v0 > 0.3 && !(d.t === 'len' && f === 0.15))
            vals.push(+(d.v0 + f * (d.hi - d.v0)).toFixed(2));
        }
      }
      for (const v of new Set(vals)) if (Math.abs(v - d.v0) > 1e-6) q.push({ d, v, c: cost(d, v) });
    }
    q.sort((a, b) => a.c - b.c);
    const done = new Set(),
      fails = {};
    let n = 0,
      clearN = 0,
      qi = 0;
    const total = Math.min(40, q.length + 10),
      live = new Map();
    const t0 = performance.now(),
      alive = () => FX && FX.tok === tok,
      show = (t) => {
        let f = 0;
        live.forEach((v) => (f += v));
        const done = n + f,
          el = (performance.now() - t0) / 1000,
          left =
            done > 0.5 ? (el / done) * Math.max(0, Math.min(total, q.length + 4) - done) : null;
        fxRender({
          busy:
            t +
            (left != null && left > 3
              ? ` · about ${left < 60 ? Math.round(left / 5) * 5 + ' s' : Math.round(left / 60) + ' min'} left`
              : ''),
          f: done / total,
        });
      };
    const sdir = o.rev ? 'rev' : 'fwd',
      run = (pts, anyDir) => {
        const job = fxCheck(
          pts,
          (f) => {
            if (!alive()) return;
            live.set(job, f);
            fxProg((n + [...live.values()].reduce((a, b) => a + b, 0)) / total);
          },
          anyDir ? 'auto' : sdir,
        );
        (FX.jobs || (FX.jobs = new Set())).add(job);
        live.set(job, 0);
        return job.then(
          (r) => {
            live.delete(job);
            FX && FX.jobs && FX.jobs.delete(job);
            n++;
            return r;
          },
          () => {
            live.delete(job);
            n++;
            return null;
          },
        );
      };
    const ok = (r) => r && !r.coll && !r.errors.length,
      reach = (r) => {
        const h = r.hit || r.errAt;
        return h && h.dn != null ? h.dn : 1e9;
      },
      r0 = reach(o.res),
      keyOf = (d, v) => d.t + d.i + (v < d.v0 ? '-' : '+');
    const refine = async (d, lo, hi, best) => {
      if (d.t === 'rad') return { v: hi, best };
      for (let round = 0; round < 2 && Math.abs(hi - lo) > (d.t === 'len' ? 0.8 : 0.25); round++) {
        const ms = [...Array(K > 1 ? Math.min(K, 3) : 1)].map(
          (_, k, a) => +(lo + ((hi - lo) * (k + 1)) / (a.length + 1)).toFixed(2),
        );
        const rs = await Promise.all(
          ms.map((m) => {
            const x = fxPts([{ d, v: m }]);
            return x.errs ? Promise.resolve(null) : run(x.pts).then((r) => r && { pts: x.pts, r });
          }),
        );
        if (!alive()) return null;
        let nl = lo,
          nh = hi;
        ms.forEach((m, k) => {
          const y = rs[k];
          if (y && ok(y.r)) {
            if (Math.abs(m - d.v0) < Math.abs(nh - d.v0)) {
              nh = m;
              best = y;
            }
          } else if (
            Math.abs(m - d.v0) > Math.abs(nl - d.v0) &&
            Math.abs(m - d.v0) < Math.abs(nh - d.v0)
          )
            nl = m;
        });
        lo = nl;
        hi = nh;
      }
      return { v: hi, best };
    };
    while (qi < q.length && n < 36 && clearN < 3) {
      if (!alive()) return;
      const batch = [];
      while (qi < q.length && batch.length < K) {
        const t = q[qi++],
          key = keyOf(t.d, t.v);
        if (done.has(key)) continue;
        const x = fxPts([{ d: t.d, v: t.v }]);
        if (x.errs) continue;
        batch.push({ t, key, pts: x.pts });
      }
      if (!batch.length) break;
      show(
        batch.length > 1
          ? `Trying ${batch.length} changes at once`
          : `Trying ${dimName(batch[0].t.d)}`,
      );
      const rs = await Promise.all(batch.map((b) => run(b.pts)));
      if (!alive()) return;
      for (let k = 0; k < batch.length; k++) {
        const { t, key, pts } = batch[k],
          r = rs[k];
        if (!r || done.has(key)) continue;
        if (ok(r)) {
          done.add(key);
          clearN++;
          show(`Narrowing ${dimName(t.d)} down to the smallest change`);
          const f = await refine(t.d, fails[key] != null ? fails[key] : t.d.v0, t.v, { pts, r });
          if (!alive()) return;
          cands.push({
            chs: [{ d: t.d, v: f.v }],
            pts: f.best.pts,
            r: f.best.r,
            ok: true,
            c: cost(t.d, f.v),
          });
        } else {
          if (fails[key] == null || Math.abs(t.v - t.d.v0) > Math.abs(fails[key] - t.d.v0))
            fails[key] = t.v;
          const rc = reach(r);
          if (rc > r0 && rc < 1e9)
            cands.push({ chs: [{ d: t.d, v: t.v }], pts, r, ok: false, reach: rc, c: t.c });
        }
      }
    }
    if (!alive()) return;
    /* two changes together: the best partial changes of different dimensions, combined */
    if (clearN < 2) {
      const part1 = cands.filter((c) => !c.ok).sort((a, b) => b.reach - a.reach || a.c - b.c),
        byDim = [];
      for (const c of part1) if (!byDim.some((x) => x.chs[0].d === c.chs[0].d)) byDim.push(c);
      const pairs = [];
      for (let a = 0; a < byDim.length && pairs.length < K * 2; a++)
        for (let b = a + 1; b < byDim.length && pairs.length < K * 2; b++) {
          const chs = [byDim[a].chs[0], byDim[b].chs[0]],
            x = fxPts(chs);
          if (!x.errs) pairs.push({ chs, pts: x.pts });
        }
      if (pairs.length) {
        show('Trying two changes together');
        const rs = await Promise.all(pairs.map((p) => run(p.pts)));
        if (!alive()) return;
        pairs.forEach((p, k) => {
          const r = rs[k];
          if (!r) return;
          if (ok(r)) {
            clearN++;
            cands.push({
              ...p,
              r,
              ok: true,
              c: p.chs.reduce((s, ch) => s + cost(ch.d, ch.v), 0) + 0.2,
            });
          } else {
            const rc = reach(r);
            if (rc > r0 && rc < 1e9) cands.push({ ...p, r, ok: false, reach: rc, c: 9 });
          }
        });
      }
    }
    /* nothing clears: say how far the machine gets, and look for a split where both halves bend cleanly */
    FX.split = null;
    FX.second = null;
    if (!cands.some((c) => c.ok)) {
      const hd = o.dn;
      if (hd > 1) FX.second = { upTo: hd - 1, dn: hd, rev: o.rev };
      const n0 = C.n,
        sp = [];
      for (let i = 1; i < n0 - 2; i++) {
        const L = C.S[i].straight;
        if (L < 2 * (M.minEnd + 1)) continue;
        const mid = C.P[i].clone().lerp(C.P[i + 1], 0.5),
          P0 = part.pts;
        const A = [
            ...P0.slice(0, i + 1).map((p) => ({ ...p })),
            { x: rnd(mid.x), y: rnd(mid.y), z: rnd(mid.z), r: M.defR },
          ],
          B = [
            { x: rnd(mid.x), y: rnd(mid.y), z: rnd(mid.z), r: M.defR },
            ...P0.slice(i + 1).map((p) => ({ ...p })),
          ];
        if (A.length >= 3 || B.length >= 3)
          sp.push({ i, A, B, bal: Math.abs(A.length - B.length) });
      }
      sp.sort((a, b) => a.bal - b.bal);
      const tryS = sp.slice(0, Math.max(2, K));
      if (tryS.length) {
        show('Looking for a place to split the part');
        const rs = await Promise.all(
          tryS.map((s) =>
            Promise.all([
              s.A.length >= 3 ? run(s.A, true) : Promise.resolve({ coll: 0, errors: [] }),
              s.B.length >= 3 ? run(s.B, true) : Promise.resolve({ coll: 0, errors: [] }),
            ]),
          ),
        );
        if (!alive()) return;
        const good = tryS.filter((s, k) => ok(rs[k][0]) && ok(rs[k][1]));
        if (good.length) FX.split = good[0];
      }
    }
    const pick = [];
    for (const c of cands.sort(
      (a, b) => b.ok - a.ok || (a.ok ? a.c - b.c : b.reach - a.reach || a.c - b.c),
    )) {
      const sig = c.chs.map((x) => x.d.t + x.d.i).join(',');
      if (c.ok || !pick.some((p) => !p.ok && p.chs.map((x) => x.d.t + x.d.i).join(',') === sig))
        pick.push(c);
    }
    FX.cands = pick.slice(0, 6);
    FX.st = 'list';
    FX.pick = FX.cands.length ? 0 : -1;
    fxRender({});
    if (FX.pick >= 0) fxPreview(0);
    else fxBtn('Close');
    if (!FX.headless && window.WBNotify && performance.now() - t0 > 6000)
      WBNotify(
        'Geometry helper finished',
        FX.cands.some((c) => c.ok)
          ? fxDesc(FX.cands[0])
          : 'No change in the allowed range clears it',
        { bad: !FX.cands.some((c) => c.ok) },
      );
  }
  function fxProg(f) {
    const b = $('#fxBar');
    if (b) b.style.width = Math.round(Math.min(1, f) * 100) + '%';
  }
  function fxOutcome(r) {
    return r.errors.length
      ? `<span class="err">${esc(r.errors[0])}</span>`
      : r.coll
        ? `<span class="warn">Gets to bend ${(r.hit && r.hit.dn) || '?'}, then hits the ${esc(r.hit ? r.hit.prim : 'machine')}</span>`
        : `<span class="ok">Collision-free</span> <span class="mute">· closest ${fmt(r.minC, 1)} mm · ${Math.floor(r.time / 60)}:${String(Math.round(r.time % 60)).padStart(2, '0')}${r.rev ? ' · from the last point' : ''}</span>`;
  }
  function fxTolHTML() {
    const tl = tolOf(),
      nc = Object.keys(tl.crit).length,
      sk = FX && FX.prob ? FX.prob.skipped.length : 0;
    return `<details class="fxtol"${FX && FX.tolOpen ? ' open' : ''}><summary>What may change <span class="mute">· lengths ${tl.len === 'free' ? 'any' : tl.len ? '±' + tl.len + ' mm' : 'kept'} · angles ${tl.ang ? '±' + tl.ang + '°' : 'kept'} · plane ${tl.roll ? '±' + tl.roll + '°' : 'kept'} · radii ${tl.rad ? 'may change' : 'kept'}${nc ? ` · ${nc} critical` : ''}</span></summary>
    <div class="fcf"><label>Lengths<span><select class="ti" data-tol="len">${[
      ['free', 'Any length'],
      ['20', 'Within ±20 mm'],
      ['10', 'Within ±10 mm'],
      ['5', 'Within ±5 mm'],
      ['0', 'Keep'],
    ]
      .map(
        ([v, t]) => `<option value="${v}"${String(tl.len) === v ? ' selected' : ''}>${t}</option>`,
      )
      .join('')}</select></span></label>
      <label>Bend angles ±<span><input class="ti" type="number" min="0" max="20" step="0.5" data-tol="ang" value="${tl.ang}"> °</span></label>
      <label>Bend plane roll ±<span><input class="ti" type="number" min="0" max="45" step="1" data-tol="roll" value="${tl.roll}"> °</span></label></div>
    <label class="chk"><input type="checkbox" data-tol="rad"${tl.rad ? ' checked' : ''}> Bend radii may change (larger radii are step bent)</label>
    <label class="chk"><input type="checkbox" data-tol="locks"${tl.locks ? ' checked' : ''}> Locked dimensions may change too</label>
    <p class="hint" style="margin:4px 0">Mark single dimensions as critical from the right-click menu on a point. ${nc ? `${nc} marked. <button class="btn sm" data-fx="clearcrit">Make all flexible</button>` : ''}${sk ? ` ${sk} critical dimension${sk > 1 ? 's' : ''} near the problem left alone.` : ''}</p>
    <button class="btn sm pri" data-fx="again">Search again with these</button></details>`;
  }
  function fxRender(o) {
    const el = $('#fxBody');
    if (!el || !FX || FX.headless) return;
    const P0 = FX.prob,
      head = FX.fixed
        ? `<p class="fxok">✓ ${FX.fixed} change${FX.fixed > 1 ? 's' : ''} applied.</p>`
        : '';
    if (o.derr) {
      el.innerHTML =
        head +
        `<div class="fxs"><b>First, the drawing itself</b><span class="err">${esc(o.derr[0].msg)}</span>${o.derr.length > 1 ? `<span class="mute">and ${o.derr.length - 1} more</span>` : ''}</div><div class="fxrow"><button class="btn sm pri" data-fx="fixall">Fix the drawing</button><button class="btn sm" data-fx="checks">Show checks</button></div>`;
      fxBtn('Close');
      return;
    }
    if (o.fail) {
      el.innerHTML =
        head +
        '<p class="err">The simulation could not run. Open the Program workspace to see why.</p>';
      fxBtn('Close');
      return;
    }
    if (o.clear) {
      el.innerHTML =
        head +
        `<div class="fxs ok"><b>${FX.fixed ? 'The part now bends without collisions' : 'This part already bends without collisions'}</b>${fxOutcome(o.clear)}</div><p class="hint" style="margin:0">Program uses the same plan.</p>`;
      return;
    }
    const bn =
      P0 && P0.pb != null
        ? `The bend at point ${P0.pb}${P0.dn ? ` (${P0.dn}${['th', 'st', 'nd', 'rd'][P0.dn % 10 > 3 || [11, 12, 13].includes(P0.dn % 100) ? 0 : P0.dn % 10]} in the bending order)` : ''}`
        : 'A bend';
    const prob = P0
      ? `<div class="fxs err"><b>${P0.err ? `${bn} can't be made` : `${bn}: the wire hits the ${esc(P0.prim)}`}</b><span class="mute">${P0.err ? esc(P0.err) : P0.tool ? 'The bend tooling needs more straight wire here.' : P0.seg != null ? `It's ${segName(P0.seg)} (shown in red) that ${P0.kind === 'bend' || P0.kind === 'release' ? 'swings into it while bending' : 'touches it'}.` : 'Shown in red.'}</span></div>`
      : '';
    if (o.busy) {
      el.innerHTML =
        head +
        prob +
        `<div class="fxs"><span class="mute">${esc(o.busy)}…</span><div class="pbarw"><div id="fxBar" style="width:${Math.round((o.f || 0) * 100)}%"></div></div></div>`;
      return;
    }
    const extra =
      (FX.second
        ? `<div class="fxs"><b>Second setup</b><span class="mute">The machine makes the first ${FX.second.upTo} bend${FX.second.upTo > 1 ? 's' : ''} of its order cleanly${FX.second.rev ? ' (starting from the last point)' : ''}. The bend at point ${FX.prob && FX.prob.pb} and anything after it would need re-clamping or finishing by hand.</span></div>`
        : '') +
      (FX.split
        ? `<div class="fxs ok"><b>Split at ${segName(FX.split.i)}: both halves bend without collisions</b><span class="mute">Join them afterwards (weld, crimp sleeve or hook). Each half keeps ${fmt(C.S[FX.split.i].straight / 2, 1)} mm of that straight.</span><div class="fxrow" style="margin-top:4px"><button class="btn sm" data-fx="split">Save both halves to the library</button></div></div>`
        : '');
    if (!FX.cands.length) {
      el.innerHTML =
        head +
        prob +
        `<div class="fxs"><b>No change within the allowed range clears it</b><span class="mute">Tried ${P0 && P0.dims.length ? P0.dims.map(dimName).join(', ') : 'nothing (everything near the problem is critical or kept)'}. Allow more below, try another bend order in Program, or split the part.</span></div>` +
        extra +
        fxTolHTML() +
        `<div class="fxrow"><button class="btn sm" data-fx="program">Go to Program</button></div>`;
      fxBtn('Close');
      return;
    }
    const c0 = FX.cands[FX.pick];
    el.innerHTML =
      head +
      prob +
      `<div class="shsec">${FX.cands.some((c) => c.ok) ? 'CHANGES THAT CLEAR' : 'CHANGES THAT GET FURTHER'}</div><div class="fxl" role="radiogroup" aria-label="Suggested changes">${FX.cands.map((c, k) => `<div class="fxc${k === FX.pick ? ' on' : ''}" role="radio" aria-checked="${k === FX.pick}" tabindex="0" data-fxc="${k}"><b>${esc(fxDesc(c))}</b>${fxOutcome(c.r)}${k === FX.pick && c.chs.length === 1 ? `<label class="fxown">Or set your own ${c.chs[0].d.t === 'len' ? 'length' : c.chs[0].d.t === 'rad' ? 'radius' : 'angle'} <input class="ti" type="number" step="${c.chs[0].d.t === 'len' ? 0.5 : 0.1}" value="${fmt(c.chs[0].d.t === 'ang' ? Math.abs(c.chs[0].v) : c.chs[0].v, 2)}" data-fxl="${k}"> ${c.chs[0].d.unit}</label><span class="mute" id="fxOwn"></span>` : ''}</div>`).join('')}</div>` +
      (FX.cands.some((c) => c.ok) ? '' : extra) +
      fxTolHTML() +
      `<p class="hint" style="margin:0">Everything after a change moves along; other dimensions stay. Apply keeps it and checks the rest of the part.</p>`;
    fxBtn('Apply');
  }
  function fxMark(p) {
    if (FX && FX.headless) return;
    disposeG(G.fx);
    if (!p || p.seg == null) return;
    const i = p.seg;
    G.fx.add(mkLine([C.P[i].clone(), C.P[i + 1].clone()], TH.err, false, 0.95));
  }
  function fxPreview(k) {
    if (!FX || FX.headless) return;
    const c = FX.cands[k];
    if (!c) return;
    FX.pick = k;
    part.pts = JSON.parse(JSON.stringify(c.pts));
    update(true);
    fxRender({});
    fxPreviewMarks(k);
  }
  function fxPreviewMarks(k) {
    const c = FX && FX.cands[k];
    if (!c) return;
    disposeG(G.fx);
    const o = JSON.parse(FX.base).map((p) => V3(p.x, p.y, p.z));
    G.fx.add(mkLine(o, TH.mute, true, 0.8, Math.max(1.5, ms * 2)));
    for (const ch of c.chs) {
      const i = ch.d.i;
      if (ch.d.t === 'len')
        G.fx.add(mkLine([C.P[i].clone(), C.P[i + 1].clone()], TH.acc, false, 1));
      else if (C.P[i - 1] && C.P[i + 1])
        G.fx.add(
          mkLine(
            [
              C.P[i - 1].clone().lerp(C.P[i], 0.6),
              C.P[i].clone(),
              C.P[i + 1].clone().lerp(C.P[i], 0.6),
            ],
            TH.acc,
            false,
            1,
          ),
        );
    }
  }
  async function fxApply() {
    if (!FX || FX.pick < 0) return;
    const c = FX.cands[FX.pick];
    part.pts = JSON.parse(JSON.stringify(c.pts));
    sel = -1;
    commit(fxDesc(c));
    FX.base = JSON.stringify(part.pts);
    FX.fixed++;
    toast(fxDesc(c));
    if (c.ok) {
      FX.st = 'done';
      FX.cands = [];
      disposeG(G.fx);
      fxBtn('Done');
      fxRender({ clear: c.r });
      return;
    }
    fxDiag();
  }
  /* typing your own value: preview at once, simulate after a pause */
  let fxT = null;
  async function fxOwn(k, val) {
    const c = FX && FX.cands[k];
    if (!c || c.chs.length !== 1 || !isFinite(val)) return;
    const d = c.chs[0].d,
      out = $('#fxOwn');
    const v = d.t === 'ang' ? Math.sign(d.v0 || 1) * Math.abs(val) : val;
    if (d.t !== 'len' && (v < Math.min(d.lo, d.v0) - 1e-9 || v > Math.max(d.hi, d.v0) + 1e-9)) {
      if (out)
        out.innerHTML = `<span class="warn">Outside the allowed range (${fmt(Math.abs(d.lo), 1)} to ${fmt(Math.abs(d.hi), 1)} ${d.unit}).</span>`;
    }
    const { pts, errs } = fxPts([{ d, v }]);
    if (errs) {
      if (out)
        out.innerHTML = '<span class="err">The drawing would break a minimum (see Checks).</span>';
      return;
    }
    part.pts = JSON.parse(JSON.stringify(pts));
    update(true);
    c.pts = pts;
    fxPreviewMarks(k);
    if (out) out.innerHTML = '<span class="mute">Simulating…</span>';
    clearTimeout(fxT);
    fxT = setTimeout(async () => {
      if (!FX) return;
      fxStop();
      const tok = FX.tok;
      const job = fxCheck(pts, (f) => {
        const o2 = $('#fxOwn');
        if (o2 && FX && FX.tok === tok)
          o2.innerHTML = `<span class="mute">Simulating… ${Math.round(f * 100)} %</span>`;
      });
      FX.job = job;
      let r = null;
      try {
        r = await job;
      } catch (e) {}
      if (!FX || FX.tok !== tok || !r) return;
      FX.job = null;
      Object.assign(c, { chs: [{ d, v }], pts, r, ok: !r.coll && !r.errors.length });
      const o2 = $('#fxOwn');
      if (o2) o2.innerHTML = fxOutcome(r);
      const row = $(`#fxBody [data-fxc="${k}"] b`);
      if (row) row.textContent = fxDesc(c);
    }, 500);
  }
  async function libSaveRaw(p, name) {
    const keep = part,
      ks = lastSig;
    part = {
      name,
      material: keep.material,
      wireD: keep.wireD,
      pts: p.map((q) => ({ x: q.x, y: q.y, z: q.z, r: q.r })),
    };
    ensureIds();
    const id = newId(),
      rec = record();
    rec.versions = [];
    part = keep;
    lastSig = ks;
    await diskSavePart(id, rec);
  }
  $('#cmdB').addEventListener('click', async (e) => {
    if (!FX) return;
    const f = e.target.closest('[data-fx]');
    if (f) {
      const k = f.dataset.fx;
      if (k === 'fixall') {
        fixAll();
        FX.base = JSON.stringify(part.pts);
        fxDiag();
      } else if (k === 'checks') {
        cmdClose(false);
        showTab && showTab('check');
      } else if (k === 'program') {
        cmdClose(false);
        location.hash = 'program';
      } else if (k === 'again') {
        FX.tolOpen = true;
        part.pts = JSON.parse(FX.base);
        update(true);
        fxDiag();
      } else if (k === 'clearcrit') {
        const tl = tolOf();
        tl.crit = {};
        part.tol = tl;
        FX.tolOpen = true;
        fxRender({});
      } else if (k === 'split' && FX.split) {
        const s = FX.split,
          nm = part.name || 'Part';
        try {
          await libSaveRaw(s.A, nm + ' A');
          await libSaveRaw(s.B, nm + ' B');
          renderLib();
          toast(`Saved “${nm} A” and “${nm} B” to the library`);
        } catch (err) {
          toast('Could not save the halves');
        }
      }
      return;
    }
    const c = e.target.closest('[data-fxc]');
    if (c && !e.target.closest('input') && +c.dataset.fxc !== FX.pick) fxPreview(+c.dataset.fxc);
  });
  $('#cmdB').addEventListener('change', (e) => {
    if (!FX) return;
    const x = e.target.closest('[data-tol]');
    if (!x) return;
    const tl = tolOf(),
      k = x.dataset.tol;
    tl[k] =
      x.type === 'checkbox'
        ? x.checked
        : k === 'len'
          ? x.value === 'free'
            ? 'free'
            : +x.value
          : Math.max(0, num(x.value));
    part.tol = tl;
    FX.tolOpen = true;
    const s = $('#fxBody .fxtol summary .mute');
    if (s) {
      const t = tolOf();
      s.textContent = ` · lengths ${t.len === 'free' ? 'any' : t.len ? '±' + t.len + ' mm' : 'kept'} · angles ${t.ang ? '±' + t.ang + '°' : 'kept'} · plane ${t.roll ? '±' + t.roll + '°' : 'kept'} · radii ${t.rad ? 'may change' : 'kept'}`;
    }
  });
  $('#cmdB').addEventListener(
    'toggle',
    (e) => {
      if (FX && e.target.classList && e.target.classList.contains('fxtol'))
        FX.tolOpen = e.target.open;
    },
    true,
  );
  $('#cmdB').addEventListener('keydown', (e) => {
    if (!FX) return;
    const c = e.target.closest('[data-fxc]');
    if (c && (e.key === ' ' || (e.key === 'Enter' && e.target === c))) {
      e.preventDefault();
      fxPreview(+c.dataset.fxc);
    }
  });
  $('#cmdB').addEventListener('input', (e) => {
    if (!FX) return;
    const x = e.target.closest('[data-fxl]');
    if (x) fxOwn(+x.dataset.fxl, num(x.value));
  });

  $('#mbody').addEventListener('click', (e) => {
    if (e.target.closest('[data-stepimp]')) return stepImport();
    if (e.target.closest('[data-close]')) return closeModal();
    const c = e.target.closest('[data-copy]');
    if (c) {
      const ta = $('#mbody textarea');
      Promise.resolve()
        .then(() => navigator.clipboard.writeText(ta.value))
        .then(() => toast('Copied'))
        .catch(() => {
          ta.select();
          toast('Select all and copy');
        });
    }
  });

  /* ---------- machine panel ---------- */
  let locked = new Set();
  function renderMachine() {
    $('#mform').innerHTML = MFIELDS.map(
      ([k, l, u]) =>
        `<label class="f">${l} (${u})<input type="number" step="any" min="0" data-m="${k}" value="${fmt(M[k], 3)}"${locked.has(k) ? ' disabled' : ''}></label>`,
    ).join('');
    $('#mBidir').checked = M.bidir;
    $('#mBidir').disabled = locked.has('bidir');
    $('#tRad').value = fmt(M.defR, 3);
  }
  function machineChanged() {
    LS.set('wirecam.machine', M);
    update();
  }
  $('#mform').addEventListener('change', (e) => {
    const k = e.target.dataset.m,
      v = parseFloat(e.target.value);
    if (k && isFinite(v) && v >= 0) {
      M[k] = v;
      machineChanged();
    } else renderMachine();
  });
  $('#mBidir').onchange = (e) => {
    M.bidir = e.target.checked;
    machineChanged();
  };

  /* ---------- library (disk-backed JSON files in data/parts/) ---------- */
  const partsHost = () => window.WBHost && window.WBHost.parts;
  let lib = [],
    delArm = null;
  const newId = () => 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  async function diskSavePart(id, rec) {
    const doc = { id, ...rec };
    if (partsHost()) await partsHost().save(id, rec);
    const idx = lib.findIndex((x) => x.id === id);
    if (idx >= 0) lib[idx] = doc;
    else lib.unshift(doc);
    return doc;
  }
  async function diskDeletePart(id) {
    if (partsHost()) await partsHost().delete(id);
    lib = lib.filter((x) => x.id !== id);
  }
  /* ---------- measure tool: distances and angles between bend points, segment midpoints or points along the wire ---------- */
  let measL = [],
    mCur = [],
    mKind = 'dist';
  const ptIx = (k) => part.pts.findIndex((p) => p.k === k);
  function mRef(mx, my) {
    const i = nearPt(mx, my, []);
    if (i >= 0) {
      ensureIds();
      return { t: 'v', a: part.pts[i].k };
    }
    let best = null,
      bd = 11;
    for (let s = 0; s < C.n - 1; s++) {
      const a = C.P[s],
        b = C.P[s + 1],
        sa = scr(a),
        sb = scr(b);
      if (!sa.ok || !sb.ok) continue;
      const mid = scr(a.clone().add(b).multiplyScalar(0.5)),
        dm = Math.hypot(mid.x - mx, mid.y - my);
      if (dm < bd) {
        bd = dm;
        best = { t: 'm', s };
      }
      const ux = sb.x - sa.x,
        uy = sb.y - sa.y,
        L2 = ux * ux + uy * uy;
      if (L2 < 1) continue;
      const t = clamp(((mx - sa.x) * ux + (my - sa.y) * uy) / L2, 0, 1),
        d = Math.hypot(sa.x + ux * t - mx, sa.y + uy * t - my);
      if (d < bd - 4) {
        bd = d;
        best = { t: 's', s, u: t };
      }
    }
    if (best) {
      ensureIds();
      best.a = part.pts[best.s].k;
      best.b = part.pts[best.s + 1].k;
    }
    return best;
  }
  function mPos(r) {
    if (!r) return null;
    if (r.t === 'v') {
      const i = ptIx(r.a);
      return i >= 0 ? C.P[i].clone() : null;
    }
    const a = ptIx(r.a),
      b = ptIx(r.b);
    if (a < 0 || b < 0) return null;
    return C.P[a].clone().lerp(C.P[b], r.t === 'm' ? 0.5 : r.u);
  }
  function mText(m) {
    const p = m.refs.map(mPos);
    if (p.some((q) => !q)) return null;
    if (m.kind === 'dist') {
      const d = p[1].clone().sub(p[0]);
      return {
        p,
        label: fmt(d.length(), 2) + ' mm',
        info: `${fmt(d.length(), 3)} mm · ΔX ${fmt(d.x, 2)} · ΔY ${fmt(d.y, 2)} · ΔZ ${fmt(d.z, 2)}`,
      };
    }
    const a = p[0].clone().sub(p[1]),
      b = p[2].clone().sub(p[1]),
      ang = a.angleTo(b) / DEG;
    return {
      p,
      label: fmt(ang, 2) + '°',
      info: `${fmt(ang, 3)}° at the middle point (${fmt(180 - ang, 2)}° from straight)`,
    };
  }
  function drawMeasures() {
    const g = G.meas;
    disposeG(g);
    const all = [...measL, ...(mCur.length ? [{ kind: mKind, refs: mCur, cur: true }] : [])],
      w = Math.max(0.6, ms * 0.5);
    for (const m of all) {
      const ps = m.refs.map(mPos).filter(Boolean);
      ps.forEach((q) => {
        const s = new THREE.Mesh(
          sphere,
          new THREE.MeshBasicMaterial({ color: TH.acc, depthTest: false, toneMapped: false }),
        );
        s.scale.setScalar(ms * 0.55);
        s.position.copy(q);
        s.renderOrder = 9;
        g.add(s);
      });
      if (m.cur || ps.length < m.refs.length) continue;
      const t = mText(m);
      if (!t) continue;
      if (m.kind === 'dist') {
        g.add(mkLine([t.p[0], t.p[1]], TH.acc, true, 1, w * 3));
        labelData.push({
          p: t.p[0].clone().add(t.p[1]).multiplyScalar(0.5),
          t: t.label,
          c: 'lbl ms',
          keep: true,
          dy: -14,
        });
      } else {
        g.add(mkLine([t.p[0], t.p[1], t.p[2]], TH.acc, true, 1, w * 3));
        labelData.push({ p: t.p[1], t: t.label, c: 'lbl ms', keep: true, dx: 14, dy: 14 });
      }
    }
  }
  function measHud() {
    const last = measL[measL.length - 1],
      t = last ? mText(last) : null;
    hud.innerHTML = `<b>Measure ${mKind === 'dist' ? 'distance' : 'angle'}</b> · ${mKind === 'dist' ? 'click two points' : 'click three points, the corner in the middle'} on the wire (bend points, middles of straights or anywhere along a straight)${mCur.length ? ` · ${mCur.length} picked` : ''}${t ? ` · <b>${esc(t.info)}</b>` : ''} · Backspace removes the last · Esc clears`;
  }
  function measClick(mx, my) {
    const r = mRef(mx, my);
    if (!r) return false;
    mCur.push(r);
    if (mCur.length >= (mKind === 'ang' ? 3 : 2)) {
      measL.push({ kind: mKind, refs: mCur });
      mCur = [];
    }
    rebuild3D();
    measHud();
    return true;
  }
  $('#msKind').addEventListener('click', (e) => {
    const b = e.target.closest('[data-mk]');
    if (!b) return;
    mKind = b.dataset.mk;
    mCur = [];
    $$('#msKind [data-mk]').forEach((x) => {
      x.classList.toggle('on', x === b);
      x.setAttribute('aria-pressed', String(x === b));
    });
    rebuild3D();
    measHud();
  });
  $('#msClear').onclick = () => {
    measL = [];
    mCur = [];
    rebuild3D();
    measHud();
  };

  /* ---------- 2D drawing (PDF / SVG) ---------- */
  function drawingSpec(o) {
    const { str } = pieces();
    const lra = [];
    let k = 0;
    C.V.forEach((v, i) => {
      if (i > 0 && i < C.n - 1 && v.theta > EPS) {
        k++;
        lra.push({ n: k, L: C.S[i - 1].straight, R: v.R || 0, A: v.A || 0 });
      }
    });
    return {
      name: part.name,
      material: part.material,
      wireD: part.wireD,
      length: C.dev,
      bends: C.bends,
      points: part.pts.map((p) => ({ x: p.x, y: p.y, z: p.z, r: p.r })),
      path: centreline().map((p) => [p.x, p.y, p.z]),
      lra,
      tail: C.n >= 2 ? C.S[C.n - 2].straight : null,
      tolL: o.tolL,
      tolA: o.tolA,
      by: o.by,
      notes: o.notes,
      date: new Date().toISOString().slice(0, 10),
    };
  }
  let drwOpt = LS.get('wirecam.drawing') || { tolL: 0.5, tolA: 1, by: '', notes: '' };
  function drawingDialog() {
    if (C.n < 2) return toast('Draw the part first');
    if (!window.WBDraw) return toast('The drawing module did not load. Reload the page.');
    const r = window.WBDraw.build(drawingSpec(drwOpt));
    openModal(
      '2D drawing',
      `<div class="drwprev">${r.svg}</div>
    <div class="grid2" style="margin-top:10px"><label class="f">Length tolerance ± (mm)<input class="ti" id="drTL" type="number" step="0.05" value="${drwOpt.tolL}"></label><label class="f">Angle tolerance ± (°)<input class="ti" id="drTA" type="number" step="0.1" value="${drwOpt.tolA}"></label>
    <label class="f">Drawn by<input class="ti" id="drBy" value="${esc(drwOpt.by)}" maxlength="40"></label><label class="f">Note on the sheet<input class="ti" id="drNo" value="${esc(drwOpt.notes)}" maxlength="160"></label></div>
    <p class="hint">A4 landscape, first-angle projection (ISO E). Scale ${r.scale[0]}:${r.scale[1]} for the three views; the isometric view is not to scale. Coordinates are the bend points (where the straights would meet).</p>
    <div class="row"><button class="btn pri" id="drPdf">Download PDF</button><button class="btn" id="drSvg">Download SVG</button></div>`,
    );
    const upd = () => {
      drwOpt = {
        tolL: Math.max(0, +$('#drTL').value || 0),
        tolA: Math.max(0, +$('#drTA').value || 0),
        by: $('#drBy').value.trim(),
        notes: $('#drNo').value.trim(),
      };
      LS.set('wirecam.drawing', drwOpt);
      $('#mbody .drwprev').innerHTML = window.WBDraw.build(drawingSpec(drwOpt)).svg;
    };
    ['#drTL', '#drTA', '#drBy', '#drNo'].forEach((s) => $(s).addEventListener('change', upd));
    const base = (part.name || 'wire-part').replace(/[^\w-]+/g, '_');
    const save = async (name, text) => {
      await window.WBSaveFile(name, text);
    };
    $('#drPdf').onclick = () =>
      save(base + '_drawing.pdf', window.WBDraw.build(drawingSpec(drwOpt)).pdf());
    $('#drSvg').onclick = () =>
      save(base + '_drawing.svg', window.WBDraw.build(drawingSpec(drwOpt)).svg);
  }
  $('#bDrawing').onclick = drawingDialog;

  /* ---------- library: search, folders, tags, thumbnails, versions ---------- */
  let libQ = '',
    libFolder = '',
    libSort = 'recent',
    libOpen = null;
  function thumb(pts) {
    if (!pts || pts.length < 2) return '';
    const c = Math.cos(Math.PI / 6),
      pr = pts.map((p) => [(p.x - p.y) * c, -(p.z + (p.x + p.y) * 0.5)]);
    let x0 = Infinity,
      y0 = Infinity,
      x1 = -Infinity,
      y1 = -Infinity;
    for (const [x, y] of pr) {
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    }
    const s = Math.max(x1 - x0, y1 - y0, 1),
      pad = s * 0.12;
    return `<svg viewBox="${x0 - pad} ${y0 - pad} ${s + 2 * pad} ${s + 2 * pad}" aria-hidden="true"><polyline points="${pr.map((q) => q.map((v) => v.toFixed(1)).join(',')).join(' ')}" fill="none" stroke="currentColor" stroke-width="${(s / 22).toFixed(2)}" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  }
  function libList() {
    return lib;
  }

  let libBusy = false;
  function renderLib() {
    if (libBusy) return;
    libBusy = true;
    try {
      renderLib0();
    } finally {
      libBusy = false;
    }
  }
  function renderLib0() {
    const all = libList(),
      fold = [...new Set(all.map((d) => d.folder).filter(Boolean))].sort();
    $('#store').textContent = 'saved on this computer';
    $('#folderList').innerHTML = fold.map((f) => `<option value="${esc(f)}">`).join('');
    $('#libFolder').innerHTML =
      `<option value="">All folders (${all.length})</option>` +
      fold
        .map(
          (f) =>
            `<option value="${esc(f)}"${f === libFolder ? ' selected' : ''}>${esc(f)}</option>`,
        )
        .join('') +
      (all.some((d) => !d.folder) && fold.length
        ? `<option value="-"${libFolder === '-' ? ' selected' : ''}>No folder</option>`
        : '');
    const q = libQ.trim().toLowerCase();
    let list = all.filter(
      (d) =>
        (!libFolder || (libFolder === '-' ? !d.folder : d.folder === libFolder)) &&
        (!q ||
          [d.name, d.material, (d.tags || []).join(' '), d.folder, d.notes]
            .join(' ')
            .toLowerCase()
            .includes(q)),
    );
    list.sort(
      libSort === 'name'
        ? (a, b) => String(a.name).localeCompare(String(b.name))
        : libSort === 'length'
          ? (a, b) => num(a.length) - num(b.length)
          : (a, b) => num(b.updated) - num(a.updated),
    );
    $('#lib').innerHTML = list.length
      ? list
          .map((d) => {
            const vs = d.versions || [];
            return `<li class="${d.id === part.id ? 'cur' : ''}"><span class="th">${thumb(d.pts)}</span><div class="t"><b>${esc(d.name || 'Untitled')}</b><span>${fmt(num(d.length), 1)} mm · ${num(d.bends)} bend${num(d.bends) === 1 ? '' : 's'}${d.wireD ? ' · Ø' + fmt(num(d.wireD)) : ''} ${esc(d.material || '')}</span><span class="tgs">${d.folder ? `<i class="fd">${esc(d.folder)}</i>` : ''}${(d.tags || []).map((t) => `<i>${esc(t)}</i>`).join('')}<small>${esc(new Date(num(d.updated)).toLocaleDateString())}</small></span></div>
    <div class="la"><button class="btn sm pri" data-load="${esc(d.id)}">Open</button><button class="btn sm" data-ver="${esc(d.id)}"${vs.length ? '' : ' disabled'} aria-expanded="${libOpen === d.id}">Versions${vs.length ? ' (' + vs.length + ')' : ''}</button><button class="btn sm" data-dup="${esc(d.id)}">Copy</button><button class="btn sm danger" data-del="${esc(d.id)}">${delArm === d.id ? 'Confirm' : 'Delete'}</button></div>
    ${libOpen === d.id ? `<ol class="vers">${vs.map((v, j) => `<li><span>${esc(new Date(num(v.t)).toLocaleString())} · ${(v.pts || []).length} points${v.name && v.name !== d.name ? ' · ' + esc(v.name) : ''}</span><button class="btn sm" data-restore="${esc(d.id)}" data-vj="${j}">Restore</button></li>`).join('')}</ol>` : ''}</li>`;
          })
          .join('')
      : `<li><div class="t"><b>${all.length ? 'No parts match' : 'No saved parts yet'}</b><span>${all.length ? 'Change the search or the folder.' : 'Save the current part to keep it here.'}</span></div></li>`;
    $('#piFolder').value = part.folder || '';
    $('#piTags').value = (part.tags || []).join(', ');
    $('#piNotes').value = part.notes || '';
  }

  function record() {
    return {
      name: part.name,
      material: part.material,
      wireD: part.wireD,
      units: 'mm',
      pts: part.pts.map((p) => ({ ...p })),
      corr: part.corr ? { ...part.corr } : null,
      params: part.params ? part.params.map((q) => ({ ...q })) : null,
      cons: part.cons ? part.cons.map((q) => ({ ...q })) : null,
      folder: part.folder || null,
      tags: part.tags ? part.tags.slice() : null,
      notes: part.notes || null,
      tol: part.tol || null,
      corrLog: part.corrLog || null,
      family: part.family || null,
      closed: part.closed || null,
      length: +C.dev.toFixed(3),
      bends: C.bends,
      lra: C.V.map((v, i) => ({
        i,
        L: v.L == null ? null : +v.L.toFixed(4),
        R: v.R == null ? null : +v.R.toFixed(3),
        A: v.A == null ? null : +v.A.toFixed(3),
        r: v.r,
      })),
      errors: C.iss.filter((x) => x.lvl === 'err').length,
      updated: Date.now(),
      v: 1,
    };
  }
  async function savePart(copy) {
    if (!part.pts.length) return toast('Nothing to save yet');
    ensureIds();
    if (copy || !part.id) {
      part.id = newId();
      if (copy) part.name = part.name + ' copy';
    }
    const rec = record();
    const prev = copy ? null : libList().find((x) => x.id === part.id);
    rec.versions = prev ? (prev.versions || []).slice(0, 10) : [];
    if (
      prev &&
      prev.pts &&
      JSON.stringify(prev.pts.map((q) => [q.x, q.y, q.z, q.r])) !==
        JSON.stringify(part.pts.map((q) => [q.x, q.y, q.z, q.r]))
    )
      rec.versions = [
        {
          t: num(prev.updated),
          name: prev.name,
          wireD: prev.wireD,
          material: prev.material,
          pts: prev.pts,
          corr: prev.corr || null,
          params: prev.params || null,
          cons: prev.cons || null,
        },
        ...rec.versions,
      ].slice(0, 10);
    try {
      await diskSavePart(part.id, rec);
      savedSig = sig();
      LS.set('wirecam.savedSig', savedSig);
      lastSig = JSON.stringify(part);
      LS.set('wirecam.draft', part);
      renderFoot();
      renderLib();
      toast('Saved “' + part.name + '”');
    } catch (e) {
      toast('Could not save.', { label: 'Try again', fn: () => savePart(copy) });
    }
  }
  $('#bSave').onclick = () => savePart(false);
  $('#lSave').onclick = () => savePart(false);
  $('#lCopy').onclick = () => savePart(true);
  $('#libQ').addEventListener('input', (e) => {
    libQ = e.target.value;
    renderLib();
  });
  $('#libFolder').onchange = (e) => {
    libFolder = e.target.value;
    renderLib();
  };
  $('#libSort').onchange = (e) => {
    libSort = e.target.value;
    renderLib();
  };
  const setInfo = () => {
    const f = $('#piFolder').value.trim(),
      t = $('#piTags')
        .value.split(',')
        .map((x) => x.trim())
        .filter(Boolean),
      n = $('#piNotes').value;
    if (f) part.folder = f.slice(0, 40);
    else delete part.folder;
    if (t.length) part.tags = t.slice(0, 12).map((x) => x.slice(0, 24));
    else delete part.tags;
    if (n.trim()) part.notes = n.slice(0, 2000);
    else delete part.notes;
    commit('Part info');
  };
  ['#piFolder', '#piTags', '#piNotes'].forEach((s) => $(s).addEventListener('change', setInfo));
  $('#libExp').onclick = async () => {
    const all = libList();
    if (!all.length) return toast('The library is empty');
    const text = JSON.stringify(
      { app: 'wire-bender', version: 1, exported: new Date().toISOString(), parts: all },
      null,
      1,
    );
    await window.WBSaveFile('wire_bender_library.json', text);
  };
  $('#libImp').onchange = async (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    try {
      const o = JSON.parse(await f.text()),
        arr = Array.isArray(o) ? o : o.parts;
      if (!Array.isArray(arr)) return toast('No parts in that file');
      const have = new Set(libList().map((x) => x.id));
      let n = 0;
      for (const src of arr.slice(0, 1000)) {
        const p = cleanPart(src);
        if (p.pts.length < 2) continue;
        const id =
          src.id && !have.has(src.id) && /^[\w.~:@+-]{1,80}$/.test(src.id) ? src.id : newId();
        const rec = {
          ...p,
          id: undefined,
          units: 'mm',
          length: num(src.length),
          bends: num(src.bends),
          updated: num(src.updated) || Date.now(),
          versions: Array.isArray(src.versions) ? src.versions.slice(0, 10) : [],
          corr: p.corr || null,
          params: p.params || null,
          cons: p.cons || null,
          folder: p.folder || null,
          tags: p.tags || null,
          notes: p.notes || null,
        };
        delete rec.id;
        await diskSavePart(id, rec);
        n++;
      }
      renderLib();
      toast(`Imported ${n} part${n === 1 ? '' : 's'}`);
    } catch (err) {
      toast('That file could not be read as a library.', {
        label: 'Choose another',
        fn: () => retryLibraryImport($),
      });
    }
  };
  $('#lib').addEventListener('click', async (e) => {
    const vb = e.target.closest('[data-ver]'),
      du = e.target.closest('[data-dup]'),
      rs = e.target.closest('[data-restore]');
    if (vb) {
      libOpen = libOpen === vb.dataset.ver ? null : vb.dataset.ver;
      renderLib();
      return;
    }
    if (rs) {
      const d = libList().find((x) => x.id === rs.dataset.restore),
        v = d && (d.versions || [])[+rs.dataset.vj];
      if (!v) return;
      part = cleanPart({ ...v, id: d.id, folder: d.folder, tags: d.tags, notes: d.notes });
      sel = -1;
      commit('Restore version of ' + d.name);
      fit(HOME);
      toast('Version restored. Save to keep it as the current one.');
      return;
    }
    if (du) {
      const d = libList().find((x) => x.id === du.dataset.dup);
      if (!d) return;
      const id = newId(),
        rec = { ...d, name: d.name + ' copy', updated: Date.now(), versions: [] };
      delete rec.id;
      try {
        await diskSavePart(id, rec);
        renderLib();
        toast('Copied');
      } catch (err) {
        toast('Could not copy');
      }
      return;
    }
    const o = e.target.closest('[data-load]'),
      d = e.target.closest('[data-del]');
    if (o) {
      const id = o.dataset.load,
        src = lib.find((x) => x.id === id);
      if (!src) return;
      part = cleanPart({ ...src, id });
      sel = -1;
      commit('Open “' + part.name + '”');
      savedSig = sig();
      LS.set('wirecam.savedSig', savedSig);
      renderFoot();
      renderLib();
      fit(HOME);
      toast('Opened “' + part.name + '”');
    }
    if (d) {
      const id = d.dataset.del;
      if (delArm !== id) {
        delArm = id;
        renderLib();
        setTimeout(() => {
          if (delArm === id) {
            delArm = null;
            renderLib();
          }
        }, 4000);
        return;
      }
      delArm = null;
      try {
        await diskDeletePart(id);
        renderLib();
        if (part.id === id) delete part.id;
        toast('Deleted');
      } catch (err) {
        toast('Could not delete. Try again.');
      }
    }
  });
  (async () => {
    if (partsHost()) {
      try {
        lib = await partsHost().list();
        const legacy = LS.get('wirecam.lib');
        if (!lib.length && legacy && typeof legacy === 'object') {
          for (const [id, rec] of Object.entries(legacy)) {
            if (rec && Array.isArray(rec.pts)) await diskSavePart(id, rec);
          }
          localStorage.removeItem('wirecam.lib');
        }
      } catch (e) {
        console.warn('Could not load parts from disk', e);
      }
    }
    renderLib();
  })();

  /* ---------- import / export ---------- */
  /* centreline with the bend arcs, as drawn (mm) */
  function centreline() {
    const { arcs, str } = pieces(),
      n = C.n,
      out = [];
    const push = (p) => {
      if (!out.length || out[out.length - 1].distanceTo(p) > 1e-6) out.push(p.clone());
    };
    for (let i = 0; i < n - 1; i++) {
      for (const p of str[i]) push(p);
      if (i + 1 < n - 1 && arcs[i + 1]) for (const p of arcs[i + 1].pts) push(p);
    }
    return out;
  }
  function exportText(kind) {
    const base = (part.name || 'wire-part').replace(/[^\w-]+/g, '_');
    let name, text;
    if (kind === 'json') {
      name = base + '.json';
      text = JSON.stringify({ ...record(), machine: M }, null, 2);
    } else if (kind === 'csv') {
      name = base + '.csv';
      text =
        'x,y,z,r\n' +
        part.pts.map((p) => [p.x, p.y, p.z, p.r].map((v) => fmt(v, 4)).join(',')).join('\n');
    } else if (kind === 'dxf') {
      name = base + '.dxf';
      const pth = centreline(),
        f = (v) => (+v).toFixed(4),
        L = [
          '0',
          'SECTION',
          '2',
          'HEADER',
          '9',
          '$INSUNITS',
          '70',
          '4',
          '0',
          'ENDSEC',
          '0',
          'SECTION',
          '2',
          'ENTITIES',
          '0',
          'POLYLINE',
          '8',
          'WIRE',
          '66',
          '1',
          '70',
          '8',
          '10',
          '0',
          '20',
          '0',
          '30',
          '0',
        ];
      pth.forEach((p) =>
        L.push('0', 'VERTEX', '8', 'WIRE', '10', f(p.x), '20', f(p.y), '30', f(p.z), '70', '32'),
      );
      L.push('0', 'SEQEND', '8', 'WIRE', '0', 'ENDSEC', '0', 'EOF');
      text = L.join('\n') + '\n';
    } else if (kind === 'stl') {
      name = base + '.stl';
      const g = tubeGeo(centreline(), null, part.wireD / 2, 24),
        P = g.getAttribute('position'),
        I = g.index.array,
        o = [`solid ${base}`],
        v = (k) => V3(P.getX(k), P.getY(k), P.getZ(k)),
        f = (x) => x.toExponential(6);
      for (let t = 0; t < I.length; t += 3) {
        const a = v(I[t]),
          b = v(I[t + 2]),
          c = v(I[t + 1]),
          nn = b.clone().sub(a).cross(c.clone().sub(a));
        if (nn.lengthSq() < 1e-20) continue;
        nn.normalize();
        o.push(
          ` facet normal ${f(nn.x)} ${f(nn.y)} ${f(nn.z)}`,
          '  outer loop',
          ...[a, b, c].map((p) => `   vertex ${f(p.x)} ${f(p.y)} ${f(p.z)}`),
          '  endloop',
          ' endfacet',
        );
      }
      o.push(`endsolid ${base}`);
      text = o.join('\n') + '\n';
      g.dispose();
    } else {
      name = base + '_lra.txt';
      text = `# ${part.name} | wire ${fmt(part.wireD)} mm ${part.material || ''} | developed ${fmt(C.dev, 2)} mm\n# bend  feed_mm  rotate_deg  bend_deg  radius_mm\n`;
      let k = 0;
      C.V.forEach((v, i) => {
        if (i > 0 && i < C.n - 1 && v.theta > EPS) {
          k++;
          text +=
            [k, fmt(C.S[i - 1].straight, 3), fmt(v.R, 3), fmt(v.A, 3), fmt(v.r, 3)].join('\t') +
            '\n';
        }
      });
      if (C.n >= 2) text += `tail\t${fmt(C.S[C.n - 2].straight, 3)}\n`;
    }
    return { name, text };
  }
  $$('[data-exp]').forEach(
    (b) =>
      (b.onclick = async () => {
        if (!part.pts.length) return toast('Nothing to export yet');
        const { name, text } = exportText(b.dataset.exp);
        await window.WBSaveFile(name, text);
      }),
  );
  /* STEP import: find the wire, show what was found, then import */
  let stepPending = null;
  function stepDialog(name, r) {
    const step = /\.(step|stp)$/i.test(name);
    if (!r.ok) {
      stepPending = null;
      openModal(
        step ? 'No wire part in this file' : 'No wire path in this file',
        `<p>${esc(r.reason)}</p>${step ? '<p class="hint">Export the wire as a solid body (a circle swept along the bend path). Spline sweeps can\'t be read yet; lines and arcs can.</p>' : ''}`,
      );
      return;
    }
    const flat = r.wireD == null,
      g = flat
        ? part.wireD
        : GAUGES.reduce((a, b) => (Math.abs(b - r.wireD) < Math.abs(a - r.wireD) ? b : a)),
      snap = flat || Math.abs(g - r.wireD) <= 0.03,
      d = flat ? part.wireD : snap ? g : r.wireD;
    const t = window.WBTool ? window.WBTool(d, part.material || '') : null,
      mr = t ? +t.Rc.toFixed(3) : null,
      diff = mr != null && r.radii.some((x) => Math.abs(x - mr) > 0.01);
    stepPending = { name: name.replace(/\.\w+$/, ''), r, d, mr };
    openModal(
      flat ? 'Wire path found' : 'Wire part found',
      `<div class="kv">${flat ? `<div><span>Wire Ø</span><b>${fmt(d, 2)} mm (current gauge)</b></div><div><span>Points</span><b>${r.pts.length}</b></div>` : `<div><span>Wire Ø</span><b>${fmt(r.wireD, 3)} mm</b></div><div><span>Machine gauge</span><b>${snap ? 'Ø' + fmt(g, 2) : 'none'}</b></div>`}<div><span>Bends</span><b>${r.bends}</b></div><div><span>Developed length</span><b>${fmt(r.length, 1)} mm</b></div><div><span>Bend radius in the file</span><b>${
        r.radii.length
          ? r.radii
              .slice(0, 6)
              .map((x) => 'R ' + fmt(x, 2))
              .join(', ') + (r.radii.length > 6 ? '…' : '')
          : '—'
      }</b></div><div><span>Machine radius</span><b>${mr != null ? 'R ' + fmt(mr, 2) : '—'}</b></div></div>
    ${!snap ? `<p class="hint" style="color:var(--warn)">Ø${fmt(r.wireD, 3)} isn't one of the machine's gauges (0.5 to 5 mm in 0.25 steps). It imports as drawn; pick a gauge at the top to bend it.</p>` : ''}
    ${r.notes.length ? `<ul class="hint" style="padding-left:18px">${r.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>` : ''}
    <p class="hint">Units in the file: ${esc(r.units)}.</p>
    ${diff ? `<label class="chk"><input type="checkbox" id="stepRad"${step ? ' checked' : ''}> Set every bend to the machine radius R ${fmt(mr, 2)} (bend points stay put)</label>${step ? '' : '<p class="hint" style="margin-top:2px">Leave it off to keep the drawn radii; larger ones are step-bent.</p>'}` : ''}
    <label class="chk"><input type="checkbox" id="stepOrigin"${step ? '' : ' checked'}> Move the start point to the origin</label>
    <div class="row" style="margin-top:10px"><button class="btn pri" data-stepimp="1">Import as a new part</button><button class="btn" data-close="1">Cancel</button></div>`,
    );
  }
  function stepImport() {
    const s = stepPending;
    if (!s) return;
    const rad = $('#stepRad'),
      org = $('#stepOrigin');
    let pts = s.r.pts.map((q) => ({ ...q }));
    if (rad && rad.checked) pts.forEach((q) => (q.r = s.mr));
    if (org && org.checked) {
      const o = { ...pts[0] };
      pts.forEach((q) => {
        q.x = rnd(q.x - o.x);
        q.y = rnd(q.y - o.y);
        q.z = rnd(q.z - o.z);
      });
    }
    part = cleanPart({ name: s.name, material: part.material, wireD: s.d, pts });
    sel = -1;
    stepPending = null;
    commit('Import ' + s.name);
    fit(HOME);
    closeModal();
    toast(`Imported “${part.name}”: ${s.r.bends} bends`);
  }
  $('#imp').onchange = async (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    if (/\.(step|stp)$/i.test(f.name)) {
      if (f.size > 80e6) return toast('That STEP file is over 80 MB');
      try {
        const t = await f.text();
        stepDialog(
          f.name,
          window.WBStep
            ? window.WBStep.findWire(t)
            : { ok: false, reason: 'The STEP reader did not load. Reload the page.' },
        );
      } catch (err) {
        toast('That STEP file could not be read');
      }
      return;
    }
    const iopt = { defR: M.defR, gap: Math.max(2, part.wireD * 1.5) },
      ext = (f.name.match(/\.(\w+)$/) || ['', ''])[1].toLowerCase();
    if (['dxf', 'svg', 'lra'].includes(ext)) {
      if (f.size > 40e6) return toast('That file is over 40 MB');
      try {
        const t = await f.text();
        stepDialog(
          f.name,
          !window.WBImp
            ? { ok: false, reason: 'The importer did not load. Reload the page.' }
            : window.WBImp[ext](t, iopt),
        );
      } catch (err) {
        toast('That file could not be read');
      }
      return;
    }
    try {
      const t = await f.text();
      let p;
      if (
        window.WBImp &&
        !/^\s*[{[]/.test(t) &&
        /^\s*(#|;|\/\/).*feed.*$/im.test(t) &&
        /bend/i.test(t)
      ) {
        stepDialog(f.name, window.WBImp.lra(t, iopt));
        return;
      }
      if (/^\s*[{[]/.test(t)) {
        const o = JSON.parse(t);
        p = cleanPart(Array.isArray(o) ? { pts: o } : o);
        delete p.id;
      } else {
        const pts = [];
        t.split(/\r?\n/).forEach((l) => {
          const v = l
            .split(/[\s,;]+/)
            .filter(Boolean)
            .map(Number);
          if (v.length >= 3 && v.slice(0, 3).every(isFinite))
            pts.push({ x: v[0], y: v[1], z: v[2], r: isFinite(v[3]) ? v[3] : M.defR });
        });
        p = cleanPart({
          name: f.name.replace(/\.\w+$/, ''),
          material: part.material,
          wireD: part.wireD,
          pts,
        });
      }
      if (!p.pts.length)
        return toast(
          'No points found in that file. A CSV needs one x,y,z (and optional radius) per line.',
          { label: 'Choose another', fn: () => $('#imp').click() },
        );
      part = p;
      sel = -1;
      commit('Import ' + f.name);
      fit(HOME);
      toast(`Imported ${p.pts.length} points`);
    } catch (err) {
      toast(
        'That file could not be read. Supported: STEP, DXF, SVG, LRA, JSON, CSV (x,y,z per line).',
        { label: 'Choose another', fn: () => $('#imp').click() },
      );
    }
  };

  /* ---------- wiring ---------- */
  $$('#dTabs button').forEach(
    (b) =>
      (b.onclick = () => {
        $$('#dTabs button').forEach((x) => x.setAttribute('aria-selected', x === b));
        $$('.dside .pane').forEach((p) => p.classList.toggle('act', p.id === 'p-' + b.dataset.tab));
        const nav = $('#dTabs');
        if (nav) nav.hidden = b.dataset.tab !== 'lib';
      }),
  );
  $$('[data-view]').forEach(
    (b) => (b.onclick = () => (b.dataset.view === 'home' ? fit(HOME) : fit())),
  );
  $('#mSel').onclick = () => setMode('select');
  $('#mDraw').onclick = () => setMode('draw');
  $('#mMeas').onclick = () => setMode(mode === 'measure' ? 'select' : 'measure');
  $$('[data-pl]').forEach(
    (b) =>
      (b.onclick = () => {
        if (mode !== 'draw') setMode('draw');
        pickPlane(+b.dataset.pl);
      }),
  );
  $('#snap').onchange = (e) => {
    snap = +e.target.value;
    syncHandle();
  };
  $('#bLbl').onclick = () => {
    showLabels = !showLabels;
    $('#bLbl').classList.toggle('on', showLabels);
    $('#bLbl').setAttribute('aria-pressed', String(showLabels));
  };
  $('#bLbl').classList.add('on');
  $('#bLbl').setAttribute('aria-pressed', 'true');
  $('#bUndo').onclick = undo;
  $('#bRedo').onclick = redo;
  orbit.addEventListener('change', () => {
    if (mode === 'draw' && lastEvt && !anim && !down) drawPreview();
  });
  document.addEventListener('keydown', (e) => {
    if (
      document.body.classList.contains('ws-control') ||
      document.body.classList.contains('ws-program')
    )
      return;
    const tg = e.target.tagName;
    const typing = tg === 'INPUT' || tg === 'TEXTAREA' || tg === 'SELECT';
    const mod = e.ctrlKey || e.metaKey;
    if (e.key === 'Escape' && msel.size > 1 && !typing) {
      msel.clear();
      rebuild3D();
      hudIdle();
      return;
    }
    if (e.key === 'Escape') {
      if (!$('#modal').hidden) return closeModal();
      if (!$('#histPop').hidden) return histOpen(false);
      if (issOpen) return issToggle(issOpen);
      if (cmdS) {
        cmdClose(false);
        return;
      }
      if (!$('#fctx').hidden) {
        $('#fctx').hidden = true;
        return;
      }
      if (typing) return;
      if (mode === 'measure') {
        if (mCur.length || measL.length) {
          mCur = [];
          measL = [];
          rebuild3D();
          measHud();
        } else setMode('select');
        return;
      }
      if (mode === 'draw') {
        if (lockL != null || lockA != null) {
          lockL = lockA = null;
          drawPreview();
        } else setMode('select');
      } else select(-1);
      return;
    }
    if (typing) return;
    if (e.key === '?') {
      e.preventDefault();
      keysOpen();
      return;
    }
    if (mod && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      e.shiftKey ? redo() : undo();
    } else if (mod && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      redo();
    } else if (mod && e.key.toLowerCase() === 's') {
      e.preventDefault();
      savePart(false);
    } else if (mod) return;
    /* plane by key: 1 = XY, 2 = XZ, 3 = YZ while no plane is picked; Shift+1/2/3 any time (plain digits then type a length) */
    else if (
      mode === 'draw' &&
      triad.visible &&
      !mod &&
      ((planeK == null && /^[123]$/.test(e.key)) || (e.shiftKey && /^Digit[123]$/.test(e.code)))
    ) {
      e.preventDefault();
      pickPlane({ 1: 2, 2: 1, 3: 0 }[e.code ? e.code.slice(-1) : e.key]);
    } else if (mode === 'draw' && /^[0-9.]$/.test(e.key) && part.pts.length && planeK == null) {
      e.preventDefault();
      toast(
        'Pick a plane first: click XY, XZ or YZ at the last point, or press 1 (XY), 2 (XZ), 3 (YZ)',
      );
    } else if (mode === 'draw' && /^[0-9.]$/.test(e.key) && part.pts.length) {
      e.preventDefault();
      if (!DS) drawPreview();
      dimL.classList.add('on');
      dimL.focus();
      dimL.value = e.key;
      lockL = parseFloat(e.key) > 0 ? parseFloat(e.key) : null;
      drawPreview();
    } else if (mode === 'draw' && e.key === 'Enter') {
      e.preventDefault();
      if (planeK != null || !part.pts.length) placeDraw();
    } else if (mode === 'draw' && (e.key === 'p' || e.key === 'P') && part.pts.length) {
      planeK = null;
      planeBtns();
      lockL = lockA = null;
      drawPreview();
      hudIdle();
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      if (mode === 'measure') {
        if (mCur.length) mCur.pop();
        else measL.pop();
        rebuild3D();
        measHud();
      } else delSel();
    } else if ('lLdD'.includes(e.key)) setMode(mode === 'draw' ? 'select' : 'draw');
    else if (e.key === 'm' || e.key === 'M') setMode(mode === 'measure' ? 'select' : 'measure');
    else if (e.key === 'r' || e.key === 'R') $('#designBendRadius').click();
    else if (e.key === 's' || e.key === 'S') setMode('select');
    else if (e.key === 'f' || e.key === 'F') fit();
    else if (e.key === 'h' || e.key === 'H') fit(HOME);
  });
  new MutationObserver(theme).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-theme'],
  });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    if (APP.theme === 'system') appApply();
  });

  /* ---------- Fusion-style shell: ribbon menus, browser tree, timeline, nav bar, command dialog, context menu ---------- */
  var ic = (n) => `<svg class="fi" aria-hidden="true"><use href="#i-${n}"/></svg>`;
  /* ribbon: tool groups open a menu listing every tool in the group with its shortcut */
  const frMenu = $('#frMenu');
  $('#ribbon').addEventListener('click', (e) => {
    const l = e.target.closest('[data-frm]');
    if (!l) return;
    e.stopPropagation();
    const g = l.closest('.frg'),
      open = !frMenu.hidden && frMenu.dataset.g === l.dataset.frm;
    frMenu.hidden = true;
    $$('.frl').forEach((x) => x.setAttribute('aria-expanded', 'false'));
    if (open) return;
    const items = [...g.querySelectorAll('.frb:not([data-frm])')]
      .map((b) => {
        const t = b.querySelector('span').textContent,
          k = b.dataset.key || '';
        return `<button class="frmi" data-proxy="${b.id || ''}" data-proxyi="${[...g.querySelectorAll('.frb:not([data-frm])')].indexOf(b)}">${b.querySelector('svg').outerHTML}<span>${esc(b.dataset.long || t)}</span>${k ? `<kbd>${esc(k)}</kbd>` : ''}</button>`;
      })
      .concat(
        (g.dataset.more ? JSON.parse(g.dataset.more) : []).map(
          (m) =>
            `<button class="frmi" data-act="${m[0]}">${ic(m[1])}<span>${esc(m[2])}</span>${m[3] ? `<kbd>${esc(m[3])}</kbd>` : ''}</button>`,
        ),
      );
    frMenu.innerHTML = items.join('');
    frMenu.dataset.g = l.dataset.frm;
    const r = l.getBoundingClientRect();
    frMenu.style.left = Math.min(innerWidth - 270, r.left) + 'px';
    frMenu.style.top = r.bottom + 4 + 'px';
    frMenu.hidden = false;
    l.setAttribute('aria-expanded', 'true');
    frMenu._g = g;
  });
  frMenu.addEventListener('click', (e) => {
    const b = e.target.closest('.frmi');
    if (!b) return;
    frMenu.hidden = true;
    $$('.frl').forEach((x) => x.setAttribute('aria-expanded', 'false'));
    if (b.dataset.act) return frAct(b.dataset.act);
    const src = [...frMenu._g.querySelectorAll('.frb:not([data-frm])')][+b.dataset.proxyi];
    if (src) src.click();
  });
  document.addEventListener('click', (e) => {
    if (!frMenu.hidden && !e.target.closest('#frMenu,[data-frm]')) {
      frMenu.hidden = true;
      $$('.frl').forEach((x) => x.setAttribute('aria-expanded', 'false'));
    }
  });
  function frAct(a) {
    const T = { mx: 1, my: 1, mz: 1, rx: 1, ry: 1, rz: 1, clean: 1 };
    if (T[a]) {
      const b = document.querySelector(`.pane [data-tool="${a}"]`);
      if (b) b.click();
      return;
    }
    if (a.startsWith('exp-')) {
      const b = document.querySelector(`.pane [data-exp="${a.slice(4)}"]`);
      if (b) b.click();
      return;
    }
    if (a === 'lib') {
      showTab('lib');
      return;
    }
    if (a === 'machine') {
      setOpen('machine');
      return;
    }
    if (a === 'checks') {
      showTab('check');
      return;
    }
  }
  function showTab(t) {
    if (t === 'check') {
      openIssuesPopover();
      return;
    }
    document.body.classList.remove('noinsp');
    LS.set('wirecam.ui', { ...uiS(), insp: true });
    const nav = $('#dTabs');
    if (nav) nav.hidden = t !== 'lib';
    const b = document.querySelector(`#dTabs [data-tab="${t}"]`);
    if (b) b.click();
  }
  var uiS = () => LS.get('wirecam.ui') || {};
  const bOn = () => {
    const s = uiS();
    return s.browser != null ? s.browser !== false : false;
  };
  function panels() {
    const s = uiS();
    document.body.classList.toggle('nobrowser', !bOn());
    document.body.classList.toggle('noinsp', s.insp === false);
    $('#rBrowser').classList.toggle('on', bOn());
    $('#rBrowser').setAttribute('aria-pressed', String(bOn()));
    $('#rInsp').classList.toggle('on', s.insp !== false);
    $('#rInsp').setAttribute('aria-pressed', String(s.insp !== false));
    setTimeout(() => window.dispatchEvent(new Event('resize')), 20);
  }
  $('#rBrowser').onclick = () => {
    LS.set('wirecam.ui', { ...uiS(), browser: !bOn() });
    panels();
  };
  $('#rInsp').onclick = () => {
    const s = uiS();
    LS.set('wirecam.ui', { ...s, insp: s.insp === false });
    panels();
  };
  $('#brX').onclick = () => {
    LS.set('wirecam.ui', { ...uiS(), browser: false });
    panels();
  };
  $('#rSeg').onclick = () => {
    if (!part.pts.length)
      return toast('Draw the first point with Line, or pick a shape from the ribbon');
    cmdOpen(
      'Segment',
      'seg',
      `<p class="hint" style="margin:0 0 8px">Bends the wire at its end, then feeds a straight.</p><div class="fcf"><label>Length<span><input class="ti" id="sgL" type="number" step="any" value="${esc($('#qL').value)}"> mm</span></label><label>Rotate<span><input class="ti" id="sgR" type="number" step="any" value="${esc($('#qR').value)}"> °</span></label><label>Bend<span><input class="ti" id="sgA" type="number" step="any" value="${esc($('#qA').value)}"> °</span></label></div>`,
      () => {
        $('#qL').value = $('#sgL').value;
        $('#qR').value = $('#sgR').value;
        $('#qA').value = $('#sgA').value;
        $('#qAdd').click();
        return true;
      },
    );
  };
  $('#rIns').onclick = () => {
    if (sel < 0) return toast('Select a point first');
    $('#pIns').click();
  };
  $('#rDel').onclick = () => {
    if (sel < 0) return toast('Select a point first');
    delSel();
  };
  $('#rScale').onclick = () => {
    if (!part.pts.length) return toast('Nothing to scale yet');
    cmdOpen(
      'Scale',
      'scale',
      `<div class="fcf"><label>Scale factor<span><input class="ti" id="scF" type="number" step="any" value="${esc($('#tScale').value || 100)}"> %</span></label></div><p class="hint">Scales every point about the origin. Radii stay as they are.</p>`,
      () => {
        $('#tScale').value = $('#scF').value;
        const b = document.querySelector('.pane [data-tool="scale"]');
        if (b) b.click();
        return true;
      },
    );
  };
  $('#rLen').onclick = () => consAdd('len');
  $('#rAng').onclick = () => consAdd('ang');
  $('#rAx').onclick = () => consAdd('ax');
  $('#rPar').onclick = () => {
    showTab('shape');
    setTimeout(() => {
      const b = $('#consBox');
      b.scrollIntoView({ block: 'start', behavior: 'smooth' });
      if (!(part.params || []).length) $('#parAdd').click();
    }, 50);
  };
  $('#rChk').onclick = () => openIssuesPopover({ toggle: true });
  $('#rDrw').onclick = () => $('#bDrawing').click();
  $('#rImp').onclick = () => $('#imp').click();
  $('#rLib').onclick = () => showTab('lib');
  $('#designBendRadius').onclick = () => {
    if (!(sel > 0 && sel < part.pts.length - 1 && C.V[sel].theta > EPS)) {
      const b = C.V.findIndex((v, i) => i > 0 && i < C.n - 1 && v.theta > EPS);
      if (b < 0) return toast('The part has no bends yet');
      toast('Select a bend point first (or double-click one)');
      return;
    }
    bendOpen(sel);
  };
  $('#rExp').onclick = () => {
    const b = document.querySelector('.frl[data-frm="out"]');
    b.click();
  };

  /* ---------- command dialog ---------- */
  var cmdS = null;
  function cmdOpen(title, kind, html, ok, cancel) {
    if (cmdS) cmdClose(false);
    cmdS = { kind, ok, cancel };
    $('#cmdOK').textContent = 'OK';
    $('#cmdT').textContent = title;
    $('#cmdB').innerHTML = html;
    $('#cmd').hidden = false;
    const f = $('#cmdB').querySelector('input,select');
    if (f) {
      f.focus();
      if (f.select) f.select();
    }
  }
  function cmdPlace(side) {
    const c = $('#cmd');
    c.style.left = c.style.top = '';
    c.classList.toggle('left', side === 'left');
  }
  /* the dialog can be dragged by its title bar, like Fusion's command dialogs */
  (() => {
    let d = null;
    const c = $('#cmd'),
      hd = c.querySelector('.fch');
    hd.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button')) return;
      const r = c.getBoundingClientRect(),
        v = vp.getBoundingClientRect();
      d = { x: e.clientX - r.left, y: e.clientY - r.top, v };
      hd.setPointerCapture(e.pointerId);
    });
    hd.addEventListener('pointermove', (e) => {
      if (!d) return;
      const x = clamp(e.clientX - d.v.left - d.x, 4, d.v.width - c.offsetWidth - 4),
        y = clamp(e.clientY - d.v.top - d.y, 4, d.v.height - 60);
      c.style.left = x + 'px';
      c.style.top = y + 'px';
      c.style.right = 'auto';
      c.classList.remove('left');
    });
    hd.addEventListener('pointerup', () => {
      d = null;
    });
  })();
  function cmdClose(apply) {
    const s = cmdS;
    if (!s) return;
    if (apply && s.ok && s.ok() === false) return;
    cmdS = null;
    $('#cmd').hidden = true;
    if (!apply && s.cancel) s.cancel();
    syncHandle();
  }
  $('#cmdOK').onclick = () => cmdClose(true);
  $('#cmdCancel').onclick = () => cmdClose(false);
  $('#cmdX').onclick = () => cmdClose(false);
  $('#cmd').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.tagName === 'INPUT') {
      e.preventDefault();
      e.target.dispatchEvent(new Event('change'));
      cmdClose(true);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      cmdClose(false);
    }
  });

  /* ---------- bend radius: standard (one stroke) or larger (step bent), with a drag handle and the step polygon in 3D ---------- */
  var BE = null,
    hdrag = null;
  var stepTool = () => {
    const T = window.WBTool ? window.WBTool(part.wireD, part.material || '') : null,
      P =
        window.WBProgram && WBProgram.profile
          ? WBProgram.profile()
          : { stepTol: 0.1, stepMax: 10, stepMinFeed: 0.3 };
    return { T, P };
  };
  function bendDn(i) {
    let k = 0;
    for (let j = 1; j <= i; j++) if (C.V[j].theta > EPS) k++;
    return k;
  }
  function bendLimits(i) {
    const v = C.V[i],
      th = v.theta,
      tn = Math.tan(Math.min(th, 179.5 * DEG) / 2),
      { T } = stepTool(),
      Rc = T ? T.Rc : M.defR;
    const prevT = i - 1 > 0 ? C.V[i - 1].t : 0,
      nextT = i + 1 < C.n - 1 ? C.V[i + 1].t : 0,
      availA = C.segs[i - 1].len - prevT,
      availB = C.segs[i].len - nextT;
    const keepA = i - 1 > 0 ? Math.max(0, M.minFeed) : Math.max(0, M.minEnd || 0),
      keepB = i + 1 < C.n - 1 ? Math.max(0, M.minFeed) : Math.max(0, M.minEnd || 0);
    return {
      Rc,
      Rmax: Math.max(Rc, Math.min(availA, availB) / tn),
      Rok: Math.max(Rc, Math.min(availA - keepA, availB - keepB) / tn),
      tn,
    };
  }
  function stepInfo(i, R) {
    const v = C.V[i],
      { T, P } = stepTool();
    if (!T || !window.WBSim) return null;
    const sp = WBSim.stepPlan(R, v.theta, T, P);
    return sp ? { ...sp, Rc: T.Rc, P } : { N: 1, Rc: T.Rc, P };
  }
  function bendOpen(i) {
    if (!(i > 0 && i < part.pts.length - 1) || !(C.V[i].theta > EPS))
      return toast('Pick a point where the wire bends');
    ensureIds();
    if (mode !== 'select') setMode('select');
    sel = i;
    const snapPts = JSON.stringify(part.pts),
      r0 = part.pts[i].r;
    BE = { i, snapPts, r0, k: part.pts[i].k };
    cmdOpen(
      `Bend ${bendDn(i)} · point ${i}`,
      'bend',
      '<div id="beBody"></div>',
      () => {
        const p = part.pts[BE.i];
        const msg =
          p.r > BE.Rc + 0.01
            ? `Bend ${bendDn(BE.i)}: R ${fmt(p.r, 2)} (step bent)`
            : `Bend ${bendDn(BE.i)}: machine radius`;
        BE = null;
        drawHandle();
        commit(msg);
        return true;
      },
      () => {
        part.pts = JSON.parse(BE.snapPts);
        BE = null;
        drawHandle();
        update();
      },
    );
    bendRender();
    rebuild3D();
    renderTable();
    syncHandle();
    const s = scr(C.P[i]);
    cmdPlace(s.x > vp.clientWidth * 0.5 ? 'left' : 'right');
  }
  function bendRender() {
    if (!BE) return;
    const i = BE.i,
      v = C.V[i],
      r = part.pts[i].r,
      L = bendLimits(i),
      si = stepInfo(i, r),
      std = r <= L.Rc + 0.01;
    BE.Rc = L.Rc;
    const ang = v.theta / DEG,
      lk = consAt('ang', i),
      hi = Math.max(L.Rc * 4, Math.min(L.Rmax, L.Rc * 80));
    $('#beBody').innerHTML =
      `<div class="fcf"><label>Bend angle<span><input class="ti" id="beA" type="number" step="0.1" min="0" max="179.9" value="${fmt(ang, 2)}"${lk && !/^[-+]?[\d.]+$/.test(lk.e) ? ' disabled title="Follows ' + esc(lk.e) + '"' : ''}> °</span></label></div>
    <div class="besel" role="radiogroup" aria-label="Bend radius"><button role="radio" aria-checked="${std}" data-bem="std" class="${std ? 'on' : ''}">${ic('bend')}<b>Machine radius</b><small>R ${fmt(L.Rc, 2)} · one stroke</small></button><button role="radio" aria-checked="${!std}" data-bem="big" class="${!std ? 'on' : ''}">${ic('step')}<b>Larger radius</b><small>made in small steps</small></button></div>
    ${
      std
        ? ''
        : `<div class="fcf"><label>Radius<span><input class="ti" id="beR" type="number" step="0.5" min="${fmt(L.Rc, 2)}" max="${fmt(L.Rmax, 1)}" value="${fmt(r, 2)}"> mm</span></label></div>
    <input type="range" id="beS" min="${L.Rc}" max="${hi}" step="0.1" value="${Math.min(r, hi)}" aria-label="Radius">
    <div class="bequick">${[5, 8, 10, 15, 20, 25, 30, 40, 50, 75, 100]
      .filter((x) => x > L.Rc + 0.4 && x <= L.Rmax + 1e-9)
      .slice(0, 8)
      .map(
        (x) =>
          `<button class="btn sm${Math.abs(x - r) < 0.01 ? ' on' : ''}" data-ber="${x}">R ${x}</button>`,
      )
      .join('')}</div>`
    }
    <div class="beinfo">${std ? `<span>Bent in one stroke around the nozzle exit.</span>` : si && si.N > 1 ? `<span><b>${si.N} steps</b> of ${fmt(si.d / DEG, 2)}°</span><span>${fmt(si.feed, 2)} mm feed between steps</span><span>arc within ${fmt(si.dev, 3)} mm</span>` : '<span>Step plan not available: open the Program workspace once.</span>'}
    <span>arc length ${fmt(r * v.theta, 1)} mm · uses ${fmt(r * L.tn, 1)} mm of each straight</span>${!std && r > L.Rok + 0.01 ? `<span class="warn">The straights next to it get shorter than the minimum. Up to R ${fmt(L.Rok, 1)} keeps them.</span>` : ''}${!std ? `<span class="mute">Largest that fits: R ${fmt(L.Rmax, 1)}. Drag the arrow in the view to change it.</span>` : ''}</div>
    ${!std && si && si.N > 1 ? `<p class="hint" style="margin:6px 0 0">Step size follows Program › Tooling › Step bending (arc tolerance ${fmt(si.P.stepTol, 2)} mm, largest step ${fmt(si.P.stepMax, 1)}°).</p>` : ''}`;
    drawHandle();
  }
  function bendSetR(R, live) {
    if (!BE) return;
    const L = bendLimits(BE.i);
    R = clamp(R, L.Rc, L.Rmax);
    part.pts[BE.i].r = +R.toFixed(3);
    update(true);
    if (!live) bendRender();
    else {
      const s = $('#beS'),
        n = $('#beR');
      if (s) s.value = R;
      if (n) n.value = fmt(R, 2);
      const si = stepInfo(BE.i, R),
        inf = $('#cmdB .beinfo');
      if (inf && si && si.N > 1) {
        const sp = inf.querySelectorAll('span');
        if (sp[0]) sp[0].innerHTML = `<b>${si.N} steps</b> of ${fmt(si.d / DEG, 2)}°`;
        if (sp[1]) sp[1].textContent = `${fmt(si.feed, 2)} mm feed between steps`;
        if (sp[2]) sp[2].textContent = `arc within ${fmt(si.dev, 3)} mm`;
      }
      drawHandle();
    }
  }
  $('#cmdB').addEventListener('click', (e) => {
    if (!BE) return;
    const m = e.target.closest('[data-bem]'),
      q = e.target.closest('[data-ber]');
    if (m) {
      const L = bendLimits(BE.i);
      bendSetR(
        m.dataset.bem === 'std'
          ? L.Rc
          : Math.max(
              part.pts[BE.i].r > L.Rc + 0.01
                ? part.pts[BE.i].r
                : Math.min(L.Rmax, Math.max(L.Rc * 4, 10)),
              L.Rc,
            ),
      );
      return;
    }
    if (q) bendSetR(+q.dataset.ber);
  });
  $('#cmdB').addEventListener('input', (e) => {
    if (!BE) return;
    if (e.target.id === 'beS') bendSetR(+e.target.value, true);
  });
  $('#cmdB').addEventListener('change', (e) => {
    if (!BE) return;
    const t = e.target;
    if (t.id === 'beS') bendSetR(+t.value);
    else if (t.id === 'beR') {
      const v = parseFloat(t.value);
      if (isFinite(v)) bendSetR(v);
      else bendRender();
    } else if (t.id === 'beA') {
      const v = parseFloat(t.value);
      if (!isFinite(v) || v <= 0 || v >= 180) {
        bendRender();
        return;
      }
      const i = BE.i;
      if (consAt('ang', i)) {
        consAt('ang', i).e = fmt(v, 4);
        consSolve(i);
      } else {
        const rows = lraRows();
        rows[i].A = (Math.sign(rows[i].A) || 1) * v;
        rebuildLRA(rows);
      }
      update(true);
      bendRender();
    }
  });
  /* 3D: arrow on the arc that drags the radius, and the step polygon the machine will make */
  function drawHandle() {
    const g = G.hdl;
    disposeG(g);
    if (!BE || !C || !C.V[BE.i]) return;
    const i = BE.i,
      v = C.V[i],
      ar = pieces().arcs[i];
    if (!ar) return;
    const mid = ar.pts[Math.floor(ar.pts.length / 2)],
      w = ar.u.clone().multiplyScalar(-1),
      c = v.p.clone(),
      dirOut = mid.clone().sub(c);
    if (dirOut.lengthSq() < 1e-12) dirOut.copy(ar.u);
    dirOut.normalize();
    /* arrow pointing away from the corner: dragging it outward makes the radius larger */
    const s = wpp(mid) * 30,
      base = mid.clone().addScaledVector(dirOut, s * 0.35),
      tip = base.clone().addScaledVector(dirOut, s);
    const mat = new THREE.MeshBasicMaterial({ color: TH.acc, depthTest: false, toneMapped: false }),
      shaft = new THREE.Mesh(new THREE.CylinderGeometry(s * 0.06, s * 0.06, s * 0.7, 10), mat),
      cone = new THREE.Mesh(new THREE.ConeGeometry(s * 0.18, s * 0.36, 14), mat);
    const q = new THREE.Quaternion().setFromUnitVectors(V3(0, 1, 0), dirOut);
    shaft.quaternion.copy(q);
    cone.quaternion.copy(q);
    shaft.position.copy(base).addScaledVector(dirOut, s * 0.35);
    cone.position.copy(base).addScaledVector(dirOut, s * 0.82);
    [shaft, cone].forEach((m) => {
      m.renderOrder = 20;
      g.add(m);
    });
    BE.h = { mid, dirOut, tip, base };
    const ring = new THREE.Mesh(new THREE.TorusGeometry(s * 0.16, s * 0.04, 8, 24), mat);
    ring.position.copy(base);
    ring.quaternion.copy(q);
    ring.renderOrder = 20;
    g.add(ring);
    /* the step polygon */
    const r = part.pts[i].r,
      si = stepInfo(i, r);
    if (si && si.N > 1) {
      const a = C.segs[i - 1].dir,
        b = C.segs[i].dir,
        n = a.clone().cross(b).normalize(),
        tR = r * Math.tan(v.theta / 2),
        h = r * Math.tan(si.d / 2);
      let q2 = v.p.clone().addScaledVector(a, -tR + h),
        dir = a.clone();
      const poly = [v.p.clone().addScaledVector(a, -tR)],
        dots = [];
      for (let k = 1; k <= si.N; k++) {
        poly.push(q2.clone());
        dots.push(q2.clone());
        if (k < si.N) {
          dir.applyAxisAngle(n, si.d).normalize();
          q2.addScaledVector(dir, 2 * h);
        }
      }
      poly.push(v.p.clone().addScaledVector(b, tR));
      const ln = mkLine(poly, TH.acc, false, 1);
      ln.renderOrder = 19;
      ln.material.depthTest = false;
      g.add(ln);
      const ds = Math.max(part.wireD * 0.35, wpp(mid) * 2.2);
      for (const d of dots) {
        const m = new THREE.Mesh(sphere, mat);
        m.scale.setScalar(ds);
        m.position.copy(d);
        m.renderOrder = 20;
        g.add(m);
      }
    }
  }
  function hdlHit(mx, my) {
    if (!BE || !BE.h) return false;
    const a = scr(BE.h.base),
      b = scr(BE.h.tip);
    if (!a.ok || !b.ok) return false;
    const ux = b.x - a.x,
      uy = b.y - a.y,
      L2 = ux * ux + uy * uy;
    if (L2 < 1) return Math.hypot(mx - a.x, my - a.y) < 14;
    const t = clamp(((mx - a.x) * ux + (my - a.y) * uy) / L2, 0, 1);
    return Math.hypot(a.x + ux * t - mx, a.y + uy * t - my) < 12;
  }
  function hdlStart(e, mx, my) {
    const h = BE.h,
      a = scr(h.mid),
      b = scr(h.mid.clone().addScaledVector(h.dirOut, 10)),
      px = Math.hypot(b.x - a.x, b.y - a.y) / 10;
    if (px < 1e-3) return false;
    const th = C.V[BE.i].theta,
      sec = 1 / Math.cos(th / 2) - 1;
    hdrag = {
      mx,
      my,
      ux: (b.x - a.x) / (px * 10),
      uy: (b.y - a.y) / (px * 10),
      px,
      r0: part.pts[BE.i].r,
      sec,
    };
    el.setPointerCapture(e.pointerId);
    el.style.cursor = 'grabbing';
    return true;
  }
  el.addEventListener(
    'pointermove',
    (e) => {
      if (!hdrag) return;
      e.stopImmediatePropagation();
      const [mx, my] = evXY(e),
        d = ((mx - hdrag.mx) * hdrag.ux + (my - hdrag.my) * hdrag.uy) / hdrag.px;
      /* the arc middle sits R·(sec(θ/2) − 1) from the corner */
      let R = hdrag.sec > 1e-6 ? (hdrag.r0 * hdrag.sec + d) / hdrag.sec : hdrag.r0 + d;
      const st = snap > 0 ? Math.max(0.5, snap / 2) : 0.1;
      R = Math.round(R / st) * st;
      bendSetR(R, true);
      hud.innerHTML = `<b>R ${fmt(part.pts[BE.i].r, 2)} mm</b> · drag along the arrow · release to keep, then OK`;
    },
    true,
  );
  el.addEventListener(
    'pointerup',
    (e) => {
      if (!hdrag) return;
      e.stopImmediatePropagation();
      hdrag = null;
      el.style.cursor = '';
      bendRender();
      hudIdle();
    },
    true,
  );
  el.addEventListener('dblclick', (e) => {
    if (mode !== 'select') return;
    const [mx, my] = evXY(e),
      i = nearPt(mx, my, []);
    if (i > 0 && i < part.pts.length - 1 && C.V[i].theta > EPS) bendOpen(i);
  });

  /* ---------- right-click menu (marking-menu style list) ---------- */
  const ctx = $('#fctx');
  function ctxOpen(e, mx, my) {
    const i = nearPt(mx, my, []),
      n = part.pts.length,
      isB = i > 0 && i < n - 1 && C.V[i] && C.V[i].theta > EPS;
    let items = [];
    if (i >= 0) {
      select(i);
      const tl0 = tolOf();
      items = [
        isB ? ['bend', 'bend', 'Bend radius…', 'R'] : null,
        isB
          ? [
              'critang',
              'lock',
              (tl0.crit[dimKey('ang', i)] ? '✓ ' : '') + `Critical: bend ${i} angle`,
              '',
            ]
          : null,
        i > 0
          ? [
              'critlen',
              'lock',
              (tl0.crit[dimKey('len', i - 1)] ? '✓ ' : '') + `Critical: length ${i - 1}–${i}`,
              '',
            ]
          : null,
        isB
          ? ['lockang', 'ang', consAt('ang', i) ? 'Unlock bend angle' : 'Lock bend angle', '']
          : null,
        i > 0
          ? [
              'locklen',
              'len',
              consAt('len', i - 1) ? `Unlock length ${i - 1}–${i}` : `Lock length ${i - 1}–${i}`,
              '',
            ]
          : null,
        ['ins', 'ins', 'Insert point after', ''],
        ['meas', 'meas', 'Measure from here', 'M'],
        ['del', 'del', 'Delete point', 'Del'],
      ].filter(Boolean);
    } else
      items = [
        ['line', 'line', 'Line', 'D'],
        ['seg', 'seg', 'Segment…', ''],
        ['meas', 'meas', 'Measure', 'M'],
        ['fit', 'fit', 'Fit view', 'F'],
        ['home', 'home', 'Home view', 'H'],
        ['undo', 'rot', 'Undo', 'Ctrl+Z'],
      ];
    ctx.innerHTML = items
      .map(
        ([k, icn, t, kb]) =>
          `<button class="frmi" data-cx="${k}">${ic(icn)}<span>${esc(t)}</span>${kb ? `<kbd>${esc(kb)}</kbd>` : ''}</button>`,
      )
      .join('');
    ctx.dataset.i = i;
    ctx.hidden = false;
    const vr = vp.getBoundingClientRect(),
      w = ctx.offsetWidth,
      h = ctx.offsetHeight;
    ctx.style.left = Math.min(vr.width - w - 6, mx + 4) + 'px';
    ctx.style.top = Math.min(vr.height - h - 6, my + 4) + 'px';
  }
  ctx.addEventListener('click', (e) => {
    const b = e.target.closest('[data-cx]');
    if (!b) return;
    ctx.hidden = true;
    const i = +ctx.dataset.i,
      k = b.dataset.cx;
    if (k === 'critang') {
      toggleCrit('ang', i);
      return;
    }
    if (k === 'critlen') {
      toggleCrit('len', i - 1);
      return;
    }
    if (k === 'bend') bendOpen(i);
    else if (k === 'lockang') {
      const c = consAt('ang', i);
      if (c) {
        part.cons = part.cons.filter((x) => x !== c);
        if (!part.cons.length) delete part.cons;
        commit(`Unlock bend ${i}`);
      } else {
        sel = i;
        consAdd('ang');
      }
    } else if (k === 'locklen') {
      const c = consAt('len', i - 1);
      if (c) {
        part.cons = part.cons.filter((x) => x !== c);
        if (!part.cons.length) delete part.cons;
        commit(`Unlock length ${i - 1}–${i}`);
      } else {
        sel = i;
        consAdd('len');
      }
    } else if (k === 'ins') $('#pIns').click();
    else if (k === 'del') delSel();
    else if (k === 'meas') {
      setMode('measure');
      if (i >= 0) {
        ensureIds();
        mCur = [{ t: 'v', a: part.pts[i].k }];
        rebuild3D();
        measHud();
      }
    } else if (k === 'line') setMode('draw');
    else if (k === 'seg') $('#rSeg').click();
    else if (k === 'fit') fit();
    else if (k === 'home') fit(HOME);
    else if (k === 'undo') undo();
  });
  document.addEventListener(
    'pointerdown',
    (e) => {
      if (!ctx.hidden && !e.target.closest('#fctx')) ctx.hidden = true;
    },
    true,
  );

  /* ---------- browser tree ---------- */
  var brOpen = new Set(LS.get('wirecam.tree') || ['bends', 'straights']);
  /* ---------- bend bar: the bends and straights in wire order under the view, like Fusion's timeline ----------
   Click selects (same as the Browser did), double-click a bend opens its radius, the colours are the machine
   clearance of that piece (red: hits, amber: under 5 mm) when the live check has run. */
  function renderBendBar() {
    const s = $('#fbbS');
    if (!s || !C) return;
    const n = C.n,
      P = part.pts,
      { T } = stepTool(),
      Rc = T ? T.Rc : M.defR,
      io = typeof insOK === 'function' && insOK(),
      cls = (k) => {
        if (!io) return '';
        const o = mcRes.ins[k];
        return !o ? '' : o.c < 0 ? ' err' : o.c < 5 ? ' warn' : '';
      };
    const out = [];
    for (let s0 = 0; s0 < n - 1; s0++) {
      const L = C.S[s0];
      if (!L) continue;
      const lk = consAt('len', s0);
      out.push(
        `<button class="bbs${s0 + 1 === sel ? ' sel' : ''}${cls('s' + s0)}" aria-pressed="${s0 + 1 === sel ? 'true' : 'false'}" data-bi="${s0 + 1}" data-tip="${s0 === 0 ? 'Lead-in' : s0 === n - 2 ? 'Tail' : 'Straight ' + s0 + '–' + (s0 + 1)}: ${fmt(L.len, 1)} mm${L.straight >= 0 ? ', ' + fmt(L.straight, 1) + ' free' : ''}">${lk ? ic('lock') : ''}<span>${fmt(L.len, 1)}</span></button>`,
      );
      const i = s0 + 1;
      if (i < n - 1) {
        const v = C.V[i];
        if (!(v && v.theta > EPS)) continue;
        const step = P[i].r > Rc + 0.01,
          si = step ? stepInfo(i, P[i].r) : null,
          la = consAt('ang', i);
        out.push(
          `<button class="bbb${i === sel ? ' sel' : ''}${cls('p' + i)}" aria-pressed="${i === sel ? 'true' : 'false'}" data-bi="${i}" data-bb="1" data-tip="Bend ${bendDn(i)}: ${fmt(v.theta / DEG, 1)}°, R ${fmt(P[i].r, 1)}${step ? ` (${si && si.N > 1 ? si.N + ' steps' : 'step bent'})` : ''}. Double-click: bend radius">${ic(step ? 'step' : 'bend')}<b>${fmt(v.theta / DEG, 0)}°</b><small>${bendDn(i)}</small>${la ? ic('lock') : ''}</button>`,
        );
      }
    }
    s.innerHTML = out.join('') || '<span class="fbbe">Draw a line to start (L)</span>';
    const nb = out.filter((x) => x.startsWith('<button class="bbb')).length;
    $('#fbbT').textContent = n > 1 ? `${nb} bend${nb === 1 ? '' : 's'}` : '';
    const c = s.querySelector('.sel');
    if (c) c.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  $('#fbbS').addEventListener('click', (e) => {
    const b = e.target.closest('[data-bi]');
    if (b) select(+b.dataset.bi);
  });
  $('#fbbS').addEventListener('dblclick', (e) => {
    const b = e.target.closest('[data-bb]');
    if (b) bendOpen(+b.dataset.bi);
  });
  function renderTree() {
    renderBendBar();
    const t = $('#ftree');
    if (!t || !C) return;
    const n = C.n,
      { T } = stepTool(),
      Rc = T ? T.Rc : M.defR,
      P = part.pts;
    const node = (key, icn, label, count, kids, extra = '') =>
      `<li class="tn${brOpen.has(key) ? ' open' : ''}"><div class="trw" data-tg="${key}"><span class="car">${kids ? '▸' : ''}</span>${ic(icn)}<span class="tlab">${label}</span>${count != null ? `<span class="tc">${count}</span>` : ''}${extra}</div>${kids && brOpen.has(key) ? `<ul>${kids}</ul>` : ''}</li>`;
    const bends = [];
    for (let i = 1; i < n - 1; i++) {
      const v = C.V[i];
      if (!(v.theta > EPS)) continue;
      const step = P[i].r > Rc + 0.01,
        si = step ? stepInfo(i, P[i].r) : null,
        lk = consAt('ang', i);
      bends.push(
        `<li><div class="trw leaf${i === sel ? ' sel' : ''}" data-ti="${i}" data-tb="1" title="Double-click: bend radius">${ic(step ? 'step' : 'bend')}<span class="tlab">Bend ${bendDn(i)} <small>${fmt(v.theta / DEG, 1)}° · R ${fmt(P[i].r, 1)}</small></span>${step ? `<span class="badge st">${si && si.N > 1 ? si.N + ' steps' : 'step'}</span>` : ''}${lk ? ic('lock') : ''}</div></li>`,
      );
    }
    const strs = [];
    for (let s = 0; s < n - 1; s++) {
      const lk = consAt('len', s),
        ax = (part.cons || []).find(
          (c) =>
            c.t === 'ax' &&
            ((c.a === P[s].k && c.b === P[s + 1].k) || (c.b === P[s].k && c.a === P[s + 1].k)),
        );
      strs.push(
        `<li><div class="trw leaf${s + 1 === sel ? ' sel' : ''}" data-ti="${s + 1}">${ic('len')}<span class="tlab">${s === 0 ? 'Lead-in' : s === n - 2 ? 'Tail' : 'Straight ' + s + '–' + (s + 1)} <small>${fmt(C.S[s].len, 1)} mm${C.S[s].straight >= 0 ? ' · ' + fmt(C.S[s].straight, 1) + ' free' : ''}</small></span>${lk ? ic('lock') : ''}${ax ? `<span class="badge">${ax.ax.toUpperCase()}</span>` : ''}</div></li>`,
      );
    }
    const pars = (part.params || [])
      .map(
        (q) =>
          `<li><div class="trw leaf" data-tpar="1">${ic('par')}<span class="tlab">${esc(q.n)} <small>= ${fmt(q.v, 3)}</small></span></div></li>`,
      )
      .join('');
    const locks = (part.cons || []).length,
      ms = measL.length;
    t.innerHTML = `<ul class="root"><li class="tn open"><div class="trw rootr">${ic('lib')}<span class="tlab"><b>${esc(part.name)}</b></span></div><ul>
    <li><div class="trw leaf" data-tdoc="1">${ic('edit')}<span class="tlab">Wire <small>Ø${fmt(part.wireD)} · ${esc(part.material || 'no material')}</small></span></div></li>
    <li><div class="trw leaf">${ic('org')}<span class="tlab">Origin <small>grid and axes</small></span><button class="eye${G.grid.visible ? ' on' : ''}" data-teye="grid" aria-label="Show grid">${ic('eye')}</button></div></li>
    <li><div class="trw leaf" data-tbar="1">${ic('bend')}<span class="tlab">Bends and straights <small>in the bar under the view</small></span><span class="tc">${bends.length}</span></div></li>
    ${node('params', 'par', 'Parameters', (part.params || []).length, pars + '<li><div class="trw leaf" data-tpar="add">' + ic('seg') + '<span class="tlab"><small>Add parameter</small></span></div></li>')}
    <li><div class="trw leaf" data-tpar="1">${ic('lock')}<span class="tlab">Locks</span><span class="tc">${locks}</span></div></li>
    <li><div class="trw leaf">${ic('meas')}<span class="tlab">Measurements</span><span class="tc">${ms}</span>${ms ? `<button class="eye" data-tclr="1" aria-label="Clear measurements">${ic('del')}</button>` : ''}</div></li>
  </ul></li></ul>`;
  }
  $('#ftree').addEventListener('click', (e) => {
    const tg = e.target.closest('[data-tg]'),
      ti = e.target.closest('[data-ti]'),
      ey = e.target.closest('[data-teye]'),
      pr = e.target.closest('[data-tpar]'),
      cl = e.target.closest('[data-tclr]'),
      dc = e.target.closest('[data-tdoc]');
    if (ey) {
      G.grid.visible = !G.grid.visible;
      G.axes.visible = G.grid.visible;
      $('#nGrid').classList.toggle('on', G.grid.visible);
      $('#nGrid').setAttribute('aria-pressed', String(G.grid.visible));
      renderTree();
      return;
    }
    if (cl) {
      measL = [];
      mCur = [];
      rebuild3D();
      renderTree();
      return;
    }
    if (tg) {
      const k = tg.dataset.tg;
      brOpen.has(k) ? brOpen.delete(k) : brOpen.add(k);
      LS.set('wirecam.tree', [...brOpen]);
      renderTree();
      return;
    }
    if (ti) {
      select(+ti.dataset.ti);
      return;
    }
    if (pr) {
      if (pr.dataset.tpar === 'add') $('#parAdd').click();
      $('#rPar').click();
      return;
    }
    if (dc) {
      showTab('shape');
      $('#wD').focus();
    }
    if (e.target.closest('[data-tbar]')) {
      const b = $('#fbbS .bbb');
      if (b) b.focus();
    }
  });
  $('#ftree').addEventListener('dblclick', (e) => {
    const ti = e.target.closest('[data-tb]');
    if (ti) bendOpen(+ti.dataset.ti);
  });

  /* ---------- timeline ---------- */
  var tlIcon = (l) =>
    /^Add|^New|Line/.test(l)
      ? 'line'
      : /^Move|^Change \d+ points/.test(l)
        ? 'move'
        : /^Fix/.test(l)
          ? 'fix'
          : /^Lock|^Unlock|^Segment .* along|^Remove lock|^Change lock/.test(l)
            ? 'lock'
            : /^Parameter|=|^Rename|^Remove [A-Z]/.test(l)
              ? 'par'
              : /^Import|^Open|^Restore/.test(l)
                ? 'file'
                : /^Bend \d|R \d|radi/.test(l)
                  ? 'bend'
                  : /Mirror|Rotate|Scale|Reverse|origin|Remove straight/.test(l)
                    ? 'rot'
                    : /^Delete/.test(l)
                      ? 'del'
                      : /^Wire|^Material/.test(l)
                        ? 'edit'
                        : 'edit';
  function renderTimeline() {
    const s = $('#tlStrip');
    if (!s) return;
    const all = [
      ...hist.map((x) => ({ l: x.l })),
      { l: curLabel, cur: 1 },
      ...fut
        .slice()
        .reverse()
        .map((x) => ({ l: x.l, f: 1 })),
    ];
    s.innerHTML =
      all
        .map(
          (x, k) =>
            `<button class="tlc${x.cur ? ' cur' : x.f ? ' fut' : ''}" data-tlk="${k}" data-tip="${esc(x.l)}" aria-label="${esc(x.l)}">${ic(tlIcon(x.l))}</button>`,
        )
        .join('') + '<span class="tlm" aria-hidden="true"></span>';
    const c = s.querySelector('.cur');
    if (c) {
      const m = s.querySelector('.tlm');
      s.insertBefore(m, c.nextSibling);
      c.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
    $('#tlPrev').disabled = !hist.length;
    $('#tlFirst').disabled = !hist.length;
    $('#tlNext').disabled = !fut.length;
    $('#tlLast').disabled = !fut.length;
  }
  $('#tlStrip').addEventListener('click', (e) => {
    const b = e.target.closest('[data-tlk]');
    if (b) jumpTo(+b.dataset.tlk);
  });
  $('#tlFirst').onclick = () => jumpTo(0);
  $('#tlPrev').onclick = undo;
  $('#tlNext').onclick = redo;
  $('#tlLast').onclick = () => jumpTo(hist.length + fut.length);

  /* ---------- nav bar ---------- */
  $('#nGrid').onclick = () => {
    G.grid.visible = !G.grid.visible;
    G.axes.visible = G.grid.visible;
    $('#nGrid').classList.toggle('on', G.grid.visible);
    $('#nGrid').setAttribute('aria-pressed', String(G.grid.visible));
    renderTree();
  };
  $('#nGrid').classList.add('on');
  $('#nGrid').setAttribute('aria-pressed', 'true');
  panels();

  /* ---------- bridge for the Program workspace ---------- */
  window.WB = {
    libParts: () => {
      try {
        return libList().map((d) => ({
          name: d.name,
          wireD: d.wireD,
          material: d.material,
          pts: d.pts,
        }));
      } catch (e) {
        return [];
      }
    },
    part: () => JSON.parse(JSON.stringify(part)),
    setLimits(o, note) {
      const lk = new Set(Object.keys(o).filter((k) => k in MDEF));
      const lch = [...lk].join() !== [...locked].join();
      locked = lk;
      let ch = false;
      for (const k in o) {
        if (k in MDEF && (k === 'bidir' ? M.bidir !== !!o[k] : Math.abs(M[k] - o[k]) > 1e-9)) {
          M[k] = k === 'bidir' ? !!o[k] : Math.max(0, +o[k]);
          ch = true;
        }
      }
      $('#mSync').textContent = note || 'These limits drive the checks on this page.';
      if (ch) {
        renderMachine();
        machineChanged();
      } else {
        if (lch) renderMachine();
        renderWire();
      }
      return ch;
    },
    refresh() {
      renderWire();
    },
    setRadii(r) {
      if (!part.pts.length) return;
      part.pts.forEach((p) => (p.r = r));
      commit(`Every bend R ${fmt(r, 2)}`);
    },
    setCorr(c, log) {
      const p = cleanPart({ ...part, corr: c, corrLog: log === undefined ? part.corrLog : log });
      if (p.corr) part.corr = p.corr;
      else delete part.corr;
      if (p.corrLog) part.corrLog = p.corrLog;
      else delete part.corrLog;
      commit('Bend corrections from measuring');
    },
    corrLog() {
      return part.corrLog || {};
    },
    insHov(x, y) {
      const r = el.getBoundingClientRect();
      insHover(x - r.left, y - r.top);
      return {
        hidden: insTip.hidden,
        txt: insTip.textContent,
        bar: insBarEl.hidden,
        barTxt: insBarEl.textContent,
      };
    },
    setCrit(t, i) {
      toggleCrit(t, i);
    },
    setPts(pts) {
      part.pts = pts.map((p) => ({ x: +p.x, y: +p.y, z: +p.z, r: +p.r || M.defR }));
      sel = -1;
      commit('Set points');
      goView(null, true, true);
    },
    pick(i) {
      select(i);
    },
    ghDbg() {
      const g = G.ghw;
      return {
        kids: g ? g.children.length : -1,
        sn: GH.sn
          ? {
              n: GH.sn.wire.length,
              first: GH.sn.wire[0],
              last: GH.sn.wire[GH.sn.wire.length - 1],
              mc: GH.sn.mc && GH.sn.mc.c,
            }
          : null,
        vis: GHM ? GHM.root.visible : null,
        hl: !!(GHM && GHM.hl),
        mc:
          GH.mc && GH.mc[GH.k]
            ? {
                c: GH.mc[GH.k].c,
                prim: GH.mc[GH.k].prim && GH.mc[GH.k].prim.n,
                part: GH.mc[GH.k].prim && GH.mc[GH.k].prim.part,
              }
            : null,
        parts: GHM ? [...GHM.byPart.keys()].length : 0,
      };
    },
    rngDbg(o) {
      if (o) {
        if ('sel' in o) sel = o.sel;
        if ('drag' in o) pdrag = o.drag ? { i: 1, moved: true } : null;
        if (o.check) machCheck();
      }
      return { d: RNG.d, busy: RNG.busy, prev: RNG_PREV.size };
    },
    insDbg() {
      return {
        ok: insOK(),
        ins: mcRes && mcRes.ins ? Object.keys(mcRes.ins).length : null,
        trace: !!(mcRes && mcRes.trace),
        job: !!mcJob,
        sig: mcSig === curSig(),
        col: INS.col,
        rng: { busy: RNG.busy, done: RNG.done, total: RNG.total, keys: Object.keys(RNG.d) },
        sel,
        mode,
      };
    },
    ptXY(i) {
      const s2 = scr(P3(i)),
        r = el.getBoundingClientRect();
      return s2.ok ? { x: r.left + s2.x, y: r.top + s2.y } : null;
    },
    sel() {
      return { sel, msel: [...msel] };
    },
    pts() {
      return part.pts.map((p) => [p.x, p.y, p.z]);
    },
    handleXY() {
      if (!BE || !BE.h) return null;
      const a = scr(BE.h.base),
        b = scr(BE.h.tip),
        r = el.getBoundingClientRect();
      return {
        x: r.left + (a.x + b.x) / 2,
        y: r.top + (a.y + b.y) / 2,
        dx: b.x - a.x,
        dy: b.y - a.y,
      };
    },
    fixHelper() {
      location.hash = 'design';
      setTimeout(fxOpen, 150);
    },
    fixAuto: (k) => fxAuto(k),
    fixCancel: () => fxAutoCancel(),
    fixState: () => FXA,
    fixApply: (k) => fxAutoApply(k),
    sceneColors() {
      const hex = (c) => '#' + c.getHexString().toUpperCase();
      const srgb = (c) => {
        const k = c.clone().convertLinearToSRGB();
        const h = (v) =>
          Math.min(255, Math.max(0, Math.round(v * 255)))
            .toString(16)
            .padStart(2, '0');
        return ('#' + h(k.r) + h(k.g) + h(k.b)).toUpperCase();
      };
      return {
        bg: scene.background ? hex(scene.background) : '',
        gridMinor: TH.gridMinor ? srgb(TH.gridMinor) : '',
        gridMajor: TH.gridMajor ? srgb(TH.gridMajor) : '',
        wire: TH.wire ? srgb(TH.wire) : '',
        marker: TH.ink ? srgb(TH.ink) : '',
      };
    },
    goDesign(i) {
      location.hash = 'design';
      if (i != null && i >= 0 && i < part.pts.length) {
        setTimeout(() => {
          select(i);
          fit();
        }, 60);
      }
    },
  };
  renderMachine();
  C = compute();
  theme();
  update();
  goView(HOME, true, true);
  renderLib();
  hudIdle();
  loop();
})();
