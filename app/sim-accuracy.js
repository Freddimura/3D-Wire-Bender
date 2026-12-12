/* Wire Bender planner (sim.js), part: the predicted accuracy of a part (Monte Carlo over the machine's errors).
   No DOM; also runs in Node and in the planning worker. Split out of sim.js along its sections: the code is
   unchanged, sim.js loads it and re-exports what its callers use. */
(function (root) {
  'use strict';
  const load = typeof require !== 'undefined' ? require : null;
  const { add, clamp, cross, DEG, dot, len, mul, norm, perp, rotAx, sub, wrap180 } =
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
    const build = (dth, dph, dL) => {
      let D = d[0].slice(),
        u = null,
        v = null,
        pos = [0, 0, 0];
      const out = [pos.slice()];
      {
        let ax = null;
        for (let i = 1; i < m; i++) {
          const c0 = cross(d[i - 1], d[i]);
          if (len(c0) > 1e-9) {
            ax = norm(c0);
            break;
          }
        }
        u = ax || perp(D);
        v = cross(D, u);
      }
      for (let j = 0; j < m; j++) {
        pos = add(pos, mul(D, L[j] + dL[j]));
        out.push(pos.slice());
        if (j < m - 1) {
          const i = j,
            a = th[i] + dth[i];
          if (th[i] === 0 && !dth[i]) continue;
          const ax = add(mul(u, Math.cos(ph[i] + dph[i])), mul(v, Math.sin(ph[i] + dph[i])));
          D = rotAx(D, ax, a);
          u = rotAx(u, ax, a);
          v = rotAx(v, ax, a);
        }
      }
      return out;
    };
    const ref = build(
      th.map(() => 0),
      ph.map(() => 0),
      L.map(() => 0),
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
    const run = (N, use) => {
      const far = [],
        worst = [],
        ends = [],
        lens = L.map(() => []),
        angs = th.map(() => []);
      for (let k = 0; k < N; k++) {
        const dth = th.map((a) => (a > 0 && use.a ? gau() * sa : 0)),
          dph = th.map((a) => (a > 0 && use.r ? gau() * sr : 0)),
          dL = L.map((_, j) => (use.f ? gau() * legSd(j) : 0));
        const q = build(dth, dph, dL);
        far.push(dist(q[m], ref[m]));
        let w = 0;
        for (let i = 0; i <= m; i++) w = Math.max(w, dist(q[i], ref[i]));
        worst.push(w);
        ends.push(dist(q[m], q[0]) - dist(ref[m], ref[0]));
        dL.forEach((e, j) => lens[j].push(e));
        dth.forEach((e, i) => angs[i].push(e / DEG));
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
