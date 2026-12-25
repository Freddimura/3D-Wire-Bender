/* Wire Bender: CAM planner and full bending simulation (no DOM, also runs in Node for tests).
   Machine frame: +X = feed direction, nozzle exit face at X = 0, wire on the X axis,
   Z = bend axis at A = 0 (A0 = bend plane horizontal). Head parts turn with A about X;
   the lift group moves with Y (v5: tilts about the lift pivot, see liftPose); the disc group also turns with Z.
   Units: mm and degrees. */
(function (root) {
  'use strict';
  /* the sections split out of this file (see the module map in CLAUDE.md); they load before it */
  const load = typeof require !== 'undefined' ? require : null;
  const { clamp, DEG } = root.WBSimVector || load('./sim-vector.js');
  const { nestRods, rodSim } = root.WBSimNest || load('./sim-nest.js');
  const { tolPredict } = root.WBSimAccuracy || load('./sim-accuracy.js');
  const { CAPI, clearance, segClear, toGroup, setQuick } =
    root.WBSimDistance || load('./sim-distance.js');
  const {
    bentW,
    discFor,
    feedW,
    forkOn,
    forkReach,
    lamMax,
    legAngle,
    liftArm,
    liftPose,
    liftToHead,
    headToLift,
  } = root.WBSimKinematics || load('./sim-kinematics.js');
  const { stepPlan } = root.WBSimPart || load('./sim-part.js');
  const { fx } = root.WBSimNotes || load('./sim-notes.js');
  const { connect: connectPlanner, planGen, clearPrefix } = root.WBSimPlan || load('./sim-plan.js');

  /* ---------------- tooling ---------------- */
  /* CAD v2.8 tooling sets: pins (head Ø), nozzle bushing, guides, V-groove feed rolls and the measuring wheel change together.
   s100 = feed steps/mm at [d_min, d_max] of the set (the wire sits deeper in the V when thinner), from the v5 rolls
   FD-02A (T5, flipped T4) and FD-02B (T2 and T3, flipped T1); tests/sim-feed-steps.test.js has the groove radii. Bend limits are
   computed from the geometry (no CAD check of the v2.8 heads yet). */
  const PIN_SETS = [
    { id: 'T1', range: [0.5, 1.0], head: 14, s100: [61.88, 61.35] },
    { id: 'T2', range: [1.25, 2.0], head: 13, s100: [64.01, 63.17] },
    { id: 'T3', range: [2.25, 3.0], head: 12, s100: [62.89, 62.08] },
    { id: 'T4', range: [3.25, 4.0], head: 11, s100: [65.01, 64.14] },
    { id: 'T5', range: [4.25, 5.0], head: 10, s100: [67.13, 66.2] },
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
    /* v5 head: the pin lift tilts the arm about an axis parallel to Y through this point (0 = straight lift) */
    liftPivotX: -185,
    liftPivotZ: -45,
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
    rotLimit: 180,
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
  /* The machine's hardware travel (CAD v5). Soft and hard limits are off ($20=0, $21=0, the $13x only bound the
     homing seek), so the profile is the only bound on Y, Z and A: Settings may tighten it, never widen it. A new
     head with more travel is a code change. */
  const HW_TRAVEL = Object.freeze({ zMax: 155, rotLimit: 180, lift: 10 });
  /**
   * Keep the profile's travel inside the hardware: disc ±zMax, head ±rotLimit (the cable sweep), pin lift 0 to
   * lift, and a clearance margin of 0 or more. Changes p; returns what it changed, in words.
   * @param {any} p
   * @returns {string[]}
   */
  function clampTravel(p) {
    const notes = [];
    const fit = (k, lo, hi, what) => {
      const v = +p[k];
      const c = Math.min(hi, Math.max(lo, isFinite(v) ? v : PDEF[k]));
      if (c !== v) notes.push(what(c));
      p[k] = c;
    };
    fit('zMax', 0, HW_TRAVEL.zMax, (c) => `Disc travel is at most +${c}° (the machine's travel)`);
    fit('zMin', -HW_TRAVEL.zMax, 0, (c) => `Disc travel is at most ${c}° (the machine's travel)`);
    fit(
      'rotLimit',
      0,
      HW_TRAVEL.rotLimit,
      (c) => `Head rotation is at most ±${c}° (the cable sweep)`,
    );
    fit(
      'lift',
      0,
      HW_TRAVEL.lift,
      (c) => `Pin lift travel is at most ${c} mm (the machine's travel)`,
    );
    fit('margin', 0, Infinity, () => 'The clearance margin cannot be below 0 mm');
    return notes;
  }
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
  const MODEL_CACHE = new Map(),
    MODEL_CACHE_MAX = 16;
  function setBuiltinModel(m) {
    MODEL_GEN++;
    MODEL_CACHE.clear();
    try {
      clearPrefix();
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
    clampTravel(p);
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
          y = legAngle(disc, g, P) - meas;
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
      const pred = (legAngle(q[0], T, P) - cc) / (1 + k),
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
      disc: out.map((x) => +discFor(x.angle + (x.angle * T.sb.k) / 100 + T.sb.c, T, P).toFixed(1)),
    };
  }

  /* least-squares fit of springback = k% * bend + c from [discAngle, measuredBend] pairs. leg: the leg angle a disc
   command gives before springback (legAngle with the tooling); a number is the older constant lost motion. */
  function fitSpringback(pairs, leg, batch) {
    const toLeg = typeof leg === 'function' ? leg : (/** @type {number} */ d) => d - (+leg || 0),
      ok = pairs.filter((q) => q[1] > 0 && q[0] > 0),
      W = sbWeights(ok, batch),
      pts = ok.map((q) => [q[1], toLeg(q[0]) - q[1]]);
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
    /** @type {ReturnType<typeof springback> & {rodF?: number}} */
    let sb = springback(P, material, wireD, g);
    if (P.rod && P.rod.key === calKey(material, wireD) && isFinite(P.rod.f))
      sb = { ...sb, k: sb.k * P.rod.f, c: sb.c * P.rod.f, rodF: P.rod.f };
    const maxCmd = P.allowShift ? g.shift : g.direct;

    const mp = matProps(P, material),
      T = /** @type {any} */ ({
        ...g,
        sb,
        mp,
        force: force(P, mp, wireD, g),
        maxDesign: Math.max(0, (legAngle(maxCmd, g, P) - sb.c) / (1 + sb.k / 100)),
      });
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
  /* Cache built collision models by their geometric inputs so flatModel(M) and primR() hit across plans. */
  const CUSTOM_MODEL_IDS = new WeakMap();
  let customModelSeq = 0;
  function modelCacheKey(P, T) {
    let baseId = 'd';
    if (P.model && P.model.length) {
      let cid = CUSTOM_MODEL_IDS.get(P.model);
      if (!cid) {
        cid = ++customModelSeq;
        CUSTOM_MODEL_IDS.set(P.model, cid);
      }
      baseId = 'c' + cid;
    } else if (!P.simpleModel && BUILTIN_MODEL) baseId = 'b' + MODEL_GEN;
    return `${baseId}|${P.pinR}|${P.pinAng}|${P.pinTop}|${P.lift}|${P.liftPivotX}|${P.liftPivotZ}|${P.discR}|${P.discTop}|${P.discThk}|${P.bushOut}|${P.tableZ}|${P.tableEdge}|${T.bushOD}|${T.hr}`;
  }
  function buildModel(P, T) {
    const ck = modelCacheKey(P, T),
      hit = MODEL_CACHE.get(ck);
    if (hit) return hit;
    const M = buildModel0(P, T);
    MODEL_CACHE.set(ck, M);
    if (MODEL_CACHE.size > MODEL_CACHE_MAX) MODEL_CACHE.delete(MODEL_CACHE.keys().next().value);
    return M;
  }
  function buildModel0(P, T) {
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
      Rdisc = 0,
      Klift = 1;
    const L = P.lift,
      arm = liftArm(P),
      px = P.liftPivotX || 0,
      pz = P.liftPivotZ || 0;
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
        /* a tilting arm moves a point by its distance from the pivot times the tilt (lk per mm of Y) */
        q.lk = arm
          ? Math.hypot(
              rr + Math.abs(px),
              Math.max(Math.abs(q.bmin[2] - pz), Math.abs(q.bmax[2] - pz)),
            ) / arm
          : 1;
        const up = arm ? L * q.lk : 0;
        for (const z of [q.bmin[2] - L * q.lk, q.bmax[2] + up])
          Rhead = Math.max(Rhead, Math.hypot(rr, z));
      } else {
        let dmax = 0;
        if (q.g === 'lift' && arm)
          for (let i = 0; i < 4; i++)
            dmax = Math.max(
              dmax,
              Math.hypot(
                (i & 1 ? q.bmax[0] : q.bmin[0]) - px,
                (i & 2 ? q.bmax[2] : q.bmin[2]) - pz,
              ),
            );
        if (q.g === 'lift') q.lk = arm ? dmax / arm : 1;
        const dn = q.g === 'lift' ? L * q.lk : 0,
          up = q.g === 'lift' && arm ? dn : 0;
        for (let i = 0; i < 8; i++) {
          const y = i & 1 ? q.bmax[1] : q.bmin[1],
            z = i & 2 ? q.bmax[2] + (i & 4 ? up : 0) : q.bmin[2] - (i & 4 ? dn : 0);
          Rhead = Math.max(Rhead, Math.hypot(y, z));
        }
      }
      if (q.lk > Klift) Klift = q.lk;
    }
    /* clusters move as fast as their fastest shape */
    const clusterLk = (c) => {
      c.lk = Math.max(...c.prims.map((q) => q.lk || 1));
      if (c.kids) c.kids.forEach(clusterLk);
    };
    for (const g of ['lift', 'disc']) clusters[g].forEach(clusterLk);
    return { prims: base, groups, clusters, Rhead, Rdisc, Klift };
  }

  /* ---------------- moves ---------------- */
  /* exact text for a move cache key: numbers in full (preserving -0, NaN and Infinity), without walking the
   immutable wire array through JSON.stringify on every move. Each wire W is keyed once and cached in WIRE_KEY. */
  const WIRE_KEY = new WeakMap();
  function numKey(v) {
    return v === 0 && 1 / v < 0 ? '-0' : String(v);
  }
  function wireKey(W) {
    let k = WIRE_KEY.get(W);
    if (k !== undefined) return k;
    const p = W.p,
      lam = W.lam,
      n = p.length;
    const parts = new Array(n);
    for (let i = 0; i < n; i++) {
      const q = p[i];
      parts[i] = numKey(q[0]) + ',' + numKey(q[1]) + ',' + numKey(q[2]) + ',' + numKey(lam[i]);
    }
    k = parts.join(';');
    WIRE_KEY.set(W, k);
    return k;
  }
  function stateKey(S) {
    const b = S.bend;
    return (
      numKey(S.X) +
      '|' +
      numKey(S.Y) +
      '|' +
      numKey(S.Z) +
      '|' +
      numKey(S.A) +
      '|' +
      (S.arcEnd == null ? 'n' : numKey(S.arcEnd)) +
      '|' +
      numKey(S.forkLen) +
      '|' +
      (b ? numKey(b.s) + ',' + numKey(b.al) + ',' + wireKey(b.B) : 'n') +
      '|' +
      wireKey(S.W)
    );
  }
  /* what a move was built from besides its kind: the builder's own arguments and the state its at() starts from, so
   simMove can find an earlier result of the very same move (see cachedMove). Kept beside the move, not on it, so a
   plan looks the same as before. Built lazily in cachedMove so unsimulated candidate moves pay nothing. */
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
  const pathOf = (S, d, rate) => ({
    W: S.W,
    A: S.A,
    Y: S.Y,
    Z: S.Z,
    arc: S.arcEnd,
    fork: S.forkLen,
    pushing: !!S.bend,
    dX: 0,
    dY: 0,
    dZ: 0,
    dA: 0,
    ...d,
    rate: { x: 0, a: 0, z: 0, y: 0, bend: 0, ...rate },
  });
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
      { w: () => ad, p: () => 0, path: pathOf(S, { dX: d, fork: fl }, { x: ad }) },
    );
    return keyed(m, [d, fl], S);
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
      Math.abs(d.X) + wA * ctx.M.Rhead + wZ * ctx.M.Rdisc + aY * ctx.M.Klift,
      {
        w: () => Math.abs(d.X),
        p: (pr) =>
          pr.g === 'fixed'
            ? 0
            : (pr.g === 'disc'
                ? wA * Math.min(ctx.M.Rhead, discRx(pr, L * pr.lk)) + wZ * primR(pr, 'z')
                : wA * (primR(pr, 'x') + (pr.g === 'lift' ? L * pr.lk : 0))) +
              (pr.g === 'lift' || pr.g === 'disc' ? aY * pr.lk : 0),
        /* against wire on the axis the head turn doesn't count (it turns about that axis): only the disc and the lift */
        pAx: (pr) =>
          pr.g === 'disc' ? wZ * primR(pr, 'z') + aY * pr.lk : pr.g === 'lift' ? aY * pr.lk : 0,
        path: pathOf(
          S,
          { dX: d.X, dY: d.Y, dZ: d.Z, dA: d.A, fork: 0, pushing: false },
          { x: Math.abs(d.X), a: wA, z: wZ, y: aY },
        ),
      },
    );
    return keyed(m, ['multi', d.X, d.Y, d.Z, d.A], S);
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
        path: pathOf(S, { dA: d }, { a: w }),
        staticMask: 8 /* fixed group does not move relative to the wire during head rotation */,
        p: (pr) =>
          pr.g === 'fixed'
            ? 0
            : pr.g === 'disc'
              ? w * Math.min(ctx.M.Rhead, discRx(pr, L * pr.lk))
              : w * (primR(pr, 'x') + (pr.g === 'lift' ? L * pr.lk : 0)),
      },
    );
    return keyed(m, [d], S);
  }
  function mvLift(S, Yt, ctx) {
    const d = Yt - S.Y,
      ad = Math.abs(d);
    const m = mk(
      'lift',
      S,
      { ax: 'Y', from: S.Y, to: Yt, F: ctx.P.liftF },
      (t) => ({ ...S, Y: S.Y + d * t }),
      ad * ctx.M.Klift,
      {
        w: () => 0,
        path: pathOf(S, { dY: d }, { y: ad }),
        staticMask: 12 /* head + fixed do not move relative to the wire during pin lift */,
        /* a tilting arm moves each part by its distance from the pivot over the arm length (lk) per mm of Y */
        p: (pr) => (pr.g === 'lift' || pr.g === 'disc' ? ad * pr.lk : 0),
      },
    );
    return keyed(m, [d], S);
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
      {
        w: () => 0,
        path: pathOf(S, { dZ: d }, { z: w }),
        staticMask: 14 /* lift + head + fixed do not move relative to the wire during disc turn */,
        p: (pr) => (pr.g === 'disc' ? w * primR(pr, 'z') : 0),
      },
    );
    return keyed(m, [d], S);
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
      lost = bd.lost != null ? bd.lost : T.lost,
      /* a plain bend: the leg follows the pin by the exact geometry; a step pushes on the curve (constant lost) */
      leg = bd.exact ? (z) => legAngle(z, T, ctx.P) : (z) => z - lost;
    const V = zc * DEG * (M.Rdisc + 2 * T.Rc + lm);
    const at = (t) => {
      const z = zc * t,
        al = clamp(leg(z), 0, amax);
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
    const vb = (w, z0, dz, floor) => ({
      path: {
        ...pathOf(S, { fork: fl, pushing: true }, { z: w, bend: w }),
        bend: true,
        s,
        zs,
        z0,
        dz,
        floor,
        amax,
        leg,
        contact: bd.exact ? discFor(0, T, ctx.P) : lost,
      },
      usesR: true,
      w: (l, r) => w * (2 * T.Rc + T.rn + (r != null ? Math.min(l, r) : l)),
      p: (pr) => (pr.g === 'disc' ? w * primR(pr, 'z') : 0),
    });
    let reach = 0;
    for (const q of B.p) reach = Math.max(reach, Math.hypot(q[0], q[1], q[2]));
    const Fb = swingF(ctx.P, T, Math.min(lm - T.rn, reach));
    const bk = [s, zc, bd.theta, bd.sb, lost, bd.exact ? 1 : 0];
    const m = keyed(
      mk('bend', S, { ax: 'Z', from: zs, to: zs + s * zc, F: Fb }, at, V, vb(zc * DEG, 0, zc, -Infinity)),
      bk,
      S,
    );
    /* release to the middle of the free window, the fork centred on the sprung-back leg: both pins clear it */
    const zr = bd.exact ? forkOn(bd.theta, T, ctx.P) : bd.theta;
    const at2 = (t) => {
      const z = zc + (zr - zc) * t,
        al = clamp(Math.max(bd.theta, leg(z)), 0, amax);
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
      vb(Math.abs(zc - zr) * DEG, zc, zr - zc, bd.theta),
    );
    keyed(r, ['release', s, zc, bd.theta, bd.sb, lost, bd.exact ? 1 : 0], S);
    return [m, r];
  }

  /* run one move with conservative advancement: between samples nothing can move further than the clearance found,
   so no contact is skipped (down to a 0.1 mm floor near contact). */
  /* A move's result, worked out as far as it is asked for. Whether the move keeps some clearance (clears) is usually
     settled by one quick check of the whole move; its exact closest approach, where that is and the samples take the
     step by step simulation, run only when something asks for them.
     core: the move, its context, sure (a clearance the quick check proved), tried (it can't prove this much), full (the
     simulated whole move) and first (simulated up to the first hit), shared by every plan that meets the same move. */
  const LONG = 3500; // mm: a move this long could reach the sample limit, so it is always simulated
  class Finding {
    constructor(core, stop) {
      this.core = core;
      this.stop = stop;
    }
    quick(mm) {
      const c = this.core;
      if (!(mm < c.tried && mm < 1e3 && c.m.V < LONG)) return false;
      if (Track.clears(c.m, c.ctx, mm) > 0) {
        c.sure = mm;
        return true;
      }
      c.tried = mm;
      if (Track.CLR.low < c.low) c.low = Track.CLR.low;
      return false;
    }
    /* is a sample of the simulation certain to be closer than mm? Between two samples no part moves further than the
       step rule (allowFor) lets it at the first of them, so from mm or more it can't get below what is left of it */
    under(mm) {
      const { low, ctx } = this.core,
        mg = ctx.P.margin,
        half = Math.min(mm / 2, mm - 0.1);
      let left = half;
      if (ctx.quick) left = Math.min(half, 0.1);
      else if (mm > mg) left = Math.min(Math.max(mm / 2, mg), mm - 0.1);
      return low < left - 1e-6;
    }
    /* the simulation up to the first hit (the whole move when there is none) */
    trial() {
      const c = this.core;
      if (c.first || c.full) return c.first || c.full;
      const r = simMove0(c.m, c.ctx, true);
      return r.partial ? (c.first = r) : (c.full = r);
    }
    /* the result as simulated: up to the first hit when the move was asked to stop there */
    exact() {
      const c = this.core;
      if (this.stop && (c.first || !c.full || c.full.hit)) return this.trial();
      if (!c.full) c.full = simMove0(c.m, c.ctx, false);
      return c.full;
    }
    /** @param {number} mm @returns {boolean} the wire keeps at least mm from the machine */
    clears(mm) {
      const c = this.core;
      if (c.full) return c.full.min >= mm;
      if (!c.first) {
        if (mm <= c.sure) return true;
        if (this.under(mm)) return false;
        if (this.quick(mm)) return true;
        if (this.under(mm)) return false;
      }
      return this.trial().min >= mm;
    }
    get hit() {
      const c = this.core;
      if (c.full) return c.full.hit;
      if (c.first) return true;
      if (c.sure >= 0) return false;
      if (this.under(0)) return true;
      /* whether it keeps the margin is asked next, so try that first */
      return !(this.quick(c.ctx.P.margin) || this.clears(0));
    }
    get partial() {
      return this.stop && this.hit;
    }
    get min() {
      return this.exact().min;
    }
    get prim() {
      return this.exact().prim;
    }
    get capped() {
      const c = this.core;
      return c.m.V >= LONG && !!this.exact().capped;
    }
    /* what is known, for a recorded plan: the simulated result, or null when only sure is */
    get known() {
      const c = this.core;
      return c.full || c.first ? this.exact() : null;
    }
    /* does the move come closer than mm to a part that doesn't turn with the head, there where it is closest? */
    nearFixed(mm) {
      const c = this.core;
      if (!this.capped && (this.clears(mm) || (!c.full && c.m.V < LONG && Track.clears(c.m, c.ctx, mm, 8) > 0)))
        return false;
      const { prim } = this;
      return !!prim && prim.g === 'fixed';
    }
    settle() {
      return new Result(this.exact());
    }
  }
  /* a finished result: plain data, with the same questions */
  class Result {
    constructor(r) {
      Object.assign(this, r);
    }
    clears(mm) {
      return this.min >= mm;
    }
    nearFixed(mm) {
      return (this.capped || this.min < mm) && !!this.prim && this.prim.g === 'fixed';
    }
    settle() {
      return this;
    }
  }
  /* record / replay: a worker records every simulation result in call order; the page replays the same plan with
   those results (no collision maths), so the planner takes exactly the same path and the page gets the full plan */
  function simMove(m, ctx, stopOnHit) {
    if (ctx.replay) {
      const z = ctx.replay[ctx.ri++];
      if (!z) throw new Error('replay out of step');
      return new Result({
        min: z[0] >= 1e9 ? Infinity : z[0],
        t: z[1],
        p: z[2],
        hit: !!z[3],
        partial: !!z[4],
        n: z[5],
        prim: z[6] >= 0 ? ctx.M.prims[z[6]] : null,
        samples: z[7],
        capped: !!z[8],
      });
    }
    const r = cachedMove(m, ctx, !!stopOnHit);
    if (ctx.rec) ctx.rec.push(r);
    return r;
  }
  /* the recorded results as plain data: exact where the simulation ran, else the clearance that is certain */
  function traceOf(rec) {
    const q = (v) => Math.round(v * 1e4) / 1e4;
    return rec.map((f) => {
      const r = f instanceof Finding ? f.known : f;
      if (!r) return [f.core.sure, 0, null, 0, 0, 0, -1, [], 0];
      const sm =
        r.samples.length > 160
          ? r.samples.filter(
              (x, i) => i % Math.ceil(r.samples.length / 160) === 0 || i === r.samples.length - 1,
            )
          : r.samples;
      return [
        isFinite(r.min) ? r.min : 1e9,
        r.t,
        r.p ? r.p.map(q) : null,
        r.hit ? 1 : 0,
        r.partial ? 1 : 0,
        r.n,
        r.prim ? r.prim.id : -1,
        sm.map((x) => [q(x[0]), q(x[1])]),
        r.capped ? 1 : 0,
      ];
    });
  }
  /* Move results, kept across plans (the most recent MOVES_MAX). The whole-part search plans the part again for every
   choice it tries, Program plans the part again after an edit elsewhere or for Find a better plan, and Design's checks
   plan nearly the same part over and over: all meet the same moves. A move's result depends only on its kind, its
   builder's arguments, the state it starts from and the plan's settings, wire, quick and machine (ctx.mkey), so each
   such move is simulated once. A result without a contact is the same whether or not the move would stop at one. */
  const MOVES = new Map(),
    MOVES_MAX = 4000;
  function argsKey(a) {
    let s = '';
    for (let i = 0; i < a.length; i++) {
      const v = a[i];
      s += (i ? ',' : '') + (typeof v === 'number' ? numKey(v) : String(v));
    }
    return s;
  }
  function cachedMove(m, ctx, stopOnHit) {
    const fresh = () => ({ m, ctx: { P: ctx.P, T: ctx.T, M: ctx.M, quick: ctx.quick }, sure: -Infinity, tried: Infinity, low: Infinity, full: null, first: null });
    const ck = MOVE_KEY.get(m);
    if (!ck || !ctx.mkey) return new Finding(fresh(), stopOnHit);
    const key = ctx.mkey + '|' + m.kind + '|' + argsKey(ck[0]) + '|' + stateKey(ck[1]);
    let core = MOVES.get(key);
    if (core) MOVES.delete(key); // most recently used last
    else core = fresh();
    MOVES.set(key, core);
    if (MOVES.size > MOVES_MAX) MOVES.delete(MOVES.keys().next().value);
    return new Finding(core, stopOnHit);
  }
  const FREE_STEP = 1; // mm
  const Sweep = root.WBSimSweep || load('./sim-sweep.js'),
    Track = root.WBSimTrack || load('./sim-track.js');
  let CHECK = null;
  function simMove0(m, ctx, stopOnHit) {
    let t = 0,
      n = 0;
    const r = { min: Infinity, prim: null, t: 0, p: null, samples: [], hit: false },
      R = Sweep.RUN,
      W = Sweep.WORLD,
      wr = ctx.T.wr;
    const keep = (c, F) => {
      r.min = c;
      r.prim = R.shape >= 0 ? F.shapes[R.shape] : null;
      const j = 3 * R.seg;
      r.p =
        R.shape >= 0
          ? [
              W[j] + (W[j + 3] - W[j]) * R.t,
              W[j + 1] + (W[j + 4] - W[j + 1]) * R.t,
              W[j + 2] + (W[j + 5] - W[j + 2]) * R.t,
            ]
          : null;
    };
    if (m.V < 1e-12) {
      const F = Sweep.clearance(m.end, ctx, null, null, !!ctx.quick);
      const c = R.best - wr;
      keep(c, F);
      r.samples.push([0, c]);
      r.hit = c < 0;
      r.n = 1;
      return r;
    }
    const sMask = m.vel && m.vel.staticMask ? m.vel.staticMask : 0,
      stat = sMask
        ? { mask: sMask, ready: false, best: Infinity, shape: -1, seg: -1, t: 0 }
        : null;
    const F = Sweep.flatModel(ctx.M);
    let on = false;
    for (;;) {
      const quick = on && Track.step(t);
      if (!quick) Sweep.clearance(m.at(t), ctx, m.vel, stat, !!ctx.quick);
      if (CHECK) CHECK(m, ctx, t, stat, on);
      const c = R.best - wr;
      n++;
      r.samples.push([t, c]);
      if (c < r.min) {
        keep(c, F);
        r.t = t;
      }
      if (n === 1) on = Track.start(m, ctx, t, stat);
      else if (on && !quick) Track.resume(t);
      if (c < 0) {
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
      const step = R.dt < Infinity ? R.dt : FREE_STEP / m.V;
      t = Math.min(1, t + Math.max(step, 1e-6));
    }
    r.n = n;
    return r;
  }

  /* ---------------- planner (sim-plan.js) ---------------- */
  connectPlanner({
    tooling,
    buildModel,
    simMove,
    traceOf,
    moveName,
    moveDur,
    moveRange,
    mvFeed,
    mvLift,
    mvDisc,
    mvRot,
    mvMulti,
    mvBend,
    lc: S_lc,
    modelGen: () => MODEL_GEN,
  });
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

  /* ---------------- G-code ---------------- */
  /* G-code is plain ASCII: bytes above 0x7F are real-time commands in GRBL 1.1 (0x92 = feed override -10 %),
   so a UTF-8 character in a comment could change the feed if another sender streams the file. */
  const ascii = (t) =>
    String(t)
      .replace(/Ø/g, 'D')
      .replace(/°/g, ' deg')
      .replace(/[−–—]/g, '-')
      .replace(/×/g, 'x')
      .replace(/±/g, '+/-')
      .replace(/[“”]/g, '"')
      .replace(/[‘’]/g, "'")
      .replace(/[^\x20-\x7e]/g, '?');
  /* Resume at design bend `from` (a part stopped mid-way, still in the machine, Y/Z/A still homed): the moves
   from where the machine stands now (`at`, work Y/Z/A; home when not given) to the start of that bend, in the
   order the planner itself uses around a part: pins down, head, disc, then the pins up at the bend's start.
   Each move is simulated against the part made so far; hit = any of them touches the machine. */
  function resumeMoves(R, from, at) {
    let k0 = R.moves.findIndex((m) => {
      const b = R.bends.find((x) => x.i === m.bend);
      return b ? b.dn >= from : m.tail;
    });
    if (k0 < 0) k0 = R.moves.length;
    const st = R.moves[k0] ? R.moves[k0].start : R.final || R.moves[R.moves.length - 1].end,
      pos = (k) => (at && isFinite(at[k]) ? +at[k] : 0),
      ctx = { P: R.P, T: R.T, M: buildModel(R.P, R.T) },
      out = { k0, st, moves: [], hit: false, min: Infinity, prim: null };
    let S = { ...st, Y: pos('Y'), Z: pos('Z'), A: pos('A') };
    const go = (build, ax, to, F) => {
      if (Math.abs(to - S[ax]) < 1e-3) return;
      const m = build(S, to, ctx),
        r = simMove(m, ctx, false);
      out.moves.push({ ax, to, F, min: r.min, hit: r.hit, prim: r.prim ? r.prim.n : null });
      if (r.min < out.min) {
        out.min = r.min;
        out.prim = r.prim ? r.prim.n : null;
      }
      if (r.hit) out.hit = true;
      S = m.end;
    };
    if (Math.abs(st.A - S.A) >= 1e-3 || Math.abs(st.Z - S.Z) >= 1e-3) go(mvLift, 'Y', 0, R.P.liftF);
    go(mvRot, 'A', st.A, R.P.rotF);
    go(mvDisc, 'Z', st.Z, R.P.discF);
    go(mvLift, 'Y', st.Y, R.P.liftF);
    return out;
  }
  /* the header lines that mark G-code from a plan the simulation found problems in ([] for a clean plan) */
  function unsafeLines(R) {
    const errors = (R.errors || []).map((e) => (e && e.msg) || String(e)),
      coll = R.coll || 0;
    if (!errors.length && !coll) return [];
    const found = [
      coll ? `${coll} collision${coll > 1 ? 's' : ''}` : '',
      errors.length ? `${errors.length} error${errors.length > 1 ? 's' : ''}` : '',
    ].filter(Boolean);
    const lines = [
      `; NOT SAFE TO RUN: the simulation found ${found.join(' and ')}. Fix the part or the setup in Program first.`,
    ];
    for (const e of errors.slice(0, 8)) lines.push(`; ERROR: ${ascii(e)}`);
    if (errors.length > 8) lines.push(`; ERROR: ... and ${errors.length - 8} more`);
    return lines;
  }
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
    L.push(`; ${R.part.name || 'Wire part'}  (Wire Bender, generated ${stamp})`);
    /* a plan with errors or collisions can still be sent or downloaded (after a confirmation): say so at the top */
    for (const line of unsafeLines(R)) L.push(line);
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
    /* resume: start at the first move of design bend opt.from, with X set to where the wire really is; the way
       there from opt.at (pins down, head, disc, pins up) is simulated in resumeMoves */
    let k0 = 0;
    const resume = opt.from >= 1;
    if (resume) {
      const rm = resumeMoves(R, opt.from, opt.at),
        st = rm.st,
        x = isFinite(opt.x) ? opt.x : st.X;
      k0 = rm.k0;
      R.resume = { hit: rm.hit, min: rm.min, prim: rm.prim };
      L.push(
        `; RESUME at bend ${opt.from}: the wire is assumed ${isFinite(opt.x) ? 'where the machine last reported it' : opt.from > 1 ? 'not moved since bend ' + (opt.from - 1) + ' finished' : 'at the nozzle tip'} (X ${fx(x, 3)})`,
      );
      L.push(
        `; Way to bend ${opt.from} (pins down, head, disc, pins up): ${rm.hit ? 'COLLIDES' : 'clears'}, closest ${isFinite(rm.min) ? fx(rm.min) + ' mm' : '-'}${rm.prim ? ' (' + rm.prim + ')' : ''}`,
      );
      L.push('G21 G90 G94');
      L.push(`G92 X${f3(x)}`);
      for (const m of rm.moves) L.push(`G1 ${m.ax}${f3(m.to)} F${m.F}`);
      if (P.prompts)
        prompt(
          `Resuming at bend ${opt.from}. The part made so far must still be in the machine, untouched, and Y, Z and A must still be homed (never home with a part in the machine). Then press Resume.`,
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
            `; --- Bend ${b.dn} of ${nb} (point ${b.pt}): ${b.s < 0 ? '-' : '+'}${fx(b.theta, 2)} deg (disc ${fx(b.zcmd, 2)} deg: springback ${fx(b.sb, 2)}, pin contact after ${fx(b.lost != null ? b.lost : T.lost, 2)}${b.corr ? `, correction ${fx(b.corr, 2)}` : ''}), plane A ${fx(b.A, 2)} deg${b.shift ? ', pin shift' : ''}`,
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
    setCheck: (f) => (CHECK = f),
    simMove0,
    HW_TRAVEL,
    clampTravel,
    toGroup,
    liftPose,
    liftToHead,
    headToLift,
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
    legAngle,
    discFor,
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
    resumeMoves,
    clearance,
    fx,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.WBSim = API;
})(typeof window !== 'undefined' ? window : globalThis);
