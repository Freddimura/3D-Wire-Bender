/* Wire Bender planner (sim.js), part: wire kinematics: feeding, the fork and pins around the wire, the wire bent round the
   die, and the pose of the pin lift arm.
   No DOM; also runs in Node and in the planning worker. sim.js re-exports what its callers use. */
(function (root) {
  'use strict';
  const load = typeof require !== 'undefined' ? require : null;
  const { DEG, onAx } = root.WBSimVector || load('./sim-vector.js');

  /* ---------------- long wires ---------------- */
  /* A plan keeps the whole wire as it is after every move. For a spring of many turns that is thousands of wires with
     thousands of points each, more than the browser has memory for. So a wire with more than LONG points is packed into
     plain numbers when IN_USE others have been used since, and gets its points back when something reads them: the very
     same numbers, in less than a third of the memory. */
  const LONG = 400,
    IN_USE = 64;
  /** @type {LongWire[]} */
  const USED = [];
  let turn = 0;
  function nowInUse(W) {
    const oldest = USED[turn];
    USED[turn] = W;
    turn = (turn + 1) % IN_USE;
    if (oldest) oldest.pack();
  }
  class LongWire {
    /**
     * @param {number[][]} p
     * @param {number[]} lam
     */
    constructor(p, lam) {
      /** @type {{p: number[][], lam: number[]} | null} */
      this.open = { p, lam };
      /** @type {Float64Array | null} */
      this.packed = null;
      nowInUse(this);
    }
    get p() {
      return this.unpacked().p;
    }
    get lam() {
      return this.unpacked().lam;
    }
    unpacked() {
      if (this.open) return this.open;
      const from = this.packed,
        n = from.length / 4,
        p = new Array(n),
        lam = new Array(n);
      for (let i = 0, k = 0; i < n; i++, k += 4) {
        p[i] = [from[k], from[k + 1], from[k + 2]];
        lam[i] = from[k + 3];
      }
      this.open = { p, lam };
      nowInUse(this);
      return this.open;
    }
    pack() {
      if (!this.packed) {
        const { p, lam } = this.open,
          to = new Float64Array(4 * p.length);
        for (let i = 0, k = 0; i < p.length; i++, k += 4) {
          to[k] = p[i][0];
          to[k + 1] = p[i][1];
          to[k + 2] = p[i][2];
          to[k + 3] = lam[i];
        }
        this.packed = to;
      }
      this.open = null;
    }
  }
  /** @returns {{p: number[][], lam: number[]}} the wire with these points */
  const wireOf = (p, lam) => (p.length > LONG ? new LongWire(p, lam) : { p, lam });

  /* ---------------- wire kinematics ---------------- */
  /* W = {p:[root..tip], lam:[0..]}: root is the tangent point at X = -rn, lam = wire length from the root. */
  function feedW(W, d, rn) {
    if (Math.abs(d) < 1e-12) return W;
    const wp = W.p,
      wl = W.lam,
      n = wp.length,
      skipFirst = n > 1 && onAx(wp[0]) && onAx(wp[1]),
      start = skipFirst ? 1 : 0,
      len = n - start + 1,
      p = new Array(len),
      lam = new Array(len);
    p[0] = [-rn, 0, 0];
    lam[0] = 0;
    for (let i = start, k = 1; i < n; i++, k++) {
      const q = wp[i];
      p[k] = [q[0] + d, q[1], q[2]];
      lam[k] = wl[i] + d;
    }
    return wireOf(p, lam);
  }
  function axisEnd(W) {
    let l = 0;
    for (let i = 0; i < W.p.length; i++) {
      if (!onAx(W.p[i])) break;
      l = W.lam[i];
    }
    return l;
  }
  function lamMax(W) {
    return W.lam[W.lam.length - 1];
  }
  /* where the wire crosses a circle of radius rc around the bend axis (head frame at angle A): {lam, ang (deg), z} */
  function crossAt(W, A, rc) {
    const ca = Math.cos(A * DEG),
      sa = Math.sin(A * DEG),
      H = (p) => [p[0], p[1] * ca + p[2] * sa, -p[1] * sa + p[2] * ca];
    let prev = H(W.p[0]),
      rp = Math.hypot(prev[0], prev[1]);
    for (let i = 1; i < W.p.length; i++) {
      const q = H(W.p[i]),
        rq = Math.hypot(q[0], q[1]);
      if (rp < rc && rq >= rc) {
        const f = (rc - rp) / Math.max(1e-12, rq - rp),
          x = prev[0] + (q[0] - prev[0]) * f,
          y = prev[1] + (q[1] - prev[1]) * f,
          z = prev[2] + (q[2] - prev[2]) * f;
        return {
          lam: W.lam[i - 1] + (W.lam[i] - W.lam[i - 1]) * f,
          ang: Math.atan2(y, x) / DEG,
          z,
        };
      }
      prev = q;
      rp = rq;
    }
    return null;
  }
  /* ---------------- pins beside the wire, in the bend plane ---------------- */
  /* The wire as 2D segments, for a search that turns a pin along its circle. Every step of such a search measures from
     the pin centre to the nearest segment. As the search closes in on a small arc, only the segments that can still be
     nearest somewhere on that arc are measured. */
  const FLAT = { xy: new Float64Array(1024), n: 0 };
  /** @typedef {{which: Int32Array, sq: Float64Array, n: number}} Near the segments that can still be nearest */
  /** @returns {Near} */
  const nearList = () => ({ which: new Int32Array(256), sq: new Float64Array(256), n: 0 });
  const NEAR = [nearList(), nearList()];
  function flatStart() {
    FLAT.n = 0;
  }
  function flatAdd(ax, ay, bx, by) {
    const j = 4 * FLAT.n++;
    if (j + 4 > FLAT.xy.length) {
      const more = new Float64Array(2 * FLAT.xy.length);
      more.set(FLAT.xy);
      FLAT.xy = more;
    }
    FLAT.xy[j] = ax;
    FLAT.xy[j + 1] = ay;
    FLAT.xy[j + 2] = bx;
    FLAT.xy[j + 3] = by;
  }
  /** @param {Near} near */
  function nearAll(near) {
    if (near.which.length < FLAT.n) {
      near.which = new Int32Array(2 * FLAT.n);
      near.sq = new Float64Array(2 * FLAT.n);
    }
    near.n = FLAT.n;
    for (let k = 0; k < near.n; k++) near.which[k] = k;
  }
  /* distance from (px, py) to the nearest segment, a rounding error off at most (exactDist has the exact figure). The
     next points are within reach of this one: segments that can't be nearest there are dropped. */
  /** @param {Near} near */
  function nearDist(near, px, py, reach) {
    const { which, sq } = near,
      { xy } = FLAT;
    let least = Infinity;
    for (let k = 0; k < near.n; k++) {
      const j = 4 * which[k],
        ax = xy[j],
        ay = xy[j + 1],
        ux = xy[j + 2] - ax,
        uy = xy[j + 3] - ay,
        l2 = ux * ux + uy * uy;
      let t = l2 ? ((px - ax) * ux + (py - ay) * uy) / l2 : 0;
      t = t > 0 ? (t < 1 ? t : 1) : 0;
      const dx = ax + ux * t - px,
        dy = ay + uy * t - py,
        d2 = dx * dx + dy * dy;
      sq[k] = d2;
      if (d2 < least) least = d2;
    }
    const d = Math.sqrt(least);
    if (reach < Infinity) {
      const lim = d + 2 * reach + 1e-6,
        lim2 = lim * lim;
      let m = 0;
      for (let k = 0; k < near.n; k++) if (sq[k] <= lim2) which[m++] = which[k];
      near.n = m;
    }
    return d;
  }
  /* the same distance to the last bit as the search has always worked it out */
  /** @param {Near} near */
  function exactDist(near, px, py) {
    const { xy } = FLAT;
    let b = Infinity;
    for (let k = 0; k < near.n; k++) {
      const j = 4 * near.which[k],
        ax = xy[j],
        ay = xy[j + 1],
        ux = xy[j + 2] - ax,
        uy = xy[j + 3] - ay,
        l2 = ux * ux + uy * uy;
      let t = l2 ? ((px - ax) * ux + (py - ay) * uy) / l2 : 0;
      t = Math.max(0, Math.min(1, t));
      const d = Math.hypot(ax + ux * t - px, ay + uy * t - py);
      if (d < b) b = d;
    }
    return b;
  }
  const NOISE = 1e-9; // mm: closer than this, nearDist can't tell which is larger
  /* fork angle: the disc angle at which both pins are the same distance from the wire (the fork centred on it) */
  /* how much farther the leading pin is from the wire than the other one with the fork at z: only its sign counts. The
     next angles are within span degrees of z. */
  function forkLean(z, span, T, P) {
    const r = P.pinR,
      a1 = (z + P.pinAng) * DEG,
      a2 = (z - P.pinAng) * DEG,
      x1 = r * Math.cos(a1),
      y1 = r * Math.sin(a1),
      x2 = r * Math.cos(a2),
      y2 = r * Math.sin(a2),
      reach = r * span * DEG,
      lean = nearDist(NEAR[0], x1, y1, reach) - nearDist(NEAR[1], x2, y2, reach);
    if (Math.abs(lean) > NOISE) return lean;
    return exactDist(NEAR[0], x1, y1) - T.hr - T.wr - (exactDist(NEAR[1], x2, y2) - T.hr - T.wr);
  }
  /* wire segments in the bend plane (head frame), as flat 2D segments */
  function forkWire(W, A) {
    const ca = Math.cos(A * DEG),
      sa = Math.sin(A * DEG),
      { p } = W;
    flatStart();
    let ax = 0,
      ay = 0,
      az = Infinity;
    for (let i = 0; i < p.length; i++) {
      const q = p[i],
        x = q[0],
        y = q[1] * ca + q[2] * sa,
        z = -q[1] * sa + q[2] * ca;
      if (i && Math.abs(az) < 3 && Math.abs(z) < 3) flatAdd(ax, ay, x, y);
      ax = x;
      ay = y;
      az = z;
    }
  }
  function balanceFork(z0, T, P) {
    if (FLAT.n < 2) return z0;
    let lo = z0 - 15,
      hi = z0 + 15;
    nearAll(NEAR[0]);
    nearAll(NEAR[1]);
    /* the pins stay within 30 degrees of where the fork starts */
    let flo = forkLean(lo, 30, T, P);
    if (flo * forkLean(hi, 30, T, P) > 0) return z0;
    for (let k = 0; k < 40; k++) {
      const m = (lo + hi) / 2,
        fm = forkLean(m, (hi - lo) / 2, T, P);
      if (fm * flo <= 0) {
        hi = m;
      } else {
        lo = m;
        flo = fm;
      }
    }
    return (lo + hi) / 2;
  }
  function forkAngle(W, A, T, P) {
    const c = crossAt(W, A, P.pinR);
    if (!c || Math.abs(c.ang) >= 60) return 0;
    forkWire(W, A);
    return balanceFork(c.ang, T, P);
  }
  /* Step bends use the shifted pins: only the pushing pin is next to the wire (the other is 2 x pinAng behind),
   so any curve works. Find the pusher angle that leaves gap gs to the wire on the outside of the bend (side s),
   and the angle where it touches. Returns {zs (disc), lost (deg from zs to contact), zp (pusher), reach (false: no
   wire within the pins' reach and height, so zs and lost mean nothing)}.
   The pusher meets whatever wire lies within the pins' height (discTop to pinTop): a curve made so far can cross the
   pin circle well past 60° and, on a coil, a few millimetres out of the bend plane, so the wire is cut to that slab
   and the search starts where it comes within the pin's reach, wherever that is. */
  function pusherAlign(W, A, s, gs, T, P) {
    const xy = pinSlabXY(W, A, T, P),
      cross = slabCross(xy, pinReachR(T, P)),
      w0 = cross ?? 0;
    flatStart();
    for (const [u, v] of xy) flatAdd(u[0], u[1], v[0], v[1]);
    const zp = firstTouch(w0 - s * FIND, s, gs, T, P),
      zt = firstTouch(w0 - s * FIND, s, 0, T, P);
    return { zs: zp - s * P.pinAng, lost: Math.abs(zp - zt), zp, reach: cross != null };
  }
  /**
   * The disc travel (deg) from the pusher's start until it holds the wire bent al degrees further: where it touches the
   * wire bent that far. The disc turns about its axis and the wire about the die, and the pin pushes on a curve, so this
   * is not the travel to the first touch plus al.
   * @param {{p: number[][], lam: number[]}} W the wire before the step
   * @param {number} al how far the step bends it (deg, springback included)
   * @param {{A: number, s: number, zp: number, lost: number}} from head angle, bend side, the pusher's start angle and
   *   its travel to the first touch (pusherAlign)
   * @param {any} T tooling
   * @param {any} P machine profile
   * @returns {number} lost + al when the pin starts inside the wire or does not find it once it is bent
   */
  function pusherHold(W, al, { A, s, zp, lost }, T, P) {
    if (!(lost > 0)) return al;
    flatStart();
    for (const [u, v] of pinSlabXY(bentW(W, al * DEG, s, A, T), A, T, P))
      flatAdd(u[0], u[1], v[0], v[1]);
    const travel = Math.abs(firstTouch(zp, s, 0, T, P) - zp);
    return travel > lost && travel < FIND ? travel : lost + al;
  }
  /* is the pusher at angle z closer than target to the wire? The next angles are within span degrees of z. PUSH.gap:
     how close it is */
  const PUSH = { gap: 0.5 };
  function closerThan(z, target, span, T, P) {
    const r = P.pinR,
      a = z * DEG,
      x = r * Math.cos(a),
      y = r * Math.sin(a),
      gap = nearDist(NEAR[0], x, y, r * span * DEG) - T.hr - T.wr;
    PUSH.gap = gap;
    if (Math.abs(gap - target) > NOISE) return gap < target;
    return exactDist(NEAR[0], x, y) - T.hr - T.wr < target;
  }
  /* from far0, turn toward the wire in 1° steps (at most FIND) to the first angle within target of it, then bisect that
     step: the first contact the pusher makes, even where the curve doubles back. The pin's gap can't close faster than
     the pin moves, so steps that can't reach the target yet are passed over. */
  const FIND = 70;
  function firstTouch(far0, s, target, T, P) {
    nearAll(NEAR[0]);
    if (closerThan(far0, target, FIND + 1, T, P)) return far0;
    const perDeg = P.pinR * DEG;
    let k = 0;
    for (;;) {
      k += Math.max(1, Math.floor((PUSH.gap - target) / perDeg - 1e-6));
      if (k > FIND) return far0 + s * FIND;
      if (closerThan(far0 + s * k, target, FIND + 1 - k, T, P)) break;
    }
    const near = far0 + s * k;
    let far = k > 1 ? far0 + s * (k - 1) : far0;
    nearAll(NEAR[0]);
    for (let j = 0; j < 40; j++) {
      const m = (near + far) / 2;
      if (!closerThan(m, target, 1, T, P)) far = m;
      else return halve(m, far, target, T, P);
    }
    return far;
  }
  function halve(near, far, target, T, P) {
    for (let k = 0; k < 50; k++) {
      const m = (near + far) / 2;
      if (!closerThan(m, target, Math.abs(far - near) / 2, T, P)) far = m;
      else near = m;
    }
    return far;
  }
  /* the wire in the head frame cut to the height the pins cover (discTop to pinTop, widened by the wire radius),
   as 2D segments in the bend plane, root first */
  function pinSlabXY(W, A, T, P) {
    const ca = Math.cos(A * DEG),
      sa = Math.sin(A * DEG),
      H = (p) => [p[0], p[1] * ca + p[2] * sa, -p[1] * sa + p[2] * ca],
      lo = P.discTop - T.wr,
      hi = P.pinTop + T.wr,
      out = [];
    for (let i = 0; i < W.p.length - 1; i++) {
      const a = H(W.p[i]),
        b = H(W.p[i + 1]),
        dz = b[2] - a[2];
      let t0 = 0,
        t1 = 1;
      if (Math.abs(dz) < 1e-12) {
        if (a[2] < lo || a[2] > hi) continue;
      } else {
        const ta = (lo - a[2]) / dz,
          tb = (hi - a[2]) / dz;
        t0 = Math.max(0, Math.min(ta, tb));
        t1 = Math.min(1, Math.max(ta, tb));
        if (t1 < t0) continue;
      }
      const at = (t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      out.push([at(t0), at(t1)]);
    }
    return out;
  }
  /* the radius the search starts from: half way into the pin's reach (a pin touches wire within hr + wr of its
   centre), so a curve that leaves the pins' height just before the pin circle still counts */
  function pinReachR(T, P) {
    return P.pinR - (T.hr + T.wr) / 2;
  }
  /* the angle (deg) where the first of these 2D segments goes out through the circle of radius rc; null if none does */
  function slabCross(xy, rc) {
    for (const [u, v] of xy) {
      const ru = Math.hypot(u[0], u[1]),
        rv = Math.hypot(v[0], v[1]);
      if (ru < rc && rv >= rc) {
        const f = (rc - ru) / Math.max(1e-12, rv - ru);
        return Math.atan2(u[1] + (v[1] - u[1]) * f, u[0] + (v[0] - u[0]) * f) / DEG;
      }
    }
    return null;
  }
  /**
   * Where the wire comes within the pins' reach and height (head frame at angle A): the angle (deg) the step-bend
   * pusher searches from, or null when no wire is there (a coil smaller than the pin circle, or one tilted above it).
   * @param {{p: number[][], lam: number[]}} W wire
   * @param {number} A head angle (deg)
   * @param {{wr: number}} T tooling
   * @param {{pinR: number, discTop: number, pinTop: number}} P machine profile
   * @returns {number | null}
   */
  function pusherCross(W, A, T, P) {
    return slabCross(pinSlabXY(W, A, T, P), pinReachR(T, P));
  }
  /* ---------------- pusher geometry of a plain bend ---------------- */
  /* A plain bend in its own frame (bend side s = +1; side -1 is the mirror image): the wire comes out of the nozzle
     along +x, wraps round the die (centre (-rn, Rc)) and leaves as a straight leg at angle al. The pushing pin
     (radius hr, centre at pinR, angle phi on the disc) touches the leg from behind when the leg's line is hr + wr from
     the pin centre: pinR sin(phi - al) - rn sin(al) - Rc cos(al) + Rc + hr + wr = 0. The disc and the leg turn about
     different centres, so the leg angle is not the disc angle less a constant: the pin gains on the leg up to about
     60° and falls behind past it. */
  /** @param {number} al @param {number} phi @param {{hr: number, wr: number, rn: number, Rc: number}} T @param {{pinR: number}} P */
  function pushGap(al, phi, T, P) {
    const a = al * DEG;
    return (
      P.pinR * Math.sin(phi * DEG - a) -
      T.rn * Math.sin(a) -
      T.Rc * Math.cos(a) +
      T.Rc +
      T.hr +
      T.wr
    );
  }
  /**
   * The leg angle (deg, before springback) after the disc has turned z degrees toward the bend, the pushing pin
   * starting at phi0 (deg, in the bend's frame; default: the fork centred on the straight wire). 0 until the pin
   * touches the wire.
   * @param {number} z disc travel (deg)
   * @param {{hr: number, wr: number, rn: number, Rc: number}} T tooling
   * @param {{pinR: number, pinAng: number}} P machine profile
   * @param {number} [phi0] the pusher's start angle (deg)
   * @returns {number}
   */
  function legAngle(z, T, P, phi0 = -P.pinAng) {
    const phi = phi0 + z;
    if (pushGap(0, phi, T, P) <= 0) return 0;
    const start = Math.floor(z - 30),
      quick = legCell(start, phi, T, P);
    if (quick >= 0) return quick;
    /* the first zero from 0 up (the gap is a sinusoid in al): 1° steps from a little below the answer (the leg is
       within about 20° of the disc travel), then bisect */
    let lo = 0;
    for (let g = start; g > 0; g -= 15)
      if (pushGap(g, phi, T, P) > 0) {
        lo = g;
        break;
      }
    let hi = lo + 1;
    while (hi < 180 && pushGap(hi, phi, T, P) > 0) lo = hi++;
    if (pushGap(hi, phi, T, P) > 0) return hi;
    for (let k = 0; k < 40; k++) {
      const m = (lo + hi) / 2;
      if (pushGap(m, phi, T, P) > 0) lo = m;
      else hi = m;
    }
    return (lo + hi) / 2;
  }
  /* The same answer as the search in legAngle, without the search. The gap is rho cos(al + psi) + Rc + hr + wr, so its
     first zero has a closed form; the 40 halvings of a 1° step end in the cell of 2^-40° that holds it. The gap's sign
     at that cell's ends (and at the whole degrees round it) proves that the search ends there too. -1 when it does not. */
  const HALVINGS = 2 ** 40;
  function legCell(start, phi, T, P) {
    const u = P.pinR * Math.sin(phi * DEG) - T.Rc,
      v = P.pinR * Math.cos(phi * DEG) + T.rn,
      c = -(T.Rc + T.hr + T.wr) / Math.sqrt(u * u + v * v);
    if (!(c > -1 && c < 1)) return -1;
    let a = (Math.acos(c) - Math.atan2(v, u)) / DEG;
    if (a < 0) a += 360;
    const deg = Math.floor(a);
    if (!(a > 0 && deg < 179 && start <= deg)) return -1;
    const lo = deg + Math.floor((a - deg) * HALVINGS) / HALVINGS,
      hi = lo + 1 / HALVINGS;
    if (
      pushGap(lo, phi, T, P) > 0 &&
      pushGap(hi, phi, T, P) <= 0 &&
      (lo === deg || pushGap(deg, phi, T, P) > 0) &&
      (hi === deg + 1 || pushGap(deg + 1, phi, T, P) <= 0)
    )
      return (lo + hi) / 2;
    return -1;
  }
  /**
   * How much faster than the disc the leg can turn in a plain bend, at most. With d = phi - al the leg's rate is
   * pinR cos(d) / (pinR cos(d) + rn cos(al) - Rc sin(al)), and sin(d) is limited by the gap being 0.
   * @param {{hr: number, wr: number, rn: number, Rc: number}} T tooling
   * @param {{pinR: number}} P machine profile
   * @returns {number} Infinity when there is no such limit
   */
  function legLead(T, P) {
    const e = Math.hypot(T.rn, T.Rc),
      sd = (e + T.Rc + T.hr + T.wr) / P.pinR,
      q = sd < 1 ? P.pinR * Math.sqrt(1 - sd * sd) : 0;
    return q > e ? 1 / (1 - e / q) : Infinity;
  }
  /**
   * The disc travel (deg) that bends the leg to al (deg, springback included): the inverse of legAngle.
   * @param {number} al leg angle (deg)
   * @param {{hr: number, wr: number, rn: number, Rc: number}} T tooling
   * @param {{pinR: number, pinAng: number}} P machine profile
   * @param {number} [phi0] the pusher's start angle (deg)
   * @returns {number}
   */
  function discFor(al, T, P, phi0 = -P.pinAng) {
    /* the pin's angle phi where its gap to a leg at al is zero; the gap rises with phi over al ± 90° */
    let lo = al - 90,
      hi = al + 90;
    for (let k = 0; k < 60; k++) {
      const m = (lo + hi) / 2;
      if (pushGap(al, m, T, P) > 0) hi = m;
      else lo = m;
    }
    return Math.max(0, (lo + hi) / 2 - phi0);
  }

  /**
   * The disc travel (deg) that centres the fork on a leg at al (deg): both pins equally far from it, as the fork is
   * centred on the straight wire before the bend (0 at al = 0). Where the bend releases to, so neither pin touches the
   * sprung-back leg.
   * @param {number} al leg angle (deg)
   * @param {{rn: number, Rc: number}} T tooling
   * @param {{pinR: number, pinAng: number}} P machine profile
   * @returns {number}
   */
  function forkOn(al, T, P) {
    const a = al * DEG,
      k = (T.rn * Math.sin(a) + T.Rc * Math.cos(a) - T.Rc) / (P.pinR * Math.cos(P.pinAng * DEG));
    return al + Math.asin(Math.max(-1, Math.min(1, k))) / DEG;
  }
  /* wire the fork straddles: from the root to where the wire leaves the circle just outside the pins */
  function forkReach(W, A, T, P) {
    const c = crossAt(W, A, P.pinR + T.hr + 3);
    return Math.max(axisEnd(W), c ? c.lam : lamMax(W));
  }
  /* bend the base wire B by alpha (rad) to side s (+1/-1) with the head at A (deg) */
  function bentW(B, alpha, s, A, T) {
    if (alpha < 1e-9) return B;
    const Rc = T.Rc,
      rn = T.rn,
      ca = Math.cos(A * DEG),
      sa = Math.sin(A * DEG),
      yh1 = ca,
      yh2 = sa,
      zh1 = -sa,
      zh2 = ca;
    const Cx = -rn,
      Cy = s * Rc * yh1,
      Cz = s * Rc * yh2,
      La = Rc * alpha,
      p = [],
      lam = [],
      nA = Math.max(2, Math.ceil(alpha / (8 * DEG)));
    for (let k = 0; k <= nA; k++) {
      const b = (alpha * k) / nA,
        sb = Rc * Math.sin(b),
        cb = -s * Rc * Math.cos(b);
      p.push([Cx + sb, Cy + yh1 * cb, Cz + yh2 * cb]);
      lam.push(Rc * b);
    }
    const E = p[p.length - 1],
      ex = E[0],
      ey = E[1],
      ez = E[2],
      p0x = -rn + La,
      ang = s * alpha,
      cr = Math.cos(ang),
      sr = Math.sin(ang),
      c1 = 1 - cr,
      bp = B.p,
      bl = B.lam;
    for (let i = 0; i < bp.length; i++)
      if (bl[i] > La + 1e-9) {
        const q = bp[i],
          vx = q[0] - p0x,
          vy = q[1],
          vz = q[2],
          d = (zh1 * vy + zh2 * vz) * c1;
        /* cross(zh, v) where zh = [0, zh1, zh2] */
        p.push([
          ex + vx * cr + (zh1 * vz - zh2 * vy) * sr,
          ey + vy * cr + zh2 * vx * sr + zh1 * d,
          ez + vz * cr - zh1 * vx * sr + zh2 * d,
        ]);
        lam.push(bl[i]);
      }
    return wireOf(p, lam);
  }

  /* ---------------- pin lift ---------------- */
  /* v5 head: the arm that carries the disc and pins tilts about an axis parallel to Y through (liftPivotX, liftPivotZ);
     Y is millimetres of travel at the pin centre (x = pinR cos pinAng), linearised as arc length there. Older heads
     lift straight along z (liftPivotX 0). The machine model is drawn with the pins up (Y = lift). */
  /**
   * Distance from the lift pivot to the pin centre, or 0 for a straight lift.
   * @param {{liftPivotX?: number, pinR: number, pinAng: number}} P machine profile
   * @returns {number}
   */
  function liftArm(P) {
    if (!P.liftPivotX) return 0;
    const arm = P.pinR * Math.cos(P.pinAng * DEG) - P.liftPivotX;
    return arm > 1 ? arm : 0;
  }
  /**
   * The arm's pose at lift Y: tilt about +Y through the pivot (c, s: cosine and sine; positive tilts the pins down),
   * then a straight move dz along z.
   * @param {number} Y pin lift (mm)
   * @param {{lift: number, liftPivotX?: number, liftPivotZ?: number, pinR: number, pinAng: number}} P machine profile
   * @returns {{c: number, s: number, px: number, pz: number, dz: number}}
   */
  function liftPose(Y, P) {
    const arm = liftArm(P);
    if (!arm) return { c: 1, s: 0, px: 0, pz: 0, dz: Y - P.lift };
    const b = (P.lift - Y) / arm;
    return { c: Math.cos(b), s: Math.sin(b), px: P.liftPivotX || 0, pz: P.liftPivotZ || 0, dz: 0 };
  }
  /**
   * A point of the arm (lift frame, pins up) in the head frame at pose L.
   * @param {number[]} p
   * @param {{c: number, s: number, px: number, pz: number, dz: number}} L liftPose
   * @returns {number[]}
   */
  function liftToHead(p, L) {
    const x = p[0] - L.px,
      z = p[2] - L.pz;
    return [L.px + x * L.c + z * L.s, p[1], L.pz - x * L.s + z * L.c + L.dz];
  }
  /**
   * A head-frame point in the arm's frame (pins up) at pose L: the inverse of liftToHead.
   * @param {number[]} p
   * @param {{c: number, s: number, px: number, pz: number, dz: number}} L liftPose
   * @returns {number[]}
   */
  function headToLift(p, L) {
    const x = p[0] - L.px,
      z = p[2] - L.dz - L.pz;
    return [L.px + x * L.c - z * L.s, p[1], L.pz + x * L.s + z * L.c];
  }

  const API = {
    axisEnd,
    bentW,
    crossAt,
    discFor,
    feedW,
    forkAngle,
    forkOn,
    forkReach,
    headToLift,
    lamMax,
    legAngle,
    legLead,
    liftArm,
    liftPose,
    liftToHead,
    pusherAlign,
    pusherCross,
    pusherHold,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.WBSimKinematics = API;
})(typeof window !== 'undefined' ? window : globalThis);
