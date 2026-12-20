/* Wire Bender planner (sim.js), part: the distance from the wire to the machine model: clearance at every time step of a move, and every wire segment's distance for the design insight.
   No DOM; also runs in Node and in the planning worker. Split out of sim.js along its sections: the code is
   unchanged, sim.js loads it and re-exports what its callers use. */
(function (root) {
  'use strict';
  const load = typeof require !== 'undefined' ? require : null;
  const { axpy, DEG, onAx, sub } = root.WBSimVector || load('./sim-vector.js');
  const { headToLift, liftPose } = root.WBSimKinematics || load('./sim-kinematics.js');

  /* ---------------- distance ---------------- */
  /* clearance() runs at every time step of every move, so nothing in here allocates per call, and the machine model is
   copied once into records that all have the same fields (the model's own boxes and cylinders have many different
   layouts, which makes reading them slow). */
  /* one record per box or cylinder (src = the model's shape), and per cluster of shapes (src = the cluster) */
  function flatNode(src, id) {
    const cyl = src.t === 'cyl';
    return {
      id,
      src,
      x0: +src.bmin[0],
      y0: +src.bmin[1],
      z0: +src.bmin[2],
      x1: +src.bmax[0],
      y1: +src.bmax[1],
      z1: +src.bmax[2],
      cyl,
      ax: cyl ? src.ax : 0,
      c0: cyl ? +src.c[0] : 0,
      c1: cyl ? +src.c[1] : 0,
      r: cyl ? +src.r : 0,
      lo: cyl ? +src.lo : 0,
      hi: cyl ? +src.hi : 0,
      die: !!src.die,
      pin: !!src.pin,
      table: !!src.table,
      gen: !!src.gen,
      multi: false /* a cluster of more than one shape: worth testing its box before the shapes in it */,
      kids: null /* cluster: its sub-clusters, or itself */,
      prims: null /* cluster or sub-cluster: its shapes */,
    };
  }
  /* A cluster's sub-clusters as a tree walked depth first: each entry is a sub-cluster (kid) or a group of the
   sub-clusters lo..hi-1 with their common box, and next is the entry after the group. The sub-clusters come in their
   own order, so a walk that skips a group meets the rest in the same order as a plain loop over them. */
  const LEAF = 2;
  function kidWalk(kids, nextId, tested, leaf) {
    const out = /** @type {any[] & {list?: any[]}} */ ([]);
    out.list = kids;
    const entry = (kid, lo, hi, id) => {
      const e = flatNode(
        { bmin: [Infinity, Infinity, Infinity], bmax: [-Infinity, -Infinity, -Infinity] },
        id,
      );
      for (let m = lo; m < hi; m++) {
        e.x0 = Math.min(e.x0, kids[m].x0);
        e.y0 = Math.min(e.y0, kids[m].y0);
        e.z0 = Math.min(e.z0, kids[m].z0);
        e.x1 = Math.max(e.x1, kids[m].x1);
        e.y1 = Math.max(e.y1, kids[m].y1);
        e.z1 = Math.max(e.z1, kids[m].z1);
      }
      const all = !kid && (tested || kids.slice(lo, hi).every((k) => k.multi));
      return { ...e, kid, lo, hi, next: 0, all };
    };
    const add = (lo, hi) => {
      if (hi - lo <= leaf) {
        for (let m = lo; m < hi; m++)
          out.push({ ...entry(kids[m], m, m + 1, -1), next: out.length + 1 });
        return;
      }
      const at = out.length;
      out.push(entry(null, lo, hi, nextId()));
      const mid = (lo + hi) >> 1;
      add(lo, mid);
      add(mid, hi);
      out[at].next = out.length;
    };
    add(0, kids.length);
    return out;
  }
  const FLAT = new WeakMap(); // model -> flat copy
  function flatModel(M) {
    let F = FLAT.get(M);
    if (F) return F;
    let id = 0;
    const cluster = (c) => {
      const o = flatNode(c, id++);
      o.multi = c.prims.length > 1;
      o.prims = c.prims.map((q) => flatNode(q, id++));
      o.kids = c.kids ? c.kids.map(cluster) : [o];
      o.walk = o.kids.length > LEAF ? kidWalk(o.kids, () => id++, false, LEAF) : null;
      return o;
    };
    /* nearest groups first (disc, lift, head, fixed) so the minimum found early prunes the rest */
    const groups = ['disc', 'lift', 'head', 'fixed'].map((g, idx) => {
      const cls = M.clusters[g].map(cluster),
        box = { bmin: [Infinity, Infinity, Infinity], bmax: [-Infinity, -Infinity, -Infinity] };
      for (const c of M.clusters[g])
        for (let k = 0; k < 3; k++) {
          box.bmin[k] = Math.min(box.bmin[k], c.bmin[k]);
          box.bmax[k] = Math.max(box.bmax[k], c.bmax[k]);
        }
      const walk = cls.length > LEAF ? kidWalk(cls, () => id++, true, LEAF) : null;
      return { g, bit: 1 << idx, cls, walk, box: flatNode(box, -1) };
    });
    F = { groups, n: id };
    FLAT.set(M, F);
    return F;
  }

  /* exact segment-to-primitive distance; leaves the place on the segment (0..1) in segT.
     Module-scoped coordinates avoid passing >6 args to the box and cylinder helpers. */
  let segT = 0,
    sAx = 0,
    sAy = 0,
    sAz = 0,
    sDx = 0,
    sDy = 0,
    sDz = 0,
    slabT0 = 0,
    slabT1 = 1;
  const bpT = new Float64Array(8);
  function boxPtDistSq(x, y, z, q) {
    const dx = x < q.x0 ? q.x0 - x : x > q.x1 ? x - q.x1 : 0,
      dy = y < q.y0 ? q.y0 - y : y > q.y1 ? y - q.y1 : 0,
      dz = z < q.z0 ? q.z0 - z : z > q.z1 ? z - q.z1 : 0;
    return dx * dx + dy * dy + dz * dz;
  }
  function clipSlab(a0, d, lo, hi) {
    if (d === 0) return a0 >= lo && a0 <= hi;
    const u = (lo - a0) / d,
      v = (hi - a0) / d,
      tLo = u < v ? u : v,
      tHi = u < v ? v : u;
    if (tLo > slabT0) slabT0 = tLo;
    if (tHi < slabT1) slabT1 = tHi;
    return slabT0 <= slabT1;
  }
  function pushAxisBPs(a0, d, lo, hi, nb) {
    if (d === 0) return nb;
    const t0 = (lo - a0) / d,
      t1 = (hi - a0) / d;
    if (t0 > 0 && t0 < 1) bpT[nb++] = t0;
    if (t1 > 0 && t1 < 1) bpT[nb++] = t1;
    return nb;
  }
  function sortBPs(nb) {
    for (let i = 1; i < nb; i++) {
      const v = bpT[i];
      let j = i - 1;
      while (j >= 0 && bpT[j] > v) {
        bpT[j + 1] = bpT[j];
        j--;
      }
      bpT[j + 1] = v;
    }
  }
  function boxIntervalBestT(tA, tB, q) {
    const tm = 0.5 * (tA + tB),
      mx = sAx + sDx * tm,
      my = sAy + sDy * tm,
      mz = sAz + sDz * tm;
    let A = 0,
      B = 0;
    if (mx < q.x0 || mx > q.x1) {
      A += sDx * sDx;
      B += sDx * (sAx - (mx < q.x0 ? q.x0 : q.x1));
    }
    if (my < q.y0 || my > q.y1) {
      A += sDy * sDy;
      B += sDy * (sAy - (my < q.y0 ? q.y0 : q.y1));
    }
    if (mz < q.z0 || mz > q.z1) {
      A += sDz * sDz;
      B += sDz * (sAz - (mz < q.z0 ? q.z0 : q.z1));
    }
    const t = A > 0 ? -B / A : tA;
    return t < tA ? tA : t > tB ? tB : t;
  }
  /* exact analytical segment-to-AABB distance: d(t)^2 is piecewise quadratic between face crossings */
  function segBoxDist(q) {
    slabT0 = 0;
    slabT1 = 1;
    if (
      clipSlab(sAx, sDx, q.x0, q.x1) &&
      clipSlab(sAy, sDy, q.y0, q.y1) &&
      clipSlab(sAz, sDz, q.z0, q.z1)
    ) {
      segT = slabT0;
      return 0;
    }
    let bestSq = boxPtDistSq(sAx, sAy, sAz, q),
      bt = 0;
    const fe = boxPtDistSq(sAx + sDx, sAy + sDy, sAz + sDz, q);
    if (fe < bestSq) {
      bestSq = fe;
      bt = 1;
    }
    bpT[0] = 0;
    bpT[1] = 1;
    let nb = 2;
    nb = pushAxisBPs(sAx, sDx, q.x0, q.x1, nb);
    nb = pushAxisBPs(sAy, sDy, q.y0, q.y1, nb);
    nb = pushAxisBPs(sAz, sDz, q.z0, q.z1, nb);
    if (nb > 2) sortBPs(nb);
    for (let k = 0; k < nb - 1; k++) {
      const tA = bpT[k],
        tB = bpT[k + 1];
      if (tB <= tA) continue;
      const t = boxIntervalBestT(tA, tB, q),
        dSq = boxPtDistSq(sAx + sDx * t, sAy + sDy * t, sAz + sDz * t, q);
      if (dSq < bestSq) {
        bestSq = dSq;
        bt = t;
      }
    }
    segT = bt;
    return Math.sqrt(bestSq);
  }
  /* exact / safeguarded-Newton segment-to-cylinder distance */
  let cU0 = 0,
    cDu = 0,
    cV0 = 0,
    cDv = 0,
    cW0 = 0,
    cDw = 0;
  function cylDistAt(t, q) {
    const u = cU0 + cDu * t,
      v = cV0 + cDv * t,
      w = cW0 + cDw * t,
      rad = Math.sqrt(v * v + w * w) - q.r,
      a = u < q.lo ? q.lo - u : u > q.hi ? u - q.hi : 0;
    segT = t;
    return Math.sqrt((rad > 0 ? rad * rad : 0) + a * a);
  }
  /* safeguarded Newton on 0.5*d/dt(dist^2) = 0 over [lo, hi] where u stays on one side of cap */
  function cylCapSearch(lo, hi, q, cap, tol) {
    const r = q.r,
      r2 = r * r,
      u0 = cU0,
      du = cDu,
      v0 = cV0,
      dv = cDv,
      w0 = cW0,
      dw = cDw,
      dv2 = dv * dv + dw * dw,
      du2 = du * du;
    let u = u0 + du * lo,
      v = v0 + dv * lo,
      w = w0 + dw * lo,
      rho2 = v * v + w * w;
    const gLo = (rho2 > r2 ? (1 - r / Math.sqrt(rho2)) * (v * dv + w * dw) : 0) + (u - cap) * du;
    if (gLo >= 0) return cylDistAt(lo, q);
    u = u0 + du * hi;
    v = v0 + dv * hi;
    w = w0 + dw * hi;
    rho2 = v * v + w * w;
    const gHi = (rho2 > r2 ? (1 - r / Math.sqrt(rho2)) * (v * dv + w * dw) : 0) + (u - cap) * du;
    if (gHi <= 0) return cylDistAt(hi, q);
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
    return cylDistAt(t, q);
  }
  function segCylCap(q, tRad, uRad) {
    if (Math.abs(cDu) < 1e-15) return cylDistAt(tRad, q);
    const cap = uRad < q.lo ? q.lo : q.hi,
      c0 = (q.lo - cU0) / cDu,
      c1 = (q.hi - cU0) / cDu,
      tu0 = Math.max(0, c0 < c1 ? c0 : c1),
      tu1 = Math.min(1, c0 < c1 ? c1 : c0),
      tAx =
        tu0 <= tu1
          ? tRad < tu0
            ? tu0
            : tu1
          : Math.abs(cU0 - cap) <= Math.abs(cU0 + cDu - cap)
            ? 0
            : 1,
      rv = cV0 + cDv * tAx,
      rw = cW0 + cDw * tAx;
    if (rv * rv + rw * rw <= q.r * q.r) {
      segT = tAx;
      return tu0 <= tu1 ? 0 : Math.abs(cU0 + cDu * tAx - cap);
    }
    const lo = tRad < tAx ? tRad : tAx,
      hi = tRad < tAx ? tAx : tRad,
      L = Math.sqrt(sDx * sDx + sDy * sDy + sDz * sDz),
      tol = L > 1e-9 ? Math.max(1e-7, 0.004 / L) : 1;
    return cylCapSearch(lo, hi, q, cap, tol);
  }
  function segCylDist(q) {
    const ax = q.ax,
      u0 = ax === 0 ? sAx : ax === 1 ? sAy : sAz,
      du = ax === 0 ? sDx : ax === 1 ? sDy : sDz,
      v0 = (ax === 0 ? sAy : sAx) - q.c0,
      dv = ax === 0 ? sDy : sDx,
      w0 = (ax === 2 ? sAy : sAz) - q.c1,
      dw = ax === 2 ? sDy : sDz,
      dv2 = dv * dv + dw * dw;
    let tRad = dv2 > 1e-18 ? -(v0 * dv + w0 * dw) / dv2 : 0;
    if (tRad < 0) tRad = 0;
    else if (tRad > 1) tRad = 1;
    const uRad = u0 + du * tRad;
    /* radial minimum already lies between the cylinder caps -> exact global minimum in 0 iterations */
    if (uRad >= q.lo && uRad <= q.hi) {
      const rv = v0 + dv * tRad,
        rw = w0 + dw * tRad,
        rad = Math.sqrt(rv * rv + rw * rw) - q.r;
      segT = tRad;
      return rad > 0 ? rad : 0;
    }
    cU0 = u0;
    cDu = du;
    cV0 = v0;
    cDv = dv;
    cW0 = w0;
    cDw = dw;
    return segCylCap(q, tRad, uRad);
  }
  function segDist(ax, ay, az, bx, by, bz, q) {
    sAx = ax;
    sAy = ay;
    sAz = az;
    sDx = bx - ax;
    sDy = by - ay;
    sDz = bz - az;
    return q.cyl ? segCylDist(q) : segBoxDist(q);
  }
  /* distance between two boxes: the box x0..x1, y0..y1, z0..z1 (around a piece of wire) and the one around q */
  function boxGap(x0, y0, z0, x1, y1, z1, q) {
    const gx = q.x0 > x1 ? q.x0 - x1 : x0 > q.x1 ? x0 - q.x1 : 0,
      gy = q.y0 > y1 ? q.y0 - y1 : y0 > q.y1 ? y0 - q.y1 : 0,
      gz = q.z0 > z1 ? q.z0 - z1 : z0 > q.z1 ? z0 - q.z1 : 0;
    return Math.sqrt(gx * gx + gy * gy + gz * gz);
  }

  /* frames: world point -> group frame */
  function toGroup(p, g, S, P) {
    if (g === 'fixed') return p;
    const ca = Math.cos(S.A * DEG),
      sa = Math.sin(S.A * DEG);
    const x = p[0],
      y = p[1] * ca + p[2] * sa;
    const z = -p[1] * sa + p[2] * ca;
    if (g === 'head') return [x, y, z];
    const l = headToLift([x, y, z], liftPose(S.Y, P));
    if (g === 'lift') return l;
    const cz = Math.cos(S.Z * DEG),
      sz = Math.sin(S.Z * DEG);
    return [l[0] * cz + l[1] * sz, -l[0] * sz + l[1] * cz, l[2]];
  }
  /* scratch space for the wire, grown when a longer one comes along */
  let scrN = 0,
    scrQ,
    scrH,
    scrR,
    scrRq,
    scrSkip;
  const scrNear = [];
  function scratch(n) {
    if (n <= scrN) return;
    scrN = Math.max(n, 2 * scrN, 256);
    scrQ = new Float64Array(3 * scrN);
    scrH = new Float64Array(3 * scrN);
    scrR = new Float64Array(scrN);
    scrRq = new Float64Array(scrN);
    scrSkip = new Uint8Array(scrN);
  }
  function wireToHead(pts, S) {
    const n = pts.length,
      h = scrH,
      ca = Math.cos(S.A * DEG),
      sa = Math.sin(S.A * DEG);
    for (let i = 0, j = 0; i < n; i++, j += 3) {
      const p = pts[i];
      h[j] = p[0];
      h[j + 1] = p[1] * ca + p[2] * sa;
      h[j + 2] = -p[1] * sa + p[2] * ca;
    }
  }
  function wireToGroup(pts, g, S, P) {
    const n = pts.length,
      q = scrQ;
    if (g === 'fixed') {
      for (let i = 0, j = 0; i < n; i++, j += 3) {
        const p = pts[i];
        q[j] = p[0];
        q[j + 1] = p[1];
        q[j + 2] = p[2];
      }
      return q;
    }
    const h = scrH;
    if (g === 'head') return h;
    /* into the arm's frame (headToLift, unrolled: this runs for every wire point at every time step) */
    const L = liftPose(S.Y, P),
      lc = L.c,
      ls = L.s,
      px = L.px,
      pz = L.pz + L.dz;
    for (let i = 0, j = 0; i < n; i++, j += 3) {
      const x = h[j] - px,
        z = h[j + 2] - pz;
      q[j] = L.px + x * lc - z * ls;
      q[j + 1] = h[j + 1];
      q[j + 2] = L.pz + x * ls + z * lc;
    }
    if (g === 'lift') return q;
    const cz = Math.cos(S.Z * DEG),
      sz = Math.sin(S.Z * DEG);
    for (let i = 0, j = 0; i < n; i++, j += 3) {
      const x = q[j],
        y = q[j + 1];
      q[j] = x * cz + y * sz;
      q[j + 1] = -x * sz + y * cz;
    }
    return q;
  }

  /* Minimum clearance (wire surface to machine) in one state. */
  const CAP = 40;
  let QUICK = false;
  function allowFor(c, mg) {
    if (QUICK) return c > 0.2 ? c - 0.1 : c > 0 ? Math.max(0.5 * c, 0.1) : 1;
    return c > mg ? Math.max(Math.min(0.5 * c, c - mg), 0.1) : c > 0 ? Math.max(0.5 * c, 0.1) : 1;
  }
  function pairV(rx, base, rqm, lb) {
    return rx && base > 0
      ? Math.min(base, (rx * rqm * (rqm + Math.max(lb, 0))) / Math.max(0.7 * lb, 0.05))
      : base;
  }
  function speedCache(vel, F) {
    let c = vel._pc;
    if (!c || c.F !== F)
      c = vel._pc = {
        F,
        node: new Float64Array(F.n).fill(NaN),
        group: [NaN, NaN, NaN, NaN],
      };
    return c;
  }
  function partSpeed(vel, pc, node) {
    let v = pc.node[node.id];
    if (v !== v) v = pc.node[node.id] = vel.p(node.src);
    return v;
  }
  let pinDt = Infinity,
    pinD = Infinity;
  function pinOnly(i, pr, lb0, vw, rqs, onAxis, vel, pc, wr) {
    const q = scrQ,
      j = 3 * i,
      rx = vel && vel.rx,
      g0 = lb0 - wr + 0.1;
    let d = -1,
      t = 0;
    pinDt = Infinity;
    pinD = Infinity;
    if (vel) {
      const v = onAxis
        ? vel.pAx
          ? vel.pAx(pr.src)
          : vel.rx
            ? 0
            : partSpeed(vel, pc, pr)
        : vw + pairV(rx, partSpeed(vel, pc, pr), rqs, lb0 - wr);
      if (v > 0 && g0 < CAP) {
        d = segDist(q[j], q[j + 1], q[j + 2], q[j + 3], q[j + 4], q[j + 5], pr);
        t = segT;
        const gap = Math.max(d - wr + 0.1, 0);
        pinDt = Math.max(Math.min(0.25 * gap, gap), Math.min(0.25, wr * 0.5)) / v;
      }
    }
    if (g0 > 0) return;
    if (d < 0) {
      d = segDist(q[j], q[j + 1], q[j + 2], q[j + 3], q[j + 4], q[j + 5], pr);
      t = segT;
    }
    if (d - wr < -0.1) {
      pinD = d;
      segT = t;
    }
  }
  /* allowFor's lower bound for any clearance from c up: it drops to 0.1 just above the margin (and at 0.2 in quick
   mode), so below that only 0.1 is certain */
  function allowAtLeast(c, mg) {
    if (QUICK) return c > 0.2 ? c - 0.1 : 0.1;
    return c > mg ? Math.max(Math.min(0.5 * c, c - mg), 0.1) : 0.1;
  }
  /* the fastest sub-cluster of a group (its own speed cache slot, filled on first use in a move) */
  function groupSpeed(vel, pc, e, kids) {
    let v = pc.node[e.id];
    if (v !== v) {
      v = 0;
      for (let m = e.lo; m < e.hi; m++) v = Math.max(v, partSpeed(vel, pc, kids[m]));
      pc.node[e.id] = v;
    }
    return v;
  }
  /* the wire segment's box for nextKid, and the wire radius and margin of this clearance() call */
  let kX0 = 0,
    kY0 = 0,
    kZ0 = 0,
    kX1 = 0,
    kY1 = 0,
    kZ1 = 0,
    kWr = 0,
    kMg = 0;
  /* The next sub-cluster of cl0 from m on that the segment has to look at (-1: none left). A group is skipped whole
   only when every sub-cluster in it would be skipped by its own box test in clearance(): its box is no closer, its
   speed no lower, and allowAtLeast is no more than allowFor. gBest and dt only fall during a call, so a group skipped
   now holds sub-clusters that would be skipped later too: the result is exactly that of a plain loop. */
  function nextKid(walk, m, vw, gBest, dt, vel) {
    while (m < walk.length) {
      const e = walk[m];
      if (e.kid) return m;
      m = e.all && groupFar(e, walk.list, vw, gBest, dt, vel) ? e.next : m + 1;
    }
    return -1;
  }
  function groupFar(e, kids, vw, gBest, dt, vel) {
    const lb = boxGap(kX0, kY0, kZ0, kX1, kY1, kZ1, e);
    if (lb < gBest) return false;
    if (!vel) return true;
    const v = vw + groupSpeed(vel, vel._pc, e, kids);
    return v <= 0 || allowAtLeast(lb - kWr, kMg) / v >= dt;
  }
  /* vel (optional): {w:lamHi=>mm per unit t of a wire point, p:prim=>mm per unit t of a machine part};
   stat (optional): {mask, ready, best, prim, seg, t} caches stationary groups across samples of one move.
   All hot running minimums (best, gBest, dt) stay in local variables so V8 keeps them in registers. */
  function clearance(S, ctx, vel, stat) {
    const { M, P, T } = ctx,
      W = S.W,
      pts = W.p,
      lam = W.lam,
      n = pts.length,
      wr = T.wr,
      mg = P.margin,
      F = flatModel(M);
    const sMask = stat ? stat.mask : 0,
      sUse = !!(stat && stat.ready),
      sRec = !!(stat && !stat.ready && sMask);
    let best = sUse ? stat.best : Infinity,
      bp = sUse ? stat.prim : null,
      bt = sUse ? stat.t : 0,
      bseg = sUse ? stat.seg : -1,
      dt = Infinity;
    let sBest = Infinity,
      sBp = null,
      sBt = 0,
      sSeg = -1;
    const dieZone = S.arcEnd != null ? S.arcEnd + T.rn + T.bushOD / 2 + 2 : T.rn + 1,
      pinsUp = S.Y > 0.01;
    const pc = vel ? speedCache(vel, F) : null,
      rx = (vel && vel.rx) || 0,
      useR = !!(vel && vel.usesR),
      wConst = vel && !useR ? vel.w(0, 0) : 0;
    scratch(n);
    kWr = wr;
    kMg = mg;
    const rr = scrR,
      rq = scrRq,
      skip = scrSkip,
      near = scrNear;
    if (useR)
      for (let i = 0; i < n; i++) {
        const p = pts[i];
        rr[i] = Math.sqrt(p[0] * p[0] + p[1] * p[1] + p[2] * p[2]);
      }
    if (rx)
      for (let i = 0; i < n; i++) {
        const p = pts[i];
        rq[i] = Math.sqrt(p[1] * p[1] + p[2] * p[2]);
      }
    const K = 8;
    for (let i = 0; i < n - 1; i++) {
      const pa = pts[i],
        pb = pts[i + 1];
      skip[i] =
        lam[i + 1] <= T.rn + 0.5 && lam[i] <= T.rn + 0.5
          ? 1
          : Math.abs(pa[1]) < 1e-7 &&
              Math.abs(pa[2]) < 1e-7 &&
              Math.abs(pb[1]) < 1e-7 &&
              Math.abs(pb[2]) < 1e-7
            ? 2
            : 0;
    }
    let headReady = false;
    for (let gi = 0; gi < 4; gi++) {
      const G = F.groups[gi],
        cls = G.cls,
        g = G.g,
        isStat = (sMask & G.bit) !== 0;
      if (!cls.length || (sUse && isStat)) continue;
      if (g !== 'fixed' && !headReady) {
        wireToHead(pts, S);
        headReady = true;
      }
      const q = wireToGroup(pts, g, S, P);
      let vg = 0;
      if (vel) {
        vg = pc.group[gi];
        if (vg !== vg) {
          vg = -Infinity;
          for (const c of cls) vg = Math.max(vg, partSpeed(vel, pc, c));
          pc.group[gi] = vg;
        }
      }
      const disc = g === 'disc',
        recStat = sRec && isStat;
      let gBest = recStat ? sBest : best;
      for (let c0 = 0; c0 < n - 1; c0 += K) {
        const c1 = Math.min(n - 1, c0 + K);
        let any = false,
          joined = false,
          lx = Infinity,
          ly = Infinity,
          lz = Infinity,
          hx = -Infinity,
          hy = -Infinity,
          hz = -Infinity;
        for (let i = c0; i < c1; i++) {
          if (skip[i] === 1 || (skip[i] === 2 && !disc)) {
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
        if (!any) continue;
        let rc = 0;
        if (useR) for (let i = c0; i <= c1; i++) if (rr[i] > rc) rc = rr[i];
        let rqc = 0;
        if (rx) for (let i = c0; i <= c1; i++) if (rq[i] > rqc) rqc = rq[i];
        const vwc = vel ? (useR ? vel.w(lam[c1], rc) : wConst) : 0,
          gg = boxGap(lx, ly, lz, hx, hy, hz, G.box),
          vgg = vwc + pairV(rx, vg, rqc, gg - wr);
        if (gg >= gBest && (!vel || vgg <= 0 || allowFor(gg - wr, mg) / vgg >= dt)) continue;
        let nNear = 0;
        const cw = G.walk;
        kX0 = lx;
        kY0 = ly;
        kZ0 = lz;
        kX1 = hx;
        kY1 = hy;
        kZ1 = hz;
        for (
          let k = cw ? nextKid(cw, 0, vwc, gBest, dt, vel) : 0;
          cw ? k >= 0 : k < cls.length;
          k = cw ? nextKid(cw, k + 1, vwc, gBest, dt, vel) : k + 1
        ) {
          const cl0 = cw ? cw[k].kid : cls[k],
            lbc = boxGap(lx, ly, lz, hx, hy, hz, cl0);
          if (lbc >= gBest) {
            const vc = vel ? vwc + pairV(rx, partSpeed(vel, pc, cl0), rqc, lbc - wr) : 0;
            if (vc <= 0 || allowFor(lbc - wr, mg) / vc >= dt) continue;
          }
          near[nNear++] = cl0;
        }
        if (!nNear) continue;
        for (let i = c0; i < c1; i++) {
          const sk = skip[i];
          if (sk === 1 || (sk === 2 && !disc)) continue;
          const j = 3 * i,
            ax = q[j],
            ay = q[j + 1],
            az = q[j + 2],
            bx = q[j + 3],
            by = q[j + 4],
            bz = q[j + 5],
            sx0 = ax < bx ? ax : bx,
            sy0 = ay < by ? ay : by,
            sz0 = az < bz ? az : bz,
            sx1 = ax > bx ? ax : bx,
            sy1 = ay > by ? ay : by,
            sz1 = az > bz ? az : bz,
            lamLo = lam[i] < lam[i + 1] ? lam[i] : lam[i + 1],
            vw = vel
              ? useR
                ? vel.w(
                    lam[i] > lam[i + 1] ? lam[i] : lam[i + 1],
                    rr[i] > rr[i + 1] ? rr[i] : rr[i + 1],
                  )
                : wConst
              : 0,
            rqs = rx ? (rq[i] > rq[i + 1] ? rq[i] : rq[i + 1]) : 0;
          kX0 = sx0;
          kY0 = sy0;
          kZ0 = sz0;
          kX1 = sx1;
          kY1 = sy1;
          kZ1 = sz1;
          for (let k = 0; k < nNear; k++) {
            const cl0 = near[k];
            if (cl0.multi) {
              const lbc = boxGap(sx0, sy0, sz0, sx1, sy1, sz1, cl0);
              if (lbc >= gBest) {
                const vc = vel ? vw + pairV(rx, partSpeed(vel, pc, cl0), rqs, lbc - wr) : 0;
                if (vc <= 0 || allowFor(lbc - wr, mg) / vc >= dt) continue;
              }
            }
            const kids = cl0.kids,
              walk = cl0.walk;
            for (
              let m = walk ? nextKid(walk, 0, vw, gBest, dt, vel) : 0;
              walk ? m >= 0 : m < kids.length;
              m = walk ? nextKid(walk, m + 1, vw, gBest, dt, vel) : m + 1
            ) {
              const cl = walk ? walk[m].kid : kids[m];
              if (cl !== cl0 && cl.multi) {
                const lbc = boxGap(sx0, sy0, sz0, sx1, sy1, sz1, cl);
                if (lbc >= gBest) {
                  const vc = vel ? vw + pairV(rx, partSpeed(vel, pc, cl), rqs, lbc - wr) : 0;
                  if (vc <= 0 || allowFor(lbc - wr, mg) / vc >= dt) continue;
                }
              }
              const prims = cl.prims;
              for (let h = 0; h < prims.length; h++) {
                const pr = prims[h];
                if (pr.die && lamLo <= dieZone) continue;
                const straddled = pr.pin && pinsUp && lamLo < S.forkLen - 1e-6;
                if (sk === 2 || straddled) {
                  if (sk === 2 ? !pr.pin : S.bend) continue;
                  const lb0 = boxGap(sx0, sy0, sz0, sx1, sy1, sz1, pr);
                  pinOnly(i, pr, lb0, vw, rqs, sk === 2, vel, pc, wr);
                  if (pinDt < dt) dt = pinDt;
                  if (pinD < best) {
                    best = pinD;
                    bp = pr.src;
                    bseg = i;
                    bt = segT;
                    gBest = recStat ? sBest : best;
                  }
                  continue;
                }
                const gx = pr.x0 > sx1 ? pr.x0 - sx1 : sx0 > pr.x1 ? sx0 - pr.x1 : 0,
                  gy = pr.y0 > sy1 ? pr.y0 - sy1 : sy0 > pr.y1 ? sy0 - pr.y1 : 0,
                  gz = pr.z0 > sz1 ? pr.z0 - sz1 : sz0 > pr.z1 ? sz0 - pr.z1 : 0,
                  lb2 = gx * gx + gy * gy + gz * gz,
                  far = lb2 >= gBest * gBest;
                const baseV = vel ? partSpeed(vel, pc, pr) : 0,
                  v0 = vw + baseV;
                if (far && (!vel || v0 <= 0)) continue;
                const need = v0 * dt,
                  lim =
                    wr + (QUICK ? Math.max(2 * need, need + 0.1) : Math.max(2 * need, need + mg));
                if (far && !rx && lb2 >= lim * lim) continue;
                const lb = Math.sqrt(lb2),
                  v = vel ? (rx ? vw + pairV(rx, baseV, rqs, lb - wr) : v0) : 0;
                if (far && (v <= 0 || allowFor(lb - wr, mg) / v >= dt)) continue;
                const d = lb > CAP ? lb : segDist(ax, ay, az, bx, by, bz, pr),
                  t = lb > CAP ? 0.5 : segT;
                if (v > 0) {
                  const v2 = rx ? vw + pairV(rx, baseV, rqs, d - wr) : v,
                    a2 = allowFor(d - wr, mg) / v2;
                  if (a2 < dt) dt = a2;
                }
                if (recStat && d < sBest) {
                  sBest = d;
                  sBp = pr.src;
                  sSeg = i;
                  sBt = t;
                  gBest = sBest;
                }
                if (d < best) {
                  best = d;
                  bp = pr.src;
                  bseg = i;
                  bt = t;
                  gBest = recStat ? sBest : best;
                }
              }
            }
          }
        }
      }
    }
    if (sRec) {
      stat.best = sBest;
      stat.prim = sBp;
      stat.seg = sSeg;
      stat.t = sBt;
      stat.ready = true;
    }
    const bpt = bp ? axpy(pts[bseg], sub(pts[bseg + 1], pts[bseg]), bt) : null;
    return { c: best - wr, prim: bp, p: bpt, seg: bseg, dt };
  }

  /* Every wire segment's distance to every machine shape within CAPI mm (the same exemptions as clearance()). */
  const CAPI = 30;
  function segClear(S, ctx) {
    const { M, P, T } = ctx,
      W = S.W,
      pts = W.p,
      lam = W.lam,
      n = pts.length,
      wr = T.wr,
      lim = CAPI + wr,
      lim2 = lim * lim,
      out = new Array(Math.max(0, n - 1));
    const dieZone = S.arcEnd != null ? S.arcEnd + T.rn + T.bushOD / 2 + 2 : T.rn + 1,
      pinsUp = S.Y > 0.01;
    scratch(n);
    const skip = scrSkip;
    let anySeg = false;
    for (let i = 0; i < n - 1; i++) {
      const a = pts[i],
        b = pts[i + 1];
      const sk = (onAx(a) && onAx(b)) || (lam[i + 1] <= T.rn + 0.5 && lam[i] <= T.rn + 0.5) ? 1 : 0;
      skip[i] = sk;
      if (!sk) anySeg = true;
    }
    if (!anySeg) return out;
    let headReady = false;
    for (const G of flatModel(M).groups) {
      const cls = G.cls;
      if (!cls.length) continue;
      if (G.g !== 'fixed' && !headReady) {
        wireToHead(pts, S);
        headReady = true;
      }
      const q = wireToGroup(pts, G.g, S, P);
      let lx = Infinity,
        ly = Infinity,
        lz = Infinity,
        hx = -Infinity,
        hy = -Infinity,
        hz = -Infinity;
      for (let i = 0; i < n - 1; i++) {
        if (skip[i]) continue;
        for (let j = 3 * i, end = j + 6; j < end; j += 3) {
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
      }
      if (boxGap(lx, ly, lz, hx, hy, hz, G.box) > lim) continue;
      for (let i = 0; i < n - 1; i++) {
        if (skip[i]) continue;
        const a = pts[i],
          b = pts[i + 1],
          j = 3 * i,
          ax = q[j],
          ay = q[j + 1],
          az = q[j + 2],
          bx = q[j + 3],
          by = q[j + 4],
          bz = q[j + 5],
          sx0 = ax < bx ? ax : bx,
          sy0 = ay < by ? ay : by,
          sz0 = az < bz ? az : bz,
          sx1 = ax > bx ? ax : bx,
          sy1 = ay > by ? ay : by,
          sz1 = az > bz ? az : bz,
          lamLo = lam[i] < lam[i + 1] ? lam[i] : lam[i + 1];
        for (const cl of cls) {
          if (boxGap(sx0, sy0, sz0, sx1, sy1, sz1, cl) > lim) continue;
          for (const pr of cl.prims) {
            if (pr.table) continue;
            if (pr.die && lamLo <= dieZone) continue;
            const gx = pr.x0 > sx1 ? pr.x0 - sx1 : sx0 > pr.x1 ? sx0 - pr.x1 : 0,
              gy = pr.y0 > sy1 ? pr.y0 - sy1 : sy0 > pr.y1 ? sy0 - pr.y1 : 0,
              gz = pr.z0 > sz1 ? pr.z0 - sz1 : sz0 > pr.z1 ? sz0 - pr.z1 : 0;
            if (gx * gx + gy * gy + gz * gz > lim2) continue;
            const c = segDist(ax, ay, az, bx, by, bz, pr) - wr,
              t = segT;
            if (pr.pin && pinsUp && lamLo < S.forkLen - 1e-6 && (S.bend || c > -0.1)) continue;
            /* the pins, disc and bushing touch the wire by design: they only count when they cut into it */
            if (pr.gen && c >= 0) continue;
            if (!out[i] || c < out[i].c) out[i] = { c, prim: pr.src, p: axpy(a, sub(b, a), t) };
          }
        }
      }
    }
    return out;
  }
  /* the planner sets quick mode for a whole move (simMove0) */
  function setQuick(on) {
    QUICK = on;
  }

  const API = { CAPI, clearance, segClear, toGroup, setQuick };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.WBSimDistance = API;
})(typeof window !== 'undefined' ? window : globalThis);
