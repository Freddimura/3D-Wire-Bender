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

test('the moving sharpness climbs back when the frame rate recovers', () => {
  const sharp = VS.create(2);
  let r = moveFor(sharp, 0, 60, 60);
  assert.equal(r.ratio, 0.75);
  /* three good windows (90 frames at 60 fps) raise it a step, three more raise it to full */
  r = moveFor(sharp, r.now, 89, 16);
  assert.equal(r.ratio, 0.75);
  r = moveFor(sharp, r.now, 1, 16);
  assert.equal(r.ratio, 1);
  r = moveFor(sharp, r.now, 90, 16);
  assert.equal(r.ratio, 2);
});

test('frames that are mostly but not nearly all on time keep the lowered sharpness', () => {
  const sharp = VS.create(2);
  let r = moveFor(sharp, 0, 31, 60);
  assert.equal(r.ratio, 1);
  /* 10 of every 30 frames late: not a low frame rate, not a recovered one */
  for (let w = 0; w < 10; w++) {
    r = moveFor(sharp, r.now, 20, 16);
    r = moveFor(sharp, r.now, 10, 60);
  }
  assert.equal(r.ratio, 1);
});

test('a step up that is slow again waits twice as long before the next try', () => {
  const sharp = VS.create(2);
  let r = moveFor(sharp, 0, 30, 60);
  assert.equal(r.ratio, 1);
  r = moveFor(sharp, r.now, 90, 16);
  assert.equal(r.ratio, 2);
  r = moveFor(sharp, r.now, 30, 60);
  assert.equal(r.ratio, 1);
  r = moveFor(sharp, r.now, 90, 16);
  assert.equal(r.ratio, 1);
  r = moveFor(sharp, r.now, 90, 16);
  assert.equal(r.ratio, 2);
});

test('a fast view never drops, and a 1× screen does not climb past 1', () => {
  const sharp = VS.create(1);
  let r = moveFor(sharp, 0, 30, 60);
  assert.equal(r.ratio, 0.75);
  r = moveFor(sharp, r.now, 300, 16);
  assert.equal(r.ratio, 1);
});

test('frames that take seconds: the view rests as long as each one took, and moving frames go to 0.75×', () => {
  const sharp = VS.create(2);
  assert.equal(VS.restAfter(sharp, 2800), 0, 'one long frame can be a hitch');
  assert.equal(VS.restAfter(sharp, 1200), 1200);
  assert.equal(
    VS.restAfter(sharp, 60_000),
    3000,
    'a hidden window does not make it rest for a minute',
  );
  assert.equal(VS.frameRatio(sharp, 10_000, true), 0.75);
  /* such frames stay slow however long the gap between them is */
  assert.equal(moveFor(sharp, 10_000, 400, 2400).ratio, 0.75);
});

test('a machine that keeps up never rests', () => {
  const sharp = VS.create(2);
  for (const took of [16, 40, 200, 900, 16, 900]) assert.equal(VS.restAfter(sharp, took), 0);
  assert.equal(VS.frameRatio(sharp, 1000, true), 2);
});
