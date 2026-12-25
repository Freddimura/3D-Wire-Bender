'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../app/design-library.js');

const pts = (...xs) => xs.map((x, i) => ({ x, y: i * 10, z: 0, r: 0 }));
const parts = [
  {
    id: 'a',
    name: 'Hook',
    material: 'Steel',
    folder: 'Garden',
    tags: ['s-hook'],
    length: 120,
    updated: 3,
  },
  {
    id: 'b',
    name: 'bracket',
    material: 'Stainless',
    folder: null,
    notes: 'for the shelf',
    length: 80,
    updated: 9,
  },
  { id: 'c', name: 'Clip', material: 'Spring steel', folder: 'Office', length: 40, updated: 1 },
];

test('folders in use, sorted, without the parts that have none', () => {
  assert.deepEqual(L.folders(parts), ['Garden', 'Office']);
});

test('search looks in name, material, tags, folder and notes, ignoring case and spaces around it', () => {
  const ids = (list) => list.map((d) => d.id);
  assert.deepEqual(ids(L.matchParts(parts, '  SHELF ', '')), ['b']);
  assert.deepEqual(ids(L.matchParts(parts, 's-hook', '')), ['a']);
  assert.deepEqual(ids(L.matchParts(parts, 'steel', '')), ['a', 'c']);
  assert.deepEqual(ids(L.matchParts(parts, '', 'Office')), ['c']);
  assert.deepEqual(ids(L.matchParts(parts, '', L.NO_FOLDER)), ['b']);
  assert.deepEqual(ids(L.matchParts(parts, 'steel', 'Garden')), ['a']);
});

test('sorting: newest first by default, or by name, or by length', () => {
  const ids = (by) => L.sortParts(parts.slice(), by).map((d) => d.id);
  assert.deepEqual(ids('recent'), ['b', 'a', 'c']);
  assert.deepEqual(ids('name'), ['b', 'c', 'a']);
  assert.deepEqual(ids('length'), ['c', 'b', 'a']);
});

test('the saved record copies the part and takes its figures from the check', () => {
  const part = {
    name: 'Z',
    material: 'Steel',
    wireD: 2,
    pts: pts(0, 30),
    tags: ['x'],
    params: [{ n: 'a' }],
  };
  const check = {
    dev: 41.23456,
    bends: 1,
    V: [{ L: 10.123456, R: null, A: 90.12345, r: 2 }],
    iss: [{ lvl: 'err' }, { lvl: 'warn' }],
  };
  const rec = L.partRecord(part, check, 77);
  assert.equal(rec.length, 41.235);
  assert.deepEqual(rec.lra, [{ i: 0, L: 10.1235, R: null, A: 90.123, r: 2 }]);
  assert.equal(rec.errors, 1);
  assert.equal(rec.updated, 77);
  assert.equal(rec.folder, null);
  assert.notEqual(rec.pts[0], part.pts[0], 'points are copied');
  assert.notEqual(rec.tags, part.tags, 'tags are copied');
});

test('saving keeps the earlier shape as a version, ten at most', () => {
  assert.deepEqual(L.versionsAfterSave(null, pts(0, 1)), []);
  const old = Array.from({ length: 12 }, (_, t) => ({ t }));
  const prev = { name: 'Z', updated: 5, pts: pts(0, 1), versions: old };
  assert.equal(L.versionsAfterSave(prev, pts(0, 1)).length, 10, 'same shape: no new version');
  assert.equal(L.versionsAfterSave(prev, pts(0, 1))[0].t, 0);
  const changed = L.versionsAfterSave(prev, pts(0, 2));
  assert.equal(changed.length, 10);
  assert.deepEqual([changed[0].t, changed[0].name, changed[1].t], [5, 'Z', 0]);
});

test('part info: trimmed folder, comma-separated tags and notes within their limits', () => {
  assert.deepEqual(L.partInfo('  ', ' , ', '   '), {
    folder: undefined,
    tags: undefined,
    notes: undefined,
  });
  const info = L.partInfo(
    ' ' + 'f'.repeat(50),
    Array.from({ length: 15 }, (_, i) => 't' + i).join(', '),
    ' n ',
  );
  assert.equal(info.folder, 'f'.repeat(40));
  assert.equal(info.tags.length, 12);
  assert.equal(info.notes, ' n ');
  assert.equal(L.partInfo('', 'x'.repeat(30), '').tags[0].length, 24);
});

