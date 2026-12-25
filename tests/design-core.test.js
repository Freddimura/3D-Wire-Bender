/* Tests for app/design-core.js: the Design workspace's part records, live check, bend arcs, parameter
   expressions and dimension locks, run without the page. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const D = require('../app/design-core.js');
const { loadExamples } = require('./helpers.js');

const M = D.cleanM({});
const mk = (p, r = 5, extra = {}) => ({
  name: 'test',
  wireD: 2,
  pts: p.map(([x, y, z], i) => ({ x, y, z, r: i && i < p.length - 1 ? r : 0 })),
  ...extra,
});
const near = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol, `${a} ≠ ${b}`);
const msgs = (C) => C.iss.map((i) => `${i.lvl}: ${i.msg}`);
const L_POINTS = [
  [0, 0, 0],
  [50, 0, 0],
  [50, 50, 0],
];

test('cleanM fills defaults, keeps numbers and refuses negatives', () => {
  assert.deepEqual(D.cleanM(null), D.MDEF);
  const m = D.cleanM({ minFeed: '12', maxBend: -5, bidir: false, junk: 1 });
  assert.equal(m.minFeed, 12);
  assert.equal(m.maxBend, 0);
  assert.equal(m.bidir, false);
  assert.equal(m.junk, undefined);
});

test('cleanPart keeps a valid part and drops what does not belong', () => {
  const p = D.cleanPart(
    {
      id: '../evil',
      name: 'x'.repeat(200),
      wireD: 'abc',
      pts: [{ x: 0, y: 0, z: 0, k: 'ab1' }, { x: 'no' }, { x: 1, y: 2, z: 3, r: -4, k: 'BAD KEY' }],
      corr: { 1: 2.5, 2: 99, x: 1 },
      params: [
        { n: 'W', v: 40 },
        { n: 'W', v: 1 },
        { n: '1bad', v: 2 },
      ],
      cons: [{ t: 'len', a: 'ab1', b: 'cd2', e: 'W' }, { t: 'evil' }],
      tags: [' a ', '', 'b'],
      closed: 1,
    },
    7,
  );
  assert.equal(p.id, undefined, 'an id with a path in it is dropped');
  assert.equal(p.name.length, 80);
  assert.equal(p.wireD, 2);
  assert.equal(p.pts.length, 2);
  assert.equal(p.pts[0].r, 7, 'a missing radius takes the default radius given');
  assert.equal(p.pts[0].k, 'ab1');
  assert.equal(p.pts[1].r, 0);
  assert.equal(p.pts[1].k, undefined);
  assert.deepEqual(p.corr, { 1: 2.5 });
  assert.deepEqual(p.params, [{ n: 'W', v: 40 }]);
  assert.deepEqual(p.cons, [{ t: 'len', a: 'ab1', b: 'cd2', e: 'W' }]);
  assert.deepEqual(p.tags, ['a', 'b']);
  assert.equal(p.closed, true);
  assert.deepEqual(D.cleanPart(D.sample()).pts.length, 6);
});

test('compute: an L bracket has the right tangents, straights, rotation and length', () => {
  const C = D.compute(
    mk([
      [0, 0, 0],
      [60, 0, 0],
      [60, 40, 0],
    ]),
    M,
  );
  near(C.V[1].theta, Math.PI / 2);
  near(C.V[1].t, 5, 1e-9); // r·tan(45°)
  assert.deepEqual(
    C.S.map((s) => +s.straight.toFixed(9)),
    [55, 35],
  );
  near(C.dev, 55 + 35 + (5 * Math.PI) / 2);
  assert.equal(C.bends, 1);
  assert.equal(C.V[1].A, 90);
  assert.equal(C.V[1].R, 0);
  assert.deepEqual(C.iss, []);
});

test('compute: a bend in another plane rotates the head', () => {
  const C = D.compute(
    mk([
      [0, 0, 0],
      [60, 0, 0],
      [60, 40, 0],
      [60, 40, 40],
    ]),
    M,
  );
  assert.equal(C.bends, 2);
  near(Math.abs(C.V[2].R), 90, 1e-9);
  near(Math.abs(C.V[2].A), 90, 1e-9);
});

test('compute: a bend the head cannot turn to is named, with what helps', () => {
  const turns = (points, limits, opt) =>
      D.compute(mk(points), D.cleanM(limits), opt).iss.filter(({ msg }) => /can't turn/.test(msg)),
    /* two bends in planes 90° apart */
    corner = [
      [0, 0, 0],
      [60, 0, 0],
      [60, 60, 0],
      [60, 60, 60],
    ];
  assert.deepEqual(turns(corner, { rotLimit: 45 }), [], 'one bend at -45°, one at 45°');
  const [issue, more] = turns(corner, { rotLimit: 40 });
  assert.equal(more, undefined);
  assert.deepEqual([issue.lvl, issue.v], ['warn', 2]);
  assert.equal(
    issue.msg,
    "Point 2: the head can't turn far enough for this bend, its limit is ±40°.",
  );
  assert.match(issue.rec, /^Turn this bend closer to the plane of the others/);
  assert.match(turns(corner, { rotLimit: 40, bidir: false })[0].rec, /^Switch on two-sided/);
  /* 0 is endless, but not when it comes from Program: there the head can't turn at all */
  assert.deepEqual(turns(corner, { rotLimit: 0 }), []);
  assert.equal(turns(corner, { rotLimit: 0 }, { locked: new Set(['rotLimit']) }).length, 1);
  /* a wire that winds on and on in the same sense: the head goes back the other way, all bends are reached */
  const helix = Array.from({ length: 12 }, (_, i) => {
    const a = (i * 100 * Math.PI) / 180;
    return [60 * Math.cos(a), 60 * Math.sin(a), 25 * i];
  });
  const cum = D.compute(mk(helix), D.cleanM({ bidir: false })).V.map((v) => Math.abs(v.cum));
  assert.ok(Math.max(...cum) > 180, `the rotations add up to ${Math.max(...cum)}°`);
  assert.deepEqual(turns(helix, { rotLimit: 180, bidir: false }), []);
  assert.deepEqual(turns(helix, { rotLimit: 90 }), []);
});

