/* Wire Bender planner (sim.js), part: the predicted accuracy of a part (Monte Carlo over the machine's errors).
   No DOM; also runs in Node and in the planning worker. */
(function (root) {
  'use strict';
  const load = typeof require !== 'undefined' ? require : null;
  const { clamp, cross, DEG, dot, len, norm, perp, rotAx, sub, wrap180 } =
    root.WBSimVector || load('./sim-vector.js');

  /* ---------------- normally distributed random numbers ---------------- */
  /* Every prediction uses the same sequence from the same seed, so the numbers are worked out once and kept. */
  const SEED = 12345,
    ROOM = 1 << 12,
    KEPT = 1 << 18; // a very long part needs more: those are not kept
  let normals = new Float64Array(ROOM),
    known = 0,
    seed = SEED;
  function random() {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  }
  /* a list that starts with the first n of them */
  function normalNumbers(n) {
    if (n > normals.length) {
      const more = new Float64Array(Math.max(n, 2 * normals.length));
      more.set(normals);
      normals = more;
    }
    const list = normals;
    for (; known < n; known++) {
      let u1 = random();
      if (u1 < 1e-12) u1 = 1e-12;
      list[known] = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * random());
    }
    if (n > KEPT) {
      normals = new Float64Array(ROOM);
      known = 0;
      seed = SEED;
    }
    return list;
  }
  /* the size that a share f of the numbers stay below: number floor(f * n) in order of size, found without sorting the
     rest. Changes the order of the list. */
  function percentile(a, f) {
    const k = Math.min(a.length - 1, Math.floor(f * a.length));
    for (let i = 0; i < a.length; i++) a[i] = Math.abs(a[i]);
    let lo = 0,
      hi = a.length - 1;
    while (lo < hi) {
      const pivot = a[(lo + hi) >> 1];
      let i = lo,
        j = hi;
      while (i <= j) {
        while (a[i] < pivot) i++;
        while (a[j] > pivot) j--;
        if (i <= j) {
          const x = a[i];
          a[i++] = a[j];
          a[j--] = x;
        }
      }
      if (k <= j) hi = j;
      else if (k >= i) lo = i;
      else break;
    }
    return a[k] || 0;
  }

  /* ---------------- the part as legs, bend angles and bend planes ---------------- */
  /* th: bend angle, ph: angle of the bend's axis (in the frame carried along the wire) at each inner point; dir: the way
     each leg goes; u, v: the frame at the start, u on the first bend's axis */
  function shapeOf(points) {
    const legs = [],
      dir = [];
    for (let j = 0; j + 1 < points.length; j++) {
      const way = sub(points[j + 1], points[j]),
        l = len(way);
      legs.push(l);
      dir.push(l > 1e-9 ? norm(way) : [1, 0, 0]);
    }
    const th = [],
      ph = [];
    let start = null,
      u = perp(dir[0]),
      v = cross(dir[0], u);
    for (let i = 1; i < dir.length; i++) {
      const before = dir[i - 1],
        across = cross(before, dir[i]);
      if (len(across) < 1e-9) {
        if (dot(before, dir[i]) < -1 + 1e-9) {
          const axis = perp(before);
          if (!start) {
            start = axis;
            u = axis;
            v = cross(before, u);
          }
          th.push(Math.PI);
          ph.push(Math.atan2(dot(axis, v), dot(axis, u)));
          u = rotAx(u, axis, Math.PI);
          v = rotAx(v, axis, Math.PI);
        } else {
          th.push(0);
          ph.push(0);
        }
        continue;
      }
      const axis = norm(across),
        angle = Math.acos(clamp(dot(before, dir[i]), -1, 1));
      if (!start) {
        start = axis;
        u = axis;
        v = cross(before, u);
      }
      th.push(angle);
      ph.push(Math.atan2(dot(axis, v), dot(axis, u)));
      u = rotAx(u, axis, angle);
      v = rotAx(v, axis, angle);
    }
    const u0 = start || perp(dir[0]);
    return { legs, dir, th, ph, u: u0, v: cross(dir[0], u0) };
  }
  /* are there bends in more than one plane? */
  function hasTurns(th, ph) {
    return th.some((a, i) => {
      if (!(a > 0 && i > 0)) return false;
      const turn = Math.abs(wrap180((ph[i] - ph[i - 1]) / DEG));
      return turn > 2 && Math.abs(turn - 180) > 2;
    });
  }

  /* ---------------- the part made again and again ---------------- */
  /* A run rebuilds the part n times. Which errors it has: a bend angles, r bend planes, f legs. Random numbers are taken
     in this order for each rebuild: the bend angles, the planes, the legs. */
  class Rebuilds {
    /**
     * @param {ReturnType<typeof shapeOf>} shape
     * @param {{angle: number, plane: number, legs: number[]}} spread standard deviations (rad, mm)
     */
    constructor(shape, spread) {
      const m = shape.legs.length,
        nb = m - 1;
      this.shape = shape;
      this.spread = spread;
      this.used = 0; // random numbers used so far
      this.bent = shape.th.filter((a) => a > 0).length;
      this.m = m;
      this.ref = new Float64Array(3 * (m + 1)); // the corners without errors
      this.out = new Float64Array(3 * (m + 1)); // and of the last rebuild
      this.dth = new Float64Array(nb);
      this.dph = new Float64Array(nb);
      this.dl = new Float64Array(m);
      this.trig = new Float64Array(4 * nb); // cosine and sine of each plane and angle without errors
      for (let i = 0; i < nb; i++) {
        this.trig[4 * i] = Math.cos(shape.ph[i]);
        this.trig[4 * i + 1] = Math.sin(shape.ph[i]);
        this.trig[4 * i + 2] = Math.cos(shape.th[i]);
        this.trig[4 * i + 3] = Math.sin(shape.th[i]);
      }
      this.ways = new Float64Array(3 * m); // the way each leg goes without errors
      this.build(this.ref, this.ways);
    }
    /* the corners with the errors in dth, dph and dl */
    build(out, ways) {
      const { shape, dth, dph, dl, trig, m } = this,
        { legs, th, ph, dir, u, v } = shape;
      let [Dx, Dy, Dz] = dir[0],
        [ux, uy, uz] = u,
        [vx, vy, vz] = v,
        px = 0,
        py = 0,
        pz = 0;
      out[0] = out[1] = out[2] = 0;
      for (let j = 0; j < m; j++) {
        const l = legs[j] + dl[j],
          o = 3 * (j + 1);
        out[o] = px += Dx * l;
        out[o + 1] = py += Dy * l;
        out[o + 2] = pz += Dz * l;
        if (ways) {
          ways[3 * j] = Dx;
          ways[3 * j + 1] = Dy;
          ways[3 * j + 2] = Dz;
        }
        if (j === m - 1 || (th[j] === 0 && !dth[j])) continue;
        const tilt = dph[j],
          turn = dth[j],
          cp = tilt ? Math.cos(ph[j] + tilt) : trig[4 * j],
          sp = tilt ? Math.sin(ph[j] + tilt) : trig[4 * j + 1],
          ca = turn ? Math.cos(th[j] + turn) : trig[4 * j + 2],
          sa = turn ? Math.sin(th[j] + turn) : trig[4 * j + 3],
          kx = ux * cp + vx * sp,
          ky = uy * cp + vy * sp,
          kz = uz * cp + vz * sp,
          c1 = 1 - ca;
        /* the direction and the frame, turned about the bend's axis k */
        let kd = (kx * Dx + ky * Dy + kz * Dz) * c1,
          rx = Dx * ca + (ky * Dz - kz * Dy) * sa + kx * kd,
          ry = Dy * ca + (kz * Dx - kx * Dz) * sa + ky * kd;
        Dz = Dz * ca + (kx * Dy - ky * Dx) * sa + kz * kd;
        Dx = rx;
        Dy = ry;
        kd = (kx * ux + ky * uy + kz * uz) * c1;
        rx = ux * ca + (ky * uz - kz * uy) * sa + kx * kd;
        ry = uy * ca + (kz * ux - kx * uz) * sa + ky * kd;
        uz = uz * ca + (kx * uy - ky * ux) * sa + kz * kd;
        ux = rx;
        uy = ry;
        kd = (kx * vx + ky * vy + kz * vz) * c1;
        rx = vx * ca + (ky * vz - kz * vy) * sa + kx * kd;
        ry = vy * ca + (kz * vx - kx * vz) * sa + ky * kd;
        vz = vz * ca + (kx * vy - ky * vx) * sa + kz * kd;
        vx = rx;
        vy = ry;
      }
    }
    /* only the legs' lengths are off: every leg keeps its way */
    stretch(out) {
      const { shape, dl, ways, m } = this;
      let px = 0,
        py = 0,
        pz = 0;
      for (let j = 0; j < m; j++) {
        const l = shape.legs[j] + dl[j],
          o = 3 * (j + 1);
        out[o] = px += ways[3 * j] * l;
        out[o + 1] = py += ways[3 * j + 1] * l;
        out[o + 2] = pz += ways[3 * j + 2] * l;
      }
    }
    /**
     * @param {number} n how often
     * @param {{a?: boolean, r?: boolean, f?: boolean}} use
     * @param {(k: number) => void} each called after each rebuild, for the results of rebuild k
     */
    run(n, use, each) {
      const { shape, spread, dth, dph, dl, bent, m } = this,
        { th } = shape,
        per = (use.a ? bent : 0) + (use.r ? bent : 0) + (use.f ? m : 0),
        list = normalNumbers(this.used + n * per);
      let at = this.used;
      this.used += n * per;
      dth.fill(0);
      dph.fill(0);
      dl.fill(0);
      for (let k = 0; k < n; k++) {
        if (use.a)
          for (let i = 0; i < th.length; i++) if (th[i] > 0) dth[i] = list[at++] * spread.angle;
        if (use.r)
          for (let i = 0; i < th.length; i++) if (th[i] > 0) dph[i] = list[at++] * spread.plane;
        if (use.f) for (let j = 0; j < m; j++) dl[j] = list[at++] * spread.legs[j];
        if (use.a || use.r) this.build(this.out, null);
        else this.stretch(this.out);
        each(k);
      }
    }
    /* how far the last corner is from where it should be */
    endOff() {
      const { out, ref, m } = this,
        x = out[3 * m] - ref[3 * m],
        y = out[3 * m + 1] - ref[3 * m + 1],
        z = out[3 * m + 2] - ref[3 * m + 2];
      return Math.sqrt(x * x + y * y + z * z);
    }
    /* and the corner that is farthest off */
    worstOff() {
      const { out, ref } = this;
      let most = 0;
      for (let o = 0; o < out.length; o += 3) {
        const x = out[o] - ref[o],
          y = out[o + 1] - ref[o + 1],
          z = out[o + 2] - ref[o + 2],
          sq = x * x + y * y + z * z;
        if (sq > most) most = sq;
      }
      return Math.sqrt(most);
    }
    /* from the first corner to the last */
    endToEnd(corners) {
      const o = 3 * this.m;
      return Math.sqrt(
        corners[o] * corners[o] + corners[o + 1] * corners[o + 1] + corners[o + 2] * corners[o + 2],
      );
    }
  }

  /* ---------------- predicted accuracy (Monte Carlo) ---------------- */
  const PARTS = 400,
    PARTS_EACH = 200 /* with one error source at a time */,
    SHARE = 0.95;
  /**
   * The part is rebuilt a few hundred times from its legs, bend angles and bend planes with random machine errors: bend
   * angle scatter sa (learned springback scatter, or a typical value), bend plane (head) scatter sr, feed error
   * sf0 + sfp·L per leg, the lead-in leg after the trim cut (slead) and the leg cut off the rod (scut). Each rebuild
   * starts on the first leg with the first bend plane as datum. Same random numbers every time, so the results don't
   * jump between runs.
   * @param {{pts?: {x: number, y: number, z: number}[]}} part
   * @param {Record<string, any>} [o] the errors, tolerances (tolLen, tolAng), critical dimensions (crit), rev, n, wireD
   * @returns {any} per dimension the half width that 95 % of parts stay within, plus the far-end position, the worst
   *   corner and how much each error source contributes. null for a part without a leg.
   */
  function tolPredict(part, o = {}) {
    const points = (part.pts || [])
        .map((q) => [+q.x, +q.y, +q.z])
        .filter((q) => Number.isFinite(q[0]) && Number.isFinite(q[1]) && Number.isFinite(q[2])),
      m = points.length - 1;
    if (m < 1) return null;
    const shape = shapeOf(points),
      is3D = hasTurns(shape.th, shape.ph),
      errors = errorsOf(o),
      cutLeg = o.rev ? 0 : m - 1,
      leadLeg = o.rev ? m - 1 : 0;
    const spread = {
      angle: errors.sa,
      plane: errors.sr,
      legs: shape.legs.map((l, j) =>
        Math.hypot(
          errors.sf0,
          errors.sfp * l,
          j === cutLeg ? errors.scut : 0,
          j === leadLeg && m > 1 ? errors.slead : 0,
        ),
      ),
    };
    const parts = new Rebuilds(shape, spread),
      n = +o.n || PARTS,
      all = everyError(parts, n),
      design = len([...parts.ref.subarray(3 * m)]),
      wire = shape.legs.reduce((a, b) => a + b, 0),
      closed = design < Math.max(0.15 * wire, 8 * (+o.wireD || 2)) && m >= 3;
    const { sa, sr, sf0, sfp, scut, slead } = errors;
    return {
      n,
      inputs: { sa: sa / DEG, sr: sr / DEG, sf0, sfp: sfp * 100, scut, slead },
      dims: dimensions({ shape, all, o, cutLeg, leadLeg, design, closed }),
      far: percentile(all.far, SHARE),
      worst: percentile(all.worst, SHARE),
      closed,
      cutLeg,
      leadLeg,
      share: sharesOf(parts, is3D),
      is3D,
    };
  }
  /* the machine's errors, with typical values for those that are not given (angles in rad) */
  function errorsOf(o) {
    const given = (value, usual) => (value != null && Number.isFinite(+value) ? +value : usual);
    return {
      sa: given(o.sa, 0.8) * DEG,
      sr: given(o.sr, 0.3) * DEG,
      sf0: given(o.sf0, 0.1),
      sfp: given(o.sfp, 0.2) / 100,
      scut: given(o.scut, 0.5),
      slead: given(o.slead, 0.2),
    };
  }
  /* n parts with every error: what each of them is off by */
  function everyError(parts, n) {
    const { m, dl, dth, ref } = parts,
      lists = (count) => Array.from({ length: count }, () => new Float64Array(n)),
      all = {
        far: new Float64Array(n),
        worst: new Float64Array(n),
        ends: new Float64Array(n),
        lens: lists(m),
        angs: lists(m - 1),
      },
      design = parts.endToEnd(ref);
    parts.run(n, { a: true, r: true, f: true }, (k) => {
      all.far[k] = parts.endOff();
      all.worst[k] = parts.worstOff();
      all.ends[k] = parts.endToEnd(parts.out) - design;
      for (let j = 0; j < m; j++) all.lens[j][k] = dl[j];
      for (let i = 0; i < m - 1; i++) all.angs[i][k] = dth[i] / DEG;
    });
    return all;
  }
  /* each dimension of the drawing with its spread, and whether that is within the tolerance */
  function dimensions({ shape, all, o, cutLeg, leadLeg, design, closed }) {
    const crit = o.crit || {},
      limit = (tol) => (isFinite(+tol) ? +tol : null),
      tolLen = limit(o.tolLen),
      tolAng = limit(o.tolAng),
      dims = [];
    const add = (kind, name, list, tol, more) => {
      const hw = percentile(list, SHARE);
      dims.push({ kind, ...more, hw, crit: !!crit[name], tol, ok: tol == null ? null : hw <= tol });
    };
    shape.legs.forEach((l, j) => {
      add('len', 'len:' + j, all.lens[j], tolLen, {
        i: j,
        label: `Length ${j}–${j + 1}`,
        design: l,
        cut: j === cutLeg,
        lead: j === leadLeg,
      });
    });
    shape.th.forEach((a, i) => {
      if (!(a > 0)) return;
      const label = `Bend ${i + 1} angle`;
      add('ang', 'ang:' + (i + 1), all.angs[i], tolAng, { i: i + 1, label, design: a / DEG });
    });
    add('ends', 'ends', all.ends, tolLen, { label: closed ? 'Closing gap' : 'End to end', design });
    return dims;
  }
  /* what limits it: the far-end spread with one error source at a time, as a share of the whole */
  function sharesOf(parts, is3D) {
    const spreadWith = (use) => {
      let sum = 0;
      parts.run(PARTS_EACH, use, () => {
        const off = parts.endOff();
        sum += off * off;
      });
      return sum / PARTS_EACH;
    };
    const by = { springback: spreadWith({ a: true }) };
    if (is3D) by.plane = spreadWith({ r: true });
    by.feed = spreadWith({ f: true });
    let sum = 0;
    for (const k in by) sum += by[k];
    return Object.fromEntries(Object.entries(by).map(([k, v]) => [k, sum > 0 ? v / sum : 0]));
  }

  const API = { tolPredict };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.WBSimAccuracy = API;
})(typeof window !== 'undefined' ? window : globalThis);
