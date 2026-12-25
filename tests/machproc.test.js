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

test('a flat part (a surface without a thickness) still gets a box', () => {
  const pos = [0, 0, 5, 40, 0, 5, 40, 30, 5, 0, 30, 5],
    idx = [0, 1, 2, 0, 2, 3];
  const boxes = M.partBoxes(pos, idx, M.bbox(pos), M.volume(pos, idx), 60, {});
  assert.equal(boxes.length, 1);
  assert.deepEqual([boxes[0].min[0], boxes[0].max[0], boxes[0].max[1]], [0, 40, 30]);
});

/* a ramp: half of its box, so it takes many shapes */
function ramp([x, y, z], size) {
  const corners = [
      [0, 0, 0],
      [1, 0, 0],
      [0, 0, 1],
      [0, 1, 0],
      [1, 1, 0],
      [0, 1, 1],
    ],
    pos = corners.flatMap(([a, b, c]) => [x + a * size, y + b * size, z + c * size]),
    idx = [0, 1, 2, 3, 5, 4, 0, 3, 4, 0, 4, 1, 1, 4, 5, 1, 5, 2, 2, 5, 3, 2, 3, 0];
  return { pos, idx, bb: M.bbox(pos), vol: M.volume(pos, idx) };
}
const shapesOf = (parts) => parts.reduce((n, part) => n + part.boxes.length, 0);
/* some box of the part reaches to each side of it */
const isCovered = ({ boxes, bb }) =>
  [0, 1, 2].every(
    (k) =>
      Math.min(...boxes.map((box) => box.min[k])) <= bb.min[k] + 1e-6 &&
      Math.max(...boxes.map((box) => box.max[k])) >= bb.max[k] - 1e-6,
  );

test('a machine of very many parts: small parts far from the wire get coarser shapes, none is left out', () => {
  const part = (at, size) => {
      const solid = ramp(at, size);
      return { ...solid, boxes: M.partBoxes(solid.pos, solid.idx, solid.bb, solid.vol, 60, {}) };
    },
    /* the nozzle's nose: a turned part, whose shapes are cylinders and not made from boxes */
    nose = () => ({
      ...ramp([-40, -20, -20], 40),
      boxes: Array.from({ length: 40 }, (_, i) => ({ r: 5 + i / 4, lo: i - 48, hi: i - 47 })),
    }),
    make = () => [
      nose(),
      part([-900, 0, 0], 300), // large
      ...Array.from({ length: 40 }, (_, i) => part([-400 - 60 * i, 200, 0], 40)),
    ];
  const before = make(),
    parts = make();
  M.thinOut(parts, shapesOf(parts));
  assert.deepEqual(parts, before, 'a machine that is small enough stays as it is');
  for (const { boxes } of before) assert.ok(boxes.length > 5, `${boxes.length} shapes`);
  M.thinOut(parts, 200);
  assert.ok(shapesOf(parts) <= 200, `${shapesOf(before)} → ${shapesOf(parts)} shapes`);
  assert.deepEqual(parts[0].boxes, before[0].boxes, 'the part near the wire keeps its shapes');
  assert.deepEqual(parts[1].boxes, before[1].boxes, 'the large part keeps its shapes');
  assert.ok(parts.slice(1).every(isCovered));
});

test('an imported machine has 12,000 shapes at most, and every part is in it', () => {
  const meshes = Array.from({ length: 2000 }, (_, i) => {
    const { pos, idx } = ramp([-400 - 50 * (i % 40), 200 + 50 * Math.floor(i / 40), 0], 40);
    return {
      name: `Bracket ${i}`,
      attributes: { position: { array: pos } },
      index: { array: idx },
    };
  });
  const { ok, parts } = M.convert({ success: true, root: { children: [] }, meshes });
  assert.ok(ok);
  assert.equal(parts.length, 2000);
  assert.ok(shapesOf(parts) <= 12000, `${shapesOf(parts)} shapes`);
  assert.ok(parts.every(isCovered));
});
