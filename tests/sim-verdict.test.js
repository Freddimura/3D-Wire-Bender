/* The short answer (opt.verdict): safe ranges and Where next only ask whether a part bends without a hit or an error,
   for hundreds of parts at a time. It must be the answer the full check gives. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { examplePart, loadExamples, loadSim, randomParts, smaller } = require('./helpers');

const S = loadSim();
const PLAIN = S.cleanProfile(null);

const answer = (plan) => (plan.coll ? 'hit' : plan.errors.length ? 'error' : 'clear');

/* both answers for a part, asked the way safe ranges do (quick) or not */
function sameAnswer(part, profile, quick, seen = {}) {
  const P = S.cleanProfile(profile),
    opt = { stopAtHit: true, quick },
    full = S.plan(part, P, opt),
    short = S.plan(part, P, { ...opt, verdict: true }),
    name = `${part.name}, ${JSON.stringify(profile)}, quick ${quick}`;
  assert.equal(answer(short), answer(full), name);
  assert.equal(short.ok, full.ok, `${name}: ok`);
  seen[answer(full)] = (seen[answer(full)] || 0) + 1;
  return answer(full);
}

test('the examples: the short answer is the one of the full check', () => {
  for (const { n } of loadExamples())
    for (const wireD of [1, 2, 4])
      for (const quick of [true, false]) sameAnswer(examplePart(S, PLAIN, n, wireD), {}, quick);
});

/* large parts come close to the frame and the table, and then the plan turns the head at the start */
const MACHINES = [
  {},
  { margin: 15 },
  { simpleModel: true, margin: 5 },
  { margin: 5, zMax: 100, zMin: -100 },
  { margin: 15, rotLimit: 85 },
];

test('the same for random parts, small and large, also with other limits and another machine model', () => {
  const seen = {};
  let k = 0;
  for (const seed of [2, 20])
    for (const part of randomParts(S, PLAIN, seed, 12))
      for (const factor of [0.5, 1, 2.5])
        sameAnswer(smaller(part, factor), MACHINES[k % MACHINES.length], k++ % 3 !== 0, seen);
  assert.ok(seen.clear > 10 && seen.hit > 10 && seen.error > 3, JSON.stringify(seen));
});

test('a plan with the head turned at the start counts, even when that brings an error', () => {
  /* the first plan comes close to the frame; turned by 90° nothing does, because no head angle within ±80° is left */
  const part = smaller(randomParts(S, PLAIN, 2, 4)[3], 2.5);
  assert.equal(sameAnswer(part, { rotLimit: 80, margin: 15 }, true), 'error');
  assert.equal(sameAnswer(part, { rotLimit: 180, margin: 15 }, true), 'clear');
});
