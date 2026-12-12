/* Wire Bender v2: CAM planner and full bending simulation (no DOM, also runs in Node for tests).
   Machine frame: +X = feed direction, nozzle exit face at X = 0, wire on the X axis,
   Z = bend axis at A = 0 (A0 = bend plane horizontal). Head parts turn with A about X;
   the lift group moves with Y along the head z axis; the disc group also turns with Z.
   Units: mm and degrees. */
(function (root) {
  'use strict';
  const DEG = Math.PI / 180;
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
  const axpy = (a, b, s) => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
  const len = (a) => Math.hypot(a[0], a[1], a[2]);
  const norm = (a) => {
    const l = len(a);
    return l > 1e-12 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0];
  };
  function rotAx(v, k, ang) {
    const c = Math.cos(ang),
      s = Math.sin(ang),
      d = dot(k, v) * (1 - c),
      x = cross(k, v);
    return [
      v[0] * c + x[0] * s + k[0] * d,
      v[1] * c + x[1] * s + k[1] * d,
      v[2] * c + x[2] * s + k[2] * d,
    ];
  }
  function perp(d) {
    const a = Math.abs(d[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
    return norm(axpy(a, d, -dot(a, d)));
  }
  const wrap180 = (a) => {
    a = ((((a + 180) % 360) + 360) % 360) - 180;
    return a;
  };
  const onAx = (p) => Math.abs(p[1]) < 1e-7 && Math.abs(p[2]) < 1e-7;

  /* ---------------- tooling ---------------- */
  /* CAD v2.8 tooling sets: pins (head Ø), nozzle bushing, guides, V-groove feed rolls and the measuring wheel change together.
   s100 = feed steps/mm at [d_min, d_max] of the set (the wire sits deeper in the V when thinner). Bend limits are
   computed from the geometry (no CAD check of the v2.8 heads yet). */
  const PIN_SETS = [
    { id: 'T1', range: [0.5, 1.0], head: 14, s100: [65.4, 64.81] },
    { id: 'T2', range: [1.25, 2.0], head: 13, s100: [66.92, 66.0] },
    { id: 'T3', range: [2.25, 3.0], head: 12, s100: [68.19, 67.23] },
    { id: 'T4', range: [3.25, 4.0], head: 11, s100: [69.5, 68.51] },
    { id: 'T5', range: [4.25, 5.0], head: 10, s100: [70.87, 69.84] },
  ];
  /* feed steps/mm for a wire Ø in a set, interpolated between d_min and d_max */
  function setS100(set, d) {
    if (!set || !set.s100) return null;
    const [a, b] = set.range,
      t = b > a ? Math.max(0, Math.min(1, (d - a) / (b - a))) : 1;
    return +(set.s100[0] + (set.s100[1] - set.s100[0]) * t).toFixed(2);
  }
  const MATERIALS = {
    'Mild steel': { k: 3, c: 0.5 },
    'Galvanised steel': { k: 3, c: 0.5 },
    'Annealed steel (tie wire)': { k: 2, c: 0.3 },
    'Stainless steel': { k: 6, c: 1 },
    'Stainless steel 316': { k: 6, c: 1 },
    'Spring steel': { k: 10, c: 2 },
    'Music wire': { k: 12, c: 2.5 },
    Copper: { k: 2, c: 0.3 },
    Brass: { k: 4, c: 0.5 },
    'Phosphor bronze': { k: 7, c: 1 },
    Aluminium: { k: 4, c: 0.5 },
    Titanium: { k: 12, c: 2 },
  };
  /* Material data for the springback and force model. E in GPa. Strength is fixed (sut, MPa) or follows the
   spring-wire size law sut = A / d^m (Shigley, d in mm). syR = yield / tensile strength. minIR = smallest inside
   bend radius as a multiple of d before cracking becomes likely (rule of thumb). Approximate catalogue values. */
  const MATPROP = {
    'Mild steel': { E: 205, sut: 450, syR: 0.75, minIR: 0 },
    'Galvanised steel': { E: 205, sut: 450, syR: 0.75, minIR: 0.5 },
    'Annealed steel (tie wire)': { E: 200, sut: 380, syR: 0.65, minIR: 0 },
    'Stainless steel': { E: 193, sut: 900, syR: 0.7, minIR: 0.5 },
    'Stainless steel 316': { E: 193, sut: 850, syR: 0.65, minIR: 0.5 },
    'Spring steel': { E: 206, A: 1855, m: 0.187, syR: 0.85, minIR: 1 },
    'Music wire': { E: 207, A: 2211, m: 0.145, syR: 0.8, minIR: 1 },
    Copper: { E: 117, sut: 260, syR: 0.75, minIR: 0 },
    Brass: { E: 100, sut: 450, syR: 0.75, minIR: 0.5 },
    'Phosphor bronze': { E: 110, sut: 750, syR: 0.8, minIR: 1 },
    Aluminium: { E: 69, sut: 260, syR: 0.8, minIR: 0.5 },
    Titanium: { E: 105, sut: 450, syR: 0.77, minIR: 1.5 },
  };
  const PDEF = {
    stepKeepUp: true,
    combine: true,
    liftLow: true,
    lidMode: 0,
    cutMode: 0,
    cutOn: 8,
    cutOff: 9,
    cutDwell: 400,
    pinR: 25,
    pinAng: 18.66,
    pinTop: 6,
    lift: 10,
    discR: 36,
    discTop: -10,
    discThk: 15,
    bushOut: 7,
    noseR: 9,
    rnAuto: true,
    rn: 2,
    geo21: true,
    machSource: 'latest',
    feedF: 4000,
    bendF: 3600,
    discF: 7200,
    rotF: 7200,
    liftF: 1200,
    dwell: 0,
    bendMax: 7200,
    bendMin: 600,
    whip: 2,
    learnSb: true,
    fpAuto: true,
    batch: 0,
    proven: {},
    tolLen: 1,
    cutSd: 0.5,
    leadSd: 0.2,
    feedSd0: 0.1,
    feedSdPct: 0.2,
    rollSd: 0.3,
    rotLimit: 200,
    zMin: -155,
    zMax: 155,
    z155: true,
    margin: 1,
    tableZ: -495,
    tableEdge: 2000,
    allowShift: true,
    bidir: true,
    syncDesign: true,
    cutAllow: 0,
    maxStock: 2500,
    stepTol: 0.1,
    stepMax: 10,
    stepMinFeed: 0.3,
    simpleModel: false,
    prompts: true,
    cutPause: true,
    devX: 1,
    devAng: 2,
    zMotorNm: 3,
    zRatio: 20,
    zEff: 0.9,
    zDerate: 0.7,
    zGearNom: 30,
    zGearMax: 60,
    sb: {},
    cal: {},
    matp: {},
    model: null,
    machine: null,
    rod: null,
  };
  const DEFAULT_MODEL = [
    /* CAD v2.1 head outline (design doc, 6 Dec 2026) with simple blocks for the rotation module and cabinet */
    { n: 'Nozzle holder', g: 'head', t: 'cyl', ax: 0, c: [0, 0], r: 8, lo: -20, hi: -7, die: true },
    {
      n: 'Nozzle holder',
      g: 'head',
      t: 'cyl',
      ax: 0,
      c: [0, 0],
      r: 9,
      lo: -37.4,
      hi: -20,
      die: true,
    },
    { n: 'Nozzle holder cone', g: 'head', t: 'cyl', ax: 0, c: [0, 0], r: 15.1, lo: -60, hi: -37.4 },
    { n: 'Nozzle holder cone', g: 'head', t: 'cyl', ax: 0, c: [0, 0], r: 21.2, lo: -83, hi: -60 },
    { n: 'Nozzle holder cone', g: 'head', t: 'cyl', ax: 0, c: [0, 0], r: 29, lo: -112, hi: -83 },
    { n: 'Head plate', g: 'head', t: 'box', min: [-127, -51, -366], max: [-112, 51, -12] },
    { n: 'Head plate boss', g: 'head', t: 'cyl', ax: 0, c: [0, 0], r: 50, lo: -127, hi: -112 },
    { n: 'Tower cover', g: 'head', t: 'cyl', ax: 2, c: [0, 0], r: 40, lo: -366, hi: -11 },
    { n: 'Tower cover', g: 'head', t: 'cyl', ax: 2, c: [0, 0], r: 51, lo: -366, hi: -22 },
    { n: 'Tower cover', g: 'head', t: 'box', min: [-80, -51, -366], max: [0, 51, -22] },
    { n: 'Tower cover', g: 'head', t: 'box', min: [-112, -51, -366], max: [-80, 51, -31] },
    { n: 'Quill flange', g: 'head', t: 'cyl', ax: 0, c: [0, 0], r: 40, lo: -142, hi: -127 },
    { n: 'Quill', g: 'head', t: 'cyl', ax: 0, c: [0, 0], r: 28, lo: -170, hi: -142 },
    { n: 'Quill housing', g: 'fixed', t: 'cyl', ax: 0, c: [0, 0], r: 75, lo: -276, hi: -170 },
    { n: 'Cabinet', g: 'fixed', t: 'box', min: [-620, -265, -540], max: [-250, 140, 123] },
  ];

  /* the machine from CAD that ships with the app (set by the page once loaded) */
  /* part names in sentences: lower case, but keep part codes like BH-03 */
  const S_lc = (n) =>
    /^[A-Z]{2}-\d/.test(n)
      ? n.replace(/^(\S+)\s+(.*)$/, (a, c, r) => c + ' ' + r.toLowerCase())
      : n.toLowerCase();
  let BUILTIN_MODEL = null,
    MODEL_GEN = 0;
  function setBuiltinModel(m) {
    MODEL_GEN++;
    try {
      PREFIX.clear();
      MOVES.clear();
    } catch (e) {
      /* nothing cached yet */
    }
    BUILTIN_MODEL = Array.isArray(m) && m.length ? cleanModel(m) : null;
    return !!BUILTIN_MODEL;
  }
  function cleanProfile(o) {
    const p = JSON.parse(JSON.stringify(PDEF));
    if (!o || typeof o !== 'object') return p;
    if (
      o.rod &&
      typeof o.rod === 'object' &&
      isFinite(+o.rod.f) &&
      +o.rod.f > 0.3 &&
      +o.rod.f < 3 &&
      typeof o.rod.key === 'string'
    )
      p.rod = {
        key: o.rod.key.slice(0, 60),
        f: +o.rod.f,
        date: +o.rod.date || 0,
        n: +o.rod.n || 1,
      };
    for (const k in PDEF) {
      if (
        k === 'sb' ||
        k === 'model' ||
        k === 'cal' ||
        k === 'machine' ||
        k === 'matp' ||
        k === 'rod'
      )
        continue;
      if (typeof PDEF[k] === 'boolean') {
        if (typeof o[k] === 'boolean') p[k] = o[k];
      } else if (isFinite(+o[k]) && o[k] !== '' && o[k] !== null) p[k] = +o[k];
    }
    /* a feed rate of 0 or below would reach the G-code as F0 (GRBL error:22 or a move that never ends) */
    for (const k of ['feedF', 'bendF', 'discF', 'rotF', 'liftF', 'bendMax', 'bendMin'])
      if (!(p[k] > 0)) p[k] = PDEF[k];
    if (o.sb && typeof o.sb === 'object')
      for (const m in o.sb) {
        const v = o.sb[m];
        if (v && isFinite(+v.k) && isFinite(+v.c))
          p.sb[String(m).slice(0, 40)] = { k: +v.k, c: +v.c };
      }
    if (o.cal && typeof o.cal === 'object')
      for (const key in o.cal) {
        const v = o.cal[key];
        if (v && isFinite(+v.k) && isFinite(+v.c))
          p.cal[String(key).slice(0, 60)] = {
            k: +v.k,
            c: +v.c,
            date: +v.date || 0,
            pts: Array.isArray(v.pts)
              ? v.pts
                  .filter((q) => Array.isArray(q) && q.length >= 2 && q.every((x) => isFinite(+x)))
                  .slice(-120)
                  .map((q) => q.map(Number))
              : [],
          };
      }
    if (o.matp && typeof o.matp === 'object')
      for (const m in o.matp) {
        const v = o.matp[m];
        if (v && +v.E > 1 && +v.sut > 1)
          p.matp[String(m).slice(0, 40)] = {
            E: +v.E,
            sut: +v.sut,
            syR: clamp(+v.syR || 0.75, 0.3, 1),
            minIR: Math.max(0, +v.minIR || 0),
          };
      }
    if (o.proven && typeof o.proven === 'object') {
      p.proven = {};
      const ks = Object.keys(o.proven).slice(-200);
      for (const k of ks) {
        const v = o.proven[k];
        if (v && Array.isArray(v.sides) && v.sides.every((x) => x === 1 || x === -1))
          p.proven[String(k).slice(0, 200)] = {
            sides: v.sides.slice(0, 60),
            rev: !!v.rev,
            n: +v.n || 1,
            t: +v.t || 0,
          };
      }
    }
    if (Array.isArray(o.model)) p.model = cleanModel(o.model);
    /* CAD v2.8: the disc travels ±155° (the half-ring sensor); profiles that kept the old ±160° default move once */
    if (!o.z155) {
      if (+o.zMax === 160) p.zMax = 155;
      if (+o.zMin === -160) p.zMin = -155;
    }
    /* CAD v2.1: the bushing sticks out 7 mm (was 12 in the earlier profile); move profiles saved before it once */
    if (!o.geo21) {
      if (+o.bushOut === 12) p.bushOut = 7;
    }
    p.machSource = ['latest', 'builtin', 'local'].includes(o.machSource) ? o.machSource : 'latest';
    if (o.machine && typeof o.machine === 'object' && p.model)
      p.machine = {
        name: String(o.machine.name || '').slice(0, 120),
        date: +o.machine.date || 0,
        parts: +o.machine.parts || 0,
        tris: +o.machine.tris || 0,
        boxes: +o.machine.boxes || 0,
        liftDown: !!o.machine.liftDown,
        stepId: /^[\w-]{1,64}$/.test(o.machine.stepId || '') ? o.machine.stepId : '',
        source: String(o.machine.source || '').slice(0, 120),
      };
    return p;
  }
  function cleanModel(a) {
    const out = [];
    for (const q of a.slice(0, 4000)) {
      if (!q || typeof q !== 'object') continue;
      if (q.g === 'ignore') continue;
      const g = ['head', 'lift', 'fixed', 'disc'].includes(q.g) ? q.g : 'fixed',
        n = String(q.n || 'Part').slice(0, 60);
      const fl = {};
      if (q.die) fl.die = true;
      if (q.part != null) fl.part = String(q.part).slice(0, 80);
      if (
        q.t === 'box' &&
        Array.isArray(q.min) &&
        Array.isArray(q.max) &&
        q.min.length === 3 &&
        q.max.length === 3 &&
        q.min.concat(q.max).every((v) => isFinite(+v))
      ) {
        const mn = q.min.map(Number),
          mx = q.max.map(Number);
        out.push({
          n,
          g,
          t: 'box',
          min: mn.map((v, i) => Math.min(v, mx[i])),
          max: mx.map((v, i) => Math.max(v, mn[i])),
          ...fl,
        });
      } else if (
        q.t === 'cyl' &&
        [0, 1, 2].includes(+q.ax) &&
        Array.isArray(q.c) &&
        q.c.length === 2 &&
        [q.r, q.lo, q.hi, ...q.c].every((v) => isFinite(+v)) &&
        +q.r > 0
      )
        out.push({
          n,
          g,
          t: 'cyl',
          ax: +q.ax,
          c: q.c.map(Number),
          r: +q.r,
          lo: Math.min(+q.lo, +q.hi),
          hi: Math.max(+q.lo, +q.hi),
          ...fl,
        });
    }
    return out;
  }

  /* ---------------- material model: springback and bending force ---------------- */
  const gkey = (d) => String(+(+d).toFixed(2));
  const calKey = (material, wireD) => `${material}|${gkey(wireD)}`;
  const matProps = (P, material) => (P.matp && P.matp[material]) || MATPROP[material] || null;
  function strength(mp, d) {
    const sut = mp.A ? mp.A / Math.pow(Math.max(0.2, d), mp.m) : mp.sut,
      sy = sut * mp.syR;
    return { sut, sy, sf: (sut + sy) / 2 };
  }
  /* Round wire bent around the nozzle edge by a pin. Two physical parts of the springback:
   f1: the plastic bend zone opens elastically, Δκ/κ = Mp/(E·I·κ) with Mp = σ·d³/6, I = π·d⁴/64 (fraction of the angle);
   f2: the free span from the bend zone to the pin is bent elastically while loaded (slope M·L/2EI) and straightens on release (degrees, per stroke). */
  function physics(mp, d, g) {
    const s = strength(mp, d),
      E = mp.E * 1000,
      R = g.Rc,
      L = Math.max(5, g.pinX - g.rn),
      x = Math.min(0.9, ((64 / (6 * Math.PI)) * s.sf * R) / (E * d));
    return {
      f1: x / (1 - x),
      f2: ((32 / (6 * Math.PI)) * s.sf * L) / (E * d) / DEG,
      s,
      L,
      R,
      strain: d / 2 / R,
    };
  }
  /* least squares over every calibrated gauge of a material: springback = a·f1·θ + b·f2, pulled toward a = b = 1 (one pseudo-point) */
  function matFit(P, material) {
    const mp = matProps(P, material);
    if (!mp || !P.cal) return null;
    let suu = 0,
      suv = 0,
      svv = 0,
      suy = 0,
      svy = 0,
      U = 0,
      V = 0,
      n = 0;
    const rows = [],
      gauges = new Set();
    for (const key in P.cal) {
      const i = key.lastIndexOf('|');
      if (key.slice(0, i) !== material) continue;
      const d = +key.slice(i + 1),
        c = P.cal[key];
      if (!(d > 0) || !c || !c.pts) continue;
      const g = geomOf(P, d),
        ph = physics(mp, d, g);
      for (const [disc, meas] of c.pts) {
        if (!(meas > 0 && disc > 0)) continue;
        const u = ph.f1 * meas,
          v = ph.f2,
          y = disc - g.lost - meas;
        rows.push({ d, u, v, y, meas });
        suu += u * u;
        suv += u * v;
        svv += v * v;
        suy += u * y;
        svy += v * y;
        U += ph.f1 * 90;
        V += v;
        n++;
        gauges.add(d);
      }
    }
    if (!n) return null;
    U /= n;
    V /= n;
    const l = 1,
      A11 = suu + l * U * U,
      A12 = suv,
      A22 = svv + l * V * V,
      B1 = suy + l * U * U,
      B2 = svy + l * V * V,
      det = A11 * A22 - A12 * A12;
    if (Math.abs(det) < 1e-12) return null;
    const a = clamp((B1 * A22 - A12 * B2) / det, 0.1, 8),
      b = clamp((A11 * B2 - A12 * B1) / det, 0.1, 8),
      res = rows.map((r) => r.y - (a * r.u + b * r.v));
    return {
      a,
      b,
      n,
      gauges: [...gauges].sort((x, y) => x - y),
      rms: Math.sqrt(res.reduce((t, v) => t + v * v, 0) / n),
      max: Math.max(...res.map(Math.abs)),
    };
  }
  /* Order: this gauge's own calibration (3 or more bends) → the material model fitted on any calibrated gauge → values typed for the
   material → the physical model with catalogue data → the old preset. Result: springback = k % of the bend + c degrees. */
  function springback(P, material, wireD, g) {
    g = g || geomOf(P, wireD);
    const c = P.cal && P.cal[calKey(material, wireD)],
      mp = matProps(P, material),
      ph = mp ? physics(mp, wireD, g) : null,
      base = { ph, mp };
    const spread =
      c && c.pts && c.pts.length
        ? Math.max(...c.pts.map((q) => q[1])) - Math.min(...c.pts.map((q) => q[1]))
        : 0;
    if (c && (c.pts || []).length >= 3 && (spread >= 20 || !ph))
      return {
        ...base,
        k: c.k,
        c: c.c,
        known: true,
        src: 'calibrated',
        date: c.date,
        n: c.pts.length,
      };
    if (ph) {
      const f = matFit(P, material);
      if (f)
        return {
          ...base,
          k: f.a * ph.f1 * 100,
          c: f.b * ph.f2,
          known: true,
          src: f.gauges.some((x) => Math.abs(x - wireD) < 0.01) ? 'calibrated' : 'model',
          fit: f,
          n: f.n,
        };
    }
    const m = P.sb[material];
    if (m) return { ...base, k: m.k, c: m.c, known: true, src: 'material' };
    if (ph) return { ...base, k: ph.f1 * 100, c: ph.f2, known: true, src: 'physics' };
    const pr = MATERIALS[material];
    if (pr) return { ...base, k: pr.k, c: pr.c, known: true, src: 'preset' };
    return { ...base, k: 0, c: 0, known: false, src: 'none' };
  }
  /* Learned springback. Every measured bend is a point [disc command, measured bend, time, wire batch] in P.cal.
   Weights: points of the current wire batch count fully, other batches 0.35; within that, the last 60 points count
   fully and older ones fade (half weight 60 points further back). */
  function sbWeights(pts, batch) {
    const n = pts.length;
    return pts.map((q, i) => {
      const b = q.length > 3 && batch && +q[3] !== +batch ? 0.35 : 1,
        age = n - 1 - i;
      return b * (age < 60 ? 1 : Math.pow(0.5, (age - 60) / 60));
    });
  }
  /* How well the springback in use predicts the measured bends of this gauge: n bends, parts (bends measured together),
   weighted RMS error sd, the error per angle range, and whether it is good enough to skip the first-part check. */
  function sbConf(P, material, wireD, T) {
    T = T || tooling(P, wireD, material);
    const c = P.cal && P.cal[calKey(material, wireD)];
    if (!c || !c.pts || !c.pts.length) return { n: 0, parts: 0, sd: null, ok: false, bands: [] };
    const pts = c.pts.slice(-60),
      w = sbWeights(pts, P.batch),
      k = T.sb.k / 100,
      cc = T.sb.c;
    let sw = 0,
      se = 0;
    const bands = [
      [0, 45],
      [45, 90],
      [90, 135],
      [135, 181],
    ].map((r) => ({ r, n: 0, e: 0 }));
    pts.forEach((q, i) => {
      const pred = (q[0] - T.lost - cc) / (1 + k),
        e = q[1] - pred;
      sw += w[i];
      se += w[i] * e * e;
      const b = bands.find((x) => q[1] >= x.r[0] && q[1] < x.r[1]);
      if (b) {
        b.n++;
        b.e += e;
      }
    });
    const sd =
        Math.sqrt(se / Math.max(1e-9, sw)) * Math.sqrt(pts.length / Math.max(1, pts.length - 2)),
      cur = pts.filter((q) => !P.batch || (q.length > 3 && +q[3] === +P.batch)),
      parts = new Set(cur.map((q) => q[2] || 0)).size;
    const tol = +P.devAng || 2,
      ok = cur.length >= 6 && parts >= 3 && 2 * sd <= tol;
    return {
      n: pts.length,
      nb: cur.length,
      parts,
      sd,
      ci: 2 * sd,
      ok,
      tol,
      bands: bands.filter((b) => b.n).map((b) => ({ r: b.r, n: b.n, mean: b.e / b.n })),
    };
  }
  /* ---------- predicted accuracy (Monte Carlo) ----------
   The part is rebuilt a few hundred times from its legs, bend angles and bend planes with random machine errors:
   bend angle scatter sa (learned springback scatter, or a typical value), bend plane (head) scatter sr, feed error
   sf0 + sfp·L per leg, the lead-in leg after the trim cut (slead) and the leg cut off the rod (scut). Each rebuild starts
   on the first leg with the first bend plane as datum. Returns, per dimension, the half width that 95 % of parts stay
   within, plus the far-end position, the worst corner and how much each error source contributes. Same seed every time,
   so the numbers don't jump between runs. */
  function tolPredict(part, o = {}) {
    const dist = (a, b) => len(sub(a, b)),
      p = (part.pts || []).map((q) => [+q.x, +q.y, +q.z]),
      m = p.length - 1;
    if (m < 1) return null;
    const L = [],
      d = [];
    for (let j = 0; j < m; j++) {
      const v = sub(p[j + 1], p[j]);
      L.push(len(v));
      d.push(len(v) > 1e-9 ? norm(v) : [1, 0, 0]);
    }
    /* design: bend angle and bend-axis angle (in the transported frame) at each inner point */
    const th = [],
      ph = [];
    {
      let u = perp(d[0]),
        v = cross(d[0], u),
        first = true;
      for (let i = 1; i < m; i++) {
        const dp = d[i - 1],
          a = Math.acos(clamp(dot(dp, d[i]), -1, 1));
        let ax = cross(dp, d[i]);
        if (len(ax) < 1e-9) {
          th.push(0);
          ph.push(0);
          continue;
        }
        ax = norm(ax);
        if (first) {
          u = ax;
          v = cross(dp, u);
          first = false;
        }
        th.push(a);
        ph.push(Math.atan2(dot(ax, v), dot(ax, u)));
        u = rotAx(u, ax, a);
        v = rotAx(v, ax, a);
      }
    }
    const build = (dth, dph, dL) => {
      let D = d[0].slice(),
        u = null,
        v = null,
        pos = [0, 0, 0];
      const out = [pos.slice()];
      {
        let ax = null;
        for (let i = 1; i < m; i++) {
          const c0 = cross(d[i - 1], d[i]);
          if (len(c0) > 1e-9) {
            ax = norm(c0);
            break;
          }
        }
        u = ax || perp(D);
        v = cross(D, u);
      }
      for (let j = 0; j < m; j++) {
        pos = add(pos, mul(D, L[j] + dL[j]));
        out.push(pos.slice());
        if (j < m - 1) {
          const i = j,
            a = th[i] + dth[i];
          if (th[i] === 0 && !dth[i]) continue;
          const ax = add(mul(u, Math.cos(ph[i] + dph[i])), mul(v, Math.sin(ph[i] + dph[i])));
          D = rotAx(D, ax, a);
          u = rotAx(u, ax, a);
          v = rotAx(v, ax, a);
        }
      }
      return out;
    };
    const ref = build(
      th.map(() => 0),
      ph.map(() => 0),
      L.map(() => 0),
    );
    const sa = (+o.sa || 0.8) * DEG,
      sr = (o.sr != null ? +o.sr : 0.3) * DEG,
      sf0 = o.sf0 != null ? +o.sf0 : 0.1,
      sfp = (o.sfp != null ? +o.sfp : 0.2) / 100,
      scut = o.scut != null ? +o.scut : 0.5,
      slead = o.slead != null ? +o.slead : 0.2;
    const cutLeg = o.rev ? 0 : m - 1,
      leadLeg = o.rev ? m - 1 : 0,
      is3D = th.some(
        (a, i) =>
          a > 0 &&
          i > 0 &&
          Math.abs(wrap180((ph[i] - ph[i - 1]) / DEG)) > 2 &&
          Math.abs(Math.abs(wrap180((ph[i] - ph[i - 1]) / DEG)) - 180) > 2,
      );
    const legSd = (j) =>
      Math.hypot(sf0, sfp * L[j], j === cutLeg ? scut : 0, j === leadLeg && m > 1 ? slead : 0);
    let seed = 12345;
    const rnd = () => {
        seed = (seed * 16807) % 2147483647;
        return seed / 2147483647;
      },
      gau = () => {
        let u1 = rnd();
        if (u1 < 1e-12) u1 = 1e-12;
        return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * rnd());
      };
    const run = (N, use) => {
      const far = [],
        worst = [],
        ends = [],
        lens = L.map(() => []),
        angs = th.map(() => []);
      for (let k = 0; k < N; k++) {
        const dth = th.map((a) => (a > 0 && use.a ? gau() * sa : 0)),
          dph = th.map((a) => (a > 0 && use.r ? gau() * sr : 0)),
          dL = L.map((_, j) => (use.f ? gau() * legSd(j) : 0));
        const q = build(dth, dph, dL);
        far.push(dist(q[m], ref[m]));
        let w = 0;
        for (let i = 0; i <= m; i++) w = Math.max(w, dist(q[i], ref[i]));
        worst.push(w);
        ends.push(dist(q[m], q[0]) - dist(ref[m], ref[0]));
        dL.forEach((e, j) => lens[j].push(e));
        dth.forEach((e, i) => angs[i].push(e / DEG));
      }
      return { far, worst, ends, lens, angs };
    };
    const N = +o.n || 400,
      pct = (a, f) => {
        const s2 = a.map(Math.abs).sort((x, y) => x - y);
        return s2[Math.min(s2.length - 1, Math.floor(f * s2.length))] || 0;
      };
    const all = run(N, { a: 1, r: 1, f: 1 }),
      crit = o.crit || {},
      tolLen = o.tolLen,
      tolAng = o.tolAng;
    const dims = [];
    L.forEach((l, j) => {
      const hw = pct(all.lens[j], 0.95),
        c = !!crit['len:' + j],
        tl = isFinite(+tolLen) ? +tolLen : null;
      dims.push({
        kind: 'len',
        i: j,
        label: `Length ${j}–${j + 1}`,
        design: l,
        hw,
        crit: c,
        tol: tl,
        ok: tl == null ? null : hw <= tl,
        cut: j === cutLeg,
        lead: j === leadLeg,
      });
    });
    th.forEach((a, i) => {
      if (!(a > 0)) return;
      const hw = pct(all.angs[i], 0.95),
        c = !!crit['ang:' + (i + 1)],
        tl = isFinite(+tolAng) ? +tolAng : null;
      dims.push({
        kind: 'ang',
        i: i + 1,
        label: `Bend ${i + 1} angle`,
        design: a / DEG,
        hw,
        crit: c,
        tol: tl,
        ok: tl == null ? null : hw <= tl,
      });
    });
    const endD = dist(ref[m], ref[0]),
      Ltot = L.reduce((a, b) => a + b, 0),
      closed = endD < Math.max(0.15 * Ltot, 8 * (+o.wireD || 2)) && m >= 3;
    const endHw = pct(all.ends, 0.95);
    dims.push({
      kind: 'ends',
      label: closed ? 'Closing gap' : 'End to end',
      design: endD,
      hw: endHw,
      crit: !!crit.ends,
      tol: isFinite(+tolLen) ? +tolLen : null,
      ok: isFinite(+tolLen) ? endHw <= +tolLen : null,
    });
    /* what limits it: the far-end spread with one error source at a time */
    const src = {
        springback: run(200, { a: 1 }),
        plane: is3D ? run(200, { r: 1 }) : null,
        feed: run(200, { f: 1 }),
      },
      var0 = {};
    let vs = 0;
    for (const k in src)
      if (src[k]) {
        const f = src[k].far,
          v = f.reduce((a, x) => a + x * x, 0) / f.length;
        var0[k] = v;
        vs += v;
      }
    const share = Object.fromEntries(
      Object.entries(var0).map(([k, v]) => [k, vs > 0 ? v / vs : 0]),
    );
    return {
      n: N,
      inputs: { sa: sa / DEG, sr: sr / DEG, sf0, sfp: sfp * 100, scut, slead },
      dims,
      far: pct(all.far, 0.95),
      worst: pct(all.worst, 0.95),
      closed,
      cutLeg,
      leadLeg,
      share,
      is3D,
    };
  }

  /* ---------- next calibration bends ----------
   Springback is fitted as c + k·θ/100. The angles your parts use (or 30–120°) are what matters. Each candidate test
   angle is scored by how much it would shrink the fit's uncertainty at those angles, given the bends already measured
   (current batch weighted, see sbWeights) and a weak prior (±3° offset, ±3 % slope). The best ones are picked one by one
   until the fit is known to about a third of the run tolerance at every used angle (at most 4), near the used range, plus one bend in any
   angle range whose measured bends are off by more than a third of the tolerance on average (the line may not fit there). */
  function calPlan(P, material, wireD, used, o = {}) {
    const T = tooling(P, wireD, material),
      c = P.cal && P.cal[calKey(material, wireD)],
      pts = c && c.pts ? c.pts.slice(-60) : [],
      w = sbWeights(pts, P.batch);
    const cf = sbConf(P, material, wireD, T),
      tol = +P.devAng || 2,
      sres = Math.max(0.3, cf.sd != null && cf.n >= 4 ? cf.sd : 0.6),
      hi = Math.max(30, Math.min(150, Math.floor(T.maxDesign || 120)));
    let U = [
      ...new Set((used || []).map((a) => Math.round(a / 5) * 5).filter((a) => a >= 5 && a <= hi)),
    ];
    if (!U.length) U = [30, 60, 90, 120].filter((a) => a <= hi);
    const addBend = (M, th, wt) => {
      const x = [1, th / 100];
      return [
        [M[0][0] + wt * x[0] * x[0], M[0][1] + wt * x[0] * x[1]],
        [M[1][0] + wt * x[1] * x[0], M[1][1] + wt * x[1] * x[1]],
      ];
    };
    const inv = (M) => {
      const dt = M[0][0] * M[1][1] - M[0][1] * M[1][0];
      return [
        [M[1][1] / dt, -M[0][1] / dt],
        [-M[1][0] / dt, M[0][0] / dt],
      ];
    };
    const pv = (M, th) => {
      const I = inv(M),
        x = [1, th / 100];
      return x[0] * (I[0][0] * x[0] + I[0][1] * x[1]) + x[1] * (I[1][0] * x[0] + I[1][1] * x[1]);
    };
    let M = [
      [1 / 9, 0],
      [0, 1 / 4],
    ];
    pts.forEach((q, i) => {
      M = addBend(M, q[1], w[i] / (sres * sres));
    });
    const unc = (info) => Math.max(...U.map((u) => 2 * Math.sqrt(pv(info, u)))),
      before = unc(M),
      goal = Math.max(0.3, tol / 3),
      out = [];
    /* test angles stay within 10° of angles you use (the line is only trusted where it was measured) */
    const cands = [];
    for (let a = 10; a <= hi; a += 5) if (U.some((u) => Math.abs(u - a) <= 10)) cands.push(a);
    while (out.length < (o.max || 4) && (unc(M) > goal || (!pts.length && out.length < 2))) {
      let best = null,
        bs = Infinity;
      for (const a of cands) {
        if (out.some((x) => Math.abs(x.angle - a) < 15)) continue;
        const M2 = addBend(M, a, 1 / (sres * sres)),
          sc = U.reduce((s, u) => s + pv(M2, u), 0);
        if (sc < bs - 1e-12) {
          bs = sc;
          best = a;
        }
      }
      if (best == null) break;
      M = addBend(M, best, 1 / (sres * sres));
      out.push({ angle: best, why: 'narrows the fit at the angles you use' });
    }
    for (const b of cf.bands || [])
      if (b.n < 4 && Math.abs(b.mean) > Math.max(0.5, tol / 3)) {
        const mid = Math.min(hi, Math.round((b.r[0] + Math.min(b.r[1], hi)) / 2 / 5) * 5);
        if (!out.some((x) => Math.abs(x.angle - mid) < 10)) {
          out.push({
            angle: mid,
            why: `bends of ${b.r[0]}–${Math.min(180, b.r[1])}° are off by ${fx(b.mean, 1)}° on average`,
          });
          M = addBend(M, mid, 1 / (sres * sres));
        }
      }
    out.sort((a, b) => a.angle - b.angle);
    return {
      angles: out,
      used: U,
      before,
      after: unc(M),
      goal,
      known: cf,
      disc: out.map((x) => +(x.angle + (x.angle * T.sb.k) / 100 + T.sb.c + T.lost).toFixed(1)),
    };
  }

  /* ---------- nesting parts on rods ----------
   Rod-to-rod pushing makes the wire one long stream with a joint every rod length R. A part may not cross a joint (the
   rest of the rod becomes scrap, plus 3 mm to cut the joint), and 3D parts (head turns) may not start in the last
   `loose` mm of a rod (the old rod is only pushed there) unless allowed. Items: [{key, U, threeD, qty}]. Greedy per rod:
   3D parts first while they may still start, longest first, then the rest of the rod filled with 2D parts by a bounded
   knapsack on whole millimetres. Returns the rods with their part order, scrap and use. */
  function rodSim(seq, R, loose, tail3D) {
    let pos = 0,
      rods = 1,
      scrap = 0;
    for (const it of seq) {
      if (it.U > R) return { rods: Infinity, scrap: Infinity, err: 'part longer than a rod' };
      const looseNow = pos > R - loose;
      if (pos + it.U > R || (it.threeD && !tail3D && looseNow)) {
        scrap += R - pos + (pos > 0 ? 3 : 0);
        rods++;
        pos = 0;
      }
      pos += it.U;
    }
    return { rods, scrap: scrap + (R - pos), used: seq.reduce((a, x) => a + x.U, 0) };
  }
  function nestRods(items, o = {}) {
    const R = +o.rodLen || 1000,
      loose = o.loose != null ? +o.loose : 419,
      tail3D = !!o.tail3D;
    const left = items.map((x) => ({ ...x, n: x.qty }));
    const rods = [];
    if (left.some((x) => x.U > R)) return { err: 'A part is longer than one rod.', rods: [] };
    while (left.some((x) => x.n > 0)) {
      const rod = [];
      let pos = 0;
      /* 3D parts while they may start (before the loose end) */
      for (;;) {
        const c = left
          .filter((x) => x.n > 0 && x.threeD && pos + x.U <= R && (tail3D || pos <= R - loose))
          .sort((a, b) => b.U - a.U)[0];
        if (!c) break;
        rod.push(c.key);
        c.n--;
        pos += c.U;
      }
      /* fill the rest with 2D parts: bounded knapsack on mm */
      const cap = Math.floor(R - pos),
        two = left.filter((x) => x.n > 0 && !x.threeD);
      if (two.length && cap > 0) {
        const best = new Int32Array(cap + 1).fill(-1),
          from = new Int32Array(cap + 1).fill(-1),
          prev = new Int32Array(cap + 1).fill(-1);
        best[0] = 0;
        const units = [];
        for (const x of two) {
          const u = Math.max(1, Math.ceil(x.U));
          for (let k = 0; k < x.n && k * u <= cap; k++) units.push([x, u]);
        }
        const reach = new Uint8Array(cap + 1);
        reach[0] = 1;
        for (let ui = 0; ui < units.length; ui++) {
          const u = units[ui][1];
          for (let c2 = cap; c2 >= u; c2--)
            if (!reach[c2] && reach[c2 - u]) {
              reach[c2] = 1;
              from[c2] = ui;
              prev[c2] = c2 - u;
            }
        }
        let c2 = cap;
        while (c2 > 0 && !reach[c2]) c2--;
        const pick = [];
        while (c2 > 0 && from[c2] >= 0) {
          pick.push(units[from[c2]][0]);
          c2 = prev[c2];
        }
        pick
          .sort((a, b) => b.U - a.U)
          .forEach((x) => {
            rod.push(x.key);
            x.n--;
            pos += x.U;
          });
      }
      if (!rod.length) {
        const c = left.filter((x) => x.n > 0).sort((a, b) => b.U - a.U)[0];
        rod.push(c.key);
        c.n--;
        pos += c.U;
      }
      rods.push({ parts: rod, used: pos, scrap: R - pos });
    }
    const total = rods.reduce((a, r) => a + r.used, 0);
    return {
      rods,
      R,
      loose,
      use: total / (rods.length * R),
      scrap: rods.reduce((a, r) => a + r.scrap, 0),
    };
  }
  /* least-squares fit of springback = k% * bend + c from [discAngle, measuredBend] pairs */
  function fitSpringback(pairs, lost, batch) {
    const ok = pairs.filter((q) => q[1] > 0 && q[0] > 0),
      W = sbWeights(ok, batch),
      pts = ok.map((q) => [q[1], q[0] - lost - q[1]]);
    if (!pts.length) return null;
    let k = 0,
      c;
    if (pts.length === 1) c = pts[0][1];
    else {
      const n = W.reduce((a, w) => a + w, 0),
        sx = pts.reduce((a, p, i) => a + W[i] * p[0], 0),
        sy = pts.reduce((a, p, i) => a + W[i] * p[1], 0),
        sxx = pts.reduce((a, p, i) => a + W[i] * p[0] * p[0], 0),
        sxy = pts.reduce((a, p, i) => a + W[i] * p[0] * p[1], 0),
        den = n * sxx - sx * sx;
      /* all bends near one angle: the slope can't be told apart, so keep the slope from the physics/preset and fit the offset */
      const spread = Math.max(...pts.map((p) => p[0])) - Math.min(...pts.map((p) => p[0]));
      k = den > 1e-9 && spread >= 20 ? (n * sxy - sx * sy) / den : 0;
      c = (sy - k * sx) / n;
    }
    const res = pts.map((p) => p[1] - (k * p[0] + c));
    return {
      k: +(k * 100).toFixed(3),
      c: +c.toFixed(3),
      maxErr: Math.max(...res.map(Math.abs)),
      pts,
    };
  }
  /* Bending force: fully plastic moment at tensile strength (strain hardening, so an upper estimate). The disc torque is that
   moment times pin radius / free span. Limits: bend motor through the gearbox, and the gearbox's own nominal and peak rating. */
  function force(P, mp, d, g) {
    if (!mp) return null;
    const s = strength(mp, d),
      M = (s.sut * d * d * d) / 6,
      L = Math.max(5, g.pinX - g.rn),
      Tq = (M * P.pinR) / L / 1000,
      F = M / L,
      arm = Math.max(2, -P.discTop),
      pinStress = (F * arm * 32) / (Math.PI * Math.pow(g.head, 3)),
      motor = P.zMotorNm * P.zRatio * P.zEff * P.zDerate,
      avail = Math.min(motor, P.zGearMax),
      pct = (Tq / avail) * 100;
    const lvl = Tq > avail ? 'err' : Tq > P.zGearNom || pct > 80 ? 'warn' : 'ok';
    return {
      M: M / 1000,
      T: Tq,
      F,
      pinStress,
      motor,
      avail,
      nom: P.zGearNom,
      peak: P.zGearMax,
      pct,
      lvl,
      sut: s.sut,
    };
  }

  /* Geometry that depends on the wire gauge (no springback). */
  function geomOf(P, wireD) {
    const wr = wireD / 2,
      lim = 2 * P.pinR * Math.sin(P.pinAng * DEG) - wireD - 0.4 + 0.02;
    let set = null;
    /* the set whose range holds the wire (or the next one up between ranges), as long as its pins still leave a gap */
    for (const s of PIN_SETS)
      if (wireD <= s.range[1] + 1e-6 && s.head <= lim) {
        set = s;
        break;
      }
    if (!set) for (const s of PIN_SETS) if (s.head <= lim && (!set || s.head > set.head)) set = s;
    const head = set ? set.head : Math.max(1, +lim.toFixed(1)),
      hr = head / 2;
    const bore = +(wireD + 0.1).toFixed(2),
      bushOD = bore <= 3.1 ? 6 : bore <= 4.1 ? 8 : 10;
    const rn = P.rnAuto ? (bushOD <= 6 ? 1.5 : 2) : P.rn,
      Rc = rn + wr;
    const gap = P.pinR * Math.sin(P.pinAng * DEG) - hr - wr;
    const lost = Math.max(0, P.pinAng - Math.asin(clamp((hr + wr) / P.pinR, -1, 1)) / DEG);
    const sArg = (P.noseR + hr) / P.pinR;
    const direct = sArg < 1 ? 180 - Math.asin(sArg) / DEG - P.pinAng : 0,
      shift = direct + 2 * P.pinAng;
    const pinX = P.pinR * Math.cos(P.pinAng * DEG);
    return {
      wireD,
      wr,
      set: set ? set.id : null,
      s100: setS100(set, wireD),
      setRange: set ? set.range : null,
      head,
      hr,
      gap,
      bore,
      bushOD,
      rn,
      Rc,
      lost,
      direct,
      shift,
      pinX,
      minFeed: Math.ceil(pinX + rn + 1),
      minEnd: Math.ceil(pinX + rn + 1),
    };
  }
  /* Everything that depends on the wire gauge and material. */
  /* a rod factor from the test bend of the wire rod in use scales springback for that wire and material */
  function tooling(P, wireD, material) {
    const g = geomOf(P, wireD);
    let sb = springback(P, material, wireD, g);
    if (P.rod && P.rod.key === calKey(material, wireD) && isFinite(P.rod.f))
      sb = { ...sb, k: sb.k * P.rod.f, c: sb.c * P.rod.f, rodF: P.rod.f };
    const maxCmd = P.allowShift ? g.shift : g.direct;

    const mp = matProps(P, material),
      T = {
        ...g,
        sb,
        mp,
        force: force(P, mp, wireD, g),
        maxDesign: Math.max(0, (maxCmd - g.lost - sb.c) / (1 + sb.k / 100)),
      };
    T.crack = mp && g.rn < mp.minIR * wireD - 1e-9 ? { rn: g.rn, need: mp.minIR * wireD } : null;
    /* bar wave speed sqrt(E/ρ) in m/s, for the leg-whip speed limit */
    const rho = /copper/i.test(material)
      ? 8960
      : /brass/i.test(material)
        ? 8500
        : /bronze/i.test(material)
          ? 8800
          : /alumin/i.test(material)
            ? 2700
            : /titan/i.test(material)
              ? 4500
              : 7850;
    T.cbar = Math.sqrt(((mp && mp.E ? mp.E : 200) * 1e9) / rho);
    T.wireD = wireD;
    return T;
  }
  /* Bend speed from the leg that swings: the formed wire beyond the bend behaves like a cantilever of its length L. When
   the disc stops, the tip keeps moving and rings at the leg's first natural frequency wn = 1.875² · (d/4)·sqrt(E/ρ) / L²;
   the overshoot is about v_tip / wn = w · L / wn. Keeping it under P.whip mm gives w <= whip · wn / L. Short, stiff legs
   bend at up to bendMax, long thin ones slow down (not below bendMin). A bend that needs much of the drive's torque keeps
   the normal bending speed. whip = 0 turns this off (one speed, bendF). */
  function swingF(P, T, lfree) {
    if (!(+P.whip > 0)) return P.bendF;
    const d = T.wireD / 1000,
      L = Math.max(0.004, (Math.max(0, lfree) + 2 * T.Rc + T.rn) / 1000);
    const wn = (3.516 * (d / 4) * (T.cbar || 5050)) / (L * L),
      w = ((P.whip / 1000) * wn) / L;
    const F = ((w * 180) / Math.PI) * 60;
    const hi = T.force && T.force.pct > 60 ? P.bendF : Math.max(P.bendF, +P.bendMax || P.bendF),
      lo = Math.min(P.bendF, +P.bendMin || 600);
    return Math.round(clamp(F, lo, hi) / 10) * 10;
  }

  /* ---------------- model ---------------- */
  function buildModel(P, T) {
    const base = (
      P.model && P.model.length
        ? P.model
        : !P.simpleModel && BUILTIN_MODEL
          ? BUILTIN_MODEL
          : DEFAULT_MODEL
    ).map((q) => ({ ...q }));
    const ps = P.pinR * Math.sin(P.pinAng * DEG),
      pc = P.pinR * Math.cos(P.pinAng * DEG);
    base.push({
      n: 'Nozzle bushing (die)',
      g: 'head',
      t: 'cyl',
      ax: 0,
      c: [0, 0],
      r: T.bushOD / 2,
      lo: -P.bushOut,
      hi: 0,
      die: true,
      gen: true,
    });
    base.push({
      n: 'Bend disc',
      g: 'disc',
      t: 'cyl',
      ax: 2,
      c: [0, 0],
      r: P.discR,
      lo: P.discTop - P.discThk,
      hi: P.discTop,
      gen: true,
    });
    base.push({
      n: 'Pin +Y',
      g: 'disc',
      t: 'cyl',
      ax: 2,
      c: [pc, ps],
      r: T.hr,
      lo: P.discTop,
      hi: P.pinTop,
      pin: true,
      gen: true,
    });
    base.push({
      n: 'Pin −Y',
      g: 'disc',
      t: 'cyl',
      ax: 2,
      c: [pc, -ps],
      r: T.hr,
      lo: P.discTop,
      hi: P.pinTop,
      pin: true,
      gen: true,
    });
    base.push({
      n: 'Table',
      g: 'fixed',
      t: 'box',
      min: [-4000, -4000, P.tableZ - 500],
      max: [P.tableEdge, 4000, P.tableZ],
      gen: true,
      table: true,
    });
    base.forEach((q, i) => {
      q.id = i;
      if (q.t === 'cyl') {
        const o = [0, 1, 2].filter((k) => k !== q.ax);
        q.i1 = o[0];
        q.i2 = o[1];
        q.bmin = [0, 0, 0];
        q.bmax = [0, 0, 0];
        q.bmin[q.ax] = q.lo;
        q.bmax[q.ax] = q.hi;
        q.bmin[q.i1] = q.c[0] - q.r;
        q.bmax[q.i1] = q.c[0] + q.r;
        q.bmin[q.i2] = q.c[1] - q.r;
        q.bmax[q.i2] = q.c[1] + q.r;
      } else {
        q.bmin = q.min;
        q.bmax = q.max;
      }
    });
    const groups = { fixed: [], head: [], lift: [], disc: [] };
    base.forEach((q) => groups[q.g].push(q));
    /* clusters: boxes of one imported part share a bounding box, so far-away parts are skipped in one test */
    const clusters = { fixed: [], head: [], lift: [], disc: [] };
    for (const g in groups) {
      const by = new Map();
      for (const q of groups[g]) {
        const key = q.part != null ? 'p' + q.part : 'q' + q.id;
        let c = by.get(key);
        if (!c) {
          c = { g, bmin: q.bmin.slice(), bmax: q.bmax.slice(), prims: [] };
          by.set(key, c);
          clusters[g].push(c);
        }
        c.prims.push(q);
        for (let k = 0; k < 3; k++) {
          c.bmin[k] = Math.min(c.bmin[k], q.bmin[k]);
          c.bmax[k] = Math.max(c.bmax[k], q.bmax[k]);
        }
      }
    }
    /* parts made of many boxes get sub-clusters of up to 10 boxes (split at the median along the longest side), so a
     wire segment near one corner of the head plate doesn't test every box of it */
    const split = (prims, g) => {
      const c = {
        g,
        bmin: [Infinity, Infinity, Infinity],
        bmax: [-Infinity, -Infinity, -Infinity],
        prims,
      };
      for (const q of prims)
        for (let k = 0; k < 3; k++) {
          c.bmin[k] = Math.min(c.bmin[k], q.bmin[k]);
          c.bmax[k] = Math.max(c.bmax[k], q.bmax[k]);
        }
      if (prims.length <= 10) return [c];
      const ax = [0, 1, 2].reduce(
          (a, k) => (c.bmax[k] - c.bmin[k] > c.bmax[a] - c.bmin[a] ? k : a),
          0,
        ),
        mid = (q) => (q.bmin[ax] + q.bmax[ax]) / 2,
        s2 = prims.slice().sort((p, q) => mid(p) - mid(q)),
        h = s2.length >> 1;
      return [...split(s2.slice(0, h), g), ...split(s2.slice(h), g)];
    };
    for (const g in clusters)
      for (const c of clusters[g]) if (c.prims.length > 12) c.kids = split(c.prims, g);
    /* motion bounds */
    let Rhead = 0,
      Rdisc = 0;
    const L = P.lift;
    for (const q of base) {
      if (q.g === 'fixed') continue;
      if (q.g === 'disc') {
        const rr =
          q.t === 'cyl'
            ? Math.hypot(q.c[0], q.c[1]) + q.r
            : Math.max(
                ...[0, 1].flatMap((i) =>
                  [0, 1].map((j) =>
                    Math.hypot(i ? q.bmax[0] : q.bmin[0], j ? q.bmax[1] : q.bmin[1]),
                  ),
                ),
              );
        Rdisc = Math.max(Rdisc, rr);
        for (const z of [q.bmin[2] - L, q.bmax[2]]) Rhead = Math.max(Rhead, Math.hypot(rr, z));
      } else
        for (let i = 0; i < 8; i++) {
          const y = i & 1 ? q.bmax[1] : q.bmin[1],
            z = (i & 2 ? q.bmax[2] : q.bmin[2]) - (q.g === 'lift' && i & 4 ? L : 0);
          Rhead = Math.max(Rhead, Math.hypot(y, z));
        }
    }
    return { prims: base, groups, clusters, Rhead, Rdisc };
  }

  /* ---------------- distance ---------------- */
  /* clearance() runs at every time step of every move, so nothing in here allocates per call, and the machine model is
   copied once into records that all have the same fields (the model's own boxes and cylinders have many different
   layouts, which makes reading them slow). */
  /* one record per box or cylinder (src = the model's shape), and per cluster of shapes (src = the cluster) */
  function flatNode(src, id) {
    const cyl = src.t === 'cyl';
    return {
      id,
      src,
      x0: +src.bmin[0],
      y0: +src.bmin[1],
      z0: +src.bmin[2],
      x1: +src.bmax[0],
      y1: +src.bmax[1],
      z1: +src.bmax[2],
      cyl,
      ax: cyl ? src.ax : 0,
      c0: cyl ? +src.c[0] : 0,
      c1: cyl ? +src.c[1] : 0,
      r: cyl ? +src.r : 0,
      lo: cyl ? +src.lo : 0,
      hi: cyl ? +src.hi : 0,
      die: !!src.die,
      pin: !!src.pin,
      table: !!src.table,
      gen: !!src.gen,
      multi: false /* a cluster of more than one shape: worth testing its box before the shapes in it */,
      kids: null /* cluster: its sub-clusters, or itself */,
      prims: null /* cluster or sub-cluster: its shapes */,
    };
  }
  const FLAT = new WeakMap(); // model -> flat copy
  function flatModel(M) {
    let F = FLAT.get(M);
    if (F) return F;
    let id = 0;
    const cluster = (c) => {
      const o = flatNode(c, id++);
      o.multi = c.prims.length > 1;
      o.prims = c.prims.map((q) => flatNode(q, id++));
      o.kids = c.kids ? c.kids.map(cluster) : [o];
      return o;
    };
    const groups = ['fixed', 'head', 'lift', 'disc'].map((g) => {
      const cls = M.clusters[g].map(cluster),
        box = { bmin: [Infinity, Infinity, Infinity], bmax: [-Infinity, -Infinity, -Infinity] };
      for (const c of M.clusters[g])
        for (let k = 0; k < 3; k++) {
          box.bmin[k] = Math.min(box.bmin[k], c.bmin[k]);
          box.bmax[k] = Math.max(box.bmax[k], c.bmax[k]);
        }
      return { g, cls, box: flatNode(box, -1) };
    });
    F = { groups, n: id };
    FLAT.set(M, F);
    return F;
  }

  /* distance from a point to a box or cylinder */
  function pDist(x, y, z, q) {
    if (!q.cyl) {
      const dx = Math.max(q.x0 - x, 0, x - q.x1),
        dy = Math.max(q.y0 - y, 0, y - q.y1),
        dz = Math.max(q.z0 - z, 0, z - q.z1);
      return Math.sqrt(dx * dx + dy * dy + dz * dz);
    }
    /* u along the cylinder's axis, v and w across it */
    const ax = q.ax,
      u = ax === 0 ? x : ax === 1 ? y : z,
      v = (ax === 0 ? y : x) - q.c0,
      w = (ax === 2 ? y : z) - q.c1,
      rad = Math.max(Math.sqrt(v * v + w * w) - q.r, 0),
      a = Math.max(q.lo - u, 0, u - q.hi);
    return Math.sqrt(rad * rad + a * a);
  }
  /* exact for convex shapes: golden-section search along the segment (distance is convex in t).
   Returns the distance and leaves the place on the segment (0..1) in segT. */
  let segT = 0;
  function segDist(ax, ay, az, bx, by, bz, q) {
    const dx = bx - ax,
      dy = by - ay,
      dz = bz - az,
      L = Math.sqrt(dx * dx + dy * dy + dz * dz);
    let best = pDist(ax + dx * 0, ay + dy * 0, az + dz * 0, q),
      bt = 0;
    const fe = pDist(ax + dx, ay + dy, az + dz, q);
    if (fe < best) {
      best = fe;
      bt = 1;
    }
    if (L < 1e-9 || best === 0) {
      segT = bt;
      return best;
    }
    const g = 0.6180339887498949,
      tol = Math.max(1e-7, 0.004 / L);
    let lo = 0,
      hi = 1,
      x1 = hi - g,
      x2 = g,
      f1 = pDist(ax + dx * x1, ay + dy * x1, az + dz * x1, q),
      f2 = pDist(ax + dx * x2, ay + dy * x2, az + dz * x2, q);
    for (let k = 0; k < 60 && hi - lo > tol; k++) {
      if (f1 <= f2) {
        hi = x2;
        x2 = x1;
        f2 = f1;
        x1 = hi - g * (hi - lo);
        f1 = pDist(ax + dx * x1, ay + dy * x1, az + dz * x1, q);
      } else {
        lo = x1;
        x1 = x2;
        f1 = f2;
        x2 = lo + g * (hi - lo);
        f2 = pDist(ax + dx * x2, ay + dy * x2, az + dz * x2, q);
      }
      if (f1 === 0 || f2 === 0) break;
    }
    if (f1 < best) {
      best = f1;
      bt = x1;
    }
    if (f2 < best) {
      best = f2;
      bt = x2;
    }
    segT = bt;
    return best;
  }
  /* distance between two boxes: the box x0..x1, y0..y1, z0..z1 (around a piece of wire) and the one around q */
  function boxGap(x0, y0, z0, x1, y1, z1, q) {
    const gx = Math.max(q.x0 - x1, 0, x0 - q.x1),
      gy = Math.max(q.y0 - y1, 0, y0 - q.y1),
      gz = Math.max(q.z0 - z1, 0, z0 - q.z1);
    return Math.sqrt(gx * gx + gy * gy + gz * gz);
  }

  /* frames: world point -> group frame */
  function toGroup(p, g, S, P) {
    if (g === 'fixed') return p;
    const ca = Math.cos(S.A * DEG),
      sa = Math.sin(S.A * DEG);
    const x = p[0],
      y = p[1] * ca + p[2] * sa;
    let z = -p[1] * sa + p[2] * ca;
    if (g === 'head') return [x, y, z];
    z -= S.Y - P.lift;
    if (g === 'lift') return [x, y, z];
    const cz = Math.cos(S.Z * DEG),
      sz = Math.sin(S.Z * DEG);
    return [x * cz + y * sz, -x * sz + y * cz, z];
  }
  /* scratch space for the wire, grown when a longer one comes along: its points in the current group's frame (3 numbers
   each), each point's distance from the origin and from the X axis, and the exemption per segment */
  let scrN = 0,
    scrQ,
    scrR,
    scrRq,
    scrSkip;
  const scrNear = [];
  function scratch(n) {
    if (n <= scrN) return;
    scrN = Math.max(n, 2 * scrN, 256);
    scrQ = new Float64Array(3 * scrN);
    scrR = new Float64Array(scrN);
    scrRq = new Float64Array(scrN);
    scrSkip = new Uint8Array(scrN);
  }
  /* toGroup for the whole wire, into scrQ */
  function wireToGroup(pts, g, S, P) {
    const n = pts.length,
      q = scrQ;
    if (g === 'fixed') {
      for (let i = 0, j = 0; i < n; i++, j += 3) {
        const p = pts[i];
        q[j] = p[0];
        q[j + 1] = p[1];
        q[j + 2] = p[2];
      }
      return;
    }
    const ca = Math.cos(S.A * DEG),
      sa = Math.sin(S.A * DEG),
      head = g === 'head',
      disc = g === 'disc',
      dz = head ? 0 : S.Y - P.lift,
      cz = disc ? Math.cos(S.Z * DEG) : 1,
      sz = disc ? Math.sin(S.Z * DEG) : 0;
    for (let i = 0, j = 0; i < n; i++, j += 3) {
      const p = pts[i],
        x = p[0],
        y = p[1] * ca + p[2] * sa;
      let z = -p[1] * sa + p[2] * ca;
      if (!head) z -= dz;
      if (disc) {
        q[j] = x * cz + y * sz;
        q[j + 1] = -x * sz + y * cz;
      } else {
        q[j] = x;
        q[j + 1] = y;
      }
      q[j + 2] = z;
    }
  }

  /* Minimum clearance (wire surface to machine) in one state. Designed contacts are exempt:
   wire on the axis (inside the nozzle or straddled by the fork), the wire inside the bore,
   the arc being formed against the die, and the straight leg the fork straddles while bending. */
  const CAP = 40;
  /* step budget (mm of relative motion): clearance never drops below 75 % of a sample, or below the margin, unseen (0.1 mm floor) */
  /* Normal: a step may use half the clearance (not a quarter as before: the speed bounds are upper bounds, so contact can't be
   skipped either way; the reported minimum is still within half of the true one, and below the margin it is resolved
   finely). Quick (yes/no checks for safe ranges, QUICK): only an actual contact matters, so a step may use all of the
   clearance but 0.05 mm. */
  let QUICK = false;
  function allowFor(c, mg) {
    if (QUICK) return c > 0.2 ? c - 0.1 : c > 0 ? Math.max(0.5 * c, 0.1) : 1;
    return c > mg ? Math.max(Math.min(0.5 * c, c - mg), 0.1) : c > 0 ? Math.max(0.5 * c, 0.1) : 1;
  }
  /* speed of a wire point against a part moving at `base`, lb mm apart. For a turn of the head about X (rx rad per unit t)
   with the wire standing still, the gap to a wire point q (radius rqm from the axis) changes no faster than
   w·rq·(rq+d)/d, far less than w·(part radius) near the axis */
  function pairV(rx, base, rqm, lb) {
    return rx && base > 0
      ? Math.min(base, (rx * rqm * (rqm + Math.max(lb, 0))) / Math.max(0.7 * lb, 0.05))
      : base;
  }
  /* part speeds are fixed for a whole move: computed on first use and kept with the move's vel */
  function speedCache(vel, F) {
    let c = vel._pc;
    if (!c || c.F !== F)
      c = vel._pc = {
        F,
        node: new Float64Array(F.n).fill(NaN) /* by node id */,
        group: [NaN, NaN, NaN, NaN] /* fastest cluster of each group */,
      };
    return c;
  }
  function partSpeed(vel, pc, node) {
    let v = pc.node[node.id];
    if (v !== v) v = pc.node[node.id] = vel.p(node.src); // NaN: not computed yet
    return v;
  }
  /* a pin against segment i of the wire when it straddles that wire or the wire lies on the axis: only an overlap of more
   than 0.1 mm counts, but the time step still follows the gap, so a pin sweeping across the wire between two samples is
   not missed. lb0 = box distance. Leaves the time step in pinDt and, when there is an overlap, its distance in pinD and
   place in segT (Infinity: nothing to report). A separate function, not a closure in clearance(): a closure would make
   clearance's running minimum much slower to read and write. */
  let pinDt = Infinity,
    pinD = Infinity;
  function pinOnly(i, pr, lb0, vw, rqs, onAxis, vel, pc, wr) {
    const q = scrQ,
      j = 3 * i,
      rx = vel && vel.rx,
      g0 = lb0 - wr + 0.1;
    let d = -1,
      t = 0; // the distance, once it has been worked out (it is never negative)
    pinDt = Infinity;
    pinD = Infinity;
    /* wire on the axis only slides along itself (the axis line stays where it is), so there only the pin's own motion counts */
    if (vel) {
      const v = onAxis
        ? vel.pAx
          ? vel.pAx(pr.src)
          : vel.rx
            ? 0
            : partSpeed(vel, pc, pr)
        : vw + pairV(rx, partSpeed(vel, pc, pr), rqs, lb0 - wr);
      if (v > 0 && g0 < CAP) {
        d = segDist(q[j], q[j + 1], q[j + 2], q[j + 3], q[j + 4], q[j + 5], pr);
        t = segT;
        const gap = Math.max(d - wr + 0.1, 0);
        pinDt = Math.max(Math.min(0.25 * gap, gap), Math.min(0.25, wr * 0.5)) / v;
      }
    }
    if (g0 > 0) return;
    if (d < 0) {
      d = segDist(q[j], q[j + 1], q[j + 2], q[j + 3], q[j + 4], q[j + 5], pr);
      t = segT;
    }
    if (d - wr < -0.1) {
      pinD = d;
      segT = t;
    }
  }
  /* vel (optional): {w:lamHi=>mm per unit t of a wire point, p:prim=>mm per unit t of a machine part};
   returns the largest step in t that cannot skip a contact for any wire/part pair. */
  function clearance(S, ctx, vel) {
    const { M, P, T } = ctx,
      W = S.W,
      pts = W.p,
      lam = W.lam,
      n = pts.length,
      wr = T.wr,
      mg = P.margin,
      F = flatModel(M);
    let best = Infinity,
      bp = null,
      bt = 0,
      bseg = -1,
      dt = Infinity;
    const dieZone = S.arcEnd != null ? S.arcEnd + T.rn + T.bushOD / 2 + 2 : T.rn + 1,
      pinsUp = S.Y > 0.01;
    const pc = vel ? speedCache(vel, F) : null,
      rx = vel && vel.rx,
      useR =
        vel &&
        vel.usesR; /* does the wire's speed depend on how far it is from the origin? (bends only) */
    scratch(n);
    const q = scrQ,
      rr = scrR,
      rq = scrRq,
      skip = scrSkip,
      near = scrNear;
    if (useR) for (let i = 0; i < n; i++) rr[i] = Math.hypot(pts[i][0], pts[i][1], pts[i][2]);
    if (rx) for (let i = 0; i < n; i++) rq[i] = Math.hypot(pts[i][1], pts[i][2]);
    /* skip 1: wire inside the nozzle bore (exempt from everything); skip 2: wire on the axis outside the nozzle, exempt from
     everything except the pins: a pin that rises (or turns) onto the straight wire must still be seen */
    const K = 8;
    for (let i = 0; i < n - 1; i++)
      skip[i] =
        lam[i + 1] <= T.rn + 0.5 && lam[i] <= T.rn + 0.5
          ? 1
          : onAx(pts[i]) && onAx(pts[i + 1])
            ? 2
            : 0;
    /* the wire is cut into chunks of up to 8 segments with a box around each; a chunk is compared with a cluster of
     machine boxes only when the two boxes are close enough to matter (for the minimum or for the time step) */
    /* nearest groups first so the minimum found early prunes the rest */
    for (let gi = 0; gi < 4; gi++) {
      const G = F.groups[gi],
        cls = G.cls,
        g = G.g;
      if (!cls.length) continue;
      wireToGroup(pts, g, S, P);
      let vg = 0;
      if (vel) {
        vg = pc.group[gi];
        if (vg !== vg) {
          vg = -Infinity;
          for (const c of cls) vg = Math.max(vg, partSpeed(vel, pc, c));
          pc.group[gi] = vg;
        }
      }
      const disc = g === 'disc';
      for (let c0 = 0; c0 < n - 1; c0 += K) {
        const c1 = Math.min(n - 1, c0 + K);
        let any = false,
          joined = false /* the segment before this one is in the box, so its first point already is */,
          lx = Infinity,
          ly = Infinity,
          lz = Infinity,
          hx = -Infinity,
          hy = -Infinity,
          hz = -Infinity;
        for (let i = c0; i < c1; i++) {
          if (skip[i] === 1 || (skip[i] === 2 && !disc)) {
            joined = false;
            continue;
          }
          any = true;
          for (let j = joined ? 3 * i + 3 : 3 * i, end = 3 * i + 6; j < end; j += 3) {
            const x = q[j],
              y = q[j + 1],
              z = q[j + 2];
            if (x < lx) lx = x;
            if (x > hx) hx = x;
            if (y < ly) ly = y;
            if (y > hy) hy = y;
            if (z < lz) lz = z;
            if (z > hz) hz = z;
          }
          joined = true;
        }
        if (!any) continue;
        let rc = 0;
        if (useR) for (let i = c0; i <= c1; i++) if (rr[i] > rc) rc = rr[i];
        let rqc = 0;
        if (rx) for (let i = c0; i <= c1; i++) if (rq[i] > rqc) rqc = rq[i];
        const vwc = vel ? vel.w(lam[c1], rc) : 0,
          gg = boxGap(lx, ly, lz, hx, hy, hz, G.box),
          vgg = vwc + pairV(rx, vg, rqc, gg - wr);
        if (gg >= best && (!vel || vgg <= 0 || allowFor(gg - wr, mg) / vgg >= dt)) continue;
        let nNear = 0;
        for (let k = 0; k < cls.length; k++) {
          const cl0 = cls[k],
            lbc = boxGap(lx, ly, lz, hx, hy, hz, cl0);
          if (lbc >= best) {
            const vc = vel ? vwc + pairV(rx, partSpeed(vel, pc, cl0), rqc, lbc - wr) : 0;
            if (vc <= 0 || allowFor(lbc - wr, mg) / vc >= dt) continue;
          }
          near[nNear++] = cl0;
        }
        if (!nNear) continue;
        for (let i = c0; i < c1; i++) {
          const sk = skip[i];
          if (sk === 1 || (sk === 2 && !disc)) continue;
          const j = 3 * i,
            ax = q[j],
            ay = q[j + 1],
            az = q[j + 2],
            bx = q[j + 3],
            by = q[j + 4],
            bz = q[j + 5],
            sx0 = Math.min(ax, bx),
            sy0 = Math.min(ay, by),
            sz0 = Math.min(az, bz),
            sx1 = Math.max(ax, bx),
            sy1 = Math.max(ay, by),
            sz1 = Math.max(az, bz),
            lamLo = Math.min(lam[i], lam[i + 1]),
            vw = vel
              ? vel.w(Math.max(lam[i], lam[i + 1]), useR ? Math.max(rr[i], rr[i + 1]) : 0)
              : 0,
            rqs = rx ? Math.max(rq[i], rq[i + 1]) : 0;
          for (let k = 0; k < nNear; k++) {
            const cl0 = near[k];
            if (cl0.multi) {
              const lbc = boxGap(sx0, sy0, sz0, sx1, sy1, sz1, cl0);
              if (lbc >= best) {
                const vc = vel ? vw + pairV(rx, partSpeed(vel, pc, cl0), rqs, lbc - wr) : 0;
                if (vc <= 0 || allowFor(lbc - wr, mg) / vc >= dt) continue;
              }
            }
            const kids = cl0.kids;
            for (let m = 0; m < kids.length; m++) {
              const cl = kids[m];
              if (cl !== cl0 && cl.multi) {
                const lbc = boxGap(sx0, sy0, sz0, sx1, sy1, sz1, cl);
                if (lbc >= best) {
                  const vc = vel ? vw + pairV(rx, partSpeed(vel, pc, cl), rqs, lbc - wr) : 0;
                  if (vc <= 0 || allowFor(lbc - wr, mg) / vc >= dt) continue;
                }
              }
              const prims = cl.prims;
              for (let h = 0; h < prims.length; h++) {
                const pr = prims[h];
                if (pr.die && lamLo <= dieZone) continue;
                /* straight wire on the axis: only a pin can reach it, and only an actual overlap counts (the fork straddles it with a
           designed gap of a few tenths, which is not a close call) */
                const straddled = pr.pin && pinsUp && lamLo < S.forkLen - 1e-6;
                if (sk === 2 || straddled) {
                  if (sk === 2 ? !pr.pin : S.bend) continue;
                  const lb0 = boxGap(sx0, sy0, sz0, sx1, sy1, sz1, pr);
                  pinOnly(i, pr, lb0, vw, rqs, sk === 2, vel, pc, wr);
                  if (pinDt < dt) dt = pinDt;
                  if (pinD < best) {
                    best = pinD;
                    bp = pr.src;
                    bseg = i;
                    bt = segT;
                  }
                  continue;
                }
                const lb = boxGap(sx0, sy0, sz0, sx1, sy1, sz1, pr);
                let v = 0;
                if (lb >= best) {
                  /* it can't be the new minimum: only look closer if it could shorten the time step */
                  if (!vel) continue;
                  v = vw + pairV(rx, partSpeed(vel, pc, pr), rqs, lb - wr);
                  if (v <= 0 || allowFor(lb - wr, mg) / v >= dt) continue;
                } else if (vel) v = vw + pairV(rx, partSpeed(vel, pc, pr), rqs, lb - wr);
                let d, t;
                if (lb > CAP) {
                  d = lb;
                  t = 0.5;
                } else {
                  d = segDist(ax, ay, az, bx, by, bz, pr);
                  t = segT;
                }
                if (v > 0) {
                  const v2 = vw + pairV(rx, partSpeed(vel, pc, pr), rqs, d - wr),
                    a2 = allowFor(d - wr, mg) / v2;
                  if (a2 < dt) dt = a2;
                }
                if (d < best) {
                  best = d;
                  bp = pr.src;
                  bseg = i;
                  bt = t;
                }
              }
            }
          }
        }
      }
    }
    const bpt = bp ? axpy(pts[bseg], sub(pts[bseg + 1], pts[bseg]), bt) : null;
    return { c: best - wr, prim: bp, p: bpt, seg: bseg, dt };
  }

  /* ---------------- wire kinematics ---------------- */
  /* W = {p:[root..tip], lam:[0..]}: root is the tangent point at X = -rn, lam = wire length from the root. */
  function feedW(W, d, rn) {
    if (Math.abs(d) < 1e-12) return W;
    const p = W.p.map((q) => [q[0] + d, q[1], q[2]]),
      lam = W.lam.map((l) => l + d);
    if (p.length > 1 && onAx(p[0]) && onAx(p[1])) {
      p.shift();
      lam.shift();
    }
    p.unshift([-rn, 0, 0]);
    lam.unshift(0);
    return { p, lam };
  }
  function axisEnd(W) {
    let l = 0;
    for (let i = 0; i < W.p.length; i++) {
      if (!onAx(W.p[i])) break;
      l = W.lam[i];
    }
    return l;
  }
  function lamMax(W) {
    return W.lam[W.lam.length - 1];
  }
  /* where the wire crosses a circle of radius rc around the bend axis (head frame at angle A): {lam, ang (deg), z} */
  function crossAt(W, A, rc) {
    const ca = Math.cos(A * DEG),
      sa = Math.sin(A * DEG),
      H = (p) => [p[0], p[1] * ca + p[2] * sa, -p[1] * sa + p[2] * ca];
    let prev = H(W.p[0]),
      rp = Math.hypot(prev[0], prev[1]);
    for (let i = 1; i < W.p.length; i++) {
      const q = H(W.p[i]),
        rq = Math.hypot(q[0], q[1]);
      if (rp < rc && rq >= rc) {
        const f = (rc - rp) / Math.max(1e-12, rq - rp),
          x = prev[0] + (q[0] - prev[0]) * f,
          y = prev[1] + (q[1] - prev[1]) * f,
          z = prev[2] + (q[2] - prev[2]) * f;
        return {
          lam: W.lam[i - 1] + (W.lam[i] - W.lam[i - 1]) * f,
          ang: Math.atan2(y, x) / DEG,
          z,
        };
      }
      prev = q;
      rp = rq;
    }
    return null;
  }
  /* fork angle: the disc angle at which both pins are the same distance from the wire (the fork centred on it) */
  function pinGaps(xy, z, T, P) {
    const r = P.pinR,
      a1 = (z + P.pinAng) * DEG,
      a2 = (z - P.pinAng) * DEG,
      p1 = [r * Math.cos(a1), r * Math.sin(a1)],
      p2 = [r * Math.cos(a2), r * Math.sin(a2)];
    const dl = (p) => {
      let b = Infinity;
      for (const [a, c] of xy) {
        const ux = c[0] - a[0],
          uy = c[1] - a[1],
          l2 = ux * ux + uy * uy;
        let t = l2 ? ((p[0] - a[0]) * ux + (p[1] - a[1]) * uy) / l2 : 0;
        t = Math.max(0, Math.min(1, t));
        const d = Math.hypot(a[0] + ux * t - p[0], a[1] + uy * t - p[1]);
        if (d < b) b = d;
      }
      return b;
    };
    return [dl(p1) - T.hr - T.wr, dl(p2) - T.hr - T.wr];
  }
  /* wire segments in the bend plane (head frame), as 2D pairs */
  function forkXY(W, A, P) {
    const ca = Math.cos(A * DEG),
      sa = Math.sin(A * DEG),
      H = (p) => [p[0], p[1] * ca + p[2] * sa, -p[1] * sa + p[2] * ca],
      out = [];
    for (let i = 0; i < W.p.length - 1; i++) {
      const a = H(W.p[i]),
        b = H(W.p[i + 1]);
      if (Math.abs(a[2]) < 3 && Math.abs(b[2]) < 3)
        out.push([
          [a[0], a[1]],
          [b[0], b[1]],
        ]);
    }
    return out;
  }
  function balanceFork(xy, z0, T, P) {
    if (xy.length < 2) return z0;
    let lo = z0 - 15,
      hi = z0 + 15;
    const f = (z) => {
      const g = pinGaps(xy, z, T, P);
      return g[0] - g[1];
    };
    let flo = f(lo),
      fhi = f(hi);
    if (flo * fhi > 0) return z0;
    for (let k = 0; k < 40; k++) {
      const m = (lo + hi) / 2,
        fm = f(m);
      if (fm * flo <= 0) {
        hi = m;
        fhi = fm;
      } else {
        lo = m;
        flo = fm;
      }
    }
    return (lo + hi) / 2;
  }
  function forkAngle(W, A, T, P) {
    const c = crossAt(W, A, P.pinR);
    if (!c || Math.abs(c.ang) >= 60) return 0;
    return balanceFork(forkXY(W, A, P), c.ang, T, P);
  }
  /* Step bends use the shifted pins: only the pushing pin is next to the wire (the other is 2 x pinAng behind),
   so any curve works. Find the pusher angle that leaves gap gs to the wire on the outside of the bend (side s),
   and the angle where it touches. Returns {zs (disc), lost (deg from zs to contact)} */
  function pusherAlign(W, A, s, gs, T, P) {
    const xy = forkXY(W, A, P),
      c = crossAt(W, A, P.pinR);
    const w0 = c && Math.abs(c.ang) < 60 ? c.ang : 0;
    const g = (z) => {
      const r = P.pinR,
        a = z * DEG,
        p = [r * Math.cos(a), r * Math.sin(a)];
      let b = Infinity;
      for (const [u, v] of xy) {
        const ux = v[0] - u[0],
          uy = v[1] - u[1],
          l2 = ux * ux + uy * uy;
        let t = l2 ? ((p[0] - u[0]) * ux + (p[1] - u[1]) * uy) / l2 : 0;
        t = Math.max(0, Math.min(1, t));
        const d = Math.hypot(u[0] + ux * t - p[0], u[1] + uy * t - p[1]);
        if (d < b) b = d;
      }
      return b - T.hr - T.wr;
    };
    const solve = (target) => {
      let near = w0,
        far = w0 - s * 70;
      if (g(far) < target) return far;
      for (let k = 0; k < 50; k++) {
        const m = (near + far) / 2;
        if (g(m) >= target) far = m;
        else near = m;
      }
      return far;
    };
    const zp = solve(gs),
      zt = solve(0);
    return { zs: zp - s * P.pinAng, lost: Math.abs(zp - zt), zp };
  }
  /* wire the fork straddles: from the root to where the wire leaves the circle just outside the pins */
  function forkReach(W, A, T, P) {
    const c = crossAt(W, A, P.pinR + T.hr + 3);
    return Math.max(axisEnd(W), c ? c.lam : lamMax(W));
  }
  /* bend the base wire B by alpha (rad) to side s (+1/-1) with the head at A (deg) */
  function bentW(B, alpha, s, A, T) {
    if (alpha < 1e-9) return B;
    const Rc = T.Rc,
      rn = T.rn,
      ca = Math.cos(A * DEG),
      sa = Math.sin(A * DEG),
      yh = [0, ca, sa],
      zh = [0, -sa, ca],
      x = [1, 0, 0];
    const C = axpy([-rn, 0, 0], yh, s * Rc),
      La = Rc * alpha,
      p = [],
      lam = [],
      nA = Math.max(2, Math.ceil(alpha / (8 * DEG)));
    for (let k = 0; k <= nA; k++) {
      const b = (alpha * k) / nA;
      p.push(axpy(axpy(C, x, Rc * Math.sin(b)), yh, -s * Rc * Math.cos(b)));
      lam.push(Rc * b);
    }
    const E = p[p.length - 1],
      P0 = [-rn + La, 0, 0];
    for (let i = 0; i < B.p.length; i++)
      if (B.lam[i] > La + 1e-9) {
        p.push(add(E, rotAx(sub(B.p[i], P0), zh, s * alpha)));
        lam.push(B.lam[i]);
      }
    return { p, lam };
  }

  /* ---------------- part geometry -> bend list ---------------- */
  function prepPart(part) {
    const P = [],
      idx = [],
      rad = [];
    ((part && part.pts) || []).forEach((q, k) => {
      const v = [+q.x, +q.y, +q.z];
      if (!v.every(isFinite)) return;
      if (!P.length || len(sub(v, P[P.length - 1])) > 1e-6) {
        P.push(v);
        idx.push(k);
        rad.push(+q.r || 0);
      }
    });
    for (let i = 1; i < P.length - 1;) {
      const a = norm(sub(P[i], P[i - 1])),
        b = norm(sub(P[i + 1], P[i]));
      if (dot(a, b) > Math.cos(0.05 * DEG)) {
        P.splice(i, 1);
        idx.splice(i, 1);
        rad.splice(i, 1);
      } else i++;
    }
    P.idx = idx;
    P.rad = rad;
    return P;
  }
  /* Step bending: a bend drawn with a radius larger than the machine's is made as N small bends with short feeds
   between them. The small bends sit on the polygon whose sides touch the drawn arc (circumscribed), so the wire
   runs tangent to the arc in the middle of every step and enters and leaves it exactly where the drawing does.
   N comes from the deviation tolerance (the corners of the polygon, softened by the machine radius), a maximum
   step angle, and a minimum feed between steps. */
  function stepPlan(R, th, T, P) {
    const dR = R - T.Rc;
    if (!(dR > 0.05) || th < 0.5 * DEG) return null;
    let dl = 2 * Math.acos(dR / (dR + Math.max(0.005, P.stepTol)));
    dl = Math.min(dl, Math.max(0.5, P.stepMax) * DEG);
    dl = Math.max(dl, 2 * Math.atan(Math.max(0.05, P.stepMinFeed) / (2 * dR)));
    const N = Math.min(360, Math.max(2, Math.ceil(th / dl - 1e-9))),
      d = th / N;
    return { N, d, dev: dR * (1 / Math.cos(d / 2) - 1), feed: 2 * dR * Math.tan(d / 2) };
  }
  function expandSteps(Pts, T, P) {
    const out = [Pts[0]],
      idx = [Pts.idx[0]],
      step = [null],
      info = [];
    for (let i = 1; i < Pts.length - 1; i++) {
      const R = Pts.rad[i],
        a = norm(sub(Pts[i], Pts[i - 1])),
        b = norm(sub(Pts[i + 1], Pts[i])),
        th = Math.acos(clamp(dot(a, b), -1, 1));
      const sp = th < 179 * DEG ? stepPlan(R, th, T, P) : null;
      if (!sp) {
        out.push(Pts[i]);
        idx.push(Pts.idx[i]);
        step.push(null);
        continue;
      }
      const n = norm(cross(a, b)),
        tR = R * Math.tan(th / 2),
        h = R * Math.tan(sp.d / 2);
      let q = axpy(Pts[i], a, -tR + h),
        dir = a;
      for (let k = 1; k <= sp.N; k++) {
        out.push(q);
        idx.push(Pts.idx[i]);
        step.push({ k, N: sp.N, R, dev: sp.dev, feed: sp.feed, deg: th / DEG });
        if (k < sp.N) {
          dir = norm(rotAx(dir, n, sp.d));
          q = axpy(q, dir, 2 * h);
        }
      }
      info.push({ pt: Pts.idx[i], N: sp.N, R, dev: sp.dev, feed: sp.feed, deg: th / DEG });
    }
    out.push(Pts[Pts.length - 1]);
    idx.push(Pts.idx[Pts.length - 1]);
    step.push(null);
    out.idx = idx;
    out.step = step;
    out.info = info;
    return out;
  }
  function camGeometry(Pts, T) {
    const n = Pts.length,
      d = [],
      L = [];
    for (let j = 0; j < n - 1; j++) {
      const v = sub(Pts[j + 1], Pts[j]);
      L.push(len(v));
      d.push(norm(v));
    }
    const th = [0],
      t = [0];
    for (let i = 1; i < n - 1; i++) {
      const a = Math.acos(clamp(dot(d[i - 1], d[i]), -1, 1));
      th.push(a);
      t.push(T.Rc * Math.tan(Math.min(a, 179.5 * DEG) / 2));
    }
    th.push(0);
    t.push(0);
    const s = L.map((l, j) => l - t[j] - t[j + 1]);
    const b = [],
      e = [0];
    for (let i = 1; i < n - 1; i++) {
      b[i] = e[i - 1] + s[i - 1];
      e[i] = b[i] + T.Rc * th[i];
    }
    const U = n > 1 ? e[n - 2] + s[n - 2] : 0;
    /* material frames by parallel transport from the machine end (the wire never twists) */
    const nv = [];
    if (n > 1) {
      nv[n - 2] = perp(d[n - 2]);
      for (let j = n - 2; j >= 1; j--) {
        const k = cross(d[j], d[j - 1]),
          sk = len(k);
        nv[j - 1] =
          sk > 1e-12
            ? norm(rotAx(nv[j], mul(k, 1 / sk), Math.atan2(sk, dot(d[j], d[j - 1]))))
            : nv[j].slice();
      }
    }
    const a = [];
    for (let i = 1; i < n - 1; i++) {
      const w = mul(d[i - 1], -1),
        bi = cross(d[i], nv[i]);
      a[i] = Math.atan2(-dot(w, bi), dot(w, nv[i])) / DEG;
    }
    return { n, d, L, th, t, s, b, e, U, nv, a };
  }

  /* ---------- shape recognition ----------
   From the drawing alone (no machine): how many bends, whether they lie in one plane, whether they all turn the same way
   (U, closed frame / rectangle) or alternate (Z, zigzag), hooks (a last bend over 120°), coils (step-bent curves) and 3D
   parts. The kind picks which side patterns the planner tries first; the signature finds proven sequences of the same
   shape (same angles, bend planes and leg proportions) made before. */
  function shapeOf(base, T) {
    const G = camGeometry(base, T),
      nb = G.n - 2,
      th = G.th.slice(1, nb + 1).map((a) => a / DEG),
      as = G.a.slice(1, nb + 1);
    if (nb < 1) return { kind: 'straight', label: 'a straight piece', nb, sig: 's' };
    const rel = [];
    for (let i = 1; i < nb; i++) rel.push(wrap180(as[i] - as[i - 1]));
    const planar = rel.every((r) => Math.abs(r) < 8 || Math.abs(Math.abs(r) - 180) < 8),
      same = planar && rel.every((r) => Math.abs(r) < 8),
      alt = planar && nb > 1 && rel.every((r) => Math.abs(Math.abs(r) - 180) < 8);
    const tot = th.reduce((a, b) => a + b, 0),
      step = !!(base.step && base.step.some(Boolean)) || (base.rad || []).some((r) => r > T.Rc * 3);
    let kind, label;
    if (step) ((kind = 'coil'), (label = 'a coil or curve (step bent)'));
    else if (nb === 1)
      ((kind = th[0] > 120 ? 'hook' : 'L'), (label = th[0] > 120 ? 'a hook' : 'an L bend'));
    else if (same && nb >= 3 && tot >= 260)
      ((kind = 'frame'), (label = tot >= 350 ? 'a closed frame' : 'a rectangle / frame'));
    else if (same && nb === 2) ((kind = 'U'), (label = 'a U-bend'));
    else if (same) ((kind = 'C'), (label = 'a channel (bends all one way)'));
    else if (alt && nb === 2) ((kind = 'Z'), (label = 'a Z-bend'));
    else if (alt) ((kind = 'zigzag'), (label = 'a zigzag'));
    else if (planar) ((kind = 'planar'), (label = 'a flat part'));
    else ((kind = '3d'), (label = 'a 3D part'));
    if (kind !== 'coil' && th[nb - 1] > 120 && nb > 1 && kind !== 'frame')
      label += ' with a hook at the end';
    const Ls = G.L,
      tl = Ls.reduce((a, b) => a + b, 0) || 1;
    const sig = [
      nb,
      th.map((a) => Math.round(a / 5) * 5).join(','),
      rel.map((r) => Math.round(r / 15) * 15).join(','),
      Ls.map((l) => Math.round((l / tl) * 20)).join(','),
      Math.round(+T.wireD * 4),
    ].join('|');
    return { kind, label, nb, planar, sig };
  }
  /* side patterns to try first, per shape: one side for all bends where they all turn one way, alternating where they alternate */
  function shapeSeeds(sh, nb) {
    const all = (v) => Array(nb).fill(v),
      alt = (v) => Array.from({ length: nb }, (_, i) => (i % 2 ? -v : v));
    const sets = {
      U: [all(1), all(-1)],
      C: [all(1), all(-1)],
      frame: [all(1), all(-1)],
      Z: [alt(1), alt(-1)],
      zigzag: [alt(1), alt(-1)],
      planar: [all(1), alt(1)],
      hook: [all(1), all(-1)],
      L: [],
    };
    return (sets[sh.kind] || []).map((sd) => ({ sides: sd, why: sh.kind }));
  }
  /* expected final position of the design in the machine (tail end at the nozzle exit) */
  function designToMachine(G, Pts, rho) {
    const n = G.n,
      dn = G.d[n - 2],
      nn = G.nv[n - 2],
      bn = cross(dn, nn),
      cr = Math.cos(rho * DEG),
      sr = Math.sin(rho * DEG);
    const Y = [0, cr, sr],
      Xm = [-1, 0, 0],
      Bm = cross(Xm, Y),
      o = Pts[n - 1];
    return (q) => {
      const v = sub(q, o),
        a = dot(v, dn),
        b = dot(v, nn),
        c = dot(v, bn);
      return add(add(mul(Xm, a), mul(Y, b)), mul(Bm, c));
    };
  }
  function materialPoints(G, Pts) {
    const out = [],
      n = G.n;
    for (let j = 0; j < n - 1; j++) {
      if (G.s[j] > 1e-6)
        for (const f of [0.5]) {
          out.push({ u: G.e[j] + G.s[j] * f, p: axpy(Pts[j], G.d[j], G.t[j] + G.s[j] * f) });
        }
      if (j >= 1 && G.th[j] > 1e-6) {
        const bis = norm(sub(G.d[j], G.d[j - 1]));
        out.push({
          u: (G.b[j] + G.e[j]) / 2,
          p: axpy(Pts[j], bis, G.Rc / Math.cos(G.th[j] / 2) - G.Rc),
        });
      }
    }
    out.push({ u: 0, p: Pts[0] });
    out.push({ u: G.U, p: Pts[n - 1] });
    return out;
  }
  function pointAtLam(W, l) {
    const L = W.lam;
    if (l <= L[0]) return W.p[0];
    for (let i = 0; i < L.length - 1; i++)
      if (l <= L[i + 1] + 1e-9) {
        const f = (l - L[i]) / Math.max(1e-12, L[i + 1] - L[i]);
        return axpy(W.p[i], sub(W.p[i + 1], W.p[i]), clamp(f, 0, 1));
      }
    return W.p[W.p.length - 1];
  }

  /* ---------------- moves ---------------- */
  /* exact text for a move cache key: numbers in full (JSON keeps every bit except the sign of zero, and NaN and
   Infinity, so those are spelled out), undefined kept apart from null */
  const keyVal = (k, v) =>
    typeof v === 'number'
      ? v === 0 && 1 / v < 0
        ? '\u0000-0'
        : Number.isFinite(v)
          ? v
          : '\u0000' + v
      : v === undefined
        ? '\u0000u'
        : v;
  const moveArgs = (v) => JSON.stringify(v, keyVal);
  /* what a move was built from besides its kind: the builder's own arguments and the state its at() starts from, so
   simMove can find an earlier result of the very same move (see cachedMove). Kept beside the move, not on it, so a
   plan looks the same as before. */
  const MOVE_KEY = new WeakMap();
  function keyed(m, args, S) {
    MOVE_KEY.set(m, [args, S]);
    return m;
  }
  function mk(kind, S, props, at, V, vel) {
    const m = { kind, start: S, at, V: Math.max(0, V), vel, ...props };
    m.end = at(1);
    return m;
  }
  const primR = (pr, ax) => {
    if (pr._r && pr._r[ax] != null) return pr._r[ax];
    pr._r = pr._r || {};
    let r = 0;
    for (let i = 0; i < 8; i++) {
      const x = i & 1 ? pr.bmax[0] : pr.bmin[0],
        y = i & 2 ? pr.bmax[1] : pr.bmin[1],
        z = i & 4 ? pr.bmax[2] : pr.bmin[2];
      r = Math.max(r, ax === 'z' ? Math.hypot(x, y) : ax === 'za' ? Math.abs(z) : Math.hypot(y, z));
    }
    return (pr._r[ax] = r);
  };
  /* farthest a disc part can be from the wire axis (X) at any disc angle, with the pins lifted by L */
  const discRx = (pr, L) => Math.hypot(primR(pr, 'z'), primR(pr, 'za') + L);
  function mvFeed(S, Xt, ctx, keepFork) {
    const d = Xt - S.X,
      W0 = S.W,
      rn = ctx.T.rn,
      ae = S.arcEnd,
      fl = keepFork ? S.forkLen : 0;
    const ad = Math.abs(d);
    const m = mk(
      'feed',
      S,
      { ax: 'X', from: S.X, to: Xt, F: ctx.P.feedF },
      (t) => ({
        ...S,
        X: S.X + d * t,
        W: feedW(W0, d * t, rn),
        arcEnd: ae == null ? null : ae + d * t,
        forkLen: fl,
      }),
      ad,
      { w: () => ad, p: () => 0 },
    );
    return keyed(m, moveArgs([d, fl]), S);
  }
  /* one coordinated G1 over several axes: GRBL moves them together, so it takes as long as the slowest */
  function mvMulti(S, tg, ctx) {
    const P = ctx.P,
      d = {};
    for (const a of ['X', 'Y', 'Z', 'A']) d[a] = (tg[a] != null ? tg[a] : S[a]) - S[a];
    const W0 = S.W,
      rn = ctx.T.rn,
      ae = S.arcEnd,
      L = P.lift;
    const wA = Math.abs(d.A) * DEG,
      wZ = Math.abs(d.Z) * DEG,
      aY = Math.abs(d.Y),
      dur =
        Math.max(
          Math.abs(d.X) / P.feedF,
          Math.abs(d.A) / P.rotF,
          Math.abs(d.Z) / P.discF,
          aY / P.liftF,
        ) * 60;
    const m = mk(
      'feed',
      S,
      {
        ax: 'X',
        from: S.X,
        to: S.X + d.X,
        F: P.feedF,
        multi: true,
        dur,
        also: { A: [S.A, S.A + d.A], Z: [S.Z, S.Z + d.Z], Y: [S.Y, S.Y + d.Y] },
      },
      (t) => ({
        ...S,
        X: S.X + d.X * t,
        Y: S.Y + d.Y * t,
        A: S.A + d.A * t,
        Z: S.Z + d.Z * t,
        W: feedW(W0, d.X * t, rn),
        arcEnd: ae == null ? null : ae + d.X * t,
        forkLen: 0,
        bend: null,
      }),
      Math.abs(d.X) + wA * ctx.M.Rhead + wZ * ctx.M.Rdisc + aY,
      {
        w: () => Math.abs(d.X),
        p: (pr) =>
          pr.g === 'fixed'
            ? 0
            : (pr.g === 'disc'
                ? wA * Math.min(ctx.M.Rhead, discRx(pr, L)) + wZ * primR(pr, 'z')
                : wA * (primR(pr, 'x') + (pr.g === 'lift' ? L : 0))) +
              (pr.g === 'lift' || pr.g === 'disc' ? aY : 0),
        /* against wire on the axis the head turn doesn't count (it turns about that axis): only the disc and the lift */
        pAx: (pr) => (pr.g === 'disc' ? wZ * primR(pr, 'z') + aY : pr.g === 'lift' ? aY : 0),
      },
    );
    return keyed(m, 'multi|' + moveArgs([d.X, d.Y, d.Z, d.A]), S);
  }
  /* start and end of every axis in a move (coordinated moves change several) */
  function moveRange(m) {
    const r = {};
    for (const a of ['X', 'Y', 'Z', 'A']) r[a] = [m.start[a], m.start[a]];
    r[m.ax] = [m.from, m.to];
    if (m.also) for (const a in m.also) r[a] = m.also[a].slice();
    return r;
  }
  /* seconds a move takes (coordinated moves carry their own time) */
  function moveDur(m) {
    return (m.dur != null ? m.dur : (Math.abs(m.to - m.from) / m.F) * 60) + (m.dwell || 0) / 1000;
  }
  function mvRot(S, At, ctx) {
    const d = At - S.A,
      w = Math.abs(d) * DEG,
      L = ctx.P.lift;
    const m = mk(
      'rot',
      S,
      { ax: 'A', from: S.A, to: At, F: ctx.P.rotF },
      (t) => ({ ...S, A: S.A + d * t }),
      w * ctx.M.Rhead,
      {
        w: () => 0,
        rx: w,
        p: (pr) =>
          pr.g === 'fixed'
            ? 0
            : pr.g === 'disc'
              ? w * Math.min(ctx.M.Rhead, discRx(pr, L))
              : w * (primR(pr, 'x') + (pr.g === 'lift' ? L : 0)),
      },
    );
    return keyed(m, moveArgs([d]), S);
  }
  function mvLift(S, Yt, ctx) {
    const d = Yt - S.Y,
      ad = Math.abs(d);
    const m = mk(
      'lift',
      S,
      { ax: 'Y', from: S.Y, to: Yt, F: ctx.P.liftF },
      (t) => ({ ...S, Y: S.Y + d * t }),
      ad,
      { w: () => 0, p: (pr) => (pr.g === 'lift' || pr.g === 'disc' ? ad : 0) },
    );
    return keyed(m, moveArgs([d]), S);
  }
  function mvDisc(S, Zt, ctx) {
    const d = Zt - S.Z,
      w = Math.abs(d) * DEG;
    const m = mk(
      'disc',
      S,
      { ax: 'Z', from: S.Z, to: Zt, F: ctx.P.discF },
      (t) => ({ ...S, Z: S.Z + d * t }),
      w * ctx.M.Rdisc,
      { w: () => 0, p: (pr) => (pr.g === 'disc' ? w * primR(pr, 'z') : 0) },
    );
    return keyed(m, moveArgs([d]), S);
  }
  /* bend: disc from zs to zs+s*zc; the wire follows the pushing pin after the lost motion */
  function mvBend(S, bd, ctx) {
    const { T, M } = ctx,
      B = S.W,
      fl = forkReach(B, S.A, T, ctx.P),
      lm = lamMax(B),
      zs = S.Z,
      s = bd.s,
      zc = bd.zcmd,
      amax = bd.theta + bd.sb,
      lost = bd.lost != null ? bd.lost : T.lost;
    const V = zc * DEG * (M.Rdisc + 2 * T.Rc + lm);
    const at = (t) => {
      const z = zc * t,
        al = clamp(z - lost, 0, amax);
      return {
        ...S,
        Z: zs + s * z,
        W: bentW(B, al * DEG, s, S.A, T),
        arcEnd: T.Rc * al * DEG,
        forkLen: fl,
        bend: { B, s, al },
      };
    };
    /* beyond the arc the leg turns rigidly about the bend centre, so a point moves no faster than w × (its distance from
     the axis + 2 Rc + rn); inside the arc the wire-length bound is the tighter one */
    const vb = (w) => ({
      usesR: true,
      w: (l, r) => w * (2 * T.Rc + T.rn + (r != null ? Math.min(l, r) : l)),
      p: (pr) => (pr.g === 'disc' ? w * primR(pr, 'z') : 0),
    });
    let reach = 0;
    for (const q of B.p) reach = Math.max(reach, Math.hypot(q[0], q[1], q[2]));
    const Fb = swingF(ctx.P, T, Math.min(lm - T.rn, reach));
    const bk = moveArgs([s, zc, bd.theta, bd.sb, lost]);
    const m = keyed(
      mk('bend', S, { ax: 'Z', from: zs, to: zs + s * zc, F: Fb }, at, V, vb(zc * DEG)),
      bk,
      S,
    );
    const zr =
      bd.theta; /* release to the middle of the free window: both pins clear the sprung-back leg */
    const at2 = (t) => {
      const z = zc + (zr - zc) * t,
        al = clamp(Math.max(bd.theta, z - lost), 0, amax);
      return {
        ...S,
        Z: zs + s * z,
        W: bentW(B, al * DEG, s, S.A, T),
        arcEnd: T.Rc * al * DEG,
        forkLen: fl,
        bend: { B, s, al },
      };
    };
    const r = mk(
      'release',
      m.end,
      { ax: 'Z', from: zs + s * zc, to: zs + s * zr, F: Fb },
      at2,
      Math.abs(zc - zr) * DEG * (M.Rdisc + 2 * T.Rc + lm),
      vb(Math.abs(zc - zr) * DEG),
    );
    keyed(r, 'release|' + bk, S);
    return [m, r];
  }

  /* run one move with conservative advancement: between samples nothing can move further than the clearance found,
   so no contact is skipped (down to a 0.1 mm floor near contact). */
  /* record / replay: a worker records every simulation result in call order; the page replays the same plan with
   those results (no collision maths), so the planner takes exactly the same path and the page gets the full plan */
  function simMove(m, ctx, stopOnHit) {
    if (ctx.replay) {
      const z = ctx.replay[ctx.ri++];
      if (!z) throw new Error('replay out of step');
      return {
        min: z[0] >= 1e9 ? Infinity : z[0],
        t: z[1],
        p: z[2],
        hit: !!z[3],
        partial: !!z[4],
        n: z[5],
        prim: z[6] >= 0 ? ctx.M.prims[z[6]] : null,
        samples: z[7],
        capped: !!z[8],
      };
    }
    const r = cachedMove(m, ctx, !!stopOnHit);
    if (ctx.rec) {
      const q = (v) => Math.round(v * 1e4) / 1e4,
        sm =
          r.samples.length > 160
            ? r.samples.filter(
                (x, i) => i % Math.ceil(r.samples.length / 160) === 0 || i === r.samples.length - 1,
              )
            : r.samples;
      ctx.rec.push([
        isFinite(r.min) ? r.min : 1e9,
        r.t,
        r.p ? r.p.map(q) : null,
        r.hit ? 1 : 0,
        r.partial ? 1 : 0,
        r.n,
        r.prim ? r.prim.id : -1,
        sm.map((x) => [q(x[0]), q(x[1])]),
        r.capped ? 1 : 0,
      ]);
    }
    return r;
  }
  /* Move results, kept across plans (the most recent MOVES_MAX). The whole-part search plans the part again for every
   choice it tries, Program plans the part again after an edit elsewhere or for Find a better plan, and Design's checks
   plan nearly the same part over and over: all meet the same moves. A move's result depends only on its kind, its
   builder's arguments, the state it starts from and the plan's settings, wire, quick and machine (ctx.mkey), so each
   such move is simulated once. A result without a contact is the same whether or not the move would stop at one. */
  const MOVES = new Map(),
    MOVES_MAX = 1500;
  function cachedMove(m, ctx, stopOnHit) {
    const ck = MOVE_KEY.get(m);
    if (!ck || !ctx.mkey) return simMove0(m, ctx, stopOnHit);
    const key = ctx.mkey + '|' + m.kind + '|' + ck[0] + '|' + moveArgs(ck[1]),
      kh = key + '|' + stopOnHit,
      ka = key + '|*',
      k = MOVES.has(kh) ? kh : MOVES.has(ka) ? ka : null;
    if (k) {
      const done = MOVES.get(k);
      MOVES.delete(k); // most recently used last
      MOVES.set(k, done);
      return { ...done };
    }
    const r = simMove0(m, ctx, stopOnHit);
    MOVES.set(r.hit ? kh : ka, r);
    if (MOVES.size > MOVES_MAX) MOVES.delete(MOVES.keys().next().value);
    return { ...r };
  }
  function simMove0(m, ctx, stopOnHit) {
    let t = 0,
      n = 0;
    QUICK = !!ctx.quick;
    const r = { min: Infinity, prim: null, t: 0, p: null, samples: [], hit: false };
    if (m.V < 1e-12) {
      const c = clearance(m.end, ctx);
      r.min = c.c;
      r.prim = c.prim;
      r.p = c.p;
      r.samples.push([0, c.c]);
      r.hit = c.c < 0;
      r.n = 1;
      return r;
    }
    for (;;) {
      const S = m.at(t),
        c = clearance(S, ctx, m.vel);
      n++;
      r.samples.push([t, c.c]);
      if (c.c < r.min) {
        r.min = c.c;
        r.prim = c.prim;
        r.t = t;
        r.p = c.p;
      }
      if (c.c < 0) {
        r.hit = true;
        if (stopOnHit) {
          r.partial = true;
          break;
        }
      }
      if (t >= 1) break;
      if (n > 40000) {
        r.capped = true; // the rest of the move is not checked
        break;
      }
      t = Math.min(1, t + Math.max(c.dt, 1e-6));
    }
    r.n = n;
    return r;
  }

  /* ---------------- planner ---------------- */
  const PREFIX = new Map(),
    PREFIX_MAX = 600;
  function hashStr(str) {
    let h1 = 0x811c9dc5,
      h2 = 0x1b873593;
    for (let i = 0; i < str.length; i++) {
      const c = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 16777619);
      h2 = Math.imul(h2 ^ c, 2246822519);
    }
    return (h1 >>> 0).toString(36) + (h2 >>> 0).toString(36);
  }
  /* Generator: yields {progress} between moves so a page can stay responsive; plan() runs it to the end. */
  function* planGen(part, P, opt = {}) {
    const t0 = Date.now(),
      wireD = +part.wireD || 2,
      T = tooling(P, wireD, part.material || ''),
      M = buildModel(P, T),
      ctx = { P, T, M };
    if (opt.record) ctx.rec = [];
    if (opt.replay) {
      ctx.replay = opt.replay;
      ctx.ri = 0;
    }
    if (opt.quick) ctx.quick = true;
    /* what a move's result depends on besides the move itself: the settings, the wire (tooling), quick and the machine */
    ctx.mkey = hashStr(
      JSON.stringify([P, wireD, part.material || '', !!opt.quick]) + '|' + MODEL_GEN,
    );
    /* prefix cache (see PREFIX below): only for plans that are not recorded or replayed (checks, safe ranges, helper) */
    const pcOn = !opt.record && !opt.replay && opt.cache !== false,
      pcBase = pcOn
        ? hashStr(
            JSON.stringify([
              P,
              wireD,
              part.material || '',
              part.corr || {},
              opt.overrides || {},
              !!opt.stopAtHit,
              !!opt.quick,
              opt.force || null,
            ]),
          )
        : '';
    const res = {
      ok: false,
      errors: [],
      warnings: [],
      notes: [],
      bends: [],
      moves: [],
      T,
      M,
      P,
      part: { name: part.name, wireD, material: part.material },
    };
    if (!T.set)
      res.errors.push({
        msg: `No tooling set fits Ø${wireD} mm wire (sets T1–T5 cover 0.5 to 5 mm).`,
      });
    const base = prepPart(part);
    if (base.length < 2) {
      res.errors.push({ msg: 'The part needs at least two points.' });
      res.ms = 0;
      return res;
    }
    const shape = shapeOf(base, T);
    res.shape = { kind: shape.kind, label: shape.label, sig: shape.sig };
    const small = base.rad.slice(1, -1).filter((r) => r < T.Rc - 0.05);
    if (small.length)
      res.notes.push({
        msg: `${small.length} bend${small.length > 1 ? 's are' : ' is'} drawn tighter than the machine can bend; ${small.length > 1 ? 'they come' : 'it comes'} out at R ${fx(T.Rc)} (nozzle exit R ${fx(T.rn)} plus half the wire). The bend points stay where you drew them.`,
        fix: 'radius',
      });
    if (!T.sb.known)
      res.notes.push({
        msg: `No springback values for “${part.material || 'this material'}”. Bends will come out short until you calibrate it in Tooling.`,
      });
    else if (T.sb.src !== 'calibrated')
      res.notes.push({
        msg: `Springback for Ø${fx(wireD)} ${part.material} ${T.sb.src === 'model' ? `comes from the material model fitted on Ø${T.sb.fit.gauges.map((x) => fx(x)).join(', Ø')} (${T.sb.n} bends)` : T.sb.src === 'physics' ? 'is calculated from catalogue material data, not measured' : T.sb.src === 'preset' ? 'is a starting guess' : 'is set for the material, not this wire size'}. Calibrate it for accurate angles.`,
        cal: true,
      });
    if (T.force && T.force.lvl !== 'ok' && base.length > 2)
      res[T.force.lvl === 'err' ? 'errors' : 'warnings'].push({
        lvl: T.force.lvl,
        force: true,
        msg:
          T.force.lvl === 'err'
            ? `Bending Ø${fx(wireD)} ${part.material} needs about ${fx(T.force.T, 0)} N·m at the disc, more than the ${fx(T.force.avail, 0)} N·m available (bend motor through the gearbox). The bend would likely stall.`
            : `Bending Ø${fx(wireD)} ${part.material} needs about ${fx(T.force.T, 0)} N·m at the disc (${fx(T.force.pct, 0)} % of what's available). That is over the gearbox's nominal ${fx(T.force.nom, 0)} N·m: fine for a few parts, but it wears the gearbox.`,
      });
    if (T.crack && base.length > 2)
      res.warnings.push({
        lvl: 'warn',
        crack: true,
        msg: `The inside bend radius is ${fx(T.crack.rn, 1)} mm (the nozzle exit radius). ${part.material} of Ø${fx(wireD)} usually needs at least ${fx(T.crack.need, 1)} mm inside radius; tight bends may crack. Check the first parts.`,
      });
    const corr = part.corr && typeof part.corr === 'object' ? part.corr : {};
    /* opt.force = {rev, rho, keys:{bend index: candidate key}} replays a chosen sequence exactly (no search) */
    const FORCE0 = opt.force && typeof opt.force === 'object' ? opt.force : null;
    let FORCE = FORCE0;
    const dirs = FORCE0
      ? [!!FORCE0.rev]
      : opt.dir === 'rev'
        ? [true]
        : opt.dir === 'fwd'
          ? [false]
          : [false, true];
    let best = null;
    const planned = new Set();
    const ptsOf = (rev) =>
      rev
        ? Object.assign(base.slice().reverse(), {
            idx: base.idx.slice().reverse(),
            rad: base.rad.slice().reverse(),
          })
        : base;
    const canOpt = opt.optimize !== false && !FORCE0 && !opt.stopAtHit && !ctx.replay,
      sc = canOpt ? 0.4 : 1;
    for (let k = 0; k < dirs.length; k++) {
      const rev = dirs[k];
      const run = yield* planDir(ptsOf(rev), rev, (k / dirs.length) * sc, sc / dirs.length);
      planned.add(rev);
      if (!best || score(run) < score(best)) best = run;
      if (!run.coll && !run.warn && !run.errors.length) break;
    }
    /* tolerance: if the leg cut off the rod is a critical length and starting from the other end avoids that, do so when
     that plan is just as clean */
    if (
      !FORCE0 &&
      dirs.length > 1 &&
      best &&
      cutCrit(best.rev) &&
      !cutCrit(!best.rev) &&
      !best.coll &&
      !best.errors.length
    ) {
      let o2 = null;
      if (!planned.has(!best.rev)) {
        o2 = yield* planDir(ptsOf(!best.rev), !best.rev, 0.35, 0.05);
        planned.add(!best.rev);
      }
      if (o2 && !o2.coll && !o2.errors.length && o2.warn <= best.warn) {
        best = o2;
        res.notes.push({
          tol: true,
          msg: `Bending starts from the ${o2.rev ? 'last' : 'first'} point so the leg cut off the rod (the least accurate, ±${fx(+opt.cutSd || 0.5, 1)} mm) isn't one of your critical lengths.`,
        });
      }
    }
    /* whole-part planning: the greedy pass takes, bend by bend, the first choice that clears. Here every bend's other
     choices (flip the head 180° and use the other pin, turn the head the other way round, pins up before turning, pin
     shift) are tried with the bends before it kept and the rest planned again, and a sequence is kept when the whole
     part scores better: fewer problems, then more clearance (up to 3× the margin), then a shorter cycle. */
    let srch = null;
    const clean00 =
      best &&
      !best.coll &&
      !best.warn &&
      !best.errors.length &&
      best.minC >= Math.max(1, P.margin * 3) - 1e-6;
    /* a clean plan with full clearance is left as it is unless a search is asked for (Find a better plan) */
    if (canOpt && best && best.bends.length && (!clean00 || typeof opt.optimize === 'object')) {
      const clean0 =
        !best.coll &&
        !best.warn &&
        !best.errors.length &&
        best.minC >= Math.max(1, P.margin * 3) - 1e-6;
      /* a clean plan with full clearance can only gain cycle time: a short search; a plan with problems gets the full budget */
      const o2 =
          typeof opt.optimize === 'object' ? opt.optimize : clean0 ? { ms: 1500, max: 10 } : {},
        tEnd = Date.now() + (+o2.ms || 4000),
        maxN = +o2.max || 48;
      let n = 0;
      const greedy = best,
        fs0 = fullScore(best);
      const prog = () => ({
        progress: Math.min(
          0.99,
          sc +
            (1 - sc) *
              Math.max(n / maxN, (Date.now() - (tEnd - (+o2.ms || 4000))) / (+o2.ms || 4000)),
        ),
      });
      const left = () => Date.now() < tEnd && n < maxN;
      if (dirs.length > 1 && !planned.has(!best.rev) && left()) {
        const r = yield* planDir(ptsOf(!best.rev), !best.rev, prog().progress, 0.02);
        n++;
        planned.add(!best.rev);
        if (fullScore(r) < fullScore(best) - 0.5) best = r;
      }
      /* seeds: a proven sequence of the same shape first, then the shape's side patterns, from both ends */
      let cur = best,
        cs = fullScore(cur),
        seeded = null;
      {
        const seeds = [];
        const pv = P.proven && P.proven[shape.sig];
        if (
          pv &&
          Array.isArray(pv.sides) &&
          pv.sides.length === best.bends.length &&
          dirs.includes(!!pv.rev)
        )
          seeds.push({ sides: pv.sides, rev: !!pv.rev, why: 'proven', n: pv.n || 1 });
        for (const sd of shapeSeeds(shape, best.bends.length))
          for (const rev of dirs.length > 1 ? [cur.rev, !cur.rev] : [cur.rev])
            seeds.push({ ...sd, rev, sides: rev ? sd.sides.slice().reverse() : sd.sides });
        for (const sd of seeds) {
          if (!left()) break;
          const sides = {};
          best.bends.forEach((b, k) => {
            if (sd.sides[k]) sides[b.i] = sd.sides[k];
          });
          FORCE = { rev: sd.rev, rho: null, sides };
          let r;
          try {
            r = yield* planDir(ptsOf(sd.rev), sd.rev, prog().progress, 0.01);
          } finally {
            FORCE = null;
          }
          n++;
          yield prog();
          const f = fullScore(r);
          if (
            f < cs - 0.5 ||
            (sd.why === 'proven' && f <= cs + 1e-6 && !r.coll && !r.errors.length)
          ) {
            cur = r;
            cs = f;
            seeded = sd;
          }
        }
      }
      outer: for (let pass = 0; pass < 2; pass++) {
        let imp = false;
        for (const b of bendOrder(cur)) {
          for (const alt of altsOf(b)) {
            if (!left()) break outer;
            const keys = {};
            for (const q of cur.bends) if (q.i < b.i && q.key) keys[q.i] = q.key;
            keys[b.i] = alt;
            FORCE = { rev: cur.rev, rho: cur.rho, keys };
            let r;
            try {
              r = yield* planDir(ptsOf(cur.rev), cur.rev, prog().progress, 0.01);
            } finally {
              FORCE = null;
            }
            n++;
            yield prog();
            const f = fullScore(r);
            if (f < cs - 0.5) {
              cur = r;
              cs = f;
              imp = true;
              break;
            }
          }
        }
        if (!imp) break;
      }
      srch = { n, greedy, from: fs0, to: cs, improved: cur !== greedy, seeded };
      best = cur;
      if (srch.improved && best.rev === greedy.rev)
        for (const b of best.bends) {
          const g = greedy.bends.find((x) => x.i === b.i);
          if (!g || !b.key || !g.key || b.key === g.key) continue;
          const [s1, a1, h1, o1] = b.key.split('|'),
            [s0, a0, h0, o0] = g.key.split('|'),
            w = [];
          if (s1 !== s0) w.push('head flipped 180°, bending with the other pin');
          else if (a1 !== a0)
            w.push(`head turned the other way round (A ${fx(+a1, 0)}° instead of ${fx(+a0, 0)}°)`);
          if (h1 !== h0) w.push(h1 === '1' ? 'with a pin shift' : 'without the pin shift');
          if (o1 !== o0)
            w.push(
              o1 === 'up' ? 'pins up before the head turns' : 'head turns before the pins go up',
            );
          b.why = w.join(', ') + ': gives the whole part a better result';
        }
    }
    /* the chosen sequence, so a replay (or another device) can rebuild it exactly; a recorded trace is made from one clean run */
    const forceOut =
      best && best.bends.length
        ? {
            rev: !!best.rev,
            rho: best.rho,
            keys: Object.fromEntries(best.bends.filter((b) => b.key).map((b) => [b.i, b.key])),
          }
        : null;
    res.sides = best && best.bends.length ? best.bends.map((b) => b.s) : null;
    if (canOpt && srch && ctx.rec && forceOut) {
      ctx.rec = [];
      FORCE = forceOut;
      try {
        const b2 = yield* planDir(ptsOf(forceOut.rev), forceOut.rev, 0.99, 0.01);
        b2.bends.forEach((q, k) => {
          q.why = best.bends[k] && best.bends[k].why;
        });
        best = b2;
      } finally {
        FORCE = null;
      }
    }
    if (srch && srch.improved) {
      const g = srch.greedy,
        b = best,
        parts = [];
      if (g.coll && !b.coll) parts.push('no collisions instead of ' + g.coll);
      else if (b.coll < g.coll) parts.push(`${b.coll} instead of ${g.coll} colliding moves`);
      if (!g.coll && !b.coll && b.warn < g.warn)
        parts.push(`${b.warn || 'no'} close call${b.warn === 1 ? '' : 's'} instead of ${g.warn}`);
      if (isFinite(b.minC) && isFinite(g.minC) && b.minC > g.minC + 0.05)
        parts.push(`closest approach ${fx(Math.max(g.minC, 0), 1)} → ${fx(b.minC, 1)} mm`);
      if (Math.abs(b.time - g.time) > 0.5)
        parts.push(`cycle ${fx(g.time, 1)} → ${fx(b.time, 1)} s`);
      if (b.rev !== g.rev) parts.push('started from the other end');
      const ch = b.bends.filter((q) => {
        const o = g.bends.find((x) => x.i === q.i);
        return o && q.key && o.key && q.key !== o.key;
      }).length;
      res.notes.unshift({
        opt: true,
        msg: `${srch.seeded ? (srch.seeded.why === 'proven' ? `Recognised ${shape.label}: started from the sequence that worked on this shape before (${srch.seeded.n}×). ` : `Recognised ${shape.label}: started from its usual side pattern. `) : ''}Whole-part planning tried ${srch.n} sequences${ch ? ` and changed ${ch} bend${ch === 1 ? '' : 's'}` : ''}: ${parts.join(', ') || 'a better overall score'}.${ch ? ' The bends list says what changed.' : ''}`,
      });
    } else if (srch)
      res.notes.push({
        opt: true,
        quiet: true,
        msg: `Whole-part planning tried ${srch.n} other sequences; the first plan was already the best.`,
      });
    if (opt.dir !== 'fwd' && opt.dir !== 'rev' && best.rev)
      res.notes.unshift({
        msg: 'Bending starts from the last point of the drawing: that direction planned better than starting from the first point.',
      });
    const pre = { errors: res.errors.slice(), warnings: res.warnings.slice() };
    Object.assign(res, best);
    res.errors = pre.errors.concat(best.errors.filter((e) => !pre.errors.includes(e)));
    res.warnings = best.warnings.concat(pre.warnings);
    /* bend speed per leg: say what it changed */
    if (+P.whip > 0 && res.moves.length) {
      let tf = 0,
        ta = 0,
        lo = Infinity,
        hi = 0;
      for (const m of res.moves)
        if (m.kind === 'bend' || m.kind === 'release') {
          const dz = Math.abs(m.to - m.from);
          ta += (dz / m.F) * 60;
          tf += (dz / P.bendF) * 60;
          if (m.kind === 'bend') {
            lo = Math.min(lo, m.F);
            hi = Math.max(hi, m.F);
          }
        }
      if (Math.abs(ta - tf) > 0.3)
        res.notes.push({
          speed: true,
          msg: `Bend speed follows each leg: ${lo === hi ? fx(lo, 0) : fx(lo, 0) + '–' + fx(hi, 0)}°/min (${ta < tf ? 'short legs bend faster' : "long legs bend slower so they don't whip"}). Bending takes ${fx(ta, 1)} s instead of ${fx(tf, 1)} s at one speed.`,
        });
    }
    res.ok = !res.errors.length && !res.coll;
    res.ms = Date.now() - t0;
    if (ctx.rec) res.trace = ctx.rec;
    res.force = srch ? forceOut : null;
    res.search = srch ? { n: srch.n, improved: srch.improved } : null;
    return res;

    /* whole-part score: errors, then colliding moves (a later first hit is better), then close calls, then clearance up to
     3× the margin (4 s of cycle time per mm), then cycle time */
    function fullScore(r) {
      const nb = Math.max(1, r.bends.length);
      let fh = Infinity;
      for (const m of r.moves) if (m.res.min < 0 && m.bend != null) fh = Math.min(fh, m.bend);
      const cap = Math.max(1, P.margin * 3),
        mc = isFinite(r.minC) ? Math.min(r.minC, cap) : cap;
      return (
        r.errors.length * 1e9 +
        r.coll * 1e6 -
        (r.coll && isFinite(fh) ? (fh / (nb + 2)) * 9e5 : 0) +
        r.warn * 1e3 +
        (cutCrit(r.rev) ? 200 : 0) -
        4 * mc +
        (r.time || 0)
      );
    }
    /* the leg cut off the rod is the least accurate one (shear position): keep it off the critical lengths */
    function cutCrit(rev) {
      const cl = opt.critLegs;
      if (!cl || !cl.length) return false;
      const m = (part.pts || []).length - 1;
      return cl.includes(rev ? 0 : m - 1);
    }
    /* which bends to change first: the one that hits and the two before it, then close calls, then the rest */
    function bendOrder(r) {
      const bs = r.bends.filter((b) => b.alts && b.alts.length > 1);
      let fh = null;
      for (const m of r.moves)
        if (m.res.min < 0 && m.bend != null) {
          fh = m.bend;
          break;
        }
      const eb = r.errors.find((e) => e.bend != null),
        first = fh != null ? fh : eb ? eb.bend : null,
        rank = (b) =>
          first != null && b.i <= first && b.i >= first - 2
            ? b.i === first
              ? 0
              : 1
            : b.min < P.margin
              ? 2
              : 3;
      return bs.slice().sort((a, b) => rank(a) - rank(b) || a.min - b.min || a.i - b.i);
    }
    /* the other choices worth a try at one bend: each other head angle (flip / other way round) with the same pin order,
     then the other pin order and the pin shift at the current angle */
    function altsOf(b) {
      const cur = b.key.split('|'),
        out = [],
        seenSA = new Set([cur[0] + '|' + cur[1]]);
      for (const k of b.alts) {
        const q = k.split('|'),
          sa = q[0] + '|' + q[1];
        if (seenSA.has(sa)) continue;
        const same = b.alts.find((x) => {
          const y = x.split('|');
          return y[0] === q[0] && y[1] === q[1] && y[2] === cur[2] && y[3] === cur[3];
        });
        out.push(same || k);
        seenSA.add(sa);
      }
      for (const k of b.alts) {
        const q = k.split('|');
        if (q[0] === cur[0] && q[1] === cur[1] && k !== b.key && !out.includes(k)) out.push(k);
      }
      return out.slice(0, 5);
    }
    function score(r) {
      return r.errors.length * 1e9 + r.coll * 1e6 + r.warn * 1e3 - Math.min(r.minC, 999) / 1000;
    }
    function* planDir(P0s, rev, p0, pw) {
      const Pts = expandSteps(P0s, T, P),
        G = camGeometry(Pts, T);
      /* design bend numbering (step bends count once) */
      const dn = [],
        seen = new Map();
      for (let i = 1; i < Pts.length - 1; i++) {
        const k = Pts.idx[i];
        if (!seen.has(k)) seen.set(k, seen.size + 1);
        dn[i] = seen.get(k);
      }
      const ndb = seen.size;
      G.Rc = T.Rc;
      const nb = G.n - 2,
        errs = [];
      if (G.U > P.maxStock + 1e-6)
        errs.push({
          msg: `The part needs ${fx(G.U, 1)} mm of wire, more than the ${fx(P.maxStock)} mm rod length.`,
        });
      for (let j = 0; j < G.n - 1; j++)
        if (G.s[j] < -1e-6)
          errs.push({
            bend: j,
            msg: `Segment ${Pts.idx[j]}–${Pts.idx[j + 1]}: with the machine's bend radius (R ${fx(T.Rc)}) the bends at each end overlap by ${fx(-G.s[j])} mm.`,
          });
      const a1 = nb > 0 ? G.a[1] : 0,
        ov = (opt.overrides || {})[rev ? 'rev' : 'fwd'] || {};
      let run = yield* runPlan(
        FORCE && FORCE.rho != null ? FORCE.rho : -a1 + (+opt.rho || 0),
        G,
        Pts,
        nb,
        ov,
        p0,
        pw,
        dn,
        ndb,
      );
      const fixedHit = run.out.warnings.some((w) => {
        const m = run.out.moves[w.move];
        return m && m.res.prim && m.res.prim.g === 'fixed';
      });
      if (fixedHit && opt.rho == null && !(FORCE && FORCE.keys))
        for (const dr of [180, 90, -90]) {
          const r2 = yield* runPlan(-a1 + dr, G, Pts, nb, ov, p0, pw, dn, ndb);
          if (score2(r2) < score2(run)) run = r2;
          if (!r2.coll && !r2.warn) break;
        }
      const o = run.out;
      o.errors = errs.concat(o.errors);
      o.rev = rev;
      o.rho = run.rho;
      o.G = G;
      o.U = G.U;
      o.Pts = Pts;
      o.designPts = P0s;
      o.steps = Pts.info;
      o.nDesign = ndb;
      if (Pts.info.length) {
        const n = Pts.info.reduce((a, q) => a + q.N, 0),
          dv = Math.max(...Pts.info.map((q) => q.dev));
        o.stepNote = { bends: Pts.info.length, steps: n, dev: dv };
      }
      return o;
    }
    function score2(r) {
      return r.coll * 1e6 + r.warn * 1e3 - Math.min(r.minC, 999) / 1000;
    }
    function* runPlan(rho, G, Pts, nb, ov, p0, pw, dn, ndb) {
      let out = {
        bends: [],
        moves: [],
        errors: [],
        warnings: [],
        minC: Infinity,
        minAt: null,
        coll: 0,
        warn: 0,
      };
      let S = {
        X: 0,
        Y: 0,
        Z: 0,
        A: 0,
        W: {
          p: [
            [-T.rn, 0, 0],
            [0, 0, 0],
          ],
          lam: [0, T.rn],
        },
        arcEnd: null,
        forkLen: 0,
      };
      const push = (m, r, bi) => {
        m.res = r;
        m.bend = bi;
        out.moves.push(m);
        if (r.min < out.minC) {
          out.minC = r.min;
          out.minAt = out.moves.length - 1;
        }
      };
      let prevBend = null,
        carry = [];
      /* PREFIX: the machine and wire at the start of bend i depend only on the bends before it (the rest of the part is
       still behind the nozzle). The state there is cached under a key made of the settings and those bends; a later plan
       of the same part with a change further on (safe ranges, the geometry helper, edits) starts from there. A forced
       choice (the whole-part search) only shapes its own bend, so each bend's forced side and key go into the key at that
       bend: the search's candidates then share the bends before the one they change. The part's bend count goes in too,
       because every bend record carries it. */
      const pk = [];
      let i0 = 1;
      if (pcOn) {
        const h = hashStr(
          pcBase +
            '|' +
            (+rho).toFixed(6) +
            '|' +
            JSON.stringify(ov) +
            '|' +
            (FORCE ? (FORCE.rev ? 'r' : 'f') : '-') +
            '|' +
            ndb +
            '|' +
            MODEL_GEN,
        );
        const forcedAt = (j) =>
          FORCE
            ? JSON.stringify([
                (FORCE.sides && FORCE.sides[j]) || null,
                (FORCE.keys && FORCE.keys[j]) || null,
              ])
            : '';
        pk[1] = hashStr(h + '|' + JSON.stringify(Pts.step[1] || 0));
        for (let j = 1; j < nb; j++) {
          const st = Pts.step[j],
            pt = Pts.idx[j];
          pk[j + 1] = hashStr(
            pk[j] +
              '|' +
              [G.e[j], G.th[j], G.a[j], pt, dn[j], +corr[pt] || 0, Pts.rad ? Pts.rad[j] : 0]
                .map((v) => (typeof v === 'number' ? v.toFixed(6) : v))
                .join(',') +
              '|' +
              JSON.stringify(st || 0) +
              '|' +
              JSON.stringify(Pts.step[j + 1] || 0) +
              '|' +
              (st ? (G.e[j + 1] - G.e[j]).toFixed(6) : '') +
              '|' +
              forcedAt(j),
          );
        }
        for (let j = nb; j >= 2; j--) {
          const c = PREFIX.get(pk[j]);
          if (c) {
            S = c.S;
            prevBend = c.prevBend;
            carry = c.carry.slice();
            out = {
              ...c.out,
              bends: c.out.bends.slice(),
              moves: c.out.moves.slice(),
              errors: c.out.errors.slice(),
              warnings: c.out.warnings.slice(),
            };
            PREFIX.delete(pk[j]);
            PREFIX.set(pk[j], c);
            i0 = j;
            PREFIX.hits = (PREFIX.hits || 0) + 1;
            break;
          }
        }
      }
      /* between bends the pins only drop until their tops are 0.8 mm under the wire, not all the way to Y0 */
      const yLow =
        P.liftLow !== false ? Math.max(0, Math.min(P.lift, P.lift - P.pinTop - T.wr - 0.8)) : 0;
      for (let i = i0; i <= nb; i++) {
        if (pcOn && i > i0 && pk[i] && !PREFIX.has(pk[i])) {
          PREFIX.set(pk[i], {
            S,
            prevBend,
            carry: carry.slice(),
            out: {
              ...out,
              bends: out.bends.slice(),
              moves: out.moves.slice(),
              errors: out.errors.slice(),
              warnings: out.warnings.slice(),
            },
          });
          if (PREFIX.size > PREFIX_MAX) PREFIX.delete(PREFIX.keys().next().value);
        }
        yield { progress: p0 + (pw * (i - 1)) / (nb + 1) };
        const st = Pts.step[i],
          pt = Pts.idx[i],
          cr = (+corr[pt] || 0) / (st ? st.N : 1);
        const th = G.th[i] / DEG,
          sbv = (th * T.sb.k) / 100 + T.sb.c,
          Xi = G.e[i] - T.rn;
        const zc = Math.max(0.1, th + sbv + T.lost + cr);
        const bend = {
          i,
          pt,
          dn: dn[i],
          ndb,
          step: st,
          corr: cr,
          theta: th,
          sb: sbv,
          zcmd: zc,
          X: Xi,
          shift: false,
          s: 1,
          A: 0,
          psi: 0,
          errors: [],
          min: Infinity,
        };
        const nm = st
          ? `Bend ${dn[i]} (point ${pt}), step ${st.k} of ${st.N}`
          : `Bend ${dn[i]} (point ${pt})`;
        if (th > 179) bend.errors.push(`${nm} folds the wire back on itself.`);
        /* the pins may still be up from the previous step of the same curve: feed between them if that clears, else lower them first */
        const pre = [];
        let fm = null,
          fr = null;
        if (S.Y > 1e-9) {
          fm = mvFeed(S, Xi, ctx, true);
          fr = simMove(fm, ctx);
          if (fr.hit || fr.min < 0) {
            const ld = mvLift(S, yLow, ctx);
            pre.push([ld, simMove(ld, ctx)]);
            S = { ...ld.end, forkLen: 0 };
            fm = null;
          }
        }
        if (!fm) {
          fm = mvFeed(S, Xi, ctx);
          fr = simMove(fm, ctx);
        }
        pre.push([fm, fr]);
        S = fm.end;
        /* keep the pins up after this step when the next one carries on the same curve (no lift down and up between steps) */
        const nxS = Pts.step[i + 1],
          stayLow =
            !!st &&
            i < nb &&
            !!nxS &&
            (nxS.k > 1 || (st.k === st.N && nxS.k === 1 && G.e[i + 1] - G.e[i] < T.pinX)),
          stayUp =
            P.stepKeepUp !== false &&
            !!st &&
            i < nb &&
            !!nxS &&
            (nxS.k > 1 || (st.k === st.N && nxS.k === 1 && G.e[i + 1] - G.e[i] < T.pinX));
        /* reach: the pushing pin must find wire to push on (straight for a normal bend; the arc made so far for later steps) */
        /* the first step of a curve that follows straight on from another step-bent curve (coils, S-curves) pushes on the
         curve made so far, like any later step */
        const cont =
          st &&
          st.k === 1 &&
          prevBend &&
          prevBend.step &&
          prevBend.i === i - 1 &&
          crossAt(S.W, S.A, P.pinR);
        if (!(st && st.k > 1) && !cont) {
          const ae = axisEnd(S.W);
          let need = 0;
          for (let k = 0; k <= 8; k++) {
            const al = (((th + sbv) * k) / 8) * DEG;
            need = Math.max(
              need,
              T.pinX + 1 - (T.Rc * Math.sin(al) - T.rn * Math.cos(al)) + T.Rc * al,
            );
          }
          if (ae < need - 1e-6)
            bend.errors.push(
              `${nm}: only ${fx(Math.max(0, ae - T.rn), 1)} mm of straight wire sticks out of the nozzle; the pin needs ${fx(need - T.rn, 1)} mm to push on. Lengthen the straight before this bend.`,
            );
        } else if (!crossAt(S.W, S.A, P.pinR))
          bend.errors.push(
            `${nm}: the wire made so far doesn't reach the pins. Lengthen the straight before this curve.`,
          );
        const lim = P.allowShift ? T.shift : T.direct;
        if (zc > lim + 1e-6)
          bend.errors.push(
            `${nm}: ${fx(th, 1)}° needs ${fx(zc, 1)}° at the disc (springback and lost motion included), more than the ${fx(lim, 1)}° the pins can reach.`,
          );
        /* candidates: bend side, head angle wrap, pin order, pin shift. Later steps of a curve repeat the first step's choice. */
        const cands = [];
        if (st && st.k > 1 && prevBend) {
          cands.push({ s: prevBend.s, A: prevBend.A, shift: false, order: 'down', cost: 0 });
        } else {
          const sides = ov[pt] === '+' ? [1] : ov[pt] === '-' ? [-1] : P.bidir ? [1, -1] : [1];
          for (const s of sides) {
            const b0 = wrap180(G.a[i] + rho + (s < 0 ? 180 : 0));
            for (const w of [0, 360, -360]) {
              const A = b0 + w;
              if (Math.abs(A) > P.rotLimit + 1e-9) continue;
              const sh =
                !P.allowShift || st
                  ? [false]
                  : zc > T.direct - 0.05
                    ? [true]
                    : zc > T.direct - 5
                      ? [false, true]
                      : [false];
              for (const shift of sh)
                for (const order of st ? ['down'] : ['down', 'up'])
                  cands.push({
                    s,
                    A,
                    shift,
                    order,
                    cost:
                      Math.abs(A - S.A) +
                      (order === 'up' ? 0.5 : 0) +
                      (shift ? 20 : 0) +
                      (s < 0 ? 0.01 : 0),
                  });
            }
          }
        }
        cands.sort((a, b) => a.cost - b.cost);
        const ckey = (c) => `${c.s}|${+c.A.toFixed(3)}|${c.shift ? 1 : 0}|${c.order}`,
          firstStep = !(st && st.k > 1 && prevBend);
        if (firstStep) {
          const fsd = FORCE && FORCE.sides && FORCE.sides[i];
          if (fsd) {
            const f = cands.filter((c) => c.s === fsd);
            if (f.length) {
              cands.length = 0;
              cands.push(...f);
            }
          }
          bend.alts = cands.map(ckey);
          const fk = FORCE && FORCE.keys && FORCE.keys[i];
          if (fk) {
            const f = cands.find((c) => ckey(c) === fk);
            if (f) {
              cands.length = 0;
              cands.push(f);
              bend.forced = true;
            }
          }
        }
        const build = (c, St, up) => {
          const seq = [];
          const addMove = (m) => {
            if (m.V >= 1e-9 || m.kind === 'bend') seq.push(m);
            St = m.end;
          };
          const gs = Math.max(0.3, T.gap);
          let lostB = T.lost,
            zcB = zc;
          const toFork = (A) => {
            if (st) {
              const al = pusherAlign(St.W, A, c.s, gs, T, P);
              lostB = al.lost;
              zcB = Math.max(0.1, th + sbv + al.lost + cr);
              return { psi: al.zp + c.s * P.pinAng, zs: al.zs };
            }
            const psi = forkAngle(St.W, A, T, P);
            return { psi, zs: psi + (c.shift ? -c.s * 2 * P.pinAng : 0) };
          };
          const dm = (z) => {
            const m = mvDisc(St, z, ctx);
            m.shift = c.shift;
            m.fork = !c.shift;
            return m;
          };
          let f;
          if (c.order === 'down') {
            addMove(mvRot(St, c.A, ctx));
            f = toFork(c.A);
            if (St.Y > 1e-9) St = { ...St, forkLen: forkReach(St.W, c.A, T, P) };
            if (Math.abs(f.zs - St.Z) > 0.01) addMove(dm(f.zs));
            St = { ...St, forkLen: forkReach(St.W, St.A, T, P) };
            addMove(mvLift(St, P.lift, ctx));
          } else {
            f = toFork(St.A);
            if (Math.abs(f.zs - St.Z) > 0.01) addMove(dm(f.zs));
            St = { ...St, forkLen: forkReach(St.W, St.A, T, P) };
            addMove(mvLift(St, P.lift, ctx));
            addMove(mvRot(St, c.A, ctx));
          }
          const [bm, rm] = mvBend(St, { s: c.s, zcmd: zcB, theta: th, sb: sbv, lost: lostB }, ctx);
          if (P.dwell > 0) bm.dwell = P.dwell;
          addMove(bm);
          addMove(rm);
          if (!up) addMove(mvLift(St, stayLow ? yLow : 0, ctx));
          return { seq, end: St, psi: f.psi, zc: zcB, lost: lostB };
        };
        const choose = function* (S, up) {
          let pick = null;
          for (let ci = 0; ci < cands.length && ci < 24; ci++) {
            const c = cands[ci],
              { seq, end, psi, zc: zcB, lost: lostB } = build(c, S, up),
              rs = [];
            let min = Infinity,
              hitAt = -1;
            for (let k = 0; k < seq.length; k++) {
              const r = simMove(seq[k], ctx, ci < cands.length - 1);
              rs.push(r);
              min = Math.min(min, r.min);
              if (r.hit) {
                hitAt = k;
                break;
              }
            }
            const cand = {
              c,
              seq,
              rs,
              min,
              end,
              psi,
              zc: zcB,
              lost: lostB,
              hit: hitAt >= 0,
              hitAt,
            };
            if (
              !pick ||
              (!cand.hit && pick.hit) ||
              (cand.hit &&
                pick.hit &&
                (cand.hitAt > pick.hitAt || (cand.hitAt === pick.hitAt && cand.min > pick.min))) ||
              (!cand.hit && !pick.hit && cand.min > pick.min && pick.min < P.margin)
            )
              pick = cand;
            if (!cand.hit && min >= P.margin) break;
            if (ci % 2 === 1) yield { progress: p0 + (pw * (i - 1)) / (nb + 1) };
          }
          return pick;
        };
        let pick = yield* choose(S, stayUp);
        /* pins kept up didn't work out: lower them after the feed and do this step the plain way */
        if (pick && pick.hit && (S.Y > 1e-9 || stayUp)) {
          let S2 = S;
          const ex = [];
          if (S.Y > 1e-9) {
            const ld = mvLift(S, yLow, ctx);
            ex.push([ld, simMove(ld, ctx)]);
            S2 = { ...ld.end, forkLen: 0 };
          }
          const p2 = yield* choose(S2, false);
          if (p2 && (!p2.hit || p2.hitAt >= pick.hitAt)) {
            pick = p2;
            pre.push(...ex);
            S = S2;
          }
        }
        if (!pick) {
          carry.forEach(([m, r]) => push(m, r, i - 1));
          carry = [];
          pre.forEach(([m, r]) => push(m, r, i));
          bend.errors.push(`${nm}: no head angle within ±${P.rotLimit}°.`);
          out.bends.push(bend);
          out.errors.push(...bend.errors.map((msg) => ({ bend: i, msg })));
          continue;
        }
        if (pick.rs.length < pick.seq.length || pick.rs.some((r) => r.partial)) {
          pick.rs = pick.seq.map((m) => simMove(m, ctx));
          pick.min = Math.min(...pick.rs.map((r) => r.min));
        }
        /* moves between bends run as coordinated moves where the simulation shows they clear as well as one after the other:
         feed + head turn + disc, and pins down/up overlapping the feed and disc. Bending and release stay on their own. */
        if (P.combine !== false) {
          const L0 = [...carry, ...pre, ...pick.seq.map((m, k) => [m, pick.rs[k]])],
            OUT = [];
          let a = 0;
          carry = [];
          const ok = (m) =>
            m.kind === 'feed' || m.kind === 'rot' || m.kind === 'disc' || m.kind === 'lift';
          while (a < L0.length) {
            if (!ok(L0[a][0])) {
              OUT.push(L0[a]);
              a++;
              continue;
            }
            let best = null,
              b = a + 1;
            while (b < L0.length && ok(L0[b][0]) && b - a < 4) {
              const grp = L0.slice(a, b + 1),
                last = grp[grp.length - 1][0].end,
                tg = { X: last.X, Y: last.Y, Z: last.Z, A: last.A };
              if (
                grp.filter(
                  (x) =>
                    x[0].kind === 'lift' ||
                    (x[0].also && x[0].also.Y && x[0].also.Y[0] !== x[0].also.Y[1]),
                ).length > 1
              )
                break;
              const mm = mvMulti(grp[0][0].start, tg, ctx),
                sep = Math.min(...grp.map((x) => x[1].min)),
                dSep = grp.reduce((s2, x) => s2 + moveDur(x[0]), 0);
              if (moveDur(mm) >= dSep - 1e-6) {
                b++;
                continue;
              }
              const mr = simMove(mm, ctx);
              if (mr.hit || mr.min < Math.min(sep, P.margin) - 1e-6) break;
              const ds = grp
                .map((x) => x[0])
                .filter((m) => m.kind === 'disc')
                .pop();
              if (ds) Object.assign(mm, { shift: ds.shift, fork: ds.fork });
              mm.end = { ...mm.end, ...last, W: mm.end.W };
              best = { n: b - a + 1, mm, mr };
              b++;
            }
            if (best) {
              OUT.push([best.mm, best.mr]);
              a += best.n;
            } else {
              OUT.push(L0[a]);
              a++;
            }
          }
          /* moves after the release wait for the next bend, so pins down can overlap its feed */
          let e = OUT.length;
          while (e > 0 && ok(OUT[e - 1][0])) e--;
          carry = OUT.slice(e);
          pre.length = 0;
          OUT.slice(0, e).forEach((x) => pre.push(x));
          pick.seq = [];
          pick.rs = [];
        } else if (carry.length) {
          pre.unshift(...carry);
          carry = [];
        }
        pre.forEach(([m, r]) => push(m, r, i));
        Object.assign(bend, {
          key: firstStep ? ckey(pick.c) : null,
          s: pick.c.s,
          A: pick.c.A,
          shift: pick.c.shift || !!st,
          order: pick.c.order,
          psi: pick.psi,
          zcmd: pick.zc,
          lost: pick.lost,
          min: Math.min(pick.min, ...pre.map((x) => x[1].min)),
        });
        pick.seq.forEach((m, k) => push(m, pick.rs[k], i));
        S = { ...pick.end, forkLen: pick.end.Y > 1e-9 ? pick.end.forkLen : 0, bend: null };
        prevBend = bend;
        const zmax = Math.max(
          0,
          ...[...pre.map((x) => x[0]), ...pick.seq].map((m) =>
            Math.max(...moveRange(m).Z.map(Math.abs)),
          ),
        );
        if (zmax > Math.min(-P.zMin, P.zMax) + 1e-6)
          bend.errors.push(`${nm}: the disc would go to ${fx(zmax, 1)}°, past its travel.`);
        out.bends.push(bend);
        out.errors.push(...bend.errors.map((msg) => ({ bend: i, msg })));
        if (opt.stopAtHit && pick.hit) {
          carry.forEach(([m, r]) => push(m, r, i));
          carry = [];
          out.cut = true;
          break;
        }
      }
      carry.forEach(([m, r]) => push(m, r, nb));
      carry = [];
      yield { progress: p0 + (pw * nb) / (nb + 1) };
      /* tail */
      if (!out.cut) {
        if (S.Y > 1e-9) {
          const ld = mvLift(S, 0, ctx);
          push(ld, simMove(ld, ctx), nb + 1);
          S = { ...ld.end, forkLen: 0 };
        }
        const Xt = G.U + (+P.cutAllow || 0);
        let done = false;
        if (Math.abs(S.Z) > 0.01 && P.combine !== false) {
          const mm = mvMulti(S, { X: Xt, Z: 0 }, ctx);
          mm.tail = true;
          const mr = simMove(mm, ctx);
          if (!mr.hit) {
            push(mm, mr, nb + 1);
            S = mm.end;
            done = true;
          }
        }
        if (!done) {
          const tm = mvFeed(S, Xt, ctx);
          tm.tail = true;
          const tr = simMove(tm, ctx);
          push(tm, tr, nb + 1);
          S = tm.end;
          if (Math.abs(S.Z) > 0.01) {
            const dz = mvDisc(S, 0, ctx);
            dz.tail = true;
            push(dz, simMove(dz, ctx), nb + 1);
            S = dz.end;
          }
        }
      }
      out.moves.forEach((m, k) => {
        const r = m.res,
          nm = r.prim ? S_lc(r.prim.n) : 'machine';
        if (r.min < 0) {
          out.coll++;
          out.warnings.push({
            move: k,
            bend: m.bend,
            lvl: 'err',
            msg: `${moveName(m, out)}: the wire hits the ${nm}.`,
          });
        } else if (r.min < P.margin) {
          out.warn++;
          out.warnings.push({
            move: k,
            bend: m.bend,
            lvl: 'warn',
            msg: `${moveName(m, out)}: only ${fx(r.min)} mm between the wire and the ${nm}.`,
          });
        }
        if (r.capped) {
          out.warn++;
          out.warnings.push({
            move: k,
            bend: m.bend,
            lvl: 'warn',
            msg: `${moveName(m, out)}: the collision check stopped after ${r.n} samples and did not check the end of this move. Watch it on the first part.`,
          });
        }
      });
      /* shape check: the simulated wire against the drawing, placed where it should hang */
      if (out.cut) {
        out.shapeDev = 0;
        out.final = S;
        out.map = (q) => q;
        out.time = out.moves.reduce((a, m) => a + moveDur(m), 0);
        return { rho, out, coll: out.coll, warn: out.warn, minC: out.minC };
      }
      const map = designToMachine(G, Pts, rho),
        mp = materialPoints(G, Pts);
      let dev = 0;
      const Xe = S.X,
        off = [Xe - G.U, 0, 0];
      for (const q of mp) {
        const sim = pointAtLam(S.W, Xe + T.rn - q.u),
          exp = add(map(q.p), off);
        dev = Math.max(dev, len(sub(sim, exp)));
      }
      out.shapeDev = dev;
      out.final = S;
      out.map = (q) => add(map(q), off);
      out.time = out.moves.reduce((a, m) => a + moveDur(m), 0);
      return { rho, out, coll: out.coll, warn: out.warn, minC: out.minC };
    }
  }
  function plan(part, P, opt) {
    const g = planGen(part, P, opt);
    let r;
    do {
      r = g.next();
    } while (!r.done);
    return r.value;
  }
  function moveName(m, R) {
    const b = R && R.bends ? (R.bends.find((x) => x.i === m.bend) || {}).dn || m.bend : m.bend;
    if (m.multi) {
      const a = m.also || {},
        t = [];
      if (a.Y && Math.abs(a.Y[1] - a.Y[0]) > 1e-6 && a.Y[1] < a.Y[0]) t.push('pins down');
      if (Math.abs(m.to - m.from) > 1e-6) t.push('feed');
      if (a.A && Math.abs(a.A[1] - a.A[0]) > 1e-6) t.push('head rotation');
      if (a.Z && Math.abs(a.Z[1] - a.Z[0]) > 1e-6)
        t.push(m.tail && a.Z[1] === 0 ? 'disc back to 0' : 'disc to the wire');
      if (a.Y && a.Y[1] > a.Y[0] + 1e-6) t.push('pins up');
      return m.tail
        ? 'Tail feed' + (t.length > 1 ? ' + ' + t.slice(1).join(' + ') : '')
        : `Bend ${b}, ${t.join(' + ')}`;
    }
    if (m.tail && m.kind === 'disc') return 'End, disc back to 0';
    if (m.tail && m.kind === 'lift') return 'End, pins down';
    const k = {
      feed: 'feed',
      rot: 'head rotation',
      lift: m.to > m.from ? 'pins up' : 'pins down',
      disc: m.to === 0 ? 'disc back to 0' : m.shift ? 'pin shift' : 'disc to the wire',
      bend: 'bending',
      release: 'release',
    }[m.kind];
    return m.tail ? (m.kind === 'feed' ? 'Tail feed' : `End, ${k}`) : `Bend ${b}, ${k}`;
  }
  function fx(v, d = 2) {
    if (!isFinite(v)) return '—';
    let s = (+v).toFixed(d);
    if (s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, '');
    return s === '-0' ? '0' : s;
  }

  /* ---------------- G-code ---------------- */
  /* G-code is plain ASCII: bytes above 0x7F are real-time commands in GRBL 1.1 (0x92 = feed override -10 %),
   so a UTF-8 character in a comment could change the feed if another sender streams the file. */
  const ascii = (t) =>
    String(t)
      .replace(/Ø/g, 'D')
      .replace(/°/g, ' deg')
      .replace(/[−–—]/g, '-')
      .replace(/×/g, 'x')
      .replace(/[“”]/g, '"')
      .replace(/[‘’]/g, "'")
      .replace(/[^\x20-\x7e]/g, '?');
  function gcode(R, opt = {}) {
    const P = R.P,
      T = R.T,
      L = [],
      f3 = (v) => {
        const t = (+v).toFixed(3).replace(/\.?0+$/, '');
        return t === '' || t === '-0' ? '0' : t;
      };
    const stamp = opt.date || new Date().toISOString().slice(0, 16).replace('T', ' ');
    R.lineOf = [];
    R.prompts = [];
    const prompt = (txt) => {
      R.prompts.push({ line: L.length, text: txt });
      L.push(`M0 (${ascii(txt).replace(/[()]/g, '')})`);
    };
    L.push(`; ${R.part.name || 'Wire part'}  (Wire Bender v2, generated ${stamp})`);
    L.push(
      `; Wire D${fx(R.part.wireD)} mm ${R.part.material || ''} | tooling set ${T.set || '?'} (pin head D${fx(T.head, 1)}, $100 ${T.s100 || '?'}) | nozzle bore ${fx(T.bore)} mm, exit R ${fx(T.rn)} | bend R ${fx(T.Rc)} (centreline)`,
    );
    L.push(
      `; Springback ${fx(T.sb.k)} % + ${fx(T.sb.c)} deg (${T.sb.src}) | lost motion ${fx(T.lost)} deg | developed length ${fx(R.U, 1)} mm`,
    );
    if (R.stepNote)
      L.push(
        `; Step bending: ${R.stepNote.bends} curve${R.stepNote.bends > 1 ? 's' : ''} as ${R.stepNote.steps} small bends, within ${fx(R.stepNote.dev, 2)} mm of the drawn arcs`,
      );
    L.push(
      `; Simulated: ${R.coll ? R.coll + ' collision(s)' : 'no collisions'}, closest ${fx(R.minC)} mm${R.minAt != null && R.moves[R.minAt] && R.moves[R.minAt].res.prim ? ' (' + R.moves[R.minAt].res.prim.n + ')' : ''}; shape within ${R.shapeDev < 0.01 ? '0.01' : fx(R.shapeDev, 3)} mm of the design`,
    );
    L.push(
      '; Before running: home ($H) and check G54: Z0 = pins straddle the wire, A0 = bend plane horizontal.',
    );
    L.push('; X counts the wire fed from the tip at the nozzle exit (G92 X0 below).');
    /* resume: start at the first move of design bend opt.from, with X set to where the wire really is */
    let k0 = 0;
    const resume = opt.from >= 1;
    if (resume) {
      k0 = R.moves.findIndex((m) => {
        const b = R.bends.find((x) => x.i === m.bend);
        return b ? b.dn >= opt.from : m.tail;
      });
      if (k0 < 0) k0 = R.moves.length;
    }
    if (resume) {
      const st = R.moves[k0] ? R.moves[k0].start : R.final || R.moves[R.moves.length - 1].end,
        x = isFinite(opt.x) ? opt.x : st.X;
      L.push(
        `; RESUME at bend ${opt.from}: the wire is assumed ${isFinite(opt.x) ? 'where the machine last reported it' : opt.from > 1 ? 'not moved since bend ' + (opt.from - 1) + ' finished' : 'at the nozzle tip'} (X ${fx(x, 3)})`,
      );
      L.push('G21 G90 G94');
      L.push(`G92 X${f3(x)}`);
      L.push(`G1 Y${f3(st.Y)} F${P.liftF}`);
      L.push(`G1 Z${f3(st.Z)} F${P.discF}`);
      L.push(`G1 A${f3(st.A)} F${P.rotF}`);
      if (P.prompts)
        prompt(
          `Resuming at bend ${opt.from}. The part made so far must still be in the machine, untouched. Y, Z and A must still know their position (no homing with the part in). Then press Resume.`,
        );
    } else {
      L.push('G21 G90 G94');
      L.push('G92 X0');
      L.push(`G1 Y0 F${P.liftF}`);
      L.push(`G1 Z0 F${P.discF}`);
      L.push(`G1 A0 F${P.rotF}`);
      if (P.prompts)
        prompt(
          `Fit tooling set ${T.set || '?'} (pins, rolls, guides) and the ${fx(T.bore)} x ${T.bushOD} nozzle bushing. Load D${fx(R.part.wireD)} mm ${R.part.material || ''} wire with the tip flush with the nozzle. Then press Resume.`,
        );
    }
    if (P.lidMode === 2) prompt('Close the lid of the machine. Then press Resume.');
    const cur = resume && R.moves[k0] ? { ...R.moves[k0].start } : { X: 0, Y: 0, Z: 0, A: 0 };
    let lastB = -1;
    const nb = R.nDesign || R.bends.length;
    R.moves.forEach((m, k) => {
      R.lineOf[k] = -1;
      if (k < k0) return;
      if (m.bend !== lastB) {
        lastB = m.bend;
        const b = R.bends.find((x) => x.i === m.bend);
        if (b && b.step) {
          if (b.step.k === 1)
            L.push(
              `; --- Bend ${b.dn} of ${nb} (point ${b.pt}): R ${fx(b.step.R, 1)} curve, ${fx(b.step.deg, 1)} deg as ${b.step.N} steps of ${fx(b.theta, 2)} deg, plane A ${fx(b.A, 2)} deg, ${b.s < 0 ? '-' : '+'} side`,
            );
          L.push(
            `; step ${b.step.k}/${b.step.N}: disc ${fx(b.zcmd, 2)} deg (springback ${fx(b.sb, 2)} + contact ${fx(b.lost, 2)}${b.corr ? ` + correction ${fx(b.corr, 2)}` : ''})`,
          );
        } else if (b)
          L.push(
            `; --- Bend ${b.dn} of ${nb} (point ${b.pt}): ${b.s < 0 ? '-' : '+'}${fx(b.theta, 2)} deg (disc ${fx(b.zcmd, 2)} deg incl. springback ${fx(b.sb, 2)} + lost motion ${fx(b.lost != null ? b.lost : T.lost, 2)}${b.corr ? ` + correction ${fx(b.corr, 2)}` : ''}), plane A ${fx(b.A, 2)} deg${b.shift ? ', pin shift' : ''}`,
          );
        else L.push('; --- Tail: feed out, then cut at the nozzle');
      }
      if (m.multi) {
        const ax = [
          ['X', m.to],
          ['Y', m.also.Y ? m.also.Y[1] : cur.Y],
          ['Z', m.also.Z[1]],
          ['A', m.also.A[1]],
        ].filter(([a, v]) => Math.abs(v - cur[a]) >= 5e-4);
        if (!ax.length) return;
        /* GRBL feeds the vector over all axes in mixed units: F = vector length / time of the slowest axis */
        const Lv = Math.hypot(...ax.map(([a, v]) => v - cur[a])),
          Fv = Math.max(1, Math.round((Lv / Math.max(1e-6, m.dur)) * 60));
        const words = ax.map(([a, v]) => a + f3(v)).join(' ');
        R.lineOf[k] = L.length;
        L.push(
          `G1 ${words} F${Fv}${' '.repeat(Math.max(1, 14 - words.length))}; ${S_lc(moveName(m, R).replace(/^Bend \d+, /, ''))}`,
        );
        ax.forEach(([a, v]) => (cur[a] = v));
        return;
      }
      if (Math.abs(m.to - cur[m.ax]) < 5e-4) return;
      const cm = {
        feed: 'feed',
        rot: 'turn head',
        lift: m.to > m.from ? 'pins up' : 'pins down',
        disc:
          m.to === 0
            ? 'disc to 0'
            : (m.shift ? 'pin shift' : 'disc to the wire') +
              (cur.Y < 5e-4 ? ' (pins are down)' : ''),
        bend: 'bend',
        release: 'release',
      }[m.kind];
      R.lineOf[k] = L.length;
      L.push(
        `G1 ${m.ax}${f3(m.to)} F${m.F}${' '.repeat(Math.max(1, 14 - f3(m.to).length))}; ${cm}`,
      );
      cur[m.ax] = m.to;
      if (m.kind === 'bend' && m.dwell > 0)
        L.push(`G4 P${Math.round(m.dwell)}${' '.repeat(10)}; dwell, ms on Rabbit GRBL`);
    });
    /* wire cutter on an output (M8 = coolant flood pin, M7 = mist, M3 = spindle enable on the Rabbit board): on, wait, off */
    if (P.cutMode === 1) {
      const on = Math.round(P.cutOn),
        off = Math.round(P.cutOff);
      L.push(`M${on}${' '.repeat(12)}; cutter on`);
      L.push(`G4 P${Math.max(0, Math.round(P.cutDwell))}${' '.repeat(8)}; wait for the cut (ms)`);
      L.push(`M${off}${' '.repeat(12)}; cutter off`);
      if (P.cutPause) prompt('The part is cut. Take it out. Then press Resume to finish.');
    } else if (P.cutPause)
      prompt('Cut the part off at the nozzle and take it out. Then press Resume to finish.');
    L.push('G92.1');
    L.push('M30');
    return L.map(ascii).join('\n') + '\n';
  }

  /* a plain summary of a plan (no functions), for workers and searches: counts, first contact and where along the wire */
  function summarize(Q) {
    const hit = Q.moves.find((m) => m.res.hit),
      hb = hit ? Q.bends.find((b) => b.i === hit.bend) : null,
      mn = Q.moves[Q.minAt];
    const dev = (m) => {
      try {
        if (!m.res.p) return null;
        const st = m.at ? m.at(m.res.t) : m.end,
          W = st.W,
          p = m.res.p;
        let bl = 0,
          bd = Infinity;
        for (let i = 0; i < W.p.length - 1; i++) {
          const a = W.p[i],
            b = W.p[i + 1],
            u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]],
            l2 = u[0] ** 2 + u[1] ** 2 + u[2] ** 2;
          let t = l2
            ? ((p[0] - a[0]) * u[0] + (p[1] - a[1]) * u[1] + (p[2] - a[2]) * u[2]) / l2
            : 0;
          t = Math.max(0, Math.min(1, t));
          const d = Math.hypot(
            a[0] + u[0] * t - p[0],
            a[1] + u[1] * t - p[1],
            a[2] + u[2] * t - p[2],
          );
          if (d < bd) {
            bd = d;
            bl = W.lam[i] + (W.lam[i + 1] - W.lam[i]) * t;
          }
        }
        return W.lam[W.lam.length - 1] - bl;
      } catch (e) {
        return null;
      }
    };
    const e0 = Q.errors.find((x) => x.bend != null),
      eb = e0 ? Q.bends.find((q) => q.i === e0.bend) : null;
    return {
      force: Q.force || null,
      search: Q.search || null,
      optNotes: (Q.notes || []).filter((n) => n.opt || (n.tol && Q.force)),
      why: Object.fromEntries(Q.bends.filter((b) => b.why).map((b) => [b.i, b.why])),
      coll: Q.coll || 0,
      warn: Q.warn || 0,
      minC: Q.minC,
      time: Q.time || 0,
      margin: Q.P ? Q.P.margin : null,
      rev: !!Q.rev,
      rho: Q.rho,
      cut: !!Q.cut,
      errors: Q.errors.map((e) => e.msg || String(e)),
      minPrim: mn && mn.res.prim ? S_lc(mn.res.prim.n) : '',
      bends: Q.bends.map((b) => ({ i: b.i, pt: b.pt, dn: b.dn, s: b.s })),
      hitDn: hb ? hb.dn : null,
      errAt: eb ? { pt: eb.pt, dn: eb.dn } : null,
      hit: hit
        ? {
            pt: hb ? hb.pt : null,
            dn: hb ? hb.dn : null,
            step: hb && hb.step ? hb.step.k : null,
            prim: hit.res.prim ? S_lc(hit.res.prim.n) : 'machine',
            tool: !!(hit.res.prim && (hit.res.prim.pin || hit.res.prim.g === 'disc')),
            kind: hit.kind,
            move: moveName(hit, Q),
            dev: dev(hit),
          }
        : null,
    };
  }

  /* ---------------- design insight: where on the part the machine comes close ---------------- */
  /* Every wire segment's distance to every machine shape within CAPI mm (the same exemptions as clearance()). */
  const CAPI = 30;
  function segClear(S, ctx) {
    const { M, P, T } = ctx,
      W = S.W,
      pts = W.p,
      lam = W.lam,
      n = pts.length,
      wr = T.wr,
      out = new Array(Math.max(0, n - 1));
    const dieZone = S.arcEnd != null ? S.arcEnd + T.rn + T.bushOD / 2 + 2 : T.rn + 1,
      pinsUp = S.Y > 0.01;
    scratch(n);
    const q = scrQ;
    for (const { g, cls } of flatModel(M).groups) {
      if (!cls.length) continue;
      wireToGroup(pts, g, S, P);
      for (let i = 0; i < n - 1; i++) {
        const a = pts[i],
          b = pts[i + 1];
        if ((onAx(a) && onAx(b)) || (lam[i + 1] <= T.rn + 0.5 && lam[i] <= T.rn + 0.5)) continue;
        const j = 3 * i,
          ax = q[j],
          ay = q[j + 1],
          az = q[j + 2],
          bx = q[j + 3],
          by = q[j + 4],
          bz = q[j + 5],
          sx0 = Math.min(ax, bx),
          sy0 = Math.min(ay, by),
          sz0 = Math.min(az, bz),
          sx1 = Math.max(ax, bx),
          sy1 = Math.max(ay, by),
          sz1 = Math.max(az, bz);
        for (const cl of cls) {
          if (boxGap(sx0, sy0, sz0, sx1, sy1, sz1, cl) - wr > CAPI) continue;
          for (const pr of cl.prims) {
            if (pr.table) continue;
            if (pr.die && Math.min(lam[i], lam[i + 1]) <= dieZone) continue;
            const lb = boxGap(sx0, sy0, sz0, sx1, sy1, sz1, pr);
            if (lb - wr > CAPI) continue;
            const c = segDist(ax, ay, az, bx, by, bz, pr) - wr,
              t = segT;
            if (
              pr.pin &&
              pinsUp &&
              Math.min(lam[i], lam[i + 1]) < S.forkLen - 1e-6 &&
              (S.bend || c > -0.1)
            )
              continue;
            /* the pins, disc and bushing touch the wire by design: they only count when they cut into it */
            if (pr.gen && c >= 0) continue;
            if (!out[i] || c < out[i].c) out[i] = { c, prim: pr.src, p: axpy(a, sub(b, a), t) };
          }
        }
      }
    }
    return out;
  }
  /* intervals of material length u (from the tip) that belong to each straight ('s'+i: design segment i to i+1) or bend ('p'+i) */
  function insightKeys(R) {
    const G = R.G,
      Pts = R.Pts,
      idx = Pts.idx,
      n = Pts.length,
      iv = [];
    for (let j = 0; j < n - 1; j++) {
      const u0 = j === 0 ? 0 : G.e[j],
        u1 = j + 1 === n - 1 ? G.U : G.b[j + 1],
        a = idx[j],
        b = idx[j + 1],
        keys = [];
      if (a !== b) {
        for (let k = Math.min(a, b); k < Math.max(a, b); k++) keys.push('s' + k);
      } else keys.push('p' + a);
      iv.push({ u0, u1, keys });
    }
    for (let i = 1; i < n - 1; i++) iv.push({ u0: G.b[i], u1: G.e[i], keys: ['p' + idx[i]] });
    return (u) => {
      for (const v of iv) if (u >= v.u0 - 1e-6 && u <= v.u1 + 1e-6) return v.keys;
      return null;
    };
  }
  function whereOf(p, S) {
    const h = toGroup(p, 'head', S, null);
    return h[2] < -6 ? 'below' : p[0] < -8 ? 'behind' : Math.abs(h[1]) > 40 ? 'side' : 'front';
  }
  function insight(R) {
    if (!R || !R.G || !R.Pts || !R.moves || !R.moves.length) return null;
    const ctx = { P: R.P, T: R.T, M: R.M },
      keyAt = insightKeys(R),
      out = {};
    R.moves.forEach((m, mi) => {
      const r = m.res;
      if (!r || !(r.min < CAPI)) return;
      const ts = [[r.t, r.min]];
      for (const [t, c] of r.samples || []) if (c < CAPI) ts.push([t, c]);
      ts.sort((a, b) => a[1] - b[1]);
      const pick = [];
      for (const x of ts) {
        if (pick.length >= 6) break;
        if (!pick.some((y) => Math.abs(y - x[0]) < 0.04)) pick.push(x[0]);
      }
      for (const t of pick) {
        let S;
        try {
          S = m.at(t);
        } catch (e) {
          continue;
        }
        const sc = segClear(S, ctx),
          lm = lamMax(S.W);
        for (let i = 0; i < sc.length; i++) {
          const x = sc[i];
          if (!x) continue;
          const u = lm - (S.W.lam[i] + S.W.lam[i + 1]) / 2,
            ks = keyAt(u);
          if (!ks) continue;
          for (const k of ks) {
            const o = out[k];
            if (!o || x.c < o.c)
              out[k] = {
                c: +x.c.toFixed(2),
                prim: S_lc(x.prim.n),
                mi,
                t: +t.toFixed(4),
                what: moveName(m, R),
                kind: m.multi ? 'multi' : m.kind,
                tail: !!m.tail,
                bend:
                  m.bend != null && R.bends
                    ? (R.bends.find((b) => b.i === m.bend) || {}).dn || null
                    : null,
                where: whereOf(x.p, S),
              };
          }
        }
      }
    });
    return out;
  }
  const API = {
    toGroup,
    insight,
    setBuiltinModel,
    summarize,
    moveDur,
    moveRange,
    lc: S_lc,
    ascii,
    MATPROP,
    strength,
    calKey,
    fitSpringback,
    stepPlan,
    planGen,
    moveName,
    sbConf,
    tolPredict,
    calPlan,
    nestRods,
    rodSim,
    MATERIALS,
    DEFAULT_MODEL,
    cleanProfile,
    cleanModel,
    tooling,
    buildModel,
    plan,
    gcode,
    clearance,
    fx,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.WBSim = API;
})(typeof window !== 'undefined' ? window : globalThis);
