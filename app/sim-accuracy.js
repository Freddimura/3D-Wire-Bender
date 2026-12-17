/* Wire Bender planner (sim.js), part: the predicted accuracy of a part (Monte Carlo over the machine's errors).
   No DOM; also runs in Node and in the planning worker. Split out of sim.js along its sections: the code is
   unchanged, sim.js loads it and re-exports what its callers use. */
(function (root) {
  'use strict';
  const load = typeof require !== 'undefined' ? require : null;
  const { clamp, cross, DEG, dot, len, norm, perp, rotAx, sub, wrap180 } =
    root.WBSimVector || load('./sim-vector.js');

  /* ---------- predicted accuracy (Monte Carlo) ----------
   The part is rebuilt a few hundred times from its legs, bend angles and bend planes with random machine errors:
   bend angle scatter sa (learned springback scatter, or a typical value), bend plane (head) scatter sr, feed error
   sf0 + sfp·L per leg, the lead-in leg after the trim cut (slead) and the leg cut off the rod (scut). Each rebuild starts
   on the first leg with the first bend plane as datum. Returns, per dimension, the half width that 95 % of parts stay
   within, plus the far-end position, the worst corner and how much each error source contributes. Same seed every time,
   so the numbers don't jump between runs. */
  function tolPredict(part, o = {}) {
    const dist = (a, b) => len(sub(a, b)),
      p = (part.pts || []).map((q) => [+q.x, +q.y, +q.z]),
      m = p.length - 1;
    if (m < 1) return null;
    const L = [],
      d = [];
    for (let j = 0; j < m; j++) {
      const v = sub(p[j + 1], p[j]);
      L.push(len(v));
      d.push(len(v) > 1e-9 ? norm(v) : [1, 0, 0]);
    }
    /* design: bend angle and bend-axis angle (in the transported frame) at each inner point */
    const th = [],
      ph = [];
    {
      let u = perp(d[0]),
        v = cross(d[0], u),
        first = true;
      for (let i = 1; i < m; i++) {
        const dp = d[i - 1],
          a = Math.acos(clamp(dot(dp, d[i]), -1, 1));
        let ax = cross(dp, d[i]);
        if (len(ax) < 1e-9) {
          th.push(0);
          ph.push(0);
          continue;
        }
        ax = norm(ax);
        if (first) {
          u = ax;
          v = cross(dp, u);
          first = false;
        }
        th.push(a);
        ph.push(Math.atan2(dot(ax, v), dot(ax, u)));
        u = rotAx(u, ax, a);
        v = rotAx(v, ax, a);
      }
    }
    let initUx = 0,
      initUy = 0,
      initUz = 0,
      initVx = 0,
      initVy = 0,
      initVz = 0;
    {
      let ax = null;
      for (let i = 1; i < m; i++) {
        const c0 = cross(d[i - 1], d[i]);
        if (len(c0) > 1e-9) {
          ax = norm(c0);
          break;
        }
      }
      const u0 = ax || perp(d[0]),
        v0 = cross(d[0], u0);
      initUx = u0[0];
      initUy = u0[1];
      initUz = u0[2];
      initVx = v0[0];
      initVy = v0[1];
      initVz = v0[2];
    }
    /* Scalar rebuild into flat Float64Array [x0,y0,z0, ...]: avoids allocating ~60 arrays per Monte Carlo sample. */
    const buildFlat = (dth, dph, dL, out) => {
      let Dx = d[0][0],
        Dy = d[0][1],
        Dz = d[0][2],
        ux = initUx,
        uy = initUy,
        uz = initUz,
        vx = initVx,
        vy = initVy,
        vz = initVz,
        px = 0,
        py = 0,
        pz = 0;
      out[0] = 0;
      out[1] = 0;
      out[2] = 0;
      for (let j = 0; j < m; j++) {
        const lenJ = L[j] + dL[j];
        px += Dx * lenJ;
        py += Dy * lenJ;
        pz += Dz * lenJ;
        const o3 = (j + 1) * 3;
        out[o3] = px;
        out[o3 + 1] = py;
        out[o3 + 2] = pz;
        if (j < m - 1) {
          const a = th[j] + dth[j];
          if (th[j] === 0 && !dth[j]) continue;
          const phi = ph[j] + dph[j],
            cp = Math.cos(phi),
            sp = Math.sin(phi),
            kx = ux * cp + vx * sp,
            ky = uy * cp + vy * sp,
            kz = uz * cp + vz * sp,
            ca = Math.cos(a),
            sa = Math.sin(a),
            c1 = 1 - ca;
          let kd = (kx * Dx + ky * Dy + kz * Dz) * c1;
          let rx = Dx * ca + (ky * Dz - kz * Dy) * sa + kx * kd,
            ry = Dy * ca + (kz * Dx - kx * Dz) * sa + ky * kd,
            rz = Dz * ca + (kx * Dy - ky * Dx) * sa + kz * kd;
          Dx = rx;
          Dy = ry;
          Dz = rz;
          kd = (kx * ux + ky * uy + kz * uz) * c1;
          rx = ux * ca + (ky * uz - kz * uy) * sa + kx * kd;
          ry = uy * ca + (kz * ux - kx * uz) * sa + ky * kd;
          rz = uz * ca + (kx * uy - ky * ux) * sa + kz * kd;
          ux = rx;
          uy = ry;
          uz = rz;
          kd = (kx * vx + ky * vy + kz * vz) * c1;
          rx = vx * ca + (ky * vz - kz * vy) * sa + kx * kd;
          ry = vy * ca + (kz * vx - kx * vz) * sa + ky * kd;
          rz = vz * ca + (kx * vy - ky * vx) * sa + kz * kd;
          vx = rx;
          vy = ry;
          vz = rz;
        }
      }
    };
    const refFlat = new Float64Array((m + 1) * 3),
      qFlat = new Float64Array((m + 1) * 3),
      dthBuf = new Float64Array(Math.max(0, m - 1)),
      dphBuf = new Float64Array(Math.max(0, m - 1)),
      dLBuf = new Float64Array(m);
    buildFlat(dthBuf, dphBuf, dLBuf, refFlat);
    const ref = [];
    for (let i = 0; i <= m; i++) ref.push([refFlat[i * 3], refFlat[i * 3 + 1], refFlat[i * 3 + 2]]);
    const refEndD = Math.sqrt(
      refFlat[m * 3] * refFlat[m * 3] +
        refFlat[m * 3 + 1] * refFlat[m * 3 + 1] +
        refFlat[m * 3 + 2] * refFlat[m * 3 + 2],
    );
    const sa = (+o.sa || 0.8) * DEG,
      sr = (o.sr != null ? +o.sr : 0.3) * DEG,
      sf0 = o.sf0 != null ? +o.sf0 : 0.1,
      sfp = (o.sfp != null ? +o.sfp : 0.2) / 100,
      scut = o.scut != null ? +o.scut : 0.5,
      slead = o.slead != null ? +o.slead : 0.2;
    const cutLeg = o.rev ? 0 : m - 1,
      leadLeg = o.rev ? m - 1 : 0,
      is3D = th.some(
        (a, i) =>
          a > 0 &&
          i > 0 &&
          Math.abs(wrap180((ph[i] - ph[i - 1]) / DEG)) > 2 &&
          Math.abs(Math.abs(wrap180((ph[i] - ph[i - 1]) / DEG)) - 180) > 2,
      );
    const legSd = (j) =>
      Math.hypot(sf0, sfp * L[j], j === cutLeg ? scut : 0, j === leadLeg && m > 1 ? slead : 0);
    let seed = 12345;
    const rnd = () => {
        seed = (seed * 16807) % 2147483647;
        return seed / 2147483647;
      },
      gau = () => {
        let u1 = rnd();
        if (u1 < 1e-12) u1 = 1e-12;
        return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * rnd());
      };
    const legSds = L.map((_, j) => legSd(j));
    const run = (N, use) => {
      const far = new Array(N),
        worst = new Array(N),
        ends = new Array(N),
        lens = L.map(() => new Array(N)),
        angs = th.map(() => new Array(N)),
        nb = th.length,
        m3 = m * 3,
        rx = refFlat[m3],
        ry = refFlat[m3 + 1],
        rz = refFlat[m3 + 2];
      for (let k = 0; k < N; k++) {
        for (let i = 0; i < nb; i++) dthBuf[i] = th[i] > 0 && use.a ? gau() * sa : 0;
        for (let i = 0; i < nb; i++) dphBuf[i] = th[i] > 0 && use.r ? gau() * sr : 0;
        for (let j = 0; j < m; j++) dLBuf[j] = use.f ? gau() * legSds[j] : 0;
        buildFlat(dthBuf, dphBuf, dLBuf, qFlat);
        const fx = qFlat[m3] - rx,
          fy = qFlat[m3 + 1] - ry,
          fz = qFlat[m3 + 2] - rz;
        far[k] = Math.sqrt(fx * fx + fy * fy + fz * fz);
        let w = 0;
        for (let i = 0; i <= m; i++) {
          const o3 = i * 3,
            ex = qFlat[o3] - refFlat[o3],
            ey = qFlat[o3 + 1] - refFlat[o3 + 1],
            ez = qFlat[o3 + 2] - refFlat[o3 + 2],
            dd = Math.sqrt(ex * ex + ey * ey + ez * ez);
          if (dd > w) w = dd;
        }
        worst[k] = w;
        const qx = qFlat[m3],
          qy = qFlat[m3 + 1],
          qz = qFlat[m3 + 2];
        ends[k] = Math.sqrt(qx * qx + qy * qy + qz * qz) - refEndD;
        for (let j = 0; j < m; j++) lens[j][k] = dLBuf[j];
        for (let i = 0; i < nb; i++) angs[i][k] = dthBuf[i] / DEG;
      }
      return { far, worst, ends, lens, angs };
    };
    const N = +o.n || 400,
      pct = (a, f) => {
        const s2 = a.map(Math.abs).sort((x, y) => x - y);
        return s2[Math.min(s2.length - 1, Math.floor(f * s2.length))] || 0;
      };
    const all = run(N, { a: 1, r: 1, f: 1 }),
      crit = o.crit || {},
      tolLen = o.tolLen,
      tolAng = o.tolAng;
    const dims = [];
    L.forEach((l, j) => {
      const hw = pct(all.lens[j], 0.95),
        c = !!crit['len:' + j],
        tl = isFinite(+tolLen) ? +tolLen : null;
      dims.push({
        kind: 'len',
        i: j,
        label: `Length ${j}–${j + 1}`,
        design: l,
        hw,
        crit: c,
        tol: tl,
        ok: tl == null ? null : hw <= tl,
        cut: j === cutLeg,
        lead: j === leadLeg,
      });
    });
    th.forEach((a, i) => {
      if (!(a > 0)) return;
      const hw = pct(all.angs[i], 0.95),
        c = !!crit['ang:' + (i + 1)],
        tl = isFinite(+tolAng) ? +tolAng : null;
      dims.push({
        kind: 'ang',
        i: i + 1,
        label: `Bend ${i + 1} angle`,
        design: a / DEG,
        hw,
        crit: c,
        tol: tl,
        ok: tl == null ? null : hw <= tl,
      });
    });
    const endD = dist(ref[m], ref[0]),
      Ltot = L.reduce((a, b) => a + b, 0),
      closed = endD < Math.max(0.15 * Ltot, 8 * (+o.wireD || 2)) && m >= 3;
    const endHw = pct(all.ends, 0.95);
    dims.push({
      kind: 'ends',
      label: closed ? 'Closing gap' : 'End to end',
      design: endD,
      hw: endHw,
      crit: !!crit.ends,
      tol: isFinite(+tolLen) ? +tolLen : null,
      ok: isFinite(+tolLen) ? endHw <= +tolLen : null,
    });
    /* what limits it: the far-end spread with one error source at a time */
    const src = {
        springback: run(200, { a: 1 }),
        plane: is3D ? run(200, { r: 1 }) : null,
        feed: run(200, { f: 1 }),
      },
      var0 = {};
    let vs = 0;
    for (const k in src)
      if (src[k]) {
        const f = src[k].far,
          v = f.reduce((a, x) => a + x * x, 0) / f.length;
        var0[k] = v;
        vs += v;
      }
    const share = Object.fromEntries(
      Object.entries(var0).map(([k, v]) => [k, vs > 0 ? v / vs : 0]),
    );
    return {
      n: N,
      inputs: { sa: sa / DEG, sr: sr / DEG, sf0, sfp: sfp * 100, scut, slead },
      dims,
      far: pct(all.far, 0.95),
      worst: pct(all.worst, 0.95),
      closed,
      cutLeg,
      leadLeg,
      share,
      is3D,
    };
  }

  const API = { tolPredict };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.WBSimAccuracy = API;
})(typeof window !== 'undefined' ? window : globalThis);
