/* Feed steps per mm ($100) of each tooling set against the feed rolls in the CAD (v5, version 16). */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSim } = require('./helpers');

const S = loadSim();
/* 1600 steps/rev through the 5:1 gearbox */
const STEPS_PER_ROLL_TURN = 8000;
/* radius of each 90° groove's apex (mm) and the wires of the set.
   FD-02A: T5 on top, T4 flipped. FD-02B: T2 and T3 on top, T1 flipped */
const GROOVES = {
  T1: { apexR: 20.4, wires: [0.5, 1] },
  T2: { apexR: 19.45, wires: [1.25, 2] },
  T3: { apexR: 19.45, wires: [2.25, 3] },
  T4: { apexR: 18.437, wires: [3.25, 4] },
  T5: { apexR: 17.465, wires: [4.25, 5] },
};

test('feed steps come from the radius where the wire touches the V groove', () => {
  const P = S.cleanProfile({});
  for (const [id, { apexR, wires }] of Object.entries(GROOVES))
    for (const wireD of wires) {
      const T = S.tooling(P, wireD, 'Mild steel');
      assert.equal(T.set, id, `Ø${wireD} runs on ${id}`);
      const contactR = apexR + wireD / (2 * Math.SQRT2);
      const steps = STEPS_PER_ROLL_TURN / (2 * Math.PI * contactR);
      assert.ok(
        Math.abs(T.s100 - steps) < 0.006,
        `${id} Ø${wireD}: ${T.s100} in the app, ${steps.toFixed(3)} from the rolls`,
      );
    }
});
