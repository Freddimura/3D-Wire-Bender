/* Golden tests for the CAM planner (app/sim.js): every Design example, planned against the built-in
   machine model, must give the same G-code, collisions, closest approach and cycle time as the
   files in tests/golden/. A change to sim.js that moves these on purpose is fine: regenerate with
       npm run test:golden:update
   and review the diff of tests/golden/ like code (it IS the behaviour change). */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadExamples, loadSim, slug, roundDeep } = require('./helpers');

const UPDATE = process.argv.includes('--update') || process.env.UPDATE_GOLDEN === '1';
const DIR = path.join(__dirname, 'golden');
const S = loadSim();
const EXAMPLES = loadExamples();

/* Wire setups that pick different tooling sets, springback and pin geometry. */
const WIRES = [
  { key: 'd2-mild', wireD: 2, material: 'Mild steel' },
  { key: 'd4-stainless', wireD: 4, material: 'Stainless steel' },
];
/* greedy: the planner's first plan. search: the whole-part search, bounded by count (not time) so it
   gives the same answer on a slow CI runner as on a fast laptop. */
const MODES = [
  { key: 'greedy', opt: { optimize: false } },
  { key: 'search', opt: { optimize: { ms: 600000, max: 12 } } },
];

function render(ex, wire, mode) {
  const P = S.cleanProfile(null);
  const part = {
    name: ex.n,
    material: wire.material,
    wireD: wire.wireD,
    pts: ex.p.map(([x, y, z]) => ({ x, y, z, r: P.defR })),
  };
  const R = S.plan(part, P, mode.opt);
  const sum = S.summarize(R);
  const keep = {
    ok: R.ok,
    coll: sum.coll,
    warn: sum.warn,
    minC: sum.minC,
    minPrim: sum.minPrim,
    time: sum.time,
    rev: sum.rev,
    rho: sum.rho,
    errors: sum.errors,
    bends: sum.bends,
    hit: sum.hit,
  };
  const gcode = S.gcode(R).replace(/, generated \d{4}-\d\d-\d\d \d\d:\d\d\)/, ')');
  return `${JSON.stringify(roundDeep(keep), null, 2)}\n--- G-code ---\n${gcode.replace(/\r\n/g, '\n').trimEnd()}\n`;
}

assert.ok(
  S.MATERIALS[WIRES[0].material] && S.MATERIALS[WIRES[1].material],
  'test materials exist in sim.js',
);
if (UPDATE) fs.mkdirSync(DIR, { recursive: true });

for (const ex of EXAMPLES) {
  for (const wire of WIRES) {
    for (const mode of MODES) {
      const name = `${slug(ex.n)}__${wire.key}__${mode.key}`;
      test(`${ex.n} / ${wire.key} / ${mode.key}`, () => {
        const got = render(ex, wire, mode);
        const file = path.join(DIR, `${name}.txt`);
        if (UPDATE) {
          fs.writeFileSync(file, got);
          return;
        }
        assert.ok(
          fs.existsSync(file),
          `missing golden file ${name}.txt: run npm run test:golden:update`,
        );
        assert.equal(
          got,
          fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n'),
          `${name}: planner output changed`,
        );
      });
    }
  }
}

test('every Design example bends with no collision and no error (they are shown as "Examples that bend well")', () => {
  for (const ex of EXAMPLES)
    for (const wire of WIRES) {
      const got = render(ex, wire, MODES[0]);
      assert.match(got, /"coll": 0,/, `${ex.n} / ${wire.key}: collision`);
      assert.match(got, /"ok": true,/, `${ex.n} / ${wire.key}: plan not ok`);
    }
});

test('planning the same part twice gives the same result (no hidden state or clock dependence)', () => {
  const ex = EXAMPLES.find((e) => e.p.length > 4) || EXAMPLES[0];
  assert.equal(render(ex, WIRES[0], MODES[1]), render(ex, WIRES[0], MODES[1]));
});

test('every golden file belongs to a current example', { skip: UPDATE }, () => {
  const want = new Set();
  for (const ex of EXAMPLES)
    for (const w of WIRES) for (const m of MODES) want.add(`${slug(ex.n)}__${w.key}__${m.key}.txt`);
  const stale = fs.readdirSync(DIR).filter((f) => f.endsWith('.txt') && !want.has(f));
  assert.deepEqual(stale, [], 'stale golden files: delete them or run npm run test:golden:update');
});
