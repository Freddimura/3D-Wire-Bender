/* The v5 pin lift: the arm with the disc and pins tilts about a pivot (sim-kinematics.js liftPose), and the planner's
   frames (sim-distance.js) and motion bounds (sim.js) follow it. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadExamples, loadSim } = require('./helpers');
const K = require('../app/sim-kinematics.js');
const Dist = require('../app/sim-distance.js');

const S = loadSim();
const P = S.cleanProfile(null);
const DEG = Math.PI / 180;
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b}`);

test('lift pose: straight lift moves along z, the v5 arm tilts about its pivot', () => {
  const straight = { ...P, liftPivotX: 0 };
  assert.equal(K.liftArm(straight), 0);
  assert.deepEqual(K.liftToHead([5, 1, 2], K.liftPose(4, straight)), [5, 1, 2 + 4 - P.lift]);
  const pinX = P.pinR * Math.cos(P.pinAng * DEG);
  near(K.liftArm(P), pinX + 185, 1e-9, 'arm = pivot to pin centre');
  const down = K.liftPose(0, P);
  /* Y is arc length at the pin centre: the pin centre drops by the lift, the TR12x3 nut at x -95 by 90/208.69 of it */
  const pin = K.liftToHead([pinX, 0, -45], down);
  near(pin[2], -45 - P.lift, 0.05, 'pin centre at pivot height drops by the lift');
  const nut = K.liftToHead([-95, 0, -45], down);
  near(nut[2], -45 - (P.lift * 90) / (pinX + 185), 0.01, 'nut drops by its share');
  /* the pivot itself stays, and pins up is the model's own pose */
  assert.deepEqual(K.liftToHead([-185, 3, -45], down), [-185, 3, -45]);
  assert.deepEqual(K.liftToHead([10, 2, 3], K.liftPose(P.lift, P)), [10, 2, 3]);
});

test('lift pose: headToLift undoes liftToHead, and toGroup agrees with it', () => {
  for (const Y of [0, 2.5, P.lift, P.lift + 1]) {
    const L = K.liftPose(Y, P);
    for (const p of [
      [0, 0, 0],
      [23.7, -8, 6],
      [-120, 40, -60],
    ]) {
      const back = K.headToLift(K.liftToHead(p, L), L);
      for (let k = 0; k < 3; k++) near(back[k], p[k], 1e-9, `Y ${Y} p ${p} axis ${k}`);
      const st = { A: 30, Y, Z: 40 };
      /* world -> lift frame through toGroup equals head rotation then headToLift */
      const w = [p[0], p[1], p[2]];
      const head = Dist.toGroup(w, 'head', st, P),
        lift = Dist.toGroup(w, 'lift', st, P),
        want = K.headToLift(head, L);
      for (let k = 0; k < 3; k++) near(lift[k], want[k], 1e-9, `toGroup lift Y ${Y} axis ${k}`);
    }
  }
});

/* the head-frame position of a model shape's corner at a machine state */
/* a corner of the part's box, or for an upright cylinder (the disc, the pins) a point on its rim: the box corners of a
   cylinder lie outside it and, once the disc has turned, farther from the lift pivot than any point of it */
function cornerAt(pr, i, st) {
  const c =
    pr.t === 'cyl' && pr.ax === 2
      ? [
          pr.c[0] + pr.r * Math.cos((i & 3) * 90 * DEG),
          pr.c[1] + pr.r * Math.sin((i & 3) * 90 * DEG),
          i & 4 ? pr.hi : pr.lo,
        ]
      : [0, 1, 2].map((k) => (i & (1 << k) ? pr.bmax[k] : pr.bmin[k]));
  const L = K.liftPose(st.Y, P);
  if (pr.g === 'lift') return K.liftToHead(c, L);
  const cz = Math.cos(st.Z * DEG),
    sz = Math.sin(st.Z * DEG);
  return K.liftToHead([c[0] * cz - c[1] * sz, c[0] * sz + c[1] * cz, c[2]], L);
}

