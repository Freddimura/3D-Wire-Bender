/* The disc and leg angles of a plan come from searches in small steps (sim-kinematics.js). The planner does thousands of
   them, so it leaves out steps that can't change the outcome. The plain searches are written out here: both have to end at
   the same number, to the last bit, because every later move starts from there. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { examplePart, loadExamples, loadSim, randomFrom, randomParts } = require('./helpers');
const {
  bentW,
  crossAt,
  discFor,
  feedW,
  forkAngle,
  legAngle,
  legLead,
  pusherAlign,
  pusherCross,
} = require('../app/sim-kinematics.js');

const S = loadSim();
const P = S.cleanProfile(null);
const DEG = Math.PI / 180;

/* ---------------- the plain searches ---------------- */
/* a wire point as the head at angle A sees it */
const inHead = (A) => {
  const c = Math.cos(A * DEG),
    s = Math.sin(A * DEG);
  return (p) => [p[0], p[1] * c + p[2] * s, -p[1] * s + p[2] * c];
};
/* from the centre of a pin at angle z (deg) on the disc to the nearest of these 2D segments */
function pinDistance(segments, z) {
  const x = P.pinR * Math.cos(z * DEG),
    y = P.pinR * Math.sin(z * DEG);
  let least = Infinity;
  for (const [a, b] of segments) {
    const ux = b[0] - a[0],
      uy = b[1] - a[1],
      sq = ux * ux + uy * uy,
      at = sq ? ((x - a[0]) * ux + (y - a[1]) * uy) / sq : 0,
      t = Math.max(0, Math.min(1, at));
    least = Math.min(least, Math.hypot(a[0] + ux * t - x, a[1] + uy * t - y));
  }
  return least;
}
/* the disc angle with both pins as far from the wire: 40 halvings of 30 degrees */
function plainFork(W, A, T) {
  const cross = crossAt(W, A, P.pinR);
  if (!cross || Math.abs(cross.ang) >= 60) return 0;
  const points = W.p.map(inHead(A)),
    near = [];
  for (let i = 0; i < points.length - 1; i++)
    if (Math.abs(points[i][2]) < 3 && Math.abs(points[i + 1][2]) < 3)
      near.push([points[i], points[i + 1]]);
  if (near.length < 2) return cross.ang;
  const gap = (z) => pinDistance(near, z) - T.hr - T.wr,
    lean = (z) => gap(z + P.pinAng) - gap(z - P.pinAng);
  let lo = cross.ang - 15,
    hi = cross.ang + 15,
    atLo = lean(lo);
  if (atLo * lean(hi) > 0) return cross.ang;
  for (let k = 0; k < 40; k++) {
    const mid = (lo + hi) / 2,
      now = lean(mid);
    if (now * atLo <= 0) hi = mid;
    else {
      lo = mid;
      atLo = now;
    }
  }
  return (lo + hi) / 2;
}
/* the wire within the height of the pins, in the bend plane */
function withinPins(W, A, T) {
  const lo = P.discTop - T.wr,
    hi = P.pinTop + T.wr,
    points = W.p.map(inHead(A)),
    out = [];
  for (let i = 0; i < points.length - 1; i++) {
    const [a, b] = [points[i], points[i + 1]],
      dz = b[2] - a[2];
    let from = 0,
      to = 1;
    if (Math.abs(dz) < 1e-12) {
      if (a[2] < lo || a[2] > hi) continue;
    } else {
      const [one, other] = [(lo - a[2]) / dz, (hi - a[2]) / dz];
      from = Math.max(0, Math.min(one, other));
      to = Math.min(1, Math.max(one, other));
      if (to < from) continue;
    }
    out.push([from, to].map((t) => [0, 1].map((k) => a[k] + (b[k] - a[k]) * t)));
  }
  return out;
}
/* turn the pushing pin toward the wire by whole degrees until it is within `target`, then halve that degree */
function plainTouch(gap, from, side, target) {
  if (gap(from) < target) return from;
  let far = from;
  for (let k = 1; k <= 70; k++) {
    let near = from + side * k;
    if (gap(near) >= target) {
      far = near;
      continue;
    }
    for (let j = 0, halvings = 40; j < halvings; j++) {
      const mid = (near + far) / 2;
      if (gap(mid) >= target) far = mid;
      else {
        near = mid;
        if (halvings === 40) [j, halvings] = [-1, 50]; // 50 more from the first one that is within it
      }
    }
    return far;
  }
  return far;
}
function plainPusher(W, A, side, target, T) {
  const wire = withinPins(W, A, T),
    cross = pusherCross(W, A, T, P),
    from = (cross ?? 0) - side * 70,
    gap = (z) => pinDistance(wire, z) - T.hr - T.wr,
    zp = plainTouch(gap, from, side, target),
    lost = Math.abs(zp - plainTouch(gap, from, side, 0));
  return { zs: zp - side * P.pinAng, lost, zp, reach: cross != null };
}
/* the leg's angle when the pushing pin has turned to phi: whole degrees from a little below it, then 40 halvings */
function plainLeg(z, T, profile, phi0) {
  const phi = phi0 + z,
    gap = (al) =>
      profile.pinR * Math.sin(phi * DEG - al * DEG) -
      T.rn * Math.sin(al * DEG) -
      T.Rc * Math.cos(al * DEG) +
      T.Rc +
      T.hr +
      T.wr;
  if (gap(0) <= 0) return 0;
  let lo = 0;
  for (let al = Math.floor(z - 30); al > 0; al -= 15)
    if (gap(al) > 0) {
      lo = al;
      break;
    }
  let hi = lo + 1;
  while (hi < 180 && gap(hi) > 0) lo = hi++;
  if (gap(hi) > 0) return hi;
  for (let k = 0; k < 40; k++) {
    const mid = (lo + hi) / 2;
    if (gap(mid) > 0) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/* ---------------- the same answers ---------------- */
/* wires as they are between the moves of some plans, also with the head a little to the side */
function wires() {
  const rnd = randomFrom(17),
    coil = Array.from({ length: 13 }, (_, k) => {
      const a = (k * Math.PI) / 4;
      return { x: 40 + 20 * Math.sin(a), y: 20 - 20 * Math.cos(a), z: 1.5 * k, r: 18 };
    }),
    parts = [
      ...loadExamples().map((e, k) => examplePart(S, P, e.n, [1, 2, 4][k % 3])),
      ...randomParts(S, P, 23, 12),
      {
        name: 'Coil',
        material: 'Mild steel',
        wireD: 2,
        pts: [{ x: 0, y: 0, z: 0, r: 18 }, ...coil],
      },
    ],
    out = [];
  for (const part of parts) {
    const R = S.plan(part, P, { optimize: false });
    for (const { end } of R.moves) {
      out.push({ W: end.W, A: end.A, T: R.T });
      if (rnd() < 0.3) out.push({ W: end.W, A: end.A + 40 * (rnd() - 0.5), T: R.T });
    }
  }
  return out;
}
const WIRES = wires();

test('the fork centred on the wire: the same angle as the plain search', () => {
  let found = 0;
  for (const { W, A, T } of WIRES) {
    const z = forkAngle(W, A, T, P);
    assert.equal(z, plainFork(W, A, T));
    if (z !== 0) found++;
  }
  assert.ok(found > 300, `${found} of ${WIRES.length} wires lean to one side`);
});

test('the pin that pushes a curve on: the same angles as the plain search, from both sides', () => {
  let touching = 0;
  for (const { W, A, T } of WIRES)
    for (const side of [1, -1]) {
      const got = pusherAlign(W, A, side, Math.max(0.3, T.gap), T, P);
      assert.deepEqual(got, plainPusher(W, A, side, Math.max(0.3, T.gap), T));
      if (got.reach) touching++;
    }
  assert.ok(touching > 1000, `${touching} times there is wire within reach`);
});

test('the leg angle for a disc angle: the same as the plain search', () => {
  const rnd = randomFrom(29);
  for (const profile of [P, { ...P, pinR: 14, pinAng: 40 }, { ...P, pinR: 60, pinAng: 12 }])
    for (const wireD of [0.5, 1, 2, 3, 5]) {
      const T = S.tooling(profile, wireD, 'Mild steel');
      for (let k = 0; k < 400; k++) {
        const z = k < 40 ? 5 * k - 20 : 200 * rnd() - 20,
          phi0 = k % 4 ? -profile.pinAng : -60 * rnd();
        assert.equal(legAngle(z, T, profile, phi0), plainLeg(z, T, profile, phi0), `disc at ${z}`);
      }
    }
});

test('the leg never turns faster than legLead says', () => {
  /* the check of a whole move counts on it: what the leg can reach in the time that is left */
  for (const profile of [P, { ...P, pinR: 40 }])
    for (const wireD of [0.5, 2, 5]) {
      const T = S.tooling(profile, wireD, 'Mild steel'),
        most = legLead(T, profile),
        first = discFor(0, T, profile);
      let fastest = 0;
      for (let z = first; z < 170; z += 0.25)
        fastest = Math.max(
          fastest,
          (legAngle(z + 0.25, T, profile) - legAngle(z, T, profile)) / 0.25,
        );
      assert.ok(fastest > 1 && fastest <= most, `${fastest} times as fast, not over ${most}`);
      assert.ok(most < 2 * fastest, 'and it is not far off');
    }
  /* pins so near the die that there is no such limit */
  assert.equal(legLead({ hr: 7, wr: 1, rn: 1.5, Rc: 2.5 }, { pinR: 12 }), Infinity);
});

test('a long wire gives back the very same points after it was packed away', () => {
  const T = S.tooling(P, 2, 'Mild steel'),
    rnd = randomFrom(5),
    copy = ({ p, lam }) => structuredClone({ p, lam });
  let along = 0;
  const p = [],
    lam = [];
  for (let i = 0; i < 1500; i++) {
    p.push([along, 30 * rnd(), 30 * rnd()]);
    lam.push(along);
    along += 0.1 + rnd();
  }
  const long = [feedW({ p, lam }, 12.3, P.rn), bentW({ p, lam }, 0.7, 1, 20, T)],
    before = long.map(copy);
  for (const wire of long)
    assert.ok(wire.p.length > 400 && 'packed' in wire, 'a wire this long is kept packed');
  for (let i = 0; i < 200; i++) feedW({ p, lam }, i, P.rn);
  for (const [i, wire] of long.entries()) {
    assert.equal(wire.open, null, 'packed, as many others were used since');
    assert.deepEqual(copy(wire), before[i]);
    assert.equal(wire.p, wire.p, 'and it stays unpacked while it is used');
  }
  const short = feedW({ p: p.slice(0, 50), lam: lam.slice(0, 50) }, 1, P.rn);
  assert.ok(!('packed' in short));
});
