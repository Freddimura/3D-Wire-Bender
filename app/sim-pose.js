/* Wire Bender planner (sim.js), part: where the wire is, seen from each group of machine parts, at any moment of a move,
   and which way it goes from there. The whole-move check (sim-clear.js) works from it.
   No DOM; also runs in Node and in the planning worker. */
(function (root) {
  'use strict';
  const load = typeof require !== 'undefined' ? require : null;
  const { DEG } = root.WBSimVector || load('./sim-vector.js');
  const { liftArm, liftPose } = root.WBSimKinematics || load('./sim-kinematics.js');
  const { DISC, LIFT, HEAD, FIXED, flatModel } = root.WBSimShapes || load('./sim-shapes.js');

  /* ---------------- the wire as numbers side by side ---------------- */
  const CUT = 40 /* mm: longer wire segments are cut into pieces, so that their boxes stay small */,
    RUN = 12 /* mm and pieces in one chunk, at most */,
    COUNT = 24,
    ON_AXIS = 1e-7;
  class FlatWire {
    /** @param {number} room for this many points */
    constructor(room) {
      this.n = 0; // how many points
      this.xyz = new Float64Array(3 * room); // the points
      this.lam = new Float64Array(room); // wire length from the die to each point
      /* long wire segments are cut into pieces: the points where the whole segment of piece i starts and ends */
      this.beg = new Int32Array(room);
      this.end = new Int32Array(room);
      this.axis = 0; // the wire lies on the feed axis up to this point
      /* chunks: short runs of wire that are looked at together. The first ones (straight) are on the feed axis. */
      this.nc = 0;
      this.straight = 0;
      this.from = new Int32Array(room); // first and last point
      this.to = new Int32Array(room);
      this.far = new Float64Array(room); // farthest from the feed axis
      this.wide = new Float64Array(room); // and along it, from the die
      /** @type {WireNote | null} */
      this.owner = null;
    }
  }
  /**
   * @typedef {object} WireNote what is known of a wire
   * @property {FlatWire | null} still as it is
   * @property {FlatWire | null} fed with the die's end in front (for feeding)
   * @property {number} A with the head at this angle
   * @property {number} head it keeps this far (mm) from the head and from what stands still
   * @property {number} Y and with the pins at this height
   * @property {number} lift this far from the arm
   */
  /** @type {WeakMap<object, WireNote>} */
  const NOTES = new WeakMap();
  /* the flat copies made last; the oldest makes room for a new one */
  const KEEP = 256;
  /** @type {FlatWire[]} */
  const RING = [];
  let turn = 0;
  function recycled(room) {
    const k = turn++ % KEEP,
      w = RING[k];
    if (w && w.owner) {
      if (w.owner.still === w) w.owner.still = null;
      if (w.owner.fed === w) w.owner.fed = null;
    }
    return w && w.lam.length >= room ? w : (RING[k] = new FlatWire(Math.max(48, 2 * room)));
  }
  /** @param {object} W @returns {WireNote} */
  function wireNote(W) {
    let note = NOTES.get(W);
    if (!note) {
      note = { still: null, fed: null, A: NaN, head: -Infinity, Y: NaN, lift: -Infinity };
      NOTES.set(W, note);
    }
    return note;
  }
  /**
   * @param {{p: number[][], lam: number[]}} W
   * @param {boolean} fed the wire is about to move along the feed axis: its start stays at the die, the rest moves
   * @param {number} rn
   * @returns {FlatWire}
   */
  function flatWire(W, fed, rn) {
    const note = wireNote(W),
      known = fed ? note.fed : note.still;
    if (known) return known;
    const w = flatten(W, fed, rn);
    w.owner = note;
    if (fed) note.fed = w;
    else note.still = w;
    return w;
  }
  const nearAxis = (q) => Math.abs(q[1]) < 1e-9 && Math.abs(q[2]) < 1e-9;
  function putPoint(w, x, y, z, l) {
    const i = w.n++;
    w.xyz[3 * i] = x;
    w.xyz[3 * i + 1] = y;
    w.xyz[3 * i + 2] = z;
    w.lam[i] = l;
  }
  /* the next point of the wire, with the long way there cut into pieces */
  function putNext(w, q, l) {
    const { xyz } = w,
      a = w.n - 1,
      x = xyz[3 * a],
      y = xyz[3 * a + 1],
      z = xyz[3 * a + 2],
      l0 = w.lam[a],
      dx = q[0] - x,
      dy = q[1] - y,
      dz = q[2] - z,
      sq = dx * dx + dy * dy + dz * dz,
      parts = sq > CUT * CUT ? Math.ceil(Math.sqrt(sq) / CUT) : 1;
    for (let k = 1; k <= parts; k++) {
      w.beg[a + k - 1] = a;
      w.end[a + k - 1] = a + parts;
      const u = k / parts;
      if (k < parts) putPoint(w, x + dx * u, y + dy * u, z + dz * u, l0 + (l - l0) * u);
    }
    putPoint(w, q[0], q[1], q[2], l);
  }
  function flatten(W, fed, rn) {
    const { p, lam } = W,
      last = p.length - 1,
      w = recycled(p.length + 2 + Math.ceil(lam[last] / CUT));
    w.n = 0;
    let i = 0;
    if (fed) {
      putPoint(w, -rn, 0, 0, 0);
      if (last > 0 && nearAxis(p[0]) && nearAxis(p[1])) i = 1;
    } else {
      putPoint(w, p[0][0], p[0][1], p[0][2], lam[0]);
      i = 1;
    }
    for (; i <= last; i++) putNext(w, p[i], lam[i]);
    chunks(w);
    return w;
  }
  function chunks(w) {
    const { n, xyz } = w,
      onAxis = (i) => Math.abs(xyz[3 * i + 1]) < ON_AXIS && Math.abs(xyz[3 * i + 2]) < ON_AXIS;
    let axis = 0;
    if (onAxis(0)) while (axis < n - 1 && onAxis(axis + 1)) axis++;
    w.axis = axis;
    w.nc = 0;
    w.straight = 0;
    let a = 0,
      len = 0;
    for (let i = 0; i < n - 1; i++) {
      const j = 3 * i,
        dx = xyz[j + 3] - xyz[j],
        dy = xyz[j + 4] - xyz[j + 1],
        dz = xyz[j + 5] - xyz[j + 2],
        l = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (i > a && (len + l > RUN || i - a >= COUNT || i === axis)) {
        closeChunk(w, a, i);
        a = i;
        len = 0;
      }
      if (i === axis) w.straight = w.nc;
      len += l;
    }
    if (n - 1 > a) closeChunk(w, a, n - 1);
    if (axis === n - 1) w.straight = w.nc;
  }
  function closeChunk(w, a, b) {
    const { xyz } = w,
      c = w.nc++;
    let far = 0,
      wide = 0;
    for (let i = a; i <= b; i++) {
      const x = Math.abs(xyz[3 * i]),
        y = xyz[3 * i + 1],
        z = xyz[3 * i + 2],
        q = y * y + z * z;
      if (q > far) far = q;
      if (x > wide) wide = x;
    }
    w.from[c] = a;
    w.to[c] = b;
    w.far[c] = Math.sqrt(far) + ON_AXIS;
    w.wide[c] = wide + ON_AXIS;
  }

  /* ---------------- the move ---------------- */
  const MOVE = {
    /** @type {any} */ path: null,
    /** @type {any} */ P: null,
    /** @type {any} */ T: null,
    /** @type {any} */ F: null,
    /** @type {any} */ tree: null,
    /** @type {FlatWire} */ wire: new FlatWire(1),
    fed: false /* the wire moves along the feed axis */,
    bent: false /* the wire is being laid round the die */,
    bends: false /* the move of a bend, or of its release */,
    /* speeds: per unit of the move (0 to 1), signed */
    x: 0.5,
    turn: 0.5,
    tilt: 0.5,
    rise: 0.5,
    disc: 0.5,
    arm: 0.5,
    /* the bend: side, radius, start of the bend */
    s: 1,
    Rc: 0.5,
    rn: 0.5,
    /* the leg's largest movement against the disc's */
    lead: 0.5,
    /* the pivot of the arm, and how far (rad) the arm leans at most during the move */
    px: 0.5,
    pz: 0.5,
    lean: 0.5,
  };
  /* what doesn't change during the move */
  const STILL = { ca: 0.5, sa: 0.5, lc: 0.5, ls: 0.5, cz: 0.5, sz: 0.5 };
  /**
   * Gets ready to look at a move.
   * @param {any} path the move's path (sim.js pathOf)
   * @param {{P: any, T: any, M: any}} ctx
   */
  function setMove(path, ctx) {
    const { P, T } = ctx,
      M = MOVE;
    M.path = path;
    M.P = P;
    M.T = T;
    M.F = flatModel(ctx.M);
    M.tree = M.F.tree;
    M.bends = !!path.bend;
    M.bent = false;
    M.x = path.bend ? 0 : path.dX;
    M.fed = M.x !== 0;
    M.turn = path.dA * DEG;
    M.disc = path.bend ? 0 : path.dZ * DEG;
    M.arm = liftArm(P);
    M.tilt = M.arm ? -path.dY / M.arm : 0;
    M.rise = M.arm ? 0 : path.dY;
    M.s = path.s || 1;
    M.Rc = T.Rc;
    M.rn = T.rn;
    M.lead = path.lead || 1;
    M.wire = flatWire(path.W, M.fed, T.rn);
    STILL.ca = Math.cos(path.A * DEG);
    STILL.sa = Math.sin(path.A * DEG);
    const L = liftPose(path.Y, P),
      to = Math.abs(P.lift - path.Y - path.dY),
      from = Math.abs(P.lift - path.Y);
    STILL.lc = L.c;
    STILL.ls = L.s;
    M.px = Math.abs(L.px);
    M.pz = Math.abs(L.pz);
    M.lean = M.arm ? (from > to ? from : to) / M.arm : 0;
    STILL.cz = Math.cos(path.Z * DEG);
    STILL.sz = Math.sin(path.Z * DEG);
  }
  /* the leg's angle (rad) at time t of a bend */
  function legAt(t) {
    const p = MOVE.path,
      z = p.z0 + p.dz * t;
    return Math.min(p.amax, Math.max(0, Math.max(p.floor, p.leg(z)))) * DEG;
  }

  /* ---------------- where everything is at one moment ---------------- */
  /* For each group of parts (its frame) three rows of four numbers: a point of the wire as it is at the start of the move
     (x, y, z, 1) times a row is one coordinate in that frame. go: the same for the speed. While the wire is bent, speed
     is per radian of the leg's angle, and the disc's turn counts apart (z0, z1). */
  class Pose {
    constructor() {
      this.at = new Float64Array(48);
      this.go = new Float64Array(48);
      this.done = 0;
      this.node = -1;
      this.t = 0.5;
      this.t0 = 0.5;
      this.t1 = 0.5;
      this.leg = 0.5;
      this.leg0 = 0.5;
      this.leg1 = 0.5;
      /* from here to both ends of the stretch: movement (time, or the leg's angle) and the disc's own turn */
      this.e0 = 0.5;
      this.e1 = 0.5;
      this.z0 = 0.5;
      this.z1 = 0.5;
    }
  }
  /**
   * The middle of a stretch of the move.
   * @param {Pose} at filled in
   * @param {number} t0 the stretch
   * @param {number} t1
   * @param {number} leg0 the leg's angle at its ends (bent wire)
   * @param {number} leg1
   */
  function setPose(at, t0, t1, leg0, leg1) {
    at.done = 0;
    at.t = (t0 + t1) / 2;
    at.leg = MOVE.bent ? legAt(at.t) : 0;
    setSpan(at, t0, t1, leg0, leg1);
  }
  /** The same moment, seen as part of another stretch. */
  function setSpan(at, t0, t1, leg0, leg1) {
    const { t, leg } = at;
    at.t0 = t0;
    at.t1 = t1;
    at.leg0 = leg0;
    at.leg1 = leg1;
    at.z0 = 0;
    at.z1 = 0;
    if (MOVE.bent) {
      const p = MOVE.path,
        dz = p.s * p.dz * DEG;
      at.e0 = leg0 - leg;
      at.e1 = leg1 - leg;
      at.z0 = dz * (t0 - t);
      at.z1 = dz * (t1 - t);
    } else {
      at.e0 = t0 - t;
      at.e1 = t1 - t;
    }
  }
  /* rows of a frame, turned by an angle with cosine c and sine s: to = c * a + s * b */
  function mix(m, to, c, a, s, b) {
    m[to] = c * m[a] + s * m[b];
    m[to + 1] = c * m[a + 1] + s * m[b + 1];
    m[to + 2] = c * m[a + 2] + s * m[b + 2];
    m[to + 3] = c * m[a + 3] + s * m[b + 3];
  }
  function put(m, o, a, b, c, d) {
    m[o] = a;
    m[o + 1] = b;
    m[o + 2] = c;
    m[o + 3] = d;
  }
  function headFrame(at) {
    const { at: m, go: v } = at,
      o = 12 * HEAD;
    if (MOVE.bent) {
      const { ca, sa } = STILL,
        { s, Rc, rn } = MOVE,
        c = Math.cos(at.leg),
        n = s * Math.sin(at.leg),
        /* the end of the arc, and where the wire that is there now was before the bend */
        ex = -rn + Rc * s * n,
        ey = s * Rc * (1 - c),
        px = -rn + Rc * at.leg;
      put(m, o, c, -n * ca, -n * sa, ex - px * c);
      put(m, o + 4, n, c * ca, c * sa, ey - px * n);
      put(m, o + 8, 0, -sa, ca, 0);
      put(v, o, -s * n, -s * c * ca, -s * c * sa, s * px * n);
      put(v, o + 4, s * c, -s * n * ca, -s * n * sa, -s * px * c);
      put(v, o + 8, 0, 0, 0, 0);
      return;
    }
    let { ca, sa } = STILL;
    const w = MOVE.turn;
    if (w) {
      const A = MOVE.path.A * DEG + w * at.t;
      ca = Math.cos(A);
      sa = Math.sin(A);
    }
    put(m, o, 1, 0, 0, MOVE.x * at.t);
    put(m, o + 4, 0, ca, sa, 0);
    put(m, o + 8, 0, -sa, ca, 0);
    put(v, o, 0, 0, 0, MOVE.x);
    put(v, o + 4, 0, -sa * w, ca * w, 0);
    put(v, o + 8, 0, -ca * w, -sa * w, 0);
  }
  function fixedFrame(at) {
    const { at: m, go: v } = at,
      o = 12 * FIXED,
      h = 12 * HEAD;
    if (MOVE.bent) {
      const { ca, sa } = STILL;
      frame(at, HEAD);
      for (const a of [m, v]) {
        mix(a, o, 1, h, 0, h);
        mix(a, o + 4, ca, h + 4, -sa, h + 8);
        mix(a, o + 8, sa, h + 4, ca, h + 8);
      }
      return;
    }
    put(m, o, 1, 0, 0, MOVE.x * at.t);
    put(m, o + 4, 0, 1, 0, 0);
    put(m, o + 8, 0, 0, 1, 0);
    put(v, o, 0, 0, 0, MOVE.x);
    put(v, o + 4, 0, 0, 0, 0);
    put(v, o + 8, 0, 0, 0, 0);
  }
  function liftFrame(at) {
    const { at: m, go: v } = at,
      { path, P } = MOVE,
      o = 12 * LIFT,
      h = 12 * HEAD,
      L = liftPose(path.Y + path.dY * at.t, P);
    mix(m, o, L.c, h, -L.s, h + 8);
    mix(m, o + 4, 1, h + 4, 0, h);
    mix(m, o + 8, L.s, h, L.c, h + 8);
    m[o + 3] += L.px - L.c * L.px + L.s * (L.pz + L.dz);
    m[o + 11] += L.pz - L.s * L.px - L.c * (L.pz + L.dz);
    mix(v, o, L.c, h, -L.s, h + 8);
    mix(v, o + 4, 1, h + 4, 0, h);
    mix(v, o + 8, L.s, h, L.c, h + 8);
    const w = MOVE.tilt;
    if (w) {
      for (let k = 0; k < 4; k++) {
        v[o + k] -= w * (m[o + 8 + k] - (k === 3 ? L.pz : 0));
        v[o + 8 + k] += w * (m[o + k] - (k === 3 ? L.px : 0));
      }
    }
    v[o + 11] -= MOVE.rise;
  }
  function discFrame(at) {
    const { at: m, go: v } = at,
      p = MOVE.path,
      l = 12 * LIFT;
    let { cz, sz } = STILL;
    if (MOVE.bends || MOVE.disc) {
      const Z = (MOVE.bends ? p.zs + p.s * (p.z0 + p.dz * at.t) : p.Z + p.dZ * at.t) * DEG;
      cz = Math.cos(Z);
      sz = Math.sin(Z);
    }
    for (const a of [m, v]) {
      mix(a, 0, cz, l, sz, l + 4);
      mix(a, 4, -sz, l, cz, l + 4);
      mix(a, 8, 1, l + 8, 0, l);
    }
    const w = MOVE.disc;
    if (w)
      for (let k = 0; k < 4; k++) {
        const x = m[k];
        v[k] += w * m[4 + k];
        v[4 + k] -= w * x;
      }
  }
  /** Works out the frame of group f at this moment, once. */
  function frame(at, f) {
    const bit = 1 << f;
    if (at.done & bit) return;
    at.done |= bit;
    if (f === FIXED) fixedFrame(at);
    else if (f === HEAD) headFrame(at);
    else if (f === LIFT) {
      frame(at, HEAD);
      liftFrame(at);
    } else {
      frame(at, LIFT);
      discFrame(at);
    }
  }

  const API = { MOVE, STILL, Pose, wireNote, flatWire, setMove, setPose, setSpan, legAt, frame };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.WBSimPose = API;
})(typeof window !== 'undefined' ? window : globalThis);
