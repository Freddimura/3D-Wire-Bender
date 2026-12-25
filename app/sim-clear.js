/* Wire Bender planner (sim.js), part: does the wire keep a distance from the machine during a whole move? One check of the
   move instead of a step by step simulation: a box around each run of wire, as it moves, against a tree of boxes round
   the machine's parts, and where that is too rough, a plane between the wire and the part that the wire stays behind.
   No DOM; also runs in Node and in the planning worker. */
(function (root) {
  'use strict';
  const load = typeof require !== 'undefined' ? require : null;
  const { DEG } = root.WBSimVector || load('./sim-vector.js');
  const { liftPose } = root.WBSimKinematics || load('./sim-kinematics.js');
  const { DISC, LIFT, HEAD, FIXED, DIE, PIN } = root.WBSimShapes || load('./sim-shapes.js');
  const { exact, exactCyl, RUN } = root.WBSimSweep || load('./sim-sweep.js');
  const { MOVE, STILL, Pose, wireNote, setMove, setPose, legAt, frame } = root.WBSimPose || load('./sim-pose.js');

  const TOL = 1e-8 /* mm: what rounding can make of a distance in the simulation, with room to spare */,
    ARC_STEP = 8 * DEG /* the simulation bends the wire in steps of up to this angle */,
    ARC_SLACK = 0.005 /* of the bend radius: how much rounder the arc is than those steps */,
    DEEPEST = 16 /* halvings of a move */,
    CACHED = 1 << 7 /* poses kept: the first halvings */;

  /* what the check is about */
  const ASK = {
    mm: 0.5,
    want: 0.5 /* from the wire's centre line to a part */,
    wantPin: 0.5 /* to a pin the wire lies beside on purpose */,
    fork: 0.5 /* wire up to this length lies between the pins */,
    /** @type {number | null} */ arc: 0.5 /* where the last bend ends (the wire up to there lies on the die) */,
    pushing: false,
    nozzle: 0.5,
    die: 0.5,
    groups: 15,
    all: 15 /* before what is known was left out */,
    from: 0.5 /* the stretch of the move being looked at */,
    to: 0.5,
    leg0: 0.5,
    leg1: 0.5,
    stamp: 0,
    open: false /* something stayed undecided */,
    nc: 0,
  };
  /* what came too close, and when */
  const HIT = { t: 0.5, piece: 0, shape: 0, f: 0, axis: false, want: 0.5, seen: false };
  const STATS = { boxes: 0, planes: 0, poses: 0 };

  /* ---------------- poses at the middle of each stretch ---------------- */
  /* stretches are numbered 1 (the whole), 2 and 3 (its halves), 4 to 7 (their halves) and so on */
  class Stretch extends Pose {
    constructor() {
      super();
      this.stamp = 0;
      this.serial = 0;
      /* wire up to these lengths (at the start of the move) doesn't count, or lies between the pins */
      this.nozzle = 0.5;
      this.die = 0.5;
      this.fork = 0.5;
    }
  }
  const POSES = Array.from({ length: CACHED + DEEPEST + 2 }, () => new Stretch());
  let serial = 0;
  function stretch(k, depth) {
    const at = POSES[k < CACHED ? k : CACHED + depth];
    if (at.node === k && at.stamp === ASK.stamp) return at;
    at.node = k;
    at.stamp = ASK.stamp;
    at.serial = ++serial;
    if (k === 1) setPose(at, ASK.from, ASK.to, ASK.leg0, ASK.leg1);
    else {
      const up = stretch(k >> 1, depth - 1);
      if (k & 1) setPose(at, up.t, up.t1, up.leg, up.leg1);
      else setPose(at, up.t0, up.t, up.leg0, up.leg);
    }
    lengths(at);
    STATS.poses++;
    return at;
  }
  function lengths(at) {
    if (MOVE.bent) {
      const a = at.leg0 < at.leg1 ? at.leg0 : at.leg1,
        b = at.leg0 < at.leg1 ? at.leg1 : at.leg0;
      at.nozzle = ASK.nozzle;
      at.die = MOVE.Rc * a + ASK.die;
      at.fork = MOVE.Rc * b < ASK.fork ? ASK.fork : -Infinity;
      return;
    }
    const a = MOVE.x * at.t0,
      b = MOVE.x * at.t1,
      most = a > b ? a : b;
    at.nozzle = ASK.nozzle - most;
    at.die = ASK.arc != null ? ASK.arc + ASK.die : MOVE.rn + 1 - most;
    at.fork = ASK.fork - most;
  }

  /* ---------------- how a chunk's way can curve ---------------- */
  const MAXC = 1 << 12;
  /* second derivative of a point's way in each frame, at most: along the move (or the leg's angle), and for a bend with
     the disc's turn: mixed and alone */
  const KA = new Float64Array(4 * MAXC),
    KM = new Float64Array(MAXC),
    KZ = new Float64Array(MAXC);
  const CURVED = new Float64Array(MAXC); // worked out for this part of the move
  function curves(c) {
    CURVED[c] = ASK.stamp;
    const { wire, x, bent, Rc, rn, lean, px, pz } = MOVE,
      axis = c === ASK.nc,
      q = axis ? 0 : wire.far[c],
      wide = (axis ? Math.abs(wire.xyz[3 * wire.axis]) + rn : wire.wide[c]) + Math.abs(x),
      toPivot = Math.sqrt((wide + px) * (wide + px) + (q + pz) * (q + pz)),
      toDisc = Math.sqrt(wide * wide + q * q) + lean * toPivot,
      o = 4 * c;
    KM[c] = 0;
    KZ[c] = 0;
    if (bent) {
      const along = wide + rn + Rc * MOVE.path.amax * DEG,
        r = Math.sqrt(along * along + q * q);
      KA[o + DISC] = KA[o + LIFT] = KA[o + HEAD] = KA[o + FIXED] = r + Rc;
      KM[c] = r;
      KZ[c] = toDisc;
      return;
    }
    const a = Math.abs(MOVE.turn),
      b = Math.abs(MOVE.tilt),
      z = Math.abs(MOVE.disc),
      v = Math.abs(x) + a * q,
      k = a * a * q,
      kl = k + 2 * b * v + b * b * toPivot;
    KA[o + FIXED] = 0;
    KA[o + HEAD] = k;
    KA[o + LIFT] = kl;
    KA[o + DISC] = kl + 2 * z * (v + b * toPivot + Math.abs(MOVE.rise)) + z * z * toDisc;
  }
  /* what that adds to a straight way until the farther end of the stretch */
  function bulge(at, c, f) {
    if (CURVED[c] !== ASK.stamp) curves(c);
    const e = Math.max(Math.abs(at.e0), Math.abs(at.e1)),
      k = KA[4 * c + f] * e * e * 0.5;
    if (f !== DISC || !MOVE.bent) return k;
    const z = Math.max(Math.abs(at.z0), Math.abs(at.z1));
    return k + KM[c] * e * z + KZ[c] * z * z * 0.5;
  }

  /* ---------------- wire points and their speeds ---------------- */
  const MOST = 64; // points of a chunk or an arc
  const Q = new Float64Array(3 * MOST),
    V = new Float64Array(3 * MOST);
  /* the first point of chunk c that counts somewhere in the stretch: past the die's end, and not in the arc */
  function startOf(at, c) {
    const { lam, end, from, to } = MOVE.wire,
      b = to[c],
      cut = MOVE.bent ? MOVE.Rc * (at.leg0 < at.leg1 ? at.leg0 : at.leg1) : -Infinity;
    let a = from[c];
    while (a < b && (lam[end[a]] <= at.nozzle || lam[a + 1] <= cut)) a++;
    return a;
  }
  function place(at, f, a, b) {
    frame(at, f);
    const { at: m, go: v } = at,
      { xyz } = MOVE.wire,
      o = 12 * f;
    for (let i = a, j = 3 * a, k = 0; i <= b; i++, j += 3, k += 3) {
      const x = xyz[j],
        y = xyz[j + 1],
        z = xyz[j + 2];
      Q[k] = m[o] * x + m[o + 1] * y + m[o + 2] * z + m[o + 3];
      Q[k + 1] = m[o + 4] * x + m[o + 5] * y + m[o + 6] * z + m[o + 7];
      Q[k + 2] = m[o + 8] * x + m[o + 9] * y + m[o + 10] * z + m[o + 11];
      V[k] = v[o] * x + v[o + 1] * y + v[o + 2] * z + v[o + 3];
      V[k + 1] = v[o + 4] * x + v[o + 5] * y + v[o + 6] * z + v[o + 7];
      V[k + 2] = v[o + 8] * x + v[o + 9] * y + v[o + 10] * z + v[o + 11];
    }
    if (MOVE.bent) clipStart(at, f, a);
  }
  /* wire that has gone into the arc by the start of the stretch is not on the leg any more */
  function clipStart(at, f, a) {
    const { wire, Rc, rn } = MOVE,
      cut = Rc * (at.leg0 < at.leg1 ? at.leg0 : at.leg1);
    if (!(wire.lam[a] < cut)) return;
    axisPoint(at, f, cut - rn, 0);
  }
  /* point k: on the feed axis at x before the move */
  function axisPoint(at, f, x, k) {
    const { at: m, go: v } = at,
      o = 12 * f;
    for (let r = 0; r < 3; r++) {
      Q[3 * k + r] = m[o + 4 * r] * x + m[o + 4 * r + 3];
      V[3 * k + r] = v[o + 4 * r] * x + v[o + 4 * r + 3];
    }
  }
  /* the wire on the feed axis, from the die on (two points) */
  function placeAxis(at, f) {
    const { wire, fed, x } = MOVE,
      { at: m, go: v } = at,
      o = 12 * f;
    frame(at, f);
    axisPoint(at, f, wire.xyz[3 * wire.axis], 1);
    axisPoint(at, f, wire.xyz[0] - (fed ? x * at.t : 0), 0);
    /* its start stays at the die */
    if (fed) for (let r = 0; r < 3; r++) V[r] -= m[o + 4 * r] * x;
  }
  /* the arc of wire round the die, at its longest in the stretch, from where it is past the die's end. Returns how many
     points, 0 when nothing of it counts. */
  function placeArc(at, f) {
    const { s, Rc, rn } = MOVE,
      leg = Math.max(at.leg0, at.leg1),
      start = Math.max(0, ASK.nozzle / Rc - ARC_STEP),
      n = Math.max(2, Math.ceil((leg - start) / ARC_STEP)),
      { ca, sa } = STILL;
    if (leg * Rc <= ASK.nozzle) return 0;
    const L = f === LIFT ? liftPose(MOVE.path.Y, MOVE.P) : null;
    for (let i = 0; i <= n; i++) {
      const b = start + ((leg - start) * i) / n,
        x = -rn + Rc * Math.sin(b),
        y = s * Rc * (1 - Math.cos(b)),
        k = 3 * i;
      Q[k] = x;
      Q[k + 1] = y;
      Q[k + 2] = 0;
      if (f === FIXED) {
        Q[k + 1] = y * ca;
        Q[k + 2] = y * sa;
      } else if (L) {
        const h = x - L.px,
          v = -L.dz - L.pz;
        Q[k] = L.px + h * L.c - v * L.s;
        Q[k + 2] = L.pz + h * L.s + v * L.c;
      }
    }
    return n + 1;
  }

  /* ---------------- boxes round the wire's way ---------------- */
  const BOX = new Float64Array(24 * MAXC),
    BOX_AT = new Float64Array(4 * MAXC),
    LOOSE = new Float64Array(4 * MAXC) /* how much roomier than the wire the box is, across its way */;
  /* the box round chunk c during the stretch, in the frame of group f */
  function boxOf(at, c, f) {
    const cf = 4 * c + f;
    if (BOX_AT[cf] === at.serial) return;
    BOX_AT[cf] = at.serial;
    if (c === ASK.nc) {
      arcBox(at, f);
      return;
    }
    const o = 6 * cf,
      a = startOf(at, c),
      b = MOVE.wire.to[c];
    LOOSE[cf] = 0;
    if (a === b) {
      BOX[o] = BOX[o + 1] = BOX[o + 2] = Infinity;
      BOX[o + 3] = BOX[o + 4] = BOX[o + 5] = -Infinity;
      return;
    }
    place(at, f, a, b);
    const k = bulge(at, c, f),
      spin = f === DISC && MOVE.bent;
    let mid = 0,
      top = 0;
    for (let r = 0; r < 3; r++) {
      let lo = Infinity,
        hi = -Infinity,
        most = 0;
      for (let j = r, e = 3 * (b - a) + r; j <= e; j += 3) {
        const x = Q[j],
          d0 = V[j] * at.e0,
          d1 = V[j] * at.e1;
        let dn = d0 < d1 ? d0 : d1,
          up = d0 < d1 ? d1 : d0;
        if (spin && r < 2) {
          const w = r ? -Q[j - 1] : Q[j + 1],
            g0 = w * at.z0,
            g1 = w * at.z1;
          dn += g0 < g1 ? g0 : g1;
          up += g0 < g1 ? g1 : g0;
        }
        if (x + dn < lo) lo = x + dn;
        if (x + up > hi) hi = x + up;
        if (up - dn > most) most = up - dn;
      }
      BOX[o + r] = lo - k;
      BOX[o + 3 + r] = hi + k;
      if (most > top) {
        mid = top;
        top = most;
      } else if (most > mid) mid = most;
    }
    LOOSE[cf] = k + mid;
  }
  function arcBox(at, f) {
    const o = 6 * (4 * ASK.nc + f),
      n = placeArc(at, f);
    LOOSE[4 * ASK.nc + f] = 0;
    for (let r = 0; r < 3; r++) {
      let lo = Infinity,
        hi = -Infinity;
      for (let j = r; j < 3 * n; j += 3) {
        if (Q[j] < lo) lo = Q[j];
        if (Q[j] > hi) hi = Q[j];
      }
      BOX[o + r] = lo;
      BOX[o + 3 + r] = hi;
    }
  }
  function apartSq(a, i, b, j) {
    const x = b[j] > a[i + 3] ? b[j] - a[i + 3] : a[i] > b[j + 3] ? a[i] - b[j + 3] : 0,
      y = b[j + 1] > a[i + 4] ? b[j + 1] - a[i + 4] : a[i + 1] > b[j + 4] ? a[i + 1] - b[j + 4] : 0,
      z = b[j + 2] > a[i + 5] ? b[j + 2] - a[i + 5] : a[i + 2] > b[j + 5] ? a[i + 2] - b[j + 5] : 0;
    return x * x + y * y + z * z;
  }

  /* ---------------- one run of wire against one shape ---------------- */
  /* A round part that stands on the disc (a pin), seen in the frame of the arm: it only moves along a circle, however far
     from the disc the wire is. c: centre, radius, low and high end; r: its distance from the disc's axis. */
  const POST = { on: false, c: new Float64Array(5), r: 0.5 };
  function post(at, s) {
    const { path, bends, F } = MOVE,
      o = 5 * s,
      c = F.sCyl,
      Z = (bends ? path.zs + path.s * (path.z0 + path.dz * at.t) : path.Z + path.dZ * at.t) * DEG,
      cz = Math.cos(Z),
      sz = Math.sin(Z);
    POST.on = true;
    POST.c[0] = c[o] * cz - c[o + 1] * sz;
    POST.c[1] = c[o] * sz + c[o + 1] * cz;
    POST.c[2] = c[o + 2];
    POST.c[3] = c[o + 3];
    POST.c[4] = c[o + 4];
    POST.r = Math.sqrt(c[o] * c[o] + c[o + 1] * c[o + 1]);
  }
  /* the closest place at the moment looked at: wire piece (counted from the run's first), and the plane there */
  const NEAR = { i: 0, d: 0.5, x: 0.5, y: 0.5, z: 0.5, h: 0.5 };
  function nearest(n, s) {
    const F = MOVE.F,
      o = 6 * s;
    NEAR.d = Infinity;
    for (let i = 0; i < n - 1; i++) {
      if (POST.on) exactCyl(Q, i, 2, POST.c, 0);
      else {
        if (n > 2 && NEAR.d < Infinity && pieceGapSq(i, F.sBox, o) >= NEAR.d * NEAR.d) continue;
        exact(Q, i, F, s);
      }
      if (RUN.d < NEAR.d) {
        NEAR.d = RUN.d;
        NEAR.i = i;
        NEAR.x = Q[3 * i] + (Q[3 * i + 3] - Q[3 * i]) * RUN.at;
        NEAR.y = Q[3 * i + 1] + (Q[3 * i + 4] - Q[3 * i + 1]) * RUN.at;
        NEAR.z = Q[3 * i + 2] + (Q[3 * i + 5] - Q[3 * i + 2]) * RUN.at;
      }
    }
  }
  function pieceGapSq(i, b, o) {
    const j = 3 * i;
    let sum = 0;
    for (let r = 0; r < 3; r++) {
      const p = Q[j + r],
        q = Q[j + 3 + r],
        lo = p < q ? p : q,
        hi = p < q ? q : p,
        e = b[o + r] > hi ? b[o + r] - hi : lo > b[o + 3 + r] ? lo - b[o + 3 + r] : 0;
      sum += e * e;
    }
    return sum;
  }
  /* the plane across the shortest way from the shape to that place: its direction, and h, how far the shape reaches */
  function plane(s) {
    const F = MOVE.F,
      { d, x, y, z } = NEAR,
      o = 6 * s,
      b = F.sBox,
      axis = F.sAxis[s];
    let px = x < b[o] ? b[o] : x > b[o + 3] ? b[o + 3] : x,
      py = y < b[o + 1] ? b[o + 1] : y > b[o + 4] ? b[o + 4] : y,
      pz = z < b[o + 2] ? b[o + 2] : z > b[o + 5] ? b[o + 5] : z;
    if (axis >= 0) {
      const c = POST.on ? POST.c : F.sCyl,
        k = POST.on ? 0 : 5 * s,
        v = (axis === 0 ? y : x) - c[k],
        w = (axis === 2 ? y : z) - c[k + 1],
        rad = Math.sqrt(v * v + w * w),
        u = rad > c[k + 2] ? c[k + 2] / rad : 1,
        pv = c[k] + v * u,
        pw = c[k + 1] + w * u;
      if (axis === 0) py = pv;
      else px = pv;
      if (axis === 2) py = pw;
      else pz = pw;
      if (POST.on) pz = z < c[3] ? c[3] : z > c[4] ? c[4] : z;
    }
    NEAR.x = (x - px) / d;
    NEAR.y = (y - py) / d;
    NEAR.z = (z - pz) / d;
    NEAR.h = NEAR.x * px + NEAR.y * py + NEAR.z * pz;
  }
  /* the least of a * e' + b * z' while the leg's angle goes from 0 to e and the disc's from 0 to z: the leg never turns
     more than lead times as fast as the disc */
  function least(a, b, e, z) {
    const part = e / MOVE.lead,
      p = z < 0 ? -Math.abs(part) : Math.abs(part),
      full = a * e + b * z,
      late = b * (z - p),
      early = a * e + b * p;
    let m = full < 0 ? full : 0;
    if (late < m) m = late;
    if (early < m) m = early;
    return m;
  }
  /* Do the first n points in Q keep `want` from shape s? Returns 1 when that is certain up to the start of the stretch,
     2 up to its end, 3 for both. */
  function behind(at, n, s, want, c, f) {
    const { x, y, z, h } = NEAR,
      { e0, e1, z0, z1 } = at,
      spin = (f === DISC || POST.on) && MOVE.bent,
      /* how fast the plane follows a pin */
      pin = POST.on ? y * POST.c[0] - x * POST.c[1] : 0,
      own = MOVE.bent ? 0 : pin * MOVE.disc;
    let to0 = Infinity,
      to1 = Infinity;
    for (let j = 0; j < 3 * n; j += 3) {
      const g = x * Q[j] + y * Q[j + 1] + z * Q[j + 2] - h,
        v = x * V[j] + y * V[j + 1] + z * V[j + 2] - own;
      let a = v * e0,
        b = v * e1;
      if (spin) {
        const w = POST.on ? -pin : x * Q[j + 1] - y * Q[j];
        a = least(v, w, e0, z0);
        b = least(v, w, e1, z1);
      }
      a = a < 0 ? g + a : g;
      b = b < 0 ? g + b : g;
      if (a < to0) to0 = a;
      if (b < to1) to1 = b;
    }
    if (CURVED[c] !== ASK.stamp) curves(c);
    const k = (KA[4 * c + f] + (POST.on && !MOVE.bent ? MOVE.disc * MOVE.disc * POST.r : 0)) * 0.5;
    to0 -= k * e0 * e0;
    to1 -= k * e1 * e1;
    if (spin) {
      const mixed = POST.on ? 0 : KM[c],
        turn = (POST.on ? POST.r : KZ[c]) * 0.5;
      to0 -= Math.abs(mixed * e0 * z0) + turn * z0 * z0;
      to1 -= Math.abs(mixed * e1 * z1) + turn * z1 * z1;
    }
    return (to0 >= want ? 1 : 0) | (to1 >= want ? 2 : 0);
  }
  /* the pieces of chunk c that count against a shape at some moment of the stretch: from A to B by the usual rule, from
     PA to A with a pin the wire lies beside */
  const PART = { pa: 0, a: 0, b: 0 };
  function counted(at, c, flag) {
    const { lam, beg, to } = MOVE.wire,
      b = to[c];
    let a = startOf(at, c);
    if (flag & DIE) while (a < b && lam[beg[a]] <= at.die) a++;
    PART.b = b;
    PART.pa = a;
    if (flag & PIN) {
      while (a < b && lam[beg[a]] < at.fork) a++;
      if (ASK.pushing) PART.pa = a;
    }
    PART.a = a;
  }
  /* does piece i count against a shape, by the usual rule, at the moment looked at itself? */
  function countsNow(at, i, flag) {
    const { lam, beg, end } = MOVE.wire,
      shift = MOVE.x * at.t,
      start = lam[beg[i]];
    if (lam[end[i]] + shift <= ASK.nozzle) return false;
    if (flag & PIN) return Math.max(start + shift, MOVE.bent ? MOVE.Rc * at.leg : 0) >= ASK.fork;
    if (!(flag & DIE)) return true;
    if (MOVE.bent) return start > MOVE.Rc * at.leg + ASK.die;
    return ASK.arc != null ? start > ASK.arc + ASK.die : start + shift > MOVE.rn + 1;
  }
  const AXIS = -1;
  /* one run against a shape (a pin it lies beside on purpose, or any other) at the middle of the stretch: which ends it
     is certain to keep its distance up to, 4: exactly at the limit, 8: too close */
  function hold(at, c, a, b, s, f, beside) {
    const want = beside ? ASK.wantPin : ASK.want;
    let n = 2;
    if (f === LIFT && MOVE.tree.pillar[s]) post(at, s);
    else POST.on = false;
    if (c === AXIS) placeAxis(at, f);
    else {
      place(at, f, a, b);
      n = b - a + 1;
    }
    STATS.planes++;
    nearest(n, s);
    if (NEAR.d < want) {
      if (!(NEAR.d < want - 2 * TOL)) return 4;
      if (c === AXIS) {
        if (MOVE.wire.lam[MOVE.wire.axis] + MOVE.x * at.t <= ASK.nozzle) return 0;
      } else if (!countsNow(at, a + NEAR.i, beside ? 0 : MOVE.F.sFlag[s])) return 0;
      HIT.t = at.t;
      HIT.piece = c === AXIS ? 0 : a + NEAR.i;
      HIT.axis = c === AXIS;
      HIT.shape = s;
      HIT.f = f;
      HIT.want = want;
      return 8;
    }
    plane(s);
    return behind(at, n, s, want, c === AXIS ? ASK.nc : c, f);
  }
  /* chunk c against shape s during a stretch: 1 it keeps its distance, 0 can't tell, -1 it comes too close */
  function pair(c, s, f, k, depth) {
    const at = stretch(k, depth);
    let ok = 3;
    if (c === AXIS) {
      if (MOVE.wire.lam[MOVE.wire.axis] <= at.nozzle) return 1;
      ok = hold(at, c, 0, 0, s, f, true);
    } else {
      counted(at, c, MOVE.F.sFlag[s]);
      const { pa, a, b } = PART;
      if (a < b) ok = hold(at, c, a, b, s, f, false);
      if (pa < a && !(ok & 12)) {
        const r = hold(at, c, pa, a, s, f, true);
        ok = r & 12 ? r : ok & r;
      }
    }
    if (ok === 3) return 1;
    if (ok & 8) return -1;
    if (ok & 4 || depth >= DEEPEST) return 0;
    let r = 1;
    if (!(ok & 1)) r = pair(c, s, f, 2 * k, depth + 1);
    if (r < 0 || ok & 2) return r;
    const r2 = pair(c, s, f, 2 * k + 1, depth + 1);
    return r2 < 0 ? r2 : r && r2;
  }
  /* the arc against a shape of a group that doesn't move against it */
  function arcPair(at, s, f) {
    POST.on = false;
    if (MOVE.F.sFlag[s] & DIE) return 1;
    if (MOVE.F.sFlag[s] & PIN && at.fork > -Infinity) return 1;
    if (f === DISC || MOVE.tree.pillar[s]) return 0;
    nearest(placeArc(at, f), s);
    return NEAR.d >= ASK.want + ARC_SLACK * MOVE.Rc ? 1 : 0;
  }

  /* ---------------- the walk down the tree ---------------- */
  const QC = new Int32Array(1 << 17),
    QN = new Int32Array(1 << 17),
    STACK = new Int32Array(256);
  function leaf(at, c, v, f, k, depth) {
    const T = MOVE.tree,
      F = MOVE.F,
      arc = c === ASK.nc,
      want = ASK.want + (arc ? ARC_SLACK * MOVE.Rc : 0),
      o = 6 * (4 * c + f),
      onDisc = T.group[v] === DISC;
    let out = 1;
    for (let e = T.from[v]; e < T.to[v]; e++) {
      const s = T.order[e];
      if (!onDisc && apartSq(BOX, o, F.sBox, 6 * s) >= want * want) continue;
      const g = onDisc && !T.round[v] && !T.pillar[s] ? DISC : f,
        r = arc ? arcPair(at, s, g) : pair(c, s, g, k, depth);
      if (r < 0) return r;
      if (!r) out = 0;
    }
    return out;
  }
  function tooRough(c, v, f) {
    const B = MOVE.tree.box,
      o = 6 * v,
      x = B[o + 3] - B[o],
      y = B[o + 4] - B[o + 1],
      z = B[o + 5] - B[o + 2],
      size = x > y ? (x > z ? x : z) : y > z ? y : z;
    return LOOSE[4 * c + f] > (MOVE.tree.right[v] < 0 ? TUNE.leaf : size * TUNE.size + TUNE.rough);
  }
  const TUNE = { rough: 2, leaf: 5, size: 0.25 };
  /* the pairs of chunk and node from lo to hi, over stretch k */
  function walk(k, depth, lo, hi) {
    const { any, right, group } = MOVE.tree,
      at = stretch(k, depth);
    let top = hi,
      out = 1;
    for (let j = lo; j < hi; j++) {
      const c = QC[j],
        want = ASK.want + (c === ASK.nc ? ARC_SLACK * MOVE.Rc : 0),
        want2 = want * want;
      let v = QN[j],
        sp = 0;
      for (;;) {
        /* the disc and what stands on it: at any angle of the disc, in the arm's frame */
        const f = group[v] || LIFT;
        boxOf(at, c, f);
        STATS.boxes++;
        if (apartSq(BOX, 6 * (4 * c + f), any, 6 * v) < want2) {
          if (depth < DEEPEST && tooRough(c, v, f)) {
            QC[top] = c;
            QN[top++] = v;
          } else if (right[v] < 0) {
            const r = leaf(at, c, v, f, k, depth);
            if (r < 0) return r;
            if (!r) out = 0;
          } else {
            STACK[sp++] = right[v];
            v++;
            continue;
          }
        }
        if (!sp) break;
        v = STACK[--sp];
      }
    }
    if (top === hi) return out;
    const r = walk(2 * k, depth + 1, hi, top);
    if (r < 0) return r;
    const r2 = walk(2 * k + 1, depth + 1, hi, top);
    return r2 < 0 ? r2 : out && r && r2;
  }
  /* The first straight part of the leg and the arc behind it swing in one plane in front of the head. How far depends only
     on the side, the angle and the length, so what is known to be clear for a larger swing holds for a smaller one. */
  const SWINGS = new WeakMap(); // flat model -> swings known to be clear
  const SWINGS_KEPT = 16;
  function swing() {
    const { wire, s } = MOVE;
    /* one straight wire segment, from the die on */
    if (!wire.straight || wire.beg[wire.axis - 1] !== 0) return null;
    return { s, c: STILL.lc, n: STILL.ls, Y: MOVE.path.Y, leg: Math.max(ASK.leg0, ASK.leg1), len: wire.lam[wire.axis], mm: ASK.mm };
  }
  const covers = (a, b) =>
    a.s === b.s && a.c === b.c && a.n === b.n && a.Y === b.Y && a.leg >= b.leg && a.len >= b.len && a.mm >= b.mm;
  function swingClear(w) {
    const list = SWINGS.get(MOVE.F);
    return !!list && list.some((k) => covers(k, w));
  }
  function noteSwing(w) {
    const list = (SWINGS.get(MOVE.F) || []).filter((k) => !covers(w, k));
    list.unshift(w);
    if (list.length > SWINGS_KEPT) list.length = SWINGS_KEPT;
    SWINGS.set(MOVE.F, list);
  }
  /* the pairs of a chunk (from a to b) and a group to walk down, from place n on */
  function pairUp(n, groups, a, b) {
    const T = MOVE.tree;
    for (let g = 0; g < 4; g++) {
      if (T.root[g] < 0 || !(groups & (1 << g))) continue;
      for (let c = a; c < b; c++) {
        if (g === FIXED && reach(c) < T.free - ASK.want) continue;
        QC[n] = c;
        QN[n++] = T.root[g];
      }
    }
    return n;
  }
  /* what the wire that is being bent meets */
  function legPairs() {
    const { nc, straight } = MOVE.wire,
      { groups } = ASK,
      swung = (1 << LIFT) | (1 << HEAD),
      w = groups & swung ? swing() : null;
    if (!w) return pairUp(0, groups, 0, nc + 1);
    if (!swingClear(w)) {
      let n = pairUp(0, groups & swung, 0, straight);
      n = pairUp(n, groups & swung, nc, nc + 1);
      const r = walk(1, 0, 0, n);
      if (r < 0) return -1;
      if (!r) ASK.open = true;
      else if (ASK.all === 15) noteSwing(w);
    }
    let n = pairUp(0, groups & ~swung, 0, straight);
    n = pairUp(n, groups & ~swung, nc, nc + 1);
    return pairUp(n, groups, straight, nc);
  }
  /* how far from the die chunk c can get during the move */
  function reach(c) {
    const { wire, bent, Rc, rn, path, x } = MOVE;
    if (c === wire.nc) return 2 * Rc + rn;
    const { wide, far } = wire,
      r = Math.sqrt(wide[c] * wide[c] + far[c] * far[c]) + Math.abs(x);
    return bent ? r + 2 * (Rc + rn) + Rc * path.amax * DEG : r;
  }
  /* the move from `from` to `to`, all of it with the same rules */
  function part(from, to) {
    const { wire, F, tree: T } = MOVE;
    ASK.stamp++;
    ASK.from = from;
    ASK.to = to;
    ASK.leg0 = MOVE.bent ? legAt(from) : 0;
    ASK.leg1 = MOVE.bent ? legAt(to) : 0;
    ASK.nc = wire.nc;
    let out = 1;
    if (!MOVE.bent && wire.axis > 0 && ASK.groups & (1 << DISC)) {
      for (let s = 0; s < F.sEnd[DISC]; s++) {
        if (!(F.sFlag[s] & PIN)) continue;
        const r = pair(AXIS, s, T.pillar[s] ? LIFT : DISC, 1, 0);
        if (r < 0) return r;
        if (!r) out = 0;
      }
    }
    ASK.open = false;
    const n = MOVE.bent ? legPairs() : pairUp(0, ASK.groups, wire.straight, wire.nc);
    if (n < 0) return n;
    if (ASK.open) out = 0;
    const r = n ? walk(1, 0, 0, n) : 1;
    return r < 0 ? r : out && r;
  }

  /* ---------------- the check ---------------- */
  /**
   * Does the wire keep a distance from everything that counts during a whole move?
   * @param {{vel?: {path?: any}}} m the move
   * @param {{P: any, T: any, M: any, quick?: boolean}} ctx
   * @param {number} mm the distance
   * @param {number} [groups] only these groups of parts (bits: 1 disc, 2 lift, 4 head, 8 fixed)
   * @returns {number} 1 yes, -1 no (HIT has what and when), 0 can't tell
   */
  function keeps(m, ctx, mm, groups = 15) {
    const path = m.vel && m.vel.path;
    if (!path) return 0;
    if (path.dX && Math.abs(path.dX) < 1e-5) return 0;
    const { wr } = ctx.T;
    ASK.mm = mm;
    ASK.want = wr + mm + TOL;
    ASK.wantPin = wr - 0.1 + TOL;
    ASK.groups = groups;
    ASK.all = groups;
    ASK.pushing = path.pushing;
    ASK.arc = path.bend ? 0 : path.arc;
    ASK.nozzle = ctx.T.rn + 0.5;
    ASK.die = ctx.T.rn + ctx.T.bushOD / 2 + 2;
    ASK.fork = path.Y > 0.01 ? path.fork - 1e-6 : -Infinity;
    STATS.boxes = STATS.planes = STATS.poses = 0;
    setMove(path, ctx);
    const known = groups === 15 ? stillKnown(path, mm) : 0;
    ASK.groups &= ~known;
    const r = path.bend ? bendKeeps(path) : path.dY && path.fork > 0 ? liftKeeps(path) : part(0, 1);
    if (r > 0 && groups === 15) noteEnds(m, path, mm);
    return r;
  }
  /* parts that don't move against the wire, and are known to be this far from it */
  function stillKnown(path, mm) {
    if (path.dX || path.dA || (path.bend && !(path.contact > path.z0))) return 0;
    const note = wireNote(path.W);
    if (note.A !== path.A) return 0;
    let known = 0;
    if (note.head >= mm) known |= (1 << HEAD) | (1 << FIXED);
    if (!path.dY && note.Y === path.Y && note.lift >= mm) known |= 1 << LIFT;
    return known;
  }
  /* what this move tells about the wire where it starts and where it ends */
  function noteEnds(m, path, mm) {
    noteAt(path.W, path.A, path.Y, mm);
    noteAt(m.end.W, m.end.A, m.end.Y, mm);
  }
  function noteAt(W, A, Y, mm) {
    const note = wireNote(W);
    if (note.A !== A) {
      note.A = A;
      note.head = -Infinity;
      note.lift = -Infinity;
    }
    if (note.Y !== Y) {
      note.Y = Y;
      note.lift = -Infinity;
    }
    note.head = Math.max(note.head, mm);
    note.lift = Math.max(note.lift, mm);
  }
  /* a pin beside the wire is only there with the pins up */
  function liftKeeps(path) {
    const up = path.fork - 1e-6,
      from = path.Y > 0.01,
      to = path.Y + path.dY > 0.01;
    if (from === to) return part(0, 1);
    const t = (0.01 - path.Y) / path.dY,
      { groups } = ASK;
    let out = 1;
    if (groups & ~(1 << DISC)) {
      ASK.groups = groups & ~(1 << DISC);
      out = part(0, 1);
      ASK.groups = groups & (1 << DISC);
    }
    if (out < 0 || !ASK.groups) return out;
    ASK.fork = from ? up : -Infinity;
    const r = part(0, t);
    if (r < 0) return r;
    ASK.fork = from ? -Infinity : up;
    const r2 = part(t, 1);
    return r2 < 0 ? r2 : out && r && r2;
  }
  /* first the disc turns until the pin reaches the wire, then the wire is laid round the die */
  function bendKeeps(path) {
    let t = 0,
      r = 1;
    if (path.contact > path.z0) {
      t = Math.min(1, (path.contact - path.z0) / path.dz);
      if (t > 0) {
        MOVE.disc = path.s * path.dz * DEG;
        r = part(0, t);
        MOVE.disc = 0;
        if (r < 0 || t >= 1) return r;
      }
    }
    ASK.groups = ASK.all;
    MOVE.bent = true;
    if (!bendable(path)) return 0;
    const r2 = part(t, 1);
    return r2 < 0 ? r2 : r && r2;
  }
  /* only wire that lies straight along the feed axis goes round the die */
  function bendable(path) {
    const { xyz, lam, n } = MOVE.wire,
      { Rc, rn } = MOVE,
      arc = Rc * path.amax * DEG;
    if (!(legAt((1 + ASK.to) / 2) >= 1e-9)) return false;
    for (let i = 0; i < n && lam[i] <= arc + 1e-6; i++)
      if (!(Math.abs(xyz[3 * i + 1]) < 1e-7 && Math.abs(xyz[3 * i + 2]) < 1e-7 && Math.abs(xyz[3 * i] + rn - lam[i]) < 1e-6)) return false;
    return lam[n - 1] > arc + 1e-6;
  }

  const API = { keeps, HIT, STATS, TUNE };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.WBSimClear = API;
})(typeof window !== 'undefined' ? window : globalThis);
