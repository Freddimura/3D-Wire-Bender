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

test('a setting outside of what it can be falls back to its default; every default is inside', () => {
  const def = S.cleanProfile(null);
  for (const [key, range] of Object.entries(S.RANGE)) {
    const [from, to] = range;
    assert.ok(def[key] === null || S.within(def[key], range), `${key}: the default ${def[key]}`);
    for (const wrong of [from - 1, to + 1, 1e9, -1e9, NaN, 'x'])
      assert.equal(S.cleanProfile({ [key]: wrong })[key], def[key], `${key} = ${wrong}`);
    assert.equal(S.cleanProfile({ [key]: from })[key], from, `${key}: the smallest is kept`);
    assert.equal(S.cleanProfile({ [key]: to })[key], to, `${key}: the largest is kept`);
  }
});

test('the clearance margin is at most 20 mm: checking for more takes minutes', () => {
  assert.equal(S.cleanProfile({ margin: 500 }).margin, 20);
  const P = { ...S.cleanProfile(null), margin: 21 };
  assert.deepEqual(S.clampTravel(P), ['The clearance margin is at most 20 mm']);
  assert.equal(P.margin, 20);
});

test('material data: a wire without a stiffness or a strength is refused, the rest is kept inside its range', () => {
  const good = { E: 200, sut: 600, syR: 0.8, minIR: 1 };
  assert.deepEqual(S.cleanMaterial(good), good);
  for (const wrong of [
    null,
    {},
    { ...good, E: 0 },
    { ...good, sut: 0 },
    { ...good, E: -5 },
    { ...good, E: 1e9 },
  ])
    assert.equal(S.cleanMaterial(wrong), null);
  assert.deepEqual(S.cleanMaterial({ E: 70, sut: 200 }), { E: 70, sut: 200, syR: 0.75, minIR: 0 });
  assert.equal(S.cleanMaterial({ ...good, syR: 4 }).syR, 1);
  assert.equal(S.cleanMaterial({ ...good, minIR: -3 }).minIR, 0);
});

test('the profile keeps long names whole: two materials that start the same stay two', () => {
  const name = 'Stainless spring steel 1.4310, cold drawn to full hardness, from supplier ',
    material = { E: 185, sut: 1900, syR: 0.8, minIR: 1 },
    a = `${name}A`,
    b = `${name}B`,
    P = S.cleanProfile({
      matp: { [a]: material, [b]: { ...material, sut: 1500 } },
      sb: { [a]: { k: 5, c: 1 }, [b]: { k: 9, c: 1 } },
      cal: {
        [S.calKey(a, 2)]: { k: 5, c: 1, date: 1, pts: [] },
        [S.calKey(b, 2)]: { k: 9, c: 1, date: 1, pts: [] },
      },
      rod: { key: S.calKey(b, 2), f: 1.02, date: 1, n: 1 },
    });
  assert.deepEqual([P.matp[a].sut, P.matp[b].sut], [1900, 1500]);
  assert.deepEqual([P.sb[a].k, P.sb[b].k], [5, 9]);
  assert.deepEqual([P.cal[S.calKey(a, 2)].k, P.cal[S.calKey(b, 2)].k], [5, 9]);
  assert.equal(P.rod.key, S.calKey(b, 2));
});

test('the sequence that worked for a part of many bends is still known after a restart', () => {
  const angles = Array.from({ length: 70 }, (_, i) => 30 + 5 * (i % 12)),
    proven = {
      [`70|${angles}|2D`]: { sides: angles.map((_, i) => (i % 2 ? 1 : -1)), rev: true, n: 3, t: 1 },
    };
  assert.deepEqual(S.cleanProfile({ proven }).proven, proven);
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

/* A correction from a measured bend makes the disc go on: the real wire springs back more than expected, so the pins push
   it farther. The collision check held it where it would be without the correction. */
test('with a correction the collision check lets the wire go as far as the pins push it', () => {
  const P = S.cleanProfile({}),
    { Rc } = S.tooling(P, 2, 'Mild steel'),
    corner = [[0, 0], [200, 0], [200, 200]], // prettier-ignore
    planned = (r, corr) => {
      const pts = corner.map(([x, y]) => ({ x, y, z: 0, r }));
      return S.plan({ name: 'L', material: 'Mild steel', wireD: 2, pts, corr }, P, {
        optimize: false,
      });
    };
  /* a wall behind the bend, with a hole for the head: only a leg bent to 97° gets there */
  P.model = S.cleanModel(
    [[120, 300, -300, 300], [-300, -120, -300, 300], [-120, 120, 120, 300], [-120, 120, -300, -120]] // prettier-ignore
      .map(([y0, y1, z0, z1], i) => ({
        n: `Wall ${i}`,
        g: 'fixed',
        t: 'box',
        min: [-30, y0, z0],
        max: [-20, y1, z1],
      })),
  );
  assert.equal(planned(Rc, {}).coll, 0);
  assert.ok(planned(Rc, { 1: 5 }).coll > 0);
  /* a curve made in steps shares the correction out */
  const { bends, moves } = planned(60, { 1: 10 }),
    ends = moves.filter((m) => m.kind === 'bend').map((m) => m.end.bend.al);
  assert.ok(bends.length > 5 && ends.length === bends.length);
  for (const [k, { theta, sb, corr }] of bends.entries())
    assert.ok(ends[k] > theta + sb + 0.9 * corr, `${ends[k]}, ${theta} + ${sb} + ${corr}`);
});
