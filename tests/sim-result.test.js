/* A move's result (sim-result.js) is worked out only as far as something asks for it. Whatever is asked, and in whatever
   order, the answers are the ones of the simulated move. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { APP, examplePart, loadSim, randomFrom, randomParts, smaller } = require('./helpers');
const { anyBend, anyBendMoves, movesOf } = require('./any-bend');
const { mvFeed } = require('../app/sim-moves.js');
const { forget, simMove, simulate, traceOf } = require('../app/sim-result.js');

const S = loadSim();
const P = S.cleanProfile(null);
const MODEL = JSON.parse(fs.readFileSync(path.join(APP, 'machine', 'wb5.json'), 'utf8')).model;

/* large parts come close to the frame, small ones have bends that overlap */
const PARTS = [
  examplePart(S, P, 'Stirrup'),
  examplePart(S, P, 'Cable hook', 4),
  ...randomParts(S, P, 7, 4),
  ...randomParts(S, P, 56, 4).map((part) => smaller(part, 3)),
  ...randomParts(S, P, 11, 3).map((part) => smaller(part, 0.4)),
];
/* every move of these parts' plans, with the settings of its plan; and bends beside short legs, where the pins count */
const MOVES = PARTS.flatMap((part, k) => {
  const quick = k % 2 === 1,
    R = S.plan(part, P, { optimize: false, quick }),
    ctx = { P, T: R.T, M: R.M, quick };
  return R.moves.map((m) => ({ m, name: `${part.name}, ${m.kind}`, ctx }));
}).concat(anyBendMoves(S, 100));
const contextOf = ({ ctx }, more = {}) => ({ ...ctx, ...more });

