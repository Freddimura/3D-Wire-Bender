/* A head that can't turn all the way round (Program › Settings: head rotation limit): the wire goes in turned so that
   as many bends as possible have a head angle, and no plan with such an error is taken when there is one without.
   Design's live check names the same bends (sim-travel.js). */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const D = require('../app/design-core.js');
const { loadSim, randomParts, smaller } = require('./helpers');

const S = loadSim();
const PLAIN = S.cleanProfile(null);
const headErrors = (plan) => plan.errors.filter(({ msg }) => /no head angle/.test(msg));
const headAngles = (plan) => plan.bends.map((bend) => Math.round(bend.A * 1000) / 1000);

/* two bends of 90°, the second one in a plane turned by this angle; with a radius it is a curve made in steps */
function twoBends(turned, radius) {
  const a = (turned * Math.PI) / 180,
    corners = [
      [0, 0, 0],
      [60, 0, 0],
      [60, 60, 0],
      [60 - 60 * Math.cos(a), 60, 60 * Math.sin(a)],
    ],
    { Rc } = S.tooling(PLAIN, 2, 'Mild steel');
  return {
    name: `turned by ${turned}°`,
    material: 'Mild steel',
    wireD: 2,
    pts: corners.map(([x, y, z], i) => ({ x, y, z, r: i === 2 && radius ? radius : Rc })),
  };
}

test('the wire goes in turned when the head could not reach a bend otherwise, and no more than needed', () => {
  const P = S.cleanProfile({ rotLimit: 75 }),
    opt = { optimize: false, dir: 'fwd' };
  for (const turned of [85, -85, 95, -95]) {
    /* the planner's first try (rho 0): the first bend at 10° instead of 0°, still from the usual side */
    const first = S.plan(twoBends(turned), P, { ...opt, rho: 0 });
    assert.deepEqual(first.errors, [], `turned by ${turned}°`);
    assert.deepEqual(headAngles(first).map(Math.abs), [10, 75], `turned by ${turned}°`);
    assert.equal(first.bends[0].s, 1, `turned by ${turned}°`);
    assert.ok(S.plan(twoBends(turned), P, opt).ok, `turned by ${turned}°`);
  }
  /* here nothing is in the way: the first bend is made with the head at 0° */
  assert.equal(headAngles(S.plan(twoBends(60), P, opt))[0], 0);
});

/* how many bends have no head angle, counted from their planes, with the wire turned by rho */
function withoutAngle(planes, limit, sides, rho) {
  const reached = (a, s) => {
    const turned = (((a + rho + (s < 0 ? 180 : 0)) % 360) + 540) % 360;
    return Math.abs(turned - 180) <= limit + 1e-9;
  };
  return planes.filter((a) => !sides.some((s) => reached(a, s))).length;
}

test('no other way to put the wire in leaves fewer bends without a head angle', () => {
  let turned = 0;
  for (const [limit, bidir] of [
    [30, true],
    [45, true],
    [60, true],
    [80, true],
    [100, false],
    [150, false],
  ]) {
    const P = S.cleanProfile({ rotLimit: limit, bidir }),
      sides = bidir ? [1, -1] : [1];
    for (const part of randomParts(S, PLAIN, limit, 10)) {
      const plan = S.plan(part, P, { optimize: false, dir: 'fwd' }),
        /* the steps of a curve share a plane and count once */
        bends = plan.bends.filter(({ step }) => !step || step.k === 1),
        planes = bends.map((bend) => plan.G.a[bend.i]);
      let fewest = Infinity;
      for (let rho = 0; rho < 360; rho += 0.5)
        fewest = Math.min(fewest, withoutAngle(planes, limit, sides, rho));
      const name = `${part.name}, ±${limit}°, two-sided ${bidir}`;
      assert.ok(
        headErrors(plan).length <= fewest,
        `${name}: ${headErrors(plan).length}, ${fewest}`,
      );
      for (const move of plan.moves)
        assert.ok(Math.abs(move.end.A) <= limit + 1e-6, `${name}: head at ${move.end.A}°`);
      assert.ok(bidir || !plan.bends.some((bend) => bend.s === -1), `${name}: one side only`);
      if (withoutAngle(planes, limit, sides, -planes[0]) > fewest) turned++;
    }
  }
  assert.ok(turned > 10, `only ${turned} parts need the wire turned`);
});

test('a bend side asked for in Program counts too', () => {
  const P = S.cleanProfile({ rotLimit: 75 }),
    part = twoBends(60),
    plan = S.plan(part, P, {
      optimize: false,
      dir: 'fwd',
      overrides: { fwd: { 1: '-', 2: '-' } },
    });
  assert.deepEqual(plan.errors, []);
  assert.deepEqual(
    plan.bends.map((bend) => bend.s),
    [-1, -1],
  );
});

test('a start angle that "Find a better plan" asks for is fitted to the travel too', () => {
  const part = twoBends(60),
    asked = (rho, rotLimit) =>
      S.plan(part, S.cleanProfile({ rotLimit }), { optimize: false, dir: 'fwd', rho });
  /* 90° more: the first bend at 90° has no head angle within ±75°, the nearest turn that leaves one makes it at 75° */
  assert.deepEqual(headErrors(asked(90, 75)), []);
  assert.equal(Math.abs(headAngles(asked(90, 75))[0]), 75);
  assert.equal(Math.abs(headAngles(asked(90, 180))[0]), 90);
  assert.equal(asked(-90, 180).rho - asked(null, 180).rho, -90);
});