test('compute: the check finds each problem and offers its fix', () => {
  // straight between the bends below the minimum
  let C = D.compute(
    mk([
      [0, 0, 0],
      [40, 0, 0],
      [40, 20, 0],
      [0, 20, 0],
    ]),
    M,
  );
  assert.match(msgs(C).join('\n'), /err: Segment 1–2: straight is 10 mm, below the 15 mm minimum/);
  assert.deepEqual(C.iss[0].fix, { k: 'len', s: 1, L: 25 });
  // bends that overlap
  C = D.compute(
    mk([
      [0, 0, 0],
      [40, 0, 0],
      [40, 6, 0],
      [0, 6, 0],
    ]),
    M,
  );
  assert.match(msgs(C).join('\n'), /the bends at each end overlap by 4 mm/);
  // too tight a radius and a point with no bend
  C = D.compute(
    mk(
      [
        [0, 0, 0],
        [40, 0, 0],
        [80, 0, 0],
        [80, 40, 0],
      ],
      1,
    ),
    M,
  );
  const all = msgs(C).join('\n');
  assert.match(all, /info: Point 1 has no bend/);
  assert.match(all, /warn: Point 2: radius 1 mm is below the machine minimum of 3 mm/);
  // past the bend limit, and folded back on itself
  C = D.compute(
    mk([
      [0, 0, 0],
      [40, 0, 0],
      [0, 20, 0],
    ]),
    M,
  );
  assert.match(msgs(C)[0], /err: Point 1: bend of 153\.4° exceeds the 150° limit/);
  assert.deepEqual(C.iss[0].fix, { k: 'bend', v: 1, A: 150 });
  C = D.compute(
    mk(
      [
        [0, 0, 0],
        [40, 0, 0],
        [0, 0.5, 0],
      ],
      0,
    ),
    M,
  );
  assert.match(msgs(C)[0], /err: Point 1: the wire folds back on itself/);
  assert.equal(C.iss[0].lvl, 'err', 'errors are listed first');
  // longer than a rod
  C = D.compute(
    mk([
      [0, 0, 0],
      [3000, 0, 0],
    ]),
    M,
  );
  assert.match(msgs(C)[0], /Developed length 3000 mm is longer than the 2500 mm maximum/);
  // a wire that touches itself
  C = D.compute(
    mk([
      [0, 0, 0],
      [60, 0, 0],
      [60, 30, 0],
      [30, 30, 0],
      [30, -30, 1],
    ]),
    M,
  );
  assert.match(msgs(C).join('\n'), /The wire touches itself/);
});

