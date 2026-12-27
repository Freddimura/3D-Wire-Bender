'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSim } = require('./helpers');
const { run } = require('./wire-machine');
const { lookup } = require('./german');
const Cal = require('../app/program-calibration.js');

const S = loadSim();
const P = S.cleanProfile({});
const GAUGES = Array.from({ length: 19 }, (_, k) => 0.5 + k / 4);
/* the bend a disc angle leaves in this wire */
const bendFor = (disc, T) => (S.legAngle(disc, T, P) - T.sb.c) / (1 + T.sb.k / 100);
const L = (x) => ({ x, y: 0, z: 0 });

test('bend angles come from the straights either side of each inner point', () => {
  const pts = [L(0), L(10), { x: 10, y: 10, z: 0 }, { x: 20, y: 20, z: 0 }];
  const a = Cal.bendAngles(pts);
  assert.equal(a.length, 2);
  assert.ok(Math.abs(a[0] - 90) < 1e-9);
  assert.ok(Math.abs(a[1] - 45) < 1e-9);
  assert.deepEqual(Cal.bendAngles([L(0), L(0), L(10)]), [], 'a zero-length straight has no angle');
});

test('used angles: the open part and library parts of the same wire and material, flat bends left out', () => {
  const bent = [L(0), L(10), { x: 10, y: 10, z: 0 }];
  const almostStraight = [L(0), L(10), { x: 20, y: 0.2, z: 0 }];
  const current = { material: 'Steel', pts: bent };
  const library = [
    { wireD: 2, material: 'Steel', pts: bent },
    { wireD: 3, material: 'Steel', pts: bent },
    { wireD: 2, material: 'Brass', pts: bent },
    { wireD: 2, material: 'Steel', pts: almostStraight },
    null,
    { wireD: 2, material: 'Steel' },
  ];
  assert.equal(
    Cal.usedAngles(2, 'Steel', current, library).length,
    2,
    'the open part defaults to 2 mm',
  );
  assert.equal(Cal.usedAngles(3, 'Steel', current, library).length, 1);
});

test('test angles: positive, sorted, no repeats, 5° and 10° when asked', () => {
  assert.deepEqual(Cal.testAngles('90, 20;45  20 -5 0 145 x', false), [20, 45, 90, 145]);
  assert.deepEqual(Cal.testAngles('20, 10', true), [5, 10, 20]);
  assert.deepEqual(Cal.testAngles('', false), []);
});

test('the pieces of a program, and the angles it leaves out with the reason', () => {
  const choice = { d: 2, mat: 'Mild steel', angles: '170, 90, 20, 165', small: false },
    { pieces, angles, wire, leftOut } = Cal.testPlan(P, choice);
  assert.deepEqual(angles, [20, 90]);
  assert.equal(
    wire,
    pieces.reduce((sum, piece) => sum + piece.wire, 0),
  );
  assert.ok(wire > 2 * 80 && wire < 2 * 100, `${wire} mm of wire`);
  assert.deepEqual(leftOut, [{ problem: 'The pins reach 160.3° at most.', angles: [165, 170] }]);

  /* without the pin shift the front pin stops at the nozzle */
  const direct = Cal.testPlan({ ...P, allowShift: false }, { ...choice, angles: '120 130' });
  assert.deepEqual(direct.angles, [120]);
  assert.deepEqual(direct.leftOut, [{ problem: 'The pins reach 123° at most.', angles: [130] }]);

  const many = Array.from({ length: 12 }, (_, i) => 10 * (i + 1)),
    full = Cal.testPlan(P, { ...choice, angles: many.join(' ') });
  assert.deepEqual(full.angles, many.slice(0, 10));
  assert.deepEqual(full.leftOut, [
    { problem: 'One program makes 10 pieces at most.', angles: [110, 120] },
  ]);

  const strong = Cal.testPlan(P, { ...choice, d: 5, mat: 'Music wire', angles: '45' });
  assert.deepEqual(strong.pieces, []);
  assert.match(strong.leftOut[0].problem, /The bend would likely stall\.$/);
});

test('a wire that is not calibrated: the wizard says what it is bent with, in German too', () => {
  const { german } = lookup();
  const fitted = [20, 60, 90, 120].map((disc) => [disc, 0.9 * disc, 0, 0]);
  const other = { [S.calKey('Mild steel', 3)]: { k: 5, c: 1, pts: fitted } };
  const springback = (profile, material) => S.tooling(profile, 2, material).sb;
  const sources = {
    physics: springback(P, 'Mild steel'),
    model: springback({ ...P, cal: other }, 'Mild steel'),
    material: springback({ ...P, sb: { 'Mild steel': { k: 5, c: 2 } } }, 'Mild steel'),
    none: springback(P, 'Unobtainium'),
  };
  for (const [source, { src }] of Object.entries(sources)) {
    assert.equal(src, source);
    const words = Cal.UNCALIBRATED[src];
    assert.ok(words, source);
    const said = german(
      `Not calibrated yet; the app uses ${words} (3 % + 7°). You need about 9 mm of wire.`,
    );
    assert.match(
      said || '',
      /^Noch nicht kalibriert; die App verwendet (einen?|die|keine) /,
      source,
    );
    assert.ok(!said?.includes(words), `${source}: ${said}`);
  }
  assert.equal(new Set(Object.values(Cal.UNCALIBRATED)).size, 5);
});

