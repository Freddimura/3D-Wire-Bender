/* The step by step simulation (sim-track.js) looks at the few machine shapes that can matter during the next steps. The
   walk over every shape (sim-distance.js) is the reference: at every step both have to give the same numbers, to the last
   bit. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  examplePart,
  loadExamples,
  loadSim,
  oddMachine,
  randomParts,
  smaller,
} = require('./helpers');
const { anyBendMoves } = require('./any-bend');
const { buildModel } = require('../app/sim-model.js');
const Moves = require('../app/sim-moves.js');
const Track = require('../app/sim-track.js');
const { closestPoint, RUN } = require('../app/sim-distance.js');

/* Both work in the same arrays, so the reference runs in a copy of its own. */
const Walk = ownCopy('../app/sim-distance.js');
function ownCopy(file) {
  const key = require.resolve(file),
    known = require.cache[key];
  delete require.cache[key];
  const copy = require(file);
  require.cache[key] = known;
  return copy;
}

const S = loadSim();
const P = S.cleanProfile(null);
const same = (a, b) => Object.is(a, b);

/* Follows a move the way the simulation does. Returns how many steps it took, and what differed. */
function follow(m, ctx) {
  const mask = m.vel.staticMask || 0,
    still = mask ? { mask, ready: false, best: Infinity, shape: -1, seg: -1, t: 0 } : null,
    wrong = [];
  let steps = 0;
  if (m.V < 1e-12) return { steps, wrong };
  Track.start(m, ctx);
  for (let t = 0; ;) {
    Track.step(t);
    const got = { ...RUN, p: closestPoint() };
    Walk.scan(m.at(t), ctx, m.vel, still);
    const ref = { ...Walk.RUN, p: Walk.closestPoint() };
    steps++;
    /* limits after the end of the move don't have to be the same */
    const over = (dt) => t + dt >= 1,
      ok =
        same(got.best, ref.best) &&
        got.shape === ref.shape &&
        (same(got.dt, ref.dt) ||
          (over(got.dt) && over(ref.dt) && got.dt < Infinity === ref.dt < Infinity)) &&
        (got.shape < 0 ||
          /* a feed adds a point to the wire at the die, here from the start on */
          ((got.seg === ref.seg || (t === 0 && m.kind === 'feed')) &&
            [0, 1, 2].every((k) => same(got.p[k], ref.p[k]))));
    if (!ok)
      wrong.push({
        kind: m.kind,
        t,
        got: [got.best, got.shape, got.seg, got.dt],
        ref: [ref.best, ref.shape, ref.seg, ref.dt],
      });
    if (t >= 1) break;
    t = Math.min(1, t + Math.max(ref.dt < Infinity ? ref.dt : 1 / m.V, 1e-6));
  }
  return { steps, wrong };
}
/* every move of the plans of these parts; returns the number of steps */
function followPlans(parts, { quick = false, profile = P } = {}) {
  let steps = 0;
  for (const part of parts) {
    const R = S.plan(part, profile, { optimize: false, quick }),
      ctx = { P: profile, T: R.T, M: R.M, quick };
    for (const m of R.moves) {
      const f = follow(m, ctx);
      steps += f.steps;
      assert.deepEqual(f.wrong, [], `${part.name}, ${m.kind}`);
    }
  }
  return steps;
}

test('every step of the examples is the same as with the walk over every shape', () => {
  const parts = loadExamples().map((e) => examplePart(S, P, e.n));
  assert.ok(followPlans(parts) > 1500);
  assert.ok(followPlans(parts, { quick: true }) > 500);
});

test('the same for random parts and wires, with the moves that hit the machine', () => {
  assert.ok(followPlans(randomParts(S, P, 7, 10)) > 1500);
  assert.ok(followPlans(randomParts(S, P, 11, 14), { quick: true }) > 500);
});

test('the same for a coil, whose wire has many short segments', () => {
  const pts = Array.from({ length: 16 }, (_, k) => {
    const a = (k * Math.PI) / 4;
    return { x: 20 * Math.sin(a), y: 20 - 20 * Math.cos(a), z: 1.5 * k, r: 18 };
  });
  assert.ok(followPlans([{ name: 'Coil', material: 'Mild steel', wireD: 2, pts }]) > 400);
});

test('the same for parts whose bends overlap: the wire goes back into the nozzle', () => {
  const parts = randomParts(S, P, 36, 8).map((part) => smaller(part, 0.2));
  assert.ok(followPlans(parts) > 1500);
});

test('the same beside short legs, where the pins count while they bend the wire', () => {
  let steps = 0;
  for (const { name, m, ctx } of anyBendMoves(S, 300)) {
    const f = follow(m, ctx);
    steps += f.steps;
    assert.deepEqual(f.wrong, [], name);
  }
  assert.ok(steps > 3000, `${steps} steps`);
});

test('the same on made-up machines with parts right beside the wire', () => {
  /* on the first three the arc round the die was once looked at too briefly */
  for (const seed of [57, 85, 146, 2, 20]) {
    const { P: profile, parts } = oddMachine(S, seed);
    assert.ok(followPlans(parts, { profile, quick: seed % 2 === 0 }) > 500);
  }
});

