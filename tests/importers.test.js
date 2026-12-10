/* Tests for the file importers (app/importers.js: DXF, LRA; app/stepwire.js: STEP).
   SVG import needs DOMParser and is only covered in the browser. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const I = require('../app/importers.js');
const STEP = require('../app/stepwire.js');

const pts = (r) => r.pts.map((p) => [p.x, p.y, p.z]);
const dxfOf = (...ents) => ['0', 'SECTION', '2', 'ENTITIES', ...ents.flat(), '0', 'ENDSEC', '0', 'EOF'].join('\n');
const line = (x1, y1, x2, y2) => ['0', 'LINE', '8', '0', '10', x1, '20', y1, '30', '0', '11', x2, '21', y2, '31', '0'].map(String);

test('DXF: two joined lines become an L with one bend at the corner', () => {
  const r = I.dxf(dxfOf(line(0, 0, 60, 0), line(60, 0, 60, 40)));
  assert.equal(r.ok, true);
  assert.equal(r.bends, 1);
  assert.deepEqual(pts(r), [[0, 0, 0], [60, 0, 0], [60, 40, 0]]);
  assert.equal(r.wireD, null);
});

test('DXF: the default bend radius comes from the options', () => {
  const r = I.dxf(dxfOf(line(0, 0, 60, 0), line(60, 0, 60, 40)), { defR: 3 });
  assert.deepEqual(r.radii, [3]);
});

test('DXF: a file that is not text DXF is refused with a reason', () => {
  const r = I.dxf('this is\nnot a dxf');
  assert.equal(r.ok, false);
  assert.match(r.reason, /not a text DXF/);
});

test('LRA: feed / rotation / bend rows build the part; the bend point sits a tangent length past the straight', () => {
  const r = I.lra('# L R A\n50 0 90\ntail 40');
  assert.equal(r.ok, true);
  assert.equal(r.bends, 1);
  assert.deepEqual(pts(r), [[0, 0, 0], [52, 0, 0], [52, 42, 0]]); // r 2 × tan 45° = 2 mm each side
});

test('LRA: a rotation between bends takes the second bend out of plane', () => {
  const r = I.lra('40 0 90\n40 90 90\ntail 30');
  assert.equal(r.ok, true);
  assert.equal(r.bends, 2);
  assert.ok(Math.abs(r.pts[3].z) > 1, `last point should leave the XY plane: ${JSON.stringify(r.pts[3])}`);
});

test('LRA: no bend rows is refused with a reason', () => {
  const r = I.lra('hello\nworld');
  assert.equal(r.ok, false);
  assert.match(r.reason, /No bend rows/);
});

test('STEP: text that is not a STEP file gives a clear failure, not an exception', () => {
  const r = STEP.findWire('not a step file');
  assert.equal(r.ok, false);
  assert.equal(typeof r.reason, 'string');
});
