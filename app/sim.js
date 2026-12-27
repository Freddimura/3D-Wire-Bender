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
  const { clearance, toGroup } = root.WBSimDistance || load('./sim-distance.js');
  const { discFor, legAngle, liftPose, liftToHead, headToLift } =
    root.WBSimKinematics || load('./sim-kinematics.js');
  const Model = root.WBSimModel || load('./sim-model.js');
  const { mvBend, mvDisc, mvFeed, mvLift, mvMulti, mvRot, moveDur, moveRange, runTime } =
    root.WBSimMoves || load('./sim-moves.js');
  const { forget, simMove, traceOf } = root.WBSimResult || load('./sim-result.js');
  const { buildModel, cleanModel, DEFAULT_MODEL, machineShapes, partName } = Model;
  const { stepPlan } = root.WBSimPart || load('./sim-part.js');
  const { fx, hitAdvice } = root.WBSimNotes || load('./sim-notes.js');
  const { closestPlaces } = root.WBSimInsight || load('./sim-insight.js');
  const { canGoOn, midBend, placeIn, resumeWay } = root.WBSimResume || load('./sim-resume.js');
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
  /* The widest clearance margin (mm). The wire is never further than that from the nozzle's nose, and checking for more
     takes minutes instead of parts of a second. */
  const MOST_MARGIN = 20;
  /* What the other numbers of the profile may be, from … to; anything else counts as not set. A feed rate of 0 would reach
     the G-code as F0 (GRBL error:22 or a move that never ends), and a disc without a radius would never be hit. */
  const RANGE = Object.freeze({
    pinR: [5, 200],
    pinAng: [1, 80],
    pinTop: [0.5, 50],
    liftPivotX: [-2000, 0],
    liftPivotZ: [-1000, 1000],
    discR: [5, 200],
    discTop: [-200, 0],
    discThk: [1, 200],
    bushOut: [0, 50],
    noseR: [2, 100],
    rn: [0, 50],
    feedF: [1, 100000],
    bendF: [1, 100000],
    discF: [1, 100000],
    rotF: [1, 100000],
    liftF: [1, 100000],
    bendMax: [1, 100000],
    bendMin: [1, 100000],
    whip: [0, 1000],
    dwell: [0, 60000],
    cutDwell: [0, 60000],
    tolLen: [0.01, 100],
    cutSd: [0, 100],
    leadSd: [0, 100],
    feedSd0: [0, 100],
    feedSdPct: [0, 100],
    rollSd: [0, 90],
    tableZ: [-10000, -1],
    tableEdge: [-2000, 10000],
    cutAllow: [-100, 1000],
    maxStock: [50, 100000],
    stepTol: [0.005, 10],
    stepMax: [0.5, 90],
    stepMinFeed: [0, 100],
    devX: [0, 1000],
    devAng: [0, 360],
    zMotorNm: [0.01, 1000],
    zRatio: [0.1, 1000],
    zEff: [0.01, 1],
    zDerate: [0.01, 1],
    zGearNom: [0.1, 10000],
    zGearMax: [0.1, 10000],
    cutOn: [0, 99],
    cutOff: [0, 99],
  });
  /* the same for the data of a material (cleanMaterial) */
  const MATERIAL_RANGE = Object.freeze({
    E: [1, 1000],
    sut: [1, 10000],
    syR: [0.3, 1],
    minIR: [0, 50],
  });
  /** @type {(v: number, range: readonly number[]) => boolean} */
  const within = (v, [from, to]) => v >= from && v <= to;
  /**
   * Keep the profile's travel inside the hardware: disc ±zMax, head ±rotLimit (the cable sweep), pin lift 0 to
   * lift, and the clearance margin from 0 to MOST_MARGIN. Changes p; returns what it changed, in words.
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
    fit('margin', 0, MOST_MARGIN, (c) =>
      c ? `The clearance margin is at most ${c} mm` : 'The clearance margin cannot be below 0 mm',
    );
    return notes;
  }
  /* the machine from CAD that ships with the app (set by the page once loaded) */
  /* another built-in machine: nothing planned with the old one is used again */
  function setBuiltinModel(list) {
    clearPrefix();
    forget();
    return Model.setBuiltinModel(list);
  }
  /**
   * Material data as typed or stored: stiffness E (GPa), tensile strength (MPa), yield ÷ tensile strength and the smallest
   * inside radius ÷ wire diameter. Null without a stiffness and a strength: a wire can't be worked out with those at 0.
   * @param {any} v
   * @returns {{E: number, sut: number, syR: number, minIR: number} | null}
   */
  function cleanMaterial(v) {
    const { E, sut, syR, minIR } = MATERIAL_RANGE;
    if (!v || !within(+v.E, E) || !within(+v.sut, sut)) return null;
    return {
      E: +v.E,
      sut: +v.sut,
      syR: clamp(+v.syR || 0.75, syR[0], syR[1]),
      minIR: clamp(+v.minIR || 0, minIR[0], minIR[1]),
    };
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
        key: o.rod.key,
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
    for (const k in RANGE) if (!within(p[k], RANGE[k])) p[k] = PDEF[k];
    const validSb = (v) =>
      v && isFinite(+v.k) && isFinite(+v.c) && +v.k > -95 && +v.k < 500 && Math.abs(+v.c) < 180;
    if (o.sb && typeof o.sb === 'object')
      for (const m in o.sb) {
        const v = o.sb[m];
        if (validSb(v)) p.sb[m] = { k: +v.k, c: +v.c };
      }
    if (o.cal && typeof o.cal === 'object')
      for (const key in o.cal) {
        const v = o.cal[key];
        if (validSb(v))
          p.cal[key] = {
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
        const v = cleanMaterial(o.matp[m]);
        if (v) p.matp[m] = v;
      }
    if (o.proven && typeof o.proven === 'object') {
      p.proven = {};
      const ks = Object.keys(o.proven).slice(-200);
      for (const k of ks) {
        const v = o.proven[k];
        if (v && Array.isArray(v.sides) && v.sides.every((x) => x === 1 || x === -1))
          p.proven[k] = {
            sides: v.sides.slice(),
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
   f2: the free span from the bend zone to the pin is bent elastically while loaded and straightens on release (degrees, per stroke).
   The disc angle is worked out for a straight leg, so what counts is how far the span's end is off the straight: its
   deflection M·L²/3EI over L, not the slope at its end (M·L/2EI). */
  function physics(mp, d, g) {
    const s = strength(mp, d),
      E = mp.E * 1000,
      R = g.Rc,
      L = Math.max(5, g.pinX - g.rn),
      x = Math.min(0.9, ((64 / (6 * Math.PI)) * s.sf * R) / (E * d));
    return {
      f1: x / (1 - x),
      f2: ((64 / (18 * Math.PI)) * s.sf * L) / (E * d) / DEG,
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
      const pred = (legAngle(q[0], T, P) - cc) / Math.max(0.05, 1 + k),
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
      /* all bends near one angle: the slope can't be told apart, so the offset takes it all (springback() asks the material
         model for other angles) */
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

  /* The leg of a bend over 90° leans back over the nozzle's nose, a round bar that ends bushOut behind the exit. This is
     the leg angle (deg, springback included) at which the wire lies against its front edge. */
  function noseAngle({ bushOut, noseR }, rn, Rc) {
    const back = bushOut - rn,
      out = noseR - Rc,
      hyp = Math.hypot(back, out);
    if (hyp <= 1e-9) return 90;
    const touch = Math.asin(clamp(rn / hyp, -1, 1));
    return clamp(180 - (Math.atan2(out, back) - touch) / DEG, 0, 180);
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
      nose: noseAngle(P, rn, Rc),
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
    /* the leg goes as far as the pins push it, but not into the nose */
    const maxLeg = Math.min(legAngle(P.allowShift ? g.shift : g.direct, g, P), g.nose);

    const mp = matProps(P, material),
      T = /** @type {any} */ ({
        ...g,
        sb,
        mp,
        force: force(P, mp, wireD, g),
        maxDesign: Math.max(0, (maxLeg - sb.c) / Math.max(0.05, 1 + sb.k / 100)),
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

  /* ---------------- planner (sim-plan.js) ---------------- */
  connectPlanner({
    tooling,
    buildModel,
    simMove,
    traceOf,
    moveName,
    moveDur,
    runTime,
    moveRange,
    mvFeed,
    mvLift,
    mvDisc,
    mvRot,
    mvMulti,
    mvBend,
    machineId: Model.machineId,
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
  /* a position for the G-code: three decimals, no trailing zeros */
  function f3(v) {
    if (!Number.isFinite(+v)) return '0';
    const t = (+v).toFixed(3).replace(/\.?0+$/, '');
    return t === '' || t === '-0' ? '0' : t;
  }
  /* the comment lines where a bend, a step of a curve or the tail (no bend) starts */
  function bendComment(R, b) {
    if (!b) return ['; --- Tail: feed out, then cut at the nozzle'];
    const { step } = b,
      title = `; --- Bend ${b.dn} of ${R.nDesign || R.bends.length} (point ${b.pt}): `,
      side = b.s < 0 ? '-' : '+',
      plane = `plane A ${fx(b.A, 2)} deg`,
      disc = `disc ${fx(b.zcmd, 2)} deg`,
      parts = `springback ${fx(b.sb, 2)}, pin contact after ${fx(b.lost != null ? b.lost : R.T.lost, 2)}${b.corr ? `, correction ${fx(b.corr, 2)}` : ''}`;
    if (!step)
      return [
        `${title}${side}${fx(b.theta, 2)} deg (${disc}: ${parts}), ${plane}${b.shift ? ', pin shift' : ''}`,
      ];
    const line = `; step ${step.k}/${step.N}: ${disc} (${parts})`;
    if (step.k > 1) return [line];
    return [
      `${title}R ${fx(step.R, 1)} curve, ${fx(step.deg, 1)} deg as ${step.N} steps of ${fx(b.theta, 2)} deg, ${plane}, ${side} side`,
      line,
    ];
  }
  /* several axes at once, or null when none of them moves. to: where each axis goes */
  function multiLine(R, m, to, cur) {
    const ax = Object.entries(to).filter(([a, v]) => Math.abs(v - cur[a]) >= 5e-4);
    if (!ax.length) return null;
    /* GRBL feeds the vector over all axes in mixed units: F = vector length / time of the slowest axis */
    const Lv = Math.hypot(...ax.map(([a, v]) => v - cur[a])),
      full = Math.hypot(
        m.to - m.from,
        m.also.Y ? m.also.Y[1] - m.also.Y[0] : 0,
        m.also.Z[1] - m.also.Z[0],
        m.also.A[1] - m.also.A[0],
      ),
      dur = full > 1e-6 ? m.dur * Math.min(1, Lv / full) : m.dur,
      Fv = Math.max(1, Math.round((Lv / Math.max(1e-6, dur)) * 60)),
      words = ax.map(([a, v]) => a + f3(v)).join(' ');
    ax.forEach(([a, v]) => (cur[a] = v));
    return `G1 ${words} F${Fv}${' '.repeat(Math.max(1, 14 - words.length))}; ${moveName(m, R)
      .replace(/^Bend \d+, /, '')
      .toLowerCase()}`;
  }
  /* one axis, or null when it is there already */
  function singleLine(m, to, cur) {
    if (Math.abs(to - cur[m.ax]) < 5e-4) return null;
    const what = {
      feed: 'feed',
      rot: 'turn head',
      lift: m.to > m.from ? 'pins up' : 'pins down',
      disc:
        m.to === 0
          ? 'disc to 0'
          : (m.shift ? 'pin shift' : 'disc to the wire') + (cur.Y < 5e-4 ? ' (pins are down)' : ''),
      bend: 'bend',
      release: 'release',
    }[m.kind];
    cur[m.ax] = to;
    return `G1 ${m.ax}${f3(to)} F${m.F}${' '.repeat(Math.max(1, 14 - f3(to).length))}; ${what}`;
  }
  /* machine position at the start of a part */
  const HOME = Object.freeze({ X: 0, Y: 0, Z: 0, A: 0 });
  /**
   * The moves of a plan as G-code lines, added to a program.
   * @param {any} R the plan; its lineOf gets the line of each move (-1: none)
   * @param {string[]} L the program so far
   * @param {{k0?: number, cur?: {X: number, Y: number, Z: number, A: number}, x0?: number}} [from] the first move that
   *   is written, where the axes are before it, and how much wire the program has fed before this part
   */
  function moveLines(R, L, { k0 = 0, cur = HOME, x0 = 0 } = {}) {
    const at = { ...cur, X: cur.X + x0 };
    let lastB = -1;
    R.lineOf = R.moves.map((m, k) => {
      if (k < k0) return -1;
      if (m.bend !== lastB) {
        lastB = m.bend;
        L.push(
          ...bendComment(
            R,
            R.bends.find((x) => x.i === m.bend),
          ),
        );
      }
      const line = m.multi
        ? multiLine(
            R,
            m,
            {
              X: x0 + m.to,
              Y: m.also.Y ? m.also.Y[1] : at.Y,
              Z: m.also.Z[1],
              A: m.also.A[1],
            },
            at,
          )
        : singleLine(m, m.ax === 'X' ? x0 + m.to : m.to, at);
      if (!line) return -1;
      L.push(line);
      const index = L.length - 1;
      if (m.kind === 'bend' && m.dwell > 0)
        L.push(`G4 P${Math.round(m.dwell)}${' '.repeat(10)}; dwell, ms on Rabbit GRBL`);
      return index;
    });
  }
  /** The number of the bend a move belongs to (0: the end of the part, after the last bend). */
  function bendOfMove(R, k) {
    const bend = R.bends.find((b) => b.i === R.moves[k].bend);
    return bend ? bend.dn : 0;
  }
  /* a stopped part goes on (sim-resume.js): where the wire is, and the way back to where the machine stood */
  function resumeHead(R, L, { k, cur, moves, hit, min, prim }) {
    const closest = isFinite(min) ? `${fx(min)} mm${prim ? ` (${prim})` : ''}` : '-';
    L.push(
      `; RESUME in the move "${moveName(R.moves[k], R)}", with ${fx(cur.X, 3)} mm of wire fed when it stopped`,
    );
    L.push(
      moves.length
        ? `; Way back to it (${moves.map(({ ax }) => ax).join(', ')}): ${hit ? 'COLLIDES' : 'clears'}, closest ${closest}`
        : '; The machine still stands there',
    );
    L.push('G21 G90 G94');
    L.push(`G92 X${f3(cur.X)}`);
    for (const { ax, to, F } of moves) L.push(`G1 ${ax}${f3(to)} F${F}`);
  }
  /**
   * The program of a plan. Notes on the plan what belongs to this text: the prompts, the line of each move (lineOf) and the
   * line its moves begin at (planLine).
   * @param {any} R
   * @param {{date?: string, way?: any}} [opt] way: a stopped part goes on (resumeWay in sim-resume.js)
   */
  function gcode(R, opt = {}) {
    const P = R.P,
      T = R.T,
      L = [];
    const stamp = opt.date || new Date().toISOString().slice(0, 16).replace('T', ' ');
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
      `; Simulated: ${R.coll ? R.coll + ' collision(s)' : 'no collisions'}, closest ${fx(R.minC)} mm${R.minAt != null && R.moves[R.minAt] && R.moves[R.minAt].res.prim ? ' (' + partName(R.moves[R.minAt].res.prim.n) + ')' : ''}; shape within ${R.shapeDev < 0.01 ? '0.01' : fx(R.shapeDev, 3)} mm of the design`,
    );
    L.push(
      '; Before running: home ($H) and check G54: Z0 = pins straddle the wire, A0 = bend plane horizontal.',
    );
    L.push('; X counts the wire fed from the tip at the nozzle exit (G92 X0 below).');
    const { way } = opt;
    if (way) {
      const bend = bendOfMove(R, way.k);
      resumeHead(R, L, way);
      /* also with prompts switched off: the operator looks at the part, and Control knows that the way back is over */
      prompt(
        `Resuming ${bend ? `at bend ${bend}` : 'after the last bend'}. The part made so far must still be in the machine, untouched, and Y, Z and A must still be homed (never home with a part in the machine). Then press Resume.`,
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
    R.planLine = L.length;
    moveLines(R, L, way ? { k0: way.k, cur: way.cur } : {});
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
  /**
   * The program that finishes a stopped part, from the very move it stopped in.
   * @param {any} R the plan
   * @param {any} stop where it stopped (placeIn in sim-resume.js)
   * @param {any} now where the pins, the disc and the head stand now
   * @returns {{text: string, way: any, notes: {resume: number, k0: number, lineOf: number[], planLine: number}} | null}
   *   the way back, and what Control notes with the program: the bend and the move it goes on with, and the lines of the
   *   moves (gcode). null: the part can't be finished (canGoOn)
   */
  function resumeProgram(R, stop, now) {
    const way = resumeWay(R, stop, now);
    if (!way) return null;
    const written = { ...R },
      text = gcode(written, { way }),
      { lineOf, planLine } = written;
    return {
      text,
      way,
      notes: {
        /* never 0, also for a straight wire: that would read as a program that starts a new part */
        resume: bendOfMove(R, way.k) || Math.max(1, R.nDesign),
        k0: way.k,
        lineOf,
        planLine,
      },
    };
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
      minPrim: mn && mn.res.prim ? partName(mn.res.prim.n) : '',
      bends: Q.bends.map((b) => ({ i: b.i, pt: b.pt, dn: b.dn, s: b.s })),
      hitDn: hb ? hb.dn : null,
      errAt: eb ? { pt: eb.pt, dn: eb.dn } : null,
      hit: hit
        ? {
            pt: hb ? hb.pt : null,
            dn: hb ? hb.dn : null,
            step: hb && hb.step ? hb.step.k : null,
            prim: hit.res.prim ? partName(hit.res.prim.n) : 'machine',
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
  function insight(R) {
    if (!R || !R.G || !R.Pts || !R.moves || !R.moves.length) return null;
    const out = {};
    for (const [key, x] of Object.entries(closestPlaces(R))) {
      const m = R.moves[x.mi],
        bend = m.bend != null && R.bends ? R.bends.find((b) => b.i === m.bend) : null;
      out[key] = {
        c: x.c,
        prim: partName(x.shape.n),
        mi: x.mi,
        t: +x.t.toFixed(4),
        what: moveName(m, R),
        kind: m.multi ? 'multi' : m.kind,
        tail: !!m.tail,
        bend: (bend && bend.dn) || null,
        where: x.where,
      };
    }
    return out;
  }
  const API = {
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
    runTime,
    moveRange,
    partName,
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
    cleanMaterial,
    RANGE,
    MATERIAL_RANGE,
    within,
    cleanModel,
    machineShapes,
    tooling,
    buildModel,
    plan,
    gcode,
    moveLines,
    placeIn,
    midBend,
    canGoOn,
    resumeWay,
    resumeProgram,
    clearance,
    hitAdvice,
    fx,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.WBSim = API;
})(typeof window !== 'undefined' ? window : globalThis);
