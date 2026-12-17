/* Wire Bender planner (sim.js), part: wire kinematics: feeding, the fork and pins around the wire, and the wire bent round the die.
   No DOM; also runs in Node and in the planning worker. Split out of sim.js along its sections: the code is
   unchanged, sim.js loads it and re-exports what its callers use. */
(function (root) {
  'use strict';
  const load = typeof require !== 'undefined' ? require : null;
  const { DEG, onAx } = root.WBSimVector || load('./sim-vector.js');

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
    return { p, lam };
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
  /* fork angle: the disc angle at which both pins are the same distance from the wire (the fork centred on it) */
  function pinGaps(xy, z, T, P) {
    const r = P.pinR,
      a1 = (z + P.pinAng) * DEG,
      a2 = (z - P.pinAng) * DEG,
      p1 = [r * Math.cos(a1), r * Math.sin(a1)],
      p2 = [r * Math.cos(a2), r * Math.sin(a2)];
    const dl = (p) => {
      let b = Infinity;
      for (const [a, c] of xy) {
        const ux = c[0] - a[0],
          uy = c[1] - a[1],
          l2 = ux * ux + uy * uy;
        let t = l2 ? ((p[0] - a[0]) * ux + (p[1] - a[1]) * uy) / l2 : 0;
        t = Math.max(0, Math.min(1, t));
        const d = Math.hypot(a[0] + ux * t - p[0], a[1] + uy * t - p[1]);
        if (d < b) b = d;
      }
      return b;
    };
    return [dl(p1) - T.hr - T.wr, dl(p2) - T.hr - T.wr];
  }
  /* wire segments in the bend plane (head frame), as 2D pairs */
  function forkXY(W, A, P) {
    const ca = Math.cos(A * DEG),
      sa = Math.sin(A * DEG),
      H = (p) => [p[0], p[1] * ca + p[2] * sa, -p[1] * sa + p[2] * ca],
      out = [];
    for (let i = 0; i < W.p.length - 1; i++) {
      const a = H(W.p[i]),
        b = H(W.p[i + 1]);
      if (Math.abs(a[2]) < 3 && Math.abs(b[2]) < 3)
        out.push([
          [a[0], a[1]],
          [b[0], b[1]],
        ]);
    }
    return out;
  }
  function balanceFork(xy, z0, T, P) {
    if (xy.length < 2) return z0;
    let lo = z0 - 15,
      hi = z0 + 15;
    const f = (z) => {
      const g = pinGaps(xy, z, T, P);
      return g[0] - g[1];
    };
    let flo = f(lo),
      fhi = f(hi);
    if (flo * fhi > 0) return z0;
    for (let k = 0; k < 40; k++) {
      const m = (lo + hi) / 2,
        fm = f(m);
      if (fm * flo <= 0) {
        hi = m;
        fhi = fm;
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
    return balanceFork(forkXY(W, A, P), c.ang, T, P);
  }
  /* Step bends use the shifted pins: only the pushing pin is next to the wire (the other is 2 x pinAng behind),
   so any curve works. Find the pusher angle that leaves gap gs to the wire on the outside of the bend (side s),
   and the angle where it touches. Returns {zs (disc), lost (deg from zs to contact)} */
  function pusherAlign(W, A, s, gs, T, P) {
    const xy = forkXY(W, A, P),
      c = crossAt(W, A, P.pinR);
    const w0 = c && Math.abs(c.ang) < 60 ? c.ang : 0;
    const g = (z) => {
      const r = P.pinR,
        a = z * DEG,
        p = [r * Math.cos(a), r * Math.sin(a)];
      let b = Infinity;
      for (const [u, v] of xy) {
        const ux = v[0] - u[0],
          uy = v[1] - u[1],
          l2 = ux * ux + uy * uy;
        let t = l2 ? ((p[0] - u[0]) * ux + (p[1] - u[1]) * uy) / l2 : 0;
        t = Math.max(0, Math.min(1, t));
        const d = Math.hypot(u[0] + ux * t - p[0], u[1] + uy * t - p[1]);
        if (d < b) b = d;
      }
      return b - T.hr - T.wr;
    };
    const solve = (target) => {
      let near = w0,
        far = w0 - s * 70;
      if (g(far) < target) return far;
      for (let k = 0; k < 50; k++) {
        const m = (near + far) / 2;
        if (g(m) >= target) far = m;
        else near = m;
      }
      return far;
    };
    const zp = solve(gs),
      zt = solve(0);
    return { zs: zp - s * P.pinAng, lost: Math.abs(zp - zt), zp };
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
    return { p, lam };
  }

  const API = { axisEnd, bentW, crossAt, feedW, forkAngle, forkReach, lamMax, pusherAlign };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.WBSimKinematics = API;
})(typeof window !== 'undefined' ? window : globalThis);
