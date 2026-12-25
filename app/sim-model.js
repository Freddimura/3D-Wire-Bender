/* Wire Bender planner (sim.js), part: the machine as the collision check sees it. The boxes and cylinders of the built-in
   machine, an imported one or the simple default, with the parts that depend on the tooling (bushing, bend disc, pins)
   and the table. Everything that is the same for every wire size is worked out once and shared: a new tooling only adds
   its own five shapes. No DOM; also runs in Node and in the planning worker. */
(function (root) {
  'use strict';
  const load = typeof require !== 'undefined' ? require : null;
  const { DEG } = root.WBSimVector || load('./sim-vector.js');
  const { liftArm } = root.WBSimKinematics || load('./sim-kinematics.js');

  /**
   * @typedef {[number, number, number]} Point
   * @typedef {object} Shape a box (min, max) or a cylinder (along axis ax, centre c across it, radius r, from lo to hi)
   * @property {string} n name of the part
   * @property {'head' | 'lift' | 'disc' | 'fixed'} g the group it moves with
   * @property {'box' | 'cyl'} t
   * @property {number} id its place in the model's list
   * @property {Point} bmin its bounding box
   * @property {Point} bmax
   * @property {number} [lk] how far it moves per mm of pin lift, at most
   * @property {boolean} [die] the bend die: the wire touches it by design
   * @property {boolean} [pin] a bend pin
   * @property {boolean} [gen] comes from the profile and the tooling, not from the machine's CAD
   * @property {boolean} [table]
   * @property {string} [part] the CAD part it belongs to
   * @typedef {object} Cluster shapes with one bounding box around them
   * @property {Point} bmin
   * @property {Point} bmax
   * @property {any[]} prims
   * @property {string} g
   * @property {number} [lk]
   * @property {Cluster[]} [kids] smaller clusters of a part with many shapes
   * @typedef {object} Model
   * @property {any[]} prims every shape, by id
   * @property {Record<string, any[]>} groups
   * @property {Record<string, Cluster[]>} clusters
   * @property {number} Rhead farthest any moving part gets from the head's axis
   * @property {number} Rdisc farthest any disc part is from the disc's axis
   * @property {number} Klift most movement per mm of pin lift
   * @property {number} lift the pin lift's travel (mm)
   * @property {any} shared the part of the model that is the same for every tooling
   */

  const DEFAULT_MODEL = [
    /* CAD v2.1 head outline (design doc, 6 Dec 2026) with simple blocks for the rotation module and cabinet */
    { n: 'Nozzle holder', g: 'head', t: 'cyl', ax: 0, c: [0, 0], r: 8, lo: -20, hi: -7 },
    { n: 'Nozzle holder', g: 'head', t: 'cyl', ax: 0, c: [0, 0], r: 9, lo: -37.4, hi: -20 },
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

  /* ---------------- a part's name in a sentence ---------------- */
  /* the parts of this machine that have only their drawing number as a name in the CAD */
  const NUMBERED = new Map([
      ['EL-01', 'cabinet side +Y'],
      ['EL-02', 'cabinet side -Y'],
      ['CV-01', 'cabinet cover'],
      ['CV-02', 'cabinet back'],
      ['CV-03', 'cabinet front'],
    ]),
    GROUP = /^(head|lift|disc|fixed|ignore)$/i,
    /* what CAD programs call a body that nobody named */
    UNNAMED =
      /^(body|solid|part|component|mesh|körper|bauteil|komponente)[\s_:-]*\d*( v\d+)?(:\d+)?$/i;
  /**
   * A machine part as a message names it, "head / HD-01 head plate 15 mm" as "head plate": without its group, drawing and
   * product numbers and sizes, in lower case except for axes and short forms (+Y, DIN).
   * @param {string} name a shape's name (n)
   */
  function partName(name) {
    const levels = name
      .split(' / ')
      .map((level) => level.trim())
      .filter((level) => level && !GROUP.test(level) && !UNNAMED.test(level));
    const own = levels.pop();
    if (!own) return name.trim().toLowerCase();
    const words = own
      .replace(/ with .*$/i, '')
      .replace(/\b\d+([.,]\d+)? ?mm\b/gi, '')
      .split(/\s+/)
      .filter((word) => /^\d+$|^\D+$/.test(word));
    if (!words.some((word) => /[a-zäöü]{2}/i.test(word))) return NUMBERED.get(own) || own;
    return words
      .map((word) => (/^[A-ZÄÖÜ][a-zäöüß]/.test(word) ? word.toLowerCase() : word))
      .join(' ');
  }

  /* the machine from CAD that ships with the app (set by the page once loaded) */
  let builtin = null,
    generation = 0;
  /**
   * Uses this list of shapes as the built-in machine (none: the simple default).
   * @param {any[] | null} list
   * @returns {boolean} whether a list was set
   */
  function setBuiltinModel(list) {
    generation++;
    MODELS.clear();
    SHARED.clear();
    builtin = Array.isArray(list) && list.length ? cleanModel(list) : null;
    return !!builtin;
  }
  const modelGen = () => generation;
  /**
   * The shapes in an imported or stored machine, as far as they make sense.
   * @param {any[]} list
   * @returns {any[]}
   */
  function cleanModel(list) {
    return list
      .slice(0, 4000)
      .map((q) => q && typeof q === 'object' && q.g !== 'ignore' && cleanShape(q))
      .filter(Boolean)
      .flatMap((q) => (q.die ? aroundDie(q) : [q]));
  }
  /* The bend die is the nozzle bushing. The wire lies on it by design, and the app puts the right one for the wire at the
     exit itself (toolShapes). So of a machine part at the exit only what is in the bushing's place is left out: up to
     this far behind the exit and from the wire's axis (mm). The rest counts, as a bent leg reaches the nose and the
     covers behind the exit. */
  const BUSHING = { back: 7, out: 6.5 };
  /**
   * @param {any} shape a box or a cylinder with the die mark
   * @returns {any[]} its pieces: only the one in the bushing's place keeps the mark
   */
  function aroundDie({ die, ...q }) {
    const { back, out } = BUSHING;
    if (q.t === 'cyl') {
      if (q.ax !== 0 || q.lo >= -back) return [{ ...q, die }];
      const behind = { ...q, hi: Math.min(q.hi, -back) };
      return q.hi > -back ? [behind, { ...q, lo: -back, die }] : [behind];
    }
    const from = [-back, -out, -out],
      to = [Infinity, out, out],
      apart = (v, k) => v <= from[k] + (k ? 0 : 0.1);
    if (q.max.some(apart) || q.min.some((v, k) => v >= to[k])) return [q];
    /* cut off what is around the bushing's place, one direction after the other */
    const around = [];
    let inside = q;
    from.forEach((lo, k) => {
      const { min, max } = inside,
        between = (a, b) => ({
          ...inside,
          min: min.map((v, i) => (i === k ? Math.max(v, a) : v)),
          max: max.map((v, i) => (i === k ? Math.min(v, b) : v)),
        });
      if (min[k] < lo) around.push(between(-Infinity, lo));
      if (max[k] > to[k]) around.push(between(to[k], Infinity));
      inside = between(lo, to[k]);
    });
    return [...around, { ...inside, die }];
  }
  const numbers = (list) => list.every((v) => isFinite(+v)),
    three = (a) => Array.isArray(a) && a.length === 3;
  /* null: not a box or a cylinder */
  function cleanShape(q) {
    const g = ['head', 'lift', 'fixed', 'disc'].includes(q.g) ? q.g : 'fixed',
      n = String(q.n || 'Part').slice(0, 60),
      own = {
        ...(q.die ? { die: true } : {}),
        ...(q.part != null ? { part: String(q.part).slice(0, 80) } : {}),
      };
    if (q.t === 'box' && three(q.min) && three(q.max) && numbers([...q.min, ...q.max])) {
      const from = q.min.map(Number),
        to = q.max.map(Number);
      return {
        n,
        g,
        t: 'box',
        min: from.map((v, i) => Math.min(v, to[i])),
        max: to.map((v, i) => Math.max(v, from[i])),
        ...own,
      };
    }
    if (q.t !== 'cyl' || ![0, 1, 2].includes(+q.ax) || !Array.isArray(q.c) || q.c.length !== 2)
      return null;
    if (!numbers([q.r, q.lo, q.hi, ...q.c]) || !(+q.r > 0)) return null;
    return {
      n,
      g,
      t: 'cyl',
      ax: +q.ax,
      c: q.c.map(Number),
      r: +q.r,
      lo: Math.min(+q.lo, +q.hi),
      hi: Math.max(+q.lo, +q.hi),
      ...own,
    };
  }

  /* ---------------- which machine a profile asks for ---------------- */
  const IDS = new WeakMap(),
    /** @type {{id: number, list: any[]}[]} */
    RECENT = [];
  let lastId = 0;
  function sameShape(a, b) {
    for (const k of ['n', 'g', 't', 'ax', 'r', 'lo', 'hi', 'die', 'pin', 'part', 'table', 'gen'])
      if (a[k] !== b[k]) return false;
    for (const k of ['min', 'max', 'c']) {
      const u = a[k],
        v = b[k];
      if (!u !== !v) return false;
      if (u) for (let i = 0; i < 3; i++) if (u[i] !== v[i]) return false;
    }
    return true;
  }
  const sameList = (a, b) => a.length === b.length && a.every((q, i) => sameShape(q, b[i]));
  /* An imported machine comes with the profile, which is copied for every plan a worker makes. The same shapes get the
     same number, so the plans share the model. */
  function idOf(list) {
    let id = IDS.get(list);
    if (id) return id;
    const k = RECENT.findIndex((x) => sameList(x.list, list));
    const entry = k >= 0 ? RECENT.splice(k, 1)[0] : { id: ++lastId, list };
    RECENT.push(entry);
    if (RECENT.length > 8) RECENT.shift();
    id = entry.id;
    IDS.set(list, id);
    return id;
  }
  /**
   * The machine a profile asks for, as a short text: two profiles with the same text have the same shapes.
   * @param {any} P
   * @returns {string}
   */
  function machineId(P) {
    if (P.model && P.model.length) return 'c' + idOf(P.model);
    return !P.simpleModel && builtin ? 'b' + generation : 'd';
  }
  /**
   * The shapes of the machine a profile asks for.
   * @param {any} P
   * @returns {any[]}
   */
  const machineShapes = (P) =>
    P.model && P.model.length ? P.model : !P.simpleModel && builtin ? builtin : DEFAULT_MODEL;

  /* ---------------- shapes, clusters and how far they reach ---------------- */
  function withBox(q, id) {
    q.id = id;
    if (q.t !== 'cyl') {
      q.bmin = q.min;
      q.bmax = q.max;
      return q;
    }
    const [i1, i2] = [0, 1, 2].filter((k) => k !== q.ax);
    q.i1 = i1;
    q.i2 = i2;
    q.bmin = [0, 0, 0];
    q.bmax = [0, 0, 0];
    q.bmin[q.ax] = q.lo;
    q.bmax[q.ax] = q.hi;
    q.bmin[i1] = q.c[0] - q.r;
    q.bmax[i1] = q.c[0] + q.r;
    q.bmin[i2] = q.c[1] - q.r;
    q.bmax[i2] = q.c[1] + q.r;
    return q;
  }
  function boxOf(prims) {
    const bmin = [Infinity, Infinity, Infinity],
      bmax = [-Infinity, -Infinity, -Infinity];
    for (const q of prims)
      for (let k = 0; k < 3; k++) {
        bmin[k] = Math.min(bmin[k], q.bmin[k]);
        bmax[k] = Math.max(bmax[k], q.bmax[k]);
      }
    return { bmin, bmax };
  }
  const byGroup = () => ({ fixed: [], head: [], lift: [], disc: [] });
  /* clusters: boxes of one imported part share a bounding box, so far-away parts are skipped in one test */
  function clustersOf(prims, g) {
    const by = new Map();
    for (const q of prims) {
      const key = q.part != null ? 'p' + q.part : 'q' + q.id;
      if (by.has(key)) by.get(key).push(q);
      else by.set(key, [q]);
    }
    return [...by.values()].map((list) => {
      const c = /** @type {any} */ ({ g, ...boxOf(list), prims: list });
      if (list.length > 12) c.kids = halves(list, g);
      return c;
    });
  }
  /* parts made of many boxes get sub-clusters of up to 10 boxes (split at the median along the longest side), so a
     wire segment near one corner of the head plate doesn't test every box of it */
  function halves(prims, g) {
    const c = { g, ...boxOf(prims), prims };
    if (prims.length <= 10) return [c];
    const side = (k) => c.bmax[k] - c.bmin[k],
      ax = [0, 1, 2].reduce((a, k) => (side(k) > side(a) ? k : a), 0),
      mid = (q) => (q.bmin[ax] + q.bmax[ax]) / 2,
      sorted = prims.slice().sort((p, q) => mid(p) - mid(q)),
      h = sorted.length >> 1;
    return [...halves(sorted.slice(0, h), g), ...halves(sorted.slice(h), g)];
  }
  /* how far these shapes reach from the head's and the disc's axis with the pins anywhere on their way, and how far they
     move per mm of pin lift (lk, kept on each shape) */
  function reachOf(prims, P) {
    const out = { Rhead: 0, Rdisc: 0, Klift: 1 };
    for (const q of prims) {
      if (q.g === 'fixed') continue;
      if (q.g === 'disc') discReach(q, P, out);
      else headReach(q, P, out);
      if (q.lk > out.Klift) out.Klift = q.lk;
    }
    return out;
  }
  /* how far a disc part gets from the disc's axis: an upright cylinder its far side, anything else (a cylinder that lies
     flat, too) the corners of its box */
  function farFromAxis(q) {
    if (q.t === 'cyl' && q.ax === 2) return Math.hypot(q.c[0], q.c[1]) + q.r;
    return Math.hypot(
      Math.max(Math.abs(q.bmin[0]), Math.abs(q.bmax[0])),
      Math.max(Math.abs(q.bmin[1]), Math.abs(q.bmax[1])),
    );
  }
  function discReach(q, P, out) {
    const arm = liftArm(P),
      px = P.liftPivotX || 0,
      pz = P.liftPivotZ || 0,
      rr = farFromAxis(q);
    out.Rdisc = Math.max(out.Rdisc, rr);
    /* a tilting arm moves a point by its distance from the pivot times the tilt (lk per mm of Y) */
    const z = Math.max(Math.abs(q.bmin[2] - pz), Math.abs(q.bmax[2] - pz));
    q.lk = arm ? Math.hypot(rr + Math.abs(px), z) / arm : 1;
    const up = arm ? P.lift * q.lk : 0;
    for (const at of [q.bmin[2] - P.lift * q.lk, q.bmax[2] + up])
      out.Rhead = Math.max(out.Rhead, Math.hypot(rr, at));
  }
  function headReach(q, P, out) {
    const arm = liftArm(P),
      px = P.liftPivotX || 0,
      pz = P.liftPivotZ || 0;
    let down = 0,
      up = 0;
    if (q.g === 'lift') {
      let far = 0;
      if (arm)
        for (const x of [q.bmin[0], q.bmax[0]])
          for (const z of [q.bmin[2], q.bmax[2]]) far = Math.max(far, Math.hypot(x - px, z - pz));
      q.lk = arm ? far / arm : 1;
      down = P.lift * q.lk;
      up = arm ? down : 0;
    }
    for (const y of [q.bmin[1], q.bmax[1]])
      for (const z of [q.bmin[2], q.bmin[2] - down, q.bmax[2], q.bmax[2] + up])
        out.Rhead = Math.max(out.Rhead, Math.hypot(y, z));
  }
  /* clusters move as fast as their fastest shape */
  function clusterLift(c) {
    c.lk = Math.max(...c.prims.map((q) => q.lk || 1));
    if (c.kids) c.kids.forEach(clusterLift);
  }
  /* a list of shapes with everything the collision check needs to know of them */
  function assemble(prims, P) {
    const groups = byGroup(),
      clusters = byGroup(),
      reach = reachOf(prims, P);
    for (const q of prims) groups[q.g].push(q);
    for (const g in groups) clusters[g] = clustersOf(groups[g], g);
    for (const g of ['lift', 'disc']) clusters[g].forEach(clusterLift);
    return { prims, groups, clusters, ...reach };
  }

  /* ---------------- one model per tooling ---------------- */
  /* the machine's own shapes: the same for every wire, and changed only by where the pin lift's pivot is */
  /** @type {Map<string, any>} */
  const SHARED = new Map(),
    /** @type {Map<string, Model>} */
    MODELS = new Map(),
    KEEP = 16;
  function remember(map, key, make) {
    const hit = map.get(key);
    if (hit) return hit;
    const v = make();
    map.set(key, v);
    if (map.size > KEEP) map.delete(map.keys().next().value);
    return v;
  }
  function sharedModel(P) {
    const key = [machineId(P), P.lift, P.liftPivotX, P.liftPivotZ, liftArm(P)].join('|');
    return remember(SHARED, key, () =>
      assemble(
        machineShapes(P).map((q, i) => withBox({ ...q }, i)),
        P,
      ),
    );
  }
  /* the shapes that come from the profile and the tooling */
  function toolShapes(P, T, firstId) {
    const y = P.pinR * Math.sin(P.pinAng * DEG),
      x = P.pinR * Math.cos(P.pinAng * DEG),
      disc = { g: 'disc', t: 'cyl', ax: 2, gen: true },
      pin = { ...disc, r: T.hr, lo: P.discTop, hi: P.pinTop, pin: true };
    return [
      {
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
      },
      { ...disc, n: 'Bend disc', c: [0, 0], r: P.discR, lo: P.discTop - P.discThk, hi: P.discTop },
      { ...pin, n: 'Pin +Y', c: [x, y] },
      { ...pin, n: 'Pin −Y', c: [x, -y] },
      {
        n: 'Table',
        g: 'fixed',
        t: 'box',
        min: [-4000, -4000, P.tableZ - 500],
        max: [P.tableEdge, 4000, P.tableZ],
        gen: true,
        table: true,
      },
    ].map((q, i) => withBox(q, firstId + i));
  }
  /**
   * The collision model for a profile and a tooling. Kept for the most recent ones, so plans of the same wire share it.
   * @param {any} P machine profile
   * @param {{bushOD: number, hr: number}} T tooling
   * @returns {Model}
   */
  function buildModel(P, T) {
    const key = [
      machineId(P),
      P.pinR,
      P.pinAng,
      P.pinTop,
      P.lift,
      P.liftPivotX,
      P.liftPivotZ,
      P.discR,
      P.discTop,
      P.discThk,
      P.bushOut,
      P.tableZ,
      P.tableEdge,
      T.bushOD,
      T.hr,
    ].join('|');
    return remember(MODELS, key, () => {
      const shared = sharedModel(P),
        tool = assemble(toolShapes(P, T, shared.prims.length), P),
        groups = byGroup(),
        clusters = byGroup();
      for (const g in groups) {
        groups[g] = shared.groups[g].concat(tool.groups[g]);
        clusters[g] = shared.clusters[g].concat(tool.clusters[g]);
      }
      return {
        prims: shared.prims.concat(tool.prims),
        groups,
        clusters,
        Rhead: Math.max(shared.Rhead, tool.Rhead),
        Rdisc: Math.max(shared.Rdisc, tool.Rdisc),
        Klift: Math.max(shared.Klift, tool.Klift),
        lift: P.lift,
        shared,
      };
    });
  }

  const API = {
    DEFAULT_MODEL,
    buildModel,
    cleanModel,
    machineId,
    machineShapes,
    modelGen,
    partName,
    setBuiltinModel,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.WBSimModel = API;
})(typeof window !== 'undefined' ? window : globalThis);
