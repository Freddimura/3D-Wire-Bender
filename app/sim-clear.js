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
  const { exact, exactCyl, RUN } = root.WBSimDistance || load('./sim-distance.js');
  const { MOVE, STILL, Pose, wireNote, setMove, setPose, setSpan, legAt, frame } = root.WBSimPose || load('./sim-pose.js');

  const TOL = 1e-8 /* mm: what rounding can make of a distance in the simulation, with room to spare */,
    ARC_STEP = 8 * DEG /* the simulation bends the wire in steps of up to this angle */,
    ARC_SLACK = 0.005 /* of the bend radius: how much rounder the arc is than those steps */,
    DEEPEST = 16 /* halvings of a move */,
    CACHED = 1 << 7 /* poses kept: the first halvings */,
    PATIENCE = 2000 /* looks at a pair in one check, at most */,
    LEAVES = 1e-6 /* mm: how much farther away the wire must be soon after an end of the move, for the simulation to see it */;

  /* what the check is about */
  const ASK = {
    mm: 0.5,
    wr: 0.5 /* the wire's radius */,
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
    ends: false /* the wire is that far away at both ends of the move: only what is in between is in question */,
    nc: 0,
    /** @type {any} */ vel: null,
    /** @type {any} */ ctx: null,
  };
  /* what came too close, and when */
  const HIT = { t: 0.5, piece: 0, shape: 0, f: 0, axis: false, want: 0.5, seen: false /* by the simulation, for sure */ };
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
  /* both ends of the move, each with half of the stretch at that end */
  const ENDS = [new Stretch(), new Stretch()];
  function endOf(up, side) {
    const at = ENDS[side],
      t = side ? up.t1 : up.t0;
    if (at.stamp !== ASK.stamp) {
      setPose(at, t, t, 0, 0);
      at.stamp = ASK.stamp;
      STATS.poses++;
    }
    if (side) setSpan(at, up.t, up.t1, up.leg, up.leg1);
    else setSpan(at, up.t0, up.t, up.leg0, up.leg);
    lengths(at);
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
    const { wire, rn } = MOVE;
    CURVED[c] = ASK.stamp;
    if (c === ASK.nc) curvesOf(c, 0, Math.abs(wire.xyz[3 * wire.axis]) + rn);
    else curvesOf(c, wire.far[c], wire.wide[c]);
  }
  /* for wire up to q from the feed axis and up to `along` along it */
  function curvesOf(c, q, along) {
    const { x, bent, Rc, rn, lean, px, pz } = MOVE,
      wide = along + Math.abs(x),
      toPivot = Math.sqrt((wide + px) * (wide + px) + (q + pz) * (q + pz)),
      toDisc = Math.sqrt(wide * wide + q * q) + lean * toPivot,
      o = 4 * c;
    KM[c] = 0;
    KZ[c] = 0;
    if (bent) {
      const far = wide + rn + Rc * MOVE.path.amax * DEG,
        r = Math.sqrt(far * far + q * q);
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
  const NEAR = { i: 0, d: 0.5, at: 0.5, x: 0.5, y: 0.5, z: 0.5, h: 0.5 };
  function nearest(n, s) {
    const F = MOVE.F,
      o = 6 * s;
    NEAR.d = Infinity;
    for (let i = 0; i < n - 1; i++) {
      if (n > 2 && NEAR.d < Infinity && !POST.on && pieceGapSq(i, F.sBox, o) >= NEAR.d * NEAR.d) continue;
      gapOf(i, s);
      if (RUN.d < NEAR.d) keepNear(i);
    }
  }
  /* piece i against shape s, into RUN */
  function gapOf(i, s) {
    if (POST.on) exactCyl(Q, i, 2, POST.c, 0);
    else exact(Q, i, MOVE.F, s);
  }
  function keepNear(i) {
    const { d, at } = RUN,
      j = 3 * i;
    NEAR.d = d;
    NEAR.i = i;
    NEAR.at = at;
    NEAR.x = Q[j] + (Q[j + 3] - Q[j]) * at;
    NEAR.y = Q[j + 1] + (Q[j + 4] - Q[j + 1]) * at;
    NEAR.z = Q[j + 2] + (Q[j + 5] - Q[j + 2]) * at;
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
  function lowest(a, b, e, z) {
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
  /* the second derivative of the way across the plane, at most. The arm only leans in its own x and z. */
  function curveAlong(c, f) {
    const o = 4 * c;
    if (f !== LIFT || MOVE.bent) return KA[o + f];
    const { x, y, z } = NEAR,
      k = Math.abs(y) * KA[o + HEAD] + Math.sqrt(x * x + z * z) * KA[o + LIFT];
    return POST.on ? k + MOVE.disc * MOVE.disc * POST.r : k;
  }
  /* Do the points i to j in Q keep `want` from the shape, whose plane is in NEAR? Returns 1 when that is certain up to the
     start of the stretch, 2 up to its end, 3 for both, and 16 more when they are not behind the plane at all. */
  function behind(at, i, j, want, c, f) {
    const { x, y, z, h } = NEAR,
      { e0, e1, z0, z1 } = at,
      spin = (f === DISC || POST.on) && MOVE.bent,
      /* how fast the plane follows a pin */
      pin = POST.on ? y * POST.c[0] - x * POST.c[1] : 0,
      own = MOVE.bent ? 0 : pin * MOVE.disc,
      sure = isEnd(at);
    if (CURVED[c] !== ASK.stamp) curves(c);
    const k = curveAlong(c, f) * 0.5,
      c0 = k * e0 * e0,
      c1 = k * e1 * e1;
    let to0 = Infinity,
      to1 = Infinity,
      least = Infinity;
    for (let q = 3 * i; q <= 3 * j; q += 3) {
      const g = x * Q[q] + y * Q[q + 1] + z * Q[q + 2] - h,
        v = x * V[q] + y * V[q + 1] + z * V[q + 2] - own;
      let a = v * e0 - c0,
        b = v * e1 - c1;
      if (g < least) least = g;
      if (spin) {
        const w = POST.on ? -pin : x * Q[q + 1] - y * Q[q];
        a = lowest(v, w, e0, z0) - c0;
        b = lowest(v, w, e1, z1) - c1;
      }
      /* the way there is curved towards the shape at most, so it is closest at one of its ends */
      a = a < 0 || sure ? g + a : g;
      b = b < 0 || sure ? g + b : g;
      if (a < to0) to0 = a;
      if (b < to1) to1 = b;
    }
    if (spin) {
      const mixed = POST.on ? 0 : KM[c],
        turn = (POST.on ? POST.r : KZ[c]) * 0.5;
      to0 -= Math.abs(mixed * e0 * z0) + turn * z0 * z0;
      to1 -= Math.abs(mixed * e1 * z1) + turn * z1 * z1;
    }
    const far = sure ? want + LEAVES : want;
    return (to0 >= far ? 1 : 0) | (to1 >= far ? 2 : 0) | (least < want - 2 * TOL ? 16 : 0);
  }
  /* an end of the move where the distance is known */
  const isEnd = (at) => ASK.ends && (at.t === 0 || at.t === 1);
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
  const AXIS = -1,
    TIE = -2;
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
    if (NEAR.d < want && !(isEnd(at) && NEAR.d >= want - 2 * TOL)) {
      if (!(NEAR.d < want - 2 * TOL)) return 4;
      if (c === AXIS) {
        /* there, past the die's end? */
        if (NEAR.at * (MOVE.wire.lam[MOVE.wire.axis] + MOVE.x * at.t) <= ASK.nozzle) return 0;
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
    const k = c === AXIS ? ASK.nc : c,
      ok = behind(at, 0, n - 1, want, k, f);
    return ok & 16 ? eachBehind(at, n, s, want, k, f) : ok;
  }
  /* wire that goes round a corner of the shape is not behind one plane, but each piece of it has its own */
  function eachBehind(at, n, s, want, k, f) {
    let ok = 3;
    for (let i = 0; i < n - 1 && ok; i++) {
      gapOf(i, s);
      keepNear(i);
      plane(s);
      ok &= behind(at, i, i + 1, want, k, f);
    }
    return ok;
  }
  /* chunk c against shape s, as hold */
  function test(at, c, s, f) {
    if (c === AXIS) return MOVE.wire.lam[MOVE.wire.axis] <= at.nozzle ? 3 : hold(at, c, 0, 0, s, f, true);
    counted(at, c, MOVE.F.sFlag[s]);
    const { pa, a, b } = PART;
    let ok = 3;
    if (a < b) ok = hold(at, c, a, b, s, f, false);
    if (pa < a && !(ok & 12)) {
      const r = hold(at, c, pa, a, s, f, true);
      ok = r & 12 ? r : ok & r;
    }
    return ok;
  }
  /* chunk c against shape s during a stretch: 1 it keeps its distance, 0 can't tell, -1 it comes too close, TIE: it is
     exactly at the limit at some moment, so there is no use in looking further */
  function pair(c, s, f, k, depth) {
    if (globalThis.DBG2) globalThis.DBG2(s, f, depth, c);
    const at = stretch(k, depth),
      ok = test(at, c, s, f);
    if (ok === 3) return 1;
    if (ok & 12) { if (globalThis.DBG) globalThis.DBG('mid', ok, at, c, s, f, k, depth); return ok & 8 ? -1 : TIE; }
    if (depth >= DEEPEST || STATS.planes > PATIENCE) { if (globalThis.DBG) globalThis.DBG('deep', ok, at, c, s, f, k, depth); return 0; }
    let out = 1;
    for (let side = 0; side < 2; side++) {
      if (ok & (1 << side)) continue;
      /* often the wire is closest at an end of the move: look from there */
      if (k + side === (1 + side) << depth) {
        const e = test(endOf(at, side), c, s, f);
        if (e & 12) { if (globalThis.DBG) globalThis.DBG('end', e, endOf(at, side), c, s, f, k, depth); return e & 8 ? -1 : TIE; }
        if (e & (2 >> side)) continue;
      }
      const r = pair(c, s, f, 2 * k + side, depth + 1);
      if (r < 0) return r;
      if (!r) out = 0;
    }
    return out;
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
      if (r < 0) return r;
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
  /* ---------------- what came too close last ---------------- */
  /* The moves tried one after the other mostly fail at the same place, so the last hits are looked at first. The wire grows
     at the die: a place on it is counted from its far end. */
  const LAST_KEPT = 3;
  /** @type {{F: any, shape: number, f: number, back: number}[]} */
  const LAST = [];
  function noteHit() {
    if (HIT.axis || HIT.want !== ASK.want) return;
    const { F, wire } = MOVE,
      { shape, f } = HIT,
      back = wire.n - HIT.piece,
      k = LAST.findIndex((h) => h.F === F && h.shape === shape && h.back === back);
    if (k === 0) return;
    const h = k > 0 ? LAST.splice(k, 1)[0] : { F, shape, f, back };
    h.f = f;
    LAST.unshift(h);
    if (LAST.length > LAST_KEPT) LAST.length = LAST_KEPT;
  }
  /* is one of them too close again, and sure to be noticed? */
  function hitAgain() {
    const { F, wire } = MOVE;
    for (const h of LAST) {
      const i = wire.n - h.back;
      if (h.F !== F || i < (MOVE.bent ? 0 : wire.axis) || !(ASK.groups & (1 << groupOf(h.shape)))) continue;
      for (let look = 0; look < 3; look++) {
        const at = look ? endOf(stretch(1, 0), 2 - look) : stretch(1, 0);
        if (hold(at, chunkOf(i), i, i + 1, h.shape, h.f, false) & 8 && noticed(ASK.vel, ASK.ctx)) return true;
      }
    }
    return false;
  }
  const groupOf = (s) => {
    const { sEnd } = MOVE.F;
    return s < sEnd[DISC] ? DISC : s < sEnd[LIFT] ? LIFT : s < sEnd[HEAD] ? HEAD : FIXED;
  };
  /* the chunk piece i belongs to */
  function chunkOf(i) {
    const { from, nc } = MOVE.wire;
    let a = 0,
      b = nc - 1;
    while (a < b) {
      const mid = (a + b + 1) >> 1;
      if (from[mid] <= i) a = mid;
      else b = mid - 1;
    }
    return a;
  }
  /**
   * What the last check found too close and sure to be noticed: is that also so for a smaller distance?
   * @param {number} mm
   */
  function evenCloser(mm) {
    const beside = HIT.axis || HIT.want !== ASK.want;
    ASK.mm = mm;
    ASK.want = ASK.wr + mm + TOL;
    ASK.wantPin = ASK.wr + Math.min(mm, -0.1) + TOL;
    HIT.want = beside ? ASK.wantPin : ASK.want;
    return noticed(ASK.vel, ASK.ctx);
  }
  /* the move from `from` to `to`, all of it with the same rules */
  function part(from, to) {
    ASK.stamp++;
    ASK.from = from;
    ASK.to = to;
    ASK.leg0 = MOVE.bent ? legAt(from) : 0;
    ASK.leg1 = MOVE.bent ? legAt(to) : 0;
    ASK.nc = MOVE.wire.nc;
    if (LAST.length && !ASK.ends && hitAgain()) {
      HIT.seen = true;
      return -1;
    }
    const r = partOf();
    if (r === -1) {
      HIT.seen = noticed(ASK.vel, ASK.ctx);
      if (HIT.seen) noteHit();
    }
    return r;
  }
  function partOf() {
    const { wire, F, tree: T } = MOVE;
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

  /* ---------------- is the simulation sure to notice? ---------------- */
  /* The simulation looks at single moments: at the start and the end of the move, and in between no further apart than its
     step rule allows. What came too close (HIT) is noticed for sure when it stays that close for longer than that. */
  const SPOT = MAXC - 1 /* place for the curvature of its way */,
    SPLIT = 8 /* looks at up to so many parts of the time */,
    MOMENT = new Stretch();
  /* that pair at one moment: distance, and where on the wire (length from the die before the move) */
  const GAP = { d: 0.5, lam: 0.5, leg: 0.5 };
  const PIN_BESIDE = 2;
  /* how the pair counts at time t: 0 not at all (or too near a limit to tell), 1 by the usual rule, 2 as a pin beside
     the wire, 3 as a pin the wire lies next to between the pins */
  function kindAt(t) {
    const { wire, x, path, Rc } = MOVE,
      { piece, axis, shape } = HIT,
      flag = MOVE.F.sFlag[shape],
      shift = x * t,
      arc = MOVE.bends ? Rc * legAt(t) : 0,
      near = 1e-6;
    if (axis) return wire.lam[wire.axis] + shift > ASK.nozzle + near && !(arc > 0) ? PIN_BESIDE : 0;
    const l0 = Math.max(wire.lam[wire.beg[piece]], arc) + shift,
      l1 = wire.lam[wire.end[piece]] + shift;
    if (!(l1 > Math.max(ASK.nozzle, arc) + near) || (piece < wire.axis && !(arc > 0))) return 0;
    if (flag & DIE) return (ASK.arc != null ? l0 - shift - ASK.arc - arc - ASK.die : l0 - MOVE.rn - 1) > near ? 1 : 0;
    if (!(flag & PIN) || !(path.Y + path.dY * t > 0.01)) return 1;
    if (Math.abs(l0 - path.fork) < near) return 0;
    return l0 > path.fork ? 1 : path.pushing ? 0 : 3;
  }
  /* the pair at time t, without the wire that is in the arc by then (cut: up to this length) */
  function gapAt(t, cut) {
    const at = MOMENT,
      { wire, tree } = MOVE,
      { piece, axis, shape, f: g } = HIT,
      f = g === LIFT && tree.pillar[shape] ? DISC : g,
      leg = MOVE.bent ? legAt(t) : 0;
    setPose(at, t, t, leg, leg);
    GAP.leg = leg;
    let l0 = -MOVE.x * t,
      l1 = wire.lam[wire.axis];
    if (axis) placeAxis(at, f);
    else {
      const a = wire.beg[piece],
        b = wire.end[piece];
      l0 = Math.max(wire.lam[a], cut);
      l1 = wire.lam[b];
      frame(at, f);
      onePoint(at, f, b, 1);
      if (l0 > wire.lam[a]) axisPoint(at, f, l0 - MOVE.rn, 0);
      else onePoint(at, f, a, 0);
    }
    exact(Q, 0, MOVE.F, shape);
    GAP.d = RUN.d;
    GAP.lam = l0 + (l1 - l0) * RUN.at;
  }
  function onePoint(at, f, i, k) {
    const { at: m } = at,
      { xyz } = MOVE.wire,
      o = 12 * f,
      x = xyz[3 * i],
      y = xyz[3 * i + 1],
      z = xyz[3 * i + 2];
    for (let r = 0; r < 3; r++) Q[3 * k + r] = m[o + 4 * r] * x + m[o + 4 * r + 1] * y + m[o + 4 * r + 2] * z + m[o + 4 * r + 3];
  }
  const DS = new Float64Array(SPLIT + 1),
    LS = new Float64Array(SPLIT + 1),
    AS = new Float64Array(SPLIT + 1);
  /* is it too close all the time from t0 to t1? Between two looks a point of the wire gets no farther from the part than
     it is at the farther look, but for the curve of its way */
  function staysClose(t0, t1) {
    const { bent, tree, wire, Rc } = MOVE,
      { piece, axis, shape, f } = HIT,
      onDisc = f === DISC || tree.pillar[shape];
    /* the leg and the disc turn at the same time: that way isn't bounded here */
    if (bent && onDisc) return false;
    const limit = HIT.want - 2 * TOL,
      cut = bent ? Rc * Math.max(legAt(t0), legAt(t1)) : -Infinity,
      spin = bent ? 1 : Math.abs(MOVE.turn) + Math.abs(MOVE.tilt) + Math.abs(MOVE.disc);
    if (!axis && !(wire.lam[wire.end[piece]] > cut)) return false;
    pairCurves();
    const curve = KA[4 * SPOT + (onDisc ? DISC : f)];
    const look = (k) => {
      gapAt(t0 + ((t1 - t0) * k) / SPLIT, cut);
      DS[k] = GAP.d;
      LS[k] = GAP.lam;
      AS[k] = GAP.leg;
      return GAP.d < limit;
    };
    if (!look(0) || !look(SPLIT)) return false;
    for (let step = SPLIT; ; step /= 2) {
      let sure = true;
      for (let k = 0; k < SPLIT && sure; k += step) {
        const h = bent ? Math.abs(AS[k + step] - AS[k]) : ((t1 - t0) * step) / SPLIT;
        sure = Math.max(DS[k], DS[k + step]) + h * ((h * curve) / 8 + (Math.abs(LS[k + step] - LS[k]) * spin) / 4) < limit;
      }
      if (sure) return true;
      if (step === 1) return false;
      for (let k = step / 2; k < SPLIT; k += step) if (!look(k)) return false;
    }
  }
  /* the curvature of the way of the whole wire segment */
  function pairCurves() {
    const { wire, rn } = MOVE,
      { xyz } = wire;
    if (HIT.axis) {
      curvesOf(SPOT, 0, Math.abs(xyz[3 * wire.axis]) + rn);
      return;
    }
    const a = 3 * wire.beg[HIT.piece],
      b = 3 * wire.end[HIT.piece],
      q = Math.max(xyz[a + 1] * xyz[a + 1] + xyz[a + 2] * xyz[a + 2], xyz[b + 1] * xyz[b + 1] + xyz[b + 2] * xyz[b + 2]);
    curvesOf(SPOT, Math.sqrt(q), Math.max(Math.abs(xyz[a]), Math.abs(xyz[b])));
  }
  /* the pair's speed: as the step rule takes it, at least (rule), and as it can really be, at most (real) */
  const SPEED = { rule: 0.5, real: 0.5 };
  function pairSpeed(vel) {
    const { path, wire, bent, bends, Rc, rn, lead, F } = MOVE,
      { xyz } = wire,
      shape = F.shapes[HIT.shape],
      base = vel.p(shape),
      a = 3 * wire.beg[HIT.piece],
      b = 3 * wire.end[HIT.piece];
    let v = base,
      u = base;
    if (bent) {
      const w = path.rate.bend,
        arc = Rc * path.amax * DEG,
        far = (la) => {
          const p = xyz[a] + rn - la,
            q = xyz[b] + rn - la;
          return Math.sqrt(
            Math.max(p * p + xyz[a + 1] * xyz[a + 1] + xyz[a + 2] * xyz[a + 2], q * q + xyz[b + 1] * xyz[b + 1] + xyz[b + 2] * xyz[b + 2]),
          );
        },
        d0 = far(0),
        d1 = far(arc);
      v = w * Math.max(2 * Rc + rn, Math.min(d0, d1) - arc) + base;
      u = w * lead * Math.max(d0, d1) + base;
    } else if (HIT.axis) u = v = vel.pAx ? vel.pAx(shape) : vel.rx ? 0 : base;
    else if (vel.rx) {
      const q = Math.sqrt(
        Math.max(xyz[a + 1] * xyz[a + 1] + xyz[a + 2] * xyz[a + 2], xyz[b + 1] * xyz[b + 1] + xyz[b + 2] * xyz[b + 2]),
      );
      u = v = q < 0.05 ? 0 : Math.min(base, vel.rx * q);
    } else if (!bends) u = v = vel.w(0, 0) + base;
    SPEED.rule = v;
    SPEED.real = u;
  }
  /* the longest step (as movement of the pair) that can leave out a stretch in which it is closer than mm, when every
     sample is at mm or more: from a gap c the step rule allows allowFor(c) at most, and c - mm of it is gone before the
     pair is at mm. ratio: how much slower the pair really is than the rule's speed for it, at least */
  function mostMissed(mm, quick, mg, ratio, cMax) {
    const at = (c) => {
      const up = Math.max(c, mm),
        a = quick
          ? up > 0.2
            ? up - 0.1
            : 0.1
          : up > mg
            ? Math.max(Math.min(up / 2, up - mg), 0.1)
            : Math.max(up / 2, 0.1);
      return a - (up - mm) * ratio;
    };
    let most = mm > 0 ? 0 : 1;
    for (const c of [mm, 0.2, mg, 2 * mg, cMax]) most = Math.max(most, at(c), at(c + 1e-9));
    return most;
  }
  /* The step rule only knows the pair from when it counts. from: that time; by: the simulation has looked at a later
     moment by then */
  const KNOWN = { from: 0.5, by: 0.5 };
  function knownFrom(vel, kind) {
    KNOWN.from = KNOWN.by = 0;
    if (kindAt(0) === kind) return true;
    const t = MOVE.bends ? ASK.from : fedPast();
    if (!(t > 0 && t < HIT.t) || kindAt(t + 1e-7) !== kind) return false;
    KNOWN.from = t + 1e-7;
    KNOWN.by = KNOWN.from + (MOVE.bends ? stepToContact(vel, t) : stepToFed(vel, t));
    return true;
  }
  /* when the feed has moved the pair past the limits up to which it doesn't count */
  function fedPast() {
    const { wire, x, path } = MOVE,
      { piece, axis, shape } = HIT,
      flag = MOVE.F.sFlag[shape];
    if (!(x > 0)) return 0;
    const l0 = axis ? 0 : wire.lam[wire.beg[piece]],
      l1 = axis ? wire.lam[wire.axis] : wire.lam[wire.end[piece]];
    let far = ASK.nozzle - l1;
    if (!axis && flag & DIE && ASK.arc == null) far = Math.max(far, MOVE.rn + 1 - l0);
    if (!axis && flag & PIN && ASK.fork > -Infinity) far = Math.max(far, path.fork - l0);
    return far / x + 2e-6 / x;
  }
  /* Before that, the next piece of wire counts against the same part: the step gets no longer than that takes to touch. */
  function stepToFed(vel, t) {
    const { wire, x, F } = MOVE,
      { lam, n } = wire,
      shape = F.shapes[HIT.shape];
    let i = Math.max(wire.axis, HIT.axis ? 0 : HIT.piece);
    while (i < n - 1 && !(lam[wire.end[i]] > ASK.nozzle + 1e-6)) i++;
    if (i >= n - 1 || F.sFlag[HIT.shape] & DIE || (MOVE.path.fork > 0 && MOVE.path.pushing)) return Infinity;
    const at = MOMENT,
      f = HIT.f === LIFT && MOVE.tree.pillar[HIT.shape] ? DISC : HIT.f;
    setPose(at, 0, 0, 0, 0);
    frame(at, f);
    onePoint(at, f, i, 0);
    onePoint(at, f, i, 1);
    exact(Q, 0, F, HIT.shape);
    const v = x + vel.p(shape);
    return Math.max(1, RUN.d + v * t) / v;
  }
  /* Before a pin reaches the wire that it bends, the step is a quarter of the way to it, or half the wire's radius. */
  function stepToContact(vel, t) {
    const { wire, F, tree } = MOVE,
      at = MOMENT;
    let least = Infinity;
    if (!(wire.lam[wire.axis] > ASK.nozzle + 1)) return least;
    setPose(at, 0, 0, 0, 0);
    MOVE.bent = false;
    for (let s = 0; s < F.sEnd[DISC]; s++) {
      if (!(F.sFlag[s] & PIN) || !tree.pillar[s]) continue;
      placeAxis(at, DISC);
      exact(Q, 0, F, s);
      const v = vel.p(F.shapes[s]);
      if (RUN.at * wire.lam[wire.axis] > ASK.nozzle + 1 && v > 0 && RUN.d + v * t < 39) least = Math.min(least, Math.max(0.25, 0.25 * (RUN.d + v * t)) / v);
    }
    MOVE.bent = true;
    return least;
  }
  /* how long (as a part of the move) it has to be too close */
  function longestMiss(vel, ctx, kind) {
    if (!knownFrom(vel, kind)) return Infinity;
    pairSpeed(vel);
    const { rule, real } = SPEED;
    if (!(rule > 0)) return Infinity;
    const usual = kind === 1;
    return mostMissed(usual ? ASK.mm : 0, !!ctx.quick, ctx.P.margin, rule / real, (usual ? ASK.mm : 0) + real) / rule + 1e-9;
  }
  /* is the pair too close at time t? */
  function closeAt(t, kind) {
    if (kindAt(t) !== kind) return false;
    gapAt(t, -Infinity);
    return GAP.d < HIT.want - 2 * TOL;
  }
  /* from time t on, the way the pair gets closer: a moment near by where it is closer than anywhere around */
  function deepest(t, first) {
    const { from, to } = ASK,
      kind = kindAt(t);
    gapAt(t, -Infinity);
    let best = t,
      least = GAP.d;
    for (const way of [1, -1]) {
      for (let h = first; ; h *= 2) {
        const u = t + way * h;
        if (u < from || u > to || kindAt(u) !== kind) break;
        gapAt(u, -Infinity);
        if (!(GAP.d < least)) break;
        least = GAP.d;
        best = u;
      }
      if (best !== t) break;
    }
    return best;
  }
  function noticed(vel, ctx) {
    const { from, to } = ASK,
      { t } = HIT,
      kind = kindAt(t);
    if (!kind) return false;
    if (to >= 1 && closeAt(1, kind)) return true;
    if (from <= 0 && closeAt(0, kind)) return true;
    const miss = longestMiss(vel, ctx, kind);
    if (!(miss < to - from)) return false;
    /* round the deepest place near by; a pair is only looked for from KNOWN.by on */
    for (const at of [t, deepest(t, miss / 2)]) {
      const b = Math.min(to, Math.max(from + miss, at + miss / 2, KNOWN.by)),
        a = b - miss;
      if (b >= KNOWN.by && kindAt(a) === kind && kindAt(b) === kind && staysClose(a, b)) return true;
    }
    return false;
  }

  /* ---------------- the check ---------------- */
  /**
   * Does the wire keep a distance from everything that counts during a whole move?
   * @param {{vel?: {path?: any}}} m the move
   * @param {{P: any, T: any, M: any, quick?: boolean}} ctx
   * @param {number} mm the distance
   * @param {number} [groups] only these groups of parts (bits: 1 disc, 2 lift, 4 head, 8 fixed)
   * @returns {number} 1 yes, -1 no (HIT has what and when, and whether the simulation is sure to notice), 0 can't tell
   */
  function keeps(m, ctx, mm, groups = 15) {
    const path = m.vel && m.vel.path;
    if (!path) return 0;
    ASK.ends = false;
    begin(m, ctx, mm, groups);
    if (groups === 15) ASK.groups &= ~stillKnown(path, mm);
    const r = whole(path);
    if (r > 0 && groups === 15) noteEnds(m, path, mm);
    return r === TIE ? 0 : r;
  }
  /**
   * The wire is mm away or more at both ends of the move: is it farther than that at every other moment the simulation
   * looks at?
   * @param {{vel?: {path?: any, staticMask?: number}}} m the move
   * @param {{P: any, T: any, M: any, quick?: boolean}} ctx
   * @param {number} mm the distance
   * @returns {number} 1 yes, -1 no, 0 can't tell
   */
  function between(m, ctx, mm) {
    const path = m.vel && m.vel.path;
    if (!path) return 0;
    ASK.ends = true;
    /* what doesn't move against the wire stays as far away */
    begin(m, ctx, mm, 15 & ~(m.vel.staticMask || 0));
    const r = whole(path);
    return r === TIE ? 0 : r;
  }
  function begin(m, ctx, mm, groups) {
    const { path } = m.vel,
      { wr, rn, bushOD } = ctx.T;
    HIT.seen = false;
    ASK.mm = mm;
    ASK.wr = wr;
    ASK.want = wr + mm + TOL;
    ASK.wantPin = wr + Math.min(mm, -0.1) + TOL;
    ASK.groups = groups;
    ASK.all = groups;
    ASK.pushing = path.pushing;
    ASK.arc = path.bend ? 0 : path.arc;
    ASK.nozzle = rn + 0.5;
    ASK.die = rn + bushOD / 2 + 2;
    ASK.fork = path.Y > 0.01 ? path.fork - 1e-6 : -Infinity;
    ASK.vel = m.vel;
    ASK.ctx = ctx;
    STATS.boxes = STATS.planes = STATS.poses = 0;
    setMove(path, ctx);
  }
  function whole(path) {
    if (path.dX && Math.abs(path.dX) < 1e-5) return 0;
    return path.bend ? bendKeeps(path) : path.dY && path.fork > 0 ? liftKeeps(path) : part(0, 1);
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
        if (ASK.ends) ASK.groups &= 1 << DISC;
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

  const API = { keeps, between, evenCloser, HIT, STATS, TUNE, DEBUG: { NEAR, Q, V, KA, PART, kindAt, gapAt, GAP, longestMiss, ASK, SPEED, staysClose, KNOWN } };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.WBSimClear = API;
})(typeof window !== 'undefined' ? window : globalThis);