test('a copy gets a new name and no versions or id', () => {
  const copy = L.copyRecord({ id: 'a', name: 'Hook', versions: [{}] }, 9);
  assert.equal(L.copyRecord({ id: 'a', name: 'Hook' }, 9, 'Kopie').name, 'Hook Kopie');
  assert.deepEqual(copy, { name: 'Hook copy', updated: 9, versions: [] });
});

test('import keeps safe, free ids, skips parts under two points and refuses a file without parts', () => {
  assert.equal(
    L.importRecords({ nope: 1 }, new Set(), () => 'new', 1),
    null,
  );
  let n = 0;
  const newId = () => 'new' + n++;
  const file = {
    parts: [
      { id: 'keep', name: 'A', pts: pts(0, 10) },
      { id: 'taken', name: 'B', pts: pts(0, 10), versions: new Array(12).fill({}) },
      { id: 'bad id!', name: 'C', pts: pts(0, 10), updated: 4 },
      { id: 'short', name: 'D', pts: pts(0) },
    ],
  };
  const out = L.importRecords(file, new Set(['taken']), newId, 99);
  assert.deepEqual(
    out.map((o) => o.id),
    ['keep', 'new0', 'new1'],
  );
  assert.equal(out[1].rec.versions.length, 10);
  assert.deepEqual([out[0].rec.updated, out[2].rec.updated], [99, 4]);
  assert.equal('id' in out[0].rec, false);
  assert.equal(out[0].rec.units, 'mm');
  assert.equal(
    L.importRecords([file.parts[0]], new Set(), newId, 1).length,
    1,
    'a bare list also works',
  );
});

test('a thumbnail is an SVG outline, empty under two points', () => {
  assert.equal(L.thumbnail(pts(0)), '');
  assert.equal(L.thumbnail(undefined), '');
  const svg = L.thumbnail(pts(0, 30));
  assert.match(svg, /^<svg viewBox="-2.4 -22.4 24.8 24.8" aria-hidden="true">/);
  assert.match(svg, /<polyline points="0.0,0.0 17.3,-20.0" /);
});

test('an imported setup keeps the parts that are already here', () => {
  const file = [
    { id: 'same', updated: 5, name: 'Same', pts: pts(0, 50) },
    { id: 'edited', updated: 5, name: 'Older', pts: pts(0, 50) },
    { id: 'new', updated: 5, name: 'New', pts: pts(0, 50) },
    { id: 'broken', name: 'Broken', pts: [{ x: 'a' }] },
  ];
  const taken = L.takenIds(
    [
      { id: 'same', updated: 5 },
      { id: 'edited', updated: 9 },
      { id: 'other', updated: 1 },
    ],
    file,
  );
  let n = 0;
  const records = L.importRecords(file, taken, () => `id${++n}`, 100);
  assert.deepEqual(
    records.map((r) => [r.id, r.rec.name]),
    [
      ['same', 'Same'],
      ['id1', 'Older'],
      ['new', 'New'],
    ],
  );
});

test('a version keeps the corrections, tolerances, family table and closed outline of its shape', () => {
  const own = {
    corr: { 1: 1.5 },
    corrLog: { 1: [{ m: 89, d: 1, t: 1 }] },
    tol: { crit: { 'len:a': true } },
    family: { rows: [{ name: 'Small', v: { W: 20 } }] },
    closed: true,
  };
  const prev = { name: 'Frame', updated: 5, pts: pts(0, 1), ...own };
  const [version] = L.versionsAfterSave(prev, pts(0, 2));
  for (const [key, value] of Object.entries(own)) assert.deepEqual(version[key], value, key);
});

test('a library of any size is imported whole', () => {
  const file = Array.from({ length: 1500 }, (_, i) => ({
    id: `p${i}`,
    name: `Part ${i}`,
    pts: pts(0, i + 1),
  }));
  const out = L.importRecords(file, new Set(), () => 'new', 1);
  assert.equal(out.length, 1500);
  assert.equal(out[1499].rec.name, 'Part 1499');
});
