/* Wire Bender: read a STEP file and find a bent round wire in it (no DOM; also runs in Node).
   A wire part is a solid made of straight cylinders of one radius, joined by bends (usually torus faces),
   with a flat round cap at each end. Returns the bend points (sharps), bend radii and wire diameter. */
(function (root) {
  'use strict';
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
    add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
    mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
    cross = (a, b) => [
      a[1] * b[2] - a[2] * b[1],
      a[2] * b[0] - a[0] * b[2],
      a[0] * b[1] - a[1] * b[0],
    ];
  const len = (a) => Math.hypot(a[0], a[1], a[2]),
    norm = (a) => {
      const l = len(a);
      return l > 1e-15 ? mul(a, 1 / l) : [0, 0, 0];
    };
  const DEG = Math.PI / 180;
  const TOUCH = 0.02; // mm: ends this close together meet
  const SAME_R = 0.01; // mm: radii this close are the same
  /** @param {number[]} p @param {number[]} q */
  const meet = (p, q) => len(sub(p, q)) < TOUCH;
  /** the readers of paths and arcs (importers.js), looked up when a file is read: it loads after this file */
  const importers = () => root.WBImp || require('./importers.js');

  /* ---------- STEP text -> entities ---------- */
  function entities(text) {
    const di = text.search(/\bDATA\s*;/i);
    if (di < 0) throw new Error('This is not a STEP file (no DATA section).');
    const E = new Map(),
      complex = [];
    let i = text.indexOf(';', di) + 1;
    const n = text.length;
    while (i < n) {
      let j = i,
        q = false,
        dep = 0;
      for (; j < n; j++) {
        const c = text[j];
        if (q) {
          if (c === "'") {
            if (text[j + 1] === "'") j++;
            else q = false;
          }
          continue;
        }
        if (c === "'") q = true;
        else if (c === '(') dep++;
        else if (c === ')') dep--;
        else if (c === ';' && dep === 0) break;
      }
      const s = text.slice(i, j).trim();
      i = j + 1;
      if (!s) continue;
      if (/^ENDSEC$/i.test(s)) break;
      const m = /^#(\d+)\s*=\s*([\s\S]*)$/.exec(s);
      if (!m) continue;
      const body = m[2].trim();
      if (body[0] === '(') {
        complex.push(body);
        continue;
      }
      const k = body.indexOf('(');
      if (k < 0) continue;
      const t = body.slice(0, k).trim().toUpperCase();
      E.set(+m[1], { t, raw: body.slice(k) });
    }
    return { E, complex };
  }
  const RX_REF = /#(\d+)/y;
  const RX_ENUM = /\.[A-Z0-9_]+\./iy;
  const RX_NUM = /[-+0-9.Ee]+/y;
  const RX_WORD = /[A-Z0-9_]+/iy;
  const execAt = (rx, s, i) => {
    rx.lastIndex = i;
    return rx.exec(s);
  };
  function parseArgs(s) {
    let i = 0;
    const val = (depth = 0) => {
      if (depth > 64) throw new Error('STEP nesting is too deep.');
      while (/\s/.test(s[i])) i++;
      const c = s[i];
      if (c === '(') {
        i++;
        const out = [];
        for (;;) {
          while (/\s/.test(s[i])) i++;
          /* a file cut off inside a list ends the list: without this the loop never ends */
          if (i >= s.length || s[i] === ')') {
            i++;
            return out;
          }
          out.push(val(depth + 1));
          while (/\s/.test(s[i])) i++;
          if (s[i] === ',') i++;
        }
      }
      if (c === "'") {
        let j = i + 1,
          o = '';
        for (; j < s.length; j++) {
          if (s[j] === "'") {
            if (s[j + 1] === "'") {
              o += "'";
              j++;
              continue;
            }
            break;
          }
          o += s[j];
        }
        i = j + 1;
        return o;
      }
      if (c === '#') {
        const m = execAt(RX_REF, s, i);
        if (m) {
          i += m[0].length;
          return { ref: +m[1] };
        }
      }
      if (c === '.') {
        const m = execAt(RX_ENUM, s, i);
        if (m) {
          i += m[0].length;
          return m[0];
        }
      }
      if (c === '$' || c === '*') {
        i++;
        return null;
      }
      const m = execAt(RX_NUM, s, i);
      if (m && m[0] !== '') {
        i += m[0].length;
        return parseFloat(m[0]);
      }
      const t = execAt(RX_WORD, s, i);
      if (t) {
        i += t[0].length;
        while (/\s/.test(s[i])) i++;
        if (s[i] === '(') {
          const a = val(depth + 1);
          return { type: t[0].toUpperCase(), args: a };
        }
        return t[0];
      }
      i++;
      return null;
    };
    return val();
  }

  function lengthScale(complex, text) {
    const r = lengthScale0(complex, text);
    r.ang = /CONVERSION_BASED_UNIT\s*\(\s*'DEGREES?'/i.test(text) ? Math.PI / 180 : 1;
    return r;
  }
  function lengthScale0(complex, text) {
    const u = complex.find((c) => /LENGTH_UNIT/i.test(c)) || '';
    if (
      /CONVERSION_BASED_UNIT\s*\(\s*'(INCH|IN)'/i.test(u) ||
      /CONVERSION_BASED_UNIT\s*\(\s*'INCH'/i.test(text)
    )
      return { s: 25.4, name: 'inch' };
    if (/SI_UNIT\s*\(\s*\.MILLI\./i.test(u)) return { s: 1, name: 'mm' };
    if (/SI_UNIT\s*\(\s*\.CENTI\./i.test(u)) return { s: 10, name: 'cm' };
    if (/SI_UNIT\s*\(\s*\$\s*,\s*\.METRE\./i.test(u)) return { s: 1000, name: 'm' };
    return { s: 1, name: 'mm (assumed)' };
  }

  /* ---------- geometry ---------- */
  function read(text) {
    const { E, complex } = entities(text),
      U = lengthScale(complex, text),
      sc = U.s;
    const A = (id) => {
      const e = E.get(id);
      if (!e) return null;
      if (!e.a) e.a = parseArgs(e.raw);
      return e.a;
    };
    const T = (id) => {
      const e = E.get(id);
      return e ? e.t : null;
    };
    const pt = (id) => {
      const a = A(id);
      return a && a[1] ? a[1].map((v) => v * sc) : null;
    };
    const dir = (id) => {
      const a = A(id);
      return a && a[1] ? norm(a[1]) : null;
    };
    const ax2 = (id) => {
      const a = A(id);
      if (!a) return null;
      return { o: pt(a[1].ref), z: a[2] ? dir(a[2].ref) : [0, 0, 1] };
    };
    const curveOf = (id) => {
      let t = T(id);
      let k = id;
      let g = 0;
      while ((t === 'SURFACE_CURVE' || t === 'SEAM_CURVE') && g++ < 4) {
        k = A(k)[1].ref;
        t = T(k);
      }
      return k;
    };
    const faceEdges = (fid) => {
      const a = A(fid),
        out = [];
      for (const b of a[1] || []) {
        const bd = A(b.ref);
        if (!bd) continue;
        const loop = A(bd[1].ref);
        if (!loop || T(bd[1].ref) !== 'EDGE_LOOP') continue;
        for (const oe of loop[1] || []) {
          const o = A(oe.ref);
          if (!o) continue;
          const ec = A(o[3].ref);
          if (!ec) continue;
          out.push({
            v1: ec[1] && ec[1].ref,
            v2: ec[2] && ec[2].ref,
            c: curveOf(ec[3].ref),
            sense: ec[4] !== '.F.',
          });
        }
      }
      return out;
    };
    const vpt = (id) => {
      const a = A(id);
      return a ? pt(a[1].ref) : null;
    };
    const stats = { faces: 0, cyl: 0, tor: 0, plane: 0, other: 0, otherTypes: {}, bodies: 0 };
    const cyls = [],
      tors = [],
      caps = [];
    for (const [id, e] of E) {
      if (e.t === 'MANIFOLD_SOLID_BREP' || e.t === 'BREP_WITH_VOIDS') stats.bodies++;
      if (e.t !== 'ADVANCED_FACE' && e.t !== 'FACE_SURFACE') continue;
      stats.faces++;
      const a = A(id),
        sid = a[2].ref,
        st = T(sid),
        sa = A(sid);
      if (st === 'CYLINDRICAL_SURFACE') {
        stats.cyl++;
        const p = ax2(sa[1].ref),
          r = sa[2] * sc,
          ends = [];
        for (const ed of faceEdges(id)) {
          if (T(ed.c) === 'CIRCLE') {
            const ca = A(ed.c);
            ends.push(ax2(ca[1].ref).o);
          }
          for (const v of [ed.v1, ed.v2])
            if (v) {
              const q = vpt(v);
              if (q) ends.push(q);
            }
        }
        const ts = ends.map((q) => dot(sub(q, p.o), p.z));
        if (ts.length)
          cyls.push({ o: p.o, z: p.z, r, t0: Math.min(...ts), t1: Math.max(...ts), face: id });
      } else if (st === 'TOROIDAL_SURFACE') {
        stats.tor++;
        const p = ax2(sa[1].ref),
          tor = { o: p.o, z: p.z, R: sa[2] * sc, r: sa[3] * sc };
        const circles = faceEdges(id)
          .filter((ed) => T(ed.c) === 'CIRCLE')
          .map(({ c, v1, v2, sense }) => ({
            ...ax2(A(c)[1].ref),
            sense,
            p1: vpt(v1),
            p2: vpt(v2),
          }));
        tors.push({ ...tor, arc: bendArc(tor, circles) });
      } else if (st === 'PLANE') {
        stats.plane++;
        const es = faceEdges(id);
        const cs = es
          .filter((ed) => T(ed.c) === 'CIRCLE')
          .map((ed) => {
            const ca = A(ed.c);
            return { c: ax2(ca[1].ref).o, r: ca[2] * sc };
          });
        if (cs.length && cs.length === es.length) {
          const c0 = cs[0];
          if (cs.every((c) => len(sub(c.c, c0.c)) < 1e-3 && Math.abs(c.r - c0.r) < 1e-3))
            caps.push(c0);
        }
      } else {
        stats.other++;
        stats.otherTypes[st] = (stats.otherTypes[st] || 0) + 1;
      }
    }
    /* a wire drawn as a path (3D sketch, centreline curves): lines, circle arcs, polylines and straight-segment splines */
    const prims = [],
      skipped = {};
    if (!stats.faces) {
      const basisUsed = new Set();
      const pushLine = (p0, p1) => {
        if (p0 && p1 && len(sub(p1, p0)) > 1e-9) prims.push({ t: 'L', a: p0, b: p1 });
      };
      const pushArc = (cid, p0, p1, sense) => {
        const ca = A(cid),
          ax = A(ca[1].ref),
          o = pt(ax[1].ref),
          z = ax[2] ? dir(ax[2].ref) : [0, 0, 1],
          r = ca[2] * sc,
          n = sense ? z : mul(z, -1);
        const u = norm(sub(p0, o)),
          v = norm(sub(p1, o));
        let phi = Math.atan2(dot(cross(u, v), n), dot(u, v));
        if (phi <= 1e-9) phi += 2 * Math.PI;
        prims.push({ t: 'A', a: p0, b: p1, c: o, r, n, phi });
      };
      const circPt = (cid, t) => {
        const ca = A(cid),
          ax = A(ca[1].ref),
          o = pt(ax[1].ref),
          z = ax[2] ? dir(ax[2].ref) : [0, 0, 1];
        let x = ax[3] ? dir(ax[3].ref) : null;
        if (!x) {
          x = Math.abs(z[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
        }
        x = norm(sub(x, mul(z, dot(x, z))));
        const y = cross(z, x),
          r = ca[2] * sc,
          a = t * (U.ang || 1);
        return add(o, add(mul(x, r * Math.cos(a)), mul(y, r * Math.sin(a))));
      };
      const polyPts = (id) => (A(id)[1] || []).map((q) => pt(q.ref)).filter(Boolean);
      const trimEnd = (l) => {
        for (const q of l || [])
          if (q && q.ref && T(q.ref) === 'CARTESIAN_POINT') return { p: pt(q.ref) };
        for (const q of l || []) {
          if (q && q.type === 'PARAMETER_VALUE') return { t: q.args[0] };
          if (typeof q === 'number') return { t: q };
        }
        return null;
      };
      const evalTrim = (b, bt, tr, fb) => {
        if (!tr) return fb;
        if (tr.p) return tr.p;
        if (bt === 'CIRCLE') return circPt(b, tr.t);
        if (bt !== 'LINE') return null;
        const la = A(b),
          vv = A(la[2].ref);
        return add(pt(la[1].ref), mul(dir(vv[1].ref), tr.t * (vv[2] || 1) * sc));
      };
      const trimmedCurve = (cid, p0, p1, sense, seen) => {
        const ta = A(cid);
        if (!ta || !ta[1] || !ta[1].ref) return void (skipped.trim = (skipped.trim || 0) + 1);
        basisUsed.add(cid);
        const b = ta[1].ref,
          bt = T(b),
          s2 = sense ? ta[4] !== '.F.' : ta[4] === '.F.';
        const a0 = evalTrim(b, bt, trimEnd(ta[2]), p0),
          a1 = evalTrim(b, bt, trimEnd(ta[3]), p1);
        if (!a0 || !a1) return void (skipped.trim = (skipped.trim || 0) + 1);
        return curve(b, s2 ? a0 : a1, s2 ? a1 : a0, true, seen);
      };
      const curve = (cid, p0, p1, sense, seen = new Set()) => {
        if (seen.has(cid) || seen.size > 64) return;
        seen.add(cid);
        const ct = T(cid);
        if (ct === 'TRIMMED_CURVE') return trimmedCurve(cid, p0, p1, sense, seen);
        if (ct === 'LINE') return pushLine(p0, p1);
        if (ct === 'CIRCLE') {
          if (p0 && p1) return pushArc(cid, p0, p1, sense);
          skipped.circle = (skipped.circle || 0) + 1;
          return;
        }
        if (ct === 'POLYLINE') {
          const ps = polyPts(cid);
          for (let i = 0; i + 1 < ps.length; i++) pushLine(ps[i], ps[i + 1]);
          return;
        }
        if (/^B_SPLINE_CURVE/.test(ct || '')) {
          const ba = A(cid);
          if (ba && ba[1] === 1) {
            const ps = (ba[2] || []).map((q) => pt(q.ref));
            for (let i = 0; i + 1 < ps.length; i++) pushLine(ps[i], ps[i + 1]);
            return;
          }
          skipped.spline = (skipped.spline || 0) + 1;
          return;
        }
        skipped[ct || 'curve'] = (skipped[ct || 'curve'] || 0) + 1;
      };
      let edges = 0;
      for (const [id, e] of E) {
        if (e.t !== 'EDGE_CURVE') continue;
        edges++;
        const a = A(id);
        curve(curveOf(a[3].ref), vpt(a[1].ref), vpt(a[2].ref), a[4] !== '.F.');
      }
      if (!edges) {
        for (const [id, e] of E)
          if (e.t === 'TRIMMED_CURVE' && !basisUsed.has(id)) curve(id, null, null, true);
        if (!prims.length)
          for (const [id, e] of E) if (e.t === 'POLYLINE') curve(id, null, null, true);
      }
    }
    return { U, stats, cyls, tors, caps, prims, skipped };
  }

  /* ---------- the pieces of a wire ---------- */
  /**
   * A bend as its face says it: the arc of the wire's centre line, a piece as importers.js joins them. The circles round
   * the wire are the two ends of the face; a circle along the wire (the seam, or a cut lengthwise) says which way round
   * the torus the face goes. null when the edges do not say.
   * @param {{o: number[], z: number[], R: number}} tor
   * @param {any[]} circles the edges of the face that are circles: centre o, axis z, from p1 to p2 (null: not in the file),
   *   sense: along the circle's own direction
   */
  function bendArc(tor, circles) {
    /** @param {number[]} p from the axis of the torus to p */
    const spoke = (p) => {
      const d = sub(p, tor.o);
      return sub(d, mul(tor.z, dot(d, tor.z)));
    };
    /** @param {number[]} u @param {number[]} v @param {number[]} n the turn from u to v about n, up to a full one */
    const turn = (u, v, n) => {
      const a = Math.atan2(dot(cross(u, v), n), dot(u, v));
      return a > 1e-9 ? a : a + 2 * Math.PI;
    };
    const ends = /** @type {number[][]} */ ([]);
    let along = null;
    for (const c of circles) {
      if (Math.abs(len(spoke(c.o)) - tor.R) < TOUCH) {
        if (!ends.some((e) => meet(e, c.o))) ends.push(c.o);
      } else if (c.p1 && c.p2)
        along = { from: spoke(c.p1), to: spoke(c.p2), z: c.sense ? c.z : mul(c.z, -1) };
    }
    if (ends.length !== 2 || !along) return null;
    const half = turn(along.from, along.to, along.z) / 2,
      middle = add(
        mul(along.from, Math.cos(half)),
        mul(cross(along.z, along.from), Math.sin(half)),
      );
    const [a, b] = ends,
      whole = turn(spoke(a), spoke(b), tor.z),
      forward = turn(spoke(a), middle, tor.z) < whole;
    return {
      t: 'A',
      a,
      b,
      c: tor.o,
      r: tor.R,
      n: forward ? tor.z : mul(tor.z, -1),
      phi: forward ? whole : 2 * Math.PI - whole,
    };
  }

  /** The bends of one wire radius. A bend cut lengthwise has two faces and counts once. @param {any[]} tors @param {number} r */
  function bendArcs(tors, r) {
    const arcs = /** @type {any[]} */ ([]);
    for (const { r: tube, arc } of tors) {
      if (!arc || Math.abs(tube - r) >= SAME_R) continue;
      const again = arcs.some(
        (q) =>
          meet(q.c, arc.c) &&
          (dot(q.n, arc.n) > 0
            ? meet(q.a, arc.a) && meet(q.b, arc.b)
            : meet(q.a, arc.b) && meet(q.b, arc.a)),
      );
      if (!again) arcs.push(arc);
    }
    return arcs;
  }

  /** The straight sections of one wire radius; faces of the same section (split cylinders) are merged. @param {any[]} cyls @param {number} r */
  function straights(cyls, r) {
    const segs = [];
    for (const c of cyls) {
      if (Math.abs(c.r - r) >= SAME_R) continue;
      const z = c.z;
      let m = null;
      for (const s of segs) {
        if (len(cross(s.z, z)) > 1e-6) continue;
        const d = sub(c.o, s.o);
        if (len(sub(d, mul(s.z, dot(d, s.z)))) > 1e-3) continue;
        const off = dot(sub(c.o, s.o), s.z) * 1,
          sg = dot(s.z, z) > 0 ? 1 : -1;
        const a0 = off + sg * c.t0,
          a1 = off + sg * c.t1,
          lo = Math.min(a0, a1),
          hi = Math.max(a0, a1);
        if (lo <= s.t1 + 1e-3 && hi >= s.t0 - 1e-3) {
          s.t0 = Math.min(s.t0, lo);
          s.t1 = Math.max(s.t1, hi);
          m = s;
          break;
        }
      }
      if (!m) segs.push({ o: c.o, z: c.z, t0: c.t0, t1: c.t1 });
    }
    return segs
      .map((s) => ({
        z: s.z,
        e: [add(s.o, mul(s.z, s.t0)), add(s.o, mul(s.z, s.t1))],
        L: s.t1 - s.t0,
      }))
      .filter((s) => s.L > 1e-3);
  }

  /**
   * The flat round ends of a wire of radius r.
   * @param {any[]} caps
   * @param {number} r
   * @returns {{at: number[][], has: (p: number[]) => boolean}} their centres, and whether one is at p
   */
  function flatEnds(caps, r) {
    const at = caps.filter((c) => Math.abs(c.r - r) < SAME_R).map((c) => c.c);
    return { at, has: (p) => at.some((end) => meet(end, p)) };
  }

  /**
   * A straight as pieces of a wire, cut at the flat round ends that lie inside it: two straights in one line that touch
   * there have come out of straights() as one. Pieces without a length are nothing to chains().
   * @param {{e: number[][], z: number[], L: number}} s
   * @param {number[][]} ends
   */
  function cutStraight(s, ends) {
    const along = (/** @type {number} */ t) => add(s.e[0], mul(s.z, t)),
      cuts = ends
        .map((p) => dot(sub(p, s.e[0]), s.z))
        .filter((t, i) => t > 0 && t < s.L && meet(ends[i], along(t)))
        .sort((a, b) => a - b);
    return [...cuts, s.L].map((t, i) => ({ t: 'L', a: along(i ? cuts[i - 1] : 0), b: along(t) }));
  }

  /**
   * A chain of pieces cut at every flat round end in it: wires that touch, or a wire whose own ends meet.
   * @param {{prims: any[], closed: boolean}} chain
   * @param {(p: number[]) => boolean} isEnd
   * @returns {{prims: any[], closed: boolean}[]} closed: a ring without ends
   */
  function cutAtEnds({ prims, closed }, isEnd) {
    const first = closed ? prims.findIndex((p) => isEnd(p.a)) : 0;
    if (first < 0) return [{ prims, closed }];
    const wires = /** @type {any[][]} */ ([]);
    for (const p of [...prims.slice(first), ...prims.slice(0, first)]) {
      if (!wires.length || isEnd(p.a)) wires.push([]);
      wires[wires.length - 1].push(p);
    }
    return wires.map((pieces) => ({ prims: pieces, closed: false }));
  }

  /* ---------- find the wire ---------- */
  /**
   * The bent wires whose round faces follow each other from one flat round end to the other, longest first. In a file
   * with nothing but round faces also a frame that is closed in itself; elsewhere that could be a groove.
   * @param {any} G the file (read)
   */
  function wiresByFaces({ stats, cyls, tors, caps }) {
    const radii = /** @type {number[]} */ ([]),
      wires = /** @type {any[]} */ ([]),
      onlyRound = !stats.plane && !stats.other;
    for (const { r } of onlyRound ? tors : caps)
      if (!radii.some((k) => Math.abs(k - r) < SAME_R)) radii.push(r);
    for (const r of radii) {
      const ends = flatEnds(caps, r),
        pieces = [
          ...straights(cyls, r).flatMap((s) => cutStraight(s, ends.at)),
          ...bendArcs(tors, r),
        ];
      for (const chain of importers().chains(pieces, TOUCH))
        for (const { prims, closed } of cutAtEnds(chain, ends.has)) {
          const whole = ends.has(prims[0].a) && ends.has(prims[prims.length - 1].b);
          if (prims.some((p) => p.t === 'A') && (whole || (closed && onlyRound)))
            wires.push({ r, prims, closed, length: importers().pathLength(prims) });
        }
    }
    return wires.sort((a, b) => b.length - a.length);
  }

  function dominantRadius(cyls) {
    const byR = new Map();
    for (const c of cyls) {
      const k = Math.round(c.r * 200) / 200;
      byR.set(k, (byR.get(k) || 0) + (c.t1 - c.t0));
    }
    return byR.size ? [...byR.entries()].sort((a, b) => b[1] - a[1])[0][0] : null;
  }
  function emptyStraights(stats, r = 0) {
    return {
      r,
      pts: /** @type {any[]} */ ([]),
      count: 0,
      notes: /** @type {string[]} */ ([]),
      reason: `No round straight sections found (${describe(stats)}). A wire part is a solid swept circle: straight cylinders joined by bends.`,
    };
  }
  /**
   * The wire from its straight sections alone, for bends whose faces do not say enough (free-form faces, sharp corners):
   * two straights meet at a bend when their lines cross and both tangent lengths match.
   * @param {any} G the file (read)
   * @returns {{r: number, pts: any[], count: number, notes: string[], reason?: string}}
   */
  function wireByStraights({ stats, cyls, tors, caps }) {
    const r = dominantRadius(cyls);
    if (r == null) return emptyStraights(stats);
    const segs = straights(cyls, r);
    if (!segs.length) return emptyStraights(stats, r);
    const cand = [];
    for (let i = 0; i < segs.length; i++)
      for (let j = i + 1; j < segs.length; j++)
        for (const ea of [0, 1])
          for (const eb of [0, 1]) {
            const A = segs[i],
              B = segs[j],
              pa = A.e[ea],
              pb = B.e[eb],
              da = mul(A.z, ea ? 1 : -1),
              db = mul(B.z, eb ? 1 : -1); /* outward directions */
            const gap = len(sub(pa, pb));
            const x = lineCross(pa, da, pb, db);
            if (!x) continue;
            if (x.d > Math.max(0.02, r * 0.02)) continue;
            if (x.ta < -1e-3 || x.tb < -1e-3) continue;
            if (Math.abs(x.ta - x.tb) > Math.max(0.05, 0.01 * Math.max(x.ta, x.tb))) continue;
            const th = Math.acos(Math.max(-1, Math.min(1, dot(da, mul(db, -1)))));
            if (th < 0.2 * DEG) continue;
            const R = x.ta / Math.tan(th / 2);
            if (!(R >= 0) || R > 50 * r + 200) continue;
            cand.push({ i, j, ea, eb, S: x.S, th, R, gap });
          }
    cand.sort((a, b) => a.gap - b.gap);
    const used = new Set(),
      link = new Map();
    for (const c of cand) {
      const ka = c.i + ':' + c.ea,
        kb = c.j + ':' + c.eb;
      if (used.has(ka) || used.has(kb)) continue;
      used.add(ka);
      used.add(kb);
      link.set(ka, { ...c, to: c.j + ':' + c.eb });
      link.set(kb, { ...c, to: ka });
    }
    /* walk chains */
    const seen = new Set(),
      chains = [];
    const walk = (start) => {
      const ch = [];
      let [si, se] = start.split(':').map(Number);
      for (let g = 0; g < 10000; g++) {
        if (seen.has(si)) break;
        seen.add(si);
        const s = segs[si];
        ch.push({ s, inEnd: se, outEnd: 1 - se });
        const k = si + ':' + (1 - se),
          l = link.get(k);
        if (!l) break;
        ch[ch.length - 1].bend = l;
        const [nj, ne] = l.to.split(':').map(Number);
        si = nj;
        se = ne;
      }
      return ch;
    };
    for (let i = 0; i < segs.length; i++)
      for (const e of [0, 1])
        if (!seen.has(i) && !link.has(i + ':' + e)) chains.push(walk(i + ':' + e));
    for (let i = 0; i < segs.length; i++)
      if (!seen.has(i)) chains.push(walk(i + ':0')); /* closed loops */
    const clen = (ch) => ch.reduce((a, c) => a + c.s.L, 0);
    chains.sort((a, b) => clen(b) - clen(a));
    const ch = chains[0];
    if (!ch || !ch.length) return emptyStraights(stats, r);
    /* bend points */
    const pts = [{ p: ch[0].s.e[ch[0].inEnd], r: 0 }];
    for (const c of ch) {
      if (c.bend) pts.push({ p: c.bend.S, r: c.bend.R, th: c.bend.th });
    }
    const last = ch[ch.length - 1];
    pts.push({ p: last.s.e[last.outEnd], r: 0 });
    const found = {
      r,
      pts: /** @type {any[]} */ ([]),
      count: chains.length,
      notes: /** @type {string[]} */ ([]),
    };
    /* is it really a wire? both ends need a flat round cap of the wire radius */
    const ends = flatEnds(caps, r);
    if (!ends.has(pts[0].p) || !ends.has(pts[pts.length - 1].p))
      return {
        ...found,
        reason: `Found round sections of Ø${fx(2 * r)} mm, but their ends aren't round wire ends (flat caps), so this looks like a hole or shaft in another part, not a wire. (${describe(stats)})`,
      };
    /* bend radius cross-check with torus faces */
    let torMatch = 0;
    for (const q of pts)
      if (q.th) {
        const t = tors.find(
          (tor) =>
            Math.abs(tor.r - r) < SAME_R && Math.abs(tor.R - q.r) < Math.max(0.02, q.r * 0.01),
        );
        if (t) {
          q.r = t.R;
          torMatch++;
        }
      }
    const nb = pts.length - 2;
    if (nb && torMatch < nb)
      found.notes.push(
        `${nb - torMatch} of ${nb} bends have no matching torus face; their radii were worked out from the straight ends.`,
      );
    const r4 = (v) => +v.toFixed(4) || 0;
    found.pts = pts.map(({ p, r: R }) => ({ x: r4(p[0]), y: r4(p[1]), z: r4(p[2]), r: r4(R) }));
    return found;
  }

  /**
   * A wire drawn as a path without a solid: a 3D sketch, centreline curves.
   * @param {any} G the file (read)
   * @param {{defR?: number, gap?: number}} o
   */
  function wireFromCurves({ U, prims, skipped }, o) {
    if (!prims.length)
      return {
        ok: false,
        reason: skipped.spline
          ? 'The path is made of curved splines. Draw the wire path with lines and arcs (or fillets) and export it again.'
          : 'The file has no solid faces and no wire path. Export the wire as a solid body, or its centreline as a 3D sketch.',
      };
    const notes = [
      'Read the wire path from its curves (a 3D sketch or centreline): straight lines become legs, arcs become bends with their radius.',
    ];
    for (const [kind, n] of Object.entries(skipped))
      notes.push(
        kind === 'spline'
          ? `Skipped ${n} curved spline${n > 1 ? 's' : ''}: draw the path with lines and arcs.`
          : `Skipped ${n} curve${n > 1 ? 's' : ''} of another kind (${kind.toLowerCase().replace(/_/g, ' ')}).`,
      );
    const r = importers().fromPrims(
      prims.map((p) => ({ ...p })),
      { defR: o.defR || 2, gap: o.gap },
      U.name,
      notes,
    );
    return r.ok ? { ...r, wireD: null, path: true } : r;
  }

  /**
   * The wire in a STEP file: its bend points, radii and diameter, or why there is none.
   * @param {string} text the file
   * @param {{defR?: number, gap?: number}} [o] for a path without a solid, as for the other importers: the bend radius
   *   of a sharp corner, and how far the ends of a closed path stay apart (mm)
   */
  function findWire(text, o = {}) {
    let G;
    try {
      G = read(text);
    } catch (e) {
      /* a line that is cut off or points nowhere stops the reader somewhere in the middle */
      const damaged = e instanceof TypeError;
      return {
        ok: false,
        reason: damaged
          ? 'The STEP file is damaged: some of its data is missing or cut off.'
          : e.message || 'The file could not be read.',
      };
    }
    const { U, stats, cyls } = G;
    const no = (why) => ({ ok: false, reason: why, stats, units: U.name });
    if (!stats.faces) {
      const r = wireFromCurves(G, o);
      return r.ok ? r : no(r.reason);
    }
    const wires = wiresByFaces(G);
    if (!wires.length && !cyls.length)
      return no(
        `No round straight sections found (${describe(stats)}). A wire part is a solid swept circle: straight cylinders joined by bends.`,
      );
    let wire;
    if (wires.length) {
      wire = {
        r: wires[0].r,
        count: wires.length,
        ...importers().toPts(wires[0], { defR: 0, gap: Math.max(2, 3 * wires[0].r) }),
      };
    } else {
      try {
        wire = wireByStraights(G);
      } catch (e) {
        if (e instanceof TypeError)
          return no('The STEP file is damaged: some of its data is missing or cut off.');
        throw e;
      }
    }
    if (wire.reason) return no(wire.reason);
    const { r, pts, notes } = wire,
      size = importers().stats(pts);
    if (wire.count > 1)
      notes.push(
        `${wire.count} separate wire pieces found; imported the longest (${fx(size.length, 1)} mm).`,
      );
    const others = [...new Set(cyls.map((c) => Math.round(c.r * 200) / 200))].filter(
      (k) => Math.abs(k - r) >= SAME_R,
    );
    if (others.length)
      notes.push(
        `Round sections of other diameters were ignored (${others.map((k) => 'Ø' + fx(2 * k)).join(', ')}).`,
      );
    if (stats.bodies > 1) notes.push(`The file has ${stats.bodies} solid bodies.`);
    if (stats.other)
      notes.push(`Other faces ignored: ${describe({ ...stats, cyl: 0, tor: 0, plane: 0 })}.`);
    return {
      ok: true,
      wireD: +(2 * r).toFixed(4),
      pts,
      ...size,
      notes,
      stats,
      units: U.name,
      closed: false,
    };
  }
  function lineCross(pa, da, pb, db) {
    /* closest points of the rays pa+ta*da and pb+tb*db */
    const w = sub(pa, pb),
      a = dot(da, da),
      b = dot(da, db),
      c = dot(db, db),
      d = dot(da, w),
      e = dot(db, w),
      den = a * c - b * b;
    if (Math.abs(den) < 1e-12) return null;
    const ta = (b * e - c * d) / den,
      tb = (a * e - b * d) / den,
      qa = add(pa, mul(da, ta)),
      qb = add(pb, mul(db, tb));
    return { ta, tb, d: len(sub(qa, qb)), S: mul(add(qa, qb), 0.5) };
  }
  /* how messages call the other faces; every kind that is not here is free-form (splines) */
  /** @type {Record<string, string>} */
  const FACE_KIND = {
    CONICAL_SURFACE: 'conical',
    SPHERICAL_SURFACE: 'spherical',
    SURFACE_OF_REVOLUTION: 'turned',
    SURFACE_OF_LINEAR_EXTRUSION: 'extruded',
  };
  /** The faces of a file in words: "2 cylindrical, 1 torus, 2 flat faces". @param {any} s the counts (read) */
  function describe(s) {
    const counts = new Map([
      ['cylindrical', s.cyl],
      ['torus', s.tor],
      ['flat', s.plane],
    ]);
    for (const [type, n] of Object.entries(s.otherTypes || {})) {
      const kind = FACE_KIND[type] || 'free-form';
      counts.set(kind, (counts.get(kind) || 0) + n);
    }
    const parts = [...counts].filter(([, n]) => n),
      all = parts.reduce((sum, [, n]) => sum + n, 0);
    return `${parts.map(([kind, n]) => `${n} ${kind}`).join(', ')} face${all === 1 ? '' : 's'}`;
  }
  function fx(v, d = 2) {
    let s = (+v).toFixed(d);
    if (s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, '');
    return s;
  }

  const API = { findWire, parseArgs };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.WBStep = API;
})(typeof window !== 'undefined' ? window : globalThis);
