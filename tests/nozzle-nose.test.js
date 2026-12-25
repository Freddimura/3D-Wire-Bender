/* The nozzle's nose behind the exit. Only the bushing that sticks out of it is the bend die the wire may lie on: a leg bent
   far back meets the nose, and that is a collision. It also limits the largest bend. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { APP, examplePart, loadSim, turnedMesh } = require('./helpers');
const { testPiece } = require('../app/program-testpiece.js');
const M = require('../app/machproc.js');

const S = loadSim();
const P = S.cleanProfile(null);
const GAUGES = Array.from({ length: 19 }, (_, k) => 0.5 + 0.25 * k);
const machine = JSON.parse(fs.readFileSync(path.join(APP, 'machine', 'wb5.json'), 'utf8'));

/* one bend by this leg angle (springback included), on this machine */
const bendTo = (leg, wireD, profile = P) =>
  testPiece(profile, wireD, 'Mild steel', S.discFor(leg, S.tooling(profile, wireD), profile));

test('the built-in machine: the nose ends where the bushing starts to stick out, and both have the sizes of the profile', () => {
  const nose = machine.model.filter((q) => /nose/i.test(q.n));
  assert.equal(Math.max(...nose.map((q) => q.hi)), -P.bushOut);
  for (const q of nose) {
    assert.deepEqual([q.t, q.ax, q.c], ['cyl', 0, [0, 0]]);
    if (q.hi > -40) assert.ok(q.r <= P.noseR && q.r > P.noseR - 0.5, `Ø${2 * q.r}`);
  }
  /* the part that is drawn, too: its points are whole steps of q */
  const mesh = fs.readFileSync(path.join(APP, 'machine', 'wb5.mesh.txt'), 'utf8'),
    { pos } = machine.parts.find((q) => /nose/i.test(q.name)),
    bytes = Uint8Array.from(Buffer.from(mesh, 'base64')),
    along = new Int16Array(bytes.buffer, pos[0], pos[1]).filter((_v, i) => i % 3 === 0);
  assert.ok(Math.abs(Math.max(...along) * machine.q + P.bushOut) <= machine.q);
});

test('the wire may only lie on the bushing: every other part counts, close to the bend as well', () => {
  const { prims } = S.buildModel(P, S.tooling(P, 2, 'Mild steel')),
    die = prims.filter((q) => q.die);
  assert.deepEqual(
    die.map((q) => q.n),
    ['Nozzle bushing (die)'],
  );
  assert.equal(die[0].lo, -P.bushOut);
});

test('a leg clears the nose up to the angle the tooling says, and meets it a little later', () => {
  for (const profile of [P, S.cleanProfile({ simpleModel: true })])
    for (const wireD of GAUGES) {
      const { nose } = S.tooling(profile, wireD, 'Mild steel'),
        name = `wire ${wireD}, leg ${nose.toFixed(1)}°`;
      assert.equal(bendTo(nose - 0.1, wireD, profile).problem, '', name);
      assert.match(
        bendTo(nose + 9.5, wireD, profile).problem,
        /^The wire would hit the .*(nose|nozzle holder)\.$/,
        name,
      );
    }
  /* the nose of the machine has a small chamfer, the tooling counts with a sharp edge */
  for (const wireD of GAUGES)
    assert.match(bendTo(S.tooling(P, wireD).nose + 1.5, wireD).problem, /nose/, `${wireD}`);
});

test('the largest drawn bend is what the nose and the pins leave', () => {
  const largest = (settings, wireD, material = 'Mild steel') =>
      S.tooling(S.cleanProfile(settings), wireD, material).maxDesign,
    { sb, direct } = S.tooling(P, 2, 'Mild steel'),
    finished = (leg) => (leg - sb.c) / (1 + sb.k / 100);
  assert.ok(Math.abs(largest({}, 2) - finished(S.tooling(P, 2).nose)) < 1e-9);
  assert.ok(largest({}, 2) > 136 && largest({}, 2) < 139);
  assert.ok(largest({}, 5) > largest({}, 2), 'thick wire bends in a wider curve');
  assert.ok(largest({}, 2, 'Music wire') < largest({}, 2) - 10, 'more springback');
  /* a nose that ends at the exit stops every leg at a right angle, one far behind it none */
  assert.ok(Math.abs(S.tooling(S.cleanProfile({ bushOut: 0 }), 2).nose - 90) < 1e-9);
  const far = S.cleanProfile({ bushOut: 40 });
  assert.ok(S.tooling(far, 2).nose > 165);
  /* without the pin shift the pins stop first */
  const noShift = S.cleanProfile({ allowShift: false, bushOut: 40 });
  assert.ok(
    Math.abs(
      S.tooling(noShift, 2, 'Mild steel').maxDesign -
        finished(S.legAngle(direct, S.tooling(P, 2), P)),
    ) < 1e-9,
  );
});

/* ---------------- a machine from CAD ---------------- */
/* a nose turned on the lathe: a flange, a cone, then Ø18 up to its end with a small chamfer */
const nose = (end) => [
  [-60, 12],
  [-45, 9],
  [end - 0.5, 9],
  [end, 8.5],
  [end, 2.5],
  [-60, 2.5],
];
/* the machine the app makes of these parts */
function imported(meshes) {
  const res = {
      success: true,
      root: { name: '', meshes: meshes.map((_, i) => i), children: [] },
      meshes: meshes.map(({ name, pos, idx }) => ({
        name,
        attributes: { position: { array: pos } },
        index: { array: idx },
      })),
    },
    { parts } = M.convert(res);
  return { parts, profile: S.cleanProfile({ model: M.toModel(parts) }) };
}

