/* The check of a whole move (sim-clear.js, with sim-notice.js) says whether the wire keeps a distance from the machine
   without simulating the move. What it says has to agree with the simulation, and with the exact distance at any moment. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { examplePart, loadExamples, loadSim, oddMachine, randomParts } = require('./helpers');
const { anyBendMoves } = require('./any-bend');
const Clear = require('../app/sim-clear.js');
const { buildModel } = require('../app/sim-model.js');
const { mvBend, mvFeed, mvLift, mvRot } = require('../app/sim-moves.js');
const { distanceAt, simulate } = require('../app/sim-result.js');

const S = loadSim();
const P = S.cleanProfile(null);
const MOMENTS = Array.from({ length: 41 }, (_, k) => k / 40);
const ROUNDING = 1e-7; // mm

/* the moves of these parts' plans, each with the plan's settings and what the simulation finds */
function* moves(parts, quick, profile = P) {
  for (const part of parts) {
    const R = S.plan(part, profile, { optimize: false, quick }),
      ctx = { P: profile, T: R.T, M: R.M, quick };
    for (const m of R.moves) if (m.V > 1e-12) yield { part, m, ctx, full: simulate(m, ctx, 'end') };
  }
}
/* the closest the wire comes, looked at from moment to moment */
const closest = (m, ctx) => Math.min(...MOMENTS.map((t) => distanceAt(m, ctx, t).min));

const nothingTold = () => ({ keeps: 0, closer: 0, noticed: 0, open: 0 });
/* asks about one move and one distance, and counts in `told` whether the check could tell */
function ask(move, mm, told) {
  const { part, m, ctx, full } = move,
    name = `${part.name}, ${m.kind}`,
    r = Clear.keeps(m, ctx, mm),
    hit = { ...Clear.HIT };
  if (r > 0) {
    told.keeps++;
    move.least ??= closest(m, ctx);
    assert.ok(full.min >= mm, `${name}: the simulation finds ${full.min}, not ${mm}`);
    assert.ok(move.least >= mm - ROUNDING, `${name}: ${move.least} at some moment, not ${mm}`);
  } else if (r < 0) {
    told.closer++;
    const at = distanceAt(m, ctx, hit.t).min;
    assert.ok(at < mm + ROUNDING, `${name}: ${at} at the moment it names, not under ${mm}`);
    if (!hit.seen) return;
    told.noticed++;
    assert.ok(full.min < mm, `${name}: the simulation finds ${full.min}, not under ${mm}`);
    if (mm > 0 && Clear.evenCloser(0)) assert.ok(full.min < 0, `${name}: no hit in the simulation`);
  } else told.open++;
}
const distancesFor = ({ T, P: { margin } }) => [-0.5 * T.wr, 0, margin, 4, 15];
/* asks about each move and several distances; returns how often the check could tell, and how often not */
function askAll(parts, quick) {
  const told = nothingTold();
  for (const move of moves(parts, quick))
    for (const mm of distancesFor(move.ctx)) ask(move, mm, told);
  return told;
}
/* the same list in another order */
function shuffled(list, rnd) {
  const out = list.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const k = Math.floor(rnd() * (i + 1));
    [out[i], out[k]] = [out[k], out[i]];
  }
  return out;
}

test('the whole move check agrees with the simulation of the examples, and can nearly always tell', () => {
  for (const quick of [false, true]) {
    const told = askAll(
      loadExamples().map((e) => examplePart(S, P, e.n)),
      quick,
    );
    assert.ok(told.keeps > 200 && told.noticed > 100, JSON.stringify(told));
    assert.ok(told.open < 0.05 * told.keeps, JSON.stringify(told));
  }
});

test('the same for random parts and wires', () => {
  for (const quick of [false, true]) {
    const told = askAll(randomParts(S, P, quick ? 21 : 8, 12), quick);
    assert.ok(told.keeps > 300 && told.noticed > 200, JSON.stringify(told));
  }
});

test('the same beside short legs, where a pin can hit the wire that it bends', () => {
  const told = nothingTold();
  for (const { name, m, ctx } of anyBendMoves(S, 300)) {
    const move = { part: { name }, m, ctx, full: simulate(m, ctx, 'end') };
    for (const mm of distancesFor(ctx)) ask(move, mm, told);
  }
  assert.ok(told.keeps > 60 && told.noticed > 400, JSON.stringify(told));
  assert.ok(told.open < 0.05 * told.noticed, JSON.stringify(told));
});

test('the same on made-up machines with parts right beside the wire, whatever was asked before', () => {
  /* The check remembers what it found for other moves and other wires, so the moves of all parts are mixed. The first five
     machines each showed a mistake in it. */
  for (const seed of [18, 28, 40, 113, 145, 1, 3, 11, 49, 60]) {
    const { P: profile, parts, rnd } = oddMachine(S, seed),
      questions = [...moves(parts, false, profile)].flatMap((move) =>
        distancesFor(move.ctx).map((mm) => [move, mm]),
      ),
      told = nothingTold();
    for (const [move, mm] of shuffled(questions, rnd)) ask(move, mm, told);
    assert.ok(told.keeps + told.noticed > 0.8 * questions.length, JSON.stringify(told));
  }
});

