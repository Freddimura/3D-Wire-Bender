'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const VS = require('../app/view-sharpness.js');

/* draw `count` moving frames `gap` ms apart from `start`; returns the time of the last one and its ratio */
function moveFor(sharp, start, count, gap) {
  let now = start,
    ratio = 0;
  for (let i = 0; i < count; i++) {
    now += gap;
    ratio = VS.frameRatio(sharp, now, true);
  }
  return { now, ratio };
}

test('full sharpness follows the screen, capped at 2', () => {
  assert.equal(VS.create(1).full, 1);
  assert.equal(VS.create(1.5).full, 1.5);
  assert.equal(VS.create(3).full, 2);
  assert.equal(VS.create(0).full, 1);
});

test('fast moving frames keep full sharpness', () => {
  const sharp = VS.create(2);
  assert.equal(moveFor(sharp, 0, 120, 16).ratio, 2);
});

test('slow moving frames drop to 1×, then 0.75×', () => {
  const sharp = VS.create(2);
  let r = moveFor(sharp, 0, 31, 60);
  assert.equal(r.ratio, 1);
  r = moveFor(sharp, r.now, 30, 60);
  assert.equal(r.ratio, 0.75);
  r = moveFor(sharp, r.now, 60, 60);
  assert.equal(r.ratio, 0.75);
});

test('a view that holds still is drawn at full sharpness again (it stayed blurry before)', () => {
  const sharp = VS.create(2);
  const r = moveFor(sharp, 0, 31, 60);
  assert.equal(r.ratio, 1);
  assert.equal(VS.needsSharpFrame(sharp, r.now + 100, r.ratio), false);
  assert.equal(VS.needsSharpFrame(sharp, r.now + VS.STILL_MS, r.ratio), true);
  const still = r.now + VS.STILL_MS;
  assert.equal(VS.recentlyDrawn(sharp, still), false);
  assert.equal(VS.frameRatio(sharp, still, false), 2);
  assert.equal(VS.needsSharpFrame(sharp, still + 1000, 2), false);
  /* the next movement starts at the lowered motion ratio it learned */
  assert.equal(VS.frameRatio(sharp, still + 1000, true), 1);
});

test('a pause longer than half a second is not counted as a slow frame', () => {
  const sharp = VS.create(2);
  assert.equal(moveFor(sharp, 0, 60, 600).ratio, 2);
});

test('nothing is due before the first frame', () => {
  const sharp = VS.create(2);
  assert.equal(VS.recentlyDrawn(sharp, 0), false);
  assert.equal(VS.needsSharpFrame(sharp, 1000, 1), false);
});