test('a curve made in steps that the head cannot reach is one error, and none of its steps is bent', () => {
  const plan = S.plan(twoBends(90, 20), S.cleanProfile({ rotLimit: 30 }), {
    optimize: false,
    dir: 'fwd',
  });
  assert.ok(plan.bends.length > 5, `${plan.bends.length} bends and steps`);
  assert.deepEqual(
    plan.errors.map(({ msg }) => msg),
    ['Bend 2 (point 2): no head angle within ±30°.'],
  );
  /* before, the steps after the first one were bent in the plane of the first bend */
  assert.equal(plan.moves.filter((move) => move.kind === 'bend').length, 1);
  /* a curve right after a short straight: its later steps don't complain about the pins, they aren't made */
  const short = S.plan(
    randomParts(S, PLAIN, 28, 8)[0],
    S.cleanProfile({ rotLimit: 60, bidir: false }),
    { optimize: false, dir: 'fwd' },
  );
  assert.ok(headErrors(short).some(({ msg }) => msg.startsWith('Bend 1 (point 1): ')));
  assert.deepEqual(
    short.errors.filter(({ msg }) => /^Bend 1 .*step (?!1 of)/.test(msg)),
    [],
  );
});

test('where the wire turned to fit the travel hits the machine, other ways to put it in are tried', () => {
  const part = randomParts(S, PLAIN, 13, 8)[4],
    P = S.cleanProfile({ rotLimit: 60 }),
    onlyThis = S.plan(part, P, { optimize: false, dir: 'fwd', rho: 0 });
  assert.notEqual(headAngles(onlyThis)[0], 0);
  assert.ok(onlyThis.coll > 0 && !onlyThis.errors.length);
  const plan = S.plan(part, P, { optimize: false, dir: 'fwd' });
  assert.deepEqual([plan.coll, plan.errors.length], [0, 0]);
});

test('the page rebuilds such plans from what the planning worker recorded', () => {
  const view = (plan) => [plan.rho, plan.errors, plan.coll, S.gcode(plan, { date: 'fixed' })];
  for (const [part, rotLimit] of [
    [twoBends(95), 75],
    [twoBends(90, 20), 30],
    [randomParts(S, PLAIN, 13, 8)[4], 60],
  ])
    for (const opt of [{ optimize: { ms: 1e9, max: 3 } }, { stopAtHit: true }]) {
      const P = S.cleanProfile({ rotLimit }),
        made = S.plan(part, P, { ...opt, record: true }),
        { trace, force } = JSON.parse(JSON.stringify({ trace: made.trace, force: made.force })),
        rebuilt = S.plan(part, P, { ...opt, force, replay: trace });
      assert.deepEqual(view(rebuilt), view(made), `${part.name}, ±${rotLimit}°`);
    }
});

test('of the ways to put the wire in, the one with the fewest errors is taken, whatever else hits', () => {
  /* turned by 90° nothing comes near the frame, but then no head angle within ±80° is left for some bends */
  const near = smaller(randomParts(S, PLAIN, 2, 4)[3], 2.5),
    plan = S.plan(near, S.cleanProfile({ rotLimit: 80, margin: 15 }), { optimize: false });
  assert.deepEqual([plan.coll, plan.errors.length], [0, 0]);
  /* two parts that can't be made. The first hits less with one error more; the second has one more error when it is
     turned by 180°, and far fewer when it is turned by 90°. */
  for (const [seed, i, profile] of [
    [44, 7, { rotLimit: 60, zMax: 100, zMin: -100 }],
    [21, 3, { rotLimit: 45 }],
  ]) {
    const part = randomParts(S, PLAIN, seed, 8)[i],
      P = S.cleanProfile(profile),
      errorsAt = (rho) => S.plan(part, P, { optimize: false, dir: 'fwd', rho }).errors.length,
      tries = [0, 180, 90, -90].map(errorsAt);
    assert.ok(Math.min(...tries) < tries[0], `${part.name}: ${tries}`);
    assert.equal(errorsAt(null), Math.min(...tries), part.name);
  }
});

/* the points whose bend Design says the head can't turn to, with the limits that come from Program */
function designSays(part, { rotLimit, bidir }) {
  const limits = D.cleanM({ rotLimit, bidir }),
    { iss } = D.compute(part, limits, { locked: new Set(['rotLimit', 'bidir']) });
  return iss.filter(({ msg }) => /the head can't turn/.test(msg)).map(({ v }) => v);
}

test('Design names the bends the planner has no head angle for, and no others', () => {
  let named = 0;
  for (const profile of [
    {},
    { bidir: false },
    { rotLimit: 90 },
    { rotLimit: 60 },
    { rotLimit: 45 },
    { rotLimit: 0 },
    { rotLimit: 120, bidir: false },
  ]) {
    const P = S.cleanProfile(profile);
    for (const part of randomParts(S, PLAIN, 8, 12)) {
      const plan = S.plan(part, P, { optimize: false, dir: 'fwd', rho: 0 }),
        points = headErrors(plan).map(({ msg }) => +/\(point (\d+)\)/.exec(msg)[1]);
      assert.deepEqual(designSays(part, P), points, `${part.name}, ${JSON.stringify(profile)}`);
      named += points.length;
    }
  }
  assert.ok(named > 10, `only ${named} bends without a head angle`);
});
