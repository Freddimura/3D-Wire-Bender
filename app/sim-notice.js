/* Wire Bender planner (sim.js), part: the check of a whole move (sim-clear.js) found the wire too close to a machine part
   at some moment (HIT). Is the simulation sure to notice that? It only looks at single moments: at the start and at the
   end of the move, and in between no further apart than its step rule allows (sim-distance.js allowFor). So a pair of wire
   and part is noticed for sure when it is too close at an end, or stays too close for longer than the longest step past it.
   No DOM; also runs in Node and in the planning worker. */
(function (root) {
  'use strict';
  const load = typeof require !== 'undefined' ? require : null;
  const { DEG } = root.WBSimVector || load('./sim-vector.js');
  const { DISC, LIFT, FIXED, DIE, PIN } = root.WBSimShapes || load('./sim-shapes.js');
  const { exact, RUN } = root.WBSimDistance || load('./sim-distance.js');
  const { MOVE, Pose, Q, setPose, legAt, frame, ...Points } =
    root.WBSimPose || load('./sim-pose.js');
  const { axisPoint, onePoint, placeAxis, CHUNKS, CURVE, curvesOf } = Points;

  const TOL = 1e-8; // mm: what rounding can make of a distance in the simulation, with room to spare

  /* ---------------- the question and what was found (filled in by sim-clear.js) ---------------- */
  const ASK = {
    mm: 0.5 /* does the wire keep this distance? */,
    wr: 0.5 /* the wire's radius */,
    want: 0.5 /* from the wire's centre line to a part */,
    wantPin: 0.5 /* to a pin the wire lies beside on purpose */,
    /* lengths of wire from the die */
    fork: 0.5 /* up to here it lies between the pins */,
    /** @type {number | null} */ arc: 0.5 /* here the last bend ends (up to there it lies on the die) */,
    nozzle: 0.5 /* up to here it is in the nozzle, where nothing counts */,
    die: 0.5 /* so far past the last bend it may touch the die */,
    pushing: false /* a pin pushes the wire: pins beside it don't count */,
    from: 0.5 /* the stretch of the move the question is about */,
    to: 0.5,
    /** @type {any} */ vel: null /* the move's speeds */,
    /** @type {any} */ ctx: null,
  };
  /* what came too close: piece of the wire (or all of it on the feed axis), shape, seen in which frame, when, and how
     close it may come */
  const HIT = {
    t: 0.5,
    piece: 0,
    axis: false,
    shape: 0,
    f: 0,
    want: 0.5,
    seen: false /* by the simulation, for sure */,
  };

  /* ---------------- that pair at one moment ---------------- */
  const LOOK = new Pose(),
    /* its distance, the place on the wire (length from the die before the move) and the leg's angle then */
    GAP = { d: 0.5, lam: 0.5, leg: 0.5 };
  function lookAt(t) {
    const leg = MOVE.bent ? legAt(t) : 0;
    setPose(LOOK, t, t, leg, leg);
    return leg;
  }
  /* The simulation leaves out wire that lies on the feed axis (within 1e-7 mm), but for pins that cut into it. The end of
     a closed shape comes back there. */
  const NEAR_AXIS = 1e-6;
  const isNear = (list, j) =>
    Math.abs(list[j + 1]) < NEAR_AXIS && Math.abs(list[j + 2]) < NEAR_AXIS;
  /** Does the wire segment with this piece lie along the feed axis at time t, or too near to tell? */
  function alongAxis(piece, t) {
    const { wire, bent } = MOVE,
      a = wire.beg[piece],
      b = wire.end[piece];
    if (!bent) return isNear(wire.xyz, 3 * a) && isNear(wire.xyz, 3 * b);
    lookAt(t);
    frame(LOOK, FIXED);
    onePoint(LOOK, FIXED, a, 0);
    onePoint(LOOK, FIXED, b, 1);
    return isNear(Q, 0) && isNear(Q, 3);
  }
  /* how it counts then */
  const NOT = 0 /* not at all, or too near a limit to tell */,
    COUNTS = 1,
    PIN_AT_AXIS = 2 /* a pin beside the wire on the feed axis */,
    PIN_IN_FORK = 3 /* a pin the wire lies next to between the pins */,
    NEAR_LIMIT = 1e-6;
  function kindAt(t) {
    const { wire, x, path, bends, Rc } = MOVE,
      { piece, axis } = HIT,
      shift = x * t,
      arc = bends ? Rc * legAt(t) : 0;
    if (axis) {
      const out = wire.lam[wire.axis] + shift > ASK.nozzle + NEAR_LIMIT;
      return out && !(arc > 0) ? PIN_AT_AXIS : NOT;
    }
    const first = Math.max(wire.lam[wire.beg[piece]], arc) + shift,
      last = wire.lam[wire.end[piece]] + shift;
    if (!(last > Math.max(ASK.nozzle, arc) + NEAR_LIMIT)) return NOT;
    if (alongAxis(piece, t)) return NOT;
    const flag = MOVE.F.sFlag[HIT.shape];
    if (flag & DIE) {
      const past = ASK.arc != null ? first - shift - ASK.arc - arc - ASK.die : first - MOVE.rn - 1;
      return past > NEAR_LIMIT ? COUNTS : NOT;
    }
    return flag & PIN && path.Y + path.dY * t > 0.01 ? kindInFork(first) : COUNTS;
  }
  /* a raised pin against wire from this length on */
  function kindInFork(first) {
    const { fork, pushing } = MOVE.path;
    if (Math.abs(first - fork) < NEAR_LIMIT) return NOT;
    return first > fork ? COUNTS : pushing ? NOT : PIN_IN_FORK;
  }
  /* the frame to look at the pair in: a pin stands still in the disc's */
  const frameOf = () => (HIT.f === LIFT && MOVE.tree.pillar[HIT.shape] ? DISC : HIT.f);
  /* the pair at time t: the wire that is not in the arc by then, and not nearer to the die than the length `cut` */
  function gapAt(t, cut) {
    const { wire } = MOVE,
      { piece, axis, shape } = HIT,
      f = frameOf();
    GAP.leg = lookAt(t);
    let first = -MOVE.x * t,
      last = wire.lam[wire.axis];
    if (axis) placeAxis(LOOK, f);
    else {
      const a = wire.beg[piece],
        b = wire.end[piece];
      first = Math.max(wire.lam[a], cut, MOVE.bent ? MOVE.Rc * GAP.leg : cut);
      last = wire.lam[b];
      frame(LOOK, f);
      onePoint(LOOK, f, b, 1);
      if (first > wire.lam[a]) axisPoint(LOOK, f, first - MOVE.rn, 0);
      else onePoint(LOOK, f, a, 0);
    }
    exact(Q, 0, MOVE.F, shape);
    GAP.d = RUN.d;
    GAP.lam = first + (last - first) * RUN.at;
  }
  function closeAt(t, kind) {
    if (kindAt(t) !== kind) return false;
    gapAt(t, -Infinity);
    return GAP.d < HIT.want - 2 * TOL;
  }

  /* ---------------- too close for a while ---------------- */
  const SPLIT = 8 /* that while is looked at in up to so many parts */,
    SPOT = CHUNKS - 1; /* place for the curve of the pair's way (sim-pose.js) */
  /* the looks: distance, place on the wire, the leg's angle */
  const LOOK_D = new Float64Array(SPLIT + 1),
    LOOK_LAM = new Float64Array(SPLIT + 1),
    LOOK_LEG = new Float64Array(SPLIT + 1);
  /* Is it too close all the time from t0 to t1? Between two looks a point of the wire gets no farther from the part than
     it is at the farther look, but for the curve of its way. */
  function staysClose(t0, t1) {
    const { bent, tree, wire, Rc } = MOVE,
      { piece, axis, shape, f } = HIT,
      onDisc = f === DISC || tree.pillar[shape];
    /* the leg and the disc turn at the same time: that way isn't bounded here */
    if (bent && onDisc) return false;
    const limit = HIT.want - 2 * TOL,
      cut = bent ? Rc * Math.max(legAt(t0), legAt(t1)) : -Infinity;
    if (!axis && !(wire.lam[wire.end[piece]] > cut)) return false;
    pairCurve();
    const curve = CURVE[4 * SPOT + (onDisc ? DISC : f)];
    const look = (k) => {
      gapAt(t0 + ((t1 - t0) * k) / SPLIT, cut);
      LOOK_D[k] = GAP.d;
      LOOK_LAM[k] = GAP.lam;
      LOOK_LEG[k] = GAP.leg;
      return GAP.d < limit;
    };
    if (!look(0) || !look(SPLIT)) return false;
    for (let step = SPLIT; ; step /= 2) {
      let sure = true;
      for (let k = 0; k < SPLIT && sure; k += step)
        sure = farthestBetween(k, k + step, t1 - t0, curve) < limit;
      if (sure) return true;
      if (step === 1) return false;
      for (let k = step / 2; k < SPLIT; k += step) if (!look(k)) return false;
    }
  }
  /* the farthest the pair can be between two looks (`all`: the time from the first look to the last) */
  function farthestBetween(a, b, all, curve) {
    const { bent, turn, tilt, disc } = MOVE,
      spin = bent ? 1 : Math.abs(turn) + Math.abs(tilt) + Math.abs(disc),
      h = bent ? Math.abs(LOOK_LEG[b] - LOOK_LEG[a]) : (all * (b - a)) / SPLIT,
      along = Math.abs(LOOK_LAM[b] - LOOK_LAM[a]);
    return Math.max(LOOK_D[a], LOOK_D[b]) + h * ((h * curve) / 8 + (along * spin) / 4);
  }
  /* squared distance of a wire point from the feed axis (at place j in its coordinates) */
  const offSq = (xyz, j) => xyz[j + 1] * xyz[j + 1] + xyz[j + 2] * xyz[j + 2];
  /* how much the way of the whole wire segment can curve */
  function pairCurve() {
    const { wire, rn } = MOVE,
      { xyz } = wire;
    if (HIT.axis) {
      curvesOf(SPOT, 0, Math.abs(xyz[3 * wire.axis]) + rn);
      return;
    }
    const a = 3 * wire.beg[HIT.piece],
      b = 3 * wire.end[HIT.piece],
      off = Math.sqrt(Math.max(offSq(xyz, a), offSq(xyz, b)));
    curvesOf(SPOT, off, Math.max(Math.abs(xyz[a]), Math.abs(xyz[b])));
  }

  /* ---------------- the longest step past it ---------------- */
  /* the pair's speed: as the step rule takes it, at least (rule), and as it can really be, at most (real) */
  const SPEED = { rule: 0.5, real: 0.5 };
  function pairSpeed(vel) {
    const { wire, bent, bends, F } = MOVE,
      { xyz } = wire,
      shape = F.shapes[HIT.shape],
      base = vel.p(shape),
      a = 3 * wire.beg[HIT.piece],
      b = 3 * wire.end[HIT.piece];
    if (bent) {
      legSpeed(a, b, base);
      return;
    }
    let v = base;
    if (HIT.axis) v = vel.pAx ? vel.pAx(shape) : vel.rx ? 0 : base;
    else if (vel.rx) {
      const off = Math.sqrt(Math.max(offSq(xyz, a), offSq(xyz, b)));
      v = off < 0.05 ? 0 : Math.min(base, vel.rx * off);
    } else if (!bends) v = vel.w(0, 0) + base;
    SPEED.rule = SPEED.real = v;
  }
  /* the same for wire that swings round the die, between the points at a and b in its coordinates */
  function legSpeed(a, b, base) {
    const { path, wire, Rc, rn, lead } = MOVE,
      { xyz } = wire,
      w = path.rate.bend,
      arc = Rc * path.amax * DEG,
      /* from the bend's start once the wire up to this length is in the arc */
      far = (length) => {
        const p = xyz[a] + rn - length,
          q = xyz[b] + rn - length;
        return Math.sqrt(Math.max(p * p + offSq(xyz, a), q * q + offSq(xyz, b)));
      },
      start = far(0),
      end = far(arc);
    SPEED.rule = w * path.swift * Math.max(2 * Rc + rn, Math.min(start, end) - arc) + base;
    SPEED.real = w * lead * Math.max(start, end) + base;
  }
  /* how far the pair may move after a look at clearance c > 0 (sim-distance.js allowFor) */
  function longestStep(c, ctx) {
    const { margin } = ctx.P;
    if (ctx.quick) return c > 0.2 ? c - 0.1 : 0.1;
    return Math.max(c > margin ? Math.min(c / 2, c - margin) : c / 2, 0.1);
  }
  /* The longest step (as movement of the pair) that can leave out a stretch in which it is closer than mm, when every
     look is at mm or more: from a clearance c the pair may move longestStep(c) at most, and c - mm of it is gone before
     it is at mm. ratio: how much slower the pair really is than the rule's speed for it, at least. */
  function mostMissed(mm, ctx, ratio, cMax) {
    const { margin } = ctx.P,
      missed = (clearance) => {
        const c = Math.max(clearance, mm);
        return longestStep(c, ctx) - (c - mm) * ratio;
      };
    let most = mm > 0 ? 0 : 1;
    for (const c of [mm, 0.2, margin, 2 * margin, cMax])
      most = Math.max(most, missed(c), missed(c + 1e-9));
    return most;
  }
  /* how long (as a part of the move) the pair has to be too close */
  function longestMiss(vel, ctx, kind) {
    if (!knownFrom(vel, kind)) return Infinity;
    pairSpeed(vel);
    const { rule, real } = SPEED,
      mm = kind === COUNTS ? ASK.mm : 0;
    return rule > 0 ? mostMissed(mm, ctx, rule / real, mm + real) / rule + 1e-9 : Infinity;
  }

  /* ---------------- since when the simulation knows the pair ---------------- */
  /* The step rule only knows the pair from when it counts. from: that time; by: the simulation has looked at a later
     moment by then. */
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
    const { wire, x, path, rn } = MOVE,
      { piece, axis } = HIT;
    if (!(x > 0)) return 0;
    if (axis) return (ASK.nozzle - wire.lam[wire.axis] + 2e-6) / x;
    const flag = MOVE.F.sFlag[HIT.shape],
      first = wire.lam[wire.beg[piece]];
    let far = ASK.nozzle - wire.lam[wire.end[piece]];
    if (flag & DIE && ASK.arc == null) far = Math.max(far, rn + 1 - first);
    if (flag & PIN && ASK.fork > -Infinity) far = Math.max(far, path.fork - first);
    return (far + 2e-6) / x;
  }
  /* Before that, the next piece of wire counts against the same part: the step gets no longer than that takes to touch. */
  function stepToFed(vel, t) {
    const { wire, x, F, path } = MOVE,
      { shape, axis, piece } = HIT,
      { lam, n } = wire,
      f = frameOf();
    let i = Math.max(wire.axis, axis ? 0 : piece);
    while (i < n - 1 && !(lam[wire.end[i]] > ASK.nozzle + 1e-6)) i++;
    if (i >= n - 1 || F.sFlag[shape] & DIE || (path.fork > 0 && path.pushing)) return Infinity;
    setPose(LOOK, 0, 0, 0, 0);
    frame(LOOK, f);
    onePoint(LOOK, f, i, 0);
    onePoint(LOOK, f, i, 1);
    exact(Q, 0, F, shape);
    const v = x + vel.p(F.shapes[shape]);
    return Math.max(1, RUN.d + v * t) / v;
  }
  /* Before a pin reaches the wire that it bends, the step is a quarter of the way to it, or half the wire's radius. */
  function stepToContact(vel, t) {
    const { wire, F, tree } = MOVE,
      length = wire.lam[wire.axis],
      past = ASK.nozzle + 1;
    let least = Infinity;
    if (!(length > past)) return least;
    setPose(LOOK, 0, 0, 0, 0);
    MOVE.bent = false;
    for (let s = 0; s < F.sEnd[DISC]; s++) {
      if (!(F.sFlag[s] & PIN) || !tree.pillar[s]) continue;
      placeAxis(LOOK, DISC);
      exact(Q, 0, F, s);
      const v = vel.p(F.shapes[s]),
        d = RUN.d + v * t;
      if (RUN.at * length > past && v > 0 && d < 39)
        least = Math.min(least, Math.max(0.25, 0.25 * d) / v);
    }
    MOVE.bent = true;
    return least;
  }

  /* ---------------- the answer ---------------- */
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
  /**
   * Is the simulation sure to find the pair in HIT closer than HIT.want during the stretch of the move in ASK?
   * @returns {boolean} false: no, or that can't be told
   */
  function noticed() {
    const { from, to, vel, ctx } = ASK,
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
      if (b >= KNOWN.by && kindAt(a) === kind && kindAt(b) === kind && staysClose(a, b))
        return true;
    }
    return false;
  }

  const API = { alongAxis, ASK, HIT, noticed, TOL };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.WBSimNotice = API;
})(typeof window !== 'undefined' ? window : globalThis);
