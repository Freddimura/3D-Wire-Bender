/* The pin shift where the pins are in the way. Past the direct reach a bend can't be made without it, but a thick wire
   runs out of room between the two pins before that: the plan said that a 5 mm wire bent by 130° hits a pin, although
   the machine can bend it with the pins shifted. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSim, randomParts } = require('./helpers');
const { distanceTo, run } = require('./wire-machine');

const S = loadSim();
const P = S.cleanProfile(null);
const NEVER = { ...P, allowShift: false };
const GREEDY = { optimize: false };
const DEG = Math.PI / 180;

/* a flat part with 60 mm straights between its bends */
function flatPart(angles, wireD) {
  const { Rc } = S.tooling(P, wireD, 'Mild steel'),
    gives = angles.map((a) => Rc * Math.tan((a * DEG) / 2)),
    pts = [{ x: 0, y: 0, z: 0, r: Rc }];
  let way = 0;
  for (let i = 0; i <= angles.length; i++) {
    const { x, y } = pts[i],
      leg = 60 + (gives[i - 1] || 0) + (gives[i] || 0);
    pts.push({ x: x + leg * Math.cos(way), y: y + leg * Math.sin(way), z: 0, r: Rc });
    way += (i % 2 ? -1 : 1) * (angles[i] || 0) * DEG;
  }
  return { name: `${angles.join('°, ')}°, wire ${wireD}`, material: 'Mild steel', wireD, pts };
}
const shifted = (plan) => plan.bends.filter((b) => b.shift).map((b) => b.dn);
/* no bend of the plan is near the end of the direct reach, where the pin shift was always tried */
const farBelow = (plan) => plan.bends.every((b) => b.step || b.zcmd <= plan.T.direct - 5);

test('thick wire: a bend that hits a pin is made with the pin shift, and comes out as drawn', () => {
  for (const angle of [130, 135]) {
    const part = flatPart([angle], 5),
      without = S.plan(part, NEVER, GREEDY),
      plan = S.plan(part, P, GREEDY);
    assert.ok(farBelow(without) && without.coll > 0, `${part.name}: hits without the shift`);
    assert.equal(without.moves.find((m) => m.res.hit).res.prim.g, 'disc', 'it is a pin');
    assert.deepEqual([plan.ok, shifted(plan)], [true, [1]], part.name);
    assert.ok(plan.minC > 0.3, `${part.name}: closest ${plan.minC.toFixed(2)} mm`);
    /* safe ranges and the whole-part search say the same */
    assert.equal(S.plan(part, P, { stopAtHit: true, quick: true, verdict: true }).ok, true);
    assert.equal(S.plan(part, P, { optimize: { ms: 600000, max: 8 } }).ok, true);

    const { rn, Rc, hr, wr, sb } = plan.T,
      { pinR, pinAng, discTop, pinTop } = P,
      tooling = { rn, Rc, hr, wr, k: sb.k / 100, c: sb.c, pinR, pinAng, discTop, pinTop },
      machine = run(S.gcode(plan), tooling),
      points = plan.rev ? part.pts.slice().reverse() : part.pts;
    assert.deepEqual(machine.trouble, []);
    assert.ok(distanceTo(machine, points, () => Rc) < 0.005, part.name);
  }
});

test('only the bends that need it are shifted', () => {
  assert.deepEqual(shifted(S.plan(flatPart([90, 130, 45], 5), P, GREEDY)), [2]);
  assert.deepEqual(shifted(S.plan(flatPart([90, 110, 45], 5), P, GREEDY)), []);
  assert.deepEqual(shifted(S.plan(flatPart([90, 115, 45], 2), P, GREEDY)), []);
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
