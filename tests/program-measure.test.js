'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../app/sim.js');
const M = require('../app/program-measure.js');

const group = (pt, theta, step = false, zcmd = 95.12345) => ({
  pt,
  dn: pt,
  theta,
  step,
  first: { zcmd },
});

test('a measurement: inside angles are turned round, and far-off values are typos', () => {
  assert.equal(M.bendAngle(85, false), 85);
  assert.equal(M.bendAngle(85, true), 95);
  assert.equal(M.isTypo(90, 9), true);
  assert.equal(M.isTypo(90, 61), false);
  assert.equal(M.isTypo(90, 60), true, `${M.MAX_OFF}° off counts as a typo`);
});

test('typos in measured angles are named by bend number; empty and unknown bends are none', () => {
  const groups = [group(1, 90), group(2, 45), group(3, 120)];
  assert.deepEqual(M.typos(groups, { 1: 9, 2: 44, 3: 60 }), [1, 3]);
  assert.deepEqual(M.typos(groups, { 1: 88.5 }), []);
  assert.deepEqual(M.typos(groups, { 2: 0, 9: 5 }), []);
});

test('a table row: difference, correction, runs and the spread of the last three', () => {
  const log = [{ d: 5 }, { d: 1 }, { d: 0.5 }, { d: -0.5 }].map((x) => ({ ...x, m: 0, t: 0 }));
  const row = M.bendRow(group(2, 90), 92, false, { 2: '1.5' }, log);
  assert.deepEqual(row, { angle: 92, diff: -2, correction: 1.5, runs: 4, spread: 1.5 });
  assert.deepEqual(M.bendRow(group(2, 90), undefined, false, {}, []), {
    angle: null,
    diff: null,
    correction: 0,
    runs: 0,
    spread: null,
  });
});

test('learning uses measured normal bends only, with the disc command they were bent with', () => {
  const groups = [group(1, 90), group(2, 45, true), group(3, 30), group(4, 60)];
  assert.deepEqual(M.learnedPairs(groups, { 1: '88.456', 2: 44, 3: 0 }), [[95.123, 88.46]]);
});

test('corrections move all the way the first time, 60 % after that, less the learned springback', () => {
  const groups = [group(1, 90), group(2, 90), group(3, 90, true), group(4, 90)];
  const log = {
    2: [{ m: 89, d: 1, t: 0 }],
    4: Array.from({ length: 12 }, () => ({ m: 0, d: 0, t: 0 })),
  };
  const r = M.applyMeasurements(groups, { 1: 88, 2: 88, 3: 88, 4: 88 }, false, {
    corrections: { 1: 0.5 },
    log,
    springbackChange: () => 0.25,
    now: 9,
  });
  assert.equal(r.count, 4);
  assert.deepEqual(r.corrections, { 1: 2.25, 2: 0.95, 3: 2, 4: 0.95 });
  assert.equal(r.log[2].length, 2);
  assert.equal(r.log[4].length, M.MAX_LOG, 'each bend keeps its last measurements');
  assert.deepEqual(r.log[1], [{ m: 88, d: 2, t: 9 }]);
  assert.equal(log[2].length, 1, 'the old log is not changed');
});

test('the rod test bends 90° plus the calibrated springback and pauses to measure', () => {
  const P = S.cleanProfile({});
  const T = S.tooling({ ...P, rod: null }, 2, 'Mild steel');
  const r = M.rodTest(P, { mat: 'Mild steel', d: 2, T });
  assert.equal(r.springback, (90 * T.sb.k) / 100 + T.sb.c);
  assert.equal(r.disc, S.discFor(90 + r.springback, T, P));
  assert.ok(
    Math.abs(S.legAngle(r.disc, T, P) - (90 + r.springback)) < 1e-6,
    'the pin bends the leg that far',
  );
  const lines = r.gcode.trim().split('\n');
  assert.equal(lines.filter((l) => l.startsWith('M0 ')).length, 2);
  assert.deepEqual(lines.slice(-2), ['G92.1', 'M30']);
  assert.equal(M.rodProgramName(2, 'Mild steel'), 'rod-test-2-Mild_steel.nc');
});

test('the rod factor: measured range, a springback worth scaling, and limits', () => {
  assert.deepEqual(M.rodFactor(NaN, 3), { error: 'measure' });
  assert.deepEqual(M.rodFactor(160, 3), { error: 'measure' });
  assert.deepEqual(M.rodFactor(88, 0.04), { error: 'tooSmall' });
  assert.deepEqual(M.rodFactor(87, 3), { factor: 2, actual: 6 });
  assert.equal(M.rodFactor(80, 3).factor, 2.5);
  assert.equal(M.rodFactor(93, 3).factor, 0.4);
});
