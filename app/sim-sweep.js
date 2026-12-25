/* Wire Bender planner (sim.js), part: the flat distance kernel (prototype).
   No DOM; also runs in Node and in the planning worker. */
(function (root) {
  'use strict';
  const load = typeof require !== 'undefined' ? require : null;
  const { DEG } = root.WBSimVector || load('./sim-vector.js');
  const { liftPose } = root.WBSimKinematics || load('./sim-kinematics.js');

  const GROUPS = ['disc', 'lift', 'head', 'fixed'];
  const PIECE = 8,
    CAP = 40;

  /* ---------------- flat machine model ---------------- */
  const FLAT = new WeakMap();
  function putBox(a, o, q) {
    for (let k = 0; k < 3; k++) {
      a[o + k] = +q.bmin[k];
      a[o + 3 + k] = +q.bmax[k];
    }
  }
  function flatModel(M) {
    let F = FLAT.get(M);
    if (F) return F;
    const clusters = [],
      kids = [],
      shapes = [],
      groups = [];
    GROUPS.forEach((g, gi) => {
      const c0 = clusters.length,
        box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
      for (const c of M.clusters[g]) {
        const kid0 = kids.length;
        for (const kid of c.kids || [c]) {
          kids.push({ src: kid, s0: shapes.length, own: kid !== c && kid.prims.length > 1 });
          shapes.push(...kid.prims);
        }
        clusters.push({ src: c, k0: kid0, k1: kids.length, multi: c.prims.length > 1 });
        for (let k = 0; k < 3; k++) {
          box[k] = Math.min(box[k], c.bmin[k]);
          box[k + 3] = Math.max(box[k + 3], c.bmax[k]);
        }
      }
      groups.push({
        g,
        gi,
        bit: 1 << gi,
        c0,
        c1: clusters.length,
        x0: box[0],
        y0: box[1],
        z0: box[2],
        x1: box[3],
        y1: box[4],
        z1: box[5],
      });
    });
    const nc = clusters.length,
      nk = kids.length,
      ns = shapes.length;
    F = {
      groups,
      clusters: clusters.map((c) => c.src),
      kids: kids.map((k) => k.src),
      shapes,
      nc,
      nk,
      ns,
      cBox: new Float64Array(6 * nc),
      cMulti: new Uint8Array(nc),
      cKid: new Int32Array(nc + 1),
      kBox: new Float64Array(6 * nk),
      kOwn: new Uint8Array(nk),
      kPlain: new Uint8Array(nk),
      kShape: new Int32Array(nk + 1),
      sBox: new Float64Array(6 * ns),
      sAxis: new Int8Array(ns),
      sCyl: new Float64Array(5 * ns),
      sFlag: new Uint8Array(ns),
      kMid: new Float64Array(6 * nk),
      cV: new Float64Array(nc),
      kV: new Float64Array(nk),
      sV: new Float64Array(ns),
      gV: new Float64Array(4),
      vel: null,
    };
    clusters.forEach((c, i) => {
      putBox(F.cBox, 6 * i, c.src);
      F.cMulti[i] = c.multi ? 1 : 0;
      F.cKid[i] = c.k0;
    });
    F.cKid[nc] = nk;
    kids.forEach((k, i) => {
      putBox(F.kBox, 6 * i, k.src);
      for (let a = 0; a < 3; a++) {
        F.kMid[6 * i + a] = (F.kBox[6 * i + a + 3] + F.kBox[6 * i + a]) / 2;
        F.kMid[6 * i + a + 3] = (F.kBox[6 * i + a + 3] - F.kBox[6 * i + a]) / 2;
      }
      F.kOwn[i] = k.own ? 1 : 0;
      F.kShape[i] = k.s0;
      F.kPlain[i] = k.src.prims.some((q) => q.die || q.pin) ? 0 : 1;
    });
    F.kShape[nk] = ns;
    shapes.forEach((q, i) => {
      putBox(F.sBox, 6 * i, q);
      const cyl = q.t === 'cyl';
      F.sAxis[i] = cyl ? q.ax : -1;
      if (cyl) F.sCyl.set([+q.c[0], +q.c[1], +q.r, +q.lo, +q.hi], 5 * i);
      F.sFlag[i] = (q.die ? 1 : 0) | (q.pin ? 2 : 0);
    });
    FLAT.set(M, F);
    return F;
  }

  /* ---------------- state of one call ---------------- */
  const CAPACITY = 1 << 14;
  const WORLD = new Float64Array(3 * CAPACITY),
    HEAD = new Float64Array(3 * CAPACITY),
    LIFT = new Float64Array(3 * CAPACITY),
    DISC = new Float64Array(3 * CAPACITY),
    LAM = new Float64Array(CAPACITY),
    RAD = new Float64Array(CAPACITY),
    RQ = new Float64Array(CAPACITY),
    SKIP = new Uint8Array(CAPACITY);
  const NEARK = new Int32Array(1 << 14),
    NEARC = new Int32Array(1 << 14);
  const RUN = {
    n: 0,
    wr: 0.5,
    mg: 0.5,
    reach: 0.5,
    quick: false,
    moving: false,
    rx: 0.5,
    usesR: false,
    wConst: 0.5,
    dieZone: 0.5,
    forkEnd: 0.5,
    bending: false,
    disc: false,
    recStat: false,
    /* the closest so far */
    best: 0.5,
    shape: -1,
    seg: -1,
    t: 0.5,
    dt: 0.5,
    bound: 0.5,
    stillBest: 0.5,
    stillShape: -1,
    stillSeg: -1,
    stillT: 0.5,
    /* the wire segment being checked */
    vw: 0.5,
    rq: 0.5,
    /* what limits the step: wire segment, shape, and whether by the pin rule */
    dtSeg: -1,
    dtShape: -1,
    dtPin: false,
    /* the last exact distance */
    d: 0.5,
    at: 0.5,
  };
  const BOX = { x0: 0.5, y0: 0.5, z0: 0.5, x1: 0.5, y1: 0.5, z1: 0.5 };

  /* ---------------- exact distances ---------------- */
  const BP = new Float64Array(8);
  function sortBPs(nb) {
    for (let i = 1; i < nb; i++) {
      const v = BP[i];
      let j = i - 1;
      while (j >= 0 && BP[j] > v) {
        BP[j + 1] = BP[j];
        j--;
      }
      BP[j + 1] = v;
    }
  }
  const SEG = { ax: 0.5, ay: 0.5, az: 0.5, dx: 0.5, dy: 0.5, dz: 0.5 };
  function pointBoxSq(t, b, o) {
    const x = SEG.ax + SEG.dx * t,
      y = SEG.ay + SEG.dy * t,
      z = SEG.az + SEG.dz * t,
      dx = x < b[o] ? b[o] - x : x > b[o + 3] ? x - b[o + 3] : 0,
      dy = y < b[o + 1] ? b[o + 1] - y : y > b[o + 4] ? y - b[o + 4] : 0,
      dz = z < b[o + 2] ? b[o + 2] - z : z > b[o + 5] ? z - b[o + 5] : 0;
    return dx * dx + dy * dy + dz * dz;
  }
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
  function breaks(a, d, lo, hi, nb) {
    if (d === 0) return nb;
    const t0 = (lo - a) / d,
      t1 = (hi - a) / d;
    if (t0 > 0 && t0 < 1) BP[nb++] = t0;
    if (t1 > 0 && t1 < 1) BP[nb++] = t1;
    return nb;
  }
  function bestInside(tA, tB, b, o) {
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
    /* the ends: at t = 0 and 1 the point is a and a + d exactly as the interior formula gives them */
    let best = endSq(ax, ay, az, b, o),
      bt = 0;
    const fe = endSq(ax + dx, ay + dy, az + dz, b, o);
    if (fe < best) {
      best = fe;
      bt = 1;
    }
    BP[0] = 0;
    BP[1] = 1;
    let nb = 2;
    nb = breaks(ax, dx, b[o], b[o + 3], nb);
    nb = breaks(ay, dy, b[o + 1], b[o + 4], nb);
    nb = breaks(az, dz, b[o + 2], b[o + 5], nb);
    if (nb > 2) sortBPs(nb);
    for (let k = 0; k < nb - 1; k++) {
      const tA = BP[k],
        tB = BP[k + 1];
      if (tB <= tA) continue;
      const t = bestInside(tA, tB, b, o),
        sq = pointBoxSq(t, b, o);
      if (sq < best) {
        best = sq;
        bt = t;
      }
    }
    RUN.at = bt;
    RUN.d = Math.sqrt(best);
  }
  function endSq(x, y, z, b, o) {
    const dx = x < b[o] ? b[o] - x : x > b[o + 3] ? x - b[o + 3] : 0,
      dy = y < b[o + 1] ? b[o + 1] - y : y > b[o + 4] ? y - b[o + 4] : 0,
      dz = z < b[o + 2] ? b[o + 2] - z : z > b[o + 5] ? z - b[o + 5] : 0;
    return dx * dx + dy * dy + dz * dz;
  }
  /* segment against a cylinder: u along its axis, v and w across it */
  const CY = { u: 0.5, du: 0.5, v: 0.5, dv: 0.5, w: 0.5, dw: 0.5, r: 0.5, lo: 0.5, hi: 0.5 };
  function cylAt(t) {
    const u = CY.u + CY.du * t,
      v = CY.v + CY.dv * t,
      w = CY.w + CY.dw * t,
      rad = Math.sqrt(v * v + w * w) - CY.r,
      a = u < CY.lo ? CY.lo - u : u > CY.hi ? u - CY.hi : 0;
    RUN.at = t;
    RUN.d = Math.sqrt((rad > 0 ? rad * rad : 0) + a * a);
  }
  function capSearch(lo, hi, cap, tol) {
    const r = CY.r,
      r2 = r * r,
      u0 = CY.u,
      du = CY.du,
      v0 = CY.v,
      dv = CY.dv,
      w0 = CY.w,
      dw = CY.dw,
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
  function segCap(tRad, uRad) {
    const { u, du, lo: qlo, hi: qhi, r } = CY;
    if (Math.abs(du) < 1e-15) return cylAt(tRad);
    const cap = uRad < qlo ? qlo : qhi,
      c0 = (qlo - u) / du,
      c1 = (qhi - u) / du,
      tu0 = Math.max(0, c0 < c1 ? c0 : c1),
      tu1 = Math.min(1, c0 < c1 ? c1 : c0),
      tAx =
        tu0 <= tu1
          ? tRad < tu0
            ? tu0
            : tu1
          : Math.abs(u - cap) <= Math.abs(u + du - cap)
            ? 0
            : 1,
      rv = CY.v + CY.dv * tAx,
      rw = CY.w + CY.dw * tAx;
    if (rv * rv + rw * rw <= r * r) {
      RUN.at = tAx;
      RUN.d = tu0 <= tu1 ? 0 : Math.abs(u + du * tAx - cap);
      return;
    }
    const lo = tRad < tAx ? tRad : tAx,
      hi = tRad < tAx ? tAx : tRad,
      L = Math.sqrt(SEG.dx * SEG.dx + SEG.dy * SEG.dy + SEG.dz * SEG.dz),
      tol = L > 1e-9 ? Math.max(1e-7, 0.004 / L) : 1;
    capSearch(lo, hi, cap, tol);
  }
  function segCyl(ax, c, o) {
    const S = SEG,
      u0 = ax === 0 ? S.ax : ax === 1 ? S.ay : S.az,
      du = ax === 0 ? S.dx : ax === 1 ? S.dy : S.dz,
      v0 = (ax === 0 ? S.ay : S.ax) - c[o],
      dv = ax === 0 ? S.dy : S.dx,
      w0 = (ax === 2 ? S.ay : S.az) - c[o + 1],
      dw = ax === 2 ? S.dy : S.dz,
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
    CY.u = u0;
    CY.du = du;
    CY.v = v0;
    CY.dv = dv;
    CY.w = w0;
    CY.dw = dw;
    CY.r = c[o + 2];
    CY.lo = c[o + 3];
    CY.hi = c[o + 4];
    segCap(tRad, uRad);
  }
  /* distance from wire segment i to shape s, into RUN.d and RUN.at */
  function exact(q, i, F, s) {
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
    if (F.sAxis[s] >= 0) segCyl(F.sAxis[s], F.sCyl, 5 * s);
    else segBox(F.sBox, 6 * s);
  }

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
  /* distance from wire segment i to any box (b[o..o+5]) or round part (axis, c[o..o+4]) */
  function exactBox(q, i, b, o) {
    putSegment(q, i);
    segBox(b, o);
  }
  function exactCyl(q, i, ax, c, o) {
    putSegment(q, i);
    segCyl(ax, c, o);
  }

  /* ---------------- frames ---------------- */
  function toHead(n, A) {
    const p = WORLD,
      h = HEAD,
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
  function toLift(n, Y, P) {
    const h = HEAD,
      q = LIFT,
      L = liftPose(Y, P),
      lc = L.c,
      ls = L.s,
      px = L.px,
      pz0 = L.pz,
      pz = L.pz + L.dz;
    for (let j = 0, e = 3 * n; j < e; j += 3) {
      const x = h[j] - px,
        z = h[j + 2] - pz;
      q[j] = px + x * lc - z * ls;
      q[j + 1] = h[j + 1];
      q[j + 2] = pz0 + x * ls + z * lc;
    }
  }
  function toDisc(n, Z) {
    const l = LIFT,
      q = DISC,
      cz = Math.cos(Z * DEG),
      sz = Math.sin(Z * DEG);
    for (let j = 0, e = 3 * n; j < e; j += 3) {
      const x = l[j],
        y = l[j + 1];
      q[j] = x * cz + y * sz;
      q[j + 1] = -x * sz + y * cz;
      q[j + 2] = l[j + 2];
    }
  }

  /* ---------------- step sizes ---------------- */
  function allowFor(c) {
    if (RUN.quick) return c > 0.2 ? c - 0.1 : c > 0 ? Math.max(0.5 * c, 0.1) : 1;
    const mg = RUN.mg;
    return c > mg ? Math.max(Math.min(0.5 * c, c - mg), 0.1) : c > 0 ? Math.max(0.5 * c, 0.1) : 1;
  }
  function pairV(base, rqm, lb) {
    const rx = RUN.rx;
    return rx && base > 0
      ? Math.min(base, (rx * rqm * (rqm + Math.max(lb, 0))) / Math.max(0.7 * lb, 0.05))
      : base;
  }
  function tooSlow(vNode, gap, vw, rqm) {
    const c = gap - RUN.wr,
      v = vw + pairV(vNode, rqm, c);
    return v <= 0 || allowFor(c) / v >= RUN.dt;
  }

  /* ---------------- speeds of the machine parts (kept for the move) ---------------- */
  function useSpeeds(F, vel) {
    if (F.vel === vel) return;
    F.vel = vel;
    F.gV.fill(NaN);
    F.cV.fill(NaN);
    F.kV.fill(NaN);
    F.sV.fill(NaN);
  }
  function shapeSpeed(F, s) {
    return (F.sV[s] = F.vel.p(F.shapes[s]));
  }
  function kidSpeed(F, k) {
    return (F.kV[k] = F.vel.p(F.kids[k]));
  }
  function clusterSpeed(F, c) {
    return (F.cV[c] = F.vel.p(F.clusters[c]));
  }
  function groupSpeed(F, G) {
    if (!F.vel) return 0;
    let v = F.gV[G.gi];
    if (v !== v) {
      v = -Infinity;
      for (let c = G.c0; c < G.c1; c++) {
        const w = F.cV[c];
        v = Math.max(v, w !== w ? clusterSpeed(F, c) : w);
      }
      F.gV[G.gi] = v;
    }
    return v;
  }

  /* ---------------- the walk ---------------- */
  const exempt = (i) => SKIP[i] === 1 || (SKIP[i] === 2 && !RUN.disc);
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
    BOX.x0 = lx;
    BOX.y0 = ly;
    BOX.z0 = lz;
    BOX.x1 = hx;
    BOX.y1 = hy;
    BOX.z1 = hz;
    return any;
  }
  function gapToGroup(G) {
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
  /* the squared distance beyond which something moving at v (with the wire) can't matter to this call any more */
  const EPS = 1e-7;
  function farSq(v, bound, dt) {
    let lim = bound;
    if (v > 0) {
      const a = v * dt;
      lim = Math.max(bound, RUN.wr + Math.max(2 * a, a + RUN.reach));
    }
    lim += EPS;
    return lim * lim;
  }
  /* the sub-clusters near the piece of wire in BOX into NEARK (their cluster in NEARC); returns how many */
  function nearKids(F, G, vw, rqm) {
    const { cBox, cKid, cV, kMid, kV } = F,
      { x0, y0, z0, x1, y1, z1 } = BOX,
      moving = RUN.moving,
      bound = RUN.bound,
      dt = RUN.dt,
      rx = RUN.rx;
    let count = 0;
    for (let c = G.c0; c < G.c1; c++) {
      const o = 6 * c,
        gx = cBox[o] > x1 ? cBox[o] - x1 : x0 > cBox[o + 3] ? x0 - cBox[o + 3] : 0,
        gy = cBox[o + 1] > y1 ? cBox[o + 1] - y1 : y0 > cBox[o + 4] ? y0 - cBox[o + 4] : 0,
        gz = cBox[o + 2] > z1 ? cBox[o + 2] - z1 : z0 > cBox[o + 5] ? z0 - cBox[o + 5] : 0,
        gap = Math.sqrt(gx * gx + gy * gy + gz * gz);
      if (gap >= bound) {
        if (!moving) continue;
        let v = cV[c];
        if (v !== v) v = clusterSpeed(F, c);
        if (tooSlow(v, gap, vw, rqm)) continue;
      }
      const k0 = cKid[c],
        k1 = cKid[c + 1];
      if (k1 - k0 === 1) {
        NEARK[count] = k0;
        NEARC[count++] = c;
        continue;
      }
      if (rx) {
        for (let k = k0; k < k1; k++) {
          NEARK[count] = k;
          NEARC[count++] = c;
        }
        continue;
      }
      const mx = (x0 + x1) / 2,
        my = (y0 + y1) / 2,
        mz = (z0 + z1) / 2,
        ex = (x1 - x0) / 2,
        ey = (y1 - y0) / 2,
        ez = (z1 - z0) / 2,
        reach = RUN.reach,
        wr = RUN.wr;
      for (let k = k0; k < k1; k++) {
        const u = 6 * k,
          hx = Math.abs(kMid[u] - mx) - kMid[u + 3] - ex,
          hy = Math.abs(kMid[u + 1] - my) - kMid[u + 4] - ey,
          hz = Math.abs(kMid[u + 2] - mz) - kMid[u + 5] - ez,
          px = hx + Math.abs(hx),
          py = hy + Math.abs(hy),
          pz = hz + Math.abs(hz);
        let v = vw;
        if (moving) {
          let w = kV[k];
          if (w !== w) w = kidSpeed(F, k);
          v += w;
        }
        const a = v * dt;
        let lim = v > 0 ? wr + (a > reach ? 2 * a : a + reach) : 0;
        if (lim < bound) lim = bound;
        lim += EPS;
        if (px * px + py * py + pz * pz >= 4 * lim * lim) continue;
        NEARK[count] = k;
        NEARC[count++] = c;
      }
    }
    return count;
  }
  /* gap test of the wire segment in BOX against a cluster or sub-cluster box */
  function skipBox(b, o, v) {
    const B = BOX,
      gx = b[o] > B.x1 ? b[o] - B.x1 : B.x0 > b[o + 3] ? B.x0 - b[o + 3] : 0,
      gy = b[o + 1] > B.y1 ? b[o + 1] - B.y1 : B.y0 > b[o + 4] ? B.y0 - b[o + 4] : 0,
      gz = b[o + 2] > B.z1 ? b[o + 2] - B.z1 : B.z0 > b[o + 5] ? B.z0 - b[o + 5] : 0,
      gap = Math.sqrt(gx * gx + gy * gy + gz * gz);
    if (gap < RUN.bound) return false;
    return !RUN.moving || tooSlow(v, gap, RUN.vw, RUN.rq);
  }
  function wireSpeed(i, vel) {
    if (!vel) return 0;
    if (!RUN.usesR) return RUN.wConst;
    return vel.w(LAM[i] > LAM[i + 1] ? LAM[i] : LAM[i + 1], RAD[i] > RAD[i + 1] ? RAD[i] : RAD[i + 1]);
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
  function checkSegment(q, i, F, count) {
    RUN.vw = wireSpeed(i, F.vel);
    RUN.rq = RUN.rx ? (RQ[i] > RQ[i + 1] ? RQ[i] : RQ[i + 1]) : 0;
    segmentBox(q, i);
    let last = -1,
      skip = false;
    for (let e = 0; e < count; e++) {
      const k = NEARK[e],
        c = NEARC[e];
      if (c !== last) {
        last = c;
        skip = F.cMulti[c] === 1 && skipBox(F.cBox, 6 * c, F.vel ? F.cV[c] === F.cV[c] ? F.cV[c] : clusterSpeed(F, c) : 0);
      }
      if (skip) continue;
      if (F.kOwn[k] && skipBox(F.kBox, 6 * k, F.vel ? F.kV[k] === F.kV[k] ? F.kV[k] : kidSpeed(F, k) : 0)) continue;
      if (!F.kPlain[k]) touchShapes(q, i, F, k);
      else if (SKIP[i] !== 2) plainShapes(q, i, F, k);
    }
  }
  function measure(q, i, F, s, lb, base) {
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
  function limit(time, i, s, pin) {
    RUN.dt = time;
    RUN.dtSeg = i;
    RUN.dtShape = s;
    RUN.dtPin = pin;
  }
  function take(d, s, i, t) {
    if (RUN.recStat && d < RUN.stillBest) {
      RUN.stillBest = d;
      RUN.stillShape = s;
      RUN.stillSeg = i;
      RUN.stillT = t;
      RUN.bound = d;
    }
    if (d >= RUN.best) return;
    RUN.best = d;
    RUN.shape = s;
    RUN.seg = i;
    RUN.t = t;
    if (!RUN.recStat) RUN.bound = d;
  }
  function plainShapes(q, i, F, k) {
    const { sBox, sV } = F,
      { x0, y0, z0, x1, y1, z1 } = BOX,
      { wr, reach, vw, rq, rx, moving } = RUN,
      s1 = F.kShape[k + 1];
    let bound = RUN.bound,
      b2 = bound * bound,
      dt = RUN.dt;
    for (let s = F.kShape[k]; s < s1; s++) {
      const o = 6 * s,
        gx = sBox[o] > x1 ? sBox[o] - x1 : x0 > sBox[o + 3] ? x0 - sBox[o + 3] : 0,
        gy = sBox[o + 1] > y1 ? sBox[o + 1] - y1 : y0 > sBox[o + 4] ? y0 - sBox[o + 4] : 0,
        gz = sBox[o + 2] > z1 ? sBox[o + 2] - z1 : z0 > sBox[o + 5] ? z0 - sBox[o + 5] : 0,
        lb2 = gx * gx + gy * gy + gz * gz;
      let base = 0;
      if (moving) {
        base = sV[s];
        if (base !== base) base = shapeSpeed(F, s);
      }
      if (lb2 >= b2) {
        const v0 = vw + base;
        if (v0 <= 0) continue;
        if (!rx) {
          const need = v0 * dt,
            lim = wr + Math.max(2 * need, need + reach);
          if (lb2 >= lim * lim) continue;
        }
        const gap = Math.sqrt(lb2);
        if (tooSlow(base, gap, vw, rq)) continue;
        measure(q, i, F, s, gap, base);
      } else measure(q, i, F, s, Math.sqrt(lb2), base);
      bound = RUN.bound;
      b2 = bound * bound;
      dt = RUN.dt;
    }
  }
  /* shapes with a die or pin among them: without those the wire touches by design */
  function touchShapes(q, i, F, k) {
    const { sBox, sV, sFlag } = F,
      B = BOX,
      lamLo = LAM[i] < LAM[i + 1] ? LAM[i] : LAM[i + 1],
      onAxis = SKIP[i] === 2,
      nearDie = lamLo <= RUN.dieZone,
      inFork = lamLo < RUN.forkEnd,
      s1 = F.kShape[k + 1];
    for (let s = F.kShape[k]; s < s1; s++) {
      const flag = sFlag[s],
        pin = (flag & 2) !== 0;
      if (nearDie && flag & 1) continue;
      const o = 6 * s,
        gx = sBox[o] > B.x1 ? sBox[o] - B.x1 : B.x0 > sBox[o + 3] ? B.x0 - sBox[o + 3] : 0,
        gy = sBox[o + 1] > B.y1 ? sBox[o + 1] - B.y1 : B.y0 > sBox[o + 4] ? B.y0 - sBox[o + 4] : 0,
        gz = sBox[o + 2] > B.z1 ? sBox[o + 2] - B.z1 : B.z0 > sBox[o + 5] ? B.z0 - sBox[o + 5] : 0,
        lb2 = gx * gx + gy * gy + gz * gz;
      let base = 0;
      if (RUN.moving) {
        base = sV[s];
        if (base !== base) base = shapeSpeed(F, s);
      }
      if (!onAxis && !(inFork && pin)) {
        if (lb2 >= RUN.bound * RUN.bound) {
          const v0 = RUN.vw + base;
          if (v0 <= 0) continue;
          if (!RUN.rx) {
            const need = v0 * RUN.dt,
              lim = RUN.wr + Math.max(2 * need, need + RUN.reach);
            if (lb2 >= lim * lim) continue;
          }
          if (tooSlow(base, Math.sqrt(lb2), RUN.vw, RUN.rq)) continue;
        }
        measure(q, i, F, s, Math.sqrt(lb2), base);
        continue;
      }
      if (onAxis ? !pin : RUN.bending) continue;
      pinOnly(q, i, F, s, Math.sqrt(lb2), base, onAxis);
    }
  }
  function pinOnly(q, i, F, s, lb0, base, onAxis) {
    const wr = RUN.wr,
      vel = F.vel,
      g0 = lb0 - wr + 0.1;
    let d = -1,
      t = 0,
      pinDt = Infinity;
    if (vel) {
      const v = onAxis
        ? vel.pAx
          ? vel.pAx(F.shapes[s])
          : vel.rx
            ? 0
            : base
        : RUN.vw + pairV(base, RUN.rq, lb0 - wr);
      if (v > 0 && g0 < CAP) {
        exact(q, i, F, s);
        d = RUN.d;
        t = RUN.at;
        const gap = Math.max(d - wr + 0.1, 0);
        pinDt = Math.max(Math.min(0.25 * gap, gap), Math.min(0.25, wr * 0.5)) / v;
      }
    }
    if (g0 <= 0) {
      if (d < 0) {
        exact(q, i, F, s);
        d = RUN.d;
        t = RUN.at;
      }
      if (d - wr < -0.1 && d < RUN.best) {
        RUN.best = d;
        RUN.shape = s;
        RUN.seg = i;
        RUN.t = t;
        if (!RUN.recStat) RUN.bound = d;
      }
    }
    if (pinDt < RUN.dt) limit(pinDt, i, s, true);
  }
  function checkGroup(q, F, G) {
    const n = RUN.n,
      vel = F.vel,
      vg = groupSpeed(F, G);
    for (let from = 0; from < n - 1; from += PIECE) {
      const to = Math.min(n - 1, from + PIECE);
      if (!pieceBox(q, from, to)) continue;
      const rqm = RUN.rx ? largest(RQ, from, to) : 0,
        vw = RUN.usesR ? vel.w(LAM[to], largest(RAD, from, to)) : RUN.wConst,
        gap = gapToGroup(G);
      if (gap >= RUN.bound && (!vel || tooSlow(vg, gap, vw, rqm))) continue;
      const count = nearKids(F, G, vw, rqm);
      if (!count) continue;
      for (let i = from; i < to; i++) if (!exempt(i)) checkSegment(q, i, F, count);
    }
  }

  /* ---------------- one state ---------------- */
  function nearAxis(y, z) {
    return Math.abs(y) < 1e-7 && Math.abs(z) < 1e-7;
  }
  function loadWire(S, T) {
    const pts = S.W.p,
      lam = S.W.lam,
      n = pts.length;
    for (let i = 0, j = 0; i < n; i++, j += 3) {
      const p = pts[i];
      WORLD[j] = p[0];
      WORLD[j + 1] = p[1];
      WORLD[j + 2] = p[2];
      LAM[i] = lam[i];
    }
    for (let i = 0, j = 0; i < n - 1; i++, j += 3) {
      const inside = LAM[i + 1] <= T.rn + 0.5 && LAM[i] <= T.rn + 0.5;
      SKIP[i] = inside
        ? 1
        : nearAxis(WORLD[j + 1], WORLD[j + 2]) && nearAxis(WORLD[j + 4], WORLD[j + 5])
          ? 2
          : 0;
    }
    if (RUN.usesR)
      for (let i = 0, j = 0; i < n; i++, j += 3)
        RAD[i] = Math.sqrt(
          WORLD[j] * WORLD[j] + WORLD[j + 1] * WORLD[j + 1] + WORLD[j + 2] * WORLD[j + 2],
        );
    if (RUN.rx)
      for (let i = 0, j = 0; i < n; i++, j += 3)
        RQ[i] = Math.sqrt(WORLD[j + 1] * WORLD[j + 1] + WORLD[j + 2] * WORLD[j + 2]);
    RUN.n = n;
  }
  function clearance(S, ctx, vel, stat, quick) {
    const { P, T } = ctx,
      F = flatModel(ctx.M),
      known = stat && stat.ready ? stat : null,
      record = !!(stat && !stat.ready && stat.mask),
      R = RUN;
    useSpeeds(F, vel || null);
    R.quick = !!quick;
    R.wr = T.wr;
    R.mg = P.margin;
    R.reach = quick ? 0.1 : P.margin;
    R.moving = !!vel;
    R.rx = (vel && vel.rx) || 0;
    R.usesR = !!(vel && vel.usesR);
    R.wConst = vel && !R.usesR ? vel.w(0, 0) : 0;
    R.dieZone = S.arcEnd != null ? S.arcEnd + T.rn + T.bushOD / 2 + 2 : T.rn + 1;
    R.forkEnd = S.Y > 0.01 ? S.forkLen - 1e-6 : -Infinity;
    R.bending = !!S.bend;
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
    loadWire(S, T);
    const n = R.n;
    let ready = 0;
    for (let gi = 0; gi < 4; gi++) {
      const G = F.groups[gi],
        still = !!stat && (stat.mask & G.bit) !== 0;
      if (G.c1 === G.c0 || (known && still)) continue;
      if (gi < 3 && ready < 1) {
        toHead(n, S.A);
        ready = 1;
      }
      if (gi < 2 && ready < 2) {
        toLift(n, S.Y, P);
        ready = 2;
      }
      if (gi === 0) toDisc(n, S.Z);
      R.disc = gi === 0;
      R.recStat = record && still;
      R.bound = R.recStat ? R.stillBest : R.best;
      checkGroup(gi === 0 ? DISC : gi === 1 ? LIFT : gi === 2 ? HEAD : WORLD, F, G);
    }
    if (record) {
      stat.best = R.stillBest;
      stat.shape = R.stillShape;
      stat.seg = R.stillSeg;
      stat.t = R.stillT;
      stat.ready = true;
    }
    return F;
  }

  const API = {
    clearance,
    RUN,
    WORLD,
    HEAD,
    LIFT,
    DISC,
    flatModel,
    exact,
    exactBox,
    exactCyl,
    allowFor,
    pairV,
    groupSpeed,
    clusterSpeedOf: (F, c) => (F.cV[c] === F.cV[c] ? F.cV[c] : clusterSpeed(F, c)),
    kidSpeedOf: (F, k) => (F.kV[k] === F.kV[k] ? F.kV[k] : kidSpeed(F, k)),
    onAx: (root.WBSimVector || load('./sim-vector.js')).onAx,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.WBSimSweep = API;
})(typeof window !== 'undefined' ? window : globalThis);
