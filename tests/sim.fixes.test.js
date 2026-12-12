/* Planner fixes from the code audit (2026-12-11): feed rates, proven sequences and the start direction,
   G-code number format. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadExamples, loadSim } = require('./helpers');

const S = loadSim();
const EX = loadExamples();
const partOf = (name, P) => {
  const ex = EX.find((e) => e.n === name);
  return {
    name,
    material: 'Mild steel',
    wireD: 2,
    pts: ex.p.map(([x, y, z]) => ({ x, y, z, r: P.defR })),
  };
};

test('feed rates of 0 or below fall back to the defaults, so the G-code never says F0', () => {
  const def = S.cleanProfile(null);
  const P = S.cleanProfile({
    feedF: 0,
    bendF: -5,
    discF: 'x',
    rotF: 0,
    liftF: -1,
    bendMax: 0,
    bendMin: 0,
  });
  for (const k of ['feedF', 'bendF', 'discF', 'rotF', 'liftF', 'bendMax', 'bendMin'])
    assert.equal(P[k], def[k], k);
  assert.equal(S.cleanProfile({ feedF: 2500 }).feedF, 2500, 'a valid rate is kept');
  const g = S.gcode(S.plan(partOf('Stirrup', P), P, { optimize: false }));
  assert.doesNotMatch(g, /\bF0\b|F-/);
});

test('a proven sequence stored for the other direction does not turn a plan asked to start from the first point', () => {
  const P = S.cleanProfile(null);
  const part = partOf('Stirrup', P);
  /* the sequence that worked from the last point, stored as proven */
  const Rr = S.plan(part, P, { optimize: false, dir: 'rev' });
  assert.equal(!!Rr.rev, true);
  P.proven = { [Rr.shape.sig]: { sides: Rr.sides, rev: true, n: 3 } };
  const R = S.plan(part, P, { optimize: { ms: 600000, max: 6 }, dir: 'fwd' });
  assert.equal(!!R.rev, false, 'dir: fwd keeps the first point first');
});

test('the G-code writes 0, never -0', () => {
  const P = S.cleanProfile(null);
  for (const n of ['Stirrup', 'Z bracket', 'Crank']) {
    const g = S.gcode(S.plan(partOf(n, P), P, { optimize: false }));
    assert.doesNotMatch(g, /[XYZA]-0(?![.\d])/, n);
  }
});
