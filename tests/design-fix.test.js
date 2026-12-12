/* Tests for app/design-fix.js: what Design's geometry helper offers to change when a part hits the machine,
   within the part's tolerances, and how it says a change in words. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const D = require('../app/design-core.js');
const F = require('../app/design-fix.js');

const M = D.cleanM({});
/* a Z: lead-in 0–1 (60 mm), straight 1–2 (40 mm), tail 2–3 (40 mm); bends of 90° at points 1 and 2, R 5 */
const part = {
  name: 'z',
  wireD: 2,
  pts: [
    [0, 0, 0],
    [60, 0, 0],
    [60, 40, 0],
    [100, 40, 0],
  ].map(([x, y, z], i) => ({ x, y, z, r: i && i < 3 ? 5 : 0, k: `p${i}` })),
};
const C = D.compute(part, M);
const rows = C.V.map((v) => ({ L: v.L, R: v.R || 0, A: v.A || 0 }));
const ctx = (extra = {}) => ({
  C,
  M,
  pts: part.pts,
  tol: F.toleranceOf(part),
  rows,
  isCritical: () => false,
  ...extra,
});
/* the wire hits the bend disc at bend 2, with the lead-in swinging into it */
const HIT = {
  hit: { pt: 2, dn: 1, prim: 'bend disc', tool: false, kind: 'bend', dev: 10 },
  errors: [],
};
const brief = (dims) => dims.map((d) => `${d.t}${d.i}:${d.why}`);
const ARC = 5 * (Math.PI / 2);

test('tolerances: defaults filled in, a copy that does not change the part', () => {
  const tol = F.toleranceOf({});
  assert.deepEqual(tol, { len: 'free', ang: 2, roll: 0, rad: false, locks: false, crit: {} });
  const own = { tol: { ang: 5, crit: { 'ang:p1': true } } };
  const t2 = F.toleranceOf(own);
  assert.equal(t2.ang, 5);
  assert.equal(t2.len, 'free');
  t2.crit['len:p0-p1'] = true;
  assert.deepEqual(own.tol.crit, { 'ang:p1': true }, 'the part is untouched');
  assert.throws(() => {
    F.TOLERANCE_DEFAULTS.ang = 9;
  }, TypeError);
});

test('dimension keys follow the point ids, so they survive inserted points', () => {
  assert.equal(F.dimensionKey(part.pts, 'len', 1), 'len:p1-p2');
  assert.equal(F.dimensionKey(part.pts, 'ang', 2), 'ang:p2');
  assert.equal(F.dimensionKey(part.pts, 'rad', 1), 'rad:p1');
});

test('segmentAt: the straight under a contact, by distance along the wire', () => {
  assert.equal(F.segmentAt(C, 0, false), 0);
  assert.equal(F.segmentAt(C, 55, false), 0, 'end of the lead-in');
  assert.equal(F.segmentAt(C, 55 + ARC * 0.4, false), 0, 'first half of the arc');
  assert.equal(F.segmentAt(C, 55 + ARC * 0.6, false), 1, 'second half of the arc');
  assert.equal(F.segmentAt(C, 70, false), 1);
  assert.equal(F.segmentAt(C, 500, false), 2, 'past the end: the tail');
  assert.equal(F.segmentAt(C, 0, true), 2, 'bent from the far end: the tail comes first');
});

test('a hit: the straight that hits, the ones between, and the bends that swing it', () => {
  const o = F.findProblem(HIT, ctx());
  assert.equal(o.pb, 2);
  assert.equal(o.seg, 0);
  assert.equal(o.prim, 'bend disc');
  assert.equal(o.rev, false);
  assert.deepEqual(brief(o.dims), ['len0:hit', 'len1:between', 'ang2:bend', 'ang1:bend']);
  const [lead, mid, ang2] = o.dims;
  assert.deepEqual(
    { ...lead, why: undefined },
    { t: 'len', i: 0, why: undefined, v0: 60, lo: 25.05, hi: 96, unit: 'mm' },
    'the lead-in may shrink to the shortest end plus the bend, or grow by 60 %',
  );
  assert.equal(mid.lo, 25.05);
  assert.equal(mid.hi, 64, 'at least 20 mm more');
  assert.deepEqual([ang2.v0, ang2.lo, ang2.hi, ang2.unit], [-90, -92, -88, '°']);
  assert.deepEqual(o.skipped, []);
});

