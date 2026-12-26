/* A bend beside a short leg of any wire, for the tests of sim-beside.js and of the collision checks: one to three bends of
   up to 160° to any side, with short straights between them, so the wire comes back to the pins from everywhere. The same
   one for the same number. */
'use strict';
const { randomFrom } = require('./helpers');
const { besideLeg } = require('../app/sim-beside.js');
const { bentW, discFor, feedW, forkReach } = require('../app/sim-kinematics.js');
const { buildModel } = require('../app/sim-model.js');
const { mvBend, mvLift } = require('../app/sim-moves.js');

const DEG = Math.PI / 180;
/* the pins and the nozzle's edge that go with bend 0, 1, 2 … and so on */
const SETTINGS = [{}, { pinAng: 25 }, { pinAng: 15 }, { rnAuto: false, rn: 4 }, { pinTop: 4 }];

/* the straight a bend needs for the pushing pin (reachErrors in sim-plan.js) */
function shortest(full, T) {
  const al = [0, 1, 2, 3, 4, 5, 6, 7, 8].map((k) => (k / 8) * full * DEG);
  return Math.max(
    ...al.map((a) => T.pinX + 1 - T.Rc * Math.sin(a) + T.rn * Math.cos(a) + T.Rc * a),
  );
}
/* the room between the other pin and a leg bent by this angle, however long it is (mm) */
function between(angle, T, P) {
  const off = T.rn * Math.sin(angle * DEG) + T.Rc * (Math.cos(angle * DEG) - 1),
    push = Math.asin((off - T.hr - T.wr) / P.pinR);
  return P.pinR * Math.sin(push + 2 * P.pinAng * DEG) - off - T.hr - T.wr;
}

/* {name, W: the wire before the bend, bend, T, P, got: what sim-beside.js says}, or null: it can't be made like that */
function anyBend(S, number) {
  const P = S.cleanProfile(SETTINGS[number % SETTINGS.length]),
    rnd = randomFrom(7919 * number + 11),
    pick = (list) => list[Math.floor(rnd() * list.length)],
    side = () => (rnd() < 0.5 ? 1 : -1),
    headAt = () => pick([0, 0, 180, 90, 360 * rnd()]),
    T = S.tooling(P, pick([0.5, 1, 1.5, 2, 3, 4, 5]), pick(['Mild steel', 'Copper'])),
    theta = 3 + 150 * rnd() * (rnd() < 0.5 ? rnd() : 1),
    full = 1.02 * theta + 1,
    zlong = discFor(full, T, P),
    shift = zlong > T.direct || rnd() < 0.3,
    before = 1 + Math.floor(3 * rnd()),
    start = 40 + 60 * rnd();
  if (zlong > T.shift || (!shift && between(full, T, P) < 0)) return null;
  let W = { p: [-T.rn, start - T.rn].map((x) => [x, 0, 0]), lam: [0, start] };
  for (let k = 1; k <= before; k++) {
    W = bentW(W, (10 + 150 * rnd()) * DEG, side(), headAt(), T);
    const more = rnd() * rnd();
    W = feedW(W, k < before ? 3 * T.Rc + 40 * more : shortest(full, T) + 30 * more, T.rn);
  }
  const A = headAt(),
    corr = rnd() < 0.3 ? 5 * rnd() - 2 : 0,
    bend = { A, rise: A, s: side(), shift, theta, full, corr };
  return { name: `bend ${number}`, W, bend, T, P, got: besideLeg(W, bend, T, P) };
}

/* a machine with hardly more than its disc and pins */
const BARE = [{ n: 'Post', g: 'fixed', t: 'cyl', ax: 2, c: [-400, 0], r: 5, lo: -5, hi: 5 }];
/* such a bend as moves of the machine: the bend and its release, with what the collision checks need to know */
function movesOf({ name, W, bend, T, P, got: beside }) {
  const { A, s, shift, theta, full } = bend,
    { ahead, zcmd, lost } = beside,
    Z = s * (ahead - (shift ? 2 * P.pinAng : 0)),
    start = { X: 0, Y: P.lift, Z, A, W, arcEnd: null, forkLen: forkReach(W, A, T, P) },
    ctx = { P, T, M: buildModel(P, T), quick: false };
  return mvBend(start, { s, zcmd, theta, sb: full - theta, lost, beside }, ctx).map((m) => ({
    name: `${name}, ${m.kind}`,
    m,
    ctx,
  }));
}
/* the pins go down after the release; the wire is fed along with them as far as they need, or less, or not at all */
function pinsDown({ name, m: { end }, ctx }, most) {
  return { name: `${name}, pins down`, m: mvLift(end, 0, ctx, end.X + most), ctx };
}
/* The moves of the first so many that are different from a bend with a long leg: one on the built-in machine, the next on
   the bare one, where nothing but the pins comes close. */
const anyBendMoves = (S, count) =>
  Array.from({ length: count }, (_, number) => anyBend(S, number))
    .filter((one) => one?.got)
    .flatMap((one, k) => {
      const [bend, release] = movesOf(k % 2 ? { ...one, P: { ...one.P, model: BARE } } : one);
      return [bend, release, pinsDown(release, [9, 1, 9, 0][k % 4])];
    });
module.exports = { BARE, anyBend, anyBendMoves, movesOf };
