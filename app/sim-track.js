/* Wire Bender planner (sim.js), part: following the closest machine parts along a move (prototype).
   No DOM; also runs in Node and in the planning worker. */
(function (root) {
  'use strict';
  const load = typeof require !== 'undefined' ? require : null;
  const { DEG } = root.WBSimVector || load('./sim-vector.js');
  const { liftArm, liftPose } = root.WBSimKinematics || load('./sim-kinematics.js');
  const Sweep = root.WBSimSweep || load('./sim-sweep.js');
  const { RUN, WORLD, HEAD, LIFT, DISC, exact, exactBox, exactCyl, allowFor, pairV, flatModel } = Sweep;
  const FRAME = [DISC, LIFT, HEAD, WORLD];
  const EPS = 1e-7,
    REL = 1e-9,
    CAP = 40;
  const TUNE = { leaf: 2, spread: 20, steps: 4, grow: 1.6, chunkLen: 12, chunkMax: 8 };
  const COUNT = { fast: 0, exact: 0, pairs: 0, evals: 0, hot: 0, list: 0, plans: 0, nodes: 0, why: {} };

  function hypot(a, b) {
    return Math.sqrt(a * a + b * b);
  }

  /* ---------------- the move being followed ---------------- */
  const CAPW = 1 << 14;
  const BX = new Float64Array(CAPW),
    BY = new Float64Array(CAPW),
    BZ = new Float64Array(CAPW),
    BL = new Float64Array(CAPW),
    LAM = new Float64Array(CAPW);
  /* the move */
  const MV = {
    /** @type {any} */ path: null,
    /** @type {any} */ F: null,
    /** @type {any} */ tree: null,
    /** @type {any} */ P: null,
    /** @type {any} */ T: null,
    /** @type {any} */ stat: null,
    x: 0.5,
    a: 0.5,
    z: 0.5,
    y: 0.5,
    bend: 0.5,
    rn: 0.5,
    Rc: 0.5,
    die: 0.5,
    n: 0,
    shifts: false,
    bends: false,
    bent: false,
    groups: 15,
    nc: 0,
    onlyAxis: false,
    live: false,
  };
  /* where everything is at this time step */
  const AT = {
    now: 0,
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
    /* a bend: angle, arc points, how the leg turns */
    alpha: 0.5,
    turned: 0.5,
    nA: 0,
    j0: 0,
    off: 0,
    La: 0.5,
    ex: 0.5,
    ey: 0.5,
    ez: 0.5,
    p0x: 0.5,
    cr: 0.5,
    sr: 0.5,
    c1: 0.5,
    n: 0,
  };
  const BD = { A: 0.5, s: 1, y1: 0.5, y2: 0.5, z1: 0.5, z2: 0.5, cx: 0.5, cy: 0.5, cz: 0.5 };

  function bendAngle(path, t) {
    const z = path.z0 + path.dz * t;
    return Math.min(path.amax, Math.max(0, Math.max(path.floor, path.leg(z)))) * DEG;
  }
  function pose(t) {
    const p = MV.path;
    AT.now++;
    AT.t = t;
    AT.n = MV.n;
    AT.off = 0;
    AT.j0 = 0;
    if (MV.shifts) AT.shift = p.dX * t;
    if (MV.a > 0) setHead(p.A + p.dA * t);
    if (MV.y > 0) setLift(p.Y + p.dY * t);
    if (p.bend) poseBend(p, t);
    else {
      if (MV.z > 0) setDisc(p.Z + p.dZ * t);
      if (p.arc != null) AT.dieZone = p.arc + p.dX * t + MV.rn + MV.die + 2;
    }
  }
  function setHead(A) {
    AT.ca = Math.cos(A * DEG);
    AT.sa = Math.sin(A * DEG);
  }
  function setLift(Y) {
    const L = liftPose(Y, MV.P);
    AT.lc = L.c;
    AT.ls = L.s;
    AT.lx = L.px;
    AT.lz0 = L.pz;
    AT.lz = L.pz + L.dz;
    AT.forkEnd = Y > 0.01 ? MV.path.fork - 1e-6 : -Infinity;
  }
  function setDisc(Z) {
    AT.cz = Math.cos(Z * DEG);
    AT.sz = Math.sin(Z * DEG);
  }
  function poseBend(p, t) {
    const z = p.z0 + p.dz * t,
      al = Math.min(p.amax, Math.max(0, Math.max(p.floor, p.leg(z)))),
      alpha = al * DEG;
    setDisc(p.zs + p.s * z);
    AT.dieZone = MV.Rc * al * DEG + MV.rn + MV.die + 2;
    AT.turned += Math.abs(alpha - AT.alpha);
    AT.alpha = alpha;
    if (alpha < 1e-9) return;
    const Rc = MV.Rc,
      nA = Math.max(2, Math.ceil(alpha / (8 * DEG))),
      La = Rc * alpha;
    let j0 = 0;
    while (j0 < MV.n && !(BL[j0] > La + 1e-9)) j0++;
    AT.nA = nA;
    AT.La = La;
    AT.j0 = j0;
    AT.off = nA + 1 - j0;
    AT.n = nA + 1 + MV.n - j0;
    const ang = p.s * alpha;
    AT.p0x = -MV.rn + La;
    AT.cr = Math.cos(ang);
    AT.sr = Math.sin(ang);
    AT.c1 = 1 - AT.cr;
    arcPoint(nA);
    AT.ex = WORLD[3 * nA];
    AT.ey = WORLD[3 * nA + 1];
    AT.ez = WORLD[3 * nA + 2];
  }
  function arcPoint(k) {
    const b = (AT.alpha * k) / AT.nA,
      sb = MV.Rc * Math.sin(b),
      cb = -BD.s * MV.Rc * Math.cos(b),
      j = 3 * k;
    WORLD[j] = BD.cx + sb;
    WORLD[j + 1] = BD.cy + BD.y1 * cb;
    WORLD[j + 2] = BD.cz + BD.y2 * cb;
    LAM[k] = MV.Rc * b;
  }
  /* wire points i0..i1 in the world */
  function world(i0, i1) {
    if (!MV.bent) {
      if (!MV.shifts) return;
      const d = AT.shift;
      for (let i = i0 > 0 ? i0 : 1; i <= i1; i++) {
        WORLD[3 * i] = BX[i] + d;
        LAM[i] = BL[i] + d;
      }
      return;
    }
    let i = i0;
    for (; i <= AT.nA && i <= i1; i++) arcPoint(i);
    const { ex, ey, ez, p0x, cr, sr, c1, off } = AT,
      { z1, z2 } = BD;
    for (; i <= i1; i++) {
      const q = i - off,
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
  }
  function toFrame(g, i0, i1) {
    const e = 3 * i1 + 3;
    if (g === 2) {
      const { ca, sa } = AT;
      for (let j = 3 * i0; j < e; j += 3) {
        const y = WORLD[j + 1],
          z = WORLD[j + 2];
        HEAD[j] = WORLD[j];
        HEAD[j + 1] = y * ca + z * sa;
        HEAD[j + 2] = -y * sa + z * ca;
      }
    } else if (g === 1) {
      const { lc, ls, lx, lz, lz0 } = AT;
      for (let j = 3 * i0; j < e; j += 3) {
        const x = HEAD[j] - lx,
          z = HEAD[j + 2] - lz;
        LIFT[j] = lx + x * lc - z * ls;
        LIFT[j + 1] = HEAD[j + 1];
        LIFT[j + 2] = lz0 + x * ls + z * lc;
      }
    } else {
      const { cz, sz } = AT;
      for (let j = 3 * i0; j < e; j += 3) {
        const x = LIFT[j],
          y = LIFT[j + 1];
        DISC[j] = x * cz + y * sz;
        DISC[j + 1] = -x * sz + y * cz;
        DISC[j + 2] = LIFT[j + 2];
      }
    }
  }
  /* wire points i0..i1 in the frame of group g */
  function place(g, i0, i1) {
    world(i0, i1);
    for (let f = 2; f >= g; f--) toFrame(f, i0, i1);
  }

  /* ---------------- chunks of wire ---------------- */
  const MAXC = 1 << 13;
  const CA = new Int32Array(MAXC),
    CB = new Int32Array(MAXC),
    CKIND = new Uint8Array(MAXC) /* 0 plain, 1 on the feed axis, 2 the arc of a bend */,
    CW = new Float64Array(MAXC) /* fastest wire point */,
    CQ = new Float64Array(MAXC) /* farthest from the head axis */,
    CR = new Float64Array(MAXC) /* movement per radian of a bend */,
    CSTAMP = new Int32Array(4 * MAXC),
    CBOX = new Float64Array(24 * MAXC),
    CLIM = new Float64Array(MAXC),
    CLIMS = new Int32Array(MAXC);
  function addChunk(a, b, kind) {
    const c = MV.nc++;
    CA[c] = a;
    CB[c] = b;
    CKIND[c] = kind;
    let q = 0,
      r = 0,
      l = 0;
    if (kind === 2) {
      r = MV.Rc;
      l = MV.Rc * MV.path.amax * DEG;
      q = 2 * MV.Rc;
    } else {
      const La = MV.bent ? MV.Rc * MV.path.amax * DEG : 0;
      for (let i = a; i <= b; i++) {
        q = Math.max(q, hypot(BY[i], BZ[i]));
        l = Math.max(l, BL[i]);
        if (MV.bent) {
          const yz = BY[i] * BY[i] + BZ[i] * BZ[i],
            x0 = BX[i] + MV.rn,
            x1 = x0 - La;
          r = Math.max(r, Math.sqrt(Math.max(x0 * x0, x1 * x1) + yz));
        }
      }
    }
    CQ[c] = q + EPS;
    CR[c] = r + EPS;
    CW[c] = MV.bend > 0 ? MV.bend * (2 * MV.Rc + MV.rn + l) + EPS : MV.x;
    CSTAMP.fill(0, 4 * c, 4 * c + 4);
    CLIMS[c] = 0;
    return c;
  }
  const onAxis = (i) => Math.abs(BY[i]) < 1e-7 && Math.abs(BZ[i]) < 1e-7;
  function makeChunks() {
    const n = MV.n;
    MV.nc = 0;
    let i = 0;
    if (MV.bent) addChunk(0, 0, 2);
    else {
      while (i < n - 1 && onAxis(i) && onAxis(i + 1)) i++;
      if (i > 0) addChunk(0, i, 1);
    }
    let a = i,
      len = 0;
    for (; i < n - 1; i++) {
      const L = Math.sqrt((BX[i + 1] - BX[i]) ** 2 + (BY[i + 1] - BY[i]) ** 2 + (BZ[i + 1] - BZ[i]) ** 2);
      if (i > a && (len + L > TUNE.chunkLen || i - a >= TUNE.chunkMax)) {
        addChunk(a, i, 0);
        a = i;
        len = 0;
      }
      len += L;
    }
    if (n - 1 > a) addChunk(a, n - 1, 0);
    MV.onlyAxis = MV.nc === 1 && CKIND[0] === 1;
  }
  /* the wire points of chunk c at this time step: [LO, HI], none when HI <= LO */
  const SPAN = { lo: 0, hi: 0 };
  function span(c) {
    if (CKIND[c] === 2) {
      SPAN.lo = 0;
      SPAN.hi = AT.nA;
    } else {
      const a = CA[c];
      SPAN.lo = (a > AT.j0 - 1 ? a : AT.j0 - 1) + AT.off;
      if (!MV.bent) SPAN.lo = a;
      SPAN.hi = CB[c] + AT.off;
    }
  }
  function ensure(c, g) {
    const cg = 4 * c + g;
    if (CSTAMP[cg] === AT.now) return;
    CSTAMP[cg] = AT.now;
    if (g < 3) ensure(c, g + 1);
    span(c);
    const lo = SPAN.lo,
      hi = SPAN.hi;
    if (hi > lo) {
      if (g === 3) world(lo, hi);
      else toFrame(g, lo, hi);
    }
    const q = FRAME[g];
    let x0 = Infinity,
      y0 = Infinity,
      z0 = Infinity,
      x1 = -Infinity,
      y1 = -Infinity,
      z1 = -Infinity;
    if (hi > lo)
      for (let j = 3 * lo, e = 3 * hi + 3; j < e; j += 3) {
        const x = q[j],
          y = q[j + 1],
          z = q[j + 2];
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
        if (z < z0) z0 = z;
        if (z > z1) z1 = z;
      }
    const o = 6 * cg;
    CBOX[o] = x0;
    CBOX[o + 1] = y0;
    CBOX[o + 2] = z0;
    CBOX[o + 3] = x1;
    CBOX[o + 4] = y1;
    CBOX[o + 5] = z1;
  }
  /* how fast (per unit of t, and per radian of a bend) the gap just measured can shrink, from its direction */
  const RATE = { t: 0.5, r: 0.5 };
  function gapTo(c, v) {
    const g = MV.tree.group[v],
      b = MV.tree.box,
      o = 6 * v,
      p = 6 * (4 * c + g);
    ensure(c, g);
    const gx = b[o] > CBOX[p + 3] ? b[o] - CBOX[p + 3] : CBOX[p] > b[o + 3] ? CBOX[p] - b[o + 3] : 0,
      gy =
        b[o + 1] > CBOX[p + 4]
          ? b[o + 1] - CBOX[p + 4]
          : CBOX[p + 1] > b[o + 4]
            ? CBOX[p + 1] - b[o + 4]
            : 0,
      gz =
        b[o + 2] > CBOX[p + 5]
          ? b[o + 2] - CBOX[p + 5]
          : CBOX[p + 2] > b[o + 5]
            ? CBOX[p + 2] - b[o + 5]
            : 0;
    const gap = Math.sqrt(gx * gx + gy * gy + gz * gz);
    CLR.h = 1;
    CLR.da = 0;
    shiftOf(c, v);
    if (gap > 0) RATE.t = (gx * SH.x + gy * SH.y + gz * SH.z) / gap;
    else RATE.t = Math.sqrt(SH.x * SH.x + SH.y * SH.y + SH.z * SH.z);
    RATE.r = 0;
    if (MV.bent) {
      CLR.h = 0;
      CLR.da = 1;
      shiftOf(c, v);
      if (gap > 0) RATE.r = (gx * SH.x + gy * SH.y + gz * SH.z) / gap;
      else RATE.r = Math.sqrt(SH.x * SH.x + SH.y * SH.y + SH.z * SH.z);
    }
    return gap;
  }

  /* ---------------- the list of (chunk, node) pairs that together cover everything ---------------- */
  const MAXL = 1 << 16;
  const LC = new Int32Array(MAXL),
    LN = new Int32Array(MAXL),
    LD = new Float64Array(MAXL) /* certain distance, with the movement so far added back */,
    LS = new Float64Array(MAXL) /* movement per unit of t */,
    LR = new Float64Array(MAXL) /* movement per radian of a bend */,
    LV = new Float64Array(MAXL) /* speed the step size is worked out with */,
    LHOT = new Uint8Array(MAXL);
  const LIST = { n: 0, hot: 0, tH: 0.5, turnedH: 0.5, dH: 0.5, fH: 0.5 };
  /* thresholds at this time step: what is at least LIM.d away and can't matter before LIM.f is out */
  const LIM = { d: 0.5, f: 0.5 };
  function setEntry(k, c, v) {
    const T = MV.tree,
      ra = T.ra[v],
      q = CQ[c],
      turn = MV.a * (q < ra ? q : ra);
    LC[k] = c;
    LN[k] = v;
    LS[k] =
      (turn > 0 ? Math.sqrt(MV.x * MV.x + turn * turn) : MV.x) +
      MV.y * T.lk[v] +
      (T.round[v] ? 0 : MV.z * T.rz[v]);
    LR[k] = MV.bent ? CR[c] : 0;
    const V = CW[c] + MV.a * ra + MV.z * T.rz[v] + MV.y * T.lk[v];
    LV[k] = T.pin[v] ? 2 * V : V;
  }
  /* the distance from which on a pair can't matter: nothing closer than d, no step shorter than f */
  function limitOf(k, d, f) {
    const wr = RUN.wr,
      reach = RUN.reach;
    let lim = d;
    if (f < Infinity) {
      const a = f * LV[k],
        far = wr + (a > reach ? 2 * a : a + reach);
      if (LV[k] > 0) {
        let l2 = far;
        if (RUN.rx) {
          const r = turnLimit(LC[k], MV.tree.pin[LN[k]] ? 2 * f : f);
          if (r < l2) l2 = r;
        }
        if (l2 > lim) lim = l2;
      }
    } else if (LV[k] > 0) lim = Infinity;
    return lim + EPS;
  }
  /* the same for a head turn, where a part near the wire can't be faster than the wire's distance from the axis allows */
  function turnLimit(c, f) {
    const K = (f * RUN.rx * CQ[c]) / 0.7,
      q = CQ[c],
      mg = RUN.reach,
      r1 = K + Math.sqrt(K * K + 2 * K * q),
      r2 = (mg + K + Math.sqrt((mg + K) * (mg + K) + 4 * K * q)) / 2;
    return RUN.wr + Math.max(r1, r2, mg, 0.08);
  }
  function startList() {
    const T = MV.tree;
    LIST.n = 0;
    LIST.hot = 0;
    for (let c = 0; c < MV.nc; c++)
      for (let g = 0; g < 4; g++) {
        if (!(MV.groups & (1 << g)) || T.root[g] < 0) continue;
        if (CKIND[c] === 1 && !T.pin[T.root[g]]) continue;
        setEntry(LIST.n, c, T.root[g]);
        LD[LIST.n++] = -1;
      }
  }
  function swap(a, b) {
    let x = LC[a];
    LC[a] = LC[b];
    LC[b] = x;
    x = LN[a];
    LN[a] = LN[b];
    LN[b] = x;
    x = LHOT[a];
    LHOT[a] = LHOT[b];
    LHOT[b] = x;
    let y = LD[a];
    LD[a] = LD[b];
    LD[b] = y;
    y = LS[a];
    LS[a] = LS[b];
    LS[b] = y;
    y = LR[a];
    LR[a] = LR[b];
    LR[b] = y;
    y = LV[a];
    LV[a] = LV[b];
    LV[b] = y;
  }
  /* sort the list into pairs to look at in the next few steps (hot, first) and the rest */
  function replan() {
    const T = MV.tree,
      t = AT.t,
      turned = AT.turned;
    COUNT.plans++;
    LIST.dH = LIM.d * TUNE.grow;
    LIST.fH = LIM.f * TUNE.grow;
    LIST.tH = Math.min(1, t + (LIM.f < Infinity ? TUNE.steps * LIM.f : 1));
    LIST.turnedH = MV.bent ? turned + Math.abs(bendAngle(MV.path, LIST.tH) - AT.alpha) + EPS : turned;
    const dt = LIST.tH - t,
      da = LIST.turnedH - turned;
    let k = 0;
    while (k < LIST.n) {
      const lim = limitOf(k, LIST.dH, LIST.fH);
      if (LD[k] - LS[k] * (t + dt) - LR[k] * (turned + da) >= lim) {
        LHOT[k++] = 0;
        continue;
      }
      const v = LN[k],
        gap = gapTo(LC[k], v) - (CKIND[LC[k]] === 2 ? 0.005 * MV.Rc : 0);
      COUNT.nodes++;
      LS[k] = RATE.t;
      LR[k] = RATE.r;
      LD[k] = gap + LS[k] * t + LR[k] * turned;
      if (gap - LS[k] * dt - LR[k] * da >= lim) {
        LHOT[k++] = 0;
        continue;
      }
      if (T.right[v] < 0) {
        LHOT[k++] = 1;
        continue;
      }
      const c = LC[k],
        r = T.right[v];
      if (CKIND[c] === 1) {
        /* wire on the feed axis meets only the pins */
        const l = T.pin[v + 1],
          rr = T.pin[r];
        if (l && rr) {
          setEntry(LIST.n, c, r);
          LD[LIST.n++] = -1;
        }
        setEntry(k, c, l ? v + 1 : r);
      } else {
        setEntry(LIST.n, c, r);
        LD[LIST.n++] = -1;
        setEntry(k, c, v + 1);
      }
      LD[k] = -1;
    }
    let a = 0,
      b = LIST.n - 1;
    for (;;) {
      while (a <= b && LHOT[a]) a++;
      while (b >= a && !LHOT[b]) b--;
      if (a >= b) break;
      swap(a++, b--);
    }
    LIST.hot = a;
  }

  /* ---------------- the pairs of wire segment and shape that matter at this time step ---------------- */
  const MAXP = 1 << 12;
  const PI = new Int32Array(MAXP),
    PS = new Int32Array(MAXP),
    PKIND = new Uint8Array(MAXP),
    PK = new Float64Array(MAXP),
    PL = new Float64Array(MAXP),
    PD = new Float64Array(MAXP),
    PT = new Float64Array(MAXP),
    PF = new Float64Array(MAXP),
    PV = new Float64Array(MAXP),
    PQ = new Float64Array(MAXP),
    PB = new Float64Array(MAXP);
  const PAIR = { n: 0, over: false };
  /* the shortest step any gap of c or more allows (allowFor drops back to its floor just past the margin) */
  function leastAllow(c) {
    const { mg, quick } = RUN;
    if (quick) return c > 0.2 ? c - 0.1 : 0.1;
    if (!(c > mg)) return 0.1;
    const a = 0.5 * c < c - mg ? 0.5 * c : c - mg;
    return a > 0.1 ? a : 0.1;
  }
  /* the pairs of one leaf and one chunk that are closer than LIM.d or allow less than LIM.f, measured exactly */
  function collect(c, v, lim) {
    const T = MV.tree,
      F = MV.F,
      g = T.group[v],
      q = FRAME[g],
      { sBox } = F,
      l2 = lim * lim,
      from = T.from[v],
      to = T.to[v];
    span(c);
    for (let i = SPAN.lo, end = SPAN.hi; i < end; i++) {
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
        z1 = az > bz ? az : bz;
      for (let e = from; e < to; e++) {
        const s = T.order[e],
          o = 6 * s,
          gx = sBox[o] > x1 ? sBox[o] - x1 : x0 > sBox[o + 3] ? x0 - sBox[o + 3] : 0,
          gy = sBox[o + 1] > y1 ? sBox[o + 1] - y1 : y0 > sBox[o + 4] ? y0 - sBox[o + 4] : 0,
          gz = sBox[o + 2] > z1 ? sBox[o + 2] - z1 : z0 > sBox[o + 5] ? z0 - sBox[o + 5] : 0,
          lb2 = gx * gx + gy * gy + gz * gz;
        if (lb2 < l2) candidate(g, i, s, Math.sqrt(lb2));
      }
    }
  }
  function candidate(g, i, s, lb) {
    const kind = pairKind(i, s);
    if (!kind) return;
    COUNT.pairs++;
    speeds(i, s);
    if (kind === 1) {
      const gap = lb - RUN.wr;
      if (lb >= LIM.d && leastAllow(gap) >= LIM.f * (ONE.vw + pairV(ONE.base, ONE.rq, gap))) return;
      measure(g, i, s, lb);
    } else measurePin(g, i, s, lb, kind === 2);
    if (!(ONE.d < LIM.d || ONE.f < LIM.f)) return;
    if (PAIR.n >= MAXP) {
      PAIR.over = true;
      return;
    }
    /* in the order of the reference walk */
    const key = (g * 65536 + i) * 65536 + s;
    let p = PAIR.n++;
    while (p > 0 && PK[p - 1] > key) {
      const o = p - 1;
      PK[p] = PK[o];
      PI[p] = PI[o];
      PS[p] = PS[o];
      PKIND[p] = PKIND[o];
      PL[p] = PL[o];
      PD[p] = PD[o];
      PT[p] = PT[o];
      PF[p] = PF[o];
      PV[p] = PV[o];
      PQ[p] = PQ[o];
      PB[p] = PB[o];
      p = o;
    }
    PK[p] = key;
    PI[p] = i;
    PS[p] = s;
    PKIND[p] = kind;
    PL[p] = lb;
    PD[p] = ONE.d;
    PT[p] = ONE.at;
    PF[p] = ONE.f;
    PV[p] = ONE.vw;
    PQ[p] = ONE.rq;
    PB[p] = ONE.base;
  }
  function lookAtHot() {
    const { t, turned } = AT,
      { d, f } = LIM;
    PAIR.n = 0;
    PAIR.over = false;
    COUNT.hot += LIST.hot;
    COUNT.list += LIST.n;
    for (let k = 0; k < LIST.hot; k++) {
      const lim = limitOf(k, d, f);
      if (LD[k] - LS[k] * t - LR[k] * turned >= lim) continue;
      const c = LC[k],
        v = LN[k],
        gap = gapTo(c, v) - (CKIND[c] === 2 ? 0.005 * MV.Rc : 0);
      COUNT.nodes++;
      LS[k] = RATE.t;
      LR[k] = RATE.r;
      LD[k] = gap + LS[k] * t + LR[k] * turned;
      if (gap < lim) collect(c, v, lim);
    }
  }

  /* ---------------- one pair, exactly ---------------- */
  /* 0: the wire touches this part by design, 1: counts, 2: a pin beside wire on the feed axis, 3: a pin the wire passes
     between */
  function pairKind(i, s) {
    const l0 = LAM[i],
      l1 = LAM[i + 1],
      flag = MV.F.sFlag[s],
      j = 3 * i;
    if (l1 <= MV.rn + 0.5 && l0 <= MV.rn + 0.5) return 0;
    const axis =
        Math.abs(WORLD[j + 1]) < 1e-7 &&
        Math.abs(WORLD[j + 2]) < 1e-7 &&
        Math.abs(WORLD[j + 4]) < 1e-7 &&
        Math.abs(WORLD[j + 5]) < 1e-7,
      lo = l0 < l1 ? l0 : l1;
    if (flag & 1 && lo <= AT.dieZone) return 0;
    if (axis) return flag & 2 && s < MV.F.discEnd ? 2 : 0;
    if (flag & 2 && lo < AT.forkEnd) return RUN.bending ? 0 : 3;
    return 1;
  }
  function radius(j) {
    return Math.sqrt(WORLD[j] * WORLD[j] + WORLD[j + 1] * WORLD[j + 1] + WORLD[j + 2] * WORLD[j + 2]);
  }
  function headRadius(j) {
    return Math.sqrt(WORLD[j + 1] * WORLD[j + 1] + WORLD[j + 2] * WORLD[j + 2]);
  }
  /* the fastest wire point of segment i */
  function wireSpeed(i) {
    if (!RUN.usesR) return RUN.wConst;
    const r0 = radius(3 * i),
      r1 = radius(3 * i + 3);
    return MV.F.vel.w(LAM[i] > LAM[i + 1] ? LAM[i] : LAM[i + 1], r0 > r1 ? r0 : r1);
  }
  function shapeSpeed(s) {
    const v = MV.F.sV[s];
    return v === v ? v : (MV.F.sV[s] = MV.F.vel.p(MV.F.shapes[s]));
  }
  /* the pair just measured: distance, place on the segment, time until it may touch */
  const ONE = { d: 0.5, at: 0.5, f: 0.5, vw: 0.5, rq: 0.5, base: 0.5 };
  function speeds(i, s) {
    ONE.vw = wireSpeed(i);
    ONE.base = shapeSpeed(s);
    if (RUN.rx) {
      const a = headRadius(3 * i),
        b = headRadius(3 * i + 3);
      ONE.rq = a > b ? a : b;
    } else ONE.rq = 0;
  }
  function measure(g, i, s, lb) {
    let d = lb,
      at = 0.5;
    if (lb <= CAP) {
      exact(FRAME[g], i, MV.F, s);
      COUNT.evals++;
      d = RUN.d;
      at = RUN.at;
    }
    const { wr, rx } = RUN,
      { vw, rq, base } = ONE,
      v = vw + pairV(base, rq, lb - wr);
    ONE.d = d;
    ONE.at = at;
    ONE.f = v > 0 ? allowFor(d - wr) / (rx ? vw + pairV(base, rq, d - wr) : v) : Infinity;
  }
  /* a pin against wire it stands beside on purpose: only a cut into it counts, and it is approached in smaller steps */
  function measurePin(g, i, s, lb, onAx) {
    const wr = RUN.wr,
      vel = MV.F.vel,
      g0 = lb - wr + 0.1,
      v = onAx
        ? vel.pAx
          ? vel.pAx(MV.F.shapes[s])
          : vel.rx
            ? 0
            : ONE.base
        : ONE.vw + pairV(ONE.base, ONE.rq, lb - wr);
    ONE.f = Infinity;
    ONE.d = Infinity;
    if (!(v > 0 && g0 < CAP) && g0 > 0) return;
    exact(FRAME[g], i, MV.F, s);
    COUNT.evals++;
    if (v > 0 && g0 < CAP) {
      const gap = Math.max(RUN.d - wr + 0.1, 0);
      ONE.f = Math.max(Math.min(0.25 * gap, gap), Math.min(0.25, wr * 0.5)) / v;
    }
    if (g0 <= 0 && RUN.d - wr < -0.1) {
      ONE.d = RUN.d;
      ONE.at = RUN.at;
    }
  }
  function lbSq(g, i, s) {
    const q = FRAME[g],
      { sBox } = MV.F,
      j = 3 * i,
      o = 6 * s;
    let sum = 0;
    for (let a = 0; a < 3; a++) {
      const p = q[j + a],
        r = q[j + 3 + a],
        lo = p < r ? p : r,
        hi = p > r ? p : r,
        e = sBox[o + a] > hi ? sBox[o + a] - hi : lo > sBox[o + 3 + a] ? lo - sBox[o + 3 + a] : 0;
      sum += e * e;
    }
    return sum;
  }

  /* ---------------- thresholds from the last step's closest and limiting pairs ---------------- */
  const SEEN = { i: -1, s: -1, ti: -1, ts: -1, nA: 0, off: 0 };
  function groupOf(s) {
    const F = MV.F;
    return s < F.discEnd ? 0 : s < F.liftEnd ? 1 : s < F.headEnd ? 2 : 3;
  }
  /* the same wire segment's number at this time step (-1: it went into the arc) */
  function sameSegment(i) {
    if (!MV.bent || i < 0) return i;
    if (i < SEEN.nA) return i < AT.nA ? i : -1;
    const b = i - SEEN.off;
    return b >= AT.j0 - 1 ? b + AT.off : -1;
  }
  function look(i, s) {
    const g = groupOf(s);
    place(g, i, i + 1);
    const kind = pairKind(i, s);
    ONE.d = Infinity;
    ONE.f = Infinity;
    if (!kind) return 0;
    speeds(i, s);
    const lb = Math.sqrt(lbSq(g, i, s));
    if (kind === 1) measure(g, i, s, lb);
    else measurePin(g, i, s, lb, kind === 2);
    return kind;
  }
  function thresholds() {
    let d = MV.stat ? MV.stat.best : Infinity,
      f = Infinity;
    const i = sameSegment(SEEN.i),
      ti = sameSegment(SEEN.ti);
    if (i >= 0 && SEEN.s >= 0 && !(MV.stat && SEEN.s >= MV.F.moveEnd)) {
      const k = look(i, SEEN.s);
      if (k === 1 && ONE.d < d) d = ONE.d;
      if (ONE.f < f) f = ONE.f;
    }
    if (ti >= 0 && SEEN.ts >= 0 && !(ti === i && SEEN.ts === SEEN.s)) {
      const k = look(ti, SEEN.ts);
      if (k === 1 && ONE.d < d) d = ONE.d;
      if (ONE.f < f) f = ONE.f;
    }
    LIM.d = d * (1 + REL) + EPS;
    LIM.f = f * (1 + REL);
    if (!(d < Infinity) && LIST.n) LIM.d = LIST.dH;
    if (!(f < Infinity) && LIST.n) LIM.f = LIST.fH;
  }

  /* ---------------- the step's result, as the reference walk finds it ---------------- */
  /* state at the start of the piece of eight segments, and which piece that is */
  const START = { g: -1, piece: -1, b: 0.5, h: 0.5, c: -1, cb: 0.5, ch: 0.5, k: -1, kb: 0.5, kh: 0.5 };
  const why = (w) => {
    COUNT.why[w] = (COUNT.why[w] || 0) + 1;
    return false;
  };
  function firstPiece() {
    /* the first piece of wire with a segment that counts for the disc */
    for (let i = 0; i < AT.n - 1; i++) {
      world(i, i + 1);
      if (!(LAM[i + 1] <= MV.rn + 0.5 && LAM[i] <= MV.rn + 0.5)) return i >> 3;
    }
    return -1;
  }
  function resolve() {
    const R = RUN,
      stat = MV.stat,
      { d: dLim, f: fLim } = LIM;
    R.best = stat ? stat.best : Infinity;
    R.shape = stat ? stat.shape : -1;
    R.seg = stat ? stat.seg : -1;
    R.t = stat ? stat.t : 0;
    R.dt = Infinity;
    R.dtSeg = -1;
    R.dtShape = -1;
    START.g = -1;
    let lastI = -1;
    for (let p = 0; p < PAIR.n; p++) {
      const i = PI[p],
        s = PS[p],
        g = groupOf(s),
        kid = MV.tree.kidOf[s],
        cl = MV.tree.clusterOf[kid];
      if (g !== START.g || i >> 3 !== START.piece) {
        START.g = g;
        START.piece = i >> 3;
        START.b = R.best;
        START.h = R.dt;
      }
      if (lastI !== i || kid !== START.k) {
        if (lastI !== i || cl !== START.c) {
          START.c = cl;
          START.cb = R.best;
          START.ch = R.dt;
        }
        START.k = kid;
        START.kb = R.best;
        START.kh = R.dt;
      }
      lastI = i;
      const b = R.best,
        h = R.dt,
        closer = PD[p] < b,
        sooner = PF[p] < h;
      if (!closer && !sooner) continue;
      ONE.vw = PV[p];
      ONE.rq = PQ[p];
      ONE.base = PB[p];
      const own = PKIND[p] === 1 ? passes(PL[p], ONE.base, ONE.vw, ONE.rq, b, h) : 1,
        r = own > 0 ? reached(g, i, s, b, h) : own;
      if (r < 0) return why('pair unknown');
      if (!r) continue;
      if (sooner) {
        R.dt = PF[p];
        R.dtSeg = i;
        R.dtShape = s;
      }
      if (closer) {
        R.best = PD[p];
        R.shape = s;
        R.seg = i;
        R.t = PT[p];
      }
    }
    if (!(R.best < dLim)) return why('distance over');
    if (!(R.dt < fLim)) return why('time over');
    return true;
  }
  /* does the reference walk look at this pair, with the closest b and the step h found so far (certain only up to the
     thresholds)? 1 yes, 0 no, -1 can't tell */
  function reached(g, i, s, b, h) {
    const F = MV.F,
      T = MV.tree,
      k = T.kidOf[s],
      c = T.clusterOf[k],
      from = i & ~7,
      to = Math.min(AT.n - 1, from + 8),
      G = F.groups[g];
    let out = 1;
    const test = (r) => {
      if (r === 0) out = 0;
      else if (r < 0 && out) out = -1;
      return out;
    };
    place(g, from, to);
    const q = FRAME[g];
    BOX.empty = true;
    for (let e = from; e < to; e++) {
      const inside = LAM[e + 1] <= MV.rn + 0.5 && LAM[e] <= MV.rn + 0.5;
      if (inside || (g > 0 && axisAt(e))) continue;
      boxOf(q, e);
    }
    let vw = RUN.wConst,
      rq = 0;
    if (RUN.usesR) {
      let r = 0;
      for (let e = from; e <= to; e++) r = Math.max(r, radius(3 * e));
      vw = F.vel.w(LAM[to], r);
    }
    if (RUN.rx) for (let e = from; e <= to; e++) rq = Math.max(rq, headRadius(3 * e));
    if (!test(passes(gapBox(G.x0, G.y0, G.z0, G.x1, G.y1, G.z1), Sweep.groupSpeed(F, G), vw, rq, START.b, START.h))) return 0;
    const cb = F.cBox,
      o = 6 * c;
    const cv = Sweep.clusterSpeedOf(F, c);
    if (!test(passes(gapBox(cb[o], cb[o + 1], cb[o + 2], cb[o + 3], cb[o + 4], cb[o + 5]), cv, vw, rq, START.b, START.h))) return 0;
    BOX.empty = true;
    boxOf(q, i);
    if (F.cMulti[c] && !test(passes(gapBox(cb[o], cb[o + 1], cb[o + 2], cb[o + 3], cb[o + 4], cb[o + 5]), cv, ONE.vw, ONE.rq, START.cb, START.ch))) return 0;
    if (F.kOwn[k]) {
      const kb = F.kBox,
        u = 6 * k;
      if (!test(passes(gapBox(kb[u], kb[u + 1], kb[u + 2], kb[u + 3], kb[u + 4], kb[u + 5]), Sweep.kidSpeedOf(F, k), ONE.vw, ONE.rq, START.kb, START.kh))) return 0;
    }
    return out;
  }
  function axisAt(i) {
    const j = 3 * i;
    return (
      Math.abs(WORLD[j + 1]) < 1e-7 &&
      Math.abs(WORLD[j + 2]) < 1e-7 &&
      Math.abs(WORLD[j + 4]) < 1e-7 &&
      Math.abs(WORLD[j + 5]) < 1e-7
    );
  }
  const BOX = { empty: true, b: new Float64Array(6) };
  function boxOf(q, i) {
    const b = BOX.b,
      j = 3 * i;
    if (BOX.empty) {
      b[0] = b[1] = b[2] = Infinity;
      b[3] = b[4] = b[5] = -Infinity;
      BOX.empty = false;
    }
    for (let a = 0; a < 3; a++) {
      const p = q[j + a],
        r = q[j + 3 + a];
      if (p < b[a]) b[a] = p;
      if (r < b[a]) b[a] = r;
      if (p > b[a + 3]) b[a + 3] = p;
      if (r > b[a + 3]) b[a + 3] = r;
    }
  }
  function gapBox(x0, y0, z0, x1, y1, z1) {
    const b = BOX.b,
      gx = x0 > b[3] ? x0 - b[3] : b[0] > x1 ? b[0] - x1 : 0,
      gy = y0 > b[4] ? y0 - b[4] : b[1] > y1 ? b[1] - y1 : 0,
      gz = z0 > b[5] ? z0 - b[5] : b[2] > z1 ? b[2] - z1 : 0;
    return Math.sqrt(gx * gx + gy * gy + gz * gz);
  }
  /* one box test of the reference walk, when the closest so far is known to be in [min(b, LIM.d), b], the step in
     [min(h, LIM.f), h] */
  function passes(gap, base, vw, rq, b, h) {
    const bLo = b < LIM.d ? b : LIM.d,
      hLo = h < LIM.f ? h : LIM.f;
    if (gap < bLo) return 1;
    const c = gap - RUN.wr,
      v = vw + pairV(base, rq, c),
      f = v <= 0 ? Infinity : allowFor(c) / v;
    if (f < hLo) return 1;
    if (gap >= b && f >= h) return 0;
    /* exactly known */
    if (b <= LIM.d && h <= LIM.f) return gap < b || f < h ? 1 : 0;
    return -1;
  }

  /* ---------------- following a move ---------------- */
  /** Gets ready to follow move m. The reference walk has just checked it at t (its result is in RUN). */
  function start(m, ctx, t, stat) {
    const path = m.vel && m.vel.path;
    MV.live = false;
    if (!path) return false;
    prepare(m, ctx, stat);
    return layout(t);
  }
  function prepare(m, ctx, stat) {
    const path = m.vel.path,
      F = flatModel(ctx.M),
      T = ctx.T;
    [F.discEnd, F.liftEnd, F.headEnd] = F.sEnd;
    MV.path = path;
    MV.F = F;
    MV.tree = F.tree;
    MV.P = ctx.P;
    MV.T = T;
    MV.stat = stat;
    MV.x = path.rate.x;
    MV.a = path.rate.a;
    MV.y = path.rate.y;
    MV.z = path.rate.z;
    MV.bend = path.rate.bend || 0;
    MV.rn = T.rn;
    MV.Rc = T.Rc;
    MV.die = T.bushOD / 2;
    MV.groups = stat ? 15 & ~stat.mask : 15;
    CLR.tilt = liftTilt(path, ctx.P);
    F.moveEnd = stat ? (stat.mask === 14 ? F.discEnd : stat.mask === 12 ? F.liftEnd : F.headEnd) : F.ns;
  }
  function loadBase(W, from, rn) {
    const n = W.p.length - from + (from >= 0 && MV.shifts ? 1 : 0);
    let k = 0;
    if (MV.shifts) {
      BX[0] = -rn;
      BY[0] = 0;
      BZ[0] = 0;
      BL[0] = 0;
      k = 1;
    }
    for (let i = from; i < W.p.length; i++, k++) {
      const q = W.p[i];
      BX[k] = q[0];
      BY[k] = q[1];
      BZ[k] = q[2];
      BL[k] = W.lam[i];
    }
    MV.n = n;
    for (let i = 0; i < n; i++) {
      WORLD[3 * i] = BX[i];
      WORLD[3 * i + 1] = BY[i];
      WORLD[3 * i + 2] = BZ[i];
      LAM[i] = BL[i];
    }
  }
  /* the wire's points for the move from t on, cut into chunks, and the list to look at */
  function layout(t) {
    const p = MV.path,
      ax = (q) => Math.abs(q[1]) < 1e-9 && Math.abs(q[2]) < 1e-9;
    MV.live = false;
    MV.shifts = !p.bend && p.dX !== 0;
    MV.bent = false;
    if (MV.shifts && Math.abs(p.dX) < 1e-5) return false;
    AT.turned = 0;
    AT.alpha = 0;
    if (p.bend) {
      MV.bent = bendAngle(p, t) >= 1e-9;
      AT.alpha = bendAngle(p, t);
      loadBase(p.W, 0, MV.rn);
      BD.s = p.s;
      const ca = Math.cos(p.A * DEG),
        sa = Math.sin(p.A * DEG);
      BD.y1 = ca;
      BD.y2 = sa;
      BD.z1 = -sa;
      BD.z2 = ca;
      BD.cx = -MV.rn;
      BD.cy = p.s * MV.Rc * ca;
      BD.cz = p.s * MV.Rc * sa;
      if (MV.bent) {
        /* only wire that lies straight along the feed axis may go into the arc */
        const La = MV.Rc * p.amax * DEG;
        for (let i = 0; i < MV.n; i++)
          if (BL[i] <= La + 1e-6 && !(onAxis(i) && Math.abs(BX[i] + MV.rn - BL[i]) < 1e-6)) return false;
      }
      RUN.bending = true;
    } else {
      const W = p.W,
        skip = MV.shifts && W.p.length > 1 && Sweep.onAx(W.p[0]) && Sweep.onAx(W.p[1]) ? 1 : 0;
      loadBase(W, skip, MV.rn);
    }
    /* what stays put during the move */
    setHead(p.A);
    setLift(p.Y);
    setDisc(p.Z);
    AT.dieZone = p.arc != null ? p.arc + MV.rn + MV.die + 2 : MV.rn + 1;
    pose(t);
    makeChunks();
    startList();
    LIST.tH = -1;
    LIST.dH = Infinity;
    LIST.fH = Infinity;
    remember();
    MV.live = true;
    return true;
  }
  /* the closest and the limiting pair, for the next step's thresholds */
  function remember() {
    SEEN.i = RUN.seg;
    SEEN.s = RUN.shape;
    SEEN.ti = RUN.dtSeg;
    SEEN.ts = RUN.dtShape;
    SEEN.nA = AT.nA;
    SEEN.off = AT.off;
  }
  /** One time step: true when RUN holds exactly what the reference walk would have found at t. */
  function step(t) {
    if (!MV.live) return false;
    pose(t);
    if (MV.path.bend && AT.alpha >= 1e-9 !== MV.bent) return why('layout');
    thresholds();
    if (!((LIM.d < CAP || MV.onlyAxis) && LIM.f < Infinity)) return why('open');
    if (!(t <= LIST.tH && AT.turned <= LIST.turnedH && LIM.d <= LIST.dH && LIM.f <= LIST.fH)) replan();
    lookAtHot();
    if (PAIR.over) return why('many');
    if (!resolve()) return false;
    remember();
    COUNT.fast++;
    return true;
  }
  /** After the reference walk did a step instead (its result is in RUN). */
  function resume(t) {
    COUNT.exact++;
    if (!MV.live) return;
    if (MV.path.bend && bendAngle(MV.path, t) >= 1e-9 !== MV.bent) layout(t);
    else remember();
  }
  /* ---------------- does a whole move keep its distance? (prototype) ---------------- */
  const CLR = { target: 0.5, pinTarget: 0.5, fork: 0.5, h: 0.5, da: 0.5, ta: 0.5, tb: 0.5, tests: 0, evals: 0, poses: 0, depth: 0, witness: 0.5, at: 0.5, tilt: 0.5, seen: false, open: false, from: 0.5, to: 0.5, groups: 15, wi: -1, ws: -1, budget: 0 };
  const TOL = 1e-8;
  const CTUNE = { raw: 1, maxDepth: 40, budget: 4000, split: 1.0, plus: 2, leaf: 20, look: 1 };
  const QC = new Int32Array(1 << 18),
    QN = new Int32Array(1 << 18);
  /* kind of the pair over the whole interval [ta, tb]: 0 only when it never counts */
  function spanKind(i, s) {
    const flag = MV.F.sFlag[s];
    const sh = MV.shifts ? MV.path.dX : 0;
    let l0, l1;
    if (MV.bent) {
      if (i < AT.nA) {
        if (flag & 1) return 0;
        l0 = 0;
        l1 = 0;
        /* the arc: only its nozzle end can still lie inside */
        const La = MV.Rc * (AT.alpha + CLR.da);
        if (La <= MV.rn + 0.5) return 0;
        if (flag & 2) return La < CLR.fork ? 0 : 1;
        return 1;
      }
      l0 = LAM[i];
      l1 = LAM[i + 1];
      const lo = l0 < l1 ? l0 : l1;
      /* the die zone grows with the bend: the start of the interval decides */
      if (flag & 1 && lo <= AT.dieZone - MV.Rc * CLR.da) return 0;
      if (flag & 2 && lo < CLR.fork) return 0;
      return 1;
    }
    const at = AT.t,
      a = sh * (CLR.ta - at),
      b = sh * (CLR.tb - at),
      first = MV.shifts && i === 0;
    l0 = LAM[i];
    l1 = LAM[i + 1];
    const l0a = first ? l0 : l0 + a,
      l0b = first ? l0 : l0 + b,
      l1a = l1 + a,
      l1b = l1 + b;
    if (Math.max(l0a, l0b, l1a, l1b) <= MV.rn + 0.5) return 0;
    const lo = l0 < l1 ? l0 : l1;
    if (flag & 1) {
      if (MV.path.arc != null) {
        if ((first ? 0 : lo) <= AT.dieZone && (!first || AT.dieZone + Math.min(a, b) >= 0)) return 0;
      } else if (Math.max(first ? lo : lo + a, first ? lo : lo + b) <= AT.dieZone) return 0;
    }
    const j = 3 * i,
      axis =
        Math.abs(WORLD[j + 1]) < 1e-7 &&
        Math.abs(WORLD[j + 2]) < 1e-7 &&
        Math.abs(WORLD[j + 4]) < 1e-7 &&
        Math.abs(WORLD[j + 5]) < 1e-7;
    if (axis) return flag & 2 && s < MV.F.discEnd ? 2 : 0;
    if (flag & 2 && Math.max(first ? lo : lo + a, first ? lo : lo + b) < CLR.fork) return RUN.bending ? 0 : 3;
    return 1;
  }
  /* how far wire chunk c and node v can move against each other from the middle of the interval to its ends, along each
     axis of the node's own frame */
  const SH = { x: 0.5, y: 0.5, z: 0.5 };
  function shiftOf(c, v) {
    const T = MV.tree,
      g = T.group[v],
      h = CLR.h,
      feed = MV.x * h,
      bend = MV.bent ? CR[c] * CLR.da : 0;
    if (g === 3) {
      SH.x = feed + bend;
      SH.y = bend;
      SH.z = bend;
      return;
    }
    const q = CQ[c],
      ra = T.ra[v],
      turn = MV.a * (q < ra ? q : ra) * h;
    if (g === 2) {
      SH.x = feed + bend;
      SH.y = turn + bend;
      SH.z = turn;
      return;
    }
    /* the arm tilts about its pivot, which runs across the feed: the wire then moves a little along the other axis too */
    const sl = CLR.tilt,
      lift = MV.y * T.lk[v] * h;
    let x = feed + bend + turn * sl + lift,
      y = turn + bend;
    const z = turn + (feed + bend) * sl + lift;
    if (g === 0) {
      x = Math.sqrt(x * x + y * y) + (T.round[v] ? 0 : MV.z * T.rz[v] * h);
      y = x;
    }
    SH.x = x;
    SH.y = y;
    SH.z = z;
  }
  const INF = new Float64Array(6),
    INC = new Float64Array(5);
  /* distance (squared) from point p to the box INF */
  function pointInf(q, j) {
    const x = q[j],
      y = q[j + 1],
      z = q[j + 2],
      dx = x < INF[0] ? INF[0] - x : x > INF[3] ? x - INF[3] : 0,
      dy = y < INF[1] ? INF[1] - y : y > INF[4] ? y - INF[4] : 0,
      dz = z < INF[2] ? INF[2] - z : z > INF[5] ? z - INF[5] : 0;
    return dx * dx + dy * dy + dz * dz;
  }
  /* one leaf at the middle of the interval: 1 clear over the interval, 0 not yet decided, -1 too close */
  function leafClear(c, v) {
    const T = MV.tree,
      F = MV.F,
      g = T.group[v],
      q = FRAME[g],
      { sBox, sAxis, sCyl } = F,
      { x: mx, y: my, z: mz } = SH,
      size = Math.sqrt(mx * mx + my * my + mz * mz),
      want = CKIND[c] === 1 ? CLR.pinTarget : CLR.target,
      far2 = want * want;
    let out = 1;
    span(c);
    for (let e = T.from[v]; e < T.to[v]; e++) {
      const s = T.order[e],
        o = 6 * s;
      INF[0] = sBox[o] - mx;
      INF[1] = sBox[o + 1] - my;
      INF[2] = sBox[o + 2] - mz;
      INF[3] = sBox[o + 3] + mx;
      INF[4] = sBox[o + 4] + my;
      INF[5] = sBox[o + 5] + mz;
      for (let i = SPAN.lo; i < SPAN.hi; i++) {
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
          gx = INF[0] > x1 ? INF[0] - x1 : x0 > INF[3] ? x0 - INF[3] : 0,
          gy = INF[1] > y1 ? INF[1] - y1 : y0 > INF[4] ? y0 - INF[4] : 0,
          gz = INF[2] > z1 ? INF[2] - z1 : z0 > INF[5] ? z0 - INF[5] : 0,
          lb2 = gx * gx + gy * gy + gz * gz;
        if (lb2 >= far2) continue;
        const kind = spanKind(i, s);
        if (!kind) continue;
        const tg = kind === 1 ? CLR.target : CLR.pinTarget;
        if (lb2 >= tg * tg) continue;
        /* a point of the segment that is too near settles it without the exact distance (round parts: only the box) */
        let d;
        if (sAxis[s] < 0) {
          const pa = pointInf(q, j),
            pb = pointInf(q, j + 3);
          d = pa < pb ? pa : pb;
          if (d >= tg * tg) {
            CLR.evals++;
            exactBox(q, i, INF, 0);
            d = RUN.d;
            if (d >= tg) continue;
          } else d = Math.sqrt(d);
        } else {
          const a = sAxis[s],
            o5 = 5 * s,
            mu = a === 0 ? mx : a === 1 ? my : mz,
            mv = a === 0 ? my : mx,
            mw = a === 2 ? my : mz;
          INC[0] = sCyl[o5];
          INC[1] = sCyl[o5 + 1];
          INC[2] = sCyl[o5 + 2] + Math.sqrt(mv * mv + mw * mw);
          INC[3] = sCyl[o5 + 3] - mu;
          INC[4] = sCyl[o5 + 4] + mu;
          CLR.evals++;
          exactCyl(q, i, a, INC, 0);
          d = RUN.d;
          if (d >= tg) continue;
        }
        /* is the pair itself too close at this moment? */
        if (d + size < tg || size < CTUNE.raw) {
          const k = pairKind(i, s);
          if (k) {
            exact(q, i, F, s);
            CLR.evals++;
            if (RUN.d < (k === 1 ? CLR.target : CLR.pinTarget) - 2 * TOL) {
              CLR.at = AT.t;
              CLR.wi = i;
              CLR.ws = s;
              return -1;
            }
          }
        }
        out = 0;
        if (size > CTUNE.look) return 0;
      }
    }
    return out;
  }
  /* pairs QC/QN[lo..hi) over [ta, tb] */
  function clearSpan(ta, tb, aa, ab, lo, hi, depth) {
    const T = MV.tree,
      tm = (ta + tb) / 2,
      B = T.box;
    if (depth > CLR.depth) CLR.depth = depth;
    pose(tm);
    CLR.poses++;
    CLR.ta = ta;
    CLR.tb = tb;
    CLR.h = (tb - ta) / 2 + 1e-12;
    const am = AT.alpha;
    CLR.da = MV.bent ? Math.max(Math.abs(am - aa), Math.abs(ab - am)) + 1e-12 : 0;
    let top = hi;
    for (let k = lo; k < hi; k++) {
      const c = QC[k];
      let v = QN[k],
        sp = 0;
      const slack = CKIND[c] === 2 ? 0.005 * MV.Rc : 0,
        want = (CKIND[c] === 1 ? CLR.pinTarget : CLR.target) + slack,
        want2 = want * want;
      /* walk down from v at this moment; what needs shorter intervals goes on the list */
      for (;;) {
        CLR.tests++;
        shiftOf(c, v);
        const g = T.group[v],
          o = 6 * v,
          p = 6 * (4 * c + g);
        if (CSTAMP[4 * c + g] !== AT.now) ensure(c, g);
        const { x: mx, y: my, z: mz } = SH,
          gx = B[o] > CBOX[p + 3] ? B[o] - CBOX[p + 3] - mx : CBOX[p] > B[o + 3] ? CBOX[p] - B[o + 3] - mx : 0,
          gy = B[o + 1] > CBOX[p + 4] ? B[o + 1] - CBOX[p + 4] - my : CBOX[p + 1] > B[o + 4] ? CBOX[p + 1] - B[o + 4] - my : 0,
          gz = B[o + 2] > CBOX[p + 5] ? B[o + 2] - CBOX[p + 5] - mz : CBOX[p + 2] > B[o + 5] ? CBOX[p + 2] - B[o + 5] - mz : 0,
          d2 = (gx > 0 ? gx * gx : 0) + (gy > 0 ? gy * gy : 0) + (gz > 0 ? gz * gz : 0);
        if (d2 < want2) {
          const r = T.right[v],
            big = mx > my ? (mx > mz ? mx : mz) : my > mz ? my : mz;
          if (r >= 0) {
            const sx = B[o + 3] - B[o],
              sy = B[o + 4] - B[o + 1],
              sz = B[o + 5] - B[o + 2],
              size = sx > sy ? (sx > sz ? sx : sz) : sy > sz ? sy : sz;
            if (big < CTUNE.split * size + CTUNE.plus) {
              if (CKIND[c] !== 1 || T.pin[r]) STACK[sp++] = r;
              if (CKIND[c] !== 1 || T.pin[v + 1]) {
                v = v + 1;
                continue;
              }
            } else {
              QC[top] = c;
              QN[top++] = v;
            }
          } else {
            const x = big > CTUNE.leaf ? 0 : leafClear(c, v);
            if (x < 0) return -1;
            if (!x) {
              QC[top] = c;
              QN[top++] = v;
            }
          }
        }
        if (!sp) break;
        v = STACK[--sp];
      }
    }
    if (top === hi) return 1;
    if (depth >= CTUNE.maxDepth || CLR.tests > CTUNE.budget) return 0;
    /* a part that stays undecided doesn't end the search: the other half may show that the pair is too close */
    const r = clearSpan(ta, tm, aa, am, hi, top, depth + 1);
    if (r < 0) return r;
    const r2 = clearSpan(tm, tb, am, ab, hi, top, depth + 1);
    return r2 < 0 ? r2 : r && r2;
  }
  /* the largest sine of the arm's tilt during the move */
  function liftTilt(path, P) {
    const a = Math.abs(liftPose(path.Y, P).s),
      b = path.dY ? Math.abs(liftPose(path.Y + path.dY, P).s) : a;
    return (a > b ? a : b) + 1e-9;
  }
  const STACK = new Int32Array(256);
  function clearRange(ta, tb) {
    const T = MV.tree;
    let n = 0;
    for (let c = 0; c < MV.nc; c++)
      for (let g = 0; g < 4; g++) {
        if (T.root[g] < 0 || !(CLR.groups & (1 << g))) continue;
        if (CKIND[c] === 1 && !T.pin[T.root[g]]) continue;
        QC[n] = c;
        QN[n++] = T.root[g];
      }
    if (!n) return 1;
    return clearSpan(ta, tb, MV.bent ? bendAngle(MV.path, ta) : 0, MV.bent ? bendAngle(MV.path, tb) : 0, 0, n, 0);
  }
  /** 1: the wire keeps at least `level` mm from everything that counts during the whole move; -1: it comes closer (CLR
      has where, and in seen whether the simulation is sure to take a sample there); 0: not decided */
  function clears(m, ctx, level, groups = 15) {
    const path = m.vel && m.vel.path;
    CLR.seen = false;
    if (!path) return 0;
    CLR.groups = groups;
    const r = clearsMove(m, ctx, path, level);
    if (r < 0) CLR.seen = sampled(path, level, !!ctx.quick);
    return r;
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
  const HERE = { c: 0.5, kind: 0, i: 0 };
  /* the pair of the last failed check at time t: HERE.c below 0 when it is closer than it should be */
  function pairAt(t, q, s, g, mm) {
    pose(t);
    let i = q;
    if (MV.bent) {
      if (q < AT.j0) return false;
      i = q + AT.off;
    }
    place(g, i, i + 1);
    const kind = pairKind(i, s);
    HERE.kind = kind;
    HERE.i = i;
    if (!kind) return false;
    exact(FRAME[g], i, MV.F, s);
    HERE.c = RUN.d - RUN.wr - (kind === 1 ? mm : -0.1);
    return true;
  }
  /* The pair that came too close: is it that close for so long that the simulation can't step over it? Its samples are
     no further apart than the step rule allows from where the pair is still at mm, and one is at each end of the move. */
  function sampled(path, mm, quick) {
    const { ws: s } = CLR,
      t0 = CLR.at,
      g = groupOf(s),
      F = MV.F,
      from = CLR.from;
    pose(t0);
    const q = MV.bent ? CLR.wi - AT.off : CLR.wi;
    if (!pairAt(t0, q, s, g, mm) || !(HERE.c < -1e-7)) return false;
    const c0 = HERE.c,
      kind0 = HERE.kind;
    /* the pair's speed as the step rule takes it (at least), and as it really can be (at most) */
    speedsOf(HERE.i, s, path, q, kind0);
    const { v, u } = PAIRV;
    /* counted from the start of the move on, or only from some moment in between? */
    const always =
      path.bend && from > 0 ? kind0 === 1 && !(onAxis(q) && onAxis(q + 1)) : pairAt(0, q, s, g, mm);
    const need =
      always && v > 0 ? mostMissed(kind0 === 1 ? mm : 0, quick, RUN.mgOf, v / u, mm + u) / v + 1e-9 : Infinity;
    /* the closest moment near by, and whether the pair stays too close for that long around it */
    const T0 = deepest(t0, c0, q, s, g, mm, kind0);
    if (staysClose(T0, need, q, s, g, mm, kind0)) return true;
    if (!pairAt(T0, q, s, g, mm)) return false;
    let lo = T0,
      hi = T0,
      cLo = HERE.c,
      cHi = HERE.c;
    for (let k = 0; k < 40; k++) {
      if (hi >= 1 || (lo <= 0 && from === 0)) return true;
      if (hi - lo > need) return true;
      let moved = false;
      if (cHi < -1e-6) {
        const t = u > 0 ? Math.min(CLR.to, hi - (cHi * 0.999) / u) : CLR.to;
        if (t > hi && pairAt(t, q, s, g, mm) && HERE.kind === kind0 && HERE.c < 0) {
          hi = t;
          cHi = HERE.c;
          moved = true;
        } else cHi = 0;
      }
      if (cLo < -1e-6) {
        const t = u > 0 ? Math.max(from, lo + (cLo * 0.999) / u) : from;
        if (t < lo && pairAt(t, q, s, g, mm) && HERE.kind === kind0 && HERE.c < 0) {
          lo = t;
          cLo = HERE.c;
          moved = true;
        } else cLo = 0;
      }
      if (!moved) return hi >= 1 || (lo <= 0 && from === 0) || hi - lo > need;
    }
    return false;
  }
  function deepest(t0, c0, q, s, g, mm, kind) {
    const { from, to } = CLR;
    let t = t0,
      best = c0;
    const at = (x) => (x >= from && x <= to && pairAt(x, q, s, g, mm) && HERE.kind === kind ? HERE.c : Infinity);
    for (let h = (to - from) / 16; h > 1e-4; ) {
      const a = at(t - h),
        b = at(t + h);
      if (a < best && a <= b) {
        best = a;
        t -= h;
      } else if (b < best) {
        best = b;
        t += h;
      } else h /= 3;
    }
    return t;
  }
  const SMALL = new Float64Array(6);
  /* Is the pair too close all the time from t - w/2 to t + w/2? The shape, smaller by the movement in half that time
     along each of its axes, must still be too close to the wire at t. */
  function staysClose(t, w, q, s, g, mm, kind) {
    const { from, to } = CLR,
      F = MV.F;
    let lo = Math.max(from, t - w / 2),
      hi = Math.min(to, lo + w);
    if (hi - lo < w) lo = Math.max(from, hi - w);
    if (hi < 1 && !(lo <= 0 && from === 0) && hi - lo < w) return false;
    const tm = (lo + hi) / 2;
    if (!pairAt(lo, q, s, g, mm) || HERE.kind !== kind) return false;
    const a0 = AT.alpha;
    if (!pairAt(hi, q, s, g, mm) || HERE.kind !== kind) return false;
    const a1 = AT.alpha;
    if (!pairAt(tm, q, s, g, mm) || HERE.kind !== kind || !(HERE.c < 0)) return false;
    CLR.h = (hi - lo) / 2 + 1e-12;
    CLR.da = MV.bent ? Math.max(Math.abs(AT.alpha - a0), Math.abs(a1 - AT.alpha)) + 1e-12 : 0;
    let c = 0;
    while (!(q >= CA[c] && q < CB[c] && CKIND[c] !== 2)) if (++c >= MV.nc) return false;
    shiftOf(c, MV.tree.leafOf[s]);
    const o = 6 * s,
      { x, y, z } = SH;
    if (F.sAxis[s] < 0) {
      for (let k = 0; k < 6; k++) SMALL[k] = F.sBox[o + k];
      SMALL[0] += x;
      SMALL[1] += y;
      SMALL[2] += z;
      SMALL[3] -= x;
      SMALL[4] -= y;
      SMALL[5] -= z;
      if (SMALL[0] > SMALL[3] || SMALL[1] > SMALL[4] || SMALL[2] > SMALL[5]) return false;
      exactBox(FRAME[g], HERE.i, SMALL, 0);
    } else {
      const a = F.sAxis[s],
        o5 = 5 * s,
        mu = a === 0 ? x : a === 1 ? y : z,
        mv = a === 0 ? y : x,
        mw = a === 2 ? y : z;
      SMALL[0] = F.sCyl[o5];
      SMALL[1] = F.sCyl[o5 + 1];
      SMALL[2] = F.sCyl[o5 + 2] - Math.sqrt(mv * mv + mw * mw);
      SMALL[3] = F.sCyl[o5 + 3] + mu;
      SMALL[4] = F.sCyl[o5 + 4] - mu;
      if (SMALL[2] < 0 || SMALL[3] > SMALL[4]) return false;
      exactCyl(FRAME[g], HERE.i, a, SMALL, 0);
    }
    return RUN.d - RUN.wr - (kind === 1 ? mm : -0.1) < -1e-9;
  }
  const PAIRV = { v: 0.5, u: 0.5 };
  function speedsOf(i, s, path, q, kind) {
    const { vel } = MV.F,
      base = shapeSpeed(s);
    if (path.bend) {
      if (!MV.bent) {
        PAIRV.u = PAIRV.v = base;
        return;
      }
      const { Rc, rn } = MV,
        far = (La) =>
          Math.max(
            hypot(BX[q] + rn - La, hypot(BY[q], BZ[q])),
            hypot(BX[q + 1] + rn - La, hypot(BY[q + 1], BZ[q + 1])),
          ),
        a = far(0),
        b = far(Rc * path.amax * DEG);
      PAIRV.v = MV.bend * Math.max(2 * Rc + rn, Math.min(a, b) - Rc * path.amax * DEG) + base;
      PAIRV.u = MV.bend * path.lead * Math.max(a, b) + base;
      return;
    }
    if (kind === 2) PAIRV.v = PAIRV.u = vel.pAx ? vel.pAx(MV.F.shapes[s]) : vel.rx ? 0 : base;
    else if (vel.rx) PAIRV.v = PAIRV.u = Math.min(base, vel.rx * Math.max(headRadius(3 * i), headRadius(3 * i + 3)));
    else PAIRV.v = PAIRV.u = vel.w(0, 0) + base;
  }
  function clearsMove(m, ctx, path, level) {
    const wr = ctx.T.wr;
    CLR.target = wr + level + TOL;
    CLR.pinTarget = wr - 0.1 + TOL;
    CLR.tests = CLR.evals = CLR.poses = CLR.depth = 0;
    RUN.wr = wr;
    RUN.mgOf = ctx.P.margin;
    RUN.bending = path.pushing;
    CLR.tilt = liftTilt(path, ctx.P);
    prepare(m, ctx, null);
    Sweep.useSpeeds(MV.F, m.vel);
    CLR.from = 0;
    CLR.to = 1;
    CLR.open = false;
    let ta = 0;
    if (path.bend) {
      CLR.fork = path.Y > 0.01 ? path.fork - 1e-6 : -Infinity;
      if (path.contact > path.z0) {
        const tc = Math.min(1, (path.contact - path.z0) / path.dz);
        if (tc > 0) {
          if (!layout(0)) return 0;
          CLR.to = tc;
          const r = clearRange(0, tc);
          if (r < 0) return r;
          if (!r) CLR.open = true;
          ta = tc;
        }
      }
      if (ta >= 1) return CLR.open ? 0 : 1;
      CLR.from = ta;
      CLR.to = 1;
      if (!layout((ta + 1) / 2)) return 0;
      if (!MV.bent) return 0;
    } else if (!layout(0)) return 0;
    CLR.fork = path.Y > 0.01 ? path.fork - 1e-6 : -Infinity;
    if (MV.y > 0 && path.fork > 0) {
      const Y1 = path.Y + path.dY,
        up = path.fork - 1e-6;
      if (path.Y > 0.01 !== Y1 > 0.01) {
        const tc = (0.01 - path.Y) / path.dY;
        CLR.fork = path.Y > 0.01 ? up : -Infinity;
        const r = clearRange(0, tc);
        if (r < 0) return r;
        CLR.fork = path.Y > 0.01 ? -Infinity : up;
        const r2 = clearRange(tc, 1);
        return r2 < 0 ? r2 : r && r2;
      }
    } else if (MV.y > 0) CLR.fork = -Infinity;
    const r = clearRange(ta, 1);
    return r > 0 && CLR.open ? 0 : r;
  }
  const API = { clears, CLR, CTUNE, start, step, resume, COUNT, TUNE, MV, DEBUG: { PAIR, PI, PS, PL, LIM, LIST, LC, LN, LD, LS, LV, CQ, CA, CB, reached, gapTo, limitOf, turnLimit, look, ONE, AT } };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.WBSimTrack = API;
})(typeof window !== 'undefined' ? window : globalThis);
