/* A bend with a short leg (sim-beside.js): the pins come near the wire past it. Where the fork starts, how the wire follows
   the pushing pin and whether a pin runs into the wire are worked out in few and long steps there. Here the pins and the
   wire are laid out in points close to each other, and the disc turns in small steps. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { examplePart, loadExamples, loadSim, randomFrom, shortLegs } = require('./helpers');
const { BARE, anyBend, movesOf } = require('./any-bend');
const { besideLeg, legAlong } = require('../app/sim-beside.js');
const { bentW, discFor, forkOn, legAngle } = require('../app/sim-kinematics.js');
const { simulate } = require('../app/sim-result.js');

const S = loadSim();
const DEG = Math.PI / 180;
const ALONG = 0.05; // mm between two points of the wire
const TURN = 1; // deg of the disc between two looks
const NEAR = 0.01; // mm: as near as these points can tell
const PASSING = 0.02; // mm: the pushing pin off the wire, or in it, while it passes from one piece of it to the next

/* ---------------- the plain way ---------------- */
/* how far a pin (at this angle on the disc, seen from the bend) is from the wire past the nozzle, at least; where the
   wire's middle is in the pin, that counts as touching it */
function pinGap(wire, { A, s }, angle, T, P) {
  const cx = P.pinR * Math.cos(angle * DEG),
    cy = s * P.pinR * Math.sin(angle * DEG),
    c = Math.cos(A * DEG),
    sn = Math.sin(A * DEG),
    seen = wire.p.map(([x, y, z]) => [x - cx, y * c + z * sn - cy, z * c - y * sn]);
  let least = Infinity;
  for (let i = 1; i < seen.length; i++) {
    const [a, b] = [seen[i - 1], seen[i]],
      long = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    if (Math.hypot(a[0], a[1]) - long - T.hr - T.wr > least) continue;
    for (let u = Math.max(0, T.rn + 1 - wire.lam[i - 1]); u <= long;) {
      const [x, y, z] = a.map((v, j) => v + ((b[j] - v) * u) / long),
        aside = Math.max(0, Math.hypot(x, y) - T.hr),
        over = Math.max(0, z - P.pinTop, P.discTop - z),
        far = Math.hypot(aside, over) - T.wr;
      least = Math.min(least, far);
      if (u === long) break;
      /* what is this much farther away than the nearest so far can't be nearer within as much wire */
      u = Math.min(long, u + Math.max(ALONG, far - least));
    }
  }
  return least;
}
/* where the pins are with the fork at this angle: the pushing pin, the other one */
const pinsAt = (fork, { shift }, P) => [
  fork - P.pinAng,
  shift ? fork - 3 * P.pinAng : fork + P.pinAng,
];
/* both pins' gaps with the leg bent by al */
function gapsAt(W, bend, fork, al, T, P) {
  const wire = bentW(W, al * DEG, bend.s, bend.A, T);
  return pinsAt(fork, bend, P).map((angle) => pinGap(wire, bend, angle, T, P));
}

/* ---------------- the bends ---------------- */
/* Every bend of these parts, also to the other side and with the other place of the pins where the machine can make it, and
   what sim-beside.js says. Some have a correction: the disc then goes on a little, or stops before. */
function* bends(parts, P) {
  const rnd = randomFrom(41);
  for (const part of parts) {
    const R = S.plan(part, P, { optimize: false }),
      { T } = R,
      moves = R.moves.filter((m) => m.kind === 'bend');
    for (const [i, { theta, sb, A, s, zlong, errors }] of R.bends.entries()) {
      if (errors.length) continue;
      const { W } = moves[i].start;
      for (const shift of zlong > T.direct ? [true] : [false, true])
        for (const side of [s, -s]) {
          const at = side === s ? A : A + 180,
            corr = rnd() < 0.3 ? 5 * rnd() - 2 : 0,
            bend = { A: at, rise: at, s: side, shift, theta, full: theta + sb, corr },
            name = `${part.name}, bend ${i + 1} to side ${side}${shift ? ', pins shifted' : ''}`;
          yield { name, W, bend, T, P, got: besideLeg(W, bend, T, P) };
        }
    }
  }
}
const SETTINGS = [{}, { pinAng: 25 }, { pinAng: 15 }, { rnAuto: false, rn: 4 }, { pinTop: 4 }];
const CASES = SETTINGS.flatMap((settings, k) => {
  const P = S.cleanProfile(settings);
  return [...bends(shortLegs(S, P, 3 + k, 9), P)];
});
/* Bends beside a short leg of any wire, some with what is rare: a pin that gets into the wire only on its way from the start
   (12099), after the last of the bend (5003, 17290) or where the wire can't give way (66732); the other pin at a leg that
   goes ahead of the fork (13658) or at the wire past it (1283, 3255); a pushing pin that slips off that wire and meets it
   again (46913); a leg that would turn too fast (23636). */
