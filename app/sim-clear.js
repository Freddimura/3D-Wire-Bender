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
  const { MOVE, STILL, Pose, wireNote, setMove, setPose, setSpan, legAt, frame, ...Points } =
    root.WBSimPose || load('./sim-pose.js');
  const { placeAxis, placeRun, Q, V, CHUNKS, CURVE, CURVE_DISC, CURVE_MIX, curvesOf } = Points;
  const { alongAxis, ASK, HIT, noticed, TOL } = root.WBSimNotice || load('./sim-notice.js');

  const ARC_STEP = 8 * DEG /* the simulation bends the wire in steps of up to this angle */,
    ARC_SLACK = 0.005 /* of the bend radius: how much rounder the arc is than those steps */,
    DEEPEST = 16 /* halvings of a move */,
    CACHED = 1 << 7 /* poses kept: the first halvings */,
    PATIENCE = 2000 /* looks at a pair in one check, at most */,
    LEAVES = 1e-6; /* mm: how much farther away the wire must be soon after an end of the move, for the simulation to see it */

  /* the check at hand, beside what sim-notice.js has to know of it (ASK) */
  const WORK = {
    groups: 15 /* the groups of parts to look at (bits) */,
    all: 15 /* the same before what is known was left out */,
    leg0: 0.5 /* the leg's angle at the start and at the end of the stretch in ASK */,
    leg1: 0.5,
    stamp: 0 /* this stretch */,
    looks: 0 /* at a pair, so far */,
    open: false /* something stayed undecided */,
    ends: false /* the wire is that far away at both ends of the move: only what is in between is in question */,
    rests: false /* the leg is where it ends up already before the end of the move */,
    arc: 0 /* the number of the arc round the die: it comes after the wire's chunks */,
  };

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
    if (at.node === k && at.stamp === WORK.stamp) return at;
    at.node = k;
    at.stamp = WORK.stamp;
    at.serial = ++serial;
    if (k === 1) setPose(at, ASK.from, ASK.to, WORK.leg0, WORK.leg1);
    else {
      const up = stretch(k >> 1, depth - 1);
      if (k & 1) setPose(at, up.t, up.t1, up.leg, up.leg1);
      else setPose(at, up.t0, up.t, up.leg0, up.leg);
    }
    lengths(at);
    return at;
  }
  /* both ends of the move, each with half of the stretch at that end */
  const ENDS = [new Stretch(), new Stretch()];
  function endOf(up, side) {
    const at = ENDS[side],
      t = side ? up.t1 : up.t0;
    if (at.stamp !== WORK.stamp) {
      setPose(at, t, t, 0, 0);
      at.stamp = WORK.stamp;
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

  /* ---------------- how much a chunk's way can curve ---------------- */
  const CURVED = new Float64Array(CHUNKS); // the stretch that a chunk's curves were worked out for
  function curves(c) {
    const { wire, rn } = MOVE;
    CURVED[c] = WORK.stamp;
    if (c === WORK.arc) curvesOf(c, 0, Math.abs(wire.xyz[3 * wire.axis]) + rn);
    else curvesOf(c, wire.far[c], wire.wide[c]);
  }
  /* what that adds to a straight way until the farther end of the stretch */
  function bulge(at, c, f) {
    if (CURVED[c] !== WORK.stamp) curves(c);
    const e = Math.max(Math.abs(at.e0), Math.abs(at.e1)),
      k = CURVE[4 * c + f] * e * e * 0.5;
    if (f !== DISC || !MOVE.bent) return k;
    const z = Math.max(Math.abs(at.z0), Math.abs(at.z1));
    return k + CURVE_MIX[c] * e * z + CURVE_DISC[c] * z * z * 0.5;
  }

  /* ---------------- the wire that counts ---------------- */
  /* the first point of chunk c that counts somewhere in the stretch: past the die's end, and not in the arc */
  function startOf(at, c) {
    const { lam, end, from, to } = MOVE.wire,
      b = to[c],
      cut = MOVE.bent ? MOVE.Rc * (at.leg0 < at.leg1 ? at.leg0 : at.leg1) : -Infinity;
    let a = from[c];
    while (a < b && (lam[end[a]] <= at.nozzle || lam[a + 1] <= cut)) a++;
    return a;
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
  const BOX = new Float64Array(24 * CHUNKS),
    BOX_AT = new Float64Array(4 * CHUNKS),
    LOOSE = new Float64Array(
      4 * CHUNKS,
    ); /* how much roomier than the wire the box is, across its way */
  /* the box round chunk c during the stretch, in the frame of group f */
  function boxOf(at, c, f) {
    const cf = 4 * c + f;
    if (BOX_AT[cf] === at.serial) return;
    BOX_AT[cf] = at.serial;
    if (c === WORK.arc) {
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
    placeRun(at, f, a, b);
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
    const o = 6 * (4 * WORK.arc + f),
      n = placeArc(at, f);
    LOOSE[4 * WORK.arc + f] = 0;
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
      if (n > 2 && NEAR.d < Infinity && !POST.on && pieceGapSq(i, F.sBox, o) >= NEAR.d * NEAR.d)
        continue;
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
    const least = Math.abs(e / MOVE.lead),
      turned = z < 0 ? -least : least,
      full = a * e + b * z,
      late = b * (z - turned),
      early = a * e + b * turned;
    let m = full < 0 ? full : 0;
    if (late < m) m = late;
    if (early < m) m = early;
    return m;
  }
  /* the second derivative of the way across the plane, at most. The arm only leans in its own x and z. */
  function curveAlong(c, f) {
    const o = 4 * c;
    if (CURVED[c] !== WORK.stamp) curves(c);
    if (f !== LIFT || MOVE.bent) return CURVE[o + f];
    const { x, y, z } = NEAR,
      k = Math.abs(y) * CURVE[o + HEAD] + Math.sqrt(x * x + z * z) * CURVE[o + LIFT];
    return POST.on ? k + MOVE.disc * MOVE.disc * POST.r : k;
  }
  /* how far the points looked at are from the shape, across the plane in NEAR: at the moment itself, and at least that far
     up to the start and up to the end of the stretch */
  const ACROSS = { now: 0.5, start: 0.5, end: 0.5 };
  function noteAcross(now, start, end, sure) {
    /* the way there is curved towards the shape at most, so it is closest at one of its ends */
    const a = start < 0 || sure ? now + start : now,
      b = end < 0 || sure ? now + end : now;
    if (now < ACROSS.now) ACROSS.now = now;
    if (a < ACROSS.start) ACROSS.start = a;
    if (b < ACROSS.end) ACROSS.end = b;
  }
  /* the points i to j in Q, each on a way that curves by k */
  function across(at, i, j, k, sure) {
    const { x, y, z, h } = NEAR,
      { e0, e1 } = at,
      c0 = k * e0 * e0,
      c1 = k * e1 * e1,
      /* how fast the plane follows a pin */
      own = POST.on && !MOVE.bent ? (y * POST.c[0] - x * POST.c[1]) * MOVE.disc : 0;
    for (let q = 3 * i; q <= 3 * j; q += 3) {
      const g = x * Q[q] + y * Q[q + 1] + z * Q[q + 2] - h,
        v = x * V[q] + y * V[q + 1] + z * V[q + 2] - own;
      noteAcross(g, v * e0 - c0, v * e1 - c1, sure);
    }
  }
  /* the same while the leg and the disc turn, each at its own speed */
  function acrossTurning(at, i, j, k, sure) {
    const { x, y, z, h } = NEAR,
      { e0, e1, z0, z1 } = at,
      c0 = k * e0 * e0,
      c1 = k * e1 * e1,
      pin = POST.on ? y * POST.c[0] - x * POST.c[1] : 0;
    for (let q = 3 * i; q <= 3 * j; q += 3) {
      const g = x * Q[q] + y * Q[q + 1] + z * Q[q + 2] - h,
        v = x * V[q] + y * V[q + 1] + z * V[q + 2],
        w = POST.on ? -pin : x * Q[q + 1] - y * Q[q];
      noteAcross(g, lowest(v, w, e0, z0) - c0, lowest(v, w, e1, z1) - c1, sure);
    }
  }
  const TO_START = 1,
    TO_END = 2,
    BOTH = 3,
    AT_LIMIT = 4,
    CLOSER = 8,
    NOT_BEHIND = 16;
  /* Do the points i to j in Q keep `want` from the shape, whose plane is in NEAR? Returns TO_START when that is certain up
     to the start of the stretch, TO_END up to its end, and NOT_BEHIND as well when they are not behind the plane at all. */
  function behind(at, i, j, want, c, f) {
    const sure = isEnd(at),
      k = curveAlong(c, f) * 0.5;
    ACROSS.now = ACROSS.start = ACROSS.end = Infinity;
    if (MOVE.bent && (f === DISC || POST.on)) {
      const { e0, e1, z0, z1 } = at,
        mixed = POST.on ? 0 : CURVE_MIX[c],
        turn = (POST.on ? POST.r : CURVE_DISC[c]) * 0.5;
      acrossTurning(at, i, j, k, sure);
      ACROSS.start -= Math.abs(mixed * e0 * z0) + turn * z0 * z0;
      ACROSS.end -= Math.abs(mixed * e1 * z1) + turn * z1 * z1;
    } else across(at, i, j, k, sure);
    const far = sure ? want + LEAVES : want;
    return (
      (ACROSS.start >= far ? TO_START : 0) |
      (ACROSS.end >= far ? TO_END : 0) |
      (ACROSS.now < want - 2 * TOL ? NOT_BEHIND : 0)
    );
  }
  /* An end of the move where the distance is known. Wire that rests at the end is as close some time before it. */
  const isEnd = (at) => WORK.ends && (at.t === 0 || (at.t === 1 && !WORK.rests));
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
  /* The leg is looked at from where the arc ends at one end of the stretch. Is the closest place, on piece i, still in the
     arc at the moment itself? */
  function inArc(at, i) {
    if (!MOVE.bent) return false;
    const { lam } = MOVE.wire,
      { Rc } = MOVE,
      first = Math.max(lam[i], Rc * Math.min(at.leg0, at.leg1));
    return first + (lam[i + 1] - first) * NEAR.at < Rc * at.leg - TOL;
  }
  /* does piece i count against a shape, by the usual rule, at the moment looked at itself? */
  function countsNow(at, i, flag) {
    const { lam, beg, end } = MOVE.wire,
      shift = MOVE.x * at.t,
      start = lam[beg[i]];
    if (lam[end[i]] + shift <= ASK.nozzle || inArc(at, i)) return false;
    if (flag & PIN) return Math.max(start + shift, MOVE.bent ? MOVE.Rc * at.leg : 0) >= ASK.fork;
    if (!(flag & DIE)) return true;
    if (MOVE.bent) return start > MOVE.Rc * at.leg + ASK.die;
    return ASK.arc != null ? start > ASK.arc + ASK.die : start + shift > MOVE.rn + 1;
  }
  /* a run of wire: chunk c from point a to point b, or all of the wire on the feed axis */
  const AXIS = -1;
  const STRETCH = { c: 0, a: 0, b: 0 };
  function run(c, a, b) {
    STRETCH.c = c;
    STRETCH.a = a;
    STRETCH.b = b;
    return STRETCH;
  }
  /* A run against a shape (a pin it lies beside on purpose, or any other) at the middle of the stretch. Returns the ends
     (TO_START, TO_END) it is certain to keep its distance up to, or AT_LIMIT: exactly at the distance, or CLOSER. */
  function hold(at, { c, a, b }, s, f, beside) {
    const want = beside ? ASK.wantPin : ASK.want;
    let n = 2;
    if (f === LIFT && MOVE.tree.pillar[s]) post(at, s);
    else POST.on = false;
    if (c === AXIS) placeAxis(at, f);
    else {
      placeRun(at, f, a, b);
      n = b - a + 1;
    }
    WORK.looks++;
    nearest(n, s);
    if (NEAR.d < want && !(isEnd(at) && NEAR.d >= want - 2 * TOL)) {
      if (!(NEAR.d < want - 2 * TOL)) return AT_LIMIT;
      if (c === AXIS) {
        /* there, past the die's end? */
        if (NEAR.at * (MOVE.wire.lam[MOVE.wire.axis] + MOVE.x * at.t) <= ASK.nozzle) return 0;
      } else if (!countsNow(at, a + NEAR.i, beside ? 0 : MOVE.F.sFlag[s])) return 0;
      else if (alongAxis(a + NEAR.i, at.t)) return AT_LIMIT; // which parts count there is left to the simulation
      HIT.t = at.t;
      HIT.piece = c === AXIS ? 0 : a + NEAR.i;
      HIT.axis = c === AXIS;
      HIT.shape = s;
      HIT.f = f;
      HIT.want = want;
      return CLOSER;
    }
    plane(s);
    const k = c === AXIS ? WORK.arc : c,
      ok = behind(at, 0, n - 1, want, k, f);
    return ok & NOT_BEHIND ? eachBehind(at, n, s, want, k, f) : ok;
  }
  /* wire that goes round a corner of the shape is not behind one plane, but each piece of it has its own */
  function eachBehind(at, n, s, want, k, f) {
    let ok = BOTH;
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
    const { lam, axis } = MOVE.wire;
    if (c === AXIS) return lam[axis] <= at.nozzle ? BOTH : hold(at, run(c, 0, 0), s, f, true);
    counted(at, c, MOVE.F.sFlag[s]);
    const { pa, a, b } = PART;
    let ok = BOTH;
    if (a < b) ok = hold(at, run(c, a, b), s, f, false);
    if (pa < a && !(ok & (AT_LIMIT | CLOSER))) {
      const beside = hold(at, run(c, pa, a), s, f, true);
      ok = beside & (AT_LIMIT | CLOSER) ? beside : ok & beside;
    }
    return ok;
  }
  /* The answers: it keeps its distance, it can't be told, it comes too close, or it is exactly at the distance at some
     moment, so there is no use in looking further. */
  const KEEPS = 1,
    OPEN = 0,
    CLOSE = -1,
    TIE = -2;
  /* chunk c against shape s during a stretch */
  function pair(c, s, f, k, depth) {
    const at = stretch(k, depth),
      ok = test(at, c, s, f);
    if (ok === BOTH) return KEEPS;
    if (ok & (AT_LIMIT | CLOSER)) return ok & CLOSER ? CLOSE : TIE;
    if (depth >= DEEPEST || WORK.looks > PATIENCE) return OPEN;
    let out = KEEPS;
    for (let side = 0; side < 2; side++) {
      if (ok & (side ? TO_END : TO_START)) continue;
      /* often the wire is closest at an end of the move: look from there */
      if (k + side === (1 + side) << depth) {
        const e = test(endOf(at, side), c, s, f);
        if (e & (AT_LIMIT | CLOSER)) return e & CLOSER ? CLOSE : TIE;
        if (e & (side ? TO_START : TO_END)) continue;
      }
      const r = pair(c, s, f, 2 * k + side, depth + 1);
      if (r < 0) return r;
      if (!r) out = OPEN;
    }
    return out;
  }
  /* the arc against a shape of a group that doesn't move against it */
  function arcPair(at, s, f) {
    POST.on = false;
    if (MOVE.F.sFlag[s] & DIE) return KEEPS;
    if (MOVE.F.sFlag[s] & PIN && at.fork > -Infinity) return KEEPS;
    if (f === DISC || MOVE.tree.pillar[s]) return OPEN;
    nearest(placeArc(at, f), s);
    return NEAR.d >= ASK.want + ARC_SLACK * MOVE.Rc ? KEEPS : OPEN;
  }

  /* ---------------- the walk down the tree ---------------- */
  /* pairs of a chunk and a node of the tree that wait to be looked at in shorter stretches */
  const QUEUE = 1 << 17,
    QC = new Int32Array(QUEUE),
    QN = new Int32Array(QUEUE),
    STACK = new Int32Array(256);
  function leaf(at, c, v, f, k, depth) {
    const T = MOVE.tree,
      F = MOVE.F,
      arc = c === WORK.arc,
      want = ASK.want + (arc ? ARC_SLACK * MOVE.Rc : 0),
      o = 6 * (4 * c + f),
      onDisc = T.group[v] === DISC;
    let out = KEEPS;
    for (let e = T.from[v]; e < T.to[v]; e++) {
      const s = T.order[e];
      if (!onDisc && apartSq(BOX, o, F.sBox, 6 * s) >= want * want) continue;
      const g = onDisc && !T.round[v] && !T.pillar[s] ? DISC : f,
        r = arc ? arcPair(at, s, g) : pair(c, s, g, k, depth);
      if (r < 0) return r;
      if (!r) out = OPEN;
    }
    return out;
  }
  /* Is the wire's box so much roomier than the wire that a shorter stretch tells more than a closer look at the parts?
     (mm; for a node with many parts, beside its size) */
  const ROOMY_LEAF = 5,
    ROOMY = 2,
    ROOMY_SIZE = 0.25;
  function tooRough(c, v, f) {
    const loose = LOOSE[4 * c + f];
    if (MOVE.tree.right[v] < 0) return loose > ROOMY_LEAF;
    const B = MOVE.tree.box,
      o = 6 * v,
      x = B[o + 3] - B[o],
      y = B[o + 4] - B[o + 1],
      z = B[o + 5] - B[o + 2],
      size = x > y ? (x > z ? x : z) : y > z ? y : z;
    return loose > size * ROOMY_SIZE + ROOMY;
  }
  /* the pairs of chunk and node from lo to hi in the queue, over stretch k */
  function walk(k, depth, lo, hi) {
    const { any, right, group } = MOVE.tree,
      at = stretch(k, depth);
    let top = hi,
      out = KEEPS;
    for (let j = lo; j < hi; j++) {
      const c = QC[j],
        want = ASK.want + (c === WORK.arc ? ARC_SLACK * MOVE.Rc : 0),
        want2 = want * want;
      let v = QN[j],
        sp = 0;
      for (;;) {
        /* the disc and what stands on it: at any angle of the disc, in the arm's frame */
        const f = group[v] || LIFT;
        boxOf(at, c, f);
        if (apartSq(BOX, 6 * (4 * c + f), any, 6 * v) < want2) {
          if (depth < DEEPEST && top < QUEUE && tooRough(c, v, f)) {
            QC[top] = c;
            QN[top++] = v;
          } else if (right[v] < 0) {
            const r = leaf(at, c, v, f, k, depth);
            if (r < 0) return r;
            if (!r) out = OPEN;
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

  /* ---------------- what holds for more than one move ---------------- */
  /* The first straight part of the leg and the arc behind it swing in one plane in front of the head. How far depends only
     on the side, the angles, the length and the radii of the wire and the die, so what is known to be clear for a larger
     swing holds for a smaller one. */
  const SWINGS = new WeakMap(); // flat model -> swings known to be clear
  const SWINGS_KEPT = 16;
  function swing() {
    const { wire, s, path, Rc, rn } = MOVE,
      { leg0, leg1 } = WORK;
    /* one straight wire segment, from the die on */
    if (!wire.straight || wire.beg[wire.axis - 1] !== 0) return null;
    return {
      same: [s, STILL.lc, STILL.ls, path.Y, Rc, rn],
      from: Math.min(leg0, leg1),
      to: Math.max(leg0, leg1),
      len: wire.lam[wire.axis],
      want: ASK.want,
    };
  }
  const covers = (a, b) =>
    a.from <= b.from &&
    a.to >= b.to &&
    a.len >= b.len &&
    a.want >= b.want &&
    a.same.every((v, k) => v === b.same[k]);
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
  /* The moves tried one after the other mostly fail at the same place, so the last hits are looked at first. The wire grows
     at the die: a place on it is counted from its far end. */
  const HITS_KEPT = 3;
  /** @type {{F: any, shape: number, f: number, back: number}[]} */
  const HITS = [];
  function noteHit() {
    if (HIT.axis || HIT.want !== ASK.want) return;
    const { F, wire } = MOVE,
      { shape, f } = HIT,
      back = wire.n - HIT.piece,
      k = HITS.findIndex((h) => h.F === F && h.shape === shape && h.back === back);
    if (k === 0) return;
    const h = k > 0 ? HITS.splice(k, 1)[0] : { F, shape, f, back };
    h.f = f;
    HITS.unshift(h);
    if (HITS.length > HITS_KEPT) HITS.length = HITS_KEPT;
  }
  /* is one of them too close again, and sure to be noticed? */
  function hitAgain() {
    const { F, wire, bent } = MOVE;
    for (const h of HITS) {
      const i = wire.n - h.back;
      if (h.F !== F || i < (bent ? 0 : wire.axis) || !(WORK.groups & (1 << groupOf(h.shape))))
        continue;
      const c = chunkOf(i);
      for (let look = 0; look < 3; look++) {
        const at = look ? endOf(stretch(1, 0), 2 - look) : stretch(1, 0);
        if (hold(at, run(c, i, i + 1), h.shape, h.f, false) === CLOSER && noticed()) return true;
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
  /* parts that don't move against the wire, and are known to be this far from it */
  function stillKnown(path, mm) {
    if (path.dX || path.dA || (path.bend && !(path.contact > path.z0))) return 0;
    const note = wireNote(path.W);
    if (note.F !== MOVE.F || note.A !== path.A) return 0;
    let known = 0;
    if (note.head >= mm) known |= (1 << HEAD) | (1 << FIXED);
    if (!path.dY && note.Y === path.Y && note.lift >= mm) known |= 1 << LIFT;
    return known;
  }
  /* what this move tells about the wire where it starts (path.W is the wire before the bend, also for its release) and
     where it ends */
  function noteEnds(m, path, mm) {
    if (!path.bend || path.contact > path.z0) noteAt(path.W, path.A, path.Y, mm);
    noteAt(m.end.W, m.end.A, m.end.Y, mm);
  }
  function noteAt(W, A, Y, mm) {
    const note = wireNote(W);
    if (note.F !== MOVE.F || note.A !== A) {
      note.F = MOVE.F;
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

  /* ---------------- a stretch of the move that has the same rules all the way ---------------- */
  /* the pairs of a chunk (from a to b) and a group to walk down, from place n in the queue on */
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
  /* how far from the die chunk c can get during the move */
  function reach(c) {
    const { wire, bent, Rc, rn, path, x } = MOVE;
    if (c === wire.nc) return 2 * Rc + rn;
    const { wide, far } = wire,
      r = Math.sqrt(wide[c] * wide[c] + far[c] * far[c]) + Math.abs(x);
    return bent ? r + 2 * (Rc + rn) + Rc * path.amax * DEG : r;
  }
  /* what the wire that is being bent meets: how many pairs are in the queue, or that it comes too close */
  function legPairs() {
    const { nc, straight } = MOVE.wire,
      { groups } = WORK,
      swung = (1 << LIFT) | (1 << HEAD),
      w = groups & swung ? swing() : null;
    if (!w) return pairUp(0, groups, 0, nc + 1);
    if (!swingClear(w)) {
      let n = pairUp(0, groups & swung, 0, straight);
      n = pairUp(n, groups & swung, nc, nc + 1);
      const r = walk(1, 0, 0, n);
      if (r < 0) return r;
      if (!r) WORK.open = true;
      else if (WORK.all === 15) noteSwing(w);
    }
    let n = pairUp(0, groups & ~swung, 0, straight);
    n = pairUp(n, groups & ~swung, nc, nc + 1);
    return pairUp(n, groups, straight, nc);
  }
  /* the pins on the disc against the wire on the feed axis */
  function pinsAtAxis() {
    const { F, tree } = MOVE;
    let out = KEEPS;
    for (let s = 0; s < F.sEnd[DISC]; s++) {
      if (!(F.sFlag[s] & PIN)) continue;
      const r = pair(AXIS, s, tree.pillar[s] ? LIFT : DISC, 1, 0);
      if (r < 0) return r;
      if (!r) out = OPEN;
    }
    return out;
  }
  function everyPair() {
    const { wire, bent } = MOVE,
      pins = !bent && wire.axis > 0 && WORK.groups & (1 << DISC) ? pinsAtAxis() : KEEPS;
    if (pins < 0) return pins;
    WORK.open = false;
    const n = bent ? legPairs() : pairUp(0, WORK.groups, wire.straight, wire.nc);
    if (n < 0) return n;
    const r = n ? walk(1, 0, 0, n) : KEEPS;
    return r < 0 ? r : pins && !WORK.open ? r : OPEN;
  }
  /* the move from time `from` to `to` */
  function during(from, to) {
    WORK.stamp++;
    ASK.from = from;
    ASK.to = to;
    WORK.leg0 = MOVE.bent ? legAt(from) : 0;
    WORK.leg1 = MOVE.bent ? legAt(to) : 0;
    WORK.arc = MOVE.wire.nc;
    if (HITS.length && !WORK.ends && hitAgain()) {
      HIT.seen = true;
      return CLOSE;
    }
    const r = everyPair();
    if (r === CLOSE) {
      HIT.seen = noticed();
      if (HIT.seen) noteHit();
    }
    return r;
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
    if (!path) return OPEN;
    WORK.ends = false;
    begin(m, ctx, mm, groups);
    if (groups === 15) WORK.groups &= ~stillKnown(path, mm);
    const r = whole(path);
    if (r > 0 && groups === 15) noteEnds(m, path, mm);
    return r === TIE ? OPEN : r;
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
    if (!path) return OPEN;
    WORK.ends = true;
    /* what doesn't move against the wire stays as far away */
    begin(m, ctx, mm, 15 & ~(m.vel.staticMask || 0));
    const r = whole(path);
    return r === TIE ? OPEN : r;
  }
  /**
   * What the last check found too close and sure to be noticed: is that also so for a smaller distance?
   * @param {number} mm
   * @returns {boolean} false: no, or that can't be told
   */
  function evenCloser(mm) {
    const beside = HIT.axis || HIT.want !== ASK.want;
    distances(mm);
    HIT.want = beside ? ASK.wantPin : ASK.want;
    return noticed();
  }
  function distances(mm) {
    ASK.mm = mm;
    ASK.want = ASK.wr + mm + TOL;
    ASK.wantPin = ASK.wr + Math.min(mm, -0.1) + TOL;
  }
  function begin(m, ctx, mm, groups) {
    const { path } = m.vel,
      { wr, rn, bushOD } = ctx.T;
    HIT.seen = false;
    ASK.wr = wr;
    distances(mm);
    ASK.pushing = path.pushing;
    ASK.arc = path.bend ? 0 : path.arc;
    ASK.nozzle = rn + 0.5;
    ASK.die = rn + bushOD / 2 + 2;
    ASK.fork = path.Y > 0.01 ? path.fork - 1e-6 : -Infinity;
    ASK.vel = m.vel;
    ASK.ctx = ctx;
    WORK.groups = groups;
    WORK.all = groups;
    WORK.looks = 0;
    WORK.rests = false;
    setMove(path, ctx);
  }
  function whole(path) {
    /* there is no room for the arc, and for the pair that sim-notice.js looks at */
    if (MOVE.wire.nc > CHUNKS - 3) return OPEN;
    /* Which wire counts goes by its length from the die. Where two bends overlap, that goes back along the wire, or it
       does once the wire is pulled back. */
    if (MOVE.wire.folds || MOVE.wire.lam[1] + MOVE.x < 0) return OPEN;
    if (path.dX && Math.abs(path.dX) < 1e-5) return OPEN;
    return path.bend ? bendKeeps(path) : path.dY && path.fork > 0 ? liftKeeps(path) : during(0, 1);
  }
  /* a pin beside the wire is only there with the pins up */
  function liftKeeps(path) {
    const up = path.fork - 1e-6,
      from = path.Y > 0.01,
      to = path.Y + path.dY > 0.01;
    if (from === to) return during(0, 1);
    const t = (0.01 - path.Y) / path.dY,
      { groups } = WORK;
    let out = KEEPS;
    if (groups & ~(1 << DISC)) {
      WORK.groups = groups & ~(1 << DISC);
      out = during(0, 1);
      WORK.groups = groups & (1 << DISC);
    }
    if (out < 0 || !WORK.groups) return out;
    ASK.fork = from ? up : -Infinity;
    const r = during(0, t);
    if (r < 0) return r;
    ASK.fork = from ? -Infinity : up;
    const r2 = during(t, 1);
    return r2 < 0 ? r2 : out && r && r2;
  }
  /* first the disc turns until the pin reaches the wire, then the wire is laid round the die */
  function bendKeeps(path) {
    let t = 0,
      r = KEEPS;
    if (path.dz > 0 && path.contact > path.z0) {
      t = Math.min(1, (path.contact - path.z0) / path.dz);
      if (t > 0) {
        MOVE.disc = path.s * path.dz * DEG;
        if (WORK.ends) WORK.groups &= 1 << DISC;
        r = during(0, t);
        MOVE.disc = 0;
        if (r < 0 || t >= 1) return r;
      }
    }
    WORK.groups = WORK.all;
    WORK.rests = legAt(1 - 1e-9) === legAt(1);
    MOVE.bent = true;
    if (!bendable(path, t)) return OPEN;
    const r2 = during(t, 1);
    return r2 < 0 ? r2 : r && r2;
  }
  /* only wire that lies straight along the feed axis goes round the die */
  function bendable(path, t) {
    const { wire, Rc, rn } = MOVE,
      { xyz, lam, n } = wire,
      arc = Rc * path.amax * DEG,
      onAxis = (i) =>
        Math.abs(xyz[3 * i + 1]) < 1e-7 &&
        Math.abs(xyz[3 * i + 2]) < 1e-7 &&
        Math.abs(xyz[3 * i] + rn - lam[i]) < 1e-6;
    if (!(legAt((1 + t) / 2) >= 1e-9)) return false;
    for (let i = 0; i < n && lam[i] <= arc + 1e-6; i++) if (!onAxis(i)) return false;
    return lam[n - 1] > arc + 1e-6;
  }

  const API = { between, evenCloser, HIT, keeps };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.WBSimClear = API;
})(typeof window !== 'undefined' ? window : globalThis);
