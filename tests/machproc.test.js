/* Machine STEP import (app/machproc.js): collision boxes from the voxel fill. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { APP } = require('./helpers');

const M = require(path.join(APP, 'machproc.js'));

/* a closed box as 12 triangles, added to pos/idx */
function addBox(pos, idx, mn, mx) {
  const o = pos.length / 3;
  for (let i = 0; i < 8; i++)
    pos.push(i & 1 ? mx[0] : mn[0], i & 2 ? mx[1] : mn[1], i & 4 ? mx[2] : mn[2]);
  for (const [a, b, c, d] of [
    [0, 2, 3, 1],
    [4, 5, 7, 6],
    [0, 1, 5, 4],
    [2, 6, 7, 3],
    [0, 4, 6, 2],
    [1, 3, 7, 5],
  ])
    idx.push(o + a, o + b, o + c, o + a, o + c, o + d);
}

test('plates thinner than a voxel stay in the collision boxes, whichever axis they are thin along', () => {
  const pos = [],
    idx = [];
  addBox(pos, idx, [0, 0, 0], [20, 20, 20]);
  addBox(pos, idx, [20.3, 0, 0], [20.8, 60, 60]); // thin in X
  addBox(pos, idx, [0, 60.2, 0], [60, 60.6, 60]); // thin in Y
  addBox(pos, idx, [0, 0, 70.15], [60, 60, 70.6]); // thin in Z
  const boxes = M.partBoxes(pos, idx, M.bbox(pos), M.volume(pos, idx), 200, { near: 0 });
  const covered = (p) =>
    boxes.some((b) => [0, 1, 2].every((k) => p[k] >= b.min[k] && p[k] <= b.max[k]));
  assert.ok(covered([10, 10, 10]), 'the block');
  assert.ok(covered([20.5, 40, 40]), 'the plate thin in X');
  assert.ok(covered([40, 60.4, 30]), 'the plate thin in Y');
  assert.ok(covered([40, 30, 70.4]), 'the plate thin in Z');
  assert.ok(!covered([40, 40, 40]), 'the empty space between the plates stays free');
});

test('the wire is left out of an imported machine, and only once', () => {
  const parts = [
    { name: 'Wire 2mm', group: 'fixed' },
    { name: 'Head plate', group: 'head', bb: { min: [0, 0, 0], max: [80, 80, 10] } },
    { name: 'Wire 2mm copy', group: 'ignore' },
    { name: 'Marked', group: 'lift', wire: true },
  ];
  assert.equal(M.markWireParts(parts), 2);
  assert.deepEqual(
    parts.map((p) => [p.group, !!p.wire]),
    [
      ['ignore', true],
      ['head', false],
      ['ignore', false],
      ['ignore', true],
    ],
  );
  assert.equal(M.markWireParts(null), 0);
  assert.deepEqual(Object.keys(M.GROUPS), ['head', 'lift', 'fixed', 'ignore']);
});

test('the machine record counts the parts in use; the mesh cache keeps only what draws them', () => {
  const parts = [
    { id: 1, name: 'A', group: 'head', pos: [0], idx: [0], tris: 4, boxes: [{}] },
    { id: 2, name: 'B', group: 'ignore', pos: [1], idx: [1], tris: 2, boxes: [] },
  ];
  assert.deepEqual(M.machineRecord(parts, { name: 'wb.step', liftDown: 1 }, 7, 99), {
    name: 'wb.step',
    date: 99,
    parts: 1,
    tris: 0,
    boxes: 7,
    liftDown: true,
    source: '',
  });
  const cache = M.meshCache(parts, 10);
  assert.equal(cache.liftOffset, 10);
  assert.deepEqual(Object.keys(cache.parts[0]), ['id', 'name', 'group', 'pos', 'idx', 'tris']);
});

test('a part named by its group goes in that group; other names are guessed', () => {
  assert.equal(M.groupFromName('lift / AR-01 arm'), 'lift');
  assert.equal(M.groupFromName('Head/P05 cover'), 'head');
  assert.equal(M.groupFromName('fixed_cabinet'), 'fixed');
  assert.equal(M.groupFromName('disc / AR-02 disc'), 'disc');
  assert.equal(M.groupFromName('headlamp'), null);
  assert.equal(M.groupFromName('RQ-01 quill'), null);
  /* the disc and pins come from the profile, so a disc part is drawn but never a collision box */
  const parts = [
    { id: 0, name: 'disc / AR-02', group: 'disc', boxes: [{ min: [0, 0, 0], max: [1, 1, 1] }] },
    { id: 1, name: 'lift / AR-01', group: 'lift', boxes: [{ min: [0, 0, 0], max: [1, 1, 1] }] },
  ];
  assert.deepEqual(
    M.toModel(parts).map((q) => q.g),
    ['lift'],
  );
});
