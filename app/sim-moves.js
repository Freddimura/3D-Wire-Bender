/* Wire Bender planner (sim.js), part: the machine's moves. A builder for each kind (feed, head turn, pin lift, disc turn,
   several of these at once, bend and release) makes a move from the state it starts in: the state at any moment of it
   (at), how far anything can travel (V), and how it moves (vel) for the collision check.
   No DOM; also runs in Node and in the planning worker. */
(function (root) {
  'use strict';
  const load = typeof require !== 'undefined' ? require : null;
  const { clamp, DEG } = root.WBSimVector || load('./sim-vector.js');
  const { bentW, discFor, feedW, forkOn, forkReach, lamMax, legAngle, legLead, liftDrift } =
    root.WBSimKinematics || load('./sim-kinematics.js');
  const { legAlong } = root.WBSimBeside || load('./sim-beside.js');

  /* Bend speed from the leg that swings: the formed wire beyond the bend behaves like a cantilever of its length L. When
   the disc stops, the tip keeps moving and rings at the leg's first natural frequency wn = 1.875² · (d/4)·sqrt(E/ρ) / L²;
   the overshoot is about v_tip / wn = w · L / wn. Keeping it under P.whip mm gives w <= whip · wn / L. Short, stiff legs
   bend at up to bendMax, long thin ones slow down (not below bendMin). A bend that needs much of the drive's torque keeps
   the normal bending speed. whip = 0 turns this off (one speed, bendF). */
  function swingF(P, T, lfree) {
    if (!(+P.whip > 0)) return P.bendF;
    const d = T.wireD / 1000,
      L = Math.max(0.004, (Math.max(0, lfree) + 2 * T.Rc + T.rn) / 1000);
    const wn = (3.516 * (d / 4) * (T.cbar || 5050)) / (L * L),
      w = ((P.whip / 1000) * wn) / L;
    const F = ((w * 180) / Math.PI) * 60;
    const hi = T.force && T.force.pct > 60 ? P.bendF : Math.max(P.bendF, +P.bendMax || P.bendF),
      lo = Math.min(P.bendF, +P.bendMin || 600);
    return Math.round(clamp(F, lo, hi) / 10) * 10;
  }

  /* ---------------- how fast a part moves ---------------- */
  /* farthest corner of a part from the head's axis ('x'), the disc's axis ('z') or the wire's height ('za') */
  const primR = (pr, ax) => {
    if (pr._r && pr._r[ax] != null) return pr._r[ax];
    pr._r = pr._r || {};
    let r = 0;
    for (let i = 0; i < 8; i++) {
      const x = i & 1 ? pr.bmax[0] : pr.bmin[0],
        y = i & 2 ? pr.bmax[1] : pr.bmin[1],
        z = i & 4 ? pr.bmax[2] : pr.bmin[2];
      r = Math.max(r, ax === 'z' ? Math.hypot(x, y) : ax === 'za' ? Math.abs(z) : Math.hypot(y, z));
    }
    return (pr._r[ax] = r);
  };
  /* farthest a disc part can be from the wire axis (X) at any disc angle, with the pins lifted by L */
  const discRx = (pr, L) => Math.hypot(primR(pr, 'z'), primR(pr, 'za') + L);

  /* ---------------- moves ---------------- */
  const KIND = { feed: 1, multi: 2, rot: 3, lift: 4, disc: 5, bend: 6, release: 7 };
  /* A move of this kind from state S. In vel: how fast a place on the wire (w) and a part of the machine (p) move at most,
     in mm per unit of the move; the way it goes (path); and the numbers it was built from (made) with the state it was
     built on (from): the same numbers from the same state give the same move, so its result can be used again (see
     sim-result.js). */
  function mk(kind, S, props, at, V, vel) {
    const m = { kind, start: S, at, V: Math.max(0, V), vel, ...props };
    if (!vel.from) vel.from = S;
    m.end = at(1);
    return m;
  }
  /* The way from state S by these distances (mm, degrees), for the checks that look at the whole move. pushing: the wire
     between the pins touches them on purpose. rate: movement during the move, feed and pins in mm, the rest in radians. */
  const pathOf = (S, d, rate) => ({
    W: S.W,
    A: S.A,
    Y: S.Y,
    Z: S.Z,
    arc: S.arcEnd,
    fork: S.forkLen,
    pushing: !!S.bend && !S.bend.pins,
    dX: 0,
    dY: 0,
    dZ: 0,
    dA: 0,
    ...d,
    rate: { x: 0, a: 0, z: 0, y: 0, bend: 0, ...rate },
  });
  function mvFeed(S, Xt, ctx, keepFork) {
    const d = Xt - S.X,
      W0 = S.W,
      rn = ctx.T.rn,
      ae = S.arcEnd,
      fl = keepFork ? S.forkLen : 0;
    const ad = Math.abs(d);
    return mk(
      'feed',
      S,
      { ax: 'X', from: S.X, to: Xt, F: ctx.P.feedF },
      (t) => ({
        ...S,
        X: S.X + d * t,
        W: feedW(W0, d * t, rn),
        arcEnd: ae == null ? null : ae + d * t,
        forkLen: fl,
      }),
      ad,
      {
        w: () => ad,
        p: () => 0,
        path: pathOf(S, { dX: d, fork: fl }, { x: ad }),
        made: [KIND.feed, d, fl],
      },
    );
  }
  /* one coordinated G1 over several axes: GRBL moves them together, so it takes as long as the slowest. fork: how far
     along the wire the pins are beside it on purpose */
  function mvMulti(S, tg, ctx, fork = 0) {
    const P = ctx.P,
      d = {};
    for (const a of ['X', 'Y', 'Z', 'A']) d[a] = (tg[a] != null ? tg[a] : S[a]) - S[a];
    const W0 = S.W,
      rn = ctx.T.rn,
      ae = S.arcEnd,
      L = P.lift;
    const wA = Math.abs(d.A) * DEG,
      wZ = Math.abs(d.Z) * DEG,
      aY = Math.abs(d.Y),
      dur =
        Math.max(
          Math.abs(d.X) / P.feedF,
          Math.abs(d.A) / P.rotF,
          Math.abs(d.Z) / P.discF,
          aY / P.liftF,
        ) * 60;
    return mk(
      'feed',
      S,
      {
        ax: 'X',
        from: S.X,
        to: S.X + d.X,
        F: P.feedF,
        multi: true,
        dur,
        also: { A: [S.A, S.A + d.A], Z: [S.Z, S.Z + d.Z], Y: [S.Y, S.Y + d.Y] },
      },
      (t) => ({
        ...S,
        X: S.X + d.X * t,
        Y: S.Y + d.Y * t,
        A: S.A + d.A * t,
        Z: S.Z + d.Z * t,
        W: feedW(W0, d.X * t, rn),
        arcEnd: ae == null ? null : ae + d.X * t,
        forkLen: fork,
        bend: null,
      }),
      Math.abs(d.X) + wA * ctx.M.Rhead + wZ * ctx.M.Rdisc + aY * ctx.M.Klift,
      {
        w: () => Math.abs(d.X),
        p: (pr) =>
          pr.g === 'fixed'
            ? 0
            : (pr.g === 'disc'
                ? wA * Math.min(ctx.M.Rhead, discRx(pr, L * pr.lk)) + wZ * primR(pr, 'z')
                : wA * (primR(pr, 'x') + (pr.g === 'lift' ? L * pr.lk : 0))) +
              (pr.g === 'lift' || pr.g === 'disc' ? aY * pr.lk : 0),
        /* against wire on the axis the head turn doesn't count (it turns about that axis): only the disc and the lift */
        pAx: (pr) =>
          pr.g === 'disc' ? wZ * primR(pr, 'z') + aY * pr.lk : pr.g === 'lift' ? aY * pr.lk : 0,
        path: pathOf(
          S,
          { dX: d.X, dY: d.Y, dZ: d.Z, dA: d.A, fork, pushing: false },
          { x: Math.abs(d.X), a: wA, z: wZ, y: aY },
        ),
        made: [KIND.multi, d.X, d.Y, d.Z, d.A, fork],
      },
    );
  }
  /* start and end of every axis in a move (coordinated moves change several) */
  function moveRange(m) {
    const r = {};
    for (const a of ['X', 'Y', 'Z', 'A']) r[a] = [m.start[a], m.start[a]];
    r[m.ax] = [m.from, m.to];
    if (m.also) for (const a in m.also) r[a] = m.also[a].slice();
    return r;
  }
  /* seconds a move takes (coordinated moves carry their own time) */
  function moveDur(m) {
    return (m.dur != null ? m.dur : (Math.abs(m.to - m.from) / m.F) * 60) + (m.dwell || 0) / 1000;
  }
  /* the board's acceleration (its settings $120 to $123, machine-settings.js), in mm/s² and °/s² */
  const ACCEL = Object.freeze({ X: 200, Y: 300, Z: 1000, A: 720 });
  /**
   * The seconds a move takes on the machine, with speeding up and slowing down: every move starts and ends at rest.
   * A long one gets to its speed and loses the time to get there once; a short one is slowed down before that.
   * @param {any} m
   */
  function runTime(m) {
    const wait = (m.dwell || 0) / 1000,
      steady = moveDur(m) - wait;
    if (!(steady > 0)) return wait;
    let ramp = 0;
    for (const [axis, [from, to]] of Object.entries(moveRange(m)))
      ramp = Math.max(ramp, Math.abs(to - from) / steady / ACCEL[axis]);
    return wait + (ramp <= steady ? steady + ramp : 2 * Math.sqrt(steady * ramp));
  }
  function mvRot(S, At, ctx) {
    const d = At - S.A,
      w = Math.abs(d) * DEG,
      L = ctx.P.lift;
    return mk(
      'rot',
      S,
      { ax: 'A', from: S.A, to: At, F: ctx.P.rotF },
      (t) => ({ ...S, A: S.A + d * t }),
      w * ctx.M.Rhead,
      {
        w: () => 0,
        rx: w,
        path: pathOf(S, { dA: d }, { a: w }),
        made: [KIND.rot, d],
        staticMask: 8 /* fixed group does not move relative to the wire during head rotation */,
        p: (pr) =>
          pr.g === 'fixed'
            ? 0
            : pr.g === 'disc'
              ? w * Math.min(ctx.M.Rhead, discRx(pr, L * pr.lk))
              : w * (primR(pr, 'x') + (pr.g === 'lift' ? L * pr.lk : 0)),
      },
    );
  }
  /* How far the pins move on along the feed per mm that they go down, until their tops are below the wire: the arm tilts
     them down. */
  function driftOf({ P, T }) {
    const below = Math.max(0, P.lift - P.pinTop - T.wr);
    return liftDrift(below, P) / (P.lift - below);
  }
  /* The pins go up, or down beside the wire they bent. On their way down they move on along the feed, farther than the
     room they have beside a leg that is bent far: they would push it open again. So the wire is fed along with them (no
     farther than `most`), and each pin stays where it is beside the wire, whatever the wire's shape. */
  function mvLift(S, Yt, ctx, most = S.X) {
    const d = Yt - S.Y,
      ad = Math.abs(d),
      along = Math.min(ad * driftOf(ctx), most - S.X);
    if (along > 0.001) return mvMulti(S, { X: S.X + along, Y: Yt }, ctx, S.forkLen + along);
    return mk(
      'lift',
      S,
      { ax: 'Y', from: S.Y, to: Yt, F: ctx.P.liftF },
      (t) => ({ ...S, Y: S.Y + d * t }),
      ad * ctx.M.Klift,
      {
        w: () => 0,
        path: pathOf(S, { dY: d }, { y: ad }),
        made: [KIND.lift, d],
        staticMask: 12 /* head + fixed do not move relative to the wire during pin lift */,
        /* a tilting arm moves each part by its distance from the pivot over the arm length (lk) per mm of Y */
        p: (pr) => (pr.g === 'lift' || pr.g === 'disc' ? ad * pr.lk : 0),
      },
    );
  }
  function mvDisc(S, Zt, ctx) {
    const d = Zt - S.Z,
      w = Math.abs(d) * DEG;
    return mk(
      'disc',
      S,
      { ax: 'Z', from: S.Z, to: Zt, F: ctx.P.discF },
      (t) => ({ ...S, Z: S.Z + d * t }),
      w * ctx.M.Rdisc,
      {
        w: () => 0,
        path: pathOf(S, { dZ: d }, { z: w }),
        made: [KIND.disc, d],
        staticMask: 14 /* lift + head + fixed do not move relative to the wire during disc turn */,
        p: (pr) => (pr.g === 'disc' ? w * primR(pr, 'z') : 0),
      },
    );
  }
  /* the leg is never taken for faster than this against the disc: only at the very angle where the pin loses it, which no
     bend can go past */
  const MOST_SWIFT = 20;
  /* How the wire follows the pushing pin while the disc turns z degrees from the start of a bend. A plain bend: by the
     exact geometry, or with a short leg along the path from sim-beside.js. A step pushes on the curve made so far: from
     the first touch (lost) to where the pin holds the wire as far round as the step needs (hold), evenly in between.
     leg: the angle for z; contact: the disc travel to the first touch; amax: the angle the bend needs (theta), or as far
     as the pins push the wire when a correction of the bend makes the disc go on; lead: how much faster than the disc the
     leg turns, at most. */
  function follow({ zcmd, lost, hold, beside }, theta, T, P) {
    const { ahead = 0, path = null } = beside || {};
    let leg,
      contact = lost,
      rate = 0;
    if (hold != null) {
      const span = hold - lost;
      rate = span > 1e-9 ? theta / span : 0;
      leg = (z) => (z - lost) * rate;
    } else if (path) {
      rate = path.lead;
      leg = (z) => legAlong(path, z + ahead);
    } else {
      leg = (z) => legAngle(z + ahead, T, P);
      contact = discFor(0, T, P) - ahead;
    }
    const amax = Math.max(theta, leg(zcmd));
    return { leg, contact, amax, lead: rate || legLead(amax, T, P) };
  }
  /* bend: disc from zs to zs+s*zc; the wire follows the pushing pin after the lost motion. hold: null for a plain bend;
     beside: what is different with a short leg (sim-beside.js) */
  function mvBend(S, bd, ctx) {
    const { T, M } = ctx,
      B = S.W,
      fl = forkReach(B, S.A, T, ctx.P),
      lm = lamMax(B),
      zs = S.Z,
      s = bd.s,
      zc = bd.zcmd,
      step = bd.hold != null,
      beside = bd.beside || null,
      pins = !!beside && beside.pins,
      { leg, contact, amax, lead } = follow(bd, bd.theta + bd.sb, T, ctx.P),
      swift = clamp(lead, 1, MOST_SWIFT);
    /* release to the middle of the free window, the fork centred on the sprung-back leg: both pins clear it. After a step
       the pusher goes back to at least the gap it started with. */
    const zr = step ? bd.theta / swift : beside ? beside.back : forkOn(bd.theta, T, ctx.P);
    const V = zc * DEG * (M.Rdisc + 2 * T.Rc + lm);
    const at = (t) => {
      const z = zc * t,
        al = clamp(leg(z), 0, amax);
      return {
        ...S,
        Z: zs + s * z,
        W: bentW(B, al * DEG, s, S.A, T),
        arcEnd: T.Rc * al * DEG,
        forkLen: fl,
        bend: { B, s, al, pins },
      };
    };
    /* beyond the arc the leg turns rigidly about the bend centre, `swift` times as fast as the disc at most, so a point
     moves no faster than that × w × (its distance from the axis + 2 Rc + rn); inside the arc the wire-length bound is the
     tighter one */
    const vb = (kind, z0, dz, floor) => {
      const w = Math.abs(dz) * DEG;
      return {
        path: {
          ...pathOf(S, { fork: fl, pushing: !pins }, { z: w, bend: w }),
          bend: true,
          s,
          zs,
          z0,
          dz,
          floor,
          amax,
          leg,
          contact,
          lead,
          swift,
        },
        made: [kind, s, zc, bd.theta, bd.sb, bd.lost, step ? bd.hold : 0, zr, pins ? 1 : 0],
        from: S,
        usesR: true,
        w: (l, r) => w * swift * (2 * T.Rc + T.rn + (r != null ? Math.min(l, r) : l)),
        p: (pr) => (pr.g === 'disc' ? w * primR(pr, 'z') : 0),
      };
    };
    let reach = 0;
    for (const q of B.p) reach = Math.max(reach, Math.hypot(q[0], q[1], q[2]));
    const Fb = swingF(ctx.P, T, Math.min(lm - T.rn, reach));
    const m = mk(
      'bend',
      S,
      { ax: 'Z', from: zs, to: zs + s * zc, F: Fb },
      at,
      V,
      vb(KIND.bend, 0, zc, -Infinity),
    );
    const at2 = (t) => {
      const z = zc + (zr - zc) * t,
        al = clamp(Math.max(bd.theta, leg(z)), 0, amax);
      return {
        ...S,
        Z: zs + s * z,
        W: bentW(B, al * DEG, s, S.A, T),
        arcEnd: T.Rc * al * DEG,
        forkLen: fl,
        bend: { B, s, al, pins },
      };
    };
    const r = mk(
      'release',
      m.end,
      { ax: 'Z', from: zs + s * zc, to: zs + s * zr, F: Fb },
      at2,
      Math.abs(zc - zr) * DEG * (M.Rdisc + 2 * T.Rc + lm),
      vb(KIND.release, zc, zr - zc, bd.theta),
    );
    return [m, r];
  }

  const API = {
    mvFeed,
    mvMulti,
    mvRot,
    mvLift,
    mvDisc,
    mvBend,
    moveRange,
    moveDur,
    runTime,
    ACCEL,
    swingF,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.WBSimMoves = API;
})(typeof window !== 'undefined' ? window : globalThis);
