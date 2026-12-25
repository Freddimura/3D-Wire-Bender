'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const I = require('../app/program-insights.js');
const { loadSim } = require('./helpers');

const S = loadSim();

const part = (name, x = 40) => ({
  name,
  material: 'Steel',
  wireD: 2,
  pts: [
    { x: 0, y: 0, z: 0, r: 0 },
    { x, y: 0, z: 0, r: 3 },
    { x, y: 30, z: 0, r: 0 },
  ],
});
const move = (n, min, gen) => ({ res: { prim: { n, g: 1, gen }, min } });
const plan = (moves, over = {}) => ({ moves, coll: 0, warn: 0, errors: [], ...over });

test('stored statistics: damaged or missing ones start empty', () => {
  assert.deepEqual(I.cleanStats(null), { parts: {}, last: null });
  assert.deepEqual(I.cleanStats({ jobs: 12 }), { parts: {}, last: null });
  const ok = { parts: { a: {} }, last: null };
  assert.equal(I.cleanStats(ok), ok);
});

test('the signature changes with the shape, wire and material, not with sub-0.005 mm noise', () => {
  const a = I.partSignature(part('A'));
  assert.equal(
    a,
    I.partSignature({ ...part('B'), pts: part('B').pts.map((q) => ({ ...q, x: q.x + 0.001 })) }),
  );
  assert.notEqual(a, I.partSignature(part('A', 41)));
  assert.notEqual(a, I.partSignature({ ...part('A'), wireD: 3 }));
  assert.match(a, /^[0-9a-z]+$/);
});

test('hits count moves into a machine part and moves closer than the margin', () => {
  const hits = I.hitsOf(
    [move('pin', -1), move('pin', -0.5), move('pin', 1), move('nozzle', 3), move('x', 9), {}],
    5,
  );
  assert.deepEqual(hits, {
    pin: { c: 2, w: 1, g: 1, gen: false },
    nozzle: { c: 0, w: 1, g: 1, gen: false },
  });
});

test('recording keeps the newest parts and skips short parts and missing plans', () => {
  assert.equal(I.recordPart(I.emptyStats(), { pts: [{}, {}] }, plan([]), 5, 1), null);
  assert.equal(I.recordPart(I.emptyStats(), part('A'), null, 5, 1), null);
  let stats = I.emptyStats();
  for (let t = 0; t < I.MAX_PARTS_KEPT + 5; t++)
    stats = I.recordPart(stats, part('P' + t, 10 + t), plan([move('pin', -1)], { coll: 1 }), 5, t);
  const kept = I.recentParts(stats);
  assert.equal(kept.length, I.MAX_PARTS_KEPT);
  assert.equal(kept[0].name, 'P34');
  assert.deepEqual(kept[0].hits, { pin: { c: 1, w: 0, g: 1, gen: false } });
  assert.equal(I.recentParts(stats, 3).length, 3);
});

test('a longer nose moves what lies behind X -20 back; the cone and the tower change only their own parts', () => {
  const base = [
    { t: 'box', n: 'carriage', min: [-60, 0, 0], max: [-30, 1, 1] },
    { t: 'box', n: 'head', min: [-10, 0, 0], max: [5, 1, 1] },
    { t: 'cyl', n: 'BH-02 nozzle holder', ax: 0, lo: -40, hi: -5, c: [0, 0, 0], r: 29 },
    { t: 'cyl', n: 'rod', ax: 0, lo: -50, hi: -25, c: [0, 0, 0], r: 2 },
    { t: 'cyl', n: 'post', ax: 2, lo: 0, hi: 5, c: [-30, 0, 0], r: 3 },
    { t: 'box', n: 'BH-21 tower cover', min: [0, 0, 0], max: [1, 1, 50] },
    { t: 'box', n: 'arm', min: [-45, 0, 0], max: [-20, 1, 1] },
    { t: 'box', n: 'arm', min: [-20, 0, 0], max: [30, 1, 1] },
  ];
  const nose = I.variantModel(base, { id: 'n', label: '', nose: 10, flange: 40, tower: 10 });
  assert.deepEqual(nose[0].min, [-70, 0, 0]);
  assert.deepEqual(nose[1].min, [-10, 0, 0], 'the head stays');
  assert.deepEqual(
    [nose[2].lo, nose[2].hi, nose[2].r],
    [-50, -5, 20],
    'the holder gets longer and slimmer',
  );
  assert.deepEqual([nose[3].lo, nose[3].hi], [-60, -35]);
  assert.deepEqual(nose[4].c, [-40, 0, 0]);
  assert.equal(nose[5].max[2], 40);
  assert.deepEqual(
    [nose[6], nose[7]].map((q) => [q.min[0], q.max[0]]),
    [
      [-55, -30],
      [-30, 30],
    ],
    'no gap between the boxes of a part',
  );
  assert.equal(base[0].min[0], -60, 'the base is not changed');
});