test('an imported nose is cylinders of its own size up to where the bushing sticks out', () => {
  const { parts } = imported([{ name: 'head / nose', ...turnedMesh(nose(-7)) }]),
    [{ boxes: shapes }] = parts;
  assert.ok(shapes.length < 20, `${shapes.length} shapes`);
  assert.ok(shapes.every((c) => c.r > 0 && c.hi <= -7));
  const radiusAt = (x) => shapes.find((c) => c.lo <= x && x <= c.hi).r;
  for (const [x, r] of [
    [-59, 11.8],
    [-50, 10],
    [-30, 9],
    [-7.6, 9],
  ])
    assert.ok(radiusAt(x) >= r - 1e-6 && radiusAt(x) < r + 0.4, `at ${x}: ${radiusAt(x)}`);
  assert.deepEqual([shapes[0].lo, shapes.at(-1).hi], [-60, -7]);
  shapes.slice(1).forEach((c, i) => assert.equal(c.lo, shapes[i].hi, 'no gap between them'));
});

test('only a turned part round the wire becomes cylinders', () => {
  const shapesOf = (outline, how) => {
    const { pos, idx } = turnedMesh(outline, how);
    return M.turnedShapes(pos, idx);
  };
  const round = shapesOf(nose(-7));
  assert.ok(round);
  /* a flat on one side is filled up, a hexagon is not round, and wire could be in a wide bore */
  const flat = (a) => Math.min(1, 0.85 / Math.max(0.1, Math.cos(a)));
  const flattened = shapesOf(nose(-7), { outside: flat });
  assert.ok(flattened);
  assert.ok(Math.max(...flattened.map((c) => c.r)) >= 11.9);
  assert.equal(shapesOf(nose(-7), { sides: 6 }), null);
  const wide = nose(-7).map(([x, r]) => [x, r === 2.5 ? 8 : r]);
  assert.equal(shapesOf(wide), null);
});

test('a machine whose nose ends at the exit: the ring round the bushing counts, and every right angle hits it', () => {
  const flush = imported([{ name: 'head / nose', ...turnedMesh(nose(0)) }]).profile,
    short = imported([{ name: 'head / nose', ...turnedMesh(nose(-7)) }]).profile,
    planned = (part, profile) => S.summarize(S.plan(part, profile, { optimize: false }));
  for (const wireD of [1, 2, 4]) {
    const square = examplePart(S, P, 'L bracket', wireD),
      /* the second leg goes on forward: a bend of 45°, which stays in front of the nose */
      [start, corner, end] = square.pts,
      slanted = { ...square, pts: [start, corner, { ...end, x: corner.x + end.y }] };
    assert.equal(planned(square, short).coll, 0);
    assert.ok(planned(square, flush).coll > 0);
    assert.match(planned(square, flush).hit.prim, /nose/);
    assert.equal(planned(slanted, flush).coll, 0, 'the wire comes out of the hole in it');
  }
});

test('a round part that moves with the pin lift goes up with it, as the boxes do', () => {
  const part = {
    id: 3,
    name: 'ring',
    group: 'lift',
    die: true,
    boxes: [{ r: 5, lo: -20, hi: -7 }],
  };
  assert.deepEqual(M.toModel([part], { liftOffset: 10 }), [
    { n: 'ring', g: 'lift', t: 'cyl', ax: 0, c: [0, 10], r: 5, lo: -20, hi: -7, part: 3 },
  ]);
});

test('a machine that was imported before: of its parts at the exit only what is in the place of the bushing is left out', () => {
  const box = (min, max) => ({ n: 'Nose', g: 'head', t: 'box', min, max, die: true }),
    stored = [
      box([-60, -9, -9], [0, 9, 9]) /* reaches into it */,
      box([-60, 7, -9], [0, 9, 9]) /* beside it */,
      box([-60, -9, -9], [-7, 9, 9]) /* behind it */,
      box([-3, -2, -2], [0, 2, 2]) /* in it */,
    ],
    volume = (list) =>
      list.reduce((sum, q) => sum + q.max.reduce((v, m, k) => v * (m - q.min[k]), 1), 0);
  const [whole, beside, behind, inside] = stored.map((q) => S.cleanModel([q]));
  assert.deepEqual(
    whole.filter((q) => q.die).map((q) => [q.min, q.max]),
    [
      [
        [-7, -6.5, -6.5],
        [0, 6.5, 6.5],
      ],
    ],
  );
  assert.ok(Math.abs(volume(whole) - volume([stored[0]])) < 1e-9, 'nothing is lost');
  assert.deepEqual(
    [beside, behind].map((list) => list.map((q) => !!q.die)),
    [[false], [false]],
  );
  assert.deepEqual(inside, [stored[3]]);
  const clean = S.cleanModel(stored);
  assert.deepEqual(S.cleanModel(clean), clean, 'the same when it is read again');
  /* and a round part along the wire is cut behind the bushing */
  const bar = { n: 'Nose', g: 'head', t: 'cyl', ax: 0, c: [0, 0], r: 9, lo: -60, hi: 0, die: true };
  assert.deepEqual(
    S.cleanModel([bar]).map((q) => [q.lo, q.hi, !!q.die]),
    [
      [-60, -7, false],
      [-7, 0, true],
    ],
  );
});
