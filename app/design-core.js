/* Wire Bender: the Design workspace's part logic, without the page (no DOM; also runs in Node for the tests).
   A part is {name, material, wireD, pts:[{x,y,z,r,k}], params, cons, ...}; the machine limits M come from cleanM.
   compute() is the live check under the Design view: tangent lengths, straights, rotations, developed length and
   the issues with their fixes. pieces() turns it into straights and bend arcs for drawing and export. The
   dimension locks (cons) are solved by consSolve with values that may be expressions of the part's parameters. */
(function (root) {
  'use strict';
  const load = typeof require !== 'undefined' ? require : null;
  const THREE = root.THREE || load('./vendor/three/three.min.js');
  const { bendSides, outOfTravel, turnWithinTravel } = root.WBSimTravel || load('./sim-travel.js');
  const { TOUCHING } = root.WBSimVector || load('./sim-vector.js');
  const V3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
  const fmt = (v, d = 2) => {
    if (v == null || !isFinite(v)) return '—';
    let s = (+v).toFixed(d);
    if (s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, '');
    return s === '-0' ? '0' : s;
  };
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const num = (v, d = 0) => {
    const n = parseFloat(v);
    return isFinite(n) ? n : d;
  };
  const DEG = Math.PI / 180,
    EPS = 0.05 * DEG;
  const rnd = (v) => +(+v).toFixed(4);

  /* ---------- part and machine records ---------- */
  const MDEF = {
    wireD: 2,
    minR: 3,
    defR: 5,
    minFeed: 15,
    minEnd: 20,
    maxBend: 150,
    bidir: true,
    rotLimit: 0,
    maxStock: 2500,
  };
  const MFIELDS = [
    ['minFeed', 'Min straight between bends', 'mm'],
    ['minEnd', 'Min lead-in / tail', 'mm'],
    ['maxBend', 'Max bend angle', '°'],
    ['minR', 'Min bend radius', 'mm'],
    ['defR', 'Default bend radius', 'mm'],
    ['rotLimit', 'Rotation limit (0 = endless)', '± °'],
    ['maxStock', 'Max wire length', 'mm'],
  ];
  const cleanM = (o) => {
    const m = { ...MDEF };
    for (const k in MDEF) {
      if (k === 'bidir') m.bidir = o && o.bidir !== undefined ? !!o.bidir : MDEF.bidir;
      else if (o && isFinite(+o[k])) m[k] = Math.max(0, +o[k]);
    }
    return m;
  };
  /**
   * Takes the limits Program works out into the machine record. A limit counts as changed only against the value that is
   * kept: Program answers a change by sending its limits again, so one that never fits would go round for ever.
   * @param {Record<string, any>} machine the record, changed in place
   * @param {Record<string, any>} limits
   * @returns {boolean} whether one changed
   */
  function takeLimits(machine, limits) {
    let changed = false;
    for (const k in limits) {
      if (!(k in MDEF)) continue;
      const value = k === 'bidir' ? !!limits[k] : Math.max(0, +limits[k]);
      if (Math.abs(+machine[k] - +value) <= 1e-9) continue;
      machine[k] = value;
      changed = true;
    }
    return changed;
  }
  /* What the page can draw and check without freezing: how many points a wire has and how far they are from the origin (mm) */
  const MOST = Object.freeze({ points: 2000, away: 100000 });
  /**
   * Why the page can't take over this part, in words, or null. A length typed with a few zeros too many would need more
   * memory than there is.
   * @param {{pts: {x: number, y: number, z: number}[]}} part
   * @returns {string | null}
   */
  function tooLarge({ pts }) {
    if (pts.length > MOST.points)
      return `A wire can have up to ${MOST.points} points, this one would have ${pts.length}.`;
    if (pts.some((p) => [p.x, p.y, p.z].some((v) => !(Math.abs(v) <= MOST.away))))
      return `A point can be up to ${MOST.away / 1000} m from the origin.`;
    return null;
  }
  /**
   * The grid of a drawing plane: a line every 10 mm, and for a very large part ten or a hundred times that, so there are
   * never more than 500 lines across.
   * @param {number} width how wide it has to be (mm)
   * @param {number} block it is made of whole blocks of this many lines
   * @returns {{size: number, step: number}}
   */
  function gridFor(width, block) {
    let step = 10;
    while (width > 500 * step) step *= 10;
    return { size: Math.ceil(width / (block * step)) * block * step, step };
  }
  const sample = () => ({
    name: 'Sample bracket',
    material: 'Spring steel',
    wireD: 2,
    pts: [
      [0, 0, 0],
      [60, 0, 0],
      [60, 40, 0],
      [60, 40, 35],
      [20, 40, 35],
      [20, 75, 35],
    ].map((p) => ({ x: p[0], y: p[1], z: p[2], r: 2.5 })),
  });
  /* null is what JSON makes of a number that isn't one: a coordinate that is missing, not 0 */
  const isNumber = (v) => v != null && v !== '' && isFinite(+v);
  /* the longest formula of a lock (the field takes no more) */
  const MOST_FORMULA = 200;
  const cleanPart = (o, defR = MDEF.defR) => {
    const p = {
      name: String((o && o.name) || 'Untitled part').slice(0, 80),
      material: String((o && o.material) || '').slice(0, 60),
      wireD: Math.max(0.05, num(o && o.wireD, 2)),
      pts: [],
    };
    if (o && typeof o.id === 'string' && /^[\w.~:@+-]{1,80}$/.test(o.id)) p.id = o.id;
    if (o && o.corr && typeof o.corr === 'object') {
      const c = {};
      for (const k in o.corr) {
        const v = +o.corr[k];
        if (/^\d{1,4}$/.test(k) && isFinite(v) && v && Math.abs(v) < 30) c[k] = +v.toFixed(3);
      }
      if (Object.keys(c).length) p.corr = c;
    }
    if (o && Array.isArray(o.pts))
      for (const q of o.pts) {
        if (q && [q.x, q.y, q.z].every(isNumber)) {
          const pt = { x: +q.x, y: +q.y, z: +q.z, r: Math.max(0, num(q.r, defR)) };
          if (typeof q.k === 'string' && /^[a-z0-9]{1,12}$/.test(q.k)) pt.k = q.k;
          p.pts.push(pt);
        }
      }
    if (o && Array.isArray(o.params)) {
      const seen = new Set();
      p.params = o.params
        .filter(
          (q) =>
            q &&
            /^[A-Za-z_]\w{0,11}$/.test(q.n) &&
            isFinite(+q.v) &&
            !seen.has(q.n) &&
            seen.add(q.n),
        )
        .map((q) => ({ n: q.n, v: +q.v }));
      if (!p.params.length) delete p.params;
    }
    if (o && Array.isArray(o.cons)) {
      p.cons = o.cons
        .filter((q) => q && ['len', 'ang', 'ax'].includes(q.t))
        .map((q) => {
          const c = { t: q.t };
          for (const k of ['a', 'b', 'v'])
            if (typeof q[k] === 'string' && /^[a-z0-9]{1,12}$/.test(q[k])) c[k] = q[k];
          if (q.t === 'ax') c.ax = ['x', 'y', 'z'].includes(q.ax) ? q.ax : 'x';
          else c.e = String(q.e == null ? '' : q.e).slice(0, MOST_FORMULA);
          return c;
        });
      if (!p.cons.length) delete p.cons;
    }
    if (o && typeof o.folder === 'string' && o.folder.trim())
      p.folder = o.folder.trim().slice(0, 40);
    if (o && Array.isArray(o.tags)) {
      const t = o.tags
        .map((x) => String(x).trim().slice(0, 24))
        .filter(Boolean)
        .slice(0, 12);
      if (t.length) p.tags = t;
    }
    if (o && typeof o.notes === 'string' && o.notes.trim()) p.notes = o.notes.slice(0, 2000);
    /* what may change (geometry helper), measured history per bend, family table, closed shape */
    if (o && o.tol && typeof o.tol === 'object') {
      const t = o.tol,
        q = {};
      if (t.len === 'free' || isFinite(+t.len))
        q.len = t.len === 'free' ? 'free' : Math.max(0, +t.len);
      for (const k of ['ang', 'roll']) if (isFinite(+t[k])) q[k] = Math.max(0, Math.min(45, +t[k]));
      for (const k of ['rad', 'locks']) if (typeof t[k] === 'boolean') q[k] = t[k];
      if (t.crit && typeof t.crit === 'object') {
        q.crit = {};
        for (const k in t.crit)
          if (/^(len|ang|roll|rad):[a-z0-9-]{1,30}$/.test(k)) q.crit[k] = true;
      }
      p.tol = q;
    }
    if (o && o.corrLog && typeof o.corrLog === 'object') {
      const L = {};
      for (const k in o.corrLog)
        if (/^\d{1,4}$/.test(k) && Array.isArray(o.corrLog[k]))
          L[k] = o.corrLog[k]
            .filter((x) => x && isFinite(+x.m) && isFinite(+x.d))
            .slice(-12)
            .map((x) => ({ m: +x.m, d: +x.d, t: +x.t || 0 }));
      if (Object.keys(L).length) p.corrLog = L;
    }
    if (o && o.family && Array.isArray(o.family.rows)) {
      const rows = o.family.rows
        .filter((r) => r && typeof r.name === 'string')
        .map((r) => {
          const v = {};
          for (const k in r.v || {})
            if (/^[A-Za-z_]\w{0,11}$/.test(k) && isFinite(+r.v[k])) v[k] = +r.v[k];
          return { name: r.name.slice(0, 40), v };
        });
      if (rows.length) p.family = { rows };
    }
    if (o && o.closed) p.closed = true;
    return p;
  };

  /**
   * A part from the text of a file: JSON (a part as the app writes it, or a bare list of points), or a table with x, y, z
   * and maybe the radius in each line. Lines without three numbers are headings and the like.
   * @param {string} text
   * @param {{name: string, material: string, wireD: number, defR: number}} own what a table doesn't say
   * @returns {{part: any, lost: number}} lost: points of a JSON file that are left out, as a coordinate is missing
   */
  function partFromText(text, { defR, ...own }) {
    if (/^\s*[{[]/.test(text)) {
      const o = JSON.parse(text),
        src = Array.isArray(o) ? { pts: o } : o,
        part = cleanPart(src, defR);
      delete part.id;
      return { part, lost: Array.isArray(src.pts) ? src.pts.length - part.pts.length : 0 };
    }
    /* a table with semicolons between the columns uses the comma as its decimal mark (German CSV) */
    const semi = text.includes(';'),
      pts = [];
    for (const line of text.split(/\r?\n/)) {
      const v = (semi ? line.replace(/,/g, '.').split(/[\s;]+/) : line.split(/[\s,;]+/))
        .filter(Boolean)
        .map(Number);
      if (v.length >= 3 && v.slice(0, 3).every(isFinite))
        pts.push({ x: v[0], y: v[1], z: v[2], r: isFinite(v[3]) ? v[3] : defR });
    }
    return { part: cleanPart({ ...own, pts }, defR), lost: 0 };
  }

  /* ---------- geometry ---------- */
  function perp(d) {
    const a = Math.abs(d.z) < 0.9 ? V3(0, 0, 1) : V3(1, 0, 0);
    return a.sub(d.clone().multiplyScalar(a.dot(d))).normalize();
  }
  function sang(a, b, ax) {
    return Math.atan2(ax.dot(a.clone().cross(b)), a.dot(b));
  }
  function segDist(p1, q1, p2, q2) {
    const d1 = q1.clone().sub(p1),
      d2 = q2.clone().sub(p2),
      r = p1.clone().sub(p2);
    const a = d1.dot(d1),
      e = d2.dot(d2),
      f = d2.dot(r);
    let s = 0,
      t = 0;
    if (a < 1e-12 && e < 1e-12) return r.length();
    if (a < 1e-12) {
      t = clamp(f / e, 0, 1);
    } else {
      const c = d1.dot(r);
      if (e < 1e-12) {
        s = clamp(-c / a, 0, 1);
      } else {
        const b = d1.dot(d2),
          den = a * e - b * b;
        s = den > 1e-12 ? clamp((b * f - c * e) / den, 0, 1) : 0;
        t = (b * s + f) / e;
        if (t < 0) {
          t = 0;
          s = clamp(-c / a, 0, 1);
        } else if (t > 1) {
          t = 1;
          s = clamp((b - c) / a, 0, 1);
        }
      }
    }
    return p1.clone().addScaledVector(d1, s).distanceTo(p2.clone().addScaledVector(d2, t));
  }

  const BOTH_WAYS =
      'Switch on two-sided bending in Program › Settings: then ±90° is enough for every part.',
    TURN_CLOSER =
      'Turn this bend closer to the plane of the others, or raise the head rotation limit in Program › Settings if the machine allows it. ±90° is enough for every part.';
  /* The bends the head can't turn to, however the wire goes in: the planner puts it in the way that leaves the fewest.
     A limit of 0 is endless here, but the head can't turn at all when Program gives it (locked). */
  function outOfHeadTravel(V, M, locked) {
    if (!(M.rotLimit > 0) && !locked.has('rotLimit')) return [];
    const bends = V.map((v, i) => ({ i, plane: v.cum, sides: bendSides(M.bidir) })).filter(
      ({ i }) => V[i].theta > EPS,
    );
    const turn = turnWithinTravel(bends, M.rotLimit, 0);
    return outOfTravel(bends, M.rotLimit, turn).map(({ i }) => i);
  }

  /**
   * Up to which radius an imported bend is a rounded corner, which may take the machine's own radius instead. A wider one
   * is a curve that was drawn on purpose.
   * @param {number} machineR the radius the machine bends this wire to (mm)
   * @param {number} wireD
   */
  const widestCorner = (machineR, wireD) => Math.max(2 * machineR, 3 * wireD);

  /* A curve wider than the machine's own bend is made in small steps: such bends get their step plan. Returns the machine
     profile, or nothing when the check runs without the machine's tooling. */
  function planSteps(V, stepTool) {
    const { T, P: profile } = typeof stepTool === 'function' ? stepTool() : {};
    if (T && root.WBSim)
      for (const v of V) if (v.theta > EPS) v.steps = root.WBSim.stepPlan(v.r, v.theta, T, profile);
    return profile;
  }

  /**
   * How far a bend may turn (°): a single one up to the machine's limit, a curve in small steps nearly all the way round.
   * @param {{steps?: any}} bend from the check (compute)
   * @param {{maxBend?: number}} M the machine's limits
   */
  const largestAngle = ({ steps }, { maxBend }) => (steps ? 178.9 : Math.min(179, maxBend || 179));

  function compute(part, M, opt = {}) {
    const locked = opt.locked || new Set();
    const P = part.pts.map((p) => V3(p.x, p.y, p.z)),
      n = P.length,
      segs = [];
    for (let i = 0; i < n - 1; i++) {
      const v = P[i + 1].clone().sub(P[i]),
        len = v.length();
      segs.push({
        len,
        dir: len > 1e-9 ? v.divideScalar(len) : i ? segs[i - 1].dir.clone() : V3(1, 0, 0),
      });
    }
    const V = P.map((p, i) => ({
      p,
      theta: 0,
      nrm: null,
      r: i > 0 && i < n - 1 ? part.pts[i].r : 0,
      t: 0,
      L: i > 0 ? segs[i - 1].len : null,
      R: null,
      A: null,
      cum: 0,
      lvl: null,
      steps: null,
    }));
    for (let i = 1; i < n - 1; i++) {
      const a = segs[i - 1].dir,
        b = segs[i].dir,
        c = a.clone().cross(b),
        s = c.length(),
        th = Math.atan2(s, clamp(a.dot(b), -1, 1)),
        v = V[i];
      v.theta = th;
      if (th > EPS) {
        v.nrm = s > 1e-9 ? c.divideScalar(s) : perp(a);
        v.t = v.r * Math.tan(Math.min(th, 179.5 * DEG) / 2);
      }
    }
    const d0 = n > 1 ? segs[0].dir.clone() : V3(1, 0, 0);
    let m = null;
    for (let i = 1; i < n - 1; i++)
      if (V[i].nrm) {
        m = V[i].nrm.clone();
        break;
      }
    if (!m) m = perp(d0);
    const m0 = m.clone();
    let cum = 0;
    for (let i = 1; i < n - 1; i++) {
      const v = V[i],
        d = segs[i - 1].dir;
      m.addScaledVector(d, -m.dot(d)).normalize();
      if (!(v.theta > EPS)) {
        v.R = 0;
        v.A = 0;
        v.cum = cum;
        continue;
      }
      let R = sang(m, v.nrm, d),
        A = v.theta,
        tg = v.nrm;
      if (M.bidir) {
        const ng = v.nrm.clone().negate(),
          R2 = sang(m, ng, d);
        if (Math.abs(R2) < Math.abs(R) - 1e-9) {
          R = R2;
          A = -v.theta;
          tg = ng;
        }
      }
      v.R = R / DEG;
      v.A = A / DEG;
      cum += v.R;
      v.cum = cum;
      m = tg.clone();
    }
    /* cont: between two step-bent curves; eff: the straight plus what the steps on each side feed */
    /** @type {{len: number, straight: number, lvl: string | null, cont?: boolean, eff?: number}[]} */
    const S = segs.map((s, i) => ({
      len: s.len,
      straight: s.len - V[i].t - V[i + 1].t,
      lvl: null,
    }));
    let dev = 0,
      bends = 0,
      maxB = 0,
      minS = Infinity;
    S.forEach((s) => (dev += s.straight));
    V.forEach((v, i) => {
      if (i > 0 && i < n - 1 && v.theta > EPS) {
        dev += v.r * v.theta;
        bends++;
        maxB = Math.max(maxB, v.theta / DEG);
      }
    });

    const iss = [],
      rank = { info: 1, warn: 2, err: 3 };
    /* every issue carries a recommendation (rec) and, where the change is safe to make for you, a fix */
    const add = (lvl, w, msg, rec, fix) => {
      iss.push({ lvl, ...w, msg, rec, fix });
      const o = w.v != null ? V[w.v] : S[w.s];
      if (o && (!o.lvl || rank[lvl] > rank[o.lvl])) o.lvl = lvl;
    };
    const up = (x) => Math.ceil(x * 100 - 1e-6) / 100;
    if (n < 2) iss.push({ lvl: 'info', msg: 'Add at least two points to make a wire.' });
    const profile = planSteps(V, opt.stepTool);
    /* between two step-bent curves (a coil, an S-curve) the machine only feeds half a step on each side plus the straight,
     like between steps, so the step-bending minimum applies instead of the one for a fresh bend */
    S.forEach((s, i) => {
      if (i > 0 && i < S.length - 1) {
        const a = V[i].steps,
          b = V[i + 1].steps;
        if (a && b) {
          s.cont = true;
          s.eff = s.straight + (a.feed + b.feed) / 2;
        }
      }
    });
    S.forEach((s, i) => {
      if (i > 0 && i < S.length - 1 && !s.cont) minS = Math.min(minS, s.straight);
    });
    S.forEach((s, i) => {
      const nm = `Segment ${i}–${i + 1}`,
        end = i === 0 || i === S.length - 1,
        need = end && S.length > 1 ? M.minEnd : M.minFeed,
        Lfix = up(need + V[i].t + V[i + 1].t);
      const lenFix =
        i === 0 && S.length > 1
          ? { k: 'lead', L: up(need + V[1].t) }
          : i === S.length - 1 && S.length > 1
            ? { k: 'tail', L: up(need + V[i].t) }
            : { k: 'len', s: i, L: Lfix };
      const lenRec =
        i === 0 && S.length > 1
          ? `Extend the lead-in: move point 0 out to ${fmt(lenFix.L, 2)} mm from point 1. Nothing else moves.`
          : i === S.length - 1 && S.length > 1
            ? `Extend the tail: move the end point out to ${fmt(lenFix.L, 2)} mm. Nothing else moves.`
            : `Lengthen it to ${fmt(Lfix, 2)} mm (${fmt(need, 1)} mm straight). Everything after it moves along.`;
      if (s.len < 1e-6)
        add(
          'err',
          { s: i },
          `${nm} has zero length (duplicate point).`,
          `Remove the duplicate point ${i + 1 < n - 1 ? i + 1 : i}.`,
          { k: 'del', i: i + 1 < n - 1 ? i + 1 : i },
        );
      else if (s.straight < -TOUCHING)
        add(
          'err',
          { s: i },
          `${nm}: the bends at each end overlap by ${fmt(-s.straight)} mm.`,
          lenRec,
          lenFix,
        );
      else if (s.cont) {
        const mf = Math.max(0.05, +(profile && profile.stepMinFeed) || 0.3);
        if (s.eff < mf - 1e-6)
          add(
            'err',
            { s: i },
            `${nm}: the two step-bent curves leave only ${fmt(s.eff, 2)} mm of feed between them, below the ${fmt(mf, 2)} mm step minimum.`,
            lenRec,
            lenFix,
          );
      } else if (i > 0 && i < S.length - 1 && s.straight < M.minFeed)
        add(
          'err',
          { s: i },
          `${nm}: straight is ${fmt(s.straight)} mm, below the ${fmt(M.minFeed)} mm minimum between bends.`,
          lenRec,
          lenFix,
        );
      else if (end && S.length > 1 && s.straight < M.minEnd)
        add(
          'warn',
          { s: i },
          `${nm}: ${i === 0 ? 'lead-in' : 'tail'} straight is ${fmt(s.straight)} mm, below the ${fmt(M.minEnd)} mm minimum.`,
          lenRec,
          lenFix,
        );
    });
    const off = [],
      outOfReach = outOfHeadTravel(V, M, locked);
    V.forEach((v, i) => {
      if (i === 0 || i === n - 1) return;
      const a = v.theta / DEG,
        lim = Math.floor(M.maxBend * 10) / 10;
      if (!(v.theta > EPS)) {
        add(
          'info',
          { v: i },
          `Point ${i} has no bend.`,
          `Remove point ${i}; the wire stays the same.`,
          { k: 'del', i },
        );
        return;
      }
      if (a > 179)
        add(
          'err',
          { v: i },
          `Point ${i}: the wire folds back on itself (${fmt(a, 1)}°).`,
          `Open the bend to ${fmt(lim, 1)}°. The part after point ${i} turns with it.`,
          { k: 'bend', v: i, A: lim },
        );
      else if (a > M.maxBend && !v.steps)
        add(
          'err',
          { v: i },
          `Point ${i}: bend of ${fmt(a, 1)}° exceeds the ${fmt(M.maxBend)}° limit.`,
          `Open the bend to ${fmt(lim, 1)}°. The part after point ${i} turns with it.`,
          { k: 'bend', v: i, A: lim },
        );
      const rr = Math.max(M.defR, M.minR, part.wireD);
      if (v.r < M.minR)
        add(
          'warn',
          { v: i },
          `Point ${i}: radius ${fmt(v.r)} mm is below the machine minimum of ${fmt(M.minR)} mm.`,
          `Set it to R ${fmt(rr, 2)}.`,
          { k: 'rad', v: i, r: rr },
        );
      else if (v.r < part.wireD)
        add(
          'warn',
          { v: i },
          `Point ${i}: radius ${fmt(v.r)} mm is smaller than the wire diameter, so it may crack.`,
          `Set it to R ${fmt(rr, 2)}.`,
          { k: 'rad', v: i, r: rr },
        );
      /* a radius larger than the machine's is step bent in Program: nothing to report */
      else if (locked.has('defR') && v.r < M.defR - 0.01) off.push(i);
      if (outOfReach.includes(i))
        add(
          'warn',
          { v: i },
          `Point ${i}: the head can't turn far enough for this bend, its limit is ±${fmt(M.rotLimit)}°.`,
          M.bidir ? TURN_CLOSER : BOTH_WAYS,
        );
    });
    if (off.length)
      iss.push({
        lvl: 'info',
        v: off[0],
        msg: `${off.length} bend${off.length > 1 ? 's use' : ' uses'} another radius than the machine's R ${fmt(M.defR, 2)} (point${off.length > 1 ? 's' : ''} ${off.slice(0, 6).join(', ')}${off.length > 6 ? '…' : ''}).`,
        rec: `Set every bend to R ${fmt(M.defR, 2)} so the drawing matches what the machine bends. Bend points stay where they are.`,
        fix: { k: 'radAll', r: M.defR },
      });
    if (dev > M.maxStock)
      iss.push({
        lvl: 'err',
        msg: `Developed length ${fmt(dev, 1)} mm is longer than the ${fmt(M.maxStock)} mm maximum.`,
        rec: `Shorten the part by ${fmt(dev - M.maxStock, 1)} mm or split it into pieces; the rod is ${fmt(M.maxStock)} mm.`,
      });
    if (n <= 400)
      for (let i = 0; i < n - 1; i++)
        for (let j = i + 2; j < n - 1; j++) {
          if (part.closed && i === 0 && j === n - 2) continue;
          const dd = segDist(P[i], P[i + 1], P[j], P[j + 1]);
          if (dd < part.wireD * 1.05) {
            add(
              'warn',
              { s: j },
              `Segments ${i}–${i + 1} and ${j}–${j + 1} come within ${fmt(dd)} mm of each other. The wire touches itself.`,
              `Move one of them at least ${fmt(part.wireD * 1.05 - dd + 0.5, 1)} mm further away, or change the bend between them.`,
            );
            break;
          }
        }
    iss.sort((a, b) => rank[b.lvl] - rank[a.lvl]);
    return { P, V, S, segs, d0, m0, dev, bends, maxB, minS, iss, n };
  }
  /**
   * The part as the bender makes it, from its check (compute): for each bend the straight fed before it (L, mm), the
   * head turn (R, °), the bend angle (A, °) and radius (r, mm), then the straight after the last bend. A point on a
   * straight has no bend of its own, so the wire on both sides of it counts into one feed.
   * @param {{V: {theta: number, R?: number, A?: number, r: number}[], S: {straight: number}[], n: number}} check
   * @returns {{bends: {L: number, R: number, A: number, r: number}[], tail: number | null}}
   */
  function bendTable(check) {
    const bends = [];
    let feed = 0;
    check.V.forEach((v, i) => {
      if (i > 0) feed += check.S[i - 1].straight;
      if (i === 0 || i === check.n - 1 || !(v.theta > EPS)) return;
      bends.push({ L: feed, R: v.R || 0, A: v.A || 0, r: v.r });
      feed = 0;
    });
    return { bends, tail: check.n >= 2 ? feed : null };
  }
  function pieces(C) {
    const { V, segs, n } = C,
      arcs = [],
      str = [];
    for (let i = 1; i < n - 1; i++) {
      const v = V[i];
      if (!(v.theta > EPS)) {
        arcs[i] = null;
        continue;
      }
      const a = segs[i - 1].dir,
        b = segs[i].dir,
        Tin = v.p.clone().addScaledVector(a, -v.t),
        u = b.clone().addScaledVector(a, -a.dot(b));
      if (u.lengthSq() < 1e-12) {
        arcs[i] = null;
        continue;
      }
      u.normalize();
      const c = Tin.clone().addScaledVector(u, v.r),
        K = Math.max(4, Math.ceil(v.theta / (5 * DEG))),
        pts = [];
      for (let k = 0; k <= K; k++) {
        const f = (v.theta * k) / K;
        pts.push(
          c
            .clone()
            .addScaledVector(u, -v.r * Math.cos(f))
            .addScaledVector(a, v.r * Math.sin(f)),
        );
      }
      arcs[i] = { pts, u };
    }
    for (let i = 0; i < n - 1; i++) {
      const s = arcs[i] ? arcs[i].pts[arcs[i].pts.length - 1] : V[i].p,
        e = arcs[i + 1] ? arcs[i + 1].pts[0] : V[i + 1].p;
      str[i] = C.S[i].straight >= 0 ? [s.clone(), e.clone()] : [V[i].p.clone(), V[i + 1].p.clone()];
    }
    return { arcs, str };
  }

  /* ---------- parameters and dimension locks ---------- */
  const newK = () => Math.random().toString(36).slice(2, 9);
  function ensureIds(part) {
    const seen = new Set();
    for (const p of part.pts) {
      if (!p.k || seen.has(p.k)) p.k = newK();
      seen.add(p.k);
    }
  }
  /**
   * The value of a formula with + - * / and brackets over the part's parameters (W/2 + 5), or NaN when it is not
   * one. It reads the text itself: the page's security policy does not let it run text as code (Function, eval).
   * @param {unknown} e
   * @param {{n: string, v: number}[]} [params]
   * @returns {number}
   */
  function evalExpr(e, params) {
    const s = String(e == null ? '' : e);
    const tokens = s.match(/\d+\.?\d*(?:e[-+]?\d+)?|\.\d+(?:e[-+]?\d+)?|[a-z_]\w*|\S/gi) || [];
    const values = new Map((params || []).map((q) => [q.n, +q.v]));
    let at = 0;
    const atom = () => {
      const t = tokens[at++];
      if (t === '-') return -atom();
      if (t === '+') return atom();
      if (t === '(') {
        const v = sum();
        return tokens[at++] === ')' ? v : NaN;
      }
      if (t === undefined) return NaN;
      if (/^[\d.]/.test(t)) return +t;
      return values.has(t) ? values.get(t) : NaN;
    };
    const product = () => {
      let v = atom();
      while (tokens[at] === '*' || tokens[at] === '/')
        v = tokens[at++] === '*' ? v * atom() : v / atom();
      return v;
    };
    const sum = () => {
      let v = product();
      while (tokens[at] === '+' || tokens[at] === '-')
        v = tokens[at++] === '+' ? v + product() : v - product();
      return v;
    };
    const v = sum();
    return at === tokens.length && isFinite(v) ? v : NaN;
  }
  function consResolve(part, tell) {
    const ix = new Map();
    part.pts.forEach((p, i) => ix.set(p.k, i));
    const out = [],
      bad = [];
    for (const c of part.cons || []) {
      if (c.t === 'ang') {
        const v = ix.get(c.v);
        if (v > 0 && v < part.pts.length - 1) out.push({ c, v });
        else bad.push(c);
      } else {
        const a = ix.get(c.a),
          b = ix.get(c.b);
        if (a != null && b != null && Math.abs(a - b) === 1) out.push({ c, s: Math.min(a, b) });
        else bad.push(c);
      }
    }
    if (bad.length) {
      part.cons = part.cons.filter((c) => !bad.includes(c));
      if (!part.cons.length) delete part.cons;
      if (tell)
        tell(
          `${bad.length} dimension lock${bad.length > 1 ? 's were' : ' was'} removed: the points ${bad.length > 1 ? 'they belong' : 'it belongs'} to changed`,
        );
    }
    return out;
  }
  function consSolve(part, fix, tell) {
    if (!part.cons || !part.cons.length) return 0;
    ensureIds(part);
    const cs = consResolve(part, tell),
      P = part.pts,
      n = P.length;
    if (!cs.length) return 0;
    fix = clamp(fix == null || fix < 0 ? 0 : fix, 0, n - 1);
    const v = (i) => V3(P[i].x, P[i].y, P[i].z),
      put = (i, q) => {
        P[i].x = q.x;
        P[i].y = q.y;
        P[i].z = q.z;
      },
      shift = (a, b, d) => {
        for (let i = a; i <= b; i++) put(i, v(i).add(d));
      },
      turn = (a, b, c0, ax, t) => {
        for (let i = a; i <= b; i++) put(i, v(i).sub(c0).applyAxisAngle(ax, t).add(c0));
      };
    let res = 0;
    for (let it = 0; it < 80; it++) {
      res = 0;
      for (const q of cs) {
        const c = q.c;
        if (c.t === 'len' || c.t === 'ax') {
          const s = q.s,
            a = v(s),
            b = v(s + 1),
            w = b.clone().sub(a),
            L = w.length();
          let d;
          if (c.t === 'len') {
            const T = evalExpr(c.e, part.params);
            if (!(T > 0)) continue;
            d = L > 1e-9 ? w.clone().multiplyScalar((T - L) / L) : V3(T, 0, 0);
          } else {
            const e = V3(c.ax === 'x' ? 1 : 0, c.ax === 'y' ? 1 : 0, c.ax === 'z' ? 1 : 0),
              sg = Math.sign(w.dot(e)) || 1;
            d = e.multiplyScalar(sg * L).sub(w);
          }
          const m = d.length();
          res = Math.max(res, m);
          if (m < 1e-9) continue;
          if (fix <= s) shift(s + 1, n - 1, d);
          else shift(0, s, d.negate());
        } else {
          const i = q.v,
            a = v(i).sub(v(i - 1)),
            b = v(i + 1).sub(v(i)),
            T = evalExpr(c.e, part.params);
          if (!isFinite(T)) continue;
          const th = a.angleTo(b) / DEG,
            dl = clamp(T, 0, 179.9) - th;
          res = Math.max(res, Math.abs(dl) * 0.05);
          if (Math.abs(dl) < 1e-7) continue;
          let ax = a.clone().cross(b);
          if (ax.length() < 1e-9) {
            ax = a.clone().cross(V3(0, 0, 1));
            if (ax.length() < 1e-9) ax = a.clone().cross(V3(0, 1, 0));
          }
          ax.normalize();
          if (fix <= i) turn(i + 1, n - 1, v(i), ax, dl * DEG);
          else turn(0, i - 1, v(i), ax, -dl * DEG);
        }
      }
      if (res < 1e-6) break;
    }
    P.forEach((p) => {
      p.x = rnd(p.x);
      p.y = rnd(p.y);
      p.z = rnd(p.z);
    });
    return res;
  }

  const API = {
    DEG,
    EPS,
    fmt,
    clamp,
    num,
    rnd,
    MDEF,
    MFIELDS,
    cleanM,
    takeLimits,
    MOST,
    MOST_FORMULA,
    tooLarge,
    gridFor,
    sample,
    cleanPart,
    partFromText,
    perp,
    sang,
    segDist,
    largestAngle,
    widestCorner,
    compute,
    bendTable,
    pieces,
    newK,
    ensureIds,
    evalExpr,
    consResolve,
    consSolve,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.WBDesignCore = API;
})(typeof window !== 'undefined' ? window : globalThis);