test('every angle the app suggests can be bent, in every wire', () => {
  for (const mat of Object.keys(S.MATERIALS))
    for (const d of GAUGES)
      for (const used of [[], [150]]) {
        const angles = S.calPlan(P, mat, d, used).disc.join(', '),
          { leftOut } = Cal.testPlan(P, { d, mat, angles, small: true }),
          stalls = S.tooling(P, d, mat).force.lvl === 'err';
        assert.equal(leftOut.length, stalls ? 1 : 0, `${mat} ${d} mm: ${angles}`);
      }
});

test('each piece gets the bend its disc angle gives, and no pin runs into the nozzle or holds the wire', () => {
  for (const mat of ['Mild steel', 'Music wire', 'Aluminium'])
    for (const d of GAUGES) {
      const plan = Cal.testPlan(P, {
          d,
          mat,
          angles: '30 90 120 125 130 140 150 155',
          small: true,
        }),
        T = S.tooling(P, d, mat),
        { pieces, trouble, wire } = run(Cal.testProgram(P, d, mat, plan.pieces), T, P),
        name = `${mat} ${d} mm`;
      assert.deepEqual(trouble, [], name);
      assert.equal(pieces.length, plan.angles.length, name);
      pieces.forEach(({ strokes }, k) => {
        const bend = bendFor(plan.angles[k], T),
          got = strokes.reduce((sum, stroke) => sum + stroke.angle, 0);
        assert.ok(Math.abs(got - Math.max(0, bend)) < 0.01, `${name}, piece ${k + 1}: ${got}°`);
        assert.ok(strokes.length <= 1);
      });
      assert.equal(wire.length, 2, 'the last piece is cut off');
    }
});

test('the test program: a pause to load the wire, to close the lid and to cut each piece off, and the dwell', () => {
  const profile = S.cleanProfile({ lidMode: 2, dwell: 250 }),
    { pieces } = Cal.testPlan(profile, {
      d: 2,
      mat: 'Mild steel',
      angles: '20, 130',
      small: false,
    }),
    lines = Cal.testProgram(profile, 2, 'Mild steel', pieces).trim().split('\n'),
    starts = (text) => lines.filter((line) => line.startsWith(text));
  assert.deepEqual(lines.slice(1, 6), [
    'G21 G90 G94',
    'G92 X0',
    'G1 Y0 F1200',
    'G1 Z0 F7200',
    'G1 A0 F7200',
  ]);
  assert.deepEqual(
    starts('M0 ').map((line) => line.replace(/^M0 \(|\)$/g, '').split(/[.,] /)[0]),
    [
      'Fit tooling set T2 and the 2.1 x 6 nozzle bushing',
      'Close the lid of the machine',
      'Piece 1 of 2: disc 20 deg',
      'Close the lid of the machine',
      'Piece 2 of 2: disc 130 deg',
    ],
  );
  assert.equal(starts('G4 P250').length, 2);
  assert.deepEqual(lines.slice(-2), ['G92.1', 'M30']);
  assert.ok(
    lines.every((line) => /^[\x20-\x7e]*$/.test(line)),
    'plain ASCII',
  );
  const fed = starts('G1 X').map((line) => Number(line.slice(4).split(' ')[0]));
  assert.ok(
    fed.every((x, i) => i === 0 || x > fed[i - 1]),
    'the wire only moves forward',
  );
  assert.equal(fed.at(-1), +pieces.reduce((sum, piece) => sum + piece.wire, 0).toFixed(3));
});

test('measurements become bends; inside angles are turned round; the newest 120 are kept', () => {
  assert.deepEqual(Cal.measuredPairs([20, 45, 90], { 20: 18, 90: 85 }, false), [
    [20, 18],
    [90, 85],
  ]);
  assert.deepEqual(Cal.measuredPairs([90], { 90: 95 }, true), [[90, 85]]);
  const old = { pts: Array.from({ length: 119 }, (_, i) => [i, i, 0, 0]) };
  const kept = Cal.keptBends(
    old,
    [
      [20, 18],
      [90, 85],
    ],
    7,
    2,
  );
  assert.equal(kept.length, Cal.MAX_BENDS);
  assert.deepEqual(kept.at(-1), [90, 85, 7, 2]);
  assert.deepEqual(Cal.keptBends(undefined, [[20, 18]], 1, 0), [[20, 18, 1, 0]]);
});

test('the program name', () => {
  assert.equal(Cal.programName(2, 'Stainless (304)'), 'springback-2-Stainless_304_.nc');
});

test('testPiece handles an empty plan without throwing', () => {
  const { testPiece } = require('../app/program-testpiece.js');
  const prev = globalThis.WBSim;
  globalThis.WBSim = { ...S, plan: () => ({ moves: [], errors: [] }) };
  try {
    const res = testPiece(P, 2, 'Mild steel', 30);
    assert.equal(res.wire, 0);
    assert.ok(res.problem.length > 0);
  } finally {
    if (prev === undefined) delete globalThis.WBSim;
    else globalThis.WBSim = prev;
  }
});
