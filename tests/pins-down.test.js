/* The pins go down after a bend. The arm tilts, so they go on along the feed by some 2 mm on their way, with half a
   millimetre of room beside the bent leg: they pushed a leg that is bent far open again. The wire is fed along with them
   now. The separate machine of the tests (wire-machine.js) tilts its arm too and tells when a pin goes into the wire. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { examplePart, loadExamples, loadSim, randomParts } = require('./helpers');
const { run } = require('./wire-machine');
const { liftPose, liftToHead } = require('../app/sim-kinematics.js');

const S = loadSim();
const GREEDY = { optimize: false };
const isDown = ({ start, end }) => end.Y < start.Y;
/* the moves that only take the pins down, with the feed that goes along */
const lowerings = (R) =>
  R.moves.filter((m) => isDown(m) && m.start.Z === m.end.Z && m.start.A === m.end.A);

test('the wire goes along with the pins, so neither goes into the leg they bent', () => {
  const P = S.cleanProfile(null);
  let seen = 0;
  for (const { n } of loadExamples())
    for (const wireD of [1, 2, 5]) {
      const R = S.plan(examplePart(S, P, n, wireD), P, GREEDY);
      if (!R.ok) continue;
      seen++;
      assert.deepEqual(run(S.gcode(R), R.T, P).trouble, [], `${n}, wire ${wireD}`);
    }
  assert.ok(seen > 25, `${seen} plans`);
});

/* where the middle of a pin is along the feed, at the height of the wire, with the pins at this lift */
function atWire(lift, P) {
  const pinX = P.pinR * Math.cos((P.pinAng * Math.PI) / 180),
    [low, high] = [-1, 1].map((z) => liftToHead([pinX, 0, z], liftPose(lift, P))),
    share = -low[2] / (high[2] - low[2]);
  return low[0] + (high[0] - low[0]) * share;
}
test('as far as the pins move at the height of the wire, and no farther than the next bend', () => {
  /* a part made of curves whose steps are close together, with the pins lowered after each step */
  const P = S.cleanProfile({ stepKeepUp: false }),
    curve = {
      name: 'S-curve',
      material: 'Mild steel',
      wireD: 2,
      pts: [
        [0, 0],
        [80, 0],
        [140, 60],
        [260, 60],
      ].map(([x, y]) => ({ x, y, z: 0, r: 40 })),
    },
    parts = [curve, examplePart(S, P, 'Handle'), ...randomParts(S, P, 8, 6)];
  let whole = 0,
    less = 0;
  for (const part of parts) {
    const R = S.plan(part, P, GREEDY);
    for (const m of lowerings(R)) {
      const next = R.bends.find((b) => b.X > m.start.X + 1e-9),
        fed = m.end.X - m.start.X,
        below = P.lift - P.pinTop - R.T.wr,
        share = (m.start.Y - m.end.Y) / (P.lift - below),
        needs = (atWire(below, P) - atWire(P.lift, P)) * share;
      assert.ok(m.end.X <= (next ? next.X : Infinity) + 1e-9, `${part.name}: past the next bend`);
      if (Math.abs(fed - needs) < 1e-6) whole++;
      else {
        less++;
        assert.ok(next && Math.abs(m.end.X - next.X) < 1e-9 && fed < needs, `${part.name}: ${fed}`);
      }
    }
  }
  assert.ok(whole > 10 && less > 10, `${whole} as far as they need, ${less} up to the next bend`);
});

test('pins that go straight down need no feed', () => {
  const P = S.cleanProfile({ liftPivotX: 0 }),
    R = S.plan(examplePart(S, P, 'Stirrup'), P, GREEDY);
  assert.ok(lowerings(R).length > 0);
  for (const m of lowerings(R)) assert.equal(m.end.X, m.start.X);
  assert.deepEqual(run(S.gcode(R), R.T, P).trouble, []);
});

test('a plan that starts from kept bends is the same when the next bend moves closer', () => {
  /* the room for the feed along with the pins ends at the next bend: that is part of what is kept */
  const P = S.cleanProfile(null),
    part = (far) => ({
      name: `next bend ${far}`,
      material: 'Mild steel',
      wireD: 1,
      pts: [
        [0, 0],
        [60, 0],
        [60 + far, far / 6],
        [130 + far, far / 6],
      ].map(([x, y]) => ({ x, y, z: 0, r: 0 })),
    });
  for (const far of [30, 3, 2.2, 1.6, 1.8, 40]) {
    const kept = S.gcode(S.plan(part(far), P, GREEDY), { date: 'x' }),
      fresh = S.gcode(S.plan(part(far), P, { ...GREEDY, cache: false }), { date: 'x' });
    assert.equal(kept, fresh, `next bend ${far} mm on`);
  }
});
