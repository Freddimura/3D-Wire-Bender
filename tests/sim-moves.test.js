/* How fast the parts of the machine move (sim-moves.js, sim-model.js). The collision check steps by these speeds: a part
   that is faster than they say can go right through the wire between two looks. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { anyBendMoves } = require('./any-bend');
const { farPoints, loadSim, oddMachine, randomFrom } = require('./helpers');
const { discFor, lamMax, liftPose, liftToHead } = require('../app/sim-kinematics.js');
const { buildModel } = require('../app/sim-model.js');
const Moves = require('../app/sim-moves.js');
const { toGroup } = require('../app/sim-distance.js');
const { simulate } = require('../app/sim-result.js');

const S = loadSim();
const P = S.cleanProfile(null);
const DEG = Math.PI / 180;
const ROUNDING = 1e-9; // mm
const machineOf = (profile, quick = false) => {
  const T = S.tooling(profile, 2, 'Mild steel');
  return { P: profile, T, M: buildModel(profile, T), quick };
};
/* wire through these places (x, y, z), from the die on, in the state a move starts in */
function stateWith(corners, { T }, state) {
  const p = [[-T.rn, 0, 0], ...corners],
    lam = [0];
  for (let i = 1; i < p.length; i++)
    lam.push(lam[i - 1] + Math.hypot(...p[i].map((v, k) => v - p[i - 1][k])));
  return { X: 0, Y: 0, Z: 0, A: 0, W: { p, lam }, arcEnd: null, forkLen: 0, ...state };
}

const turned = (x, y, degrees) => {
  const c = Math.cos(degrees * DEG),
    s = Math.sin(degrees * DEG);
  return [x * c - y * s, x * s + y * c];
};
/* a place on a machine part, as the model has it, in the world at a moment of a move */
function inWorld([x, y, z], group, at, profile) {
  if (group === 'fixed') return [x, y, z];
  if (group === 'disc') [x, y] = turned(x, y, at.Z);
  if (group !== 'head') [x, y, z] = liftToHead([x, y, z], liftPose(at.Y, profile));
  return [x, ...turned(y, z, at.A)];
}

const RODS = [
  { ax: 0, c: [5, -12], r: 2, lo: -20, hi: 210 },
  { ax: 1, c: [20, -10], r: 3, lo: -160, hi: 40 },
  { ax: 2, c: [30, 40], r: 4, lo: -60, hi: 5 },
].map((q, k) => ({ n: `Rod ${k + 1}`, g: 'disc', t: 'cyl', ...q }));
const MACHINES = [
  { name: 'the built-in machine', profile: P },
  { name: 'long rods on the bend disc', profile: { ...P, model: RODS } },
  { name: 'the same, lifted straight up', profile: { ...P, model: RODS, liftPivotX: 0 } },
  ...[2, 9, 18, 28, 31].map((seed) => ({
    name: `machine ${seed}`,
    profile: oddMachine(S, seed).P,
  })),
];

test('no part of the machine moves faster than the collision check takes it, in any kind of move', () => {
  const rnd = randomFrom(83),
    between = (lo, hi) => lo + (hi - lo) * rnd();
  for (const { name, profile } of MACHINES) {
    const ctx = machineOf(profile),
      { lift } = profile,
      start = stateWith([[60, 0, 0]], ctx, { Y: between(0, lift), Z: between(-90, 90) }),
      moves = [
        Moves.mvLift({ ...start, Y: 0 }, lift, ctx),
        Moves.mvDisc(start, start.Z + 60, ctx),
        Moves.mvRot(start, 80, ctx),
        Moves.mvMulti(start, { X: 5, Y: lift - start.Y, Z: start.Z - 40, A: -70 }, ctx),
        ...Moves.mvBend(start, { theta: 40, sb: 2, s: 1, zcmd: 50, lost: 8, hold: 50 }, ctx),
      ];
    for (const m of moves)
      for (const q of ctx.M.prims) {
        const most = m.vel.p(q),
          [t0, t1] = [rnd(), rnd()].sort((a, b) => a - b),
          where = `${name}: ${q.n} (${q.g}) in a ${m.kind} move`;
        for (const p of farPoints(q)) {
          const [from, to] = [t0, t1].map((t) => inWorld(p, q.g, m.at(t), profile)),
            back = toGroup(from, q.g, m.at(t0), profile),
            way = Math.hypot(...to.map((v, k) => v - from[k]));
          assert.ok(Math.hypot(...back.map((v, k) => v - p[k])) < 1e-6, `${where}: the frames`);
          assert.ok(way <= most * (t1 - t0) + ROUNDING, `${where} moves ${way} mm`);
          assert.ok(way <= m.V * (t1 - t0) + ROUNDING, `${where} moves more than anything can`);
        }
      }
  }
});