const RARE = [471, 687, 825, 1283, 3255, 5003, 12099, 13658, 17290, 23636, 46913, 56487, 66732];
const ANY = [...Array(300).keys(), ...RARE].map((k) => anyBend(S, k)).filter(Boolean);
/* the same with the numbers of a bend with a long leg where nothing is different */
const travel = ({ bend, T, P, got }) =>
  got || {
    ahead: 0,
    zcmd: discFor(bend.full, T, P) + bend.corr,
    back: forkOn(bend.theta, T, P),
    pins: false,
    path: null,
  };

test('a long leg: nothing is different', () => {
  const P = S.cleanProfile(null);
  for (const { n } of loadExamples())
    for (const wireD of [1, 4])
      for (const { name, got } of bends([examplePart(S, P, n, wireD)], P))
        assert.equal(got, null, `${name}, wire ${wireD}`);
});

/* Is this the place for the fork, with the leg bent by al? In the middle, unless the wire past the leg comes nearer to a pin
   there than the leg itself. Then both pins are as far from the wire as each other. After a pin shift the fork is as far
   back as that gap asks for, or where there is most room, as far as steps of a degree can tell. */
function wellPlaced({ W, bend, T, P }, fork, middle, al) {
  const LONG = { p: [W.p[0], [300, 0, 0]], lam: [0, 300 - W.p[0][0]] },
    usual = gapsAt(LONG, bend, middle, al, T, P)[0],
    room = (at) => Math.min(usual, ...gapsAt(W, bend, at, al, T, P)),
    isMiddle = Math.abs(fork - middle) < 1e-9,
    here = room(fork);
  if (isMiddle && here > usual - NEAR) return true;
  if (!isMiddle && room(middle) > usual - 1e-5) return false;
  if (!bend.shift) {
    const [push, other] = gapsAt(W, bend, fork, al, T, P);
    return Math.abs(push - other) < NEAR;
  }
  const steps = Array.from({ length: 16 }, (_, k) => middle - k);
  return here > usual - NEAR
    ? steps.every((at) => at < fork + 0.05 || room(at) < usual) && room(fork + 0.1) < usual - 1e-3
    : steps.every((at) => room(at) < here + NEAR);
}
/* what is wrong with where the fork starts and ends, if anything */
function placesWrong(one) {
  const { ahead, back, pins } = travel(one),
    { bend, T, P } = one;
  if (pins) return '';
  if (!wellPlaced(one, ahead, 0, 0)) return `starts ${ahead}° ahead`;
  const end = ahead + back;
  return wellPlaced(one, end, forkOn(bend.theta, T, P), bend.theta) ? '' : `ends at ${end}°`;
}
test('the fork starts and ends where both pins are clear of the wire', () => {
  for (const one of [...CASES, ...ANY]) assert.equal(placesWrong(one), '', one.name);
  const moved = [...CASES, ...ANY].filter(({ got }) => got?.ahead && !got.pins);
  assert.ok(moved.length > 40, `${moved.length} forks start to one side`);
});

test('pins that come up before the head turns are clear of the wire then too', () => {
  let moved = 0;
  for (const [k, one] of CASES.entries()) {
    const { W, T, P, name, bend } = one,
      there = { ...bend, A: bend.A + [50, -80, 140][k % 3] },
      got = besideLeg(W, { ...bend, rise: there.A }, T, P),
      alone = besideLeg(W, { ...there, rise: there.A }, T, P);
    /* where they come up in the wire, the check of that move tells */
    if (!got?.ahead || got.pins || alone?.pins) continue;
    moved++;
    assert.equal(turnWrong({ ...one, got }), '', name);
    if (!bend.shift) assert.ok(wellPlaced({ ...one, bend: there }, got.ahead, 0, 0), name);
    else
      for (const at of [bend, there]) {
        /* the fork goes no farther back than 15° */
        const least = got.ahead === -15 ? 0 : T.gap - NEAR;
        assert.ok(gapsAt(W, at, got.ahead, 0, T, P)[0] > least, `${name}, head ${at.A}`);
      }
  }
  assert.ok(moved > 20, `${moved} forks start to one side`);
});

