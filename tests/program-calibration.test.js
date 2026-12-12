'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../app/sim.js');
const Cal = require('../app/program-calibration.js');

const P = S.cleanProfile({});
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

test('test angles: positive, within the disc travel, sorted, no repeats, ten at most', () => {
  const travel = { zMax: 150, zMin: -140 };
  assert.deepEqual(Cal.testAngles('90, 20;45  20 -5 0 145 x', false, travel), [20, 45, 90]);
  assert.deepEqual(Cal.testAngles('20', true, travel), [5, 10, 20]);
  const many = Array.from({ length: 15 }, (_, i) => i + 1).join(',');
  assert.equal(Cal.testAngles(many, false, travel).length, Cal.MAX_PIECES);
});

test('the test program bends one piece per angle with a pause after each, and ends with M30', () => {
  const g = Cal.testProgram(P, 2, 'Mild steel', [20, 90]);
  const lines = g.trim().split('\n');
  assert.equal(lines[1], 'G21 G90 G94');
  assert.equal(lines[2], 'G92 X0');
  assert.equal(
    lines.filter((l) => l.startsWith('M0 ')).length,
    3,
    'load the wire, then one per piece',
  );
  assert.deepEqual(lines.slice(-2), ['G92.1', 'M30']);
  assert.ok(lines.includes(`G1 Z90 F${P.bendF}`));
  assert.ok(
    lines.every((l) => /^[\x20-\x7e]*$/.test(l)),
    'plain ASCII',
  );
  const feeds = lines.filter((l) => /^G1 X/.test(l)).map((l) => +l.split(' ')[1].slice(1));
  assert.equal(feeds.length, 4);
  assert.ok(
    feeds.every((x, i) => i === 0 || x > feeds[i - 1]),
    'the wire only moves forward',
  );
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

test('the program name and the wire estimate', () => {
  assert.equal(Cal.programName(2, 'Stainless (304)'), 'springback-2-Stainless_304_.nc');
  const tooling = S.tooling(P, 2, 'Mild steel');
  assert.equal(Cal.wireNeeded(tooling, 2), 2 * (Math.max(tooling.minEnd + 8, 40) + 45));
});