/* the wire at this length from the nozzle */
function wireAt({ W: { p, lam } }, l) {
  let i = 1;
  while (i < p.length - 1 && lam[i] < l) i++;
  const t = (l - lam[i - 1]) / (lam[i] - lam[i - 1]);
  return p[i - 1].map((v, k) => v + (p[i][k] - v) * t);
}
test('no point of the wire moves faster than the collision check takes it, in any kind of move', () => {
  const ctx = machineOf(P),
    start = stateWith([[60, 0, 0], [90, 40, 10], [90, 400, 10]], ctx, { Y: P.lift, Z: -20 }), // prettier-ignore
    step = { theta: 40, sb: 2, s: 1, zcmd: 20, lost: 8, hold: 20 },
    /* with a correction the disc goes on for `more` degrees */
    plain = ([theta, more]) => {
      const zcmd = more + discFor(theta + 2, ctx.T, P);
      return { theta, sb: 2, s: 1, zcmd, lost: 8 };
    },
    moves = [
      Moves.mvFeed(start, 30, ctx),
      Moves.mvRot(start, 80, ctx),
      Moves.mvMulti(start, { X: 5, Y: 0, Z: 0, A: -70 }, ctx),
      ...Moves.mvBend(start, step, ctx),
      ...[
        [20, 5],
        [90, 5],
        [140, 5],
        [60, 30],
      ].flatMap((turn) => Moves.mvBend(start, plain(turn), ctx)),
      ...anyBendMoves(S, 200).map(({ m }) => m),
    ],
    LOOKS = 40;
  for (const m of moves) {
    const long = lamMax(m.start.W),
      arc = (m.start.arcEnd || 0) + 12; // the arc is drawn in chords, others at every moment
    for (let u = 0; u < long - arc; u += (long - arc) / 9)
      for (let k = 0; k < LOOKS; k++) {
        const states = [k, k + 1].map((at) => m.at(at / LOOKS)),
          lengths = states.map(({ W }) => lamMax(W) - u),
          [from, to] = states.map((state, j) => wireAt(state, lengths[j])),
          way = Math.hypot(...to.map((v, j) => v - from[j])),
          out = Math.max(Math.hypot(...from), Math.hypot(...to)),
          most = m.vel.w(Math.max(...lengths), out) / LOOKS;
        assert.ok(way <= most + ROUNDING, `${m.kind}: ${way} mm at ${k / LOOKS}, not ${most}`);
      }
  }
});

test('a rod that lies flat on the disc and sweeps through the wire is a contact, not a clearance of 9 mm', () => {
  const rod = { n: 'Rod', g: 'disc', t: 'cyl', ax: 1, c: [20, -10], r: 2, lo: 0, hi: 200 };
  for (const quick of [false, true])
    for (const [y, z] of [
      [140, 30],
      [160, 50],
    ]) {
      /* the wire goes up beside the die and comes back across the way of the rod's far end */
      const ctx = machineOf({ ...P, model: [rod] }, quick),
        corners = [
          [40, 0, 0],
          [40, 0, 80],
          [40, y, 80],
          [40, y, z],
          [0, y, z],
        ],
        m = Moves.mvRot(stateWith(corners, ctx, { Y: P.lift }), 60, ctx),
        { hit, min, prim } = simulate(m, ctx, 'end');
      assert.ok(hit, `wire at y ${y}, z ${z}${quick ? ', quick check' : ''}: ${min} mm`);
      assert.equal(prim.n, 'Rod');
    }
});