test('what is known of the bend of one wire is not taken for a wire with another radius', () => {
  /* the thicker wire is laid round a larger radius: the end of its leg passes a little farther from the post */
  const model = [{ n: 'Post', g: 'head', t: 'cyl', ax: 2, c: [5, 68], r: 5, lo: -20, hi: 20 }],
    near = { ...P, model };
  function bend(wireD) {
    const T = S.tooling(near, wireD, 'Mild steel'),
      ctx = { P: near, T, M: buildModel(near, T), quick: false },
      p = [
        [-T.rn, 0, 0],
        [60, 0, 0],
      ],
      start = { X: 0, Y: P.lift, Z: 0, A: 0, W: { p, lam: [0, 60 + T.rn] } },
      [m] = mvBend(start, { s: 1, zcmd: 90 + T.lost, theta: 90, sb: 0 }, ctx);
    return { m, ctx, full: simulate(m, ctx, 'end') };
  }
  const thick = bend(2),
    thin = bend(1.25),
    more = thick.ctx.T.wr - thin.ctx.T.wr;
  assert.equal(thick.ctx.M, thin.ctx.M, 'the same tooling set, so the same machine model');
  let kept = 0;
  for (let mm = 1; mm < 4; mm += 0.05) {
    /* the middle of the wire stays as far away in both questions */
    if (Clear.keeps(thick.m, thick.ctx, mm - more) > 0) kept++;
    if (Clear.keeps(thin.m, thin.ctx, mm) > 0)
      assert.ok(thin.full.min >= mm, `the simulation finds ${thin.full.min}, not ${mm}`);
  }
  assert.ok(kept > 10);
});

test('what is known of a wire holds for one machine only', () => {
  const { T, M, moves: list } = S.plan(examplePart(S, P, 'Stirrup'), P, { optimize: false }),
    here = { P, T, M, quick: false },
    told = nothingTold();
  for (const m of list) {
    const [up, down] = S.moveRange(m).Y;
    if (m.kind !== 'lift' && m.kind !== 'disc' && up <= down) continue;
    /* another machine, with a block where the wire is */
    const { p: wire } = m.start.W,
      [min, max] = [-5, 5].map((d) => wire[wire.length >> 1].map((v) => v + d)),
      other = { ...P, model: [{ n: 'Block', g: 'fixed', t: 'box', min, max }] },
      there = { P: other, T, M: buildModel(other, T), quick: false };
    for (const ctx of [here, there])
      ask({ part: { name: 'Stirrup' }, m, ctx, full: simulate(m, ctx, 'end') }, 0, told);
  }
  assert.ok(told.keeps > 5 && told.noticed > 5, JSON.stringify(told));
});

test('between: the wire comes no closer on the way than it is at the ends of the move', () => {
  let yes = 0;
  for (const { part, m, ctx, full } of moves(randomParts(S, P, 5, 12), false)) {
    const start = distanceAt(m, ctx, 0).min,
      ends = Math.min(start, distanceAt(m, ctx, 1).min);
    if (!(ends >= 0)) continue;
    const r = Clear.between(m, ctx, ends);
    if (r > 0) {
      yes++;
      assert.equal(full.min, ends, `${part.name}, ${m.kind}`);
      /* a part that doesn't move against the wire stays as close as it is at the start */
      for (const [t, c] of full.samples) assert.ok(t === 1 || c > ends || start === ends);
    } else if (r < 0) assert.ok(distanceAt(m, ctx, Clear.HIT.t).min < ends + ROUNDING);
  }
  assert.ok(yes > 100, `${yes} moves`);
});

test('groups: only the parts that are asked about count', () => {
  let apart = 0;
  for (const { m, ctx } of moves(randomParts(S, P, 5, 6), false)) {
    const all = Clear.keeps(m, ctx, 8);
    let rest = 1;
    for (const g of [1, 2, 4, 8]) rest = Math.min(rest, Clear.keeps(m, ctx, 8, g));
    if (all > 0) assert.ok(rest > 0);
    if (all < 0 && Clear.keeps(m, ctx, 8, 8) > 0) apart++;
  }
  assert.ok(apart > 5, `${apart} moves come close to a part that moves, but not to a fixed one`);
});

test('where two bends overlap, the length along the wire goes back: that is left to the simulation', () => {
  const { T, M } = S.plan(examplePart(S, P, 'L bracket'), P, { optimize: false }),
    ctx = { P, T, M, quick: false },
    /* wire from the die to x, then a long leg */
    wire = (x) => ({
      p: [
        [-T.rn, 0, 0],
        [x, 0, 0],
        [x + 80, -30, 0],
      ],
      lam: [0, x + T.rn, x + T.rn + Math.hypot(80, 30)],
    }),
    start = (x, Y, forkLen) => ({ X: 0, Y, Z: 0, A: 0, W: wire(x), arcEnd: null, forkLen });
  for (const m of [
    /* the long leg hits a pin, unless it starts between the pins: then it lies beside them */
    mvLift(start(-20, 2, -100), P.lift, ctx),
    mvRot(start(-20, P.lift, -100), 1, ctx),
    mvLift(start(-20, 2, -10), P.lift, ctx),
    mvRot(start(-20, P.lift, -10), 1, ctx),
    /* pulled back that far */
    mvFeed(start(10, P.lift, 0), -30, ctx),
  ]) {
    const full = simulate(m, ctx, 'end');
    for (const mm of [0, P.margin, 4]) {
      const r = Clear.keeps(m, ctx, mm);
      assert.equal(r, 0, `${m.kind}, ${mm} mm: says ${r}, the simulation finds ${full.min}`);
    }
    assert.equal(Clear.between(m, ctx, Math.max(full.min, 0)), 0);
  }
});