/* a machine with this one part, and wire through these corners (x, y, z) from the die on */
function setup(shape, corners) {
  const own = { ...P, model: [shape] },
    T = S.tooling(own, 2, 'Mild steel'),
    ctx = { P: own, T, M: buildModel(own, T), quick: false },
    p = [[-T.rn, 0, 0], ...corners],
    lam = [0];
  for (let i = 1; i < p.length; i++)
    lam.push(lam[i - 1] + Math.hypot(...p[i].map((v, k) => v - p[i - 1][k])));
  return { ctx, start: { X: 0, Y: 0, Z: 0, A: 0, W: { p, lam }, arcEnd: null, forkLen: 0 } };
}

test('the same for a rod that lies flat on the disc, whose far end moves much more than the rest', () => {
  const rod = { n: 'Rod', g: 'disc', t: 'cyl', ax: 0, c: [-5, -5], r: 2, lo: -20, hi: 85 },
    { ctx, start } = setup(rod, [
      [30, 0, 0],
      [30, -5, -10],
      [50, -5, -10],
    ]);
  for (const [from, to] of [
    [P.lift, 0],
    [0, P.lift],
  ]) {
    const { steps, wrong } = follow(Moves.mvLift({ ...start, Y: from }, to, ctx), ctx);
    assert.ok(steps > 10);
    assert.deepEqual(wrong, []);
  }
});

test('of two wire segments that touch a part, the first one is named, also when it only just does', () => {
  const block = {
    n: 'Block',
    g: 'fixed',
    t: 'box',
    min: [-900, -900, -900],
    max: [-800, -800, -800],
  };
  /* the wire comes back to the bushing (radius 3 mm), has a corner there and goes on into it */
  for (const y of [3, 3.0000000000000004, 3.000000000000002]) {
    const { ctx, start } = setup(block, [
      [60, 0, 0],
      [60, 80, 0],
      [-4, 80, 0],
      [-4, y, 0],
      [-4, -20, 0],
    ]);
    assert.deepEqual(follow(Moves.mvDisc(start, 30, ctx), ctx).wrong, [], `corner at ${y}`);
  }
});

test('of two shapes whose boxes are just as far, the walk may look at the second one only by rounding', () => {
  /* The box around the rod and the block are both 2 mm and 1 mm from the wire. Squared again, that distance is a little
     over 5, so the walk goes on to the rod, which is just outside the margin and only allows a short step. */
  const model = [
      { t: 'box', min: [100, 102, 1], max: [150, 120, 20] },
      { t: 'cyl', ax: 0, c: [102.25, 1.25], r: 0.25, lo: 160, hi: 200 },
    ].map((q) => ({ n: 'Holder', part: 'Holder', g: 'fixed', ...q })),
    near = { ...P, model, margin: 1.25 },
    T = S.tooling(near, 2, 'Mild steel'),
    ctx = { P: near, T, M: buildModel(near, T), quick: false },
    p = [
      [-T.rn, 0, 0],
      [400, 0, 0],
      [400, 100, 0],
      [0, 100, 0],
    ],
    W = { p, lam: [-T.rn, 400, 500, 900] },
    start = { X: 0, Y: 0, Z: 0, A: 0, W, arcEnd: null, forkLen: 0 };
  const { steps, wrong } = follow(Moves.mvFeed(start, 5, ctx), ctx);
  assert.deepEqual(wrong, []);
  assert.equal(steps, 51, 'the rod allows 0.1 mm at a time');
});

test('what the quick way can not follow is left to the walk', () => {
  const part = examplePart(S, P, 'Cable hook'),
    R = S.plan(part, P, { optimize: false }),
    ctx = { P, T: R.T, M: R.M, quick: false };
  /* a feed so short that the wire's points stay as they are */
  for (const { end } of R.moves)
    assert.deepEqual(follow(Moves.mvFeed(end, end.X + 5e-6, ctx), ctx).wrong, []);
  /* two bends that overlap: the wire is not straight where it meets the die */
  const tight = [
    [0, 0, 0],
    [60, 0, 0],
    [60, 4, 0],
    [120, 4, 0],
  ].map(([x, y, z]) => ({ x, y, z, r: R.T.Rc }));
  assert.ok(followPlans([{ ...part, name: 'Tight', pts: tight }]) > 10);
  /* a wire with more corners than there is room for, closest to the machine near its end, and one with as many points as
     the walk takes */
  const start = R.moves[0].end,
    zigzag = (n, step, high) => ({
      p: Array.from({ length: n }, (_, k) =>
        k < 2 ? [k ? 400 : -R.T.rn, 0, 0] : [30 + (n - k) * step, 30 + (k % 2) * high, 0],
      ),
      lam: Array.from({ length: n }, (_, k) => 400 * k),
    });
  for (const [W, deg] of [
    [zigzag(9000, 0.05, 40), 3],
    [zigzag(65536, 0.01, 0), 0.01],
  ]) {
    const { steps, wrong } = follow(Moves.mvRot({ ...start, W }, start.A + deg, ctx), ctx);
    assert.ok(steps > 1);
    assert.deepEqual(wrong, []);
  }
  /* the feed adds a point to a wire that is not straight at the die: one too many */
  const full = zigzag(65536, 0.01, 0);
  full.p[1] = [1, 1, 0];
  Track.start(Moves.mvFeed({ ...start, W: full }, start.X + 1, ctx), ctx);
  Track.step(0);
  assert.throws(() => Track.step(1), /65537 points; the collision check takes 65536/);
});
