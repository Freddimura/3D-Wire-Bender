/* Wire Bender planner (sim.js), part: the wire at one step of a move, to the last bit as the simulation has it
   (sim-part.js), but only the points that are asked for: in the frame of each group of machine parts, in short runs
   (chunks) with their boxes, and how fast these can come closer. The stepper (sim-track.js) works from it.
   No DOM; also runs in Node and in the planning worker. */
(function (root) {
  'use strict';
  const load = typeof require !== 'undefined' ? require : null;
  const { DEG, onAx } = root.WBSimVector || load('./sim-vector.js');
  const { liftArm, liftPose } = root.WBSimKinematics || load('./sim-kinematics.js');
  const { LIFT, HEAD, FIXED } = root.WBSimShapes || load('./sim-shapes.js');
  const { WORLD, INHEAD, INLIFT, INDISC, LAM, RUN } =
    root.WBSimDistance || load('./sim-distance.js');
  const FRAME = [INDISC, INLIFT, INHEAD, WORLD],
    EPS = 1e-7;

  /* ---------------- the move being followed ---------------- */
  const POINTS = LAM.length,
    IN_ARC = 32; // points of the arc round the die, at most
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
    chunks: 0 /* how many there are */,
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

  /**
   * Gets ready to follow a move.
   * @param {any} path the move's path (sim-moves.js)
   * @param {{P: any, T: any}} ctx
   * @param {any} F the machine's shapes (sim-shapes.js flatModel)
   * @param {number} staticMask the groups of parts that don't move against the wire (a bit each)
   */
  function setMove(path, ctx, F, staticMask) {
    const { rate } = path;
    Object.assign(MOVE, {
      path,
      F,
      tree: F.tree,
      P: ctx.P,
      x: rate.x,
      a: rate.a,
      y: rate.y,
      z: rate.z,
      bend: rate.bend * (path.swift || 1),
      ...tilting(path, ctx.P),
      rn: ctx.T.rn,
      Rc: ctx.T.Rc,
      die: ctx.T.bushOD / 2,
      groups: 15 & ~staticMask,
    });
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
  /* is part of the wire round the die at time t? */
  const bentAt = (t) => !!MOVE.path.bend && legAt(t) >= 1e-9;
  /**
   * The wire's points and chunks from step t on. A bend starts with the wire as it was; once some of it lies round the
   * die (bentAt) there is an arc in it.
   * @param {number} t
   * @returns {boolean} false: this can't be followed
   */
  function layout(t) {
    const p = MOVE.path;
    MOVE.shifts = !p.bend && p.dX !== 0;
    MOVE.bent = bentAt(t);
    /* a feed this short may leave the wire as it is (feedW): not worth following */
    if (MOVE.shifts && Math.abs(p.dX) < 1e-5) return false;
    if (p.W.p.length + IN_ARC > POINTS) return false;
    /* as feedW does it */
    const straight = p.W.p.length > 1 && onAx(p.W.p[0]) && onAx(p.W.p[1]);
    MOVE.added = MOVE.shifts && !straight;
    loadWire(p.W, MOVE.shifts && straight ? 1 : 0);
    if (p.bend) {
      const { Rc, rn } = MOVE,
        ca = Math.cos(p.A * DEG),
        sa = Math.sin(p.A * DEG),
        middle = { cx: -rn, cy: p.s * Rc * ca, cz: p.s * Rc * sa };
      Object.assign(BEND, { s: p.s, y1: ca, y2: sa, z1: -sa, z2: ca, ...middle });
      if (MOVE.bent && !straightAtDie(Rc * p.amax * DEG)) return false;
    }
    /* what stays put during the move */
    setHead(p.A);
    setLift(p.Y);
    setDisc(p.Z);
    AT.dieZone = p.arc != null ? p.arc + MOVE.rn + MOVE.die + 2 : MOVE.rn + 1;
    AT.turned = 0;
    AT.alpha = p.bend ? legAt(t) : 0;
    return makeChunks();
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
  /* only wire that lies straight along the feed axis may go into the arc */
  function straightAtDie(length) {
    for (let i = 0; i < MOVE.n; i++)
      if (BL[i] <= length + 1e-6 && !(onAxis(i) && Math.abs(BX[i] + MOVE.rn - BL[i]) < 1e-6))
        return false;
    return true;
  }

  /* ---------------- one step ---------------- */
  /** The leg's angle (rad) at time t of a bend. */
  function legAt(t) {
    const p = MOVE.path,
      z = p.z0 + p.dz * t;
    return Math.min(p.amax, Math.max(0, Math.max(p.floor, p.leg(z)))) * DEG;
  }
  /** Goes to time t of the move (never back). */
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
  const DONE = new Float64Array(4 * POINTS);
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
  /** Works out point i in the frame of group g (FRAME), once a step. */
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
  const CHUNKS = 1 << 13 /* at most */,
    LONG = 12 /* mm */,
    MANY = 8; /* segments */
  const PLAIN = 0,
    AXIS = 1 /* on the feed axis: only the pins count against it */,
    ARC = 2 /* the wire round the die */,
    /* The arc is drawn with straight pieces, more of them as it grows: so much (times its radius) can that change it. */
    FACETS = 0.005;
  const CA = new Int32Array(CHUNKS) /* first and last point, at the start of the move */,
    CB = new Int32Array(CHUNKS),
    CKIND = new Uint8Array(CHUNKS),
    CDIE = new Uint8Array(CHUNKS) /* may touch the parts at the die during the whole move */,
    CW = new Float64Array(CHUNKS) /* fastest wire point */,
    CQ = new Float64Array(CHUNKS) /* farthest from the head's axis */,
    CF = new Float64Array(CHUNKS) /* farthest from the middle of the disc */,
    CR = new Float64Array(CHUNKS) /* movement per radian of a bend */,
    CSTAMP = new Float64Array(4 * CHUNKS) /* the step its box was worked out at */,
    CBOX = new Float64Array(24 * CHUNKS); /* its box in each frame */
  /** Does point i lie on the feed axis at the start of the move? */
  const onAxis = (i) => Math.abs(BY[i]) < 1e-7 && Math.abs(BZ[i]) < 1e-7;
  function addChunk(a, b, kind) {
    if (MOVE.chunks >= CHUNKS) return false;
    const c = MOVE.chunks++,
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
    CDIE[c] = alwaysAtDie(kind === ARC ? 0 : BL[b - 1]) ? 1 : 0;
    CSTAMP.fill(0, 4 * c, 4 * c + 4);
    return true;
  }
  /* does wire from l on stay within reach of the die for the whole move? */
  function alwaysAtDie(l) {
    const { path, rn, Rc, die } = MOVE,
      zone = rn + die + 2 - 1e-6;
    if (path.bend) return l <= Math.min(legAt(0), legAt(1)) * Rc + zone;
    return path.arc != null ? l <= path.arc + zone : l + Math.max(0, path.dX) <= rn + 1 - 1e-6;
  }
  /* false: the wire is too long for that */
  function makeChunks() {
    const n = MOVE.n;
    let i = 0,
      room = true;
    MOVE.chunks = 0;
    if (MOVE.bent) addChunk(0, 0, ARC);
    else {
      while (i < n - 1 && onAxis(i) && onAxis(i + 1)) i++;
      if (i > 0) addChunk(0, i, AXIS);
    }
    let a = i,
      len = 0;
    for (; i < n - 1 && room; i++) {
      const dx = BX[i + 1] - BX[i],
        dy = BY[i + 1] - BY[i],
        dz = BZ[i + 1] - BZ[i],
        l = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (i > a && (len + l > LONG || i - a >= MANY)) {
        room = addChunk(a, i, PLAIN);
        a = i;
        len = 0;
      }
      len += l;
    }
    return room && (n - 1 <= a || addChunk(a, n - 1, PLAIN));
  }
  /* the first and last point of a chunk at this step (none left when hi <= lo) */
  const SPAN = { lo: 0, hi: 0 };
  /** Finds these for chunk c. */
  function span(c) {
    if (CKIND[c] === ARC) {
      SPAN.lo = 0;
      SPAN.hi = AT.nA;
      return;
    }
    SPAN.lo = MOVE.bent && CA[c] < AT.j0 - 1 ? AT.nA : CA[c] + AT.off;
    SPAN.hi = CB[c] + AT.off;
  }
  /** The box of chunk c in the frame of group g; returns where it is in CBOX. */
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
    const { x, a, y, z, perArm, atDie } = MOVE;
    let all = x;
    if (g < FIXED) all += a * CQ[c];
    if (g < HEAD) all += y * (CF[c] * perArm + atDie);
    if (g < LIFT) all += z * CF[c];
    GO.x = GO.y = GO.z = all;
    GO.bx = GO.by = GO.bz = MOVE.bent ? CR[c] : 0;
  }
  /** Works that out for chunk c and node v, into GO. */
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
  /* how much of a certain distance the movement GO can use up, during the whole move and per radian */
  const RATE = { t: 0.5, a: 0.5 };
  /** Works that out for distance d, measured in the direction (x, y, z). */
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

  const API = {
    ARC,
    AT,
    AXIS,
    bentAt,
    BL,
    CBOX,
    CDIE,
    chunkBox,
    CKIND,
    closing,
    CQ,
    CW,
    FACETS,
    FRAME,
    layout,
    legAt,
    MOVE,
    movement,
    onAxis,
    place,
    pose,
    RATE,
    setMove,
    span,
    SPAN,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.WBSimWire = API;
})(typeof window !== 'undefined' ? window : globalThis);
