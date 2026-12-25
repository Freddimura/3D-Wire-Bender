/* Wire Bender: write a wire part as a STEP solid (no DOM; also runs in Node).
   The wire is an exact B-rep, the same shape stepwire.js reads back: a cylinder face per straight, a torus face
   per bend and a flat round cap at each end, in one closed shell (AP214, millimetres). Each round face is closed
   by a seam edge; the seam point is carried along the wire (moved along the straights, turned with each bend),
   so every seam meets the next one on the shared circle. */
(function (root) {
  'use strict';
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
    add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
    mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s],
    dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
    cross = (a, b) => [
      a[1] * b[2] - a[2] * b[1],
      a[2] * b[0] - a[0] * b[2],
      a[0] * b[1] - a[1] * b[0],
    ],
    len = (a) => Math.hypot(a[0], a[1], a[2]),
    norm = (a) => {
      const l = len(a);
      return l > 1e-15 ? mul(a, 1 / l) : [0, 0, 0];
    };
  const DEG = Math.PI / 180;
  const EPS_ANG = 1e-6; // a smaller turn is a straight through the point (Design uses the same)
  const EPS_LEN = 1e-6; // mm
  const TOUCHING = 0.01; // mm: arcs that overlap by less only touch (sim-vector.js, for Design and Program)
  /* turn v about the unit axis k by angle a (Rodrigues) */
  const rot = (v, k, a) => {
    const c = Math.cos(a),
      s = Math.sin(a);
    return add(add(mul(v, c), mul(cross(k, v), s)), mul(k, dot(k, v) * (1 - c)));
  };
  /* the angle between two unit vectors (rad) */
  const angleOf = (a, b) => Math.atan2(len(cross(a, b)), Math.max(-1, Math.min(1, dot(a, b))));
  /* a unit vector at right angles to d */
  const perp = (d) => norm(cross(d, Math.abs(d[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]));

  /* The radius of the bend at each point. Arcs drawn end to end overlap by a hair when their points were rounded: they give
     way until they touch, so the solid closes. turns: how far the wire turns there (rad); lens: the straights after the
     points, corner to corner. */
  function fittedRadii(radii, turns, lens) {
    const takes = radii.map((r, i) => r * Math.tan(turns[i] / 2)),
      fitted = radii.slice();
    lens.forEach((room, i) => {
      const need = takes[i] + takes[i + 1];
      if (need <= room || need > room + TOUCHING) return;
      for (const j of [i, i + 1]) fitted[j] = Math.min(fitted[j], (radii[j] * room) / need);
    });
    return fitted;
  }

  /* the wire as straights and bends: [{kind:'line', a, b, d} | {kind:'arc', a, b, o, k, R, th}]
     Same geometry as the Design view: each bend is a fillet of radius r tangent to both straights. */
  function sections(part) {
    const pts = ((part && part.pts) || []).map((p) => [+p.x, +p.y, +p.z]);
    const rho = (+part.wireD || 0) / 2;
    if (pts.length < 2) return { ok: false, reason: 'A wire needs at least two points.' };
    if (!(rho > 0)) return { ok: false, reason: 'The wire diameter is missing.' };
    if (pts.some((p) => p.some((v) => !Number.isFinite(v))))
      return { ok: false, reason: 'A point has no valid position.' };
    /* drop repeated points */
    const P = [pts[0]],
      Rr = [0];
    for (let i = 1; i < pts.length; i++) {
      if (len(sub(pts[i], P[P.length - 1])) > EPS_LEN) {
        P.push(pts[i]);
        Rr.push(+part.pts[i].r || 0);
      }
    }
    const n = P.length;
    if (n < 2) return { ok: false, reason: 'All points are at the same place.' };
    const dirs = [],
      lens = [];
    for (let i = 0; i < n - 1; i++) {
      const v = sub(P[i + 1], P[i]);
      lens.push(len(v));
      dirs.push(norm(v));
    }
    /* bends at the inner points */
    const turns = P.map((_, i) => (i > 0 && i < n - 1 ? angleOf(dirs[i - 1], dirs[i]) : 0)),
      radii = fittedRadii(Rr, turns, lens),
      bend = [];
    for (let i = 1; i < n - 1; i++) {
      const a = dirs[i - 1],
        b = dirs[i],
        th = turns[i];
      if (!(th > EPS_ANG)) {
        bend[i] = null;
        continue;
      }
      if (th > 179.5 * DEG)
        return {
          ok: false,
          reason: `Point ${i + 1} turns the wire straight back on itself (180°).`,
        };
      const r = radii[i];
      if (!(Rr[i] > rho * 1.0001))
        return {
          ok: false,
          reason: `The bend at point ${i + 1} has a radius of ${+Rr[i].toFixed(3)} mm. A solid needs more than half the wire diameter (${+rho.toFixed(3)} mm).`,
        };
      const t = r * Math.tan(th / 2),
        k = norm(cross(a, b)),
        A = sub(P[i], mul(a, t)),
        B = add(P[i], mul(b, t)),
        u = norm(sub(b, mul(a, dot(a, b)))), // from the bend start towards the centre
        o = add(A, mul(u, r));
      bend[i] = { a: A, b: B, o, k, R: r, th, t };
    }
    const out = [];
    for (let i = 0; i < n - 1; i++) {
      const s = bend[i] ? bend[i].b : P[i],
        e = bend[i + 1] ? bend[i + 1].a : P[i + 1],
        straight = lens[i] - (bend[i] ? bend[i].t : 0) - (bend[i + 1] ? bend[i + 1].t : 0);
      if (straight < -EPS_LEN)
        return {
          ok: false,
          reason: `The bends at both ends of straight ${i + 1} overlap (${(-straight).toFixed(2)} mm too short). Fix the part before exporting a solid.`,
        };
      if (straight > EPS_LEN) {
        const last = out[out.length - 1];
        /* a straight through a point without a bend continues the previous one */
        if (
          last &&
          last.kind === 'line' &&
          len(sub(last.b, s)) < EPS_LEN &&
          dot(last.d, dirs[i]) > 1 - 1e-9
        )
          last.b = e;
        else out.push({ kind: 'line', a: s, b: e, d: dirs[i] });
      }
      if (bend[i + 1]) out.push({ kind: 'arc', ...bend[i + 1] });
    }
    if (!out.length) return { ok: false, reason: 'The wire has no length.' };
    return { ok: true, rho, sec: out, start: P[0], end: P[n - 1], d0: dirs[0], d1: dirs[n - 2] };
  }

  /* ---------- STEP text ---------- */
  const num = (v) => {
    if (Math.abs(v) < 1e-12) v = 0;
    const s = (+v.toPrecision(15)).toString().toUpperCase();
    return /[.E]/.test(s) ? s.replace(/^(-?\d+)E/, '$1.E') : s + '.';
  };
  const str = (s) =>
    "'" +
    String(s)
      .replace(/[^\x20-\x7e]/g, '_')
      .replace(/'/g, "''")
      .replace(/\\/g, '\\\\') +
    "'";

  function toStep(part, opt = {}) {
    const g = sections(part);
    if (!g.ok) return g;
    const { rho, sec } = g;
    const L = [];
    let id = 0;
    const e = (txt) => {
      L.push(`#${++id}=${txt};`);
      return '#' + id;
    };
    const pt = (p) => e(`CARTESIAN_POINT('',(${p.map(num).join(',')}))`);
    const dir = (d) => e(`DIRECTION('',(${norm(d).map(num).join(',')}))`);
    const ax = (o, z, x) => e(`AXIS2_PLACEMENT_3D('',${pt(o)},${dir(z)},${dir(x)})`);
    const name = String(opt.name || part.name || 'wire part');

    /* product, units and context */
    const appCtx = e("APPLICATION_CONTEXT('core data for automotive mechanical design processes')");
    e(
      `APPLICATION_PROTOCOL_DEFINITION('international standard','automotive_design',2000,${appCtx})`,
    );
    const prodCtx = e(`PRODUCT_CONTEXT('',${appCtx},'mechanical')`);
    const prod = e(`PRODUCT(${str(name)},${str(name)},'',(${prodCtx}))`);
    e(`PRODUCT_RELATED_PRODUCT_CATEGORY('part',$,(${prod}))`);
    const pdf = e(`PRODUCT_DEFINITION_FORMATION('','',${prod})`);
    const pdc = e(`PRODUCT_DEFINITION_CONTEXT('part definition',${appCtx},'design')`);
    const pd = e(`PRODUCT_DEFINITION('design','',${pdf},${pdc})`);
    const pds = e(`PRODUCT_DEFINITION_SHAPE('','',${pd})`);
    const mm = e('(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT(.MILLI.,.METRE.))');
    const rad = e('(NAMED_UNIT(*)PLANE_ANGLE_UNIT()SI_UNIT($,.RADIAN.))');
    const sr = e('(NAMED_UNIT(*)SI_UNIT($,.STERADIAN.)SOLID_ANGLE_UNIT())');
    const unc = e(
      `UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(1.E-06),${mm},'distance_accuracy_value','confusion accuracy')`,
    );
    const ctx = e(
      `(GEOMETRIC_REPRESENTATION_CONTEXT(3)GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((${unc}))GLOBAL_UNIT_ASSIGNED_CONTEXT((${mm},${rad},${sr}))REPRESENTATION_CONTEXT('Context #1','3D Context with UNIT and UNCERTAINTY'))`,
    );

    /* the cross-section circles: circle k sits where section k starts (and the last one at the end) */
    let X = perp(g.d0); // seam direction, carried along the wire
    const rings = [];
    const ring = (c, t) => {
      const v = e(`VERTEX_POINT('',${pt(add(c, mul(X, rho)))})`);
      const crv = e(`CIRCLE('',${ax(c, t, X)},${num(rho)})`);
      const edge = e(`EDGE_CURVE('',${v},${v},${crv},.T.)`);
      rings.push({ c, t, X: X.slice(), v, edge });
      return rings[rings.length - 1];
    };
    const faces = [];
    const face = (loop, surf, same = '.T.') => {
      const lp = e(`EDGE_LOOP('',(${loop.join(',')}))`);
      const fb = e(`FACE_OUTER_BOUND('',${lp},.T.)`);
      faces.push(e(`ADVANCED_FACE('',(${fb}),${surf},${same})`));
    };
    const oe = (edge, sense) => e(`ORIENTED_EDGE('',*,*,${edge},${sense ? '.T.' : '.F.'})`);
    const tube = (r0, r1, seam, surf) =>
      face([oe(r0.edge, true), oe(seam, true), oe(r1.edge, false), oe(seam, false)], surf);

    let cur = ring(sec[0].a, sec[0].kind === 'line' ? sec[0].d : g.d0);
    /* start cap: its outside faces back along the wire */
    face([oe(cur.edge, false)], e(`PLANE('',${ax(cur.c, mul(cur.t, -1), X)})`));
    for (const s of sec) {
      const pa = add(cur.c, mul(X, rho));
      if (s.kind === 'line') {
        const L0 = len(sub(s.b, s.a));
        const next = ring(s.b, s.d);
        const seam = e(
          `EDGE_CURVE('',${cur.v},${next.v},${e(`LINE('',${pt(pa)},${e(`VECTOR('',${dir(s.d)},${num(L0)})`)})`)},.T.)`,
        );
        tube(cur, next, seam, e(`CYLINDRICAL_SURFACE('',${ax(cur.c, s.d, X)},${num(rho)})`));
        cur = next;
      } else {
        /* the seam point turns about the bend axis through the bend centre */
        const tEnd = rot(cur.t, s.k, s.th);
        X = norm(rot(X, s.k, s.th));
        const next = ring(s.b, tEnd);
        const h = dot(sub(pa, s.o), s.k),
          sc = add(s.o, mul(s.k, h)),
          sr0 = sub(pa, sc),
          srad = len(sr0);
        const seamCurve = e(`CIRCLE('',${ax(sc, s.k, sr0)},${num(srad)})`);
        const seam = e(`EDGE_CURVE('',${cur.v},${next.v},${seamCurve},.T.)`);
        tube(
          cur,
          next,
          seam,
          e(`TOROIDAL_SURFACE('',${ax(s.o, s.k, sub(s.a, s.o))},${num(s.R)},${num(rho)})`),
        );
        cur = next;
      }
    }
    /* end cap: its outside faces on along the wire */
    face([oe(cur.edge, true)], e(`PLANE('',${ax(cur.c, cur.t, X)})`));

    const shell = e(`CLOSED_SHELL('',(${faces.join(',')}))`);
    const solid = e(`MANIFOLD_SOLID_BREP(${str(name)},${shell})`);
    const origin = ax([0, 0, 0], [0, 0, 1], [1, 0, 0]);
    const rep = e(`ADVANCED_BREP_SHAPE_REPRESENTATION('',(${origin},${solid}),${ctx})`);
    e(`SHAPE_DEFINITION_REPRESENTATION(${pds},${rep})`);

    const date = (opt.date || new Date()).toISOString().slice(0, 19);
    const file = String(opt.file || name + '.step');
    const text = [
      'ISO-10303-21;',
      'HEADER;',
      `FILE_DESCRIPTION((${str('Wire Bender wire part, wire diameter ' + +(2 * rho).toFixed(4) + ' mm')}),'2;1');`,
      `FILE_NAME(${str(file)},'${date}',(''),(''),'Wire Bender','Wire Bender','');`,
      "FILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));",
      'ENDSEC;',
      'DATA;',
      ...L,
      'ENDSEC;',
      'END-ISO-10303-21;',
      '',
    ].join('\n');
    /* developed length and volume, for the message and the tests */
    let dev = 0;
    for (const s of sec) dev += s.kind === 'line' ? len(sub(s.b, s.a)) : s.R * s.th;
    return { ok: true, text, faces: faces.length, length: dev, volume: Math.PI * rho * rho * dev };
  }

  const API = { sections, toStep };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.WBStepOut = API;
})(typeof window !== 'undefined' ? window : globalThis);