test('lift moves: no part of the arm moves farther than the bound the collision check steps by', () => {
  const ex = loadExamples().find((e) => e.n === 'Cable hook');
  const part = {
    name: ex.n,
    material: 'Mild steel',
    wireD: 2,
    pts: ex.p.map(([x, y, z]) => ({ x, y, z, r: P.defR })),
  };
  const R = S.plan(part, P, { optimize: false });
  const lifts = R.moves.filter(
    ({ start, end }) => start.Y !== end.Y && start.Z === end.Z && start.A === end.A,
  );
  assert.ok(lifts.length > 3, 'the pins go up and down');
  const prims = R.M.prims.filter((q) => q.g === 'lift' || q.g === 'disc');
  assert.ok(prims.length > 0);
  for (const m of lifts) {
    const a = m.at(0),
      b = m.at(1);
    for (const pr of prims) {
      const bound = m.vel.p(pr);
      for (let i = 0; i < 8; i++) {
        const p = cornerAt(pr, i, a),
          q = cornerAt(pr, i, b),
          moved = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]);
        assert.ok(moved <= bound + 1e-9, `${pr.n} corner ${i} moved ${moved} > bound ${bound}`);
      }
    }
  }
});

/* distance from a point to a model box or cylinder (in its own frame) */
function pointDist(p, q) {
  if (q.t === 'box') {
    const d = [0, 1, 2].map((k) => Math.max(q.min[k] - p[k], 0, p[k] - q.max[k]));
    return Math.hypot(d[0], d[1], d[2]);
  }
  const u = p[q.ax],
    v = p[q.i1] - q.c[0],
    w = p[q.i2] - q.c[1];
  return Math.hypot(Math.max(Math.hypot(v, w) - q.r, 0), Math.max(q.lo - u, 0, u - q.hi));
}

test('lift moves: the fast wire-to-arm transform in the collision check matches toGroup', () => {
  const ex = loadExamples().find((e) => e.n === 'Cable hook');
  const part = {
    name: ex.n,
    material: 'Mild steel',
    wireD: 2,
    pts: ex.p.map(([x, y, z]) => ({ x, y, z, r: P.defR })),
  };
  /* a machine with one arm block under the wire, so the check has an arm shape within reach */
  const P2 = S.cleanProfile({
    model: [{ n: 'Arm block', g: 'lift', t: 'box', min: [-60, -6, -30], max: [-5, 6, -12] }],
  });
  const R = S.plan(part, P2, { optimize: false });
  /* the arm block alone, without the pins, the disc and the bushing the planner adds */
  const block = R.M.prims.find((q) => q.n === 'Arm block'),
    { bmin, bmax } = block,
    none = { fixed: [], head: [], disc: [] },
    M = {
      Rhead: R.M.Rhead,
      Rdisc: R.M.Rdisc,
      prims: [block],
      groups: { ...none, lift: [block] },
      clusters: { ...none, lift: [{ g: 'lift', bmin, bmax, prims: [block] }] },
    },
    ctx = { P: P2, T: R.T, M };
  let checked = 0;
  for (const m of R.moves.filter((x) => x.start.Y !== x.end.Y)) {
    const st = m.at(0.5),
      { p: pts, lam } = st.W;
    for (let i = 0; i < pts.length - 1; i++) {
      /* one segment of the wire by itself */
      const alone = { p: [pts[i], pts[i + 1]], lam: [lam[i], lam[i + 1]] },
        s = Dist.clearance({ ...st, W: alone }, ctx);
      /* wire at the die doesn't count, and far away only the boxes are compared */
      if (!s.prim || s.c > 35) continue;
      let best = Infinity;
      for (let k = 0; k <= 400; k++) {
        const t = k / 400,
          w = pts[i].map((v, j) => v + (pts[i + 1][j] - v) * t),
          g = Dist.toGroup(w, 'lift', st, P2);
        best = Math.min(best, pointDist(g, block));
      }
      near(s.c, best - R.T.wr, 0.05, `segment ${i} to the arm block`);
      checked++;
    }
  }
  assert.ok(checked > 30, `${checked} segments were within reach of the arm block`);
});
