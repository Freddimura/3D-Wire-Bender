/* Wire Bender planner (sim.js), part: the distance from the wire to the machine at one moment of a move: the closest
   place, and how far the move can go on before anything may touch. This walk over the whole wire and every machine shape
   is the reference: the quicker checks (sim-track.js, sim-clear.js) answer the same questions from less work, and have to
   agree with it to the last digit.
   It runs many thousand times per plan, so nothing in here allocates: points and shapes are numbers side by side in
   arrays, and what one call works with is kept in RUN.
   No DOM; also runs in Node and in the planning worker. */
(function (root) {
  'use strict';
  const load = typeof require !== 'undefined' ? require : null;
  const { DEG } = root.WBSimVector || load('./sim-vector.js');
  const { headToLift, liftPose } = root.WBSimKinematics || load('./sim-kinematics.js');
  const { DIE, PIN, DISC, LIFT, HEAD, FIXED, flatModel } =
    root.WBSimShapes || load('./sim-shapes.js');

  /* ---------------- what one call works with ---------------- */
  const PIECE = 8 /* wire segments are looked at this many at a time */,
    CAP = 40 /* mm: farther away than this, the distance to a shape's box is close enough */,
    CAPACITY = 1 << 16; /* wire points, at most */
  /* the wire's points in the world and as the head, the pin lift's arm and the disc see them: x, y, z side by side */
  const WORLD = new Float64Array(3 * CAPACITY),
    INHEAD = new Float64Array(3 * CAPACITY),
    INLIFT = new Float64Array(3 * CAPACITY),
    INDISC = new Float64Array(3 * CAPACITY);
  /* of each point: its place along the wire (from the nozzle), its distance from the machine's zero and from the head's
     axis */
  const LAM = new Float64Array(CAPACITY),
    RAD = new Float64Array(CAPACITY),
    OFF = new Float64Array(CAPACITY);
  /* of each wire segment: whether it counts at all */
  const SKIP = new Uint8Array(CAPACITY),
    IN_NOZZLE = 1 /* no */,
    ON_AXIS = 2; /* only against the pins */
  /* the machine's sub-clusters near the piece of wire being looked at, and the cluster of each */
  const NEARK = new Int32Array(1 << 14),
    NEARC = new Int32Array(1 << 14);
  /* Fields that hold fractions start with one: V8 then keeps them as plain numbers from the start. */
  const RUN = {
    /* the settings of the call */
    n: 0 /* wire points */,
    wr: 0.5 /* the wire's radius */,
    mg: 0.5 /* the margin */,
    reach: 0.5 /* from this clearance on the steps get shorter than the clearance */,
    quick: false,
    moving: false /* the speeds of a move are known: work out dt */,
    rx: 0.5 /* how far the head turns during the move (rad) */,
    usesR: false /* the wire's speed depends on the place, else it is wConst */,
    wConst: 0.5,
    dieZone: 0.5 /* up to this place the wire may touch the die */,
    forkEnd: 0.5 /* up to this place it stands between the raised pins, on purpose (-Infinity while they are down) */,
    bending: false,
    placed: 0 /* frames the wire's points are worked out in */,
    disc: false /* the shapes being looked at are on the disc */,
    recStat: false /* they stand still during the move: keep their closest for its next moments */,
    /* the closest so far: distance from the centre line, shape, wire segment and place on it (0 to 1) */
    best: 0.5,
    shape: -1,
    seg: -1,
    t: 0.5,
    /* the time until anything may touch, and what limits it (by the rule for a pin?) */
    dt: 0.5,
    dtSeg: -1,
    dtShape: -1,
    dtPin: false,
    /* farther than this can't change the closest any more */
    bound: 0.5,
    /* the closest of the parts that stand still */
    stillBest: 0.5,
    stillShape: -1,
    stillSeg: -1,
    stillT: 0.5,
    /* the wire segment being checked: its speed, its distance from the head's axis */
    vw: 0.5,
    rq: 0.5,
    /* the last exact distance, and where on the wire segment (0 to 1) */
    d: 0.5,
    at: 0.5,
  };
  /* the box around the piece of wire being looked at, and the same as middle and half size */
  const BOX = { x0: 0.5, y0: 0.5, z0: 0.5, x1: 0.5, y1: 0.5, z1: 0.5 },
    MID = { x: 0.5, y: 0.5, z: 0.5, hx: 0.5, hy: 0.5, hz: 0.5 };

  /* ---------------- exact distances ---------------- */
  /* the wire segment: a point and the way to the other end */
  const SEG = { ax: 0.5, ay: 0.5, az: 0.5, dx: 0.5, dy: 0.5, dz: 0.5 };
  function putSegment(q, i) {
    const j = 3 * i,
      ax = q[j],
      ay = q[j + 1],
      az = q[j + 2];
    SEG.ax = ax;
    SEG.ay = ay;
    SEG.az = az;
    SEG.dx = q[j + 3] - ax;
    SEG.dy = q[j + 4] - ay;
    SEG.dz = q[j + 5] - az;
  }
  /* ---- to a box (b[o..o+5]): the squared distance is piecewise quadratic between the crossings of its faces ---- */
  function pointBoxSq(x, y, z, b, o) {
    const dx = x < b[o] ? b[o] - x : x > b[o + 3] ? x - b[o + 3] : 0,
      dy = y < b[o + 1] ? b[o + 1] - y : y > b[o + 4] ? y - b[o + 4] : 0,
      dz = z < b[o + 2] ? b[o + 2] - z : z > b[o + 5] ? z - b[o + 5] : 0;
    return dx * dx + dy * dy + dz * dz;
  }
  /* the part of the segment that is inside the faces looked at so far; false: none */
  const SLAB = { t0: 0.5, t1: 0.5 };
  function clip(a, d, lo, hi) {
    if (d === 0) return a >= lo && a <= hi;
    const u = (lo - a) / d,
      v = (hi - a) / d,
      tLo = u < v ? u : v,
      tHi = u < v ? v : u;
    if (tLo > SLAB.t0) SLAB.t0 = tLo;
    if (tHi < SLAB.t1) SLAB.t1 = tHi;
    return SLAB.t0 <= SLAB.t1;
  }
  /* the crossings, sorted, with both ends */
  const CROSS = new Float64Array(8);
  function addCrossings(a, d, lo, hi, n) {
    if (d === 0) return n;
    const t0 = (lo - a) / d,
      t1 = (hi - a) / d;
    if (t0 > 0 && t0 < 1) CROSS[n++] = t0;
    if (t1 > 0 && t1 < 1) CROSS[n++] = t1;
    return n;
  }
  function sortCrossings(n) {
    for (let i = 1; i < n; i++) {
      const v = CROSS[i];
      let j = i - 1;
      while (j >= 0 && CROSS[j] > v) {
        CROSS[j + 1] = CROSS[j];
        j--;
      }
      CROSS[j + 1] = v;
    }
  }
  /* where between two crossings the segment is closest */
  function bestBetween(tA, tB, b, o) {
    const { ax, ay, az, dx, dy, dz } = SEG,
      tm = 0.5 * (tA + tB),
      mx = ax + dx * tm,
      my = ay + dy * tm,
      mz = az + dz * tm;
    let A = 0,
      B = 0;
    if (mx < b[o] || mx > b[o + 3]) {
      A += dx * dx;
      B += dx * (ax - (mx < b[o] ? b[o] : b[o + 3]));
    }
    if (my < b[o + 1] || my > b[o + 4]) {
      A += dy * dy;
      B += dy * (ay - (my < b[o + 1] ? b[o + 1] : b[o + 4]));
    }
    if (mz < b[o + 2] || mz > b[o + 5]) {
      A += dz * dz;
      B += dz * (az - (mz < b[o + 2] ? b[o + 2] : b[o + 5]));
    }
    const t = A > 0 ? -B / A : tA;
    return t < tA ? tA : t > tB ? tB : t;
  }
  function segBox(b, o) {
    const { ax, ay, az, dx, dy, dz } = SEG;
    SLAB.t0 = 0;
    SLAB.t1 = 1;
    if (
      clip(ax, dx, b[o], b[o + 3]) &&
      clip(ay, dy, b[o + 1], b[o + 4]) &&
      clip(az, dz, b[o + 2], b[o + 5])
    ) {
      RUN.at = SLAB.t0;
      RUN.d = 0;
      return;
    }
    let best = pointBoxSq(ax, ay, az, b, o),
      at = 0;
    const end = pointBoxSq(ax + dx, ay + dy, az + dz, b, o);
    if (end < best) {
      best = end;
      at = 1;
    }
    CROSS[0] = 0;
    CROSS[1] = 1;
    let n = 2;
    n = addCrossings(ax, dx, b[o], b[o + 3], n);
    n = addCrossings(ay, dy, b[o + 1], b[o + 4], n);
    n = addCrossings(az, dz, b[o + 2], b[o + 5], n);
    if (n > 2) sortCrossings(n);
    for (let k = 0; k < n - 1; k++) {
      const tA = CROSS[k],
        tB = CROSS[k + 1];
      if (tB <= tA) continue;
      const t = bestBetween(tA, tB, b, o),
        sq = pointBoxSq(ax + dx * t, ay + dy * t, az + dz * t, b, o);
      if (sq < best) {
        best = sq;
        at = t;
      }
    }
    RUN.at = at;
    RUN.d = Math.sqrt(best);
  }
  /* ---- to a cylinder: u along its axis, v and w across it ---- */
  const CYL = { u: 0.5, du: 0.5, v: 0.5, dv: 0.5, w: 0.5, dw: 0.5, r: 0.5, lo: 0.5, hi: 0.5 };
  /* the distance at one place on the segment */
  function cylAt(t) {
    const u = CYL.u + CYL.du * t,
      v = CYL.v + CYL.dv * t,
      w = CYL.w + CYL.dw * t,
      rad = Math.sqrt(v * v + w * w) - CYL.r,
      a = u < CYL.lo ? CYL.lo - u : u > CYL.hi ? u - CYL.hi : 0;
    RUN.at = t;
    RUN.d = Math.sqrt((rad > 0 ? rad * rad : 0) + a * a);
  }
  /* Newton steps to the closest place between lo and hi, where the segment stays on one side of the end face at cap */
  function edgeSearch(lo, hi, cap, tol) {
    const { r, u: u0, du, v: v0, dv, w: w0, dw } = CYL,
      r2 = r * r,
      dv2 = dv * dv + dw * dw,
      du2 = du * du;
    let u = u0 + du * lo,
      v = v0 + dv * lo,
      w = w0 + dw * lo,
      rho2 = v * v + w * w;
    const gLo = (rho2 > r2 ? (1 - r / Math.sqrt(rho2)) * (v * dv + w * dw) : 0) + (u - cap) * du;
    if (gLo >= 0) return cylAt(lo);
    u = u0 + du * hi;
    v = v0 + dv * hi;
    w = w0 + dw * hi;
    rho2 = v * v + w * w;
    const gHi = (rho2 > r2 ? (1 - r / Math.sqrt(rho2)) * (v * dv + w * dw) : 0) + (u - cap) * du;
    if (gHi <= 0) return cylAt(hi);
    let t = lo + ((hi - lo) * -gLo) / (gHi - gLo);
    for (let k = 0; k < 20 && hi - lo > tol; k++) {
      u = u0 + du * t;
      v = v0 + dv * t;
      w = w0 + dw * t;
      rho2 = v * v + w * w;
      let g, gp;
      if (rho2 > r2) {
        const inv = 1 / Math.sqrt(rho2),
          f = 1 - r * inv,
          vd = v * dv + w * dw;
        g = f * vd + (u - cap) * du;
        gp = f * dv2 + r * inv * inv * inv * vd * vd + du2;
      } else {
        g = (u - cap) * du;
        gp = du2;
      }
      if (g < 0) lo = t;
      else hi = t;
      if (Math.abs(g) < 1e-12) break;
      const tNext = gp > 1e-18 ? t - g / gp : 0.5 * (lo + hi);
      t = tNext > lo && tNext < hi ? tNext : 0.5 * (lo + hi);
    }
    cylAt(t);
  }
  /* the segment is closest to the axis at tRad, beyond an end of the cylinder */
  function beyondEnd(tRad, uRad) {
    const { u, du, lo: qlo, hi: qhi, r } = CYL;
    if (Math.abs(du) < 1e-15) return cylAt(tRad);
    const cap = uRad < qlo ? qlo : qhi,
      c0 = (qlo - u) / du,
      c1 = (qhi - u) / du,
      tu0 = Math.max(0, c0 < c1 ? c0 : c1),
      tu1 = Math.min(1, c0 < c1 ? c1 : c0),
      tAx =
        tu0 <= tu1 ? (tRad < tu0 ? tu0 : tu1) : Math.abs(u - cap) <= Math.abs(u + du - cap) ? 0 : 1,
      rv = CYL.v + CYL.dv * tAx,
      rw = CYL.w + CYL.dw * tAx;
    if (rv * rv + rw * rw <= r * r) {
      RUN.at = tAx;
      RUN.d = tu0 <= tu1 ? 0 : Math.abs(u + du * tAx - cap);
      return;
    }
    const lo = tRad < tAx ? tRad : tAx,
      hi = tRad < tAx ? tAx : tRad,
      L = Math.sqrt(SEG.dx * SEG.dx + SEG.dy * SEG.dy + SEG.dz * SEG.dz),
      tol = L > 1e-9 ? Math.max(1e-7, 0.004 / L) : 1;
    edgeSearch(lo, hi, cap, tol);
  }
  /* c[o..o+4]: the centre across the axis (2), the radius, the low and the high end */
  function segCyl(axis, c, o) {
    const S = SEG,
      u0 = axis === 0 ? S.ax : axis === 1 ? S.ay : S.az,
      du = axis === 0 ? S.dx : axis === 1 ? S.dy : S.dz,
      v0 = (axis === 0 ? S.ay : S.ax) - c[o],
      dv = axis === 0 ? S.dy : S.dx,
      w0 = (axis === 2 ? S.ay : S.az) - c[o + 1],
      dw = axis === 2 ? S.dy : S.dz,
      dv2 = dv * dv + dw * dw;
    let tRad = dv2 > 1e-18 ? -(v0 * dv + w0 * dw) / dv2 : 0;
    if (tRad < 0) tRad = 0;
    else if (tRad > 1) tRad = 1;
    const uRad = u0 + du * tRad;
    if (uRad >= c[o + 3] && uRad <= c[o + 4]) {
      const rv = v0 + dv * tRad,
        rw = w0 + dw * tRad,
        rad = Math.sqrt(rv * rv + rw * rw) - c[o + 2];
      RUN.at = tRad;
      RUN.d = rad > 0 ? rad : 0;
      return;
    }
    CYL.u = u0;
    CYL.du = du;
    CYL.v = v0;
    CYL.dv = dv;
    CYL.w = w0;
    CYL.dw = dw;
    CYL.r = c[o + 2];
    CYL.lo = c[o + 3];
    CYL.hi = c[o + 4];
    beyondEnd(tRad, uRad);
  }
  /**
   * The distance from wire segment i to shape s, into RUN.d (from the centre line) and RUN.at (where on the segment).
   * @param {Float64Array} q the wire's points in the shape's frame
   * @param {number} i
   * @param {any} F the machine (flatModel)
   * @param {number} s
   */
  function exact(q, i, F, s) {
    putSegment(q, i);
    if (F.sAxis[s] >= 0) segCyl(F.sAxis[s], F.sCyl, 5 * s);
    else segBox(F.sBox, 6 * s);
  }
  /** The same to any box, b[o] to b[o + 5]. */
  function exactBox(q, i, b, o) {
    putSegment(q, i);
    segBox(b, o);
  }
  /** The same to any cylinder along an axis (0 to 2): centre across it, radius, ends in c[o] to c[o + 4]. */
  function exactCyl(q, i, axis, c, o) {
    putSegment(q, i);
    segCyl(axis, c, o);
  }

  /* ---------------- frames ---------------- */
  /**
   * One point of the world as a group of the machine sees it (for drawings; the walk below does the whole wire at once).
   * @param {number[]} p
   * @param {string} g 'head', 'lift', 'disc' or 'fixed'
   * @param {any} S the machine's state
   * @param {any} P machine profile
   * @returns {number[]}
   */
  function toGroup(p, g, S, P) {
    if (g === 'fixed') return p;
    const ca = Math.cos(S.A * DEG),
      sa = Math.sin(S.A * DEG),
      h = [p[0], p[1] * ca + p[2] * sa, -p[1] * sa + p[2] * ca];
    if (g === 'head') return h;
    const l = headToLift(h, liftPose(S.Y, P));
    if (g === 'lift') return l;
    const cz = Math.cos(S.Z * DEG),
      sz = Math.sin(S.Z * DEG);
    return [l[0] * cz + l[1] * sz, -l[0] * sz + l[1] * cz, l[2]];
  }
  function toHead(n, A) {
    const p = WORLD,
      h = INHEAD,
      ca = Math.cos(A * DEG),
      sa = Math.sin(A * DEG);
    for (let j = 0, e = 3 * n; j < e; j += 3) {
      const y = p[j + 1],
        z = p[j + 2];
      h[j] = p[j];
      h[j + 1] = y * ca + z * sa;
      h[j + 2] = -y * sa + z * ca;
    }
  }
  /* headToLift (sim-kinematics.js) for every point */
  function toLift(n, Y, P) {
    const h = INHEAD,
      l = INLIFT,
      { c, s, px, pz, dz } = liftPose(Y, P),
      from = pz + dz;
    for (let j = 0, e = 3 * n; j < e; j += 3) {
      const x = h[j] - px,
        z = h[j + 2] - from;
      l[j] = px + x * c - z * s;
      l[j + 1] = h[j + 1];
      l[j + 2] = pz + x * s + z * c;
    }
  }
  function toDisc(n, Z) {
    const l = INLIFT,
      d = INDISC,
      cz = Math.cos(Z * DEG),
      sz = Math.sin(Z * DEG);
    for (let j = 0, e = 3 * n; j < e; j += 3) {
      const x = l[j],
        y = l[j + 1];
      d[j] = x * cz + y * sz;
      d[j + 1] = -x * sz + y * cz;
      d[j + 2] = l[j + 2];
    }
  }
  /* the wire as group gi sees it. Each frame builds on the one before; RUN.placed says how many are done. */
  function wireIn(gi, S, P) {
    if (gi === FIXED) return WORLD;
    if (RUN.placed < 1) {
      toHead(RUN.n, S.A);
      RUN.placed = 1;
    }
    if (gi === HEAD) return INHEAD;
    if (RUN.placed < 2) {
      toLift(RUN.n, S.Y, P);
      RUN.placed = 2;
    }
    if (gi === LIFT) return INLIFT;
    toDisc(RUN.n, S.Z);
    return INDISC;
  }

  /* ---------------- step sizes ---------------- */
  /** How far things may move toward each other at clearance c before the next look (mm). */
  function allowFor(c) {
    if (RUN.quick) return c > 0.2 ? c - 0.1 : c > 0 ? Math.max(0.5 * c, 0.1) : 1;
    const mg = RUN.mg;
    return c > mg ? Math.max(Math.min(0.5 * c, c - mg), 0.1) : c > 0 ? Math.max(0.5 * c, 0.1) : 1;
  }
  /** A part's speed toward the wire, at most: when the head turns, both turn about its axis, and a part close to a piece
   *  of wire near the axis (offAxis) can't come at it with its full speed (base). */
  function pairV(base, offAxis, c) {
    const rx = RUN.rx;
    return rx && base > 0
      ? Math.min(base, (rx * offAxis * (offAxis + Math.max(c, 0))) / Math.max(0.7 * c, 0.05))
      : base;
  }
  /* can a part this far away (gap, to the wire's centre line) not touch before RUN.dt? */
  function tooSlow(base, gap, vw, offAxis) {
    const c = gap - RUN.wr,
      v = vw + pairV(base, offAxis, c);
    return v <= 0 || allowFor(c) / v >= RUN.dt;
  }

  /* ---------------- speeds of the machine's parts ---------------- */
  /* worked out when first asked for, and kept as long as the move is the same */
  function useSpeeds(F, vel) {
    if (F.vel === vel) return;
    F.vel = vel;
    F.gV.fill(NaN);
    F.cV.fill(NaN);
    F.kV.fill(NaN);
    F.sV.fill(NaN);
  }
  function shapeSpeed(F, s) {
    const v = F.sV[s];
    return v === v ? v : (F.sV[s] = F.vel.p(F.shapes[s]));
  }
  function kidSpeed(F, k) {
    const v = F.kV[k];
    return v === v ? v : (F.kV[k] = F.vel.p(F.kids[k]));
  }
  function clusterSpeed(F, c) {
    const v = F.cV[c];
    return v === v ? v : (F.cV[c] = F.vel.p(F.clusters[c]));
  }
  function groupSpeed(F, G) {
    if (!F.vel) return 0;
    let v = F.gV[G.gi];
    if (v !== v) {
      v = -Infinity;
      for (let c = G.c0; c < G.c1; c++) v = Math.max(v, clusterSpeed(F, c));
      F.gV[G.gi] = v;
    }
    return v;
  }

  /* ---------------- the piece of wire ---------------- */
  const exempt = (i) => SKIP[i] === IN_NOZZLE || (SKIP[i] === ON_AXIS && !RUN.disc);
  /* the box around the wire segments from to to - 1 that count, into BOX and MID; false: none does */
  function pieceBox(q, from, to) {
    let any = false,
      joined = false,
      lx = Infinity,
      ly = Infinity,
      lz = Infinity,
      hx = -Infinity,
      hy = -Infinity,
      hz = -Infinity;
    for (let i = from; i < to; i++) {
      if (exempt(i)) {
        joined = false;
        continue;
      }
      any = true;
      for (let j = joined ? 3 * i + 3 : 3 * i, end = 3 * i + 6; j < end; j += 3) {
        const x = q[j],
          y = q[j + 1],
          z = q[j + 2];
        if (x < lx) lx = x;
        if (x > hx) hx = x;
        if (y < ly) ly = y;
        if (y > hy) hy = y;
        if (z < lz) lz = z;
        if (z > hz) hz = z;
      }
      joined = true;
    }
    if (!any) return false;
    BOX.x0 = lx;
    BOX.y0 = ly;
    BOX.z0 = lz;
    BOX.x1 = hx;
    BOX.y1 = hy;
    BOX.z1 = hz;
    MID.x = (lx + hx) / 2;
    MID.y = (ly + hy) / 2;
    MID.z = (lz + hz) / 2;
    MID.hx = (hx - lx) / 2;
    MID.hy = (hy - ly) / 2;
    MID.hz = (hz - lz) / 2;
    return true;
  }
  function segmentBox(q, i) {
    const j = 3 * i,
      ax = q[j],
      ay = q[j + 1],
      az = q[j + 2],
      bx = q[j + 3],
      by = q[j + 4],
      bz = q[j + 5];
    BOX.x0 = ax < bx ? ax : bx;
    BOX.y0 = ay < by ? ay : by;
    BOX.z0 = az < bz ? az : bz;
    BOX.x1 = ax > bx ? ax : bx;
    BOX.y1 = ay > by ? ay : by;
    BOX.z1 = az > bz ? az : bz;
  }
  /* the squared distance between BOX and the box b[o..o+5] */
  function gapSq(b, o) {
    const B = BOX,
      gx = b[o] > B.x1 ? b[o] - B.x1 : B.x0 > b[o + 3] ? B.x0 - b[o + 3] : 0,
      gy = b[o + 1] > B.y1 ? b[o + 1] - B.y1 : B.y0 > b[o + 4] ? B.y0 - b[o + 4] : 0,
      gz = b[o + 2] > B.z1 ? b[o + 2] - B.z1 : B.z0 > b[o + 5] ? B.z0 - b[o + 5] : 0;
    return gx * gx + gy * gy + gz * gz;
  }
  function groupGap(G) {
    const B = BOX,
      gx = G.x0 > B.x1 ? G.x0 - B.x1 : B.x0 > G.x1 ? B.x0 - G.x1 : 0,
      gy = G.y0 > B.y1 ? G.y0 - B.y1 : B.y0 > G.y1 ? B.y0 - G.y1 : 0,
      gz = G.z0 > B.z1 ? G.z0 - B.z1 : B.z0 > G.z1 ? B.z0 - G.z1 : 0;
    return Math.sqrt(gx * gx + gy * gy + gz * gz);
  }
  function largest(a, from, to) {
    let m = 0;
    for (let i = from; i <= to; i++) if (a[i] > m) m = a[i];
    return m;
  }

  /* ---------------- the machine parts near it ---------------- */
  const ROUNDING = 1e-7; // mm: more than the squared tests below can be off
  /* farther than anything at speed v (wire and part together) can cover before RUN.dt, to the wire's centre line */
  function covers(v) {
    const a = v * RUN.dt,
      { wr, reach } = RUN;
    return v > 0 ? wr + (a > reach ? 2 * a : a + reach) : 0;
  }
  function farCluster(F, c, vw, offAxis) {
    const gap = Math.sqrt(gapSq(F.cBox, 6 * c));
    return gap >= RUN.bound && (!RUN.moving || tooSlow(clusterSpeed(F, c), gap, vw, offAxis));
  }
  function farKid(F, k, vw) {
    const { kMid } = F,
      o = 6 * k,
      M = MID,
      x = Math.abs(kMid[o] - M.x) - kMid[o + 3] - M.hx,
      y = Math.abs(kMid[o + 1] - M.y) - kMid[o + 4] - M.hy,
      z = Math.abs(kMid[o + 2] - M.z) - kMid[o + 5] - M.hz,
      gx = x > 0 ? x : 0,
      gy = y > 0 ? y : 0,
      gz = z > 0 ? z : 0,
      far = covers(RUN.moving ? vw + kidSpeed(F, k) : vw),
      lim = (far < RUN.bound ? RUN.bound : far) + ROUNDING;
    return gx * gx + gy * gy + gz * gz >= lim * lim;
  }
  /* the sub-clusters near the piece of wire in BOX into NEARK, their cluster into NEARC; returns how many */
  function nearKids(F, G, vw, offAxis) {
    const { cKid } = F;
    let count = 0;
    for (let c = G.c0; c < G.c1; c++) {
      if (farCluster(F, c, vw, offAxis)) continue;
      const first = cKid[c],
        end = cKid[c + 1],
        /* a cluster without sub-clusters was just tested; while the head turns, speeds depend on the wire segment */
        all = end - first === 1 || RUN.rx !== 0;
      for (let k = first; k < end; k++) {
        if (!all && farKid(F, k, vw)) continue;
        NEARK[count] = k;
        NEARC[count++] = c;
      }
    }
    return count;
  }

  /* ---------------- wire segment against shapes ---------------- */
  function limit(time, i, s, pin) {
    RUN.dt = time;
    RUN.dtSeg = i;
    RUN.dtShape = s;
    RUN.dtPin = pin;
  }
  /* shape s is at distance d from place t of wire segment i: keep it when it is the closest */
  function take(d, s, i, t) {
    if (RUN.recStat && d < RUN.stillBest) {
      RUN.stillBest = d;
      RUN.stillShape = s;
      RUN.stillSeg = i;
      RUN.stillT = t;
      RUN.bound = d;
    }
    if (d < RUN.best) keepBest(d, s, i, t);
  }
  function keepBest(d, s, i, t) {
    RUN.best = d;
    RUN.shape = s;
    RUN.seg = i;
    RUN.t = t;
    if (!RUN.recStat) RUN.bound = d;
  }
  /* wire segment i and a shape whose box is lb away and that moves at base */
  function meet(q, i, F, s, lb, base) {
    let d = lb,
      t = 0.5;
    if (lb <= CAP) {
      exact(q, i, F, s);
      d = RUN.d;
      t = RUN.at;
    }
    if (RUN.moving) {
      const { wr, vw, rq, rx } = RUN,
        v = vw + pairV(base, rq, lb - wr);
      if (v > 0) {
        const time = allowFor(d - wr) / (rx ? vw + pairV(base, rq, d - wr) : v);
        if (time < RUN.dt) limit(time, i, s, false);
      }
    }
    take(d, s, i, t);
  }
  /* is a shape too far to matter? Its box is the square root of lb2 away from the wire segment, it moves at base */
  function outOfReach(lb2, base) {
    const { bound, vw, rx, dt, wr, reach } = RUN;
    if (lb2 < bound * bound) return false;
    const v = vw + base;
    if (v <= 0) return true;
    if (!rx) {
      const a = v * dt,
        lim = wr + Math.max(2 * a, a + reach);
      if (lb2 >= lim * lim) return true;
    }
    return tooSlow(base, Math.sqrt(lb2), vw, RUN.rq);
  }
  /* the shapes of sub-cluster k, none of which the wire may touch */
  function plainShapes(q, i, F, k) {
    const end = F.kShape[k + 1];
    for (let s = F.kShape[k]; s < end; s++) {
      const lb2 = gapSq(F.sBox, 6 * s),
        base = RUN.moving ? shapeSpeed(F, s) : 0;
      if (!outOfReach(lb2, base)) meet(q, i, F, s, Math.sqrt(lb2), base);
    }
  }
  /* shapes with the die or a pin among them, without those the wire touches by design */
  function toolShapes(q, i, F, k) {
    const lam = LAM[i] < LAM[i + 1] ? LAM[i] : LAM[i + 1],
      onAxis = SKIP[i] === ON_AXIS,
      nearDie = lam <= RUN.dieZone,
      inFork = lam < RUN.forkEnd,
      end = F.kShape[k + 1];
    for (let s = F.kShape[k]; s < end; s++) {
      const flag = F.sFlag[s],
        pin = (flag & PIN) !== 0;
      if (nearDie && flag & DIE) continue;
      const lb2 = gapSq(F.sBox, 6 * s),
        base = RUN.moving ? shapeSpeed(F, s) : 0;
      if (onAxis || (inFork && pin)) {
        if (onAxis ? pin : !RUN.bending) pinBeside(q, i, F, s, Math.sqrt(lb2), base);
      } else if (!outOfReach(lb2, base)) meet(q, i, F, s, Math.sqrt(lb2), base);
    }
  }
  /* A pin beside wire that stands in the fork, or beside the straight wire: it touches by design, so it only counts when
     it cuts more than 0.1 mm into it. */
  function pinBeside(q, i, F, s, lb, base) {
    const { wr } = RUN,
      { vel } = F,
      near = lb - wr + 0.1;
    let d = -1,
      time = Infinity;
    if (vel) {
      const v =
        SKIP[i] === ON_AXIS
          ? pinSpeedOnAxis(vel, F.shapes[s], base)
          : RUN.vw + pairV(base, RUN.rq, lb - wr);
      if (v > 0) {
        if (near < CAP) {
          exact(q, i, F, s);
          d = RUN.d;
          const gap = Math.max(d - wr + 0.1, 0);
          time = Math.max(Math.min(0.25 * gap, gap), Math.min(0.25, wr * 0.5)) / v;
        } else {
          time = Math.max(0.25 * near, Math.min(0.25, wr * 0.5)) / v;
        }
      }
    }
    if (near <= 0) {
      if (d < 0) {
        exact(q, i, F, s);
        d = RUN.d;
      }
      if (d - wr < -0.1 && d < RUN.best) keepBest(d, s, i, RUN.at);
    }
    if (time < RUN.dt) limit(time, i, s, true);
  }
  /* wire on the feed axis stays where it is when the head turns: a pin beside it doesn't come closer */
  const pinSpeedOnAxis = (vel, pin, base) => (vel.pAx ? vel.pAx(pin) : vel.rx ? 0 : base);

  /* ---------------- the walk ---------------- */
  function wireSpeed(i, vel) {
    if (!vel) return 0;
    if (!RUN.usesR) return RUN.wConst;
    return vel.w(
      LAM[i] > LAM[i + 1] ? LAM[i] : LAM[i + 1],
      RAD[i] > RAD[i + 1] ? RAD[i] : RAD[i + 1],
    );
  }
  /* the wire segment in BOX is too far from this cluster (its box is b[o..o+5], it moves at v) */
  function skips(b, o, v) {
    const gap = Math.sqrt(gapSq(b, o));
    return gap >= RUN.bound && (!RUN.moving || tooSlow(v, gap, RUN.vw, RUN.rq));
  }
  /* wire segment i against the sub-clusters NEARK[0..count-1] */
  function checkSegment(q, i, F, count) {
    const { moving } = RUN;
    RUN.vw = wireSpeed(i, F.vel);
    RUN.rq = RUN.rx ? (OFF[i] > OFF[i + 1] ? OFF[i] : OFF[i + 1]) : 0;
    segmentBox(q, i);
    let last = -1,
      skip = false;
    for (let e = 0; e < count; e++) {
      const k = NEARK[e],
        c = NEARC[e];
      if (c !== last) {
        last = c;
        skip = F.cMulti[c] === 1 && skips(F.cBox, 6 * c, moving ? clusterSpeed(F, c) : 0);
      }
      if (skip || (F.kOwn[k] === 1 && skips(F.kBox, 6 * k, moving ? kidSpeed(F, k) : 0))) continue;
      if (!F.kPlain[k]) toolShapes(q, i, F, k);
      else if (SKIP[i] !== ON_AXIS) plainShapes(q, i, F, k);
    }
  }
  /* the whole wire against one group, PIECE segments at a time */
  function checkGroup(q, F, G) {
    const { n, moving } = RUN,
      { vel } = F,
      speed = groupSpeed(F, G);
    for (let from = 0; from < n - 1; from += PIECE) {
      const to = Math.min(n - 1, from + PIECE);
      if (!pieceBox(q, from, to)) continue;
      const offAxis = RUN.rx ? largest(OFF, from, to) : 0,
        vw = RUN.usesR ? vel.w(LAM[to], largest(RAD, from, to)) : RUN.wConst,
        gap = groupGap(G);
      if (gap >= RUN.bound && (!moving || tooSlow(speed, gap, vw, offAxis))) continue;
      const count = nearKids(F, G, vw, offAxis);
      for (let i = from; count && i < to; i++) if (!exempt(i)) checkSegment(q, i, F, count);
    }
  }

  /* ---------------- one moment ---------------- */
  /* the wire's points into WORLD and LAM, with which of its segments count */
  function loadWire(W, T) {
    const { p: pts, lam } = W,
      n = pts.length;
    if (n > CAPACITY)
      throw new Error(`The wire has ${n} points; the collision check takes ${CAPACITY} at most.`);
    for (let i = 0, j = 0; i < n; i++, j += 3) {
      const p = pts[i];
      WORLD[j] = p[0];
      WORLD[j + 1] = p[1];
      WORLD[j + 2] = p[2];
      LAM[i] = lam[i];
    }
    const nozzle = T.rn + 0.5;
    for (let i = 0, j = 0; i < n - 1; i++, j += 3)
      SKIP[i] =
        LAM[i + 1] <= nozzle && LAM[i] <= nozzle
          ? IN_NOZZLE
          : besideAxis(j) && besideAxis(j + 3)
            ? ON_AXIS
            : 0;
    if (RUN.usesR)
      for (let i = 0, j = 0; i < n; i++, j += 3)
        RAD[i] = Math.sqrt(
          WORLD[j] * WORLD[j] + WORLD[j + 1] * WORLD[j + 1] + WORLD[j + 2] * WORLD[j + 2],
        );
    if (RUN.rx)
      for (let i = 0, j = 0; i < n; i++, j += 3)
        OFF[i] = Math.sqrt(WORLD[j + 1] * WORLD[j + 1] + WORLD[j + 2] * WORLD[j + 2]);
    RUN.n = n;
    RUN.placed = 0;
  }
  const besideAxis = (j) => Math.abs(WORLD[j + 1]) < 1e-7 && Math.abs(WORLD[j + 2]) < 1e-7;
  /* RUN for a move with these speeds (null: standing still) */
  function useMove(ctx, vel) {
    const R = RUN;
    R.quick = !!ctx.quick;
    R.wr = ctx.T.wr;
    R.mg = ctx.P.margin;
    R.reach = R.quick ? 0.1 : R.mg;
    R.moving = !!vel;
    R.rx = (vel && vel.rx) || 0;
    R.usesR = !!(vel && vel.usesR);
    R.wConst = vel && !R.usesR ? vel.w(0, 0) : 0;
  }
  /* RUN for the machine's state S: what the wire may touch by design */
  function useState(S, T) {
    RUN.dieZone = S.arcEnd != null ? S.arcEnd + T.rn + T.bushOD / 2 + 2 : T.rn + 1;
    RUN.forkEnd = S.Y > 0.01 ? S.forkLen - 1e-6 : -Infinity;
    RUN.bending = !!S.bend && !S.bend.pins;
    loadWire(S.W, T);
  }
  /* RUN before the first shape (known: the closest of the parts that stand still, when an earlier moment found it) */
  function startFrom(known) {
    const R = RUN;
    R.dt = Infinity;
    R.dtSeg = -1;
    R.dtShape = -1;
    R.stillBest = Infinity;
    R.stillShape = -1;
    R.stillSeg = -1;
    R.stillT = 0;
    R.best = known ? known.best : Infinity;
    R.shape = known ? known.shape : -1;
    R.seg = known ? known.seg : -1;
    R.t = known ? known.t : 0;
  }
  /**
   * @typedef {object} Still the closest of the parts that stand still during a move, found at its first moment
   * @property {number} mask their groups (1 disc, 2 lift, 4 head, 8 fixed)
   * @property {boolean} ready
   * @property {number} best
   * @property {number} [shape]
   * @property {number} seg
   * @property {number} t
   */
  /**
   * The whole wire against every machine shape at one moment. The closest place and the time until anything may touch are
   * in RUN afterwards.
   * @param {any} S the machine's state then, with the wire in it (W)
   * @param {any} ctx settings, tooling and machine model; quick: the coarser steps of a quick check
   * @param {any} vel the speeds during the move (sim-moves.js), null: standing still
   * @param {Still | null} still
   * @returns {any} the machine (flatModel)
   */
  function scan(S, ctx, vel, still) {
    const F = flatModel(ctx.M),
      known = still && still.ready ? still : null,
      record = !!(still && !still.ready && still.mask),
      R = RUN;
    useSpeeds(F, vel);
    useMove(ctx, vel);
    useState(S, ctx.T);
    startFrom(known);
    for (let gi = 0; gi < 4; gi++) {
      const G = F.groups[gi],
        stays = !!still && (still.mask & G.bit) !== 0;
      if (G.c1 === G.c0 || (known && stays)) continue;
      R.disc = gi === DISC;
      R.recStat = record && stays;
      R.bound = R.recStat ? R.stillBest : R.best;
      checkGroup(wireIn(gi, S, ctx.P), F, G);
    }
    if (record) {
      still.best = R.stillBest;
      still.shape = R.stillShape;
      still.seg = R.stillSeg;
      still.t = R.stillT;
      still.ready = true;
    }
    return F;
  }
  /** The place on the wire that RUN says is closest, null when nothing is. */
  function closestPoint() {
    const { shape, seg, t } = RUN,
      j = 3 * seg;
    return shape < 0
      ? null
      : [
          WORLD[j] + (WORLD[j + 3] - WORLD[j]) * t,
          WORLD[j + 1] + (WORLD[j + 4] - WORLD[j + 1]) * t,
          WORLD[j + 2] + (WORLD[j + 5] - WORLD[j + 2]) * t,
        ];
  }
  /**
   * The closest approach of the wire (its surface) to the machine at one moment.
   * @param {any} S the machine's state then, with the wire in it (W)
   * @param {any} ctx settings, tooling and machine model
   * @param {any} [vel] the speeds during the move, for dt
   * @param {Still} [still]
   * @returns {{c: number, prim: any, p: number[] | null, seg: number, dt: number}} the clearance (mm), the machine part,
   *   the place, its wire segment, and the share of the move that is certain to be free of contact from here
   */
  function clearance(S, ctx, vel, still) {
    const F = scan(S, ctx, vel || null, still || null);
    return {
      c: RUN.best - RUN.wr,
      prim: RUN.shape >= 0 ? F.shapes[RUN.shape] : null,
      p: closestPoint(),
      seg: RUN.seg,
      dt: RUN.dt,
    };
  }
  /** Gets ready to look at single shapes the way scan does during a move. Returns the machine (flatModel). */
  function prepare(ctx, vel) {
    const F = flatModel(ctx.M);
    useSpeeds(F, vel);
    useMove(ctx, vel);
    return F;
  }
  /** Puts the wire of one state into every frame, for looking at single shapes. */
  function placeAll(S, ctx) {
    useMove(ctx, null);
    useState(S, ctx.T);
    wireIn(DISC, S, ctx.P);
  }

  const API = {
    allowFor,
    CAP,
    clearance,
    closestPoint,
    clusterSpeed,
    exact,
    exactBox,
    exactCyl,
    groupSpeed,
    INDISC,
    INHEAD,
    INLIFT,
    kidSpeed,
    LAM,
    pairV,
    placeAll,
    prepare,
    RUN,
    scan,
    SKIP,
    toGroup,
    WORLD,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.WBSimDistance = API;
})(typeof window !== 'undefined' ? window : globalThis);
