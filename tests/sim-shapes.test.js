/* The machine as flat arrays with a tree of boxes (sim-shapes.js). The collision check trusts what the tree says of the
   shapes below a node: where they are, and how far they can move. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSim, oddMachine, randomFrom } = require('./helpers');
const { liftPose, liftToHead } = require('../app/sim-kinematics.js');
const { buildModel } = require('../app/sim-model.js');
const { DISC, LIFT, flatModel } = require('../app/sim-shapes.js');

const S = loadSim();
const P = S.cleanProfile(null);
const ROUNDING = 1e-9; // mm
const modelFor = (profile, wireD) => buildModel(profile, S.tooling(profile, wireD, 'Mild steel'));
const MACHINES = [
  { name: 'the built-in machine', profile: P },
  ...[2, 9, 18, 28].map((seed) => ({ name: `machine ${seed}`, profile: oddMachine(S, seed).P })),
];

/* the nodes of a tree with the shapes below each */
function* nodes({ tree: T }) {
  for (let v = 0; v < T.n; v++) yield { v, shapes: [...T.order.subarray(T.from[v], T.to[v])] };
}
/* places on a shape that reach farthest: the corners of a box, points on both rims of a cylinder */
function farPoints(q) {
  if (q.t === 'box')
    return [0, 1, 2, 3, 4, 5, 6, 7].map((c) =>
      [0, 1, 2].map((k) => ((c >> k) & 1 ? q.max : q.min)[k]),
    );
  const [a, b] = [0, 1, 2].filter((k) => k !== q.ax),
    out = [];
  for (const end of [q.lo, q.hi])
    for (let turn = 0; turn < 24; turn++) {
      const p = [0, 0, 0];
      p[q.ax] = end;
      p[a] = q.c[0] + q.r * Math.cos((turn * Math.PI) / 12);
      p[b] = q.c[1] + q.r * Math.sin((turn * Math.PI) / 12);
      out.push(p);
    }
  return out;
}

test('a machine with another tooling is the same as one made from scratch', () => {
  /* the second tooling copies the arrays of the first; a copy of the module knows nothing of the first */
  const key = require.resolve('../app/sim-shapes.js'),
    known = require.cache[key];
  for (const { name, profile } of MACHINES)
    for (const [first, second] of [
      [1, 4],
      [5, 2],
    ]) {
      flatModel(modelFor(profile, first));
      const got = flatModel(modelFor(profile, second));
      delete require.cache[key];
      const scratch = require('../app/sim-shapes.js').flatModel(modelFor(profile, second));
      require.cache[key] = known;
      assert.notEqual(got, scratch);
      assert.deepEqual(got, scratch, `${name}, from ${first} to ${second} mm wire`);
    }
});

test('every shape is in one leaf of its group, and in every box above it', () => {
  for (const { name, profile } of MACHINES) {
    const F = flatModel(modelFor(profile, 2)),
      { tree: T } = F,
      seen = new Array(F.ns).fill(0);
    for (const { v, shapes } of nodes(F))
      for (const s of shapes) {
        for (let k = 0; k < 3; k++) {
          assert.ok(T.box[6 * v + k] <= F.sBox[6 * s + k], `${name}: low side ${k} of shape ${s}`);
          assert.ok(T.box[6 * v + 3 + k] >= F.sBox[6 * s + 3 + k], `${name}: high side of ${s}`);
        }
        if (T.right[v] >= 0) continue;
        seen[s]++;
        assert.equal(T.leafOf[s], v);
        assert.equal(['disc', 'lift', 'head', 'fixed'][T.group[v]], F.shapes[s].g);
      }
    assert.ok(
      seen.every((n) => n === 1),
      name,
    );
  }
});

test('no point of a shape moves farther than its node says, however the pins, the disc and the head stand', () => {
  const rnd = randomFrom(41);
  for (const { name, profile } of MACHINES) {
    const F = flatModel(modelFor(profile, 2)),
      { tree: T } = F,
      { lift } = profile;
    for (const { v, shapes } of nodes(F)) {
      const g = T.group[v];
      if (T.right[v] >= 0 && g !== DISC) continue; // the nodes above have the most of these
      for (const s of shapes)
        for (const p of farPoints(F.shapes[s])) {
          const off = Math.hypot(p[0], p[1]),
            turned = 2 * Math.PI * rnd(),
            /* on the disc, at any angle of it */
            arm = g === DISC ? [off * Math.cos(turned), off * Math.sin(turned), p[2]] : p,
            at = (Y) => (g <= LIFT ? liftToHead(arm, liftPose(Y, profile)) : p),
            [low, high] = [lift * rnd(), lift * rnd()].map(at),
            [from, to] = [0, lift].map(at),
            where = `${name}: ${F.shapes[s].n} in node ${v}`;
          if (g === DISC) assert.ok(off <= T.rz[v] + ROUNDING, where);
          if (g <= LIFT) {
            const way = Math.hypot(...to.map((c, k) => c - from[k]));
            assert.ok(way <= T.lk[v] * lift + ROUNDING, `${where} moves ${way} mm`);
          }
          if (g < 3)
            for (const q of [low, high, from, to])
              assert.ok(Math.hypot(q[1], q[2]) <= T.ra[v] + ROUNDING, `${where}, from the axis`);
        }
    }
  }
});
