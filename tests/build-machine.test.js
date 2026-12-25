/* tools/build-machine.js: the built-in machine from a STEP of the visible parts (groups from names, packed mesh). */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildMachine } = require('../tools/build-machine.js');
const { turnedMesh } = require('./helpers.js');

/* a closed box as an occt-import-js mesh */
function boxMesh(name, mn, mx) {
  const pos = [],
    idx = [];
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
    idx.push(a, b, c, a, c, d);
  return { name, attributes: { position: { array: pos } }, index: { array: idx } };
}

test('built-in machine: groups from part names, disc and pins drawn only, mesh decodes as the app reads it', () => {
  const res = {
    success: true,
    root: { name: '', meshes: [0, 1, 2, 3], children: [] },
    meshes: [
      boxMesh('lift / AR-01 arm', [-190, -20, -60], [40, 20, -20]),
      boxMesh('disc / AR-02 disc', [-36, -36, -25], [36, 36, -10]),
      boxMesh('disc / pins', [20, -5, -10], [28, 5, 6]),
      boxMesh('fixed / cabinet', [-700, -300, -400], [-200, 300, -100]),
    ],
  };
  const { json, mesh } = buildMachine(res, { name: 'Test machine', version: '5' });
  assert.deepEqual(
    json.parts.map((p) => [p.group, !!p.hide]),
    [
      ['lift', false],
      ['disc', false],
      ['disc', true],
      ['fixed', false],
    ],
  );
  assert.deepEqual([...new Set(json.model.map((q) => q.g))].sort(), ['fixed', 'lift']);
  /* decode the way program.js does: Int16 positions in steps of q, Uint16 or Uint32 indices */
  const u = Buffer.from(mesh, 'base64');
  const b = u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength);
  for (const [i, p] of json.parts.entries()) {
    const qi = new Int16Array(b, p.pos[0], p.pos[1]),
      idx = new Uint16Array(b, p.idx[0], p.idx[1]);
    assert.equal(idx.length, 36);
    const src = res.meshes[i].attributes.position.array;
    for (let k = 0; k < src.length; k++)
      assert.ok(Math.abs(qi[k] * json.q - src[k]) <= json.q / 2 + 1e-9);
  }
});

test('built-in machine: a nose turned round the wire is cylinders, to a hundredth of a millimetre', () => {
  const { pos, idx } = turnedMesh([
    [-60.004, 12],
    [-45, 12],
    [-45, 9.001],
    [-30, 9.001],
    [-30, 9.031],
    [-7, 9.031],
    [-7, 2.5],
    [-60.004, 2.5],
  ]);
  const { json } = buildMachine(
    {
      success: true,
      root: { name: '', meshes: [0], children: [] },
      meshes: [
        { name: 'head / nose', attributes: { position: { array: pos } }, index: { array: idx } },
      ],
    },
    { name: 'Test machine' },
  );
  const size = { n: 'head / nose', g: 'head', t: 'cyl', ax: 0, c: [0, 0], part: 0 };
  assert.deepEqual(json.model, [
    { ...size, r: 12, lo: -60, hi: -45 },
    { ...size, r: 9.03, lo: -45, hi: -7 },
  ]);
});