test('critical dimensions are skipped and listed', () => {
  const o = F.findProblem(HIT, ctx({ isCritical: (t, i) => t === 'len' && i === 0 }));
  assert.deepEqual(o.skipped, [{ t: 'len', i: 0 }]);
  assert.deepEqual(brief(o.dims), ['len1:between', 'ang2:bend', 'ang1:bend']);
});

test('tolerances decide what may change: fixed lengths, plane and radius', () => {
  const tol = { ...F.toleranceOf(part), len: 0, ang: 0, roll: 3, rad: true };
  const o = F.findProblem(HIT, ctx({ tol }));
  assert.deepEqual(brief(o.dims), ['roll2:bend', 'rad2:bend', 'roll1:bend', 'rad1:bend']);
  const rad = o.dims.find((d) => d.t === 'rad');
  assert.deepEqual([rad.v0, rad.lo, rad.hi], [5, M.defR, 30]);
  const limited = F.findProblem(HIT, ctx({ tol: { ...F.toleranceOf(part), len: 4 } }));
  assert.equal(limited.dims[0].lo, 56, '±4 mm');
  assert.equal(limited.dims[0].hi, 64);
});

test('an error instead of a hit: the tooling needs more straight before the bend', () => {
  const o = F.findProblem({ errAt: { pt: 2, dn: 0 }, errors: ['Straight too short'] }, ctx());
  assert.equal(o.err, 'Straight too short');
  assert.equal(o.tool, true);
  assert.equal(o.seg, undefined);
  assert.deepEqual(brief(o.dims), ['len1:room', 'ang2:bend']);
});

test('bent from the far end: the straights after the bend', () => {
  const o = F.findProblem({ ...HIT, rev: true, hit: { ...HIT.hit, pt: 1, dev: 10 } }, ctx());
  assert.equal(o.seg, 2);
  assert.deepEqual(brief(o.dims), ['len2:hit', 'len1:between', 'ang1:bend', 'ang2:bend']);
});

test('changes in words', () => {
  const n = C.n;
  assert.equal(F.segmentName(0, n), 'the lead-in (0–1)');
  assert.equal(F.segmentName(1, n), 'straight 1–2');
  assert.equal(F.segmentName(2, n), 'the tail (2–3)');
  assert.equal(F.dimensionName({ t: 'roll', i: 2 }, n), 'the bend plane at point 2');
  assert.equal(F.dimensionName({ t: 'rad', i: 1 }, n), 'the radius at point 1');
  const len = { d: { t: 'len', i: 0, v0: 60 }, v: 52.25 };
  assert.equal(F.changeText(len, n, M), 'Shorten the lead-in (0–1) from 60 to 52.3 mm');
  const ang = { d: { t: 'ang', i: 2, v0: -90 }, v: -88.5 };
  assert.equal(F.changeText(ang, n, M), 'Bend at point 2: 90° → 88.5°');
  const roll = { d: { t: 'roll', i: 1, v0: 0 }, v: 2 };
  assert.equal(F.changeText(roll, n, M), 'Roll the bend plane at point 1 by +2°');
  const rad = { d: { t: 'rad', i: 1, v0: 5 }, v: 12 };
  assert.equal(F.changeText(rad, n, M), 'Bend at point 1: radius R 5 → R 12 (step bent)');
  assert.equal(
    F.fixText({ chs: [len, ang] }, n, M),
    'Shorten the lead-in (0–1) from 60 to 52.3 mm and Bend at point 2: 90° → 88.5°',
  );
  assert.equal(F.fixText({ split: 1 }, n, M), 'Split at straight 1–2 into two parts');
});
