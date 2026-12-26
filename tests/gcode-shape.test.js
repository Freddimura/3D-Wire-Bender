/* What comes out of the machine: the wire is bent by the finished G-code alone (wire-machine.js has its own pins and its own
   wire) and laid on the drawing. The planner's own simulation bends the wire as far as it means to, so it can't tell when
   the disc angle it writes is wrong: curves made in small steps came out up to 5° short, and nothing noticed. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { APP, examplePart, loadExamples, loadSim, randomParts, shortLegs } = require('./helpers');
const { distanceTo, run } = require('./wire-machine');
const { make } = require(path.join(APP, 'design-shapes.js'));

const S = loadSim();
const P = S.cleanProfile(null);
const DEG = Math.PI / 180;
const PLAIN = 0.005; // mm: the G-code has three decimals
/* a curve is a polygon round the drawn arc: at its corners it may be this far from it (the setting, and a little for
   laying the two on each other) */
const CURVE = P.stepTol + 0.02;

/* the wire bent by the plan's G-code, and how far it is from the drawing */
function made(part, profile = P, R = S.plan(part, profile, { optimize: false })) {
  const machine = run(S.gcode(R), R.T, profile),
    points = R.rev ? part.pts.slice().reverse() : part.pts,
    off = distanceTo(machine, points, (i) => Math.max(R.T.Rc, points[i].r || 0));
  return { R, machine, points, off };
}
/* a curve of radius r between two straights */
function curvePart(r, angle, wireD, straight = 60) {
  const reach = straight + r * Math.tan((angle * DEG) / 2);
  return {
    name: `R ${r}, ${angle}°, wire ${wireD}`,
    material: 'Mild steel',
    wireD,
    pts: [
      { x: 0, y: 0, z: 0, r },
      { x: reach, y: 0, z: 0, r },
      {
        x: reach + reach * Math.cos(angle * DEG),
        y: reach * Math.sin(angle * DEG),
        z: 0,
        r,
      },
    ],
  };
}
function coilPart(D, wireD, turns) {
  const { coilGeom } = make(() => ({ M: { defR: P.defR, minEnd: 0 }, wireD })),
    { pts } = coilGeom({ D, dm: 'out', p: 12, t: turns, hand: 1, k: 8, Li: 40, Lo: 40 });
  return { name: `coil ${D}, wire ${wireD}`, material: 'Mild steel', wireD, pts };
}

test('every example comes out of its G-code as drawn', () => {
  for (const { n } of loadExamples())
    for (const wireD of [1, 4]) {
      const { machine, R, off } = made(examplePart(S, P, n, wireD));
      assert.equal(machine.strokes.length, R.bends.length, `${n}, wire ${wireD}: bends`);
      assert.deepEqual(machine.trouble, [], `${n}, wire ${wireD}`);
      assert.ok(off < PLAIN, `${n}, wire ${wireD}: ${off.toFixed(3)} mm from the drawing`);
    }
});

test('curves made in small steps come out as drawn, not short of their angle', () => {
  const parts = [
    ...[1, 2, 4].flatMap((d) => [
      curvePart(15, 45, d),
      curvePart(30, 150, d),
      curvePart(100, 90, d),
    ]),
    coilPart(30, 2, 1),
    coilPart(50, 1, 1),
  ];
  for (const part of parts) {
    const { machine, R, off } = made(part),
      want = R.bends.reduce((sum, b) => sum + b.theta, 0),
      got = machine.strokes.reduce((sum, s) => sum + s.angle, 0);
    assert.equal(machine.strokes.length, R.bends.length, `${part.name}: bends`);
    assert.deepEqual(machine.trouble, [], part.name);
    assert.ok(
      Math.abs(got - want) < 0.3,
      `${part.name}: ${got.toFixed(1)}° of ${want.toFixed(1)}°`,
    );
    assert.ok(off < CURVE, `${part.name}: ${off.toFixed(3)} mm from the drawing`);
  }
});

test('random parts come out as drawn, with the pins shifted, from either end and with other settings', () => {
  const seen = { shifted: 0, reversed: 0, curves: 0, plain: 0 };
  [{}, { combine: false }, { bidir: false }, { rnAuto: false, rn: 3 }].forEach((settings, k) => {
    const profile = S.cleanProfile(settings);
    for (const part of randomParts(S, profile, 30 + k, 14)) {
      const R = S.plan(part, profile, { optimize: false });
      if (R.coll || R.errors.length) continue; // this one is not for the machine
      const { machine, off } = made(part, profile, R),
        curves = R.bends.some((b) => b.step);
      assert.deepEqual(machine.trouble, [], part.name);
      assert.ok(off < (curves ? CURVE : PLAIN), `${part.name}: ${off.toFixed(3)} mm`);
      seen[curves ? 'curves' : 'plain']++;
      if (R.bends.some((b) => b.shift && !b.step)) seen.shifted++;
      if (R.rev) seen.reversed++;
    }
  });
  for (const [what, count] of Object.entries(seen))
    assert.ok(count >= 3, `${what}: ${count} parts`);
});

/* While a bend is made, the pins come near the wire past a short leg. The disc turned as for a long leg there: the bend came
   out up to 10° wrong, or a pin was driven into that wire. */
test('bends beside a short leg come out as drawn, and what is refused for its pins would not', () => {
  const seen = { made: 0, otherTravel: 0, refused: 0 };
  for (const [settings, seed, count] of [
    [{}, 6, 14],
    [{ pinAng: 25 }, 39, 10],
    [{ pinAng: 25 }, 21, 10],
    [{ allowShift: false }, 51, 10],
    [{ pinAng: 22, allowShift: false }, 51, 10],
  ]) {
    const profile = S.cleanProfile(settings);
    for (const part of shortLegs(S, profile, seed, count)) {
      const R = S.plan(part, profile, { optimize: false });
      if (R.errors.length) continue;
      const { machine, off } = made(part, profile, R),
        right = !machine.trouble.length && off < PLAIN,
        hits = R.moves.filter((m) => m.res.hit),
        /* on their way up and down the pins can hit wire that they are clear of at the top */
        forPins = hits.some((m) => /bend|release/.test(m.kind) && /Pin/.test(m.res.prim.n));
      if (!hits.length) {
        assert.ok(right, `${part.name}: ${off.toFixed(3)} mm off, ${machine.trouble}`);
        seen.made++;
        seen.otherTravel += R.bends.filter((b) => Math.abs(b.zcmd - b.zlong) > 0.05).length;
      } else if (forPins) {
        assert.ok(!right, `${part.name} is refused, and could be made`);
        seen.refused++;
      }
    }
  }
  assert.ok(seen.made > 25 && seen.otherTravel > 9 && seen.refused > 5, JSON.stringify(seen));
});

test('the check notices a degree too much, a bend to the other side and a leg that is too long', () => {
  const part = examplePart(S, P, 'Cable hook'),
    { R, points } = made(part),
    gcode = S.gcode(R),
    off = (from, to, pts = points) => {
      assert.match(gcode, from);
      return distanceTo(run(gcode.replace(from, to), R.T, P), pts, () => R.T.Rc);
    };
  assert.ok(off(/$/, '') < PLAIN);
  assert.ok(off(/Z90\.676/, 'Z91.676') > 0.1);
  assert.ok(off(/Z-90\.676/, 'Z90.676') > 5);
  assert.ok(off(/X126\.781/, 'X127.781') > 0.1);
  const mirrored = points.map((q) => ({ ...q, z: -q.z }));
  assert.ok(off(/$/, '', mirrored) > 5, 'its mirror image is another part');
});
