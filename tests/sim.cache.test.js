/* The planner's caches (bends shared between plans of the same part, moves shared within one plan) must never change a
   plan: planning a part gives the same result whatever was planned before it. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { APP, loadExamples, loadSim } = require('./helpers');

const S = loadSim();
const EX = loadExamples();
const MODEL = JSON.parse(fs.readFileSync(path.join(APP, 'machine', 'wb2.json'), 'utf8')).model;
const partOf = (name, P, pts) => {
  const ex = EX.find((e) => e.n === name);
  return {
    name,
    material: 'Mild steel',
    wireD: 2,
    pts: (pts || ex.p).map(([x, y, z]) => ({ x, y, z, r: P.defR })),
  };
};
/* everything a plan says about its bends and moves, and its G-code */
const fingerprint = (R) =>
  JSON.stringify({
    bends: R.bends,
    moves: R.moves.map((m) => [m.kind, m.from, m.to, m.res.min, m.res.n, m.res.samples]),
    sum: S.summarize(R),
  }) + S.gcode(R).replace(/, generated [^)]*\)/, ')');

test('a part plans the same after a longer part that starts the same way was planned', () => {
  const P = S.cleanProfile(null),
    ex = EX.find((e) => e.n === 'Stirrup'),
    part = partOf('Stirrup', P),
    [lx, ly, lz] = ex.p[ex.p.length - 1],
    /* one more bend at the end: the bends before it are the same, the part's bend count is not */
    longer = partOf('Stirrup', P, [...ex.p, [lx, ly + 40, lz]]);
  S.setBuiltinModel(MODEL); // empties the caches
  const cold = fingerprint(S.plan(part, P, { optimize: false }));
  S.setBuiltinModel(MODEL);
  S.plan(longer, P, { optimize: false });
  const warm = fingerprint(S.plan(part, P, { optimize: false }));
  assert.ok(warm === cold, 'the plan changed after a longer part was planned');
});

test('the whole-part search gives the same plan from empty caches and after other plans', () => {
  const P = S.cleanProfile(null),
    opt = { optimize: { ms: 600000, max: 12 } };
  for (const name of ['Handle', 'Cable hook']) {
    S.setBuiltinModel(MODEL);
    const cold = fingerprint(S.plan(partOf(name, P), P, opt));
    S.setBuiltinModel(MODEL);
    for (const other of ['Stirrup', 'U clip', 'Handle', 'Cable hook']) {
      S.plan(partOf(other, P), P, { optimize: false });
      S.plan(partOf(other, P), P, opt);
    }
    const warm = fingerprint(S.plan(partOf(name, P), P, opt));
    assert.ok(warm === cold, `${name}: the searched plan changed after other plans`);
  }
});

test('moves kept from a plan with other settings are not reused', () => {
  const P1 = S.cleanProfile(null),
    P2 = S.cleanProfile({ ...P1, margin: P1.margin + 1.5 }),
    /* a search bounded by count, not time: a time-bounded search tries fewer orders on a slow or busy
       machine (under coverage on CI it did), so two plans could differ without any cache at fault */
    opt = { record: true, optimize: { ms: 600000, max: 12 } };
  S.setBuiltinModel(MODEL);
  const cold = fingerprint(S.plan(partOf('Handle', P2), P2, opt));
  S.setBuiltinModel(MODEL);
  S.plan(partOf('Handle', P1), P1, opt);
  const warm = fingerprint(S.plan(partOf('Handle', P2), P2, opt));
  assert.ok(warm === cold, 'the plan changed after a plan with another margin');
});