/* how far the leg is bent with the fork at this angle */
const legAt = (one, fork) => {
  const { path } = travel(one);
  return path ? legAlong(path, fork) : legAngle(fork, one.T, one.P);
};
/* the turn of the disc in small steps: how far the leg is bent, and both pins' gaps */
function* turn(one) {
  const { W, bend, T, P, got } = one,
    { ahead, zcmd, back } = travel(one),
    steps = (way) => Math.ceil(Math.abs(way) / (got ? TURN : 4 * TURN)),
    look = (releases, fork) => {
      const al = Math.max(releases ? bend.theta : 0, legAt(one, fork));
      return { releases, al, gaps: gapsAt(W, bend, fork, al, T, P) };
    };
  for (let k = 0, n = steps(zcmd); k <= n; k++) yield look(false, ahead + (zcmd * k) / n);
  for (let k = 0, n = steps(back - zcmd); k <= n; k++)
    yield look(true, ahead + zcmd + ((back - zcmd) * k) / n);
}
/* how deep a pin gets into the wire meanwhile (mm, less than 0: that far away) */
const howDeep = (looks) => -Math.min(...looks.flatMap(({ gaps }) => gaps));
/* how much faster than the disc the leg turns, at most */
const fastest = ({ at, al }) =>
  Math.max(...al.slice(1).map((angle, k) => (angle - al[k]) / (at[k + 1] - at[k])));
/* Is the pushing pin off the wire that it bends? It may be while the leg rests: it slipped off a corner of the wire past the
   leg, and turns on to where it meets the wire again. */
const isOff = (push, al, before) =>
  push < -PASSING || (push > PASSING && al - before > 0.25 * TURN);
/* what is wrong with the turn of the disc, if anything */
function turnWrong(one) {
  const { W, bend, T, P, got } = one,
    { ahead, zcmd, pins, path } = travel(one);
  if (pins) return '';
  const looks = [...turn(one)],
    deep = howDeep(looks),
    off = looks.find(
      ({ releases, al, gaps: [push] }, k) =>
        !releases && al > 0 && isOff(push, al, looks[Math.max(0, k - 1)].al),
    );
  if (deep > 0.1) return `a pin gets ${deep} mm into the wire`;
  if (off) return `the pushing pin is ${off.gaps[0]} mm off at ${off.al}°`;
  if (got && Math.abs(gapsAt(W, bend, ahead + got.lost, 0, T, P)[0]) > NEAR)
    return `the pushing pin doesn't touch the wire after ${got.lost}°`;
  /* a correction makes the disc go on, or stop before */
  const al = legAt(one, ahead + zcmd - bend.corr);
  if (Math.abs(al - bend.full) > 1e-9) return `bent to ${al}°, not ${bend.full}°`;
  if (path && !(fastest(path) < path.lead + 1e-9 && path.lead < 5.01))
    return `the leg turns ${fastest(path)} times as fast as the disc, not ${path.lead}`;
  return '';
}
test('the wire follows the pushing pin as far as the bend needs, and a pin that gets into it is told', () => {
  for (const one of [...CASES, ...ANY]) assert.equal(turnWrong(one), '', one.name);
  const seen = [...CASES, ...ANY].filter(({ got }) => got),
    paths = seen.filter(({ got }) => got.path && !got.pins),
    told = seen.filter(({ got }) => got.pins),
    /* a pin that slides along the wire past the leg can't be told from one that gets into it in a few steps */
    needless = told.filter((one) => howDeep([...turn(one)]) < 0.09);
  assert.ok(paths.length > 30 && told.length > 60, `${paths.length} paths, ${told.length} told`);
  assert.ok(needless.length < told.length / 15, `${needless.length} of ${told.length} needless`);
});

/* The collision check of these bends, on a machine with hardly more than its disc and pins. It has pins and a wire of its
   own, which the planner decides by. Up to 0.1 mm it may call clear. */
test('the collision check finds a pin in the wire where there is one, as deep as it is', () => {
  const seen = { into: 0, clear: 0 };
  for (const one of [...CASES, ...ANY]) {
    const { got, name, P, bend } = one;
    if (!got) continue;
    const moments = [...turn(one)],
      moves = movesOf({ ...one, P: { ...P, model: BARE } });
    assert.ok(Math.abs(moves[1].m.end.Z - moves[0].m.start.Z - bend.s * got.back) < 1e-9, name);
    for (const { m, ctx } of moves) {
      const back = m.kind === 'release',
        { min, prim } = simulate(m, ctx, 'end'),
        deep = howDeep(moments.filter(({ releases }) => releases === back)),
        into = got.pins && deep > 0.11,
        said = `${name}, ${m.kind}: ${-min} mm in ${prim.n}, not ${deep}`;
      seen[into ? 'into' : 'clear']++;
      if (prim.pin) assert.ok(-min < deep + 0.05, said);
      if (into) assert.ok(min < 0 && (!prim.pin || -min > deep - 0.05), said);
    }
  }
  assert.ok(seen.into > 60 && seen.clear > 60, JSON.stringify(seen));
});
