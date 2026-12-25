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

test('the profile never widens the travel past the machine: disc ±155°, head ±180°, pins 10 mm', () => {
  const wide = S.cleanProfile({ zMax: 400, zMin: -400, rotLimit: 1000, lift: 50, margin: -2 });
  assert.equal(wide.zMax, 155);
  assert.equal(wide.zMin, -155);
  assert.equal(wide.rotLimit, 180);
  assert.equal(S.cleanProfile({ rotLimit: 200 }).rotLimit, 180, 'a saved ±200° from before CAD v5');
  assert.equal(wide.lift, 10);
  assert.equal(wide.margin, 0);
  /* tighter values stay as they are */
  const tight = S.cleanProfile({ zMax: 120, zMin: -130, rotLimit: 90, lift: 8, margin: 2 });
  assert.deepEqual(
    [tight.zMax, tight.zMin, tight.rotLimit, tight.lift, tight.margin],
    [120, -130, 90, 8, 2],
  );
  /* Settings: what was changed, in words */
  const P = { ...S.cleanProfile(null), zMax: 170, rotLimit: 360 };
  assert.deepEqual(S.clampTravel(P), [
    "Disc travel is at most +155° (the machine's travel)",
    'Head rotation is at most ±180° (the cable sweep)',
  ]);
  assert.deepEqual(S.clampTravel(S.cleanProfile(null)), []);
});

test('G-code from a plan with errors says NOT SAFE TO RUN at the top and names the errors; a clean plan does not', () => {
  const P = S.cleanProfile({ rotLimit: 5 });
  const R = S.plan(partOf('3D corner', P), P, { optimize: false });
  assert.ok(R.errors.length > 0, 'a ±5° head cannot make the 3D corner');
  const head = S.gcode(R).split(/\r?\n/).slice(0, 4);
  assert.match(head[1], /^; NOT SAFE TO RUN: the simulation found 1 error\./);
  assert.match(head[2], /^; ERROR: Bend 2 \(point 2\): no head angle within \+\/-5 deg\.$/);
  const clean = S.cleanProfile(null);
  assert.doesNotMatch(
    S.gcode(S.plan(partOf('Stirrup', clean), clean, { optimize: false })),
    /NOT SAFE/,
  );
});

test('every shape of an imported machine is checked, also the last one of a very large machine', () => {
  const far = (i) => ({
      n: `Screw ${i}`,
      g: 'fixed',
      t: 'box',
      min: [-900 - i, 500, 500],
      max: [-899 - i, 501, 501],
    }),
    machine = Array.from({ length: 6000 }, (_, i) => far(i)),
    inTheWay = { n: 'Guard', g: 'fixed', t: 'box', min: [60, -10, -10], max: [70, 10, 10] },
    check = (model) => {
      const P = S.cleanProfile({ model });
      return S.plan(partOf('Z bracket', P), P, { optimize: false });
    };
  assert.equal(S.cleanProfile({ model: machine }).model.length, 6000);
  assert.equal(check(machine).coll, 0);
  const hit = check([...machine, inTheWay]);
  assert.ok(hit.coll > 0, 'the guard in front of the nozzle is hit');
  assert.equal(S.summarize(hit).hit.prim, 'guard');
});
