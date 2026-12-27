/* Wire Bender planner (sim.js), part: following a move step by step. Each step needs two numbers: the clearance at that
   moment, and how far the move can go on before anything may touch. A walk over every machine shape (sim-distance.js) finds
   them. Here they come from the few shapes that can matter during the next steps, and they are the same numbers to the
   last bit, also where the walk leaves out a shape because of what it found before: resolve() works that out.
   No DOM; also runs in Node and in the planning worker. */
(function (root) {
  'use strict';
  const load = typeof require !== 'undefined' ? require : null;
  const { DISC, DIE, PIN } = root.WBSimShapes || load('./sim-shapes.js');
  const { WORLD, LAM, RUN, CAP, ...Distance } = root.WBSimDistance || load('./sim-distance.js');
  const { exact, allowFor, pairV, groupSpeed, clusterSpeed, kidSpeed } = Distance;
  const { MOVE, AT, setMove, layout, bentAt, legAt, pose, place, onAxis, BL, FRAME, ...Wire } =
    root.WBSimWire || load('./sim-wire.js');
  const { AXIS, ARC, FACETS, CKIND, CDIE, CW, CQ, CBOX, chunkBox, span, SPAN } = Wire;
  const { movement, closing, RATE } = Wire;
  const EPS = 1e-7,
    REL = 1e-9;

  /* ---------------- one wire segment and one shape, exactly as the walk measures them ---------------- */
  /* why a pair counts, or doesn't: the wire touches some parts by design */
  const TOUCH = 0,
    COUNTS = 1,
    PIN_AT_AXIS = 2 /* a pin beside wire on the feed axis: it counts when it cuts into the wire */,
    PIN_IN_FORK = 3; /* a pin the wire passes between: the same */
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
  const farOut = (j) =>
      Math.sqrt(WORLD[j] * WORLD[j] + WORLD[j + 1] * WORLD[j + 1] + WORLD[j + 2] * WORLD[j + 2]),
    offAxis = (j) => Math.sqrt(WORLD[j + 1] * WORLD[j + 1] + WORLD[j + 2] * WORLD[j + 2]);
  function shapeSpeed(s) {
    const { sV, vel, shapes } = MOVE.F;
    return sV[s] === sV[s] ? sV[s] : (sV[s] = vel.p(shapes[s]));
  }
  /* The pair measured last. kind; lb: distance of their boxes (lb2: squared); d: distance (Infinity when it doesn't
     count), at which place of the segment (0 to 1); f: how far the move can go on; vw, rq, base: the speeds that was
     worked out with; real: the distance also when it doesn't count (-1: not measured). */
  const ONE = {
    kind: 0,
    lb: 0.5,
    lb2: 0.5,
    d: 0.5,
    at: 0.5,
    f: 0.5,
    vw: 0.5,
    rq: 0.5,
    base: 0.5,
    real: 0.5,
  };
  /* the gap between the box of segment i and shape s, along each axis (GAP; sq: squared, in all) and in all */
  const GAP = { x: 0.5, y: 0.5, z: 0.5, sq: 0.5 };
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
    GAP.sq = x * x + y * y + z * z;
    return Math.sqrt(GAP.sq);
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
    ONE.lb2 = GAP.sq;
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
      slows = v > 0 && near < CAP;
    if (!slows && near > 0) {
      if (v > 0) ONE.f = Math.max(0.25 * near, Math.min(0.25, wr * 0.5)) / v;
      return;
    }
    exact(q, i, MOVE.F, s);
    ONE.real = RUN.d;
    ONE.at = RUN.at;
    if (slows) {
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
    lb2: new Float64Array(ROOM),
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
    M.lb2[k] = ONE.lb2;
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
  const PAIRS = 1 << 16; // at most, in the front and in the window
  const FC = new Int32Array(PAIRS),
    FN = new Int32Array(PAIRS),
    FG = new Float64Array(PAIRS) /* the distance of their boxes */,
    FNOW = new Float64Array(PAIRS) /* at this step */,
    FD = new Float64Array(PAIRS) /* the same with the movement up to then added */,
    FT = new Float64Array(PAIRS) /* movement during the whole move */,
    FA = new Float64Array(PAIRS) /* and per radian of a bend */,
    FV = new Float64Array(PAIRS) /* the most their speeds can add up to */,
    FF = new Uint8Array(PAIRS); /* 1: that also holds for distances over CAP */
  let front = 0;
  /* node v can't count against chunk c at any time */
  const idle = (c, v) =>
    (CKIND[c] === AXIS && !MOVE.tree.pin[v]) || (CDIE[c] === 1 && MOVE.tree.die[v] === 1);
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
  const NONE = -1,
    FULL = -2;
  /* The halves of the node of pair k: one takes its place, the other goes to the end. Returns where that is, NONE when it
     can't count, or FULL: there is no room for it, and pair k is as it was. */
  function split(k) {
    if (front >= PAIRS) return FULL;
    const c = FC[k],
      v = FN[k] + 1,
      r = MOVE.tree.right[FN[k]];
    if (idle(c, v)) {
      setFront(k, c, r);
      return NONE;
    }
    setFront(k, c, v);
    if (idle(c, r)) return NONE;
    setFront(front, c, r);
    return front++;
  }
  /* All pairs of a chunk and one of these groups (a bit each). false: there is no room for them. */
  function addRoots(groups) {
    const { root: roots } = MOVE.tree;
    if (front + 4 * MOVE.chunks > PAIRS) return false;
    for (let c = 0; c < MOVE.chunks; c++)
      for (let g = 0; g < 4; g++)
        if (groups & (1 << g) && roots[g] >= 0 && !idle(c, roots[g]))
          setFront(front++, c, roots[g]);
    return true;
  }
  /* distance of the boxes of chunk c and node v, and how fast it can shrink (RATE) */
  function gapTo(c, v, far) {
    const { group, box: b } = MOVE.tree,
      p = chunkBox(c, group[v]),
      o = 6 * v,
      x = b[o] > CBOX[p + 3] ? b[o] - CBOX[p + 3] : CBOX[p] > b[o + 3] ? CBOX[p] - b[o + 3] : 0,
      y =
        b[o + 1] > CBOX[p + 4]
          ? b[o + 1] - CBOX[p + 4]
          : CBOX[p + 1] > b[o + 4]
            ? CBOX[p + 1] - b[o + 4]
            : 0,
      z =
        b[o + 2] > CBOX[p + 5]
          ? b[o + 2] - CBOX[p + 5]
          : CBOX[p + 2] > b[o + 5]
            ? CBOX[p + 2] - b[o + 5]
            : 0,
      gap = Math.sqrt(x * x + y * y + z * z);
    movement(c, v, far);
    closing(x, y, z, gap);
    return CKIND[c] === ARC ? gap - FACETS * MOVE.Rc : gap;
  }

  /* ---------------- the window: single pairs that can matter during the next steps ---------------- */
  const STEPS = 6 /* it is made for about so many steps */,
    GROW = 1.6; /* and for limits that grow this much */
  const WIN = {
    n: 0,
    hot: 0,
    t: -1,
    turned: 0.5,
    d: 0.5,
    f: 0.5,
    j0: 0,
    shift: 0.5,
    arc: 0.5,
    die: 0.5,
  };
  /* pairs that belong to the same chunk and leaf (hot) */
  const HC = new Int32Array(PAIRS),
    HN = new Int32Array(PAIRS),
    HV = new Float64Array(PAIRS),
    HF = new Uint8Array(PAIRS),
    HEND = new Int32Array(PAIRS);
  const WI = new Int32Array(
      PAIRS,
    ) /* segment, numbered as at the start of the move; -1: all of the arc */,
    WS = new Int32Array(PAIRS),
    WD = new Float64Array(PAIRS) /* as FD, FT and FA */,
    WT = new Float64Array(PAIRS),
    WA = new Float64Array(PAIRS),
    WV = new Float64Array(PAIRS) /* the most their speeds can add up to */,
    WQ = new Float64Array(PAIRS) /* the wire's distance from the head's axis */,
    WP = new Uint8Array(PAIRS) /* 1: may be a pin that the wire lies beside on purpose */,
    WH = new Int32Array(PAIRS) /* its chunk and leaf */,
    WSEEN = new Float64Array(PAIRS) /* the step it was measured in last */,
    WUPTO = new Float64Array(PAIRS); /* and of the arc: what is closer than this was */
  /* Makes the window: what may come within the limits, grown a little, during the next steps of about f. false: that is
     too much. */
  function plan(f) {
    const T = MOVE.tree,
      { t, turned } = AT;
    WIN.d = LIM.d * GROW;
    WIN.f = LIM.f * GROW;
    WIN.t = Math.min(1, t + (f < Infinity ? STEPS * f : 1));
    WIN.turned = MOVE.bent ? turned + Math.abs(legAt(WIN.t) - AT.alpha) + EPS : turned;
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
        else if (T.right[v] < 0) {
          addPairs(c, v, FV[k], lim);
          break;
        } else if (split(k) === FULL) return false;
      }
    return WIN.n <= PAIRS;
  }
  /* where the wire and the zones that don't count are at the end of the window */
  function windowEnd() {
    const { path, Rc, rn, die, bent } = MOVE,
      { t } = WIN;
    WIN.shift = path.dX * t;
    WIN.arc = bent ? Rc * legAt(t) : 0;
    if (path.bend) WIN.die = Rc * legAt(t) + rn + die + 2;
    else WIN.die = path.arc != null ? path.arc + WIN.shift + rn + die + 2 : rn + 1;
  }
  /* What doesn't count against wire segment i as long as the window lasts: the parts at the die (DIE), the pins (PIN),
     everything but the pins on the disc (OTHERS), all (ALL). BESIDE: it may lie beside a pin on purpose. The limits of
     these zones and the wire's lengths only go one way during a move, so what holds now and at the end of the window
     holds in between. */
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
      late = (k) =>
        bent ? (k <= nA ? WIN.arc : BL[k - AT.off]) : shifts && k ? BL[k] + WIN.shift : BL[k],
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
    else if (RUN.bending && (leg || !bent) && !(MOVE.y > 0) && Math.max(lo, le) < forkEnd - SURE)
      out |= PIN;
    if (axis || (bent && !leg) || (!RUN.bending && Math.min(lo, le) < MOVE.path.fork))
      out |= BESIDE;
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
    if (CKIND[c] === ARC)
      for (let e = from[v]; e < to[v]; e++) addPair(h, -1, order[e], speed, 0, 0);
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
          certain(
            addPair(h, i - AT.off, s, vw + shapeSpeed(s), q, out & BESIDE && flag & PIN ? 1 : 0),
            gap,
          );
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
        const near = WD[w] - WT[w] * t - WA[w] * turned,
          arc = WI[w] < 0;
        if (near >= lim || (WSEEN[w] === AT.now && !(arc && WUPTO[w] < lim))) continue;
        const own = arc ? lim : limitOf(WV[w], WQ[w], WP[w], d, f);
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
      const known = WSEEN[w] === AT.now ? WUPTO[w] : -Infinity;
      WSEEN[w] = AT.now;
      WUPTO[w] = lim;
      return lookAtArc(w, g, s, known, lim);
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
  /* the segments of the arc that are closer than lim, without those closer than `known`: they are measured already */
  function lookAtArc(w, g, s, known, lim) {
    let least = Infinity;
    for (let i = 0; i <= AT.nA; i++) place(g, i);
    for (let i = 0; i < AT.nA; i++) {
      const gap = boxGap(FRAME[g], i, MOVE.F.sBox, 6 * s);
      if (gap < least) least = gap;
      if (gap >= known && gap < lim && measure(g, i, s, Infinity)) note(g, i, s, w);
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
  /* The same for the box of measured pair k's own shape. The walk compares squares there (sim-distance.js outOfReach):
     whether two boxes that are just as far count as closer is a matter of rounding. */
  function goesOnToShape(k) {
    const b = Math.min(NOW.b, LIM.d),
      h = Math.min(NOW.h, NOW.m, LIM.f);
    if (M.lb2[k] < b * b || inReach(k, h)) return 1;
    const closer = M.lb2[k] < NOW.b * NOW.b,
      sooner = inReach(k, NOW.h);
    if (!closer && !sooner) return 0;
    if (closer) WIDE.d = Math.max(WIDE.d, M.lb[k]);
    if (sooner) WIDE.f = Math.max(WIDE.f, stepAt(k));
    return -1;
  }
  /* how long a step the shape's box allows */
  function stepAt(k) {
    const c = M.lb[k] - RUN.wr,
      v = M.vw[k] + pairV(M.base[k], M.rq[k], c);
    return v > 0 ? allowFor(c) / v : Infinity;
  }
  /* is that less than h? */
  function inReach(k, h) {
    const v = M.vw[k] + M.base[k];
    if (v <= 0) return false;
    if (!RUN.rx) {
      const a = v * h,
        lim = RUN.wr + Math.max(2 * a, a + RUN.reach);
      if (M.lb2[k] >= lim * lim) return false;
    }
    return stepAt(k) < h;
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
    const own = counts ? goesOnToShape(k) : 1;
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
    let out = goesOn(gapTo6(GBOX, 0), groupSpeed(F, G), vw, rq, PIECE);
    if (!out) return 0;
    const speed = clusterSpeed(F, c);
    out = both(out, goesOn(gapTo6(F.cBox, 6 * c), speed, vw, rq, PIECE));
    if (!out) return 0;
    boxes(q, i, i + 1, true);
    if (F.cMulti[c])
      out = both(out, goesOn(gapTo6(F.cBox, 6 * c), speed, M.vw[k], M.rq[k], CLUSTER));
    if (out && F.kOwn[kid])
      out = both(out, goesOn(gapTo6(F.kBox, 6 * kid), kidSpeed(F, kid), M.vw[k], M.rq[k], KID));
    return out;
  }
  /* the pairs measured from number `from` on that are within the limits, in the order of the walk */
  const ORDER = new Int32Array(ROOM);
  function inOrder(from) {
    let n = 0;
    for (let k = from; k < M.n; k++) {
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
  /* The closest pair and the one that limits the step, as the walk finds them among the pairs from number `from` on, into
     LAST. least: the closest distance it knows of before. false: that depends on something beyond the limits, which are
     wider now. */
  const LAST = { best: -1, limit: -1 };
  function resolve(least, from) {
    const n = inOrder(from);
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
  /* the closest distance and the shortest step */
  const BEST = { d: 0.5, f: 0.5 };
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
  /* is any wire of chunk c past the die's end now? What is in the nozzle doesn't count. */
  function outside(c) {
    const nozzle = MOVE.rn + 0.5;
    span(c);
    for (let i = SPAN.lo; i < SPAN.hi; i++) if (LAM[i] > nozzle || LAM[i + 1] > nozzle) return true;
    return false;
  }
  /* The closest distance in the front from place `from` on, at this step. With `moving` also the shortest step; without it
     the pairs that are just as close (but for the last digits) are noted. false: the front has no room for all it takes. */
  function search(from, moving) {
    BEST.d = Infinity;
    BEST.f = moving ? Infinity : 0;
    heap = 0;
    for (let k = from; k < front; k++) if (outside(FC[k])) push(k);
    while (heap) {
      const k = pop();
      if (!promising(k, FG[k])) {
        if (moving) continue;
        return true;
      }
      if (MOVE.tree.right[FN[k]] < 0) {
        inLeaf(k);
        continue;
      }
      const other = split(k);
      if (other === FULL) return false;
      push(k);
      if (other >= 0) push(other);
    }
    return true;
  }
  /* can pair k of the front still hold something closer, or that allows a shorter step? */
  const promising = (k, gap) =>
    gap <= BEST.d + EPS ||
    (BEST.f > 0 && gap < limitOf(FV[k], CQ[FC[k]], MOVE.tree.pin[FN[k]], BEST.d, BEST.f));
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
        if (BEST.f === 0 && ONE.d <= BEST.d + EPS && ONE.d < Infinity) note(g, i, s, -1);
        if (ONE.d < BEST.d) BEST.d = ONE.d;
      }
  }

  /* ---------------- following a move ---------------- */
  const NOTHING = { mask: 0, ready: false, best: Infinity, shape: -1, seg: -1, t: 0 };
  const JOB = {
    /** @type {any} */ m: null,
    /** @type {any} */ ctx: null,
    live: false /* false: the walk does every step */,
    first: true,
    none: false /* no part that moves against the wire counts at this step */,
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
    setMove(path, ctx, Distance.prepare(ctx, m.vel), staticMask);
    RUN.bending = path.pushing;
    lay(0);
  }
  /* the wire from time t of the move on */
  function lay(t) {
    JOB.live = layout(t);
    WIN.t = -1;
    JOB.last.best = JOB.last.limit = -1;
  }
  /**
   * The state at time t of the move, which comes after the last one: RUN then holds the closest distance (best) with its
   * shape, wire segment (seg) and place on it (t), and how long the move can go on (dt).
   * @param {number} t
   */
  function step(t) {
    if (JOB.live && bentAt(t) !== MOVE.bent) lay(t);
    if (JOB.live) {
      pose(t);
      if (follow()) return;
      JOB.live = false;
    }
    walk(t);
  }
  /* false: it takes more than there is room for, or doesn't come to an end (then the walk does the rest of the move) */
  function follow() {
    if (!limits()) return false;
    if (JOB.none) {
      LAST.best = LAST.limit = -1;
      return finish();
    }
    const { f } = LIM;
    for (let round = 0; round < 12; round++) {
      if ((!covered() || WIN.t - AT.t > 3 * STEPS * f) && !plan(f)) return false;
      gather();
      if (M.n > ROOM) return false;
      if (resolve(JOB.first ? Infinity : JOB.still.best, 0)) return finish();
    }
    return false;
  }
  const covered = () =>
    AT.t <= WIN.t && AT.turned <= WIN.turned && LIM.d <= WIN.d && LIM.f <= WIN.f && AT.j0 >= WIN.j0;
  /* The first limits: from the pairs that set the last step. false: there is no room to look for others. */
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
    JOB.none = false;
    if (d === Infinity || f === Infinity) {
      front = 0;
      if (!addRoots(MOVE.groups) || !search(0, true)) return false;
      JOB.none = BEST.d === Infinity && BEST.f === Infinity;
      d = Math.min(d, BEST.d);
      f = Math.min(f, BEST.f);
    }
    LIM.end = (1 - AT.t) * (1 + REL) + 1e-12;
    JOB.goesOn = f < Infinity;
    if (JOB.goesOn) f = Math.min(f, LIM.end);
    LIM.d = d * (1 + REL) + EPS;
    LIM.f = f * (1 + REL);
    return true;
  }
  /* what the parts that don't move against the wire are away from it */
  function lookAtStill() {
    const { still } = JOB,
      moving = front,
      measured = M.n,
      room = addRoots(still.mask) && search(moving, false);
    front = moving;
    if (!room || M.n > ROOM) return false;
    LIM.d = BEST.d * (1 + REL) + EPS;
    LIM.f = LIM.end;
    resolve(Infinity, measured);
    const { best: k } = LAST;
    still.ready = true;
    if (k < 0) return true;
    still.best = M.d[k];
    still.shape = M.s[k];
    still.seg = M.i[k];
    still.t = M.at[k];
    return true;
  }
  /* the step's result into RUN; false: there is no room to look for it */
  function finish() {
    const { still, last, first } = JOB,
      { best, limit } = LAST;
    if (first && still.mask && !lookAtStill()) return false;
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
    return true;
  }
  /* the same from the walk over all shapes */
  function walk(t) {
    const { m, ctx, last, still } = JOB;
    Distance.scan(m.at(t), ctx, m.vel, still.mask ? still : null);
    last.best = last.limit = -1;
    JOB.first = false;
  }

  const API = { start, step };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.WBSimTrack = API;
})(typeof window !== 'undefined' ? window : globalThis);
