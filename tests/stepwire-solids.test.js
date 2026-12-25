/* Bent wire as CAD programs save it (app/stepwire.js): arcs that touch, half circles in one face, arcs at the ends, faces
   cut in two, other parts in the same file. The expected bend points are worked out here from the drawn pieces:
   [length] a straight, [radius, degrees] an arc in the present plane, {twist} turns that plane about the wire. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const STEP = require('../app/stepwire.js');
const OUT = require('../app/stepexport.js');
const { loadSim } = require('./helpers');

const DEG = Math.PI / 180;
const add = (a, b, s = 1) => a.map((v, i) => v + s * b[i]);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
/* v turned about the unit axis k */
const turned = (v, k, deg) => {
  const c = Math.cos(deg * DEG),
    s = Math.sin(deg * DEG);
  return add(add([0, 0, 0], v, c), add(add([0, 0, 0], cross(k, v), s), k, dot(k, v) * (1 - c)));
};

/* follows the pieces: visit(kind, before, after, piece) with the place p, the way d, the bending axis n and a side u that
   goes along with the wire */
function follow(pieces, visit) {
  let at = { p: [0, 0, 0], d: [1, 0, 0], n: [0, 0, 1], u: [0, Math.cos(0.6), Math.sin(0.6)] };
  for (const piece of pieces) {
    if (!Array.isArray(piece)) {
      at = { ...at, n: turned(at.n, at.d, piece.twist) };
      continue;
    }
    const before = at;
    if (piece.length === 1) at = { ...at, p: add(at.p, at.d, piece[0]) };
    else {
      const [R, deg] = piece,
        spoke = cross(at.d, at.n),
        centre = add(at.p, spoke, -R);
      at = {
        p: add(centre, turned(spoke, at.n, deg), R),
        d: turned(at.d, at.n, deg),
        n: at.n,
        u: turned(at.u, at.n, deg),
      };
    }
    visit(piece, before, at);
  }
  return at;
}

/* the bend points a person would enter for these pieces; an arc above 155° in parts of up to 120° */
function drawn(pieces) {
  const pts = [[0, 0, 0, 0]];
  let end = [0, 0, 0];
  follow(pieces, ([R, deg], from, to) => {
    end = to.p;
    if (!deg) return;
    const parts = deg <= 155 ? 1 : Math.ceil(deg / 120);
    let { p, d } = from;
    for (let k = 0; k < parts; k++) {
      const half = (deg / parts / 2) * DEG,
        corner = add(p, d, R * Math.tan(half));
      pts.push([...corner, R]);
      d = turned(d, from.n, deg / parts);
      p = add(corner, d, R * Math.tan(half));
    }
  });
  pts.push([...end, 0]);
  return pts;
}

const length = (pieces) =>
  pieces.reduce(
    (sum, q) => sum + (!Array.isArray(q) ? 0 : q.length === 1 ? q[0] : q[0] * q[1] * DEG),
    0,
  );

/* the import has these bend points and this wire */
function assertWire(found, pieces, wireD) {
  assert.equal(found.ok, true, found.reason);
  assert.equal(found.wireD, wireD);
  const want = drawn(pieces);
  const got = found.pts.map((q) => [q.x, q.y, q.z, q.r]);
  const off = (list) =>
    list.length === want.length
      ? Math.max(...list.flatMap((q, i) => q.map((v, k) => Math.abs(v - want[i][k]))))
      : Infinity;
  const least = Math.min(off(got), off([...got].reverse()));
  assert.ok(least < 2e-3, `${JSON.stringify(got)}\n is not \n${JSON.stringify(want)}`);
  assert.equal(found.bends, want.length - 2);
  assert.ok(Math.abs(found.length - length(pieces)) < 1e-3, `length ${found.length}`);
}

/* The pieces as a STEP solid. halves: every round face is cut lengthwise in two (SolidWorks), else it closes on a seam
   (Fusion, OpenCascade); 'straights': only the straights are cut, so the ends of a bend are two half circles. against: the
   circles along the wire run against their edges. */
