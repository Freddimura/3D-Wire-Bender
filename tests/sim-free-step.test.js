/* The collision check of a move steps by how far the nearest machine part could come. When nothing is near enough
   to bound that step (no wire out of the nozzle yet), it used to jump to the end of the move. A coil's first move
   feeds the lead-in, turns the disc to the wire and lifts the pins at once: the pin swept through the wire half way,
   the 3D view showed the collision, and the plan said it cleared. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { APP, loadSim } = require('./helpers');

const S = loadSim();
const { make } = require(path.join(APP, 'design-shapes.js'));

test('every move of a coil plan clears at every moment the 3D view can show', () => {
  const wireD = 2,
    P = S.cleanProfile(null),
    { coilGeom } = make(() => ({ M: { defR: P.defR, minEnd: 0 }, wireD })),
    g = coilGeom({ D: 30, dm: 'out', p: 12, t: 2, hand: 1, k: 8, Li: 40, Lo: 40 }),
    part = {
      name: 'coil',
      material: 'Mild steel',
      wireD,
      pts: g.pts.map((q) => ({ x: q.x, y: q.y, z: q.z, r: q.r })),
    },
    R = S.plan(part, P, { optimize: false });
  assert.equal(R.errors.length, 0);
  const ctx = { P: R.P, T: R.T, M: R.M },
    missed = [];
  R.moves.forEach((m, k) => {
    if (m.res.min < 0) return;
    for (let i = 0; i <= 40; i++) {
      const c = S.clearance(m.at(i / 40), ctx);
      if (c.c < -0.05) {
        missed.push(`${k} ${S.moveName(m, R)} at ${i / 40}: ${c.c.toFixed(2)} mm (${c.prim.n})`);
        break;
      }
    }
  });
  assert.deepEqual(missed, [], 'moves the plan counts as clear but the wire meets the machine');
});
