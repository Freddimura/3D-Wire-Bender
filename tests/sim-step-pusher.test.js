/* Step bending: the pushing pin must be on the wire while the planner bends it. On a coil the curve made so far
   crosses the pin circle past 60° and a few millimetres out of the bend plane; the pusher used to lose it there and
   the simulation bent the wire with the pin in the air. And where a step ends, the pin must hold the wire at the angle
   the step is for: the disc used to stop up to 10 % early, so curves came out short. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { APP, loadSim } = require('./helpers');

const S = loadSim();
const K = require(path.join(APP, 'sim-kinematics.js'));
const { make } = require(path.join(APP, 'design-shapes.js'));
const DEG = Math.PI / 180;

/* a coil from Design › Shapes, planned with the default machine */
function planCoil(D, wireD, pitch = 12, arcs = 8) {
  const P = S.cleanProfile(null);
  const { coilGeom } = make(() => ({ M: { defR: P.defR, minEnd: 0 }, wireD }));
  const g = coilGeom({ D, dm: 'out', p: pitch, t: 2, hand: 1, k: arcs, Li: 40, Lo: 40 });
  const part = {
    name: 'coil',
    material: 'Mild steel',
    wireD,
    pts: g.pts.map((q) => ({ x: q.x, y: q.y, z: q.z, r: q.r })),
  };
  return { P, R: S.plan(part, P, { optimize: false }) };
}

/* the gap (mm) from the nearer pin to the wire within the pins' height, in the bend plane */
function pinGap(st, P, T) {
  const ca = Math.cos(st.A * DEG),
    sa = Math.sin(st.A * DEG),
    H = (p) => [p[0], p[1] * ca + p[2] * sa, -p[1] * sa + p[2] * ca],
    segs = [];
  for (let i = 0; i < st.W.p.length - 1; i++) {
    const a = H(st.W.p[i]),
      b = H(st.W.p[i + 1]);
    if (Math.max(a[2], b[2]) > P.discTop - T.wr && Math.min(a[2], b[2]) < P.pinTop + T.wr)
      segs.push([a, b]);
  }
  const dist = (p) => {
    let best = Infinity;
    for (const [a, b] of segs) {
      const ux = b[0] - a[0],
        uy = b[1] - a[1],
        l2 = ux * ux + uy * uy;
      const t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * ux + (p[1] - a[1]) * uy) / l2)) : 0;
      best = Math.min(best, Math.hypot(a[0] + ux * t - p[0], a[1] + uy * t - p[1]));
    }
    return best - T.hr - T.wr;
  };
  return Math.min(
    ...[1, -1].map((k) => {
      const a = (st.Z + k * P.pinAng) * DEG;
      return dist([P.pinR * Math.cos(a), P.pinR * Math.sin(a)]);
    }),
  );
}

/* every bend move of a plan with no errors has a pin on the wire, and touching it where the move ends */
function assertPinOnWire(P, R) {
  const bends = R.moves.filter((m) => m.kind === 'bend' && m.end.bend);
  assert.ok(bends.length > 40, `a two-turn coil is step bent (${bends.length} bends)`);
  bends.forEach((m, k) => {
    const off = (t) =>
      `bend move ${k + 1} at ${t}: the pin is ${pinGap(m.at(t), P, R.T)} mm off the wire`;
    assert.ok(pinGap(m.at(0.6), P, R.T) < 0.5, off(0.6));
    assert.ok(Math.abs(pinGap(m.at(1), P, R.T)) < 0.02, off(1));
  });
}

test('every step of a coil is pushed by a pin that touches the wire', () => {
  const { P, R } = planCoil(30, 2);
  assertPinOnWire(P, R);
});

test('a steep coil: the head roll between arcs lifts the curve to the top of the pins, and the pin still finds it', () => {
  const { P, R } = planCoil(30, 2, 20, 6);
  assert.equal(R.errors.length, 0, JSON.stringify(R.errors));
  assertPinOnWire(P, R);
});

test('the pusher finds a curve that crosses the pin circle past 60° and out of the bend plane', () => {
  const P = S.cleanProfile(null),
    T = { hr: 4, wr: 1 };
  /* a root on the axis, then an arc of radius 13 about (0, 13) climbing 5 mm: it meets the pin circle (r 25) at
     about 74°, over 3 mm above the bend plane, and comes within the pin's reach (r 22.5) at about 60° */
  const p = [[-2, 0, 0]],
    lam = [0];
  for (let k = 0; k <= 60; k++) {
    const b = (k / 60) * Math.PI;
    p.push([13 * Math.sin(b), 13 - 13 * Math.cos(b), (5 * k) / 60]);
    lam.push(2 + 13 * b);
  }
  const W = { p, lam };
  const cross = K.pusherCross(W, 0, T, P);
  assert.ok(cross > 55 && cross < 90, `crossing at ${cross}`);
  const al = K.pusherAlign(W, 0, 1, 0.3, T, P);
  assert.ok(al.zp < cross && al.zp > cross - 30, `pusher behind the crossing (${al.zp})`);
  assert.ok(al.reach && al.lost > 0, 'some disc travel before the pin touches');
});

test('a coil inside the pins’ reach is an error, not a bend with the pin in the air', () => {
  const { R } = planCoil(20, 2);
  const msgs = (R.errors || []).concat(...R.bends.map((b) => b.errors || []));
  assert.ok(
    msgs.some((m) => /the wire made so far doesn't reach the pins/.test(m)),
    msgs.join('\n') || 'no errors',
  );
});
