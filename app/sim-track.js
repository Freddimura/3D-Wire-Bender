/* Wire Bender planner (sim.js), part: following a move step by step. Each step needs two numbers: the clearance at that
   moment, and how far the move can go on before anything may touch. A walk over every machine shape (sim-sweep.js) finds
   them. Here they come from the few shapes that can matter during the next steps, and they are the same numbers to the
   last bit, also where the walk leaves out a shape because of what it found before: resolve() works that out.
   No DOM; also runs in Node and in the planning worker. */
(function (root) {
  'use strict';
  const load = typeof require !== 'undefined' ? require : null;
  const { DEG } = root.WBSimVector || load('./sim-vector.js');
  const { liftArm, liftPose } = root.WBSimKinematics || load('./sim-kinematics.js');
  const { DISC, LIFT, HEAD, FIXED, DIE, PIN } = root.WBSimShapes || load('./sim-shapes.js');
  const Sweep = root.WBSimSweep || load('./sim-sweep.js');
  const { CAP, RUN, LAM, exact, allowFor, pairV } = Sweep;
  const { WORLD, HEAD: INHEAD, LIFT: INLIFT, DISC: INDISC } = Sweep;
  const FRAME = [INDISC, INLIFT, INHEAD, WORLD];
  const EPS = 1e-7,
    REL = 1e-9;

  /* ---------------- the move being followed ---------------- */
  const POINTS = LAM.length;
  /* the wire at the start of the move */
  const BX = new Float64Array(POINTS),
    BY = new Float64Array(POINTS),
    BZ = new Float64Array(POINTS),
    BL = new Float64Array(POINTS);
  const MOVE = {
    /** @type {any} */ path: null,
    /** @type {any} */ F: null,
    /** @type {any} */ tree: null,
    /** @type {any} */ P: null,
    /* movement during the whole move: feed (mm), head (rad), pins (mm), disc (rad), leg of a bend (rad) */
    x: 0.5,
    a: 0.5,
    y: 0.5,
    z: 0.5,
    bend: 0.5,
    lean: 0.5 /* how far the arm of the pin lift leans at most (rad) */,
    perArm: 0.5 /* movement of a point per mm of the pins: at the die, and more for each mm from there */,
    atDie: 0.5,
    rn: 0.5,
    Rc: 0.5,
    die: 0.5,
    n: 0 /* points of the wire at the start */,
    shifts: false /* the wire moves along the feed axis */,
    added: false /* and gets one more point at the die */,
    bent: false /* part of the wire lies round the die */,
    groups: 15 /* the groups of parts that move against the wire */,
  };
  /* where everything is at this step */
  const AT = {
    now: 0 /* number of the step */,
    t: 0.5,
    shift: 0.5,
    ca: 0.5,
    sa: 0.5,
    lc: 0.5,
    ls: 0.5,
    lx: 0.5,
    lz: 0.5,
    lz0: 0.5,
    cz: 0.5,
    sz: 0.5,
    dieZone: 0.5,
    forkEnd: 0.5,
    /* a bend: its angle so far, the turning since the start, the arc's points (0 to nA), then the wire from base point
       j0 on, off places later */
    alpha: 0.5,
    turned: 0.5,
    nA: 0,
    j0: 0,
    off: 0,
    n: 0,
    first: 0 /* the wire's first point: a feed puts a new one at the die */,
    ex: 0.5,
    ey: 0.5,
    ez: 0.5,
    p0x: 0.5,
    cr: 0.5,
    sr: 0.5,
    c1: 0.5,
  };
  /* the head's axes and the middle of the die during a bend */
  const BEND = { s: 1, y1: 0.5, y2: 0.5, z1: 0.5, z2: 0.5, cx: 0.5, cy: 0.5, cz: 0.5 };

  function legAt(path, t) {
    const z = path.z0 + path.dz * t;
    return Math.min(path.amax, Math.max(0, Math.max(path.floor, path.leg(z)))) * DEG;
  }
  function pose(t) {
    const p = MOVE.path;
    AT.now++;
    AT.t = t;
    AT.n = MOVE.n;
    AT.off = 0;
    AT.j0 = 0;
    AT.shift = p.dX * t;
    AT.first = MOVE.added && Math.abs(AT.shift) < 1e-12 ? 1 : 0;
    if (MOVE.a > 0) setHead(p.A + p.dA * t);
    if (MOVE.y > 0) setLift(p.Y + p.dY * t);
    if (p.bend) poseBend(p, t);
    else {
      if (MOVE.z > 0) setDisc(p.Z + p.dZ * t);
      if (p.arc != null) AT.dieZone = p.arc + p.dX * t + MOVE.rn + MOVE.die + 2;
    }
    RUN.dieZone = AT.dieZone;
    RUN.forkEnd = AT.forkEnd;
  }
  function setHead(A) {
    AT.ca = Math.cos(A * DEG);
    AT.sa = Math.sin(A * DEG);
  }
  function setLift(Y) {
    const L = liftPose(Y, MOVE.P);
    AT.lc = L.c;
    AT.ls = L.s;
    AT.lx = L.px;
    AT.lz0 = L.pz;
    AT.lz = L.pz + L.dz;
    AT.forkEnd = Y > 0.01 ? MOVE.path.fork - 1e-6 : -Infinity;
  }
  function setDisc(Z) {
    AT.cz = Math.cos(Z * DEG);
    AT.sz = Math.sin(Z * DEG);
  }
  function poseBend(p, t) {
    const z = p.z0 + p.dz * t,
      al = Math.min(p.amax, Math.max(0, Math.max(p.floor, p.leg(z)))),
      alpha = al * DEG,
      { Rc, rn } = MOVE;
    setDisc(p.zs + p.s * z);
    AT.dieZone = Rc * al * DEG + rn + MOVE.die + 2;
    AT.turned += Math.abs(alpha - AT.alpha);
    AT.alpha = alpha;
    if (alpha < 1e-9) return;
    const nA = Math.max(2, Math.ceil(alpha / (8 * DEG))),
      La = Rc * alpha;
    let j0 = 0;
    while (j0 < MOVE.n && !(BL[j0] > La + 1e-9)) j0++;
    AT.nA = nA;
    AT.j0 = j0;
    AT.off = nA + 1 - j0;
    AT.n = nA + 1 + MOVE.n - j0;
    const ang = p.s * alpha;
    AT.p0x = -rn + La;
    AT.cr = Math.cos(ang);
    AT.sr = Math.sin(ang);
    AT.c1 = 1 - AT.cr;
    arcPoint(nA);
    AT.ex = WORLD[3 * nA];
    AT.ey = WORLD[3 * nA + 1];
    AT.ez = WORLD[3 * nA + 2];
  }

  /* ---------------- points of the wire at this step ---------------- */
  /* the step at which each point was last worked out in each frame */
  const DONE = new Int32Array(4 * POINTS);
  function arcPoint(k) {
    const { s, y1, y2, cx, cy, cz } = BEND,
      b = (AT.alpha * k) / AT.nA,
      sb = MOVE.Rc * Math.sin(b),
      cb = -s * MOVE.Rc * Math.cos(b),
      j = 3 * k;
    WORLD[j] = cx + sb;
    WORLD[j + 1] = cy + y1 * cb;
    WORLD[j + 2] = cz + y2 * cb;
    LAM[k] = MOVE.Rc * b;
  }
  function legPoint(i) {
    const { ex, ey, ez, p0x, cr, sr, c1 } = AT,
      { z1, z2 } = BEND,
      q = i - AT.off,
      vx = BX[q] - p0x,
      vy = BY[q],
      vz = BZ[q],
      d = (z1 * vy + z2 * vz) * c1,
      j = 3 * i;
    WORLD[j] = ex + vx * cr + (z1 * vz - z2 * vy) * sr;
    WORLD[j + 1] = ey + vy * cr + z2 * vx * sr + z1 * d;
    WORLD[j + 2] = ez + vz * cr - z1 * vx * sr + z2 * d;
    LAM[i] = BL[q];
  }
  /* point i in the frame of group g */
  function place(g, i) {
    const k = 4 * i + g;
    if (DONE[k] === AT.now) return;
    DONE[k] = AT.now;
    const j = 3 * i;
    if (g === FIXED) {
      if (MOVE.bent) {
        if (i <= AT.nA) arcPoint(i);
        else legPoint(i);
      } else if (MOVE.shifts) {
        /* the first point stays at the die */
        WORLD[j] = i ? BX[i] + AT.shift : BX[i];
        WORLD[j + 1] = BY[i];
        WORLD[j + 2] = BZ[i];
        LAM[i] = i ? BL[i] + AT.shift : BL[i];
      }
      return;
    }
    place(g + 1, i);
    if (g === HEAD) {
      const { ca, sa } = AT,
        y = WORLD[j + 1],
        z = WORLD[j + 2];
      INHEAD[j] = WORLD[j];
      INHEAD[j + 1] = y * ca + z * sa;
      INHEAD[j + 2] = -y * sa + z * ca;
    } else if (g === LIFT) {
      const { lc, ls, lx } = AT,
        x = INHEAD[j] - lx,
        z = INHEAD[j + 2] - AT.lz;
      INLIFT[j] = lx + x * lc - z * ls;
      INLIFT[j + 1] = INHEAD[j + 1];
      INLIFT[j + 2] = AT.lz0 + x * ls + z * lc;
    } else {
      const { cz, sz } = AT,
        x = INLIFT[j],
        y = INLIFT[j + 1];
      INDISC[j] = x * cz + y * sz;
      INDISC[j + 1] = -x * sz + y * cz;
      INDISC[j + 2] = INLIFT[j + 2];
    }
  }

  /* ---------------- chunks: short runs of wire that are looked at together ---------------- */
  const CHUNKS = 1 << 13,
    LONG = 12 /* mm */,
    MANY = 8 /* segments */;
  const PLAIN = 0,
    AXIS = 1 /* on the feed axis: only the pins count against it */,
    ARC = 2 /* the wire round the die */;
  const CA = new Int32Array(CHUNKS) /* first and last point, at the start of the move */,
    CB = new Int32Array(CHUNKS),
    CKIND = new Uint8Array(CHUNKS),
    CDIE = new Uint8Array(CHUNKS) /* may touch the parts at the die during the whole move */,
    CW = new Float64Array(CHUNKS) /* fastest wire point */,
    CQ = new Float64Array(CHUNKS) /* farthest from the head's axis */,
    CF = new Float64Array(CHUNKS) /* farthest from the middle of the disc */,
    CR = new Float64Array(CHUNKS) /* movement per radian of a bend */,
    CSTAMP = new Int32Array(4 * CHUNKS),
    CBOX = new Float64Array(24 * CHUNKS) /* its box in each frame */;
  let chunks = 0;
  const onAxis = (i) => Math.abs(BY[i]) < 1e-7 && Math.abs(BZ[i]) < 1e-7;
  function addChunk(a, b, kind) {
    const c = chunks++,
      { Rc, path, bent } = MOVE,
      arc = bent ? Rc * path.amax * DEG : 0;
    CA[c] = a;
    CB[c] = b;
    CKIND[c] = kind;
    let q = kind === ARC ? 2 * Rc : 0,
      r = kind === ARC ? Rc : 0,
      l = kind === ARC ? arc : 0,
      far = 0;
    if (kind !== ARC)
      for (let i = a; i <= b; i++) {
        const yz = BY[i] * BY[i] + BZ[i] * BZ[i],
          x0 = BX[i] + MOVE.rn,
          x1 = x0 - arc;
        q = Math.max(q, Math.sqrt(yz));
        far = Math.max(far, Math.sqrt(BX[i] * BX[i] + yz));
        l = Math.max(l, BL[i]);
        if (bent) r = Math.max(r, Math.sqrt(Math.max(x0 * x0, x1 * x1) + yz));
      }
    CQ[c] = q + EPS;
    CF[c] = (path.bend ? 2 * Rc + MOVE.rn + l : far + MOVE.x) + EPS;
    CR[c] = r + EPS;
    CW[c] = MOVE.bend > 0 ? MOVE.bend * (2 * Rc + MOVE.rn + l) + EPS : MOVE.x;
    CDIE[c] = kind === ARC || alwaysAtDie(kind === ARC ? 0 : BL[b - 1]) ? 1 : 0;
    CSTAMP.fill(0, 4 * c, 4 * c + 4);
  }
  /* does wire from l on stay within reach of the die for the whole move? */
  function alwaysAtDie(l) {
    const { path, rn, Rc, die } = MOVE,
      zone = rn + die + 2 - 1e-6;
    if (path.bend) return l <= Math.min(legAt(path, 0), legAt(path, 1)) * Rc + zone;
    return path.arc != null ? l <= path.arc + zone : l + Math.max(0, path.dX) <= rn + 1 - 1e-6;
  }
  function makeChunks() {
    const n = MOVE.n;
    chunks = 0;
    let i = 0;
    if (MOVE.bent) addChunk(0, 0, ARC);
    else {
      while (i < n - 1 && onAxis(i) && onAxis(i + 1)) i++;
      if (i > 0) addChunk(0, i, AXIS);
    }
    let a = i,
      len = 0;
    for (; i < n - 1; i++) {
      const dx = BX[i + 1] - BX[i],
        dy = BY[i + 1] - BY[i],
        dz = BZ[i + 1] - BZ[i],
        l = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (i > a && (len + l > LONG || i - a >= MANY)) {
        addChunk(a, i, PLAIN);
        a = i;
        len = 0;
      }
      len += l;
    }
    if (n - 1 > a) addChunk(a, n - 1, PLAIN);
  }
  /* the first and last point of chunk c at this step (none left when hi <= lo) */
  const SPAN = { lo: 0, hi: 0 };
  function span(c) {
    if (CKIND[c] === ARC) {
      SPAN.lo = 0;
      SPAN.hi = AT.nA;
      return;
    }
    SPAN.lo = MOVE.bent && CA[c] < AT.j0 - 1 ? AT.nA : CA[c] + AT.off;
    SPAN.hi = CB[c] + AT.off;
  }
  /* the box of chunk c in the frame of group g; returns where it is in CBOX */
  function chunkBox(c, g) {
    const k = 4 * c + g,
      o = 6 * k;
    if (CSTAMP[k] === AT.now) return o;
    CSTAMP[k] = AT.now;
    span(c);
    const q = FRAME[g];
    let x0 = Infinity,
      y0 = Infinity,
      z0 = Infinity,
      x1 = -Infinity,
      y1 = -Infinity,
      z1 = -Infinity;
    if (SPAN.hi > SPAN.lo)
      for (let i = SPAN.lo; i <= SPAN.hi; i++) {
        place(g, i);
        const x = q[3 * i],
          y = q[3 * i + 1],
          z = q[3 * i + 2];
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
        if (z < z0) z0 = z;
        if (z > z1) z1 = z;
      }
    CBOX[o] = x0;
    CBOX[o + 1] = y0;
    CBOX[o + 2] = z0;
    CBOX[o + 3] = x1;
    CBOX[o + 4] = y1;
    CBOX[o + 5] = z1;
    return o;
  }

  /* ---------------- how fast can they come closer? ---------------- */
  /* The most chunk c and the shapes of node v can move against each other along each axis of the node's frame: during
     the whole move (x, y, z), and per radian of a bend (bx, by, bz). */
  const GO = { x: 0.5, y: 0.5, z: 0.5, bx: 0.5, by: 0.5, bz: 0.5 };
  /* A distance over CAP is that of the boxes. It isn't the same seen from the wire and from the part, so what counts then
     (far) is how the wire moves in the part's frame. */
  function movementFar(c, g) {
    const all = MOVE.x + (g < FIXED ? MOVE.a * CQ[c] : 0) + (g < HEAD ? MOVE.y * (CF[c] * MOVE.perArm + MOVE.atDie) : 0) + (g < LIFT ? MOVE.z * CF[c] : 0);
    GO.x = GO.y = GO.z = all;
    GO.bx = GO.by = GO.bz = MOVE.bent ? CR[c] : 0;
  }
  function movement(c, v, far) {
    const T = MOVE.tree,
      g = T.group[v],
      feed = MOVE.x,
      b = MOVE.bent ? CR[c] : 0;
    if (far) {
      movementFar(c, g);
      return;
    }
    GO.x = feed;
    GO.y = GO.z = 0;
    GO.bx = GO.by = b;
    GO.bz = g === HEAD ? 0 : b;
    if (g === FIXED) return;
    const q = CQ[c],
      ra = T.ra[v],
      turn = MOVE.a * (q < ra ? q : ra);
    GO.y = turn;
    GO.z = turn;
    if (g === HEAD) return;
    /* the arm tilts about its pivot, which runs across the feed: the wire then moves a little along the other axis too */
    const { lean } = MOVE,
      lift = MOVE.y * T.lk[v];
    GO.x = feed + turn * lean + lift;
    GO.z = turn + feed * lean + lift;
    GO.bz = b * lean;
    if (g === LIFT) return;
    /* on the disc, whatever its angle */
    GO.x = Math.sqrt(GO.x * GO.x + turn * turn) + (T.round[v] ? 0 : MOVE.z * T.rz[v]);
    GO.y = GO.x;
    GO.bx = GO.by = b * Math.SQRT2;
  }
  /* A certain distance d, with the direction (x, y, z) it was measured in: how much of it the movement GO can use up,
     during the whole move and per radian. */
  const RATE = { t: 0.5, a: 0.5 };
  function closing(x, y, z, d) {
    if (d > 0) {
      const ax = Math.abs(x) / d,
        ay = Math.abs(y) / d,
        az = Math.abs(z) / d;
      RATE.t = ax * GO.x + ay * GO.y + az * GO.z;
      RATE.a = ax * GO.bx + ay * GO.by + az * GO.bz;
    } else {
      RATE.t = Math.sqrt(GO.x * GO.x + GO.y * GO.y + GO.z * GO.z);
      RATE.a = Math.sqrt(GO.bx * GO.bx + GO.by * GO.by + GO.bz * GO.bz);
    }
  }

  /* ---------------- one wire segment and one shape, exactly as the walk measures them ---------------- */
  /* why a pair counts, or doesn't: the wire touches some parts by design */
  const TOUCH = 0,
    COUNTS = 1,
    PIN_AT_AXIS = 2 /* a pin beside wire on the feed axis: it counts when it cuts into the wire */,
    PIN_IN_FORK = 3 /* a pin the wire passes between: the same */;
  function pairKind(i, s) {
    const l0 = LAM[i],
      l1 = LAM[i + 1],
      flag = MOVE.F.sFlag[s],
      j = 3 * i;
    if (l1 <= MOVE.rn + 0.5 && l0 <= MOVE.rn + 0.5) return TOUCH;
    const lo = l0 < l1 ? l0 : l1;
    if (flag & DIE && lo <= AT.dieZone) return TOUCH;
    if (
      Math.abs(WORLD[j + 1]) < 1e-7 &&
      Math.abs(WORLD[j + 2]) < 1e-7 &&
      Math.abs(WORLD[j + 4]) < 1e-7 &&
      Math.abs(WORLD[j + 5]) < 1e-7
    )
      return flag & PIN && s < MOVE.F.sEnd[DISC] ? PIN_AT_AXIS : TOUCH;
    if (flag & PIN && lo < AT.forkEnd) return RUN.bending ? TOUCH : PIN_IN_FORK;
    return COUNTS;
  }
  const farOut = (j) => Math.sqrt(WORLD[j] * WORLD[j] + WORLD[j + 1] * WORLD[j + 1] + WORLD[j + 2] * WORLD[j + 2]),
    offAxis = (j) => Math.sqrt(WORLD[j + 1] * WORLD[j + 1] + WORLD[j + 2] * WORLD[j + 2]);
  function shapeSpeed(s) {
    const { sV, vel, shapes } = MOVE.F;
    return sV[s] === sV[s] ? sV[s] : (sV[s] = vel.p(shapes[s]));
  }
  /* The pair measured last. kind; lb: distance of their boxes; d: distance (Infinity when it doesn't count), at which
     place of the segment (0 to 1); f: how far the move can go on; vw, rq, base: the speeds that was worked out with;
     real: the distance also when it doesn't count (-1: not measured). */
  const ONE = { kind: 0, lb: 0.5, d: 0.5, at: 0.5, f: 0.5, vw: 0.5, rq: 0.5, base: 0.5, real: 0.5 };
  /* the gap between the box of segment i and shape s, along each axis (GAP) and in all */
  const GAP = { x: 0.5, y: 0.5, z: 0.5 };
  function boxGap(q, i, b, o) {
    const j = 3 * i,
      ax = q[j],
      ay = q[j + 1],
      az = q[j + 2],
      bx = q[j + 3],
      by = q[j + 4],
      bz = q[j + 5],
      x0 = ax < bx ? ax : bx,
      y0 = ay < by ? ay : by,
      z0 = az < bz ? az : bz,
      x1 = ax > bx ? ax : bx,
      y1 = ay > by ? ay : by,
      z1 = az > bz ? az : bz,
      x = b[o] > x1 ? b[o] - x1 : x0 > b[o + 3] ? x0 - b[o + 3] : 0,
      y = b[o + 1] > y1 ? b[o + 1] - y1 : y0 > b[o + 4] ? y0 - b[o + 4] : 0,
      z = b[o + 2] > z1 ? b[o + 2] - z1 : z0 > b[o + 5] ? z0 - b[o + 5] : 0;
    GAP.x = x;
    GAP.y = y;
    GAP.z = z;
    return Math.sqrt(x * x + y * y + z * z);
  }
  /* Wire segment i, already placed in the frame of group g, and shape s of that group. Only the boxes when these are
     `far` apart or more. Returns whether it was measured. */
  function measure(g, i, s, far) {
    const kind = pairKind(i, s);
    ONE.kind = kind;
    if (!kind) return false;
    const { F } = MOVE,
      q = FRAME[g];
    ONE.lb = boxGap(q, i, F.sBox, 6 * s);
    if (ONE.lb >= far) return false;
    ONE.d = Infinity;
    ONE.f = Infinity;
    ONE.real = -1;
    speeds(i, s);
    if (kind === COUNTS) measurePlain(q, i, s);
    else measurePin(q, i, s);
    return true;
  }
  /* the speeds the step rule takes for the pair */
  function speeds(i, s) {
    const { F } = MOVE,
      j = 3 * i;
    if (RUN.usesR) {
      const r0 = farOut(j),
        r1 = farOut(j + 3);
      ONE.vw = F.vel.w(LAM[i] > LAM[i + 1] ? LAM[i] : LAM[i + 1], r0 > r1 ? r0 : r1);
    } else ONE.vw = RUN.wConst;
    ONE.base = shapeSpeed(s);
    ONE.rq = 0;
    if (RUN.rx) {
      const r0 = offAxis(j),
        r1 = offAxis(j + 3);
      ONE.rq = r0 > r1 ? r0 : r1;
    }
  }
  function measurePlain(q, i, s) {
    const { wr, rx } = RUN;
    ONE.d = ONE.lb;
    ONE.at = 0.5;
    if (ONE.lb <= CAP) {
      exact(q, i, MOVE.F, s);
      ONE.real = ONE.d = RUN.d;
      ONE.at = RUN.at;
    }
    const v = ONE.vw + pairV(ONE.base, ONE.rq, ONE.lb - wr),
      c = ONE.d - wr;
    if (v > 0) ONE.f = allowFor(c) / (rx ? ONE.vw + pairV(ONE.base, ONE.rq, c) : v);
  }
  /* a pin against wire it stands beside on purpose: only a cut into it counts, and it is approached in smaller steps */
  function measurePin(q, i, s) {
    const { wr, rx } = RUN,
      { vel, shapes } = MOVE.F,
      near = ONE.lb - wr + 0.1,
      v =
        ONE.kind === PIN_IN_FORK
          ? ONE.vw + pairV(ONE.base, ONE.rq, ONE.lb - wr)
          : vel.pAx
            ? vel.pAx(shapes[s])
            : rx
              ? 0
              : ONE.base,
      limits = v > 0 && near < CAP;
    if (!limits && near > 0) return;
    exact(q, i, MOVE.F, s);
    ONE.real = RUN.d;
    ONE.at = RUN.at;
    if (limits) {
      const gap = Math.max(RUN.d - wr + 0.1, 0);
      ONE.f = Math.max(Math.min(0.25 * gap, gap), Math.min(0.25, wr * 0.5)) / v;
    }
    if (near <= 0 && RUN.d - wr < -0.1) ONE.d = RUN.d;
  }

  /* ---------------- what was measured during this step ---------------- */
  const ROOM = 1 << 14;
  const M = {
    n: 0,
    i: new Int32Array(ROOM),
    s: new Int32Array(ROOM),
    g: new Uint8Array(ROOM),
    kind: new Uint8Array(ROOM),
    entry: new Int32Array(ROOM) /* where it is in the window, -1: nowhere */,
    key: new Float64Array(ROOM) /* place in the order of the walk */,
    lb: new Float64Array(ROOM),
    d: new Float64Array(ROOM),
    at: new Float64Array(ROOM),
    f: new Float64Array(ROOM),
    vw: new Float64Array(ROOM),
    rq: new Float64Array(ROOM),
    base: new Float64Array(ROOM),
  };
  function note(g, i, s, entry) {
    const k = M.n++;
    if (k >= ROOM) return;
    M.i[k] = i;
    M.s[k] = s;
    M.g[k] = g;
    M.kind[k] = ONE.kind;
    M.entry[k] = entry;
    M.key[k] = (g * 65536 + i) * 65536 + s;
    M.lb[k] = ONE.lb;
    M.d[k] = ONE.d;
    M.at[k] = ONE.at;
    M.f[k] = ONE.f;
    M.vw[k] = ONE.vw;
    M.rq[k] = ONE.rq;
    M.base[k] = ONE.base;
  }

  /* ---------------- what can matter: closer than LIM.d, or in less than LIM.f ---------------- */
  const LIM = { d: 0.5, f: 0.5, end: 0.5 /* steps this long all end the move */ },
    LEAST = 0.1 - 1e-9; // mm: what allowFor() gives at least
  /* the distance from which on wire up to q from the head's axis can't matter, when the speeds add up to v at most (a pin
     allows half the step) */
  function limitOf(v, q, pin, d, f) {
    const a = v > 0 ? (pin ? 2 : 1) * f * v : 0;
    /* no step is shorter than LEAST */
    if (a < LEAST) return d + EPS;
    if (a === Infinity) return a;
    const { wr, reach, quick } = RUN;
    let far = wr + (a > reach && (pin || !quick) ? 2 * a : a + reach);
    /* (the speed of a pin comes from the distance of the boxes) */
    if (RUN.rx && !pin) far = Math.min(far, turnLimit(q, f));
    return (far > d ? far : d) + EPS;
  }
  /* the same for a head turn, where a part near the wire can't be faster than the wire's distance from the axis allows */
  function turnLimit(q, f) {
    const k = (f * RUN.rx * q) / 0.7,
      mg = RUN.reach,
      r1 = k + Math.sqrt(k * k + 2 * k * q),
      r2 = (mg + k + Math.sqrt((mg + k) * (mg + k) + 4 * k * q)) / 2;
    return RUN.wr + Math.max(r1, r2, mg, 0.08);
  }

  /* ---------------- the front: pairs of a chunk and a node that together cover everything ---------------- */
  /* Most of them stay out of reach for many steps: a certain distance at some moment, less what the movement since then
     can have used up, is still enough. */
  const PAIRS = 1 << 16;
  const FC = new Int32Array(PAIRS),
    FN = new Int32Array(PAIRS),
    FG = new Float64Array(PAIRS) /* the distance of their boxes */,
    FNOW = new Int32Array(PAIRS) /* at this step */,
    FD = new Float64Array(PAIRS) /* the same with the movement up to then added */,
    FT = new Float64Array(PAIRS) /* movement during the whole move */,
    FA = new Float64Array(PAIRS) /* and per radian of a bend */,
    FV = new Float64Array(PAIRS) /* the most their speeds can add up to */,
    FF = new Uint8Array(PAIRS) /* 1: that also holds for distances over CAP */;
  let front = 0;
  /* node v can't count against chunk c at any time */
  const idle = (c, v) => (CKIND[c] === AXIS && !MOVE.tree.pin[v]) || (CDIE[c] === 1 && MOVE.tree.die[v] === 1);
  function setFront(k, c, v) {
    const T = MOVE.tree;
    FC[k] = c;
    FN[k] = v;
    FV[k] = CW[c] + MOVE.a * T.ra[v] + MOVE.z * T.rz[v] + MOVE.y * T.lk[v];
    lookAtFront(k, 0);
  }
  function lookAtFront(k, far) {
    const gap = gapTo(FC[k], FN[k], far);
    FG[k] = gap;
    FNOW[k] = AT.now;
    FF[k] = far;
    FT[k] = RATE.t;
    FA[k] = RATE.a;
    FD[k] = gap + RATE.t * AT.t + RATE.a * AT.turned;
  }
  /* The halves of the node of pair k: one takes its place, the other goes to the end. Returns where that is, -1 when it
     can't count. */
  function split(k) {
    const c = FC[k],
      v = FN[k] + 1,
      r = MOVE.tree.right[FN[k]];
    if (idle(c, v)) {
      setFront(k, c, r);
      return -1;
    }
    setFront(k, c, v);
    if (idle(c, r)) return -1;
    setFront(front, c, r);
    return front++;
  }
  /* all pairs of a chunk and one of these groups (a bit each) */
  function addRoots(groups) {
    const { root: roots } = MOVE.tree;
    for (let c = 0; c < chunks; c++)
      for (let g = 0; g < 4; g++) if (groups & (1 << g) && roots[g] >= 0 && !idle(c, roots[g])) setFront(front++, c, roots[g]);
  }
  /* distance of the boxes of chunk c and node v, and how fast it can shrink (RATE) */
  function gapTo(c, v, far) {
    const { group, box: b } = MOVE.tree,
      p = chunkBox(c, group[v]),
      o = 6 * v,
      x = b[o] > CBOX[p + 3] ? b[o] - CBOX[p + 3] : CBOX[p] > b[o + 3] ? CBOX[p] - b[o + 3] : 0,
      y = b[o + 1] > CBOX[p + 4] ? b[o + 1] - CBOX[p + 4] : CBOX[p + 1] > b[o + 4] ? CBOX[p + 1] - b[o + 4] : 0,
      z = b[o + 2] > CBOX[p + 5] ? b[o + 2] - CBOX[p + 5] : CBOX[p + 2] > b[o + 5] ? CBOX[p + 2] - b[o + 5] : 0,
      gap = Math.sqrt(x * x + y * y + z * z);
    movement(c, v, far);
    closing(x, y, z, gap);
    return CKIND[c] === ARC ? gap - FACETS * MOVE.Rc : gap;
  }
  /* the arc is drawn with straight pieces, more of them as it grows: so much (times its radius) can that change it */
  const FACETS = 0.005;

  /* ---------------- the window: single pairs that can matter during the next steps ---------------- */
  const STEPS = 6 /* it is made for about so many steps */,
    GROW = 1.6 /* and for limits that grow this much */;
  const WIN = { n: 0, hot: 0, t: -1, turned: 0.5, d: 0.5, f: 0.5, j0: 0, shift: 0.5, arc: 0.5, die: 0.5 };
  /* pairs that belong to the same chunk and leaf (hot) */
  const HC = new Int32Array(PAIRS),
    HN = new Int32Array(PAIRS),
    HV = new Float64Array(PAIRS),
    HF = new Uint8Array(PAIRS),
    HEND = new Int32Array(PAIRS);
  const WI = new Int32Array(PAIRS) /* segment, numbered as at the start of the move; -1: all of the arc */,
    WS = new Int32Array(PAIRS),
    WD = new Float64Array(PAIRS) /* as FD, FT and FA */,
    WT = new Float64Array(PAIRS),
    WA = new Float64Array(PAIRS),
    WV = new Float64Array(PAIRS) /* the most their speeds can add up to */,
    WQ = new Float64Array(PAIRS) /* the wire's distance from the head's axis */,
    WP = new Uint8Array(PAIRS) /* 1: may be a pin that the wire lies beside on purpose */,
    WH = new Int32Array(PAIRS) /* its chunk and leaf */,
    WSEEN = new Int32Array(PAIRS) /* the step it was measured in last */;
  /* Makes the window: what may come within the limits, grown a little, during the next steps of about f. */
  function plan(f) {
    const T = MOVE.tree,
      { t, turned } = AT;
    WIN.d = LIM.d * GROW;
    WIN.f = LIM.f * GROW;
    WIN.t = Math.min(1, t + (f < Infinity ? STEPS * f : 1));
    WIN.turned = MOVE.bent ? turned + Math.abs(legAt(MOVE.path, WIN.t) - AT.alpha) + EPS : turned;
    WIN.j0 = AT.j0;
    windowEnd();
    WIN.n = 0;
    WIN.hot = 0;
    M.n = 0;
    for (let k = 0; k < front; k++)
      for (;;) {
        const c = FC[k],
          v = FN[k],
          lim = limitOf(FV[k], CQ[c], T.pin[v], WIN.d, WIN.f),
          far = lim > CAP ? 1 : 0;
        if (far <= FF[k] && FD[k] - FT[k] * WIN.t - FA[k] * WIN.turned >= lim) break;
        if (FNOW[k] !== AT.now || far > FF[k]) lookAtFront(k, far);
        else if (T.right[v] >= 0) split(k);
        else {
          addPairs(c, v, FV[k], lim);
          break;
        }
      }
  }
  /* where the wire and the zones that don't count are at the end of the window */
  function windowEnd() {
    const { path, Rc, rn, die, bent } = MOVE,
      { t } = WIN;
    WIN.shift = path.dX * t;
    WIN.arc = bent ? Rc * legAt(path, t) : 0;
    WIN.die = path.bend ? Rc * legAt(path, t) + rn + die + 2 : path.arc != null ? path.arc + WIN.shift + rn + die + 2 : rn + 1;
  }
  /* What doesn't count against wire segment i as long as the window lasts: the parts at the die (DIE), the pins (PIN),
     everything but the pins on the disc (OTHERS), all (ALL). BESIDE: it may lie beside a pin on purpose. The limits of these zones and the wire's lengths only go one
     way during a move, so what holds now and at the end of the window holds in between. */
  const BESIDE = 32,
    OTHERS = 64,
    ALL = 128,
    SURE = 1e-9;
  function outOf(i) {
    const q = i - AT.off,
      { rn, Rc, shifts, bent } = MOVE,
      { nA, dieZone, forkEnd } = AT,
      l0 = LAM[i],
      l1 = LAM[i + 1],
      late = (k) => (bent ? (k <= nA ? WIN.arc : BL[k - AT.off]) : shifts && k ? BL[k] + WIN.shift : BL[k]),
      e0 = late(i),
      e1 = late(i + 1);
    if (Math.max(l0, l1, e0, e1) <= rn + 0.5 - SURE) return ALL;
    const lo = Math.min(l0, l1),
      le = Math.min(e0, e1);
    const axis = !bent && onAxis(q) && onAxis(q + 1),
      /* a leg bent this far is off the axis for sure */
      leg = bent && Math.min(AT.alpha * Rc, WIN.arc) > 1e-4 * Rc;
    let out = 0;
    if (lo <= dieZone - SURE && le <= WIN.die - SURE) out |= DIE;
    if (axis) out |= OTHERS;
    else if (RUN.bending && (leg || !bent) && !(MOVE.y > 0) && Math.max(lo, le) < forkEnd - SURE) out |= PIN;
    if (axis || (bent && !leg) || (!RUN.bending && Math.min(lo, le) < MOVE.path.fork)) out |= BESIDE;
    return out;
  }
  /* the pairs of chunk c and leaf v that may come closer than lim before the window ends */
  function addPairs(c, v, speed, lim) {
    const { group, from, to, order } = MOVE.tree,
      g = group[v],
      { sBox, sFlag } = MOVE.F,
      { t, turned } = AT,
      dt = WIN.t - t,
      da = WIN.turned - turned,
      h = WIN.hot++;
    HC[h] = c;
    HN[h] = v;
    HV[h] = speed;
    HF[h] = lim > CAP ? 1 : 0;
    movement(c, v, HF[h]);
    if (CKIND[c] === ARC) for (let e = from[v]; e < to[v]; e++) addPair(h, -1, order[e], speed, 0, 0);
    else {
      span(c);
      const { lo, hi } = SPAN;
      for (let i = lo; i < hi; i++) {
        const out = outOf(i);
        if (out & ALL) continue;
        const vw = segmentSpeed(i, da),
          q = RUN.rx ? Math.max(offAxis(3 * i), offAxis(3 * i + 3)) : 0;
        for (let e = from[v]; e < to[v]; e++) {
          const s = order[e],
            flag = sFlag[s];
          if (flag & out || (out & OTHERS && !(g === DISC && flag & PIN))) continue;
          const gap = boxGap(FRAME[g], i, sBox, 6 * s);
          closing(GAP.x, GAP.y, GAP.z, gap);
          if (gap - RATE.t * dt - RATE.a * da >= lim) continue;
          certain(addPair(h, i - AT.off, s, vw + shapeSpeed(s), q, out & BESIDE && flag & PIN ? 1 : 0), gap);
        }
      }
    }
    HEND[h] = WIN.n;
  }
  function addPair(h, i, s, v, q, beside) {
    const w = WIN.n++;
    WI[w] = i;
    WS[w] = s;
    WH[w] = h;
    WV[w] = v;
    WQ[w] = q;
    WP[w] = beside;
    WD[w] = -Infinity;
    WT[w] = 0;
    WA[w] = 0;
    WSEEN[w] = 0;
    return w;
  }
  /* the fastest segment i gets while the leg turns by da: it turns about the end of the arc, which is near the die */
  function segmentSpeed(i, da) {
    if (!RUN.usesR) return RUN.wConst;
    const j = 3 * i,
      far = Math.max(farOut(j), farOut(j + 3)) + (2 * MOVE.Rc + MOVE.rn) * da;
    return MOVE.F.vel.w(Math.max(LAM[i], LAM[i + 1], WIN.arc), far) + EPS;
  }
  /* measures everything in the window that can be within the limits now */
  function gather() {
    const { t, turned } = AT,
      { d, f } = LIM;
    let w = 0;
    for (let h = 0; h < WIN.hot; h++) {
      const c = HC[h],
        lim = limitOf(HV[h], CQ[c], MOVE.tree.pin[HN[h]], d, f);
      for (; w < HEND[h]; w++) {
        const near = WD[w] - WT[w] * t - WA[w] * turned;
        if (near >= lim || WSEEN[w] === AT.now) continue;
        const own = WI[w] < 0 ? lim : limitOf(WV[w], WQ[w], WP[w], d, f);
        if (near < own) look(w, own);
      }
    }
  }
  /* measures pair w of the window; of the arc only what is closer than lim */
  function look(w, lim) {
    const h = WH[w],
      g = MOVE.tree.group[HN[h]],
      s = WS[w];
    if (WI[w] < 0) {
      WSEEN[w] = AT.now;
      return lookAtArc(w, g, s, lim);
    }
    const i = WI[w] + AT.off;
    if (MOVE.bent && i < AT.nA) return; // it is part of the arc by now
    place(g, i);
    place(g, i + 1);
    const near = measure(g, i, s, lim);
    if (!ONE.kind) return;
    if (near) {
      WSEEN[w] = AT.now;
      note(g, i, s, w);
    } else ONE.real = -1;
    /* What is certain about it from now on. The closest places tell the direction in which the distance can shrink. One
       over CAP isn't measured but taken from the boxes, which may be less. */
    let gap = ONE.lb;
    if (ONE.real > gap && ONE.real <= CAP) {
      gap = ONE.real;
      between(g, i, s, ONE.at);
    }
    movement(HC[h], HN[h], HF[h]);
    certain(w, gap);
  }
  /* pair w is `gap` apart now, in the direction GAP */
  function certain(w, gap) {
    closing(GAP.x, GAP.y, GAP.z, gap);
    WD[w] = gap + RATE.t * AT.t + RATE.a * AT.turned;
    WT[w] = RATE.t;
    WA[w] = RATE.a;
  }
  /* from the closest place of shape s to the closest place of segment i (at), into GAP */
  function between(g, i, s, at) {
    const { sBox, sAxis, sCyl } = MOVE.F,
      q = FRAME[g],
      j = 3 * i,
      o = 6 * s,
      axis = sAxis[s],
      x = q[j] + (q[j + 3] - q[j]) * at,
      y = q[j + 1] + (q[j + 4] - q[j + 1]) * at,
      z = q[j + 2] + (q[j + 5] - q[j + 2]) * at;
    GAP.x = x < sBox[o] ? sBox[o] - x : x > sBox[o + 3] ? x - sBox[o + 3] : 0;
    GAP.y = y < sBox[o + 1] ? sBox[o + 1] - y : y > sBox[o + 4] ? y - sBox[o + 4] : 0;
    GAP.z = z < sBox[o + 2] ? sBox[o + 2] - z : z > sBox[o + 5] ? z - sBox[o + 5] : 0;
    if (axis < 0) return;
    const k = 5 * s,
      u = (axis === 0 ? y : x) - sCyl[k],
      v = (axis === 2 ? y : z) - sCyl[k + 1],
      r = Math.sqrt(u * u + v * v),
      out = r > sCyl[k + 2] ? 1 - sCyl[k + 2] / r : 0;
    if (axis === 0) GAP.y = u * out;
    else GAP.x = u * out;
    if (axis === 2) GAP.y = v * out;
    else GAP.z = v * out;
  }
  function lookAtArc(w, g, s, lim) {
    let least = Infinity;
    for (let i = 0; i <= AT.nA; i++) place(g, i);
    for (let i = 0; i < AT.nA; i++) {
      const gap = boxGap(FRAME[g], i, MOVE.F.sBox, 6 * s);
      if (gap < least) least = gap;
      if (gap < lim && measure(g, i, s, Infinity)) note(g, i, s, w);
    }
    movement(HC[WH[w]], HN[WH[w]], HF[WH[w]]);
    GAP.x = GAP.y = GAP.z = 0;
    certain(w, 0);
    WD[w] += least - FACETS * MOVE.Rc;
  }

  /* ---------------- the step's result, as the walk finds it ---------------- */
  /* The walk skips a box that is not closer than the closest shape so far and can't be reached within the shortest step
     so far. Close to the wire a box can allow a longer step than a shape in it, so which shapes set the step depends on
     what came before. What is known of the closest distance and the step at some place in the walk: they are not more
     than b and h, and not less than those, the limits and m (the step of a pair it may have looked at). */
  const state = () => ({ b: 0.5, h: 0.5, m: 0.5 });
  const NOW = state(),
    PIECE = state() /* at the start of this piece of eight segments, cluster and sub-cluster */,
    CLUSTER = state(),
    KID = state();
  const HERE = { g: -1, piece: -1, i: -1, cluster: -1, kid: -1 };
  /* limits that would settle what can't be told yet */
  const WIDE = { d: 0.5, f: 0.5 };
  function copy(to) {
    to.b = NOW.b;
    to.h = NOW.h;
    to.m = NOW.m;
  }
  function enter(g, i, s) {
    const { kidOf, clusterOf } = MOVE.tree,
      kid = kidOf[s],
      cluster = clusterOf[kid],
      piece = (i - AT.first) >> 3;
    if (g !== HERE.g || piece !== HERE.piece) copy(PIECE);
    if (i !== HERE.i || cluster !== HERE.cluster) copy(CLUSTER);
    if (i !== HERE.i || kid !== HERE.kid) copy(KID);
    HERE.g = g;
    HERE.piece = piece;
    HERE.i = i;
    HERE.cluster = cluster;
    HERE.kid = kid;
  }
  /* one test of the walk: does it go on to something at this distance? 1 yes, 0 no, -1 can't be told */
  function goesOn(gap, speed, vw, rq, at) {
    if (gap < at.b && gap < LIM.d) return 1;
    const c = gap - RUN.wr,
      v = vw + pairV(speed, rq, c),
      f = v > 0 ? allowFor(c) / v : Infinity;
    if (f < at.h && f < at.m && f < LIM.f) return 1;
    if (gap >= at.b && f >= at.h) return 0;
    if (gap < at.b && gap > WIDE.d) WIDE.d = gap;
    if (f < at.h && f > WIDE.f) WIDE.f = f;
    return -1;
  }
  const both = (a, b) => (a && b ? Math.min(a, b) : 0);
  /* does the walk look at measured pair k? 1 yes, 0 no, -1 can't be told */
  function seen(k) {
    const { wr, rx, mg } = RUN,
      lb = M.lb[k],
      counts = M.kind[k] === COUNTS;
    if (lb < NOW.b - 1e-9 && lb < LIM.d - 1e-9) return 1;
    /* far enough away that no box around it can allow a longer step */
    if (counts && allowFor(M.d[k] - wr) >= Math.max(1, mg / 2) && (!rx || M.rq[k] >= 1)) {
      const f = M.f[k] * (1 + 1e-9);
      if (f < NOW.h && f < NOW.m && f < LIM.f) return 1;
    }
    const own = counts ? goesOn(lb, M.base[k], M.vw[k], M.rq[k], NOW) : 1;
    return own ? both(own, reached(M.g[k], M.i[k], M.s[k], k)) : 0;
  }
  const BOX = new Float64Array(6);
  function boxes(q, from, to, disc) {
    BOX[0] = BOX[1] = BOX[2] = Infinity;
    BOX[3] = BOX[4] = BOX[5] = -Infinity;
    for (let i = from; i < to; i++) {
      if (exempt(i, disc)) continue;
      for (let j = 3 * i; j < 3 * i + 6; j += 3)
        for (let a = 0; a < 3; a++) {
          if (q[j + a] < BOX[a]) BOX[a] = q[j + a];
          if (q[j + a] > BOX[a + 3]) BOX[a + 3] = q[j + a];
        }
    }
  }
  /* wire the walk leaves out: inside the bushing, or on the feed axis (which only the disc's pins can cut into) */
  function exempt(i, disc) {
    if (LAM[i + 1] <= MOVE.rn + 0.5 && LAM[i] <= MOVE.rn + 0.5) return true;
    if (disc) return false;
    const j = 3 * i;
    return (
      Math.abs(WORLD[j + 1]) < 1e-7 &&
      Math.abs(WORLD[j + 2]) < 1e-7 &&
      Math.abs(WORLD[j + 4]) < 1e-7 &&
      Math.abs(WORLD[j + 5]) < 1e-7
    );
  }
  function gapTo6(b, o) {
    const x = b[o] > BOX[3] ? b[o] - BOX[3] : BOX[0] > b[o + 3] ? BOX[0] - b[o + 3] : 0,
      y = b[o + 1] > BOX[4] ? b[o + 1] - BOX[4] : BOX[1] > b[o + 4] ? BOX[1] - b[o + 4] : 0,
      z = b[o + 2] > BOX[5] ? b[o + 2] - BOX[5] : BOX[2] > b[o + 5] ? BOX[2] - b[o + 5] : 0;
    return Math.sqrt(x * x + y * y + z * z);
  }
  /* do the tests of the boxes around shape s let the walk through to it, from wire segment i? */
  const GBOX = new Float64Array(6);
  function reached(g, i, s, k) {
    const { F, tree: T } = MOVE,
      kid = T.kidOf[s],
      c = T.clusterOf[kid],
      from = ((i - AT.first) & ~7) + AT.first,
      to = Math.min(AT.n - 1, from + 8),
      G = F.groups[g],
      q = FRAME[g];
    let vw = RUN.wConst,
      rq = 0,
      far = 0;
    for (let e = from; e <= to; e++) {
      place(g, e);
      if (RUN.usesR) far = Math.max(far, farOut(3 * e));
      if (RUN.rx) rq = Math.max(rq, offAxis(3 * e));
    }
    if (RUN.usesR) vw = F.vel.w(LAM[to], far);
    boxes(q, from, to, g === DISC);
    GBOX[0] = G.x0;
    GBOX[1] = G.y0;
    GBOX[2] = G.z0;
    GBOX[3] = G.x1;
    GBOX[4] = G.y1;
    GBOX[5] = G.z1;
    let out = goesOn(gapTo6(GBOX, 0), Sweep.groupSpeed(F, G), vw, rq, PIECE);
    if (!out) return 0;
    const speed = Sweep.clusterSpeedOf(F, c);
    out = both(out, goesOn(gapTo6(F.cBox, 6 * c), speed, vw, rq, PIECE));
    if (!out) return 0;
    boxes(q, i, i + 1, true);
    if (F.cMulti[c]) out = both(out, goesOn(gapTo6(F.cBox, 6 * c), speed, M.vw[k], M.rq[k], CLUSTER));
    if (out && F.kOwn[kid])
      out = both(out, goesOn(gapTo6(F.kBox, 6 * kid), Sweep.kidSpeedOf(F, kid), M.vw[k], M.rq[k], KID));
    return out;
  }
  /* the measured pairs within the limits, in the order of the walk */
  const ORDER = new Int32Array(ROOM);
  function inOrder() {
    let n = 0;
    for (let k = 0; k < M.n; k++) {
      if (!(M.d[k] < LIM.d || M.f[k] < LIM.f)) continue;
      let p = n++;
      while (p > 0 && M.key[ORDER[p - 1]] > M.key[k]) {
        ORDER[p] = ORDER[p - 1];
        p--;
      }
      ORDER[p] = k;
    }
    return n;
  }
  /* The closest pair and the one that limits the step, as the walk finds them, into LAST. false: that depends on
     something beyond the limits, which are wider now. */
  const LAST = { best: -1, limit: -1 };
  function resolve(least) {
    const n = inOrder();
    NOW.b = least;
    NOW.h = NOW.m = Infinity;
    HERE.g = HERE.piece = HERE.i = HERE.cluster = HERE.kid = -1;
    WIDE.d = WIDE.f = 0;
    LAST.best = LAST.limit = -1;
    for (let e = 0; e < n; e++) {
      const k = ORDER[e],
        d = M.d[k],
        f = M.f[k];
      enter(M.g[k], M.i[k], M.s[k]);
      if (!(d < NOW.b || f < NOW.h)) continue;
      const r = seen(k);
      if (r < 0 && f < NOW.m) NOW.m = f;
      if (r <= 0) continue;
      if (f < NOW.h) {
        NOW.h = f;
        LAST.limit = k;
      }
      if (d < NOW.b) {
        NOW.b = d;
        LAST.best = k;
      }
    }
    let known = true;
    if (!(NOW.b < LIM.d) && LIM.d < Infinity) {
      known = false;
      WIDE.d = Math.max(WIDE.d, 2 * LIM.d);
    }
    if (!(NOW.h < LIM.f) && LIM.f < LIM.end) {
      known = false;
      WIDE.f = Math.max(WIDE.f, 2 * LIM.f);
    }
    if (known && !(NOW.m < NOW.h)) return true;
    LIM.d = Math.max(LIM.d, WIDE.d * (1 + REL) + EPS);
    LIM.f = Math.max(LIM.f, WIDE.f * (1 + REL));
    return false;
  }

  /* ---------------- the closest pair, with nothing known yet ---------------- */
  /* d: the closest distance, of the pair the walk meets first among equals (key: its place there); f: the shortest step */
  const BEST = { d: 0.5, f: 0.5, key: 0.5, i: -1, s: -1, at: 0.5 };
  /* the pairs of the front still to look at, the closest first (a heap) */
  const HEAP = new Int32Array(PAIRS);
  let heap = 0;
  function push(k) {
    const gap = FG[k];
    let p = heap++;
    while (p > 0) {
      const up = (p - 1) >> 1;
      if (FG[HEAP[up]] <= gap) break;
      HEAP[p] = HEAP[up];
      p = up;
    }
    HEAP[p] = k;
  }
  function pop() {
    const out = HEAP[0],
      k = HEAP[--heap],
      gap = FG[k];
    let p = 0;
    for (;;) {
      let q = 2 * p + 1;
      if (q >= heap) break;
      if (q + 1 < heap && FG[HEAP[q + 1]] < FG[HEAP[q]]) q++;
      if (FG[HEAP[q]] >= gap) break;
      HEAP[p] = HEAP[q];
      p = q;
    }
    HEAP[p] = k;
    return out;
  }
  /* The closest pair in the front from place `from` on, at this step; and, with `moving`, the shortest step. */
  function search(from, moving) {
    BEST.d = BEST.key = Infinity;
    BEST.f = moving ? Infinity : 0;
    BEST.i = BEST.s = -1;
    heap = 0;
    for (let k = from; k < front; k++) push(k);
    while (heap) {
      const k = pop();
      if (!promising(k, FG[k])) {
        if (moving) continue;
        return;
      }
      if (MOVE.tree.right[FN[k]] < 0) {
        inLeaf(k);
        continue;
      }
      const other = split(k);
      push(k);
      if (other >= 0) push(other);
    }
  }
  /* can pair k of the front still hold something closer, or that allows a shorter step? */
  const promising = (k, gap) =>
    gap <= BEST.d || (BEST.f > 0 && gap < limitOf(FV[k], CQ[FC[k]], MOVE.tree.pin[FN[k]], BEST.d, BEST.f));
  function inLeaf(k) {
    const { group, from, to, order } = MOVE.tree,
      c = FC[k],
      v = FN[k],
      g = group[v],
      slack = CKIND[c] === ARC ? FACETS * MOVE.Rc : 0;
    span(c);
    const { lo, hi } = SPAN;
    for (let i = lo; i < hi; i++)
      for (let e = from[v]; e < to[v]; e++) {
        const s = order[e];
        if (!promising(k, boxGap(FRAME[g], i, MOVE.F.sBox, 6 * s) - slack)) continue;
        if (!measure(g, i, s, Infinity)) continue;
        if (ONE.f < BEST.f) BEST.f = ONE.f;
        const key = (g * 65536 + i) * 65536 + s;
        if (ONE.d > BEST.d || (ONE.d === BEST.d && key > BEST.key) || ONE.d === Infinity) continue;
        BEST.d = ONE.d;
        BEST.key = key;
        BEST.i = i;
        BEST.s = s;
        BEST.at = ONE.at;
      }
  }

  /* ---------------- following a move ---------------- */
  const NOTHING = { mask: 0, ready: false, best: Infinity, shape: -1, seg: -1, t: 0 };
  const JOB = {
    /** @type {any} */ m: null,
    /** @type {any} */ ctx: null,
    live: false /* false: the walk does every step */,
    first: true,
    goesOn: false /* something limits the step, be it after the end of the move */,
    last: { best: -1, limit: -1 } /* pairs of the window that set the last step */,
    /* what the parts that don't move against the wire are away from it: worked out once */
    still: { ...NOTHING },
  };
  /**
   * Gets ready to follow a move from its start.
   * @param {any} m the move
   * @param {{P: any, T: any, M: any, quick?: boolean}} ctx
   */
  function start(m, ctx) {
    const { path, staticMask = 0 } = m.vel;
    JOB.m = m;
    JOB.ctx = ctx;
    JOB.first = true;
    Object.assign(JOB.still, NOTHING, { mask: staticMask });
    JOB.live = !!path;
    if (!path) return;
    const F = Sweep.prepare(ctx, m.vel),
      { rate } = path;
    Object.assign(MOVE, {
      path,
      F,
      tree: F.tree,
      P: ctx.P,
      x: rate.x,
      a: rate.a,
      y: rate.y,
      z: rate.z,
      bend: rate.bend,
      ...tilting(path, ctx.P),
      rn: ctx.T.rn,
      Rc: ctx.T.Rc,
      die: ctx.T.bushOD / 2,
      groups: 15 & ~staticMask,
    });
    RUN.bending = !!path.bend || path.pushing;
    layout(0);
  }
  /* how the arm of the pin lift tilts during the move */
  function tilting(path, P) {
    const arm = liftArm(P);
    if (!arm) return { lean: 0, perArm: 0, atDie: 1 };
    const { px, pz } = liftPose(path.Y, P);
    return {
      lean: Math.max(Math.abs(P.lift - path.Y), Math.abs(P.lift - path.Y - path.dY)) / arm,
      perArm: 1 / arm,
      atDie: 1 + Math.sqrt(px * px + pz * pz) / arm,
    };
  }
  function loadWire(W, from) {
    let n = 0;
    const add = (x, y, z, l) => {
      BX[n] = WORLD[3 * n] = x;
      BY[n] = WORLD[3 * n + 1] = y;
      BZ[n] = WORLD[3 * n + 2] = z;
      BL[n] = LAM[n] = l;
      n++;
    };
    if (MOVE.shifts) add(-MOVE.rn, 0, 0, 0);
    for (let i = from; i < W.p.length; i++) add(W.p[i][0], W.p[i][1], W.p[i][2], W.lam[i]);
    MOVE.n = n;
  }
  /* The wire's points and chunks from step t on. A bend starts with the wire as it was; once some of it lies round the
     die there is an arc in it. */
  function layout(t) {
    const p = MOVE.path;
    MOVE.shifts = !p.bend && p.dX !== 0;
    MOVE.bent = !!p.bend && legAt(p, t) >= 1e-9;
    /* a feed this short may leave the wire as it is (feedW): not worth following */
    if (MOVE.shifts && Math.abs(p.dX) < 1e-5) JOB.live = false;
    if (!JOB.live) return;
    /* as feedW does it */
    const straight = p.W.p.length > 1 && Sweep.onAx(p.W.p[0]) && Sweep.onAx(p.W.p[1]);
    MOVE.added = MOVE.shifts && !straight;
    loadWire(p.W, MOVE.shifts && straight ? 1 : 0);
    if (p.bend) {
      const { Rc, rn } = MOVE,
        ca = Math.cos(p.A * DEG),
        sa = Math.sin(p.A * DEG);
      Object.assign(BEND, { s: p.s, y1: ca, y2: sa, z1: -sa, z2: ca, cx: -rn, cy: p.s * Rc * ca, cz: p.s * Rc * sa });
      if (MOVE.bent && !straightAtDie(Rc * p.amax * DEG)) JOB.live = false;
    }
    /* what stays put during the move */
    setHead(p.A);
    setLift(p.Y);
    setDisc(p.Z);
    AT.dieZone = p.arc != null ? p.arc + MOVE.rn + MOVE.die + 2 : MOVE.rn + 1;
    AT.turned = 0;
    AT.alpha = p.bend ? legAt(p, t) : 0;
    makeChunks();
    WIN.t = -1;
    JOB.last.best = JOB.last.limit = -1;
  }
  /* only wire that lies straight along the feed axis may go into the arc */
  function straightAtDie(length) {
    for (let i = 0; i < MOVE.n; i++)
      if (BL[i] <= length + 1e-6 && !(onAxis(i) && Math.abs(BX[i] + MOVE.rn - BL[i]) < 1e-6)) return false;
    return true;
  }
  /**
   * The state at time t of the move, which comes after the last one: RUN then holds the closest distance (best) with its
   * shape, wire segment (seg) and place on it (t), and how long the move can go on (dt).
   * @param {number} t
   */
  function step(t) {
    if (JOB.live && JOB.m.vel.path.bend && legAt(MOVE.path, t) >= 1e-9 !== MOVE.bent) layout(t);
    if (!JOB.live) return walk(t);
    pose(t);
    limits();
    const { f } = LIM;
    for (let round = 0; round < 12; round++) {
      if (!covered() || WIN.t - t > 3 * STEPS * f) plan(f);
      gather();
      if (M.n > ROOM || WIN.n >= PAIRS - 64 || front >= PAIRS - 64) break;
      if (resolve(JOB.first ? Infinity : JOB.still.best)) return finish();
    }
    walk(t);
  }
  const covered = () =>
    AT.t <= WIN.t && AT.turned <= WIN.turned && LIM.d <= WIN.d && LIM.f <= WIN.f && AT.j0 >= WIN.j0;
  /* the first limits: from the pairs that set the last step */
  function limits() {
    const { last, still, first } = JOB;
    M.n = 0;
    if (last.best >= 0) look(last.best, Infinity);
    if (last.limit >= 0 && last.limit !== last.best) look(last.limit, Infinity);
    let d = first ? Infinity : still.best,
      f = Infinity;
    for (let k = 0; k < M.n; k++) {
      if (M.d[k] < d) d = M.d[k];
      if (M.f[k] < f) f = M.f[k];
    }
    if (d === Infinity || f === Infinity) {
      front = 0;
      addRoots(MOVE.groups);
      search(0, true);
      d = Math.min(d, BEST.d);
      f = Math.min(f, BEST.f);
    }
    LIM.end = (1 - AT.t) * (1 + REL) + 1e-12;
    JOB.goesOn = f < Infinity;
    if (JOB.goesOn) f = Math.min(f, LIM.end);
    LIM.d = d * (1 + REL) + EPS;
    LIM.f = f * (1 + REL);
  }
  /* the step's result into RUN */
  function finish() {
    const { still, last, first } = JOB,
      { best, limit } = LAST;
    if (first && still.mask) {
      const moving = front;
      addRoots(still.mask);
      search(moving, false);
      front = moving;
      Object.assign(still, { ready: true, best: BEST.d, shape: BEST.s, seg: BEST.i, t: BEST.s < 0 ? 0 : BEST.at });
    }
    /* of two just as close, the walk keeps the one it meets first: at the start of the move the parts that move */
    const own = best >= 0 && (!first || !(still.best < M.d[best]));
    RUN.best = own ? M.d[best] : still.best;
    RUN.shape = own ? M.s[best] : still.shape;
    RUN.seg = own ? M.i[best] : still.seg;
    RUN.t = own ? M.at[best] : still.t;
    RUN.dt = limit >= 0 ? M.f[limit] : JOB.goesOn ? 1 : Infinity;
    last.best = best >= 0 ? M.entry[best] : -1;
    last.limit = limit >= 0 ? M.entry[limit] : -1;
    JOB.first = false;
  }
  /* the same from the walk over all shapes */
  function walk(t) {
    const { m, ctx, last, still } = JOB;
    Sweep.clearance(m.at(t), ctx, m.vel, still.mask ? still : null, !!ctx.quick);
    last.best = last.limit = -1;
    JOB.first = false;
  }

  const API = { start, step };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.WBSimTrack = API;
})(typeof window !== 'undefined' ? window : globalThis);
