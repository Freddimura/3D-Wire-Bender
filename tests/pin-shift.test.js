/* The pin shift where the pins are in the way. Past the direct reach a bend can't be made without it, but with a thick
   wire a pin is in the way before that: the plan said that a 5 mm wire bent by 133° hits a pin, although the machine can
   bend it with the pins shifted. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSim, randomParts } = require('./helpers');
const { distanceTo, run } = require('./wire-machine');
const { better } = require('../app/sim-score.js');

const S = loadSim();
const P = S.cleanProfile(null);
const NEVER = { ...P, allowShift: false };
const GREEDY = { optimize: false };
const DEG = Math.PI / 180;

/* a flat part with these straights between its bends */
function flatPart(angles, wireD, straight = 60) {
  const { Rc } = S.tooling(P, wireD, 'Mild steel'),
    gives = angles.map((a) => Rc * Math.tan((a * DEG) / 2)),
    pts = [{ x: 0, y: 0, z: 0, r: Rc }];
  let way = 0;
  for (let i = 0; i <= angles.length; i++) {
    const { x, y } = pts[i],
      leg = straight + (gives[i - 1] || 0) + (gives[i] || 0);
    pts.push({ x: x + leg * Math.cos(way), y: y + leg * Math.sin(way), z: 0, r: Rc });
    way += (i % 2 ? -1 : 1) * (angles[i] || 0) * DEG;
  }
  return { name: `${angles.join('°, ')}°, wire ${wireD}`, material: 'Mild steel', wireD, pts };
}
const shifted = (plan) => plan.bends.filter((b) => b.shift).map((b) => b.dn);
/* no bend of the plan is near the end of the direct reach, where the pin shift was always tried */
const farBelow = (plan) => plan.bends.every((b) => b.step || b.zcmd <= plan.T.direct - 5);

test('thick wire: a bend that hits a pin is made with the pin shift, and comes out as drawn', () => {
  for (const angle of [133, 135]) {
    /* the arm tilts, so a pin that is this far round goes down less, and the wire is fed on over it */
    const part = flatPart([angle], 5, 30),
      without = S.plan(part, NEVER, GREEDY),
      plan = S.plan(part, P, GREEDY);
    assert.ok(farBelow(without) && without.coll > 0, `${part.name}: hits without the shift`);
    assert.equal(without.moves.find((m) => m.res.hit).res.prim.g, 'disc', 'it is a pin');
    assert.deepEqual([plan.ok, shifted(plan)], [true, [1]], part.name);
    assert.ok(plan.minC > 0.3, `${part.name}: closest ${plan.minC.toFixed(2)} mm`);
    /* safe ranges and the whole-part search say the same */
    assert.equal(S.plan(part, P, { stopAtHit: true, quick: true, verdict: true }).ok, true);
    assert.equal(S.plan(part, P, { optimize: { ms: 600000, max: 8 } }).ok, true);

    const machine = run(S.gcode(plan), plan.T, P),
      points = plan.rev ? part.pts.slice().reverse() : part.pts;
    assert.deepEqual(machine.trouble, []);
    assert.ok(distanceTo(machine, points, () => plan.T.Rc) < 0.005, part.name);
  }
});

test('only the bends that need it are shifted', () => {
  assert.deepEqual(shifted(S.plan(flatPart([90, 134, 45], 5, 30), P, GREEDY)), [2]);
  assert.deepEqual(shifted(S.plan(flatPart([90, 130, 45], 5, 30), P, GREEDY)), []);
  assert.deepEqual(shifted(S.plan(flatPart([90, 115, 45], 2), P, GREEDY)), []);
  /* the bend itself has room to spare: only the feed after it goes over a pin */
  const part = { ...randomParts(S, P, 22, 3)[2], wireD: 5 };
  assert.deepEqual(
    S.plan(part, NEVER, GREEDY)
      .moves.map((m) => !!m.res.hit)
      .indexOf(true),
    4,
  );
  assert.deepEqual([S.plan(part, P, GREEDY).coll, shifted(S.plan(part, P, GREEDY))], [0, [1]]);
});

test('of two ways to make a bend: no hit first, then a later one, then more room', () => {
  const way = (room, hitAt = Infinity, into = null) => ({
      rs: [{ clears: (mm) => room >= mm, min: room }],
      hitAt,
      into,
    }),
    /* it hits in its third move, in its fourth, and only in the feed after it */
    [third, fourth, after] = [2, 3, Infinity].map((k) => way(9, k, {}));
  for (const [best, other] of [
    [way(0.1), after],
    [after, fourth],
    [fourth, third],
    [way(9, 3, {}), way(8, 3, {})],
    [way(0.9), way(0.8)],
  ]) {
    assert.equal(better(best, other, 1), true);
    assert.equal(better(other, best, 1), false);
  }
  /* what clears by the margin is good enough */
  assert.equal(better(way(9), way(1), 1), false);
  assert.equal(better(third, null, 1), true);
});

test('random parts: never more hits than without the pin shift, fewer in some, and the same from the cache', () => {
  let parts = 0,
    helped = 0;
  for (const seed of [59, 122, 148, 7])
    for (const drawn of randomParts(S, P, seed, 16)) {
      const part = { ...drawn, wireD: 5 },
        without = S.plan(part, NEVER, GREEDY);
      if (!without.coll || !farBelow(without)) continue;
      const plan = S.plan(part, P, GREEDY),
        name = `${part.name}: ${without.coll} hits`;
      parts++;
      assert.ok(plan.coll <= without.coll, `${name}, ${plan.coll} with the shift`);
      if (plan.coll < without.coll) helped++;
      const same = (options, what) =>
        assert.equal(
          S.gcode(S.plan(part, P, { ...GREEDY, ...options }), { date: 'x' }),
          S.gcode(plan, { date: 'x' }),
          `${name}, ${what}`,
        );
      same({}, 'planned again');
      same({ cache: false }, 'without the cache');
    }
  assert.ok(parts >= 10 && helped >= 3, `${parts} parts, ${helped} helped`);
});
