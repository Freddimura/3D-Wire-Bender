/* Wire path importers for the Design workspace: DXF and SVG outlines (lines, arcs, polyline bulges,
   rounded-corner curves) and LRA bend tables. Every reader returns the same shape as the STEP reader:
   {ok, pts:[{x,y,z,r}], bends, length, radii, notes, units, wireD:null} or {ok:false, reason}.
   Arcs become a bend point at the crossing of their tangents with the arc's radius, so a drawn
   outline turns into the same bend points and radii a person would enter by hand. */
(function () {
  'use strict';
  const D = Math.PI / 180;
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
    add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
    mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
    len = (a) => Math.sqrt(dot(a, a)),
    nrm = (a) => {
      const l = len(a);
      return l > 1e-12 ? mul(a, 1 / l) : [0, 0, 0];
    };
  const cross = (a, b) => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
  const ang = (a, b) => Math.atan2(len(cross(a, b)), dot(a, b));
  /* rotate v about unit axis k by t (Rodrigues) */
  const rot = (v, k, t) => {
    const c = Math.cos(t),
      s = Math.sin(t);
    return add(add(mul(v, c), mul(cross(k, v), s)), mul(k, dot(k, v) * (1 - c)));
  };

  /* primitives: L line a→b; A arc a→b about centre c, unit normal n, sweep phi (0..2π) by the right-hand rule;
   K a rounded corner a→b whose tangents meet at k, with radius r (from a curve) */
  const tanA = (p) =>
    p.t === 'L'
      ? nrm(sub(p.b, p.a))
      : p.t === 'A'
        ? nrm(cross(p.n, sub(p.a, p.c)))
        : nrm(sub(p.k, p.a));
  const tanB = (p) =>
    p.t === 'L'
      ? nrm(sub(p.b, p.a))
      : p.t === 'A'
        ? nrm(cross(p.n, sub(p.b, p.c)))
        : nrm(sub(p.b, p.k));
  const rev = (p) =>
    p.t === 'A' ? { ...p, a: p.b, b: p.a, n: mul(p.n, -1) } : { ...p, a: p.b, b: p.a };
  const plen = (p) =>
    p.t === 'L'
      ? len(sub(p.b, p.a))
      : p.t === 'A'
        ? p.r * p.phi
        : len(sub(p.k, p.a)) + len(sub(p.b, p.k));

  const pathLength = (prims) => prims.reduce((sum, p) => sum + plen(p), 0);

  /* join primitives end to end; returns every chain, longest first */
  function chains(prims, tol) {
    const left = prims.filter((p) => plen(p) > tol * 0.01),
      out = [];
    const near = (u, v) => len(sub(u, v)) <= tol,
      deg = (pt) => left.reduce((n, p) => n + (near(p.a, pt) ? 1 : 0) + (near(p.b, pt) ? 1 : 0), 0);
    while (left.length) {
      let si = left.findIndex((p) => deg(p.a) === 1 || deg(p.b) === 1);
      if (si < 0) si = 0;
      let p = left.splice(si, 1)[0];
      if (deg(p.a) > 0 && deg(p.b) === 0) p = rev(p);
      /* walk backwards first if the start still connects */
      const ch = [p];
      let grew = true;
      while (grew) {
        grew = false;
        const e = ch[ch.length - 1].b;
        const j = left.findIndex((q) => near(q.a, e) || near(q.b, e));
        if (j >= 0) {
          let q = left.splice(j, 1)[0];
          if (!near(q.a, e)) q = rev(q);
          ch.push(q);
          grew = true;
        }
      }
      grew = true;
      while (grew) {
        grew = false;
        const s = ch[0].a;
        const j = left.findIndex((q) => near(q.a, s) || near(q.b, s));
        if (j >= 0) {
          let q = left.splice(j, 1)[0];
          if (!near(q.b, s)) q = rev(q);
          ch.unshift(q);
          grew = true;
        }
      }
      out.push({
        prims: ch,
        length: pathLength(ch),
        closed: ch.length > 1 && near(ch[0].a, ch[ch.length - 1].b),
      });
    }
    return out.sort((a, b) => b.length - a.length);
  }

  /* An arc up to this angle stays one bend: a little more than the machine bends in one go (154° in 5 mm wire). A tight
     arc cut in two could not be bent at all, because the second half would have no straight to push on. */
  const ONE_BEND = 155;
  /* the pieces of a longer arc */
  const ARC_PIECE = 120;

  /* the path without its last bit of this length */
  function shorten(prims, cut) {
    const out = [...prims],
      reach = (p) => (p.t === 'K' ? len(sub(p.b, p.k)) : plen(p));
    while (out.length > 1 && reach(out[out.length - 1]) <= cut)
      cut = Math.max(0, cut - plen(out.pop()));
    const p = out[out.length - 1],
      keep = Math.max(0, 1 - cut / reach(p));
    out[out.length - 1] =
      p.t === 'L'
        ? { ...p, b: add(p.a, mul(sub(p.b, p.a), keep)) }
        : p.t === 'A'
          ? { ...p, b: add(p.c, rot(sub(p.a, p.c), p.n, p.phi * keep)), phi: p.phi * keep }
          : { ...p, b: add(p.k, mul(sub(p.b, p.k), keep)), r: p.r * keep };
    return out;
  }

  /* A closed outline as a wire with two ends and a gap between them: at its first point when straights meet there, else in
     the middle of its longest straight. A wire that ends right at a bend is hard to make: nothing to push on or to hold. */
  function openEnds(prims, gap) {
    const room = prims.map((p) => (p.t === 'L' ? plen(p) : 0)),
      longest = room.reduce((most, L, i) => (L > room[most] + 1e-6 ? i : most), 0),
      asDrawn = room[0] > 0 && room[room.length - 1] > 2 * gap,
      moved = !asDrawn && room[longest] > 2 * gap;
    if (!moved) return { prims: shorten(prims, gap), moved };
    const p = prims[longest],
      middle = mul(add(p.a, p.b), 0.5);
    const path = [
      { ...p, a: middle },
      ...prims.slice(longest + 1),
      ...prims.slice(0, longest),
      { ...p, b: middle },
    ];
    return { prims: shorten(path, gap), moved };
  }

  /* arcs that follow each other on one circle are one arc: an outline or a face that was cut there */
  function joinArcs(prims) {
    const out = [];
    for (const p of prims) {
      const q = out[out.length - 1],
        same =
          q && q.t === 'A' && p.t === 'A' && len(sub(q.c, p.c)) < 1e-3 && dot(q.n, p.n) > 1 - 1e-6;
      if (same) out[out.length - 1] = { ...q, b: p.b, phi: q.phi + p.phi };
      else out.push(p);
    }
    return out;
  }

  /* chain → bend points. Arcs give a point where their end tangents cross; sharp joints get the default radius. */
  function toPts(ch, o) {
    const pts = [],
      defR = o.defR,
      P = (p, r) => pts.push({ x: p[0], y: p[1], z: p[2], r }),
      notes = [];
    let split = 0,
      kinks = 0;
    const gap = o.gap || 2,
      open = ch.closed ? openEnds(ch.prims, gap) : null,
      prims = joinArcs(open ? open.prims : ch.prims);
    if (open)
      notes.push(
        `The outline is closed. It starts ${open.moved ? 'in the middle of its longest straight' : 'at its first point'} and stops ${+gap.toFixed(2)} mm short so the ends don't touch.`,
      );
    P(prims[0].a, defR);
    prims.forEach((p, i) => {
      if (i > 0) {
        const q = prims[i - 1],
          t = ang(tanB(q), tanA(p));
        if (t > 0.05 * D) {
          if (q.t === 'L' && p.t === 'L') P(p.a, defR);
          else if (t > 2 * D) {
            P(p.a, defR);
            kinks++;
          }
        }
      }
      if (p.t === 'A') {
        const m = p.phi <= ONE_BEND * D ? 1 : Math.ceil(p.phi / (ARC_PIECE * D) - 1e-9);
        if (m > 1) split++;
        const ps = p.phi / m;
        let s = sub(p.a, p.c);
        for (let k = 0; k < m; k++) {
          const T = nrm(cross(p.n, s)),
            st = add(p.c, s);
          P(add(st, mul(T, p.r * Math.tan(ps / 2))), p.r);
          s = rot(s, p.n, ps);
        }
      } else if (p.t === 'K') P(p.k, p.r);
    });
    P(prims[prims.length - 1].b, defR);
    /* drop doubles */
    const out = [];
    for (const q of pts) {
      const l = out[out.length - 1];
      if (l && Math.hypot(q.x - l.x, q.y - l.y, q.z - l.z) < 1e-6) {
        l.r = Math.max(l.r, q.r);
        continue;
      }
      out.push(q);
    }
    if (split)
      notes.push(
        `${split} arc${split > 1 ? 's' : ''} of more than ${ONE_BEND}° became two or more bends with no straight between them.`,
      );
    if (kinks)
      notes.push(
        `${kinks} joint${kinks > 1 ? 's' : ''} between a curve and a line not tangent: a sharp bend there.`,
      );
    return { pts: out.map((q) => ({ x: r4(q.x), y: r4(q.y), z: r4(q.z), r: r4(q.r) })), notes };
  }
  const r4 = (v) => {
    const x = Math.round(v * 1e4) / 1e4;
    return Object.is(x, -0) ? 0 : x;
  };

  /* bend count, developed length and radii of a point list */
  function stats(pts) {
    const n = pts.length;
    let dev = 0,
      bends = 0;
    const radii = new Set(),
      V = pts.map((p) => [p.x, p.y, p.z]);
    for (let i = 0; i < n - 1; i++) dev += len(sub(V[i + 1], V[i]));
    for (let i = 1; i < n - 1; i++) {
      const th = ang(sub(V[i], V[i - 1]), sub(V[i + 1], V[i]));
      if (th > 0.01 * D) {
        bends++;
        const r = pts[i].r || 0;
        dev += r * th - 2 * r * Math.tan(Math.min(th, 179.5 * D) / 2);
        radii.add(+r.toFixed(3));
      }
    }
    return { bends, length: dev, radii: [...radii].sort((a, b) => a - b) };
  }

  function finish(prims, o, units, notes) {
    if (!prims.length) return { ok: false, reason: 'No lines, arcs or polylines were found.' };
    const sz = prims.reduce((m, p) => Math.max(m, ...p.a.map(Math.abs), ...p.b.map(Math.abs)), 1),
      tol = Math.max(1e-4, sz * 1e-6, o.tol || 0.01);
    const cs = chains(prims, tol);
    if (!cs.length) return { ok: false, reason: 'No connected path was found.' };
    if (cs.length > 1)
      notes.push(
        `The file holds ${cs.length} separate paths. The longest (${cs[0].length.toFixed(1)} mm) was used.`,
      );
    const r = toPts(cs[0], o);
    if (r.pts.length < 2) return { ok: false, reason: 'The path is too short.' };
    return {
      ok: true,
      ...stats(r.pts),
      pts: r.pts,
      notes: [...notes, ...r.notes],
      units,
      wireD: null,
    };
  }

  /* ---------- DXF ---------- */
  const DXFUNITS = {
    1: ['inches', 25.4],
    2: ['feet', 304.8],
    4: ['mm', 1],
    5: ['cm', 10],
    6: ['m', 1000],
    0: ['unitless (read as mm)', 1],
  };
  /* the entities of a drawing and its blocks (named groups of entities that INSERT places), as group codes */
  function dxfRead(pairs) {
    const ents = [],
      blocks = new Map();
    let sec = '',
      list = null, // where the entities of this section go
      cur = null;
    for (let i = 0; i < pairs.length; i++) {
      const [c, v] = pairs[i];
      if (c === 0) {
        cur = null;
        if (v === 'SECTION' || v === 'ENDSEC') {
          const nx = pairs[i + 1];
          sec = v === 'SECTION' && nx && nx[0] === 2 ? nx[1] : '';
          list = sec === 'ENTITIES' ? ents : null;
        } else if (sec === 'BLOCKS' && (v === 'BLOCK' || v === 'ENDBLK')) {
          cur = v === 'BLOCK' ? { type: v, f: {}, verts: [], ents: [] } : null;
          list = cur && cur.ents;
        } else if (list) {
          cur = { type: v, f: {}, verts: [] };
          list.push(cur);
        }
        continue;
      }
      if (!cur) continue;
      dxfField(cur, c, v);
      if (cur.type === 'BLOCK' && c === 2) blocks.set(v.toUpperCase(), cur);
    }
    const unit = pairs[pairs.findIndex(([c, v]) => c === 9 && v === '$INSUNITS') + 1];
    return { ents, blocks, units: unit && unit[0] === 70 ? +unit[1] : 0 };
  }
  function dxfField(ent, c, v) {
    const num = parseFloat(v),
      last = ent.verts[ent.verts.length - 1];
    if (ent.type !== 'LWPOLYLINE') ent.f[c] = c === 8 || c === 2 ? v : num;
    else if (c === 10) ent.verts.push({ x: num, y: 0, b: 0 });
    else if (c === 20 && last) last.y = num;
    else if (c === 42 && last) last.b = num;
    else ent.f[c] = num;
  }

  const isFlipped = (f) => f[230] != null && f[230] < 0;
  /* the common mirrored-extrusion case */
  const ocs = (f, x, y, z) => (isFlipped(f) ? [-x, y, -z] : [x, y, z]);

  /* one straight or bulged piece of a polyline. a and b are already mirrored for a flipped extrusion, so the arc
     turns the other way too (zsign) */
  function bulgePrim(a, b, bulge, zsign) {
    if (Math.abs(bulge) < 1e-9) return { t: 'L', a, b };
    const th = 4 * Math.atan(bulge * zsign),
      ch = sub(b, a),
      c = len(ch);
    if (c < 1e-12) return null;
    return {
      t: 'A',
      a,
      b,
      c: add(mul(add(a, b), 0.5), mul([-ch[1] / c, ch[0] / c, 0], c / 2 / Math.tan(th / 2))),
      r: Math.abs(c / 2 / Math.sin(th / 2)),
      n: [0, 0, Math.sign(th)],
      phi: Math.abs(th),
    };
  }
  function polyPrims(vs, closed, zs) {
    const out = [];
    for (let k = 0; k < vs.length - (closed ? 0 : 1); k++)
      out.push(bulgePrim(vs[k].p, vs[(k + 1) % vs.length].p, vs[k].b || 0, zs));
    return out.filter(Boolean);
  }
  function arcPrim(f, zs) {
    const r = f[40] || 0,
      x = f[10] || 0,
      y = f[20] || 0,
      z = f[30] || 0,
      from = (f[50] || 0) * D,
      to = (f[51] || 0) * D;
    let phi = to - from;
    while (phi <= 0) phi += 2 * Math.PI;
    const pt = (t) => ocs(f, x + r * Math.cos(t), y + r * Math.sin(t), z);
    return { t: 'A', a: pt(from), b: pt(to), c: ocs(f, x, y, z), r, n: [0, 0, zs], phi };
  }
  /* a primitive moved, turned, mirrored and scaled the same in every direction */
  const placed = (p, at, scale, mirrored) => {
    const q = { ...p, a: at(p.a), b: at(p.b) };
    if (p.t !== 'A') return q;
    return { ...q, c: at(p.c), r: p.r * scale, n: mirrored ? mul(p.n, -1) : p.n };
  };

  /* entities that hold no wire path and are left out without a word */
  const NO_PATH = new Set(
    'SEQEND VERTEX POINT TEXT MTEXT DIMENSION HATCH SOLID ATTRIB ATTDEF VIEWPORT'.split(' '),
  );
  const MAX_PRIMS = 20000,
    MAX_NESTED = 8;

  const linePrim = (f) => ({
    t: 'L',
    a: [f[10] || 0, f[20] || 0, f[30] || 0],
    b: [f[11] || 0, f[21] || 0, f[31] || 0],
  });
  /* an old-style polyline: its corners are the VERTEX entities after it */
  function oldPolyPrims(f, vertices, zs) {
    const flags = f[70] | 0,
      vs = vertices
        .filter((v) => !((v.f[70] | 0) & 16))
        .map(({ f: g }) => ({
          p: ocs(f, g[10] || 0, g[20] || 0, g[30] || 0),
          b: flags & 8 ? 0 : g[42] || 0,
        }));
    return polyPrims(vs, flags & 1, zs);
  }

  /* the lines and arcs of a list of entities in the drawing's own unit; `ctx` counts what was left out */
  function dxfPrims(ents, ctx, depth = 0) {
    const prims = [];
    for (let i = 0; i < ents.length && ctx.made + prims.length < MAX_PRIMS; i++) {
      const e = ents[i],
        f = e.f,
        zs = isFlipped(f) ? -1 : 1;
      if (e.type === 'LINE') prims.push(linePrim(f));
      else if (e.type === 'ARC') prims.push(arcPrim(f, zs));
      else if (e.type === 'LWPOLYLINE') {
        const vs = e.verts.map((v) => ({ p: ocs(f, v.x, v.y, f[38] || 0), b: v.b }));
        prims.push(...polyPrims(vs, (f[70] | 0) & 1, zs));
      } else if (e.type === 'POLYLINE') {
        const from = i + 1;
        while (i + 1 < ents.length && ents[i + 1].type === 'VERTEX') i++;
        prims.push(...oldPolyPrims(f, ents.slice(from, i + 1), zs));
      } else if (e.type === 'INSERT') prims.push(...insertPrims(f, ctx, depth));
      else if (!NO_PATH.has(e.type)) ctx.skipped[e.type] = (ctx.skipped[e.type] || 0) + 1;
    }
    ctx.made += prims.length;
    return prims;
  }

  /* a block reference: the block's lines and arcs at its place, turned, scaled and in rows and columns */
  function insertPrims(f, ctx, depth) {
    const block = ctx.blocks.get(String(f[2] || '').toUpperCase());
    if (!block || depth >= MAX_NESTED) {
      ctx.lost++;
      return [];
    }
    const inner = dxfPrims(block.ents, ctx, depth + 1),
      sx = f[41] || 1,
      sy = f[42] || 1,
      scale = Math.abs(sx);
    if (!inner.length) return [];
    if (Math.abs(scale - Math.abs(sy)) > 1e-6 * scale && inner.some((p) => p.t === 'A')) {
      ctx.uneven++;
      return [];
    }
    const base = block.f,
      turn = (f[50] || 0) * D,
      cos = Math.cos(turn),
      sin = Math.sin(turn),
      out = [];
    /* the sign of the x and y scale mirrors the block, a flipped extrusion mirrors it once more */
    const mirrored = sx * sy < 0 !== isFlipped(f);
    for (let row = 0; row < Math.max(1, f[71] | 0); row++)
      for (let col = 0; col < Math.max(1, f[70] | 0); col++) {
        const at = (p) => {
          const x = (p[0] - (base[10] || 0)) * sx + col * (f[44] || 0),
            y = (p[1] - (base[20] || 0)) * sy + row * (f[45] || 0),
            z = (p[2] - (base[30] || 0)) * (f[43] || 1);
          return ocs(
            f,
            (f[10] || 0) + x * cos - y * sin,
            (f[20] || 0) + x * sin + y * cos,
            (f[30] || 0) + z,
          );
        };
        if (ctx.made + out.length > MAX_PRIMS) return out;
        for (const p of inner) out.push(placed(p, at, scale, mirrored));
      }
    return out;
  }

  /* what was left out, in words */
  function dxfNotes(ctx) {
    const notes = Object.entries(ctx.skipped).map(
      ([type, n]) => `${n} ${type} entit${n > 1 ? 'ies' : 'y'} skipped.`,
    );
    if (ctx.skipped.SPLINE) notes.push('Convert splines to polylines with arcs first.');
    if (ctx.uneven)
      notes.push(
        `${ctx.uneven} block${ctx.uneven > 1 ? 's' : ''} with arcs skipped: stretched more in one direction than in the other. Explode the block in the drawing program first.`,
      );
    if (ctx.lost)
      notes.push(`${ctx.lost} block${ctx.lost > 1 ? 's' : ''} skipped: not found in the file.`);
    return notes;
  }

  function dxf(text, o = {}) {
    o = { defR: 2, gap: 2, ...o };
    const L = text.split(/\r\n|\r|\n/),
      pairs = [];
    /* blank lines after EOF are not a code/value pair */
    while (L.length && !L[L.length - 1].trim()) L.pop();
    for (let i = 0; i + 1 < L.length; i += 2) {
      const c = parseInt(L[i].trim(), 10);
      if (!isFinite(c))
        return { ok: false, reason: 'This is not a text DXF file (binary DXF is not supported).' };
      pairs.push([c, L[i + 1].trim()]);
    }
    const { ents, blocks, units } = dxfRead(pairs),
      ctx = { blocks, skipped: {}, uneven: 0, lost: 0, made: 0 },
      drawn = dxfPrims(ents, ctx),
      notes = [];
    let [uname, us] = DXFUNITS[units] || ['mm', 1];
    /* many files say metres or feet for a drawing made in mm: if the stated unit makes the part kilometres long, read mm */
    if (us > 25.4) {
      const mx = drawn.reduce(
        (m, p) => Math.max(m, ...[...p.a.slice(0, 2), ...p.b.slice(0, 2)].map(Math.abs)),
        0,
      );
      if (mx * us > 20000 && mx < 5000) {
        notes.push(
          `The file's unit is ${uname}, which would make the part ${((mx * us) / 1000).toFixed(0)} m across, so it was read as mm.`,
        );
        uname = 'mm (file says ' + uname + ')';
        us = 1;
      }
    }
    const prims = drawn.map((p) => placed(p, (q) => mul(q, us), us, false));
    return finish(prims, o, uname, [...notes, ...dxfNotes(ctx)]);
  }

  /* ---------- SVG ---------- */
  const M3 = (a, b) => [
    a[0] * b[0] + a[2] * b[1],
    a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3],
    a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4],
    a[1] * b[4] + a[3] * b[5] + a[5],
  ];
  function parseTf(s) {
    let m = [1, 0, 0, 1, 0, 0];
    if (!s) return m;
    const re = /(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g;
    let x;
    while ((x = re.exec(s))) {
      const a = x[2]
        .split(/[\s,]+/)
        .filter(Boolean)
        .map(Number);
      let t;
      switch (x[1]) {
        case 'matrix':
          t = a.length >= 6 ? a.slice(0, 6) : [1, 0, 0, 1, 0, 0];
          break;
        case 'translate':
          t = [1, 0, 0, 1, a[0] || 0, a[1] || 0];
          break;
        case 'scale':
          t = [a[0] ?? 1, 0, 0, a[1] ?? a[0] ?? 1, 0, 0];
          break;
        case 'rotate': {
          const r = (a[0] || 0) * D,
            c = Math.cos(r),
            s2 = Math.sin(r);
          t = [c, s2, -s2, c, 0, 0];
          if (a.length >= 3) t = M3(M3([1, 0, 0, 1, a[1], a[2]], t), [1, 0, 0, 1, -a[1], -a[2]]);
          break;
        }
        case 'skewX':
          t = [1, 0, Math.tan((a[0] || 0) * D), 1, 0, 0];
          break;
        default:
          t = [1, Math.tan((a[0] || 0) * D), 0, 1, 0, 0];
      }
      m = M3(m, t);
    }
    return m;
  }
  const UNIT = {
    mm: 1,
    cm: 10,
    in: 25.4,
    pt: 25.4 / 72,
    pc: 25.4 / 6,
    px: 25.4 / 96,
    '': 25.4 / 96,
  };
  /* a rectangle, with rounded corners when it has a corner radius: one radius stands for both, and is no more than
     half a side. A rounded one starts in the middle of its top side, so that the open end is on a straight */
  function svgRect([x, y, w, h], [rx, ry], line, corner) {
    if (!(w > 0 && h > 0)) return;
    const a = Math.min(rx || ry, w / 2),
      b = Math.min(ry || rx, h / 2),
      [r, d] = [x + w, y + h];
    if (!(a > 0 && b > 0)) {
      line([x, y], [r, y]);
      line([r, y], [r, d]);
      line([r, d], [x, d]);
      line([x, d], [x, y]);
      return;
    }
    const top = [x + w / 2, y];
    line(top, [r - a, y]);
    corner([r - a, y], [r, y], [r, y + b]);
    line([r, y + b], [r, d - b]);
    corner([r, d - b], [r, d], [r - a, d]);
    line([r - a, d], [x + a, d]);
    corner([x + a, d], [x, d], [x, d - b]);
    line([x, d - b], [x, y + b]);
    corner([x, y + b], [x, y], [x + a, y]);
    line([x + a, y], top);
  }
  /* shapes that are left out, in words */
  function svgSkipped(root) {
    const count = (tags) =>
      [...root.querySelectorAll(tags)].filter(
        (e) => !e.closest('defs,clipPath,mask,symbol,pattern,marker'),
      ).length;
    const notes = [],
      circles = count('circle,ellipse'),
      clones = count('use');
    if (circles)
      notes.push(
        `${circles} circle${circles > 1 ? 's' : ''} or ellipse${circles > 1 ? 's' : ''} skipped: a wire needs two ends.`,
      );
    if (clones)
      notes.push(
        `${clones} linked clone${clones > 1 ? 's' : ''} skipped. Unlink them in the drawing program first.`,
      );
    return notes;
  }
  function svg(text, o = {}) {
    o = { defR: 2, gap: 2, ...o };
    if (typeof DOMParser === 'undefined')
      return { ok: false, reason: 'SVG import needs a browser.' };
    const doc = new DOMParser().parseFromString(text, 'image/svg+xml'),
      root = doc.documentElement;
    if (
      !root ||
      root.nodeName.toLowerCase() !== 'svg' ||
      doc.getElementsByTagName('parsererror').length
    )
      return { ok: false, reason: 'This file is not a readable SVG.' };
    const vb = (root.getAttribute('viewBox') || '').split(/[\s,]+/).map(Number),
      wm = /^\s*([\d.]+)\s*([a-z]*)\s*$/i.exec(root.getAttribute('width') || '');
    let sc, units;
    if (wm && vb.length === 4 && vb[2] > 0 && UNIT[wm[2].toLowerCase()] != null) {
      sc = (+wm[1] * UNIT[wm[2].toLowerCase()]) / vb[2];
      units = wm[2] ? `${wm[2]} (page ${wm[1]} ${wm[2]} wide)` : 'px at 96 dpi';
    } else if (wm && UNIT[wm[2].toLowerCase()] != null && vb.length !== 4) {
      sc = UNIT[wm[2].toLowerCase()];
      units = wm[2] || 'px at 96 dpi';
    } else {
      sc = 1;
      units = 'user units read as mm';
    }
    const notes = [],
      prims = [];
    let curves = 0,
      ell = 0;
    const ctm = (elx) => {
      let m = [1, 0, 0, 1, 0, 0],
        e = elx;
      const list = [];
      while (e && e !== root.parentNode) {
        list.unshift(e.getAttribute && e.getAttribute('transform'));
        e = e.parentNode;
      }
      for (const t of list) m = M3(m, parseTf(t));
      return M3([sc, 0, 0, -sc, 0, 0], m);
    };
    const ap = (m, p) => [m[0] * p[0] + m[2] * p[1] + m[4], m[1] * p[0] + m[3] * p[1] + m[5], 0];
    for (const e of root.querySelectorAll('path,polyline,polygon,line,rect')) {
      if (e.closest('defs,clipPath,mask,symbol,pattern,marker')) continue;
      const m = ctm(e),
        det = m[0] * m[3] - m[1] * m[2],
        rs = Math.sqrt(Math.abs(det)),
        T = (p) => ap(m, p);
      const line = (a, b) => {
        if (Math.hypot(a[0] - b[0], a[1] - b[1]) > 1e-12) prims.push({ t: 'L', a: T(a), b: T(b) });
      };
      const corner = (a, k, b, depth) => {
        /* a curve from a to b whose end tangents meet at k becomes a rounded corner */
        const A = T(a),
          K = T(k),
          B = T(b),
          d0 = sub(K, A),
          d1 = sub(B, K),
          t = ang(d0, d1);
        if (len(d0) < 1e-9 || len(d1) < 1e-9 || t < 0.3 * D) {
          line(a, b);
          return;
        }
        const r = Math.min(len(d0), len(d1)) / Math.tan(t / 2);
        prims.push({ t: 'K', a: A, b: B, k: K, r });
      };
      const cubic = (p0, c1, c2, p3, depth = 0) => {
        let d0 = [c1[0] - p0[0], c1[1] - p0[1]],
          d1 = [p3[0] - c2[0], p3[1] - c2[1]];
        if (Math.hypot(...d0) < 1e-9) d0 = [c2[0] - p0[0], c2[1] - p0[1]];
        if (Math.hypot(...d1) < 1e-9) d1 = [p3[0] - c1[0], p3[1] - c1[1]];
        const den = d0[0] * d1[1] - d0[1] * d1[0];
        if (Math.abs(den) < 1e-12 * Math.hypot(...d0) * Math.hypot(...d1) + 1e-18) {
          line(p0, p3);
          return;
        }
        const s = ((p3[0] - p0[0]) * d1[1] - (p3[1] - p0[1]) * d1[0]) / den,
          u = (d0[0] * (p3[1] - p0[1]) - d0[1] * (p3[0] - p0[0])) / den,
          k = [p0[0] + d0[0] * s, p0[1] + d0[1] * s];
        if ((s > 0 && u > 0) || depth >= 3) {
          if (s > 0 && u > 0) corner(p0, k, p3);
          else line(p0, p3);
          return;
        }
        const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2],
          a1 = mid(p0, c1),
          bc = mid(c1, c2),
          c3 = mid(c2, p3),
          a2 = mid(a1, bc),
          b2 = mid(bc, c3),
          mm = mid(a2, b2);
        cubic(p0, a1, a2, mm, depth + 1);
        cubic(mm, b2, c3, p3, depth + 1);
      };
      const arc = (p0, rx, ry, phiDeg, fa, fs, p1) => {
        rx = Math.abs(rx);
        ry = Math.abs(ry);
        if (!rx || !ry) {
          line(p0, p1);
          return;
        }
        if (Math.abs(rx - ry) > 1e-6 * Math.max(rx, ry)) ell++;
        const ph = phiDeg * D,
          cp = Math.cos(ph),
          sp = Math.sin(ph),
          dx = (p0[0] - p1[0]) / 2,
          dy = (p0[1] - p1[1]) / 2,
          x1 = cp * dx + sp * dy,
          y1 = -sp * dx + cp * dy;
        const lam = (x1 * x1) / (rx * rx) + (y1 * y1) / (ry * ry);
        if (lam > 1) {
          rx *= Math.sqrt(lam);
          ry *= Math.sqrt(lam);
        }
        const num = rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1,
          dn = rx * rx * y1 * y1 + ry * ry * x1 * x1,
          co = (fa === fs ? -1 : 1) * Math.sqrt(Math.max(0, num / dn));
        const cx1 = (co * rx * y1) / ry,
          cy1 = (-co * ry * x1) / rx,
          cx = cp * cx1 - sp * cy1 + (p0[0] + p1[0]) / 2,
          cy = sp * cx1 + cp * cy1 + (p0[1] + p1[1]) / 2;
        const a0 = Math.atan2((y1 - cy1) / ry, (x1 - cx1) / rx),
          a1 = Math.atan2((-y1 - cy1) / ry, (-x1 - cx1) / rx);
        let dth = a1 - a0;
        if (fs && dth < 0) dth += 2 * Math.PI;
        if (!fs && dth > 0) dth -= 2 * Math.PI;
        const r = (rx + ry) / 2;
        prims.push({
          t: 'A',
          a: T(p0),
          b: T(p1),
          c: T([cx, cy]),
          r: r * rs,
          n: [0, 0, Math.sign(dth) * Math.sign(det)],
          phi: Math.abs(dth),
        });
      };
      const tag = e.nodeName.toLowerCase(),
        g = (k) => parseFloat(e.getAttribute(k)) || 0;
      if (tag === 'line') line([g('x1'), g('y1')], [g('x2'), g('y2')]);
      else if (tag === 'rect') {
        const x = g('x'),
          y = g('y'),
          w = g('width'),
          h = g('height');
        svgRect([x, y, w, h], [g('rx'), g('ry')], line, corner);
      } else if (tag === 'polyline' || tag === 'polygon') {
        const v = (e.getAttribute('points') || '')
            .trim()
            .split(/[\s,]+/)
            .map(Number),
          q = [];
        for (let k = 0; k + 1 < v.length; k += 2) q.push([v[k], v[k + 1]]);
        for (let k = 0; k < q.length - 1; k++) line(q[k], q[k + 1]);
        if (tag === 'polygon' && q.length > 2) line(q[q.length - 1], q[0]);
      } else {
        const tk =
          (e.getAttribute('d') || '').match(
            /[MmLlHhVvCcSsQqTtAaZz]|[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g,
          ) || [];
        let i = 0,
          cmd = '',
          p = [0, 0],
          st = [0, 0],
          lc = null,
          lq = null;
        const n = () => +tk[i++],
          /* arc flags are one digit each and may be written without a separator ("0160" = 0, 1, 60) */
          flag = () => {
            const t = tk[i] || '';
            if (t.length > 1 && /^[01]/.test(t)) {
              tk[i] = t.slice(1);
              return +t[0];
            }
            return +tk[i++];
          },
          isN = () => i < tk.length && !/^[A-Za-z]$/.test(tk[i]);
        while (i < tk.length) {
          if (/^[A-Za-z]$/.test(tk[i])) cmd = tk[i++];
          else if (!cmd) break;
          const rel = cmd === cmd.toLowerCase(),
            C = cmd.toUpperCase(),
            o2 = rel ? p : [0, 0],
            pt = () => {
              const x = n(),
                y = n();
              return [x + o2[0], y + o2[1]];
            };
          if (C === 'Z') {
            line(p, st);
            p = st;
            lc = lq = null;
            /* a number straight after Z is malformed: stop reading this path (it used to loop forever) */
            if (isN()) break;
            continue;
          }
          if (!isN()) break;
          if (C === 'M') {
            p = pt();
            st = p;
            cmd = rel ? 'l' : 'L';
            lc = lq = null;
          } else if (C === 'L') {
            const q = pt();
            line(p, q);
            p = q;
            lc = lq = null;
          } else if (C === 'H') {
            const q = [n() + (rel ? p[0] : 0), p[1]];
            line(p, q);
            p = q;
            lc = lq = null;
          } else if (C === 'V') {
            const q = [p[0], n() + (rel ? p[1] : 0)];
            line(p, q);
            p = q;
            lc = lq = null;
          } else if (C === 'C') {
            const c1 = pt(),
              c2 = pt(),
              q = pt();
            cubic(p, c1, c2, q);
            curves++;
            lc = c2;
            lq = null;
            p = q;
          } else if (C === 'S') {
            const c1 = lc ? [2 * p[0] - lc[0], 2 * p[1] - lc[1]] : p,
              c2 = pt(),
              q = pt();
            cubic(p, c1, c2, q);
            curves++;
            lc = c2;
            lq = null;
            p = q;
          } else if (C === 'Q') {
            const c = pt(),
              q = pt();
            corner(p, c, q);
            curves++;
            lq = c;
            lc = null;
            p = q;
          } else if (C === 'T') {
            const c = lq ? [2 * p[0] - lq[0], 2 * p[1] - lq[1]] : p,
              q = pt();
            corner(p, c, q);
            curves++;
            lq = c;
            lc = null;
            p = q;
          } else if (C === 'A') {
            const rx = n(),
              ry = n(),
              ph = n(),
              fa = flag(),
              fs = flag(),
              q = pt();
            arc(p, rx, ry, ph, !!fa, !!fs, q);
            p = q;
            lc = lq = null;
          } else break;
        }
      }
    }
    if (curves)
      notes.push(
        `${curves} curve${curves > 1 ? 's' : ''} read as rounded corners: the bend point is where the curve's end tangents cross.`,
      );
    if (ell) notes.push(`${ell} elliptical arc${ell > 1 ? 's' : ''} read as circular.`);
    notes.push(...svgSkipped(root));
    notes.push('The drawing lies flat in the XY plane, seen from the top.');
    return finish(prims, o, units, notes);
  }

  /* ---------- LRA bend table: feed (straight before each bend), rotation, bend angle, optional radius ---------- */
  function lra(text, o = {}) {
    o = { defR: 2, ...o };
    const rows = [];
    let tail = null;
    const notes = [];
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.replace(/(#|\/\/).*$/, '').trim();
      /* in a row with semicolons between the columns a comma is the decimal mark (10,5;0;90), the same rule as
         CSV import; a field with more than one comma (a legacy 10,0,90 row before a ; comment) is left alone */
      const fields = line
        .split(';')
        .map((field) => field.trim())
        .map((field, k, all) =>
          all.length > 1 && /^[+-]?\d*,\d+$/.test(field) ? field.replace(',', '.') : field,
        );
      const [l] = fields;
      if (!l) continue;
      if (/^tail\b/i.test(l)) {
        const v = /^tail$/i.test(l)
          ? fields.length === 2 && fields[1]
            ? Number(fields[1])
            : NaN
          : parseFloat(l.split(/[\s,]+/)[1]);
        if (isFinite(v)) tail = v;
        continue;
      }
      // Commas or spaces in the first field identify a legacy bend row.
      // A lone number followed only by text segments is a legacy tail with a comment.
      // An empty or numeric segment makes it a bend candidate. Invalid candidates
      // are skipped without falling back to the leading number as a tail.
      const semicolonRow =
        fields.length > 1 &&
        Number.isFinite(Number(l)) &&
        fields.slice(1).some((field) => !Number.isNaN(Number(field)) || /^nan$/i.test(field));
      if (semicolonRow && (fields.length < 3 || fields.length > 5 || fields.includes(''))) continue;
      const columns = semicolonRow ? fields : l.split(/[\s,]+/);
      const v = columns.map(Number);
      if (!v.every(isFinite)) continue;
      if (v.length >= 5 && Number.isInteger(v[0])) v.shift();
      if (semicolonRow && v.length > 4) continue;
      if (v.length === 1) {
        tail = v[0];
        continue;
      }
      if (v.length < 3) continue;
      rows.push({ L: v[0], R: v[1], A: v[2], r: v.length > 3 ? v[3] : o.defR });
    }
    if (!rows.length)
      return {
        ok: false,
        reason:
          'No bend rows were found. Each row needs feed, rotation and bend angle (and optionally radius).',
      };
    if (tail == null) {
      tail = rows[rows.length - 1].L || 10;
      notes.push(`No tail length in the table; the last straight is ${tail} mm.`);
    }
    let p = [0, 0, 0],
      d = [1, 0, 0],
      m = [0, 0, 1];
    const pts = [{ x: 0, y: 0, z: 0, r: o.defR }],
      tg = rows.map((w) => w.r * Math.tan((Math.min(Math.abs(w.A), 179.5) * D) / 2));
    rows.forEach((w, k) => {
      const L = w.L + (k ? tg[k - 1] : 0) + tg[k];
      if (L < 0) notes.push(`Bend ${k + 1}: the feed is shorter than the bends need.`);
      p = add(p, mul(d, L));
      pts.push({ x: r4(p[0]), y: r4(p[1]), z: r4(p[2]), r: w.r });
      m = rot(m, d, w.R * D);
      d = nrm(rot(d, m, w.A * D));
      m = nrm(sub(m, mul(d, dot(m, d))));
    });
    p = add(p, mul(d, tail + tg[tg.length - 1]));
    pts.push({ x: r4(p[0]), y: r4(p[1]), z: r4(p[2]), r: o.defR });
    notes.push('The first straight runs along +X and the first bend lies in the XY plane.');
    return { ok: true, ...stats(pts), pts, notes, units: 'mm, degrees', wireD: null };
  }

  const API = { dxf, svg, lra, stats, chains, pathLength, toPts, fromPrims: finish };
  if (typeof module !== 'undefined') module.exports = API;
  else window.WBImp = API;
})();