function solid(pieces, { wireD = 2, halves = false, against = false } = {}) {
  const lines = [],
    r = wireD / 2;
  const put = (text) => `#${lines.push(`#${lines.length + 10}=${text};`) + 9}`;
  const list = (v) => `(${v.map((x) => (Math.abs(x) < 1e-12 ? 0 : x).toFixed(9)).join(',')})`;
  const point = (p) => put(`CARTESIAN_POINT('',${list(p)})`);
  const axes = (o, z, x) => {
    const [z1, x1] = [z, x].map((v) => put(`DIRECTION('',${list(v)})`));
    return put(`AXIS2_PLACEMENT_3D('',${point(o)},${z1},${x1})`);
  };
  const edge = (v1, v2, curve, sense = 'T') =>
    put(`EDGE_CURVE('',${v1},${v2},${curve},.${sense}.)`);
  const face = (edges, surface) => {
    const oriented = edges.map((e) => put(`ORIENTED_EDGE('',*,*,${e},.T.)`));
    const bound = put(`FACE_OUTER_BOUND('',${put(`EDGE_LOOP('',(${oriented}))`)},.T.)`);
    put(`ADVANCED_FACE('',(${bound}),${surface},.T.)`);
  };
  const sides = halves ? [1, -1] : [1];
  const ring = ({ p, d, u }) => {
    const places = sides.map((s) => add(p, u, s * r)),
      corners = places.map((q) => put(`VERTEX_POINT('',${point(q)})`)),
      circle = put(`CIRCLE('',${axes(p, d, u)},${r})`);
    const edges = corners.map((v, i) => edge(v, corners[(i + 1) % corners.length], circle));
    return { places, corners, edges };
  };
  const start = { p: [0, 0, 0], d: [1, 0, 0], u: [0, Math.cos(0.6), Math.sin(0.6)] };
  let last = ring(start);
  face(last.edges, put(`PLANE('',${axes(start.p, start.d, start.u)})`));
  const end = follow(pieces, ([R, deg], from, to) => {
    const next = ring(to);
    const spoke = cross(from.d, from.n),
      centre = add(from.p, spoke, -R);
    const along = sides.map((_, i) => {
      if (!deg) {
        const way = put(`VECTOR('',${put(`DIRECTION('',${list(from.d)})`)},1.)`);
        return edge(
          last.corners[i],
          next.corners[i],
          put(`LINE('',${point(last.places[i])},${way})`),
        );
      }
      const q = last.places[i],
        height = dot(add(q, centre, -1), from.n),
        middle = add(centre, from.n, height),
        out = add(q, middle, -1),
        radius = Math.hypot(...out);
      const at = axes(
        middle,
        against ? from.n.map((v) => -v) : from.n,
        out.map((v) => v / radius),
      );
      return edge(
        last.corners[i],
        next.corners[i],
        put(`CIRCLE('',${at},${radius})`),
        against ? 'F' : 'T',
      );
    });
    const surface = deg
      ? put(`TOROIDAL_SURFACE('',${axes(centre, from.n, spoke)},${R},${r})`)
      : put(`CYLINDRICAL_SURFACE('',${axes(from.p, from.d, from.u)},${r})`);
    if (deg && halves === 'straights')
      face([...last.edges, along[0], ...next.edges, along[0]], surface);
    else
      sides.forEach((_, i) =>
        face([last.edges[i], along[(i + 1) % along.length], next.edges[i], along[i]], surface),
      );
    last = next;
  });
  face(last.edges, put(`PLANE('',${axes(end.p, end.d, end.u)})`));
  return `ISO-10303-21;\nDATA;\n#1=(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT(.MILLI.,.METRE.));\n${lines.join('\n')}\nENDSEC;`;
}