test('which changes are tried, and a part result', () => {
  const ids = (list) => list.map((v) => v.id);
  /* only what changes something on the machine: the v5 has no cone and no tower, the simple model has both */
  const v5 = S.machineShapes(S.cleanProfile(null)),
    simple = S.machineShapes(S.cleanProfile({ simpleModel: true }));
  assert.ok(v5.length > 1000 && simple === S.DEFAULT_MODEL);
  assert.deepEqual(ids(I.variantsToTry(25, v5)), ['now', 'n10', 'n20', 'n30', 'p20']);
  assert.deepEqual(ids(I.variantsToTry(20.2, v5)), ['now', 'n10', 'n20', 'n30']);
  assert.deepEqual(ids(I.variantsToTry(25, simple)), ids(I.VARIANTS));
  const slim = [{ t: 'cyl', n: 'Nozzle holder', ax: 0, c: [0, 0], r: 18, lo: -60, hi: -7 }];
  assert.deepEqual(ids(I.variantsToTry(25, slim)), ['now', 'n10', 'n20', 'n30', 'f32', 'p20']);
  assert.deepEqual(ids(I.variantsToTry(25, [])), ['now', 'p20']);
  assert.equal(I.changesModel({ id: 'p', label: '', pinR: 20 }), false);
  assert.deepEqual(I.partResult(null), { ok: false, hit: null, err: null });
  assert.deepEqual(I.partResult({ coll: 1, errors: [], hit: { prim: 'pin' } }), {
    ok: false,
    hit: 'pin',
    err: null,
  });
  assert.deepEqual(I.partResult({ coll: 0, errors: ['e'] }), { ok: false, hit: null, err: 'e' });
});

test('the run: the best change, its words, and the table rows', () => {
  const last = {
    t: 1,
    n: 3,
    names: { a: 'Hook', b: 'Clip', c: 'Bracket' },
    res: [
      {
        id: 'now',
        label: 'As it is',
        clean: 1,
        parts: { a: { ok: true }, b: { ok: false }, c: { ok: false } },
      },
      {
        id: 'n10',
        label: 'Nose +10',
        clean: 2,
        parts: { a: { ok: false }, b: { ok: true }, c: { ok: true } },
      },
      {
        id: 't10',
        label: 'Tower -10',
        clean: 1,
        parts: { a: { ok: true }, b: { ok: false }, c: { ok: false } },
      },
    ],
  };
  const change = I.bestChange(last.res, 3);
  assert.equal(change.best.id, 'n10');
  assert.equal(change.summary, 'Nose +10: 2 of 3 parts bend without collisions (now 1).');
  const none = I.bestChange([last.res[0], last.res[2]], 3);
  assert.equal(none.best, null);
  assert.equal(none.notice, 'No change beats the machine as it is');
  const rows = I.changeRows(last);
  assert.deepEqual(
    rows.map((r) => [r.id, r.delta, r.best, r.fixed, r.broke]),
    [
      ['now', 0, false, [], 0],
      ['n10', 1, true, ['Clip', 'Bracket'], 1],
      ['t10', 0, false, [], 0],
    ],
  );
});

test('the panel summary: clean parts and the machine parts hit most', () => {
  const parts = [
    {
      hits: { pin: { c: 1, w: 0, gen: false }, nozzle: { c: 0, w: 2, gen: false } },
      coll: 1,
      err: 0,
    },
    { hits: { pin: { c: 0, w: 1, gen: false }, tool: { c: 3, w: 0, gen: true } }, coll: 1, err: 0 },
    { hits: {}, coll: 0, err: 0 },
  ];
  const s = I.hitSummary(parts, (name) => name);
  assert.deepEqual([s.n, s.clean], [3, 1]);
  assert.deepEqual(s.rows, [
    ['pin', { c: 1, w: 1, gen: false }],
    ['tool', { c: 1, w: 0, gen: true }],
    ['nozzle', { c: 0, w: 1, gen: false }],
  ]);
});

test('the panel summary counts shapes of one name once for each part', () => {
  const hits = {
      'fixed / Foot 1 pad': { c: 1, w: 0, gen: false },
      'fixed / HD-02 nose': { c: 2, w: 1, gen: false },
      'head / HD-02 nose': { c: 0, w: 3, gen: false },
    },
    parts = [1, 2].map(() => ({ hits, coll: 1, err: 0 }));
  assert.deepEqual(I.hitSummary(parts, S.partName).rows, [
    ['foot 1 pad', { c: 2, w: 0, gen: false }],
    ['nose', { c: 2, w: 0, gen: false }],
  ]);
});
