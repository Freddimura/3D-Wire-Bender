/* Wire Bender planner (sim.js), part: part geometry: the bend list from the bend points, stepped curves, CAM geometry, shape recognition and points along the wire.
   No DOM; also runs in Node and in the planning worker. Split out of sim.js along its sections: the code is
   unchanged, sim.js loads it and re-exports what its callers use. */
(function (root) {
  'use strict';
  const load = typeof require !== 'undefined' ? require : null;
  const { add, axpy, clamp, cross, DEG, dot, len, mul, norm, perp, rotAx, sub, wrap180 } =
    root.WBSimVector || load('./sim-vector.js');

  /* ---------------- part geometry -> bend list ---------------- */
  function prepPart(part) {
    /* the points, with their index in the part (idx) and their bend radius (rad) */
    const P = /** @type {any[] & {idx?: number[], rad?: number[]}} */ ([]),
      idx = [],
      rad = [];
    ((part && part.pts) || []).forEach((q, k) => {
      const v = [+q.x, +q.y, +q.z];
      if (!v.every(isFinite)) return;
      if (!P.length || len(sub(v, P[P.length - 1])) > 1e-6) {
        P.push(v);
        idx.push(k);
        rad.push(+q.r || 0);
      }
    });
    for (let i = 1; i < P.length - 1;) {
      const a = norm(sub(P[i], P[i - 1])),
        b = norm(sub(P[i + 1], P[i]));
      if (dot(a, b) > Math.cos(0.05 * DEG)) {
        P.splice(i, 1);
        idx.splice(i, 1);
        rad.splice(i, 1);
      } else i++;
    }
    P.idx = idx;
    P.rad = rad;
    return P;
  }
  /**
   * How much of the straights beside it a bend takes up on each side (mm): from the bend point to where its arc begins.
   * @param {any} Pts the bend points (prepPart)
   * @param {number} i which one; the two ends take up nothing
   * @param {number} R the radius it is made with (mm)
   * @returns {number}
   */
  function tangentLength(Pts, i, R) {
    if (i < 1 || i > Pts.length - 2) return 0;
    const a = norm(sub(Pts[i], Pts[i - 1])),
      b = norm(sub(Pts[i + 1], Pts[i]));
    return R * Math.tan(Math.min(Math.acos(clamp(dot(a, b), -1, 1)), 179.5 * DEG) / 2);
  }
  /* Step bending: a bend drawn with a radius larger than the machine's is made as N small bends with short feeds
   between them. The small bends sit on the polygon whose sides touch the drawn arc (circumscribed), so the wire
   runs tangent to the arc in the middle of every step and enters and leaves it exactly where the drawing does.
   N comes from the deviation tolerance (the corners of the polygon, softened by the machine radius), a maximum
   step angle, and a minimum feed between steps. */
  function stepPlan(R, th, T, P) {
    const dR = R - T.Rc;
    if (!(dR > 0.05) || th < 0.5 * DEG) return null;
    let dl = 2 * Math.acos(dR / (dR + Math.max(0.005, P.stepTol)));
    dl = Math.min(dl, Math.max(0.5, P.stepMax) * DEG);
    dl = Math.max(dl, 2 * Math.atan(Math.max(0.05, P.stepMinFeed) / (2 * dR)));
    const N = Math.min(360, Math.max(2, Math.ceil(th / dl - 1e-9))),
      d = th / N;
    return { N, d, dev: dR * (1 / Math.cos(d / 2) - 1), feed: 2 * dR * Math.tan(d / 2) };
  }
  /* the curves of a part: for each bend point made in steps its directions, angle and steps, and how far from the point
     (reach, mm) its first and last step are; else null */
  function curvesOf(Pts, T, P) {
    return Pts.map((q, i) => {
      if (i < 1 || i > Pts.length - 2) return null;
      const R = Pts.rad[i],
        a = norm(sub(q, Pts[i - 1])),
        b = norm(sub(Pts[i + 1], q)),
        th = Math.acos(clamp(dot(a, b), -1, 1)),
        sp = th < 179 * DEG ? stepPlan(R, th, T, P) : null;
      return sp && { R, a, b, th, sp, reach: R * (Math.tan(th / 2) - Math.tan(sp.d / 2)) };
    });
  }
  /* Takes out the curves that don't fit between the points beside them, the larger of two first, and returns their
     points: the wire would run back from the end of one curve to the start of the next. */
  function takeOutUnfit(Pts, curves) {
    const unfit = [],
      reach = (i) => (curves[i] ? curves[i].reach : 0);
    for (let i = 0; i + 1 < Pts.length; i++)
      while (reach(i) + reach(i + 1) >= len(sub(Pts[i + 1], Pts[i]))) {
        const k = reach(i) > reach(i + 1) ? i : i + 1;
        curves[k] = null;
        unfit.push(Pts.idx[k]);
      }
    return unfit;
  }
  /* The bends the machine makes: a curve becomes its steps. A curve that doesn't fit stays one bend with the machine's
     radius (its point is in out.unfit, and the plan names it as an error). */
  function expandSteps(Pts, T, P) {
    const out =
        /** @type {any[] & {idx?: any[], step?: any[], info?: any[], unfit?: number[]}} */ ([
          Pts[0],
        ]),
      idx = [Pts.idx[0]],
      step = [null],
      info = [],
      curves = curvesOf(Pts, T, P);
    out.unfit = takeOutUnfit(Pts, curves);
    for (let i = 1; i < Pts.length - 1; i++) {
      if (!curves[i]) {
        out.push(Pts[i]);
        idx.push(Pts.idx[i]);
        step.push(null);
        continue;
      }
      const { R, a, b, th, sp } = curves[i],
        n = norm(cross(a, b)),
        tR = R * Math.tan(th / 2),
        h = R * Math.tan(sp.d / 2);
      let q = axpy(Pts[i], a, -tR + h),
        dir = a;
      for (let k = 1; k <= sp.N; k++) {
        out.push(q);
        idx.push(Pts.idx[i]);
        step.push({ k, N: sp.N, R, dev: sp.dev, feed: sp.feed, deg: th / DEG });
        if (k < sp.N) {
          dir = norm(rotAx(dir, n, sp.d));
          q = axpy(q, dir, 2 * h);
        }
      }
      info.push({ pt: Pts.idx[i], N: sp.N, R, dev: sp.dev, feed: sp.feed, deg: th / DEG });
    }
    out.push(Pts[Pts.length - 1]);
    idx.push(Pts.idx[Pts.length - 1]);
    step.push(null);
    out.idx = idx;
    out.step = step;
    out.info = info;
    return out;
  }
  function camGeometry(Pts, T) {
    const n = Pts.length,
      d = [],
      L = [];
    for (let j = 0; j < n - 1; j++) {
      const v = sub(Pts[j + 1], Pts[j]);
      L.push(len(v));
      d.push(norm(v));
    }
    const th = [0],
      t = [0];
    for (let i = 1; i < n - 1; i++) {
      const a = Math.acos(clamp(dot(d[i - 1], d[i]), -1, 1));
      th.push(a);
      t.push(T.Rc * Math.tan(Math.min(a, 179.5 * DEG) / 2));
    }
    th.push(0);
    t.push(0);
    const s = L.map((l, j) => l - t[j] - t[j + 1]);
    const b = [],
      e = [0];
    for (let i = 1; i < n - 1; i++) {
      b[i] = e[i - 1] + s[i - 1];
      e[i] = b[i] + T.Rc * th[i];
    }
    const U = n > 1 ? e[n - 2] + s[n - 2] : 0;
    /* material frames by parallel transport from the machine end (the wire never twists) */
    const nv = [];
    if (n > 1) {
      nv[n - 2] = perp(d[n - 2]);
      for (let j = n - 2; j >= 1; j--) {
        const k = cross(d[j], d[j - 1]),
          sk = len(k);
        nv[j - 1] =
          sk > 1e-12
            ? norm(rotAx(nv[j], mul(k, 1 / sk), Math.atan2(sk, dot(d[j], d[j - 1]))))
            : nv[j].slice();
      }
    }
    const a = [];
    for (let i = 1; i < n - 1; i++) {
      const w = mul(d[i - 1], -1),
        bi = cross(d[i], nv[i]);
      a[i] = Math.atan2(-dot(w, bi), dot(w, nv[i])) / DEG;
    }
    return { n, d, L, th, t, s, b, e, U, nv, a };
  }

  /* ---------- shape recognition ----------
   From the drawing alone (no machine): how many bends, whether they lie in one plane, whether they all turn the same way
   (U, closed frame / rectangle) or alternate (Z, zigzag), hooks (a last bend over 120°), coils (step-bent curves) and 3D
   parts. The kind picks which side patterns the planner tries first; the signature finds proven sequences of the same
   shape (same angles, bend planes and leg proportions) made before. */
  function shapeOf(base, T) {
    const G = camGeometry(base, T),
      nb = G.n - 2,
      th = G.th.slice(1, nb + 1).map((a) => a / DEG),
      as = G.a.slice(1, nb + 1);
    if (nb < 1) return { kind: 'straight', label: 'a straight piece', nb, sig: 's' };
    const rel = [];
    for (let i = 1; i < nb; i++) rel.push(wrap180(as[i] - as[i - 1]));
    const planar = rel.every((r) => Math.abs(r) < 8 || Math.abs(Math.abs(r) - 180) < 8),
      same = planar && rel.every((r) => Math.abs(r) < 8),
      alt = planar && nb > 1 && rel.every((r) => Math.abs(Math.abs(r) - 180) < 8);
    const tot = th.reduce((a, b) => a + b, 0),
      step = !!(base.step && base.step.some(Boolean)) || (base.rad || []).some((r) => r > T.Rc * 3);
    let kind, label;
    if (step) ((kind = 'coil'), (label = 'a coil or curve (step bent)'));
    else if (nb === 1)
      ((kind = th[0] > 120 ? 'hook' : 'L'), (label = th[0] > 120 ? 'a hook' : 'an L bend'));
    else if (same && nb >= 3 && tot >= 260)
      ((kind = 'frame'), (label = tot >= 350 ? 'a closed frame' : 'a rectangle / frame'));
    else if (same && nb === 2) ((kind = 'U'), (label = 'a U-bend'));
    else if (same) ((kind = 'C'), (label = 'a channel (bends all one way)'));
    else if (alt && nb === 2) ((kind = 'Z'), (label = 'a Z-bend'));
    else if (alt) ((kind = 'zigzag'), (label = 'a zigzag'));
    else if (planar) ((kind = 'planar'), (label = 'a flat part'));
    else ((kind = '3d'), (label = 'a 3D part'));
    if (kind !== 'coil' && th[nb - 1] > 120 && nb > 1 && kind !== 'frame')
      label += ' with a hook at the end';
    const Ls = G.L,
      tl = Ls.reduce((a, b) => a + b, 0) || 1;
    const sig = [
      nb,
      th.map((a) => Math.round(a / 5) * 5).join(','),
      rel.map((r) => Math.round(r / 15) * 15).join(','),
      Ls.map((l) => Math.round((l / tl) * 20)).join(','),
      Math.round(+T.wireD * 4),
    ].join('|');
    return { kind, label, nb, planar, sig };
  }
  /* side patterns to try first, per shape: one side for all bends where they all turn one way, alternating where they alternate */
  function shapeSeeds(sh, nb) {
    const all = (v) => Array(nb).fill(v),
      alt = (v) => Array.from({ length: nb }, (_, i) => (i % 2 ? -v : v));
    const sets = {
      U: [all(1), all(-1)],
      C: [all(1), all(-1)],
      frame: [all(1), all(-1)],
      Z: [alt(1), alt(-1)],
      zigzag: [alt(1), alt(-1)],
      planar: [all(1), alt(1)],
      hook: [all(1), all(-1)],
      L: [],
    };
    return (sets[sh.kind] || []).map((sd) => ({ sides: sd, why: sh.kind }));
  }
  /* expected final position of the design in the machine (tail end at the nozzle exit) */
  function designToMachine(G, Pts, rho) {
    const n = G.n,
      dn = G.d[n - 2],
      nn = G.nv[n - 2],
      bn = cross(dn, nn),
      cr = Math.cos(rho * DEG),
      sr = Math.sin(rho * DEG);
    const Y = [0, cr, sr],
      Xm = [-1, 0, 0],
      Bm = cross(Xm, Y),
      o = Pts[n - 1];
    return (q) => {
      const v = sub(q, o),
        a = dot(v, dn),
        b = dot(v, nn),
        c = dot(v, bn);
      return add(add(mul(Xm, a), mul(Y, b)), mul(Bm, c));
    };
  }
  function materialPoints(G, Pts) {
    const out = [],
      n = G.n;
    for (let j = 0; j < n - 1; j++) {
      if (G.s[j] > 1e-6)
        for (const f of [0.5]) {
          out.push({ u: G.e[j] + G.s[j] * f, p: axpy(Pts[j], G.d[j], G.t[j] + G.s[j] * f) });
        }
      if (j >= 1 && G.th[j] > 1e-6) {
        const bis = norm(sub(G.d[j], G.d[j - 1]));
        out.push({
          u: (G.b[j] + G.e[j]) / 2,
          p: axpy(Pts[j], bis, G.Rc / Math.cos(G.th[j] / 2) - G.Rc),
        });
      }
    }
    out.push({ u: 0, p: Pts[0] });
    out.push({ u: G.U, p: Pts[n - 1] });
    return out;
  }
  function pointAtLam(W, l) {
    const L = W.lam;
    if (l <= L[0]) return W.p[0];
    for (let i = 0; i < L.length - 1; i++)
      if (l <= L[i + 1] + 1e-9) {
        const f = (l - L[i]) / Math.max(1e-12, L[i + 1] - L[i]);
        return axpy(W.p[i], sub(W.p[i + 1], W.p[i]), clamp(f, 0, 1));
      }
    return W.p[W.p.length - 1];
  }

  const API = {
    camGeometry,
    designToMachine,
    expandSteps,
    materialPoints,
    pointAtLam,
    prepPart,
    shapeOf,
    shapeSeeds,
    stepPlan,
    tangentLength,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.WBSimPart = API;
})(typeof window !== 'undefined' ? window : globalThis);
