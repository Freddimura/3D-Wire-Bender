/* Golden tests for the CAM planner (app/sim.js): every Design example, planned against the built-in
   machine model, must give the same G-code, collisions, closest approach and cycle time as the
   files in tests/golden/. random-parts.txt does the same, with one line per plan, for random parts, also
   on made-up machines: most of them hit something or have an error. accuracy-and-nesting.txt has the
   predicted accuracy of random parts, and random orders nested on feed rods. A change to sim.js that moves
   these on purpose is fine: regenerate with
       npm run test:golden:update
   and review the diff of tests/golden/ like code (it IS the behaviour change). */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const {
  loadExamples,
  loadSim,
  oddMachine,
  randomFrom,
  randomParts,
  slug,
  roundDeep,
} = require('./helpers');

const UPDATE = process.argv.includes('--update') || process.env.UPDATE_GOLDEN === '1';
const DIR = path.join(__dirname, 'golden'),
  RANDOM_FILE = 'random-parts.txt',
  NUMBERS_FILE = 'accuracy-and-nesting.txt';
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
  return `${JSON.stringify(roundDeep(keep), null, 2)}\n--- G-code ---\n${undated(S.gcode(R)).replace(/\r\n/g, '\n').trimEnd()}\n`;
}
const undated = (gcode) => gcode.replace(/, generated \d{4}-\d\d-\d\d \d\d:\d\d\)/, ')');

/* The random parts: [seed, how many], and the ways they are planned in turn. */
const RANDOM = [
  [59, 12],
  [122, 12],
  [332, 12],
];
const PROFILES = [
  {},
  { margin: 2 },
  { simpleModel: true },
  { rotLimit: 90 },
  { zMax: 110, zMin: -110 },
];
/* Made-up machines, by seed (helpers.js): on these a mistake in the quick check of a whole move changed the plans. */
const MACHINES = [2, 9, 11, 31, 204, 206];
const WAYS = {
  greedy: { optimize: false },
  quick: { optimize: false, quick: true },
  search: { optimize: { ms: 600000, max: 2 } },
  'stop at hit': { stopAtHit: true, quick: true },
};
const hash = (text) => crypto.createHash('sha256').update(text).digest('hex').slice(0, 12);

/* a plan in one line; the last two are hashes: every move's closest approach, and the G-code */
function lineFor(part, P, settings, way) {
  const R = S.plan(part, P, WAYS[way]),
    sum = S.summarize(R),
    least = sum.minC == null ? 'none' : sum.minC.toFixed(4),
    approaches = R.moves.map((m) => (Number.isFinite(m.res.min) ? m.res.min.toFixed(4) : 'none'));
  return [
    `${part.name} (${settings}; ${way})`,
    `${sum.coll} hits, ${sum.warn} close calls, ${sum.errors.length} errors`,
    `closest ${least} mm`,
    `${R.moves.length} moves, ${sum.time.toFixed(3)} s`,
    hash(approaches.join()),
    hash(undated(S.gcode(R))),
  ].join(' | ');
}
function randomLines() {
  const P = S.cleanProfile(null),
    ways = Object.keys(WAYS),
    lines = [];
  for (const [seed, count] of RANDOM)
    randomParts(S, P, seed, count).forEach((part, k) => {
      for (const n of [k, k + 7]) {
        const profile = PROFILES[n % PROFILES.length],
          settings = JSON.stringify(profile).replace(/["{}]/g, '') || 'default';
        lines.push(
          lineFor(part, S.cleanProfile(profile), settings, ways[(n + seed) % ways.length]),
        );
      }
    });
  for (const seed of MACHINES) {
    const machine = oddMachine(S, seed);
    machine.parts.forEach((part, k) =>
      lines.push(lineFor(part, machine.P, `machine ${seed}`, ways[k % ways.length])),
    );
  }
  return lines;
}

/* The predicted accuracy of a part, with these machine errors and tolerances in turn. */
const ERRORS = [
  {},
  { rev: true, tolLen: 0.5, tolAng: 1, crit: { 'len:0': true, 'ang:1': true, ends: true } },
  { sa: 1.3, sr: 0, sf0: 0, sfp: 0.4, scut: 0, slead: 0.1, n: 150 },
];
function accuracyLines() {
  const six = (v) => v.toFixed(6),
    examples = EXAMPLES.map(({ n, p }) => ({
      name: n,
      wireD: 2,
      pts: p.map(([x, y, z]) => ({ x, y, z })),
    }));
  return [...examples, ...randomParts(S, S.cleanProfile(null), 77, 18)].map((part, k) => {
    const { wireD, name } = part,
      a = S.tolPredict(part, { wireD, ...ERRORS[k % ERRORS.length] }),
      shares = Object.entries(a.share).map(([what, share]) => `${what} ${six(share)}`),
      within = { true: ' in', false: ' out', null: '' };
    return [
      `${name} (errors ${k % ERRORS.length})`,
      `far end ${six(a.far)}, worst corner ${six(a.worst)}${a.closed ? ', closed' : ''}`,
      shares.join(', '),
      a.dims
        .map((d) => `${d.label} ${six(d.hw)}${d.crit ? ' critical' : ''}${within[d.ok]}`)
        .join(', '),
    ].join(' | ');
  });
}
/* Random orders on rods of 1, 2, 3 and 6 m: which parts are cut from each rod, one after the other. */
function nestingLines() {
  const rnd = randomFrom(31);
  return Array.from({ length: 24 }, (_, k) => {
    const rodLen = [1000, 2000, 3000, 6000][k % 4],
      items = Array.from({ length: 1 + Math.floor(9 * rnd()) }, (_x, i) => ({
        key: String.fromCharCode(97 + i),
        U: rnd() < 0.3 ? 5 + Math.round(900 * rnd()) : +(5 + 900 * rnd()).toFixed(3),
        threeD: rnd() < 0.3,
        qty: Math.floor(12 * rnd()),
      })),
      { rods, scrap } = S.nestRods(items, { rodLen, loose: k % 3 ? 419 : 0, tail3D: k % 5 === 0 }),
      order = items.map((x) => `${x.qty} ${x.key} of ${x.U}${x.threeD ? ' 3D' : ''}`);
    return [
      `rods of ${rodLen}: ${order.join(', ')}`,
      `scrap ${scrap.toFixed(3)}`,
      rods.map((rod) => rod.parts.join('')).join(' '),
    ].join(' | ');
  });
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

/* the lines of a golden file, one by one */
function sameLines(name, got) {
  const file = path.join(DIR, name);
  if (UPDATE) {
    fs.writeFileSync(file, `${got.join('\n')}\n`);
    return;
  }
  const before = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n').trimEnd().split('\n');
  got.forEach((line, i) => assert.equal(line, before[i]));
  assert.equal(got.length, before.length, 'as many lines as before');
}
test('random parts plan as before, also the ones that hit the machine or have errors', () => {
  sameLines(RANDOM_FILE, randomLines());
});
test('the predicted accuracy and the nesting on rods are as before', () => {
  sameLines(NUMBERS_FILE, [...accuracyLines(), ...nestingLines()]);
});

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
  const want = new Set([RANDOM_FILE, NUMBERS_FILE]);
  for (const ex of EXAMPLES)
    for (const w of WIRES) for (const m of MODES) want.add(`${slug(ex.n)}__${w.key}__${m.key}.txt`);
  const stale = fs.readdirSync(DIR).filter((f) => f.endsWith('.txt') && !want.has(f));
  assert.deepEqual(stale, [], 'stale golden files: delete them or run npm run test:golden:update');
});
