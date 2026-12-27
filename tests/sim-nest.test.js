/* Parts on feed rods (sim-nest.js): how many rods an order takes, and a nested order that uses them up. The run decides
   before every part whether the joint between two rods is in its way (feed-core.js, jointCheck). The numbers here have
   to be the ones it comes to. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomFrom } = require('./helpers');
const { nestRods, rodSim } = require('../app/sim-nest.js');
const { jointCheck, rodPosition } = require('../app/feed-core.js');

const FEED = { toX2: 62.5, toX1: 155, sensorToExit: 574 };
const LOOSE = FEED.sensorToExit - FEED.toX1;

/* Makes these parts one after the other as the run decides when it knows where the joint is: rods used, or Infinity when
   it only makes scrap. */
function rodsInRun(parts, { rodLen, tail3D = false }) {
  let fed = 0,
    joint = rodLen,
    rods = 1;
  for (const part of parts) {
    for (let tries = 0; ; tries++) {
      const tailAt = joint - FEED.sensorToExit,
        rod = rodPosition({ tailAt, joint, newRod: true }, fed, FEED),
        cut = jointCheck({ rod, partLength: part.U, turnsHead: part.threeD, tail3D });
      if (!cut) break;
      if (tries > 1) return Infinity;
      fed += cut.scrap;
      joint += rodLen;
      rods++;
    }
    fed += part.U;
  }
  return rods;
}
const lengthOf = (parts) => parts.reduce((sum, part) => sum + part.U, 0);
/* the parts of a nested order, one after the other */
const inOrder = (items, { rods }) =>
  rods.flatMap((rod) => rod.parts.map((key) => items.find((x) => x.key === key)));
function randomOrder(rnd) {
  const longest = rnd() < 0.5 ? 250 : 600;
  return Array.from({ length: 1 + Math.floor(5 * rnd()) }, (_, k) => ({
    key: `part ${k}`,
    U: rnd() < 0.3 ? 50 * Math.ceil((rnd() * longest) / 50) : +(20 + rnd() * longest).toFixed(2),
    threeD: rnd() < 0.3,
    qty: 1 + Math.floor(10 * rnd()),
  }));
}

test('the rods counted for an order are the ones the run uses, and so are those of a nested order', () => {
  const rnd = randomFrom(77);
  let joints = 0;
  for (let k = 0; k < 600; k++) {
    const items = randomOrder(rnd),
      rods = { rodLen: [1000, 1000, 2000, 3000][k % 4], loose: LOOSE, tail3D: k % 5 === 0 },
      order = items.flatMap((x) => Array(x.qty).fill(x)),
      wire = lengthOf(order),
      name = `rods of ${rods.rodLen}: ${items.map((x) => `${x.qty} × ${x.U}${x.threeD ? ' 3D' : ''}`).join(', ')}`,
      asIs = rodSim(order, rods),
      nested = nestRods(items, rods),
      parts = inOrder(items, nested);
    assert.equal(asIs.rods, rodsInRun(order, rods), name);
    assert.ok(Math.abs(asIs.scrap - (asIs.rods * rods.rodLen - wire)) < 1e-6, name);
    assert.equal(nested.rods.length, rodsInRun(parts, rods), `${name}, nested`);
    assert.ok(Math.abs(nested.scrap - (nested.rods.length * rods.rodLen - wire)) < 1e-6, name);
    for (const x of items)
      assert.equal(parts.filter((p) => p === x).length, x.qty, `${name}: all of ${x.key}`);
    /* counted again, the nested order comes to the same */
    assert.equal(rodSim(parts, rods).rods, nested.rods.length, name);
    joints += nested.rods.length - 1;
  }
  assert.ok(joints > 1000);
});

test('four parts of 250 mm do not fit on a rod of 1000 mm: the joint takes 4 mm', () => {
  const part = { key: 'a', U: 250, threeD: false, qty: 7 },
    rods = { rodLen: 1000, loose: LOOSE, tail3D: false };
  assert.deepEqual(
    nestRods([part], rods).rods.map((rod) => [rod.parts.length, rod.used, rod.scrap]),
    [
      [3, 750, 250],
      [3, 750, 247],
      [1, 250, 747],
    ],
    'the later rods are 3 mm shorter: the joint is cut off',
  );
  assert.equal(rodSim(Array(7).fill(part), rods).rods, 3);
  /* rods that are loaded one by one have no joint */
  assert.equal(nestRods([part], { ...rods, pushed: false }).rods.length, 2);
  assert.equal(rodSim(Array(7).fill(part), { ...rods, pushed: false }).rods, 2);
});

test('a rod that is loose from its start: no number for 3D parts, and the reason', () => {
  const flat = { key: 'flat', U: 120, threeD: false, qty: 4 },
    turned = { key: 'turned', U: 100, threeD: true, qty: 3 };
  for (const rodLen of [300, 400, LOOSE]) {
    const rods = { rodLen, loose: LOOSE, tail3D: false };
    assert.equal(rodsInRun([turned], rods), Infinity, 'the run only makes scrap');
    assert.equal(rodSim([turned], rods).rods, Infinity, 'also not on the first rod');
    assert.equal(rodSim([flat, turned], rods).rods, Infinity);
    const nested = nestRods([flat, turned], rods);
    assert.match(nested.err, new RegExp(`3D part .* ${rodLen} mm rod.* last 419 mm`));
    assert.deepEqual(nested.rods, []);
    /* flat parts can be made from it, and 3D parts when that is allowed */
    assert.equal(nestRods([flat], rods).err, undefined);
    assert.equal(nestRods([flat, turned], { ...rods, tail3D: true }).err, undefined);
    assert.ok(rodSim([turned, turned], { ...rods, tail3D: true }).rods <= 2);
  }
});

test('a part nearly as long as a rod fits only on the first one', () => {
  const rods = { rodLen: 1000, loose: LOOSE, tail3D: false },
    long = { key: 'long', U: 998, threeD: false, qty: 1 },
    short = { key: 'short', U: 400, threeD: true, qty: 3 };
  assert.deepEqual(
    nestRods([short, long], rods).rods.map((rod) => rod.parts),
    [['long'], ['short', 'short'], ['short']],
  );
  assert.equal(rodSim([long], rods).rods, 1);
  assert.equal(rodSim([short, long], rods).rods, Infinity);
  for (const items of [
    [{ ...long, qty: 2 }],
    [long, { ...long, key: 'another' }],
    [{ ...long, U: 999.5 }],
    [{ ...long, U: 1200, threeD: true }],
  ])
    assert.match(nestRods(items, rods).err, /longer than the 996 mm that can be used of each rod/);
  /* lengths with a fraction: whole millimetres are only a help to fill a rod */
  const tight = { key: 'tight', U: 996.3, threeD: false, qty: 3 };
  assert.equal(nestRods([tight], { ...rods, rodLen: 1000.5 }).rods.length, 3);
});

test('empty orders report zero rods, scrap, used wire and utilization', () => {
  const rods = { rodLen: 1000, loose: LOOSE, tail3D: false };
  assert.deepEqual(rodSim([], rods), { rods: 0, scrap: 0, used: 0 });
  assert.equal(nestRods([], rods).use, 0);
});
