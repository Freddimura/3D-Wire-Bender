'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSim, shortLegs } = require('./helpers');
const { run } = require('./wire-machine');
const M = require('../app/program-measure.js');

const S = loadSim();

const group = (pt, theta, step = false, zlong = 95.12345) => ({
  pt,
  dn: pt,
  theta,
  step,
  first: { zcmd: 90, zlong },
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

/* Beside a short leg the disc starts and turns differently (sim-beside.js), and the wire springs back as it always does. */
test('a bend beside a short leg teaches the same springback as any other', () => {
  const P = S.cleanProfile({ pinAng: 25 });
  let others = 0;
  for (const part of shortLegs(S, P, 1, 20)) {
    const R = S.plan(part, P, { optimize: false }),
      { k, c } = R.T.sb;
    if (S.summarize(R).coll || R.bends.some(({ errors }) => errors.length)) continue;
    const { strokes } = run(S.gcode(R), R.T, P),
      measured = Object.fromEntries(R.bends.map(({ dn }, i) => [dn, strokes[i].angle])),
      groups = R.bends.map((first) => ({ ...first, first }));
    for (const [i, [disc, angle]] of M.learnedPairs(groups, measured).entries()) {
      const learned = S.legAngle(disc, R.T, P) - angle,
        { dn, zcmd, zlong } = R.bends[i];
      assert.ok(Math.abs(learned - (angle * k) / 100 - c) < 0.02, `${part.name}, bend ${dn}`);
      if (Math.abs(zcmd - zlong) > 0.5) others++;
    }
  }
  assert.ok(others > 5, `${others} bends with another travel of the disc`);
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

test('the rod test makes one 90° bend with the calibrated springback, in every wire', () => {
  for (const mat of ['Mild steel', 'Stainless steel', 'Copper'])
    for (let d = 0.5; d <= 5; d += 0.5) {
      const P = S.cleanProfile({ rod: { key: S.calKey(mat, d), f: 1.4 } }),
        T = S.tooling({ ...P, rod: null }, d, mat),
        { disc, gcode, problem, springback } = M.rodTest(P, { mat, d, T }),
        name = `${mat} ${d} mm`;
      assert.equal(springback, (90 * T.sb.k) / 100 + T.sb.c);
      assert.equal(disc, S.discFor(90 + springback, T, P));
      assert.equal(problem, '', name);
      const { pieces, trouble } = run(gcode, T, P);
      assert.deepEqual(trouble, [], name);
      assert.equal(pieces.length, 1, name);
      assert.ok(Math.abs(pieces[0].strokes[0].angle - 90) < 0.01, name);
    }
});

test('the rod test pauses to load the rod, to close the lid and to cut the piece off, and says when it can not be made', () => {
  const P = S.cleanProfile({ lidMode: 2, dwell: 300 }),
    rod = (mat, d) => ({ mat, d, T: S.tooling(P, d, mat) }),
    { gcode } = M.rodTest(P, rod('Mild steel', 2)),
    lines = gcode.trim().split('\n'),
    pauses = lines.filter((line) => line.startsWith('M0 '));
  assert.deepEqual(
    pauses.map((line) => line.slice(4).split(/[:,.]/)[0]),
    ['New rod', 'Close the lid of the machine', 'Cut the test piece off at the nozzle'],
  );
  assert.equal(lines.filter((line) => line.startsWith('G4 P300')).length, 1);
  assert.deepEqual(lines.slice(-2), ['G92.1', 'M30']);
  assert.equal(M.rodProgramName(2, 'Mild steel'), 'rod-test-2-Mild_steel.nc');

  const tooStrong = M.rodTest(P, rod('Music wire', 5));
  assert.equal(tooStrong.gcode, '');
  assert.match(tooStrong.problem, /The bend would likely stall\.$/);
});

test('the rod factor: measured range, a springback worth scaling, and limits', () => {
  assert.deepEqual(M.rodFactor(NaN, 3), { error: 'measure' });
  assert.deepEqual(M.rodFactor(160, 3), { error: 'measure' });
  assert.deepEqual(M.rodFactor(88, 0.04), { error: 'tooSmall' });
  assert.deepEqual(M.rodFactor(87, 3), { factor: 2, actual: 6 });
  assert.equal(M.rodFactor(80, 3).factor, 2.5);
  assert.equal(M.rodFactor(93, 3).factor, 0.4);
});