/* several files as one, and a file with every place and direction changed */
const together = (first, ...more) =>
  more.reduce((all, text) => {
    const used = Math.max(...[...all.matchAll(/^#(\d+)=/gm)].map((m) => +m[1]));
    const body = text
      .split('\n')
      .slice(3, -1)
      .join('\n')
      .replace(/#(\d+)/g, (_, n) => `#${+n + used}`);
    return all.replace('ENDSEC;', `${body}\nENDSEC;`);
  }, first);
const changed = (text, kind, change) =>
  text.replace(new RegExp(`(${kind}\\('',\\()([^)]*)`, 'g'), (_, start, xyz) => {
    const list = change(xyz.split(',').map(Number));
    return start + list.map((v) => v.toFixed(9)).join(',');
  });
const shifted = (text, by) => changed(text, 'CARTESIAN_POINT', (p) => add(p, by));

const FRAME = [[20], [5, 90], [30], [5, 90], [40], [5, 90], [30], [5, 90], [20]];
const WIRES = {
  'an L': [[40], [2.5, 90], [30]],
  'a half circle': [[60], [10, 180], [45]],
  'an S of two arcs that touch': [[30], [15, 70], { twist: 180 }, [15, 70], [30]],
  'arcs in two planes that touch': [[30], [15, 70], { twist: 77 }, [22, 110], [12]],
  'three arcs in a row, the same on both sides': [[50], [10, 30], [50, 30], [10, 30], [50]],
  'an arc at each end': [[30, 60], [40], [20, 100]],
  'one arc': [[30, 60]],
  'a ring with a gap': [[30, 340]],
  'a hook of three quarters': [[80], [15, 270], [10]],
  'a hook of 150°': [[50], [5, 150], [25]],
  'a very wide curve': [[50], [400, 60], [50]],
  'a frame whose ends meet at a corner': [[45], [5, 90], [30], [5, 90], [40], [5, 90], [35]],
  'a frame whose ends meet on a side': FRAME,
};

test('STEP solids: bends that touch, half circles and arcs at the ends come in as they are drawn', () => {
  for (const [name, pieces] of Object.entries(WIRES))
    for (const cut of [
      {},
      { halves: true },
      { halves: 'straights' },
      { against: true },
      { halves: true, against: true },
    ])
      assert.doesNotThrow(
        () => assertWire(STEP.findWire(solid(pieces, cut)), pieces, 2),
        `${name} ${JSON.stringify(cut)}`,
      );
});

test('STEP solids: a file of a real CAD kernel (Open CASCADE) with all of that in one wire', () => {
  const file = path.join(__dirname, 'fixtures', 'wire-opencascade.step');
  const found = STEP.findWire(fs.readFileSync(file, 'utf8'));
  assertWire(
    found,
    [
      [30],
      [15, 70],
      { twist: 77 },
      [22, 110],
      [12],
      { twist: -30 },
      [10, 180],
      [20],
      [10, 30],
      [50, 30],
      [10, 30],
      [8],
      { twist: 90 },
      [6, 40],
    ],
    2,
  );
  assert.deepEqual(found.notes, [
    '1 arc of more than 155° became two or more bends with no straight between them.',
  ]);
});

test('STEP solids: a bend whose face was cut across is still one bend', () => {
  const found = STEP.findWire(solid([[40], [2.5, 45], [2.5, 45], [30]]));
  assertWire(found, WIRES['an L'], 2);
});

test('the app reads back every part it saves as STEP, also where bends touch', () => {
  for (const pieces of Object.values(WIRES)) {
    const pts = drawn(pieces).map(([x, y, z, r]) => ({ x, y, z, r }));
    const saved = OUT.toStep({ name: 'Wire', wireD: 2, pts });
    assert.equal(saved.ok, true, saved.reason);
    assertWire(STEP.findWire(saved.text), pieces, 2);
  }
});

test('STEP solids: the wire is found beside a longer straight rod, and what else is there is said', () => {
  const wire = solid(WIRES['a half circle']);
  const found = STEP.findWire(together(wire, solid([[500]], { wireD: 8 })));
  assertWire(found, WIRES['a half circle'], 2);
  assert.ok(found.notes.includes('Round sections of other diameters were ignored (Ø8).'));
});

test('STEP solids: of several wires the longest comes in, also where they touch', () => {
  const long = [[40], [2.5, 90], [30]],
    short = [[25], [2.5, 60], [10]];
  const separate = shifted(solid(short), [0, 50, 0]);
  /* the short one starts where the long one starts and goes the other way: their first straights are one line */
  const turnAround = ([x, y, z]) => [-x, -y, z];
  const touching = ['CARTESIAN_POINT', 'DIRECTION'].reduce(
    (text, kind) => changed(text, kind, turnAround),
    solid(short),
  );
  /* the same with a straight pin in between */
  const back = [-15, 0, 0],
    inLine = together(shifted(touching, back), shifted(solid([[15]]), back));
  /* a thicker one bends away where the long one has its bend */
  const thicker = shifted(solid([[10, 60], [20]], { wireD: 3 }), [40, 0, 0]);
  const apart = shifted(touching, [-30, 0, 0]);
  for (const other of [separate, touching, inLine, apart])
    for (const files of [
      [solid(long), other],
      [other, solid(long)],
    ]) {
      const found = STEP.findWire(together(...files));
      assertWire(found, long, 2);
      assert.deepEqual(found.notes, [
        '2 separate wire pieces found; imported the longest (73.9 mm).',
      ]);
    }
  assertWire(STEP.findWire(together(thicker, solid(long))), long, 2);
});

test('STEP solids: a frame without ends opens in the middle of its longest side', () => {
  const flatFaces = /#\d+=ADVANCED_FACE\('',\([^)]*\),(#\d+),\.T\.\);\n/g;
  const text = solid(FRAME),
    ring = text.replace(flatFaces, (face, surface) =>
      text.includes(`${surface}=PLANE(`) ? '' : face,
    );
  const found = STEP.findWire(ring);
  assert.equal(found.ok, true, found.reason);
  assert.equal(found.wireD, 2);
  assert.deepEqual(
    found.pts.map((p) => [p.x, p.y, p.z, p.r]),
    [
      [0, 0, 0, 0],
      [25, 0, 0, 5],
      [25, 40, 0, 5],
      [-25, 40, 0, 5],
      [-25, 0, 0, 5],
      [-3, 0, 0, 0],
    ],
  );
  assert.deepEqual(found.notes, [
    "The outline is closed. It starts in the middle of its longest straight and stops 3 mm short so the ends don't touch.",
  ]);
  /* beside other faces it could be a groove in another part */
  const beside = shifted(solid([[40]]), [0, 0, 90]);
  for (const other of [beside, beside.replace(/=PLANE\(/g, '=CONICAL_SURFACE(')])
    assert.match(STEP.findWire(together(ring, other)).reason, /looks like a hole or shaft/);
});

test('STEP solids: a wire needs two flat ends, and any diameter comes in as it is', () => {
  const text = solid(WIRES['an L']);
  const flats = [...text.matchAll(/=PLANE\(/g)].map((m) => m.index);
  assert.equal(flats.length, 2);
  for (const at of flats) {
    const pointed = `${text.slice(0, at)}=CONICAL_SURFACE(${text.slice(at + '=PLANE('.length)}`;
    assert.match(STEP.findWire(pointed).reason, /looks like a hole or shaft/);
  }
  const gauge12 = STEP.findWire(solid(WIRES['an L'], { wireD: 2.0523 }));
  assertWire(gauge12, WIRES['an L'], 2.0523);
  assert.deepEqual(gauge12.notes, []);
});

test('STEP solids: bends with free-form faces are worked out from the straights beside them', () => {
  const text = solid([[40], [2.5, 90], [30], [4, 60], [20]]).replace(
    /TOROIDAL_SURFACE\([^;]*;/g,
    '(BOUNDED_SURFACE()B_SPLINE_SURFACE(3,3,((#1)),.UNSPECIFIED.,.F.,.F.,.F.)RATIONAL_B_SPLINE_SURFACE(((1.)))SURFACE());',
  );
  const found = STEP.findWire(text);
  assertWire(found, [[40], [2.5, 90], [30], [4, 60], [20]], 2);
  assert.deepEqual(found.notes, [
    '2 of 2 bends have no matching torus face; their radii were worked out from the straight ends.',
    'Other faces ignored: 2 free-form faces.',
  ]);
});

test('STEP solids: a hole in a plate and a damaged file get a plain answer', () => {
  const text = solid([[40]]);
  const hole = STEP.findWire(text.replace(/=PLANE\(/g, '=CONICAL_SURFACE('));
  assert.equal(hole.ok, false);
  assert.match(hole.reason, /looks like a hole or shaft.*\(1 cylindrical, 2 conical faces\)$/);
  const damaged = STEP.findWire(text.replace(/#\d+=AXIS2_PLACEMENT_3D[^;]*;\n/g, ''));
  assert.deepEqual(damaged, {
    ok: false,
    reason: 'The STEP file is damaged: some of its data is missing or cut off.',
  });
});

test('a hook from a STEP file can be planned: up to 155° it stays one bend', () => {
  const S = loadSim();
  const found = STEP.findWire(solid([[60], [2.5, 135], [40]]));
  const part = { name: 'Hook', material: 'Mild steel', wireD: 2, pts: found.pts };
  const plan = S.plan(part, S.cleanProfile(null), { optimize: false });
  assert.equal(plan.bends.length, 1);
  assert.deepEqual(plan.errors, []);
  assert.equal(S.summarize(plan).coll, 0);
});
