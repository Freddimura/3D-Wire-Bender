/* Bend-disc travel: CAD v2.8 gives ±155° (the half-ring home sensor). Saved profiles that kept the old ±160°
   default move to ±155° once; a value the user chose stays. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSim } = require('./helpers');

const S = loadSim();

test('the default disc travel is ±155°', () => {
  const P = S.cleanProfile(null);
  assert.equal(P.zMin, -155);
  assert.equal(P.zMax, 155);
});

test('a profile saved with the old ±160° default moves to ±155° once', () => {
  const P = S.cleanProfile({ zMin: -160, zMax: 160 });
  assert.equal(P.zMin, -155);
  assert.equal(P.zMax, 155);
  assert.equal(P.z155, true);
  const again = S.cleanProfile({ ...P, zMin: -160, zMax: 160 });
  assert.equal(again.zMax, 160, 'after the move a ±160° the user sets again is kept');
});

test('a disc travel the user chose is kept', () => {
  const P = S.cleanProfile({ zMin: -140, zMax: 140 });
  assert.equal(P.zMin, -140);
  assert.equal(P.zMax, 140);
});