test('bendTable: a point on a straight adds to the feed before the next bend', () => {
  const plain = D.bendTable(D.compute(mk(L_POINTS), M));
  const split = [L_POINTS[0], [20, 0, 0], ...L_POINTS.slice(1, 2), [50, 25, 0], L_POINTS[2]];
  const table = D.bendTable(D.compute(mk(split), M));
  assert.equal(table.bends.length, 1);
  near(table.bends[0].L, 45);
  near(table.bends[0].A, 90, 1e-6);
  near(table.tail, 45);
  near(plain.bends[0].L, 45);
  near(plain.tail, 45);
  assert.deepEqual(D.bendTable(D.compute(mk([[0, 0, 0]]), M)), { bends: [], tail: null });
});

test("compute: a radius larger than the machine's is step bent without a note", () => {
  const pts = [
    [0, 0, 0],
    [60, 0, 0],
    [60, 60, 0],
  ];
  const locked = new Set(['defR']);
  let C = D.compute(mk(pts, M.defR + 20), M, { locked });
  assert.deepEqual(msgs(C), [], 'no note for step bending');
  // a radius below the machine's still gets its note and fix
  C = D.compute(mk(pts, M.defR - 1), M, { locked });
  assert.match(msgs(C).join('\n'), /info: 1 bend uses another radius than the machine's/);
});

test('compute: the examples are clean with the default machine', () => {
  for (const ex of Object.values(loadExamples())) {
    const C = D.compute(mk(ex.p, M.defR), M);
    assert.deepEqual(
      C.iss.filter((i) => i.lvl === 'err'),
      [],
      ex.n,
    );
  }
});

test('pieces: bend arcs start and end on the straights, tangent to them', () => {
  const C = D.compute(
    mk([
      [0, 0, 0],
      [60, 0, 0],
      [60, 40, 0],
      [60, 40, 40],
    ]),
    M,
  );
  const { arcs, str } = D.pieces(C);
  for (const i of [1, 2]) {
    const a = arcs[i].pts;
    assert.ok(
      a[0].distanceTo(str[i - 1][1]) < 1e-9,
      `arc ${i} starts where straight ${i - 1} ends`,
    );
    assert.ok(
      a[a.length - 1].distanceTo(str[i][0]) < 1e-9,
      `arc ${i} ends where straight ${i} starts`,
    );
    for (const p of a)
      near(p.distanceTo(a[0].clone().add(arcs[i].u.clone().multiplyScalar(5))), 5, 1e-9);
  }
});

test('evalExpr: numbers and parameter expressions, nothing else', () => {
  const ps = [
    { n: 'W', v: 40 },
    { n: 'H', v: 10 },
  ];
  assert.equal(D.evalExpr('12.5', ps), 12.5);
  assert.equal(D.evalExpr('-3e2', ps), -300);
  assert.equal(D.evalExpr('W/2+5', ps), 25);
  assert.equal(D.evalExpr('(W - H) * 2', ps), 60);
  assert.equal(D.evalExpr('W - H - 5', ps), 25, 'left to right');
  assert.equal(D.evalExpr('W / H / 2', ps), 2, 'left to right');
  assert.equal(D.evalExpr('2 + H * 3', ps), 32, '* before +');
  assert.equal(D.evalExpr('-W + 2 * -H', ps), -60);
  assert.equal(D.evalExpr('.5 * W + 1e1', ps), 30);
  for (const bad of [
    '',
    'X+1',
    'alert(1)',
    'constructor',
    'W;H',
    '1/0',
    '"a"',
    'W.constructor',
    'this',
    'W H',
    '2W',
    'W+',
    '(W',
    'W)',
    '1.2.3',
    'W**2',
    'W//2',
  ])
    assert.ok(Number.isNaN(D.evalExpr(bad, ps)), bad);
});

test('evalExpr works where text may not run as code, as in the app (its security policy)', () => {
  const real = globalThis.Function;
  globalThis.Function = /** @type {any} */ (
    () => {
      throw new EvalError('blocked by the Content Security Policy');
    }
  );
  try {
    assert.equal(D.evalExpr('W*2', [{ n: 'W', v: 40 }]), 80);
  } finally {
    globalThis.Function = real;
  }
});

test('consSolve: length, angle and axis locks move the far side of the part', () => {
  const part = mk(
    [
      [0, 0, 0],
      [50, 0, 0],
      [50, 30, 0],
      [80, 30, 10],
    ],
    5,
    { params: [{ n: 'W', v: 70 }] },
  );
  D.ensureIds(part);
  const [a, b, c, d] = part.pts.map((p) => p.k);
  part.cons = [
    { t: 'len', a, b, e: 'W' },
    { t: 'ang', v: c, e: '90' },
    { t: 'ax', a: b, b: c, ax: 'y' },
  ];
  const res = D.consSolve(part, 0);
  assert.ok(res < 1e-6, `solved (${res})`);
  const P = part.pts;
  near(P[1].x - P[0].x, 70, 1e-3);
  assert.deepEqual([P[0].x, P[0].y, P[0].z], [0, 0, 0], 'the fixed point stays');
  near(P[2].x, P[1].x, 1e-3);
  const C = D.compute(part, M);
  near(C.V[2].theta * (180 / Math.PI), 90, 1e-3);
  assert.equal(d, P[3].k);
});

test('consSolve: a lock whose points are gone is dropped and reported', () => {
  const part = mk([
    [0, 0, 0],
    [50, 0, 0],
    [50, 30, 0],
  ]);
  D.ensureIds(part);
  part.cons = [{ t: 'len', a: part.pts[0].k, b: 'gone', e: '10' }];
  let told = '';
  assert.equal(
    D.consSolve(part, 0, (t) => (told = t)),
    0,
  );
  assert.equal(told, '1 dimension lock was removed: the points it belongs to changed');
  assert.equal(part.cons, undefined);
});

test('ensureIds gives every point a unique id and keeps good ones', () => {
  const part = mk([
    [0, 0, 0],
    [1, 0, 0],
    [2, 0, 0],
  ]);
  part.pts[0].k = 'keep1';
  part.pts[1].k = 'keep1';
  D.ensureIds(part);
  assert.equal(part.pts[0].k, 'keep1');
  assert.equal(new Set(part.pts.map((p) => p.k)).size, 3);
});

test('every parametric shape makes a part the check accepts (coils: arcs meet without overlapping)', () => {
  const S = require('../app/design-shapes.js');
  let wireD = 2;
  const { SHAPES, coilGeom } = S.make(() => ({ M, wireD }));
  for (const [id, def] of Object.entries(SHAPES)) {
    const o = {};
    for (const [k, , , v] of def.f()) o[k] = v;
    const g = def.gen(o);
    assert.ok(g.length >= 3, id);
    const part = {
      wireD,
      pts: g.map((q) => ({ x: q.x, y: q.y, z: q.z, r: q.r != null ? q.r : M.defR })),
    };
    const C = D.compute(part, M);
    if (id === 'coil') {
      // consecutive arcs meet tangentially: zero straight, never an overlap (Program step-bends them)
      for (const s of C.S.slice(1, -1))
        assert.ok(s.straight > -1e-6 && s.straight < 0.01, `coil straight ${s.straight}`);
    } else
      assert.deepEqual(
        C.iss.filter((i) => i.lvl === 'err').map((i) => i.msg),
        [],
        id,
      );
  }
  // a coil measured outside, inside or on the mean diameter
  const base = { D: 30, p: 12, t: 2, hand: 1, k: 8, Li: 30, Lo: 30 };
  wireD = 3;
  assert.equal(coilGeom({ ...base, dm: 'out' }).Dm, 27);
  assert.equal(coilGeom({ ...base, dm: 'in' }).Dm, 33);
  const c = coilGeom({ ...base, dm: 'mean' });
  assert.equal(c.Dm, 30);
  assert.equal(c.N, 16);
  assert.equal(c.turns, 2);
  assert.ok(c.r < c.R && c.R - c.r < 0.01, 'the bend radius rounds down to the micron');
  assert.equal(c.pts[0].r, M.defR);
});

test('a corner of an imported wire may take the machine radius, a wide curve keeps its own', () => {
  assert.equal(D.widestCorner(2.5, 1), 5, 'twice the radius the machine bends to');
  assert.equal(D.widestCorner(2.5, 2), 6, 'three times the wire');
});
