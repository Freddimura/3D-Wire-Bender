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
  function parseArgs(s) {
    let i = 0;
    const val = () => {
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
          out.push(val());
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
        const m = /^#(\d+)/.exec(s.slice(i));
        i += m[0].length;
        return { ref: +m[1] };
      }
      if (c === '.') {
        const m = /^\.[A-Z0-9_]+\./i.exec(s.slice(i));
        if (m) {
          i += m[0].length;
          return m[0];
        }
      }
      if (c === '$' || c === '*') {
        i++;
        return null;
      }
      const m = /^[-+0-9.Ee]+/.exec(s.slice(i));
      if (m && m[0] !== '') {
        i += m[0].length;
        return parseFloat(m[0]);
      }
      const t = /^[A-Z0-9_]+/i.exec(s.slice(i));
      if (t) {
        i += t[0].length;
        while (/\s/.test(s[i])) i++;
        if (s[i] === '(') {
          const a = val();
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
      sc = U.s,
      cache = new Map();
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
          out.push({ v1: ec[1] && ec[1].ref, v2: ec[2] && ec[2].ref, c: curveOf(ec[3].ref) });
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
        const p = ax2(sa[1].ref);
        tors.push({ o: p.o, z: p.z, R: sa[2] * sc, r: sa[3] * sc });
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
      const curve = (cid, p0, p1, sense) => {
        let ct = T(cid);
        if (ct === 'TRIMMED_CURVE') {
          const ta = A(cid);
          basisUsed.add(cid);
          const trim = (l) => {
            for (const q of l || []) {
              if (q && q.ref && T(q.ref) === 'CARTESIAN_POINT') return { p: pt(q.ref) };
            }
            for (const q of l || []) {
              if (q && q.type === 'PARAMETER_VALUE') return { t: q.args[0] };
              if (typeof q === 'number') return { t: q };
            }
            return null;
          };
          const t1 = trim(ta[2]),
            t2 = trim(ta[3]);
          const b = ta[1].ref;
          let s2 = ta[4] !== '.F.';
          if (!sense) s2 = !s2;
          const bt = T(b);
          const P = (tr, fb) =>
            tr
              ? tr.p ||
                (bt === 'CIRCLE'
                  ? circPt(b, tr.t)
                  : bt === 'LINE'
                    ? (() => {
                        const la = A(b),
                          o = pt(la[1].ref),
                          vv = A(la[2].ref),
                          d = dir(vv[1].ref);
                        return add(o, mul(d, tr.t * (vv[2] || 1) * sc));
                      })()
                    : null)
              : fb;
          const a0 = P(t1, p0),
            a1 = P(t2, p1);
          if (!a0 || !a1) {
            skipped.trim = (skipped.trim || 0) + 1;
            return;
          }
          return curve(b, s2 ? a0 : a1, s2 ? a1 : a0, true);
        }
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

  /* ---------- find the wire ---------- */
  function findWire(text) {
    let G;
    try {
      G = read(text);
    } catch (e) {
      return { ok: false, reason: e.message || 'The file could not be read.' };
    }
    const { U, stats, cyls, tors, caps, prims, skipped } = G;
    const no = (why) => ({ ok: false, reason: why, stats, units: U.name });
    if (!stats.faces) {
      const IMP =
        root.WBImp ||
        (typeof require !== 'undefined'
          ? (() => {
              try {
                return require('./importers.js');
              } catch (e) {
                return null;
              }
            })()
          : null);
      if (prims.length && IMP && IMP.fromPrims) {
        const notes = [
          'Read the wire path from its curves (a 3D sketch or centreline): straight lines become legs, arcs become bends with their radius.',
        ];
        for (const k in skipped)
          notes.push(
            `${skipped[k]} ${k === 'spline' ? 'curved spline' : k.toLowerCase()} piece${skipped[k] > 1 ? 's were' : ' was'} skipped${k === 'spline' ? ' (draw the path with lines and arcs)' : ''}.`,
          );
        const r = IMP.fromPrims(
          prims.map((p) => ({ ...p })),
          { defR: 2, gap: 0.2 },
          U.name,
          notes,
        );
        if (r.ok) return { ...r, wireD: null, path: true };
        return no(r.reason);
      }
      return no(
        skipped.spline
          ? 'The path is made of curved splines. Draw the wire path with lines and arcs (or fillets) and export it again.'
          : 'The file has no solid faces and no wire path. Export the wire as a solid body, or its centreline as a 3D sketch.',
      );
    }
    if (!cyls.length)
      return no(
        `No round straight sections found (${describe(stats)}). A wire part is a solid swept circle: straight cylinders joined by bends.`,
      );
    /* dominant wire radius by total straight length */
    const byR = new Map();
    for (const c of cyls) {
      const k = Math.round(c.r * 200) / 200;
      byR.set(k, (byR.get(k) || 0) + (c.t1 - c.t0));
    }
    const r = [...byR.entries()].sort((a, b) => b[1] - a[1])[0][0];
    const cs = cyls.filter((c) => Math.abs(c.r - r) < 0.01);
    /* merge faces of the same straight section (split cylinders) */
    const segs = [];
    for (const c of cs) {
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
    for (const s of segs) {
      s.e = [add(s.o, mul(s.z, s.t0)), add(s.o, mul(s.z, s.t1))];
      s.L = s.t1 - s.t0;
    }
    const segsOk = segs.filter((s) => s.L > 1e-3);
    /* join ends: two straights meet at a bend when their lines cross and both tangent lengths match */
    const cand = [];
    for (let i = 0; i < segsOk.length; i++)
      for (let j = i + 1; j < segsOk.length; j++)
        for (const ea of [0, 1])
          for (const eb of [0, 1]) {
            const A = segsOk[i],
              B = segsOk[j],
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
        const s = segsOk[si];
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
    for (let i = 0; i < segsOk.length; i++)
      for (const e of [0, 1])
        if (!seen.has(i) && !link.has(i + ':' + e)) chains.push(walk(i + ':' + e));
    for (let i = 0; i < segsOk.length; i++)
      if (!seen.has(i)) chains.push(walk(i + ':0')); /* closed loops */
    const clen = (ch) => ch.reduce((a, c) => a + c.s.L, 0);
    chains.sort((a, b) => clen(b) - clen(a));
    const ch = chains[0];
    /* bend points */
    const pts = [{ p: ch[0].s.e[ch[0].inEnd], r: 0 }];
    for (const c of ch) {
      if (c.bend) pts.push({ p: c.bend.S, r: c.bend.R, th: c.bend.th });
    }
    const last = ch[ch.length - 1];
    pts.push({ p: last.s.e[last.outEnd], r: 0 });
    /* is it really a wire? both ends need a flat round cap of the wire radius */
    const capAt = (p) => caps.some((c) => Math.abs(c.r - r) < 0.01 && len(sub(c.c, p)) < 0.02);
    const endsCapped = capAt(pts[0].p) && capAt(pts[pts.length - 1].p);
    if (!endsCapped)
      return no(
        `Found round sections of Ø${fx(2 * r)} mm, but their ends aren't round wire ends (flat caps), so this looks like a hole or shaft in another part, not a wire. (${describe(stats)})`,
      );
    /* bend radius cross-check with torus faces */
    const notes = [];
    let torMatch = 0;
    for (const q of pts)
      if (q.th) {
        const t = tors.find(
          (t) => Math.abs(t.r - r) < 0.01 && Math.abs(t.R - q.r) < Math.max(0.02, q.r * 0.01),
        );
        if (t) {
          q.r = t.R;
          torMatch++;
        }
      }
    const nb = pts.length - 2;
    if (nb && torMatch < nb)
      notes.push(
        `${nb - torMatch} of ${nb} bends have no matching torus face; their radii were worked out from the straight ends.`,
      );
    if (chains.length > 1)
      notes.push(
        `${chains.length} separate wire pieces found; imported the longest (${fx(clen(ch), 1)} mm of straights).`,
      );
    if (byR.size > 1)
      notes.push(
        `Round sections of other diameters were ignored (${[...byR.keys()]
          .filter((k) => k !== r)
          .map((k) => 'Ø' + fx(2 * k))
          .join(', ')}).`,
      );
    if (stats.bodies > 1) notes.push(`The file has ${stats.bodies} solid bodies.`);
    if (stats.other)
      notes.push(`Other faces ignored: ${describe({ ...stats, cyl: 0, tor: 0, plane: 0 })}.`);
    let dev = 0;
    for (let k = 0; k < ch.length; k++) dev += ch[k].s.L;
    for (const q of pts) if (q.th) dev += q.r * q.th;
    const radii = [...new Set(pts.filter((q) => q.th).map((q) => +q.r.toFixed(3)))];
    return {
      ok: true,
      wireD: +(2 * r).toFixed(4),
      pts: pts.map((q) => ({
        x: +q.p[0].toFixed(4),
        y: +q.p[1].toFixed(4),
        z: +q.p[2].toFixed(4),
        r: +(q.r || 0).toFixed(4),
      })),
      bends: nb,
      length: dev,
      radii,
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
  function describe(s) {
    const parts = [];
    if (s.cyl) parts.push(`${s.cyl} cylindrical`);
    if (s.tor) parts.push(`${s.tor} torus`);
    if (s.plane) parts.push(`${s.plane} flat`);
    for (const k in s.otherTypes || {})
      parts.push(
        `${s.otherTypes[k]} ${k.toLowerCase().replace(/_/g, ' ').replace(' surface', '')}`,
      );
    return parts.join(', ') + ' faces';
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