/* the questions the planner and the page ask, and their answer from the simulated move (r) */
function questionsFor(r, wr) {
  const near = (mm) => (!!r.capped || r.min < mm) && !!r.prim && r.prim.g === 'fixed',
    levels = [-0.5 * wr, 0, P.margin, 3 * P.margin, 12, 40],
    around = Number.isFinite(r.min) ? [r.min, r.min + 1e-9, r.min - 1e-9] : [];
  return [
    ['hit', (x) => x.hit, r.hit],
    ['partial', (x) => !!x.partial, !!r.partial],
    ['capped', (x) => !!x.capped, !!r.capped],
    ...[...levels, ...around].map((mm) => [`clears ${mm}`, (x) => x.clears(mm), r.min >= mm]),
    ...[P.margin, 12].map((mm) => [`near a fixed part ${mm}`, (x) => x.nearFixed(mm), near(mm)]),
    ['min', (x) => x.min, r.min],
    ['part', (x) => x.prim, r.prim],
    ['when', (x) => x.t, r.t],
    ['where', (x) => x.p, r.p],
    ['steps', (x) => x.n, r.n],
    ['samples', (x) => x.samples, r.samples],
  ];
}
function shuffled(list, rnd) {
  const out = list.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

test('whatever is asked about a move, in any order, the answer is the one of the simulation', () => {
  const rnd = randomFrom(5),
    seen = { clear: 0, hit: 0 };
  for (const entry of MOVES) {
    const { m, name } = entry;
    for (const stop of [false, true]) {
      const ref = simulate(m, contextOf(entry), stop ? 'hit' : 'end'),
        questions = questionsFor(ref, entry.ctx.T.wr);
      seen[ref.hit ? 'hit' : 'clear']++;
      for (let round = 0; round < 3; round++) {
        const r = simMove(m, contextOf(entry), stop),
          asked = [];
        for (const [what, ask, answer] of shuffled(questions, rnd)) {
          asked.push(what);
          assert.deepEqual(ask(r), answer, `${name}, stop ${stop}: ${asked.join(', ')}`);
        }
      }
    }
  }
  assert.ok(seen.clear > 500 && seen.hit > 50, JSON.stringify(seen));
});

test('a move that stops at its first hit and one that goes on share what is known, not their answers', () => {
  const rnd = randomFrom(9);
  MOVES.forEach((entry, k) => {
    const { m, name } = entry,
      ctx = contextOf(entry, { mkey: `shared ${k}` }),
      both = [false, true].map((stop) => ({
        r: simMove(m, ctx, stop),
        questions: questionsFor(simulate(m, ctx, stop ? 'hit' : 'end'), ctx.T.wr),
      }));
    assert.equal(both[0].r.core, both[1].r.core, 'one and the same move');
    const all = both.flatMap(({ r, questions }) => questions.map((q) => [r, ...q]));
    for (const [r, what, ask, answer] of shuffled(all, rnd))
      assert.deepEqual(ask(r), answer, `${name}, stop ${r.stop}: ${what}`);
  });
});

test('a recorded result answers what was asked while it was recorded', () => {
  const rnd = randomFrom(3);
  for (const entry of MOVES)
    for (const stop of [false, true]) {
      const rec = [],
        r = simMove(entry.m, contextOf(entry, { rec }), stop),
        ref = simulate(entry.m, contextOf(entry), stop ? 'hit' : 'end'),
        /* a plan asks for a few things, and for the steps only when it keeps the move */
        asked = shuffled(questionsFor(ref, entry.ctx.T.wr).slice(0, -4), rnd).slice(
          0,
          1 + 3 * rnd(),
        );
      for (const [, ask] of asked) ask(r);
      const replay = JSON.parse(JSON.stringify(traceOf(rec))),
        again = simMove(entry.m, contextOf(entry, { replay, ri: 0 }), stop);
      for (const [what, ask, answer] of asked) {
        if (what === 'where') continue; // recorded with 4 digits
        assert.deepEqual(ask(again), answer, `${entry.name}, stop ${stop}: ${what}`);
      }
    }
});

test('the same move is checked once; one that differs in the last digit is another move', () => {
  const {
      m,
      ctx: { T, M },
    } = MOVES.find((x) => x.m.kind === 'feed'),
    ctx = { P, T, M, mkey: 'feeds' },
    coreFor = (X, c = ctx) => simMove(mvFeed(m.start, X, c), c).core,
    X = m.end.X,
    next = X + X * Number.EPSILON;
  assert.notEqual(X, next);
  assert.equal(coreFor(X), coreFor(X));
  assert.notEqual(coreFor(X), coreFor(next));
  assert.notEqual(coreFor(X), coreFor(X, { ...ctx, own: null, mkey: 'other settings' }));
  const before = coreFor(X);
  forget();
  assert.notEqual(coreFor(X), before);
});

/* what a plan says, down to the last digit */
const fingerprint = (R) =>
  JSON.stringify([
    S.summarize(R),
    R.bends,
    R.moves.map(({ kind, from, to, res: { min, t, p, n, samples } }) => [
      ...[kind, from, to, min, t, p, n],
      samples,
    ]),
  ]);

test('a bend whose pins count, or whose release ends elsewhere, is another move', () => {
  const one = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((k) => anyBend(S, k)).find((b) => b?.got),
    coresWith = (more) =>
      movesOf({ ...one, got: { ...one.got, ...more } }).map(
        ({ m, ctx }) => simMove(m, { ...ctx, mkey: 'bends' }).core,
      ),
    usual = coresWith({}),
    isUsual = (core, k) => core === usual[k];
  assert.ok(coresWith({}).every(isUsual));
  assert.ok(!coresWith({ pins: !one.got.pins }).some(isUsual));
  assert.ok(!coresWith({ back: one.got.back + 1 }).some(isUsual));
});

test('two plans worked on in turns are the same as one after the other', () => {
  /* the page plans in steps when there are no workers, so two plans can be under way at once */
  const jobs = [
    [examplePart(S, P, 'Handle'), P, { optimize: { ms: 600000, max: 3 } }],
    [randomParts(S, P, 7, 1)[0], S.cleanProfile({ simpleModel: true }), { optimize: false }],
    [examplePart(S, P, 'Cable hook', 1), P, { optimize: false, quick: true }],
  ];
  S.setBuiltinModel(MODEL); // empties the caches
  const alone = jobs.map((job) => fingerprint(S.plan(...job)));
  S.setBuiltinModel(MODEL);
  const running = jobs.map((job) => ({ steps: S.planGen(...job), plan: null }));
  while (running.some((x) => !x.plan))
    for (const x of running) {
      if (x.plan) continue;
      const { done, value } = x.steps.next();
      if (done) x.plan = value;
    }
  running.forEach(({ plan }, k) => assert.ok(fingerprint(plan) === alone[k], `plan ${k} changed`));
});

test('after another machine is loaded, moves are checked against that one', () => {
  const part = examplePart(S, P, 'Stirrup'),
    plan = (profile = P) => S.plan(part, profile, { optimize: false }),
    before = plan(),
    /* a block where the wire is in the end */
    { p: wire } = before.moves.at(-1).end.W,
    [min, max] = [-5, 5].map((d) => wire[wire.length >> 1].map((v) => v + d)),
    blocked = [...MODEL, { n: 'Block', g: 'fixed', t: 'box', min, max }];
  let after;
  try {
    S.setBuiltinModel(blocked);
    after = plan();
  } finally {
    S.setBuiltinModel(MODEL);
  }
  assert.notEqual(fingerprint(after), fingerprint(before), 'the block is in the way');
  /* the same machine, new to the planner */
  assert.equal(fingerprint(after), fingerprint(plan(S.cleanProfile({ model: blocked }))));
  assert.equal(fingerprint(plan()), fingerprint(before));
});
