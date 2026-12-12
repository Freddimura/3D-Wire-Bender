/* Wire Bender planner (sim.js), part: the distance from the wire to the machine model: clearance at every time step of a move, and every wire segment's distance for the design insight.
   No DOM; also runs in Node and in the planning worker. Split out of sim.js along its sections: the code is
   unchanged, sim.js loads it and re-exports what its callers use. */
(function (root) {
  'use strict';
  const load = typeof require !== 'undefined' ? require : null;
  const { axpy, DEG, onAx, sub } = root.WBSimVector || load('./sim-vector.js');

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
      return o;
    };
    const groups = ['fixed', 'head', 'lift', 'disc'].map((g) => {
      const cls = M.clusters[g].map(cluster),
        box = { bmin: [Infinity, Infinity, Infinity], bmax: [-Infinity, -Infinity, -Infinity] };
      for (const c of M.clusters[g])
        for (let k = 0; k < 3; k++) {
          box.bmin[k] = Math.min(box.bmin[k], c.bmin[k]);
          box.bmax[k] = Math.max(box.bmax[k], c.bmax[k]);
        }
      return { g, cls, box: flatNode(box, -1) };
    });
    F = { groups, n: id };
    FLAT.set(M, F);
    return F;
  }

  /* distance from a point to a box or cylinder */
  function pDist(x, y, z, q) {
    if (!q.cyl) {
      const dx = Math.max(q.x0 - x, 0, x - q.x1),
        dy = Math.max(q.y0 - y, 0, y - q.y1),
        dz = Math.max(q.z0 - z, 0, z - q.z1);
      return Math.sqrt(dx * dx + dy * dy + dz * dz);
    }
    /* u along the cylinder's axis, v and w across it */
    const ax = q.ax,
      u = ax === 0 ? x : ax === 1 ? y : z,
      v = (ax === 0 ? y : x) - q.c0,
      w = (ax === 2 ? y : z) - q.c1,
      rad = Math.max(Math.sqrt(v * v + w * w) - q.r, 0),
      a = Math.max(q.lo - u, 0, u - q.hi);
    return Math.sqrt(rad * rad + a * a);
  }
  /* exact for convex shapes: golden-section search along the segment (distance is convex in t).
   Returns the distance and leaves the place on the segment (0..1) in segT. */
  let segT = 0;
  function segDist(ax, ay, az, bx, by, bz, q) {
    const dx = bx - ax,
      dy = by - ay,
      dz = bz - az,
      L = Math.sqrt(dx * dx + dy * dy + dz * dz);
    let best = pDist(ax + dx * 0, ay + dy * 0, az + dz * 0, q),
      bt = 0;
    const fe = pDist(ax + dx, ay + dy, az + dz, q);
    if (fe < best) {
      best = fe;
      bt = 1;
    }
    if (L < 1e-9 || best === 0) {
      segT = bt;
      return best;
    }
    const g = 0.6180339887498949,
      tol = Math.max(1e-7, 0.004 / L);
    let lo = 0,
      hi = 1,
      x1 = hi - g,
      x2 = g,
      f1 = pDist(ax + dx * x1, ay + dy * x1, az + dz * x1, q),
      f2 = pDist(ax + dx * x2, ay + dy * x2, az + dz * x2, q);
    for (let k = 0; k < 60 && hi - lo > tol; k++) {
      if (f1 <= f2) {
        hi = x2;
        x2 = x1;
        f2 = f1;
        x1 = hi - g * (hi - lo);
        f1 = pDist(ax + dx * x1, ay + dy * x1, az + dz * x1, q);
      } else {
        lo = x1;
        x1 = x2;
        f1 = f2;
        x2 = lo + g * (hi - lo);
        f2 = pDist(ax + dx * x2, ay + dy * x2, az + dz * x2, q);
      }
      if (f1 === 0 || f2 === 0) break;
    }
    if (f1 < best) {
      best = f1;
      bt = x1;
    }
    if (f2 < best) {
      best = f2;
      bt = x2;
    }
    segT = bt;
    return best;
  }
  /* distance between two boxes: the box x0..x1, y0..y1, z0..z1 (around a piece of wire) and the one around q */
  function boxGap(x0, y0, z0, x1, y1, z1, q) {
    const gx = Math.max(q.x0 - x1, 0, x0 - q.x1),
      gy = Math.max(q.y0 - y1, 0, y0 - q.y1),
      gz = Math.max(q.z0 - z1, 0, z0 - q.z1);
    return Math.sqrt(gx * gx + gy * gy + gz * gz);
  }

  /* frames: world point -> group frame */
  function toGroup(p, g, S, P) {
    if (g === 'fixed') return p;
    const ca = Math.cos(S.A * DEG),
      sa = Math.sin(S.A * DEG);
    const x = p[0],
      y = p[1] * ca + p[2] * sa;
    let z = -p[1] * sa + p[2] * ca;
    if (g === 'head') return [x, y, z];
    z -= S.Y - P.lift;
    if (g === 'lift') return [x, y, z];
    const cz = Math.cos(S.Z * DEG),
      sz = Math.sin(S.Z * DEG);
    return [x * cz + y * sz, -x * sz + y * cz, z];
  }
  /* scratch space for the wire, grown when a longer one comes along: its points in the current group's frame (3 numbers
   each), each point's distance from the origin and from the X axis, and the exemption per segment */
  let scrN = 0,
    scrQ,
    scrR,
    scrRq,
    scrSkip;
  const scrNear = [];
  function scratch(n) {
    if (n <= scrN) return;
    scrN = Math.max(n, 2 * scrN, 256);
    scrQ = new Float64Array(3 * scrN);
    scrR = new Float64Array(scrN);
    scrRq = new Float64Array(scrN);
    scrSkip = new Uint8Array(scrN);
  }
  /* toGroup for the whole wire, into scrQ */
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
      return;
    }
    const ca = Math.cos(S.A * DEG),
      sa = Math.sin(S.A * DEG),
      head = g === 'head',
      disc = g === 'disc',
      dz = head ? 0 : S.Y - P.lift,
      cz = disc ? Math.cos(S.Z * DEG) : 1,
      sz = disc ? Math.sin(S.Z * DEG) : 0;
    for (let i = 0, j = 0; i < n; i++, j += 3) {
      const p = pts[i],
        x = p[0],
        y = p[1] * ca + p[2] * sa;
      let z = -p[1] * sa + p[2] * ca;
      if (!head) z -= dz;
      if (disc) {
        q[j] = x * cz + y * sz;
        q[j + 1] = -x * sz + y * cz;
      } else {
        q[j] = x;
        q[j + 1] = y;
      }
      q[j + 2] = z;
    }
  }

  /* Minimum clearance (wire surface to machine) in one state. Designed contacts are exempt:
   wire on the axis (inside the nozzle or straddled by the fork), the wire inside the bore,
   the arc being formed against the die, and the straight leg the fork straddles while bending. */
  const CAP = 40;
  /* step budget (mm of relative motion): clearance never drops below 75 % of a sample, or below the margin, unseen (0.1 mm floor) */
  /* Normal: a step may use half the clearance (not a quarter as before: the speed bounds are upper bounds, so contact can't be
   skipped either way; the reported minimum is still within half of the true one, and below the margin it is resolved
   finely). Quick (yes/no checks for safe ranges, QUICK): only an actual contact matters, so a step may use all of the
   clearance but 0.05 mm. */
  let QUICK = false;
  function allowFor(c, mg) {
    if (QUICK) return c > 0.2 ? c - 0.1 : c > 0 ? Math.max(0.5 * c, 0.1) : 1;
    return c > mg ? Math.max(Math.min(0.5 * c, c - mg), 0.1) : c > 0 ? Math.max(0.5 * c, 0.1) : 1;
  }
  /* speed of a wire point against a part moving at `base`, lb mm apart. For a turn of the head about X (rx rad per unit t)
   with the wire standing still, the gap to a wire point q (radius rqm from the axis) changes no faster than
   w·rq·(rq+d)/d, far less than w·(part radius) near the axis */
  function pairV(rx, base, rqm, lb) {
    return rx && base > 0
      ? Math.min(base, (rx * rqm * (rqm + Math.max(lb, 0))) / Math.max(0.7 * lb, 0.05))
      : base;
  }
  /* part speeds are fixed for a whole move: computed on first use and kept with the move's vel */
  function speedCache(vel, F) {
    let c = vel._pc;
    if (!c || c.F !== F)
      c = vel._pc = {
        F,
        node: new Float64Array(F.n).fill(NaN) /* by node id */,
        group: [NaN, NaN, NaN, NaN] /* fastest cluster of each group */,
      };
    return c;
  }
  function partSpeed(vel, pc, node) {
    let v = pc.node[node.id];
    if (v !== v) v = pc.node[node.id] = vel.p(node.src); // NaN: not computed yet
    return v;
  }
  /* a pin against segment i of the wire when it straddles that wire or the wire lies on the axis: only an overlap of more
   than 0.1 mm counts, but the time step still follows the gap, so a pin sweeping across the wire between two samples is
   not missed. lb0 = box distance. Leaves the time step in pinDt and, when there is an overlap, its distance in pinD and
   place in segT (Infinity: nothing to report). A separate function, not a closure in clearance(): a closure would make
   clearance's running minimum much slower to read and write. */
  let pinDt = Infinity,
    pinD = Infinity;
  function pinOnly(i, pr, lb0, vw, rqs, onAxis, vel, pc, wr) {
    const q = scrQ,
      j = 3 * i,
      rx = vel && vel.rx,
      g0 = lb0 - wr + 0.1;
    let d = -1,
      t = 0; // the distance, once it has been worked out (it is never negative)
    pinDt = Infinity;
    pinD = Infinity;
    /* wire on the axis only slides along itself (the axis line stays where it is), so there only the pin's own motion counts */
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
  /* vel (optional): {w:lamHi=>mm per unit t of a wire point, p:prim=>mm per unit t of a machine part};
   returns the largest step in t that cannot skip a contact for any wire/part pair. */
  function clearance(S, ctx, vel) {
    const { M, P, T } = ctx,
      W = S.W,
      pts = W.p,
      lam = W.lam,
      n = pts.length,
      wr = T.wr,
      mg = P.margin,
      F = flatModel(M);
    let best = Infinity,
      bp = null,
      bt = 0,
      bseg = -1,
      dt = Infinity;
    const dieZone = S.arcEnd != null ? S.arcEnd + T.rn + T.bushOD / 2 + 2 : T.rn + 1,
      pinsUp = S.Y > 0.01;
    const pc = vel ? speedCache(vel, F) : null,
      rx = vel && vel.rx,
      useR =
        vel &&
        vel.usesR; /* does the wire's speed depend on how far it is from the origin? (bends only) */
    scratch(n);
    const q = scrQ,
      rr = scrR,
      rq = scrRq,
      skip = scrSkip,
      near = scrNear;
    if (useR) for (let i = 0; i < n; i++) rr[i] = Math.hypot(pts[i][0], pts[i][1], pts[i][2]);
    if (rx) for (let i = 0; i < n; i++) rq[i] = Math.hypot(pts[i][1], pts[i][2]);
    /* skip 1: wire inside the nozzle bore (exempt from everything); skip 2: wire on the axis outside the nozzle, exempt from
     everything except the pins: a pin that rises (or turns) onto the straight wire must still be seen */
    const K = 8;
    for (let i = 0; i < n - 1; i++)
      skip[i] =
        lam[i + 1] <= T.rn + 0.5 && lam[i] <= T.rn + 0.5
          ? 1
          : onAx(pts[i]) && onAx(pts[i + 1])
            ? 2
            : 0;
    /* the wire is cut into chunks of up to 8 segments with a box around each; a chunk is compared with a cluster of
     machine boxes only when the two boxes are close enough to matter (for the minimum or for the time step) */
    /* nearest groups first so the minimum found early prunes the rest */
    for (let gi = 0; gi < 4; gi++) {
      const G = F.groups[gi],
        cls = G.cls,
        g = G.g;
      if (!cls.length) continue;
      wireToGroup(pts, g, S, P);
      let vg = 0;
      if (vel) {
        vg = pc.group[gi];
        if (vg !== vg) {
          vg = -Infinity;
          for (const c of cls) vg = Math.max(vg, partSpeed(vel, pc, c));
          pc.group[gi] = vg;
        }
      }
      const disc = g === 'disc';
      for (let c0 = 0; c0 < n - 1; c0 += K) {
        const c1 = Math.min(n - 1, c0 + K);
        let any = false,
          joined = false /* the segment before this one is in the box, so its first point already is */,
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
        const vwc = vel ? vel.w(lam[c1], rc) : 0,
          gg = boxGap(lx, ly, lz, hx, hy, hz, G.box),
          vgg = vwc + pairV(rx, vg, rqc, gg - wr);
        if (gg >= best && (!vel || vgg <= 0 || allowFor(gg - wr, mg) / vgg >= dt)) continue;
        let nNear = 0;
        for (let k = 0; k < cls.length; k++) {
          const cl0 = cls[k],
            lbc = boxGap(lx, ly, lz, hx, hy, hz, cl0);
          if (lbc >= best) {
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
            sx0 = Math.min(ax, bx),
            sy0 = Math.min(ay, by),
            sz0 = Math.min(az, bz),
            sx1 = Math.max(ax, bx),
            sy1 = Math.max(ay, by),
            sz1 = Math.max(az, bz),
            lamLo = Math.min(lam[i], lam[i + 1]),
            vw = vel
              ? vel.w(Math.max(lam[i], lam[i + 1]), useR ? Math.max(rr[i], rr[i + 1]) : 0)
              : 0,
            rqs = rx ? Math.max(rq[i], rq[i + 1]) : 0;
          for (let k = 0; k < nNear; k++) {
            const cl0 = near[k];
            if (cl0.multi) {
              const lbc = boxGap(sx0, sy0, sz0, sx1, sy1, sz1, cl0);
              if (lbc >= best) {
                const vc = vel ? vw + pairV(rx, partSpeed(vel, pc, cl0), rqs, lbc - wr) : 0;
                if (vc <= 0 || allowFor(lbc - wr, mg) / vc >= dt) continue;
              }
            }
            const kids = cl0.kids;
            for (let m = 0; m < kids.length; m++) {
              const cl = kids[m];
              if (cl !== cl0 && cl.multi) {
                const lbc = boxGap(sx0, sy0, sz0, sx1, sy1, sz1, cl);
                if (lbc >= best) {
                  const vc = vel ? vw + pairV(rx, partSpeed(vel, pc, cl), rqs, lbc - wr) : 0;
                  if (vc <= 0 || allowFor(lbc - wr, mg) / vc >= dt) continue;
                }
              }
              const prims = cl.prims;
              for (let h = 0; h < prims.length; h++) {
                const pr = prims[h];
                if (pr.die && lamLo <= dieZone) continue;
                /* straight wire on the axis: only a pin can reach it, and only an actual overlap counts (the fork straddles it with a
           designed gap of a few tenths, which is not a close call) */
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
                  }
                  continue;
                }
                const lb = boxGap(sx0, sy0, sz0, sx1, sy1, sz1, pr);
                let v = 0;
                if (lb >= best) {
                  /* it can't be the new minimum: only look closer if it could shorten the time step */
                  if (!vel) continue;
                  v = vw + pairV(rx, partSpeed(vel, pc, pr), rqs, lb - wr);
                  if (v <= 0 || allowFor(lb - wr, mg) / v >= dt) continue;
                } else if (vel) v = vw + pairV(rx, partSpeed(vel, pc, pr), rqs, lb - wr);
                let d, t;
                if (lb > CAP) {
                  d = lb;
                  t = 0.5;
                } else {
                  d = segDist(ax, ay, az, bx, by, bz, pr);
                  t = segT;
                }
                if (v > 0) {
                  const v2 = vw + pairV(rx, partSpeed(vel, pc, pr), rqs, d - wr),
                    a2 = allowFor(d - wr, mg) / v2;
                  if (a2 < dt) dt = a2;
                }
                if (d < best) {
                  best = d;
                  bp = pr.src;
                  bseg = i;
                  bt = t;
                }
              }
            }
          }
        }
      }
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
      out = new Array(Math.max(0, n - 1));
    const dieZone = S.arcEnd != null ? S.arcEnd + T.rn + T.bushOD / 2 + 2 : T.rn + 1,
      pinsUp = S.Y > 0.01;
    scratch(n);
    const q = scrQ;
    for (const { g, cls } of flatModel(M).groups) {
      if (!cls.length) continue;
      wireToGroup(pts, g, S, P);
      for (let i = 0; i < n - 1; i++) {
        const a = pts[i],
          b = pts[i + 1];
        if ((onAx(a) && onAx(b)) || (lam[i + 1] <= T.rn + 0.5 && lam[i] <= T.rn + 0.5)) continue;
        const j = 3 * i,
          ax = q[j],
          ay = q[j + 1],
          az = q[j + 2],
          bx = q[j + 3],
          by = q[j + 4],
          bz = q[j + 5],
          sx0 = Math.min(ax, bx),
          sy0 = Math.min(ay, by),
          sz0 = Math.min(az, bz),
          sx1 = Math.max(ax, bx),
          sy1 = Math.max(ay, by),
          sz1 = Math.max(az, bz);
        for (const cl of cls) {
          if (boxGap(sx0, sy0, sz0, sx1, sy1, sz1, cl) - wr > CAPI) continue;
          for (const pr of cl.prims) {
            if (pr.table) continue;
            if (pr.die && Math.min(lam[i], lam[i + 1]) <= dieZone) continue;
            const lb = boxGap(sx0, sy0, sz0, sx1, sy1, sz1, pr);
            if (lb - wr > CAPI) continue;
            const c = segDist(ax, ay, az, bx, by, bz, pr) - wr,
              t = segT;
            if (
              pr.pin &&
              pinsUp &&
              Math.min(lam[i], lam[i + 1]) < S.forkLen - 1e-6 &&
              (S.bend || c > -0.1)
            )
              continue;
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
