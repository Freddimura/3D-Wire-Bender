'use strict';
/* The GRBL $ settings this machine expects are safety settings (homing bounds, hard limits off, steps per
   unit from the CAD drive ratios). This test pins every value: change one only with the owner's go-ahead,
   after testing it on the simulator, and say why in the pull request. */
const test = require('node:test');
const assert = require('node:assert/strict');
const MS = require('../app/machine-settings.js');

const { EQUAL, MIN, SUGGESTED } = MS.KIND;
const table = (list) => list.map(([k, , v, t]) => [k, v, t]);

test('the expected settings are pinned, value by value', () => {
  assert.deepEqual(table(MS.expected(null, null, null)), [
    [100, 69.84, EQUAL],
    [101, 533.333, EQUAL],
    [102, 88.889, EQUAL],
    [103, 44.444, EQUAL],
    [110, 5000, MIN],
    [111, 1500, MIN],
    [112, 9000, MIN],
    [113, 9000, MIN],
    [120, 200, SUGGESTED],
    [121, 300, SUGGESTED],
    [122, 1000, SUGGESTED],
    [123, 720, SUGGESTED],
    [1, 255, EQUAL],
    [13, 0, EQUAL],
    [20, 0, EQUAL],
    [21, 0, EQUAL],
    [22, 1, EQUAL],
    [23, 14, EQUAL],
    [24, 60, EQUAL],
    [25, 600, EQUAL],
    [26, 250, EQUAL],
    [27, 2, EQUAL],
    [50, 2, EQUAL],
    [51, 4, EQUAL],
    [52, 8, EQUAL],
    [53, 0, EQUAL],
    [54, 0, EQUAL],
    [55, 0, EQUAL],
    [131, 12, EQUAL],
    [132, 20, EQUAL],
    [133, 20, EQUAL],
  ]);
  assert.deepEqual(table(MS.BASE), [
    [0, 5, EQUAL],
    [2, 0, EQUAL],
    [4, 0, EQUAL],
    [11, 0.01, EQUAL],
    [12, 0.002, EQUAL],
    [32, 0, EQUAL],
  ]);
});

test('feed steps follow the tooling set, and max rates leave a quarter of headroom over the program', () => {
  const list = MS.expected(
    { feedF: 3000, liftF: 1000, discF: 6000, rotF: 4001 },
    { set: 'T2', wireD: 1.5 },
    66.46,
  );
  const of = (k) => list.find((e) => e[0] === k);
  assert.equal(of(100)[2], 66.46);
  assert.match(of(100)[4], /tooling set T2 for Ø1.5 wire/);
  assert.deepEqual(
    [110, 111, 112, 113].map((k) => of(k)[2]),
    [3800, 1300, 7500, 5100],
  );
  assert.equal(of(110)[4], 'program feed 3000');
  assert.equal(MS.expected(null, null, null)[0][4], 'T5 set, 5:1 gearbox');
});

test('a board value fits within 0.2 % (0.001 at least); a minimum fits from there up', () => {
  assert.equal(MS.fits(undefined, 5, EQUAL), null);
  assert.equal(MS.fits('69.9', 69.84, EQUAL), true);
  assert.equal(MS.fits('70.0', 69.84, EQUAL), false);
  assert.equal(MS.fits('0.0005', 0, EQUAL), true);
  assert.equal(MS.fits('0.002', 0, EQUAL), false);
  assert.equal(MS.fits('5000', 5000, MIN), true);
  assert.equal(MS.fits('4999', 5000, MIN), false);
  assert.equal(MS.fits('1', 720, SUGGESTED), true);
  assert.equal(MS.same('533.3', 533.333), true);
});

test('the first setup writes only what the board lacks; suggestions only the first time', () => {
  const list = MS.expected(null, null, null);
  const fine = Object.fromEntries([...MS.BASE, ...list].map(([k, , v]) => [String(k), String(v)]));
  fine['10'] = '1';
  assert.deepEqual(MS.toWrite(list, fine, true), []);
  const board = {
    ...fine,
    10: '2',
    21: '1',
    110: '6000',
    111: '1000',
    120: '10',
    132: '20.01',
  };
  delete board[0];
  assert.deepEqual(
    MS.toWrite(list, board, false).map((t) => [t.k, t.v]),
    [
      [0, 5],
      [111, 1500],
      [21, 0],
      [10, 3],
    ],
  );
  assert.deepEqual(
    MS.toWrite(list, board, true).map((t) => t.k),
    [0, 111, 120, 21, 10],
  );
  /* a setting in BASE and the list is written once, with the BASE value */
  const twice = MS.toWrite([[0, 'other', 9, EQUAL, '']], {}, false).filter((t) => t.k === 0);
  assert.deepEqual(
    twice.map((t) => t.v),
    [5],
  );
});

test('a written value that reads back different is caught', () => {
  const eq = { k: 23, l: '', v: 14, t: EQUAL, why: '' };
  const min = { k: 110, l: '', v: 5000, t: MIN, why: '' };
  assert.equal(MS.readBackWrong('14', eq), false);
  assert.equal(MS.readBackWrong('15', eq), true);
  assert.equal(MS.readBackWrong(undefined, eq), true);
  assert.equal(MS.readBackWrong('6000', min), false);
  assert.equal(MS.readBackWrong('4000', min), true);
});

test('a machine test write names what the board did not take', () => {
  const sent = [
    { k: 100, v: '72.123', ok: true },
    { k: 111, v: '1500', ok: true },
  ];
  assert.deepEqual(MS.writeProblems(sent, { 100: '72.123', 111: '1500.000' }), []);
  /* a small correction that did not arrive is far inside the 0.2 % of the setup check */
  assert.deepEqual(MS.writeProblems(sent, { 100: '72.059', 111: '1500.000' }), [
    '$100 reads back as 72.059, not 72.123.',
  ]);
  assert.deepEqual(MS.writeProblems([{ k: 100, v: '72.123', ok: false }], { 100: '71' }), [
    '$100=72.123 was refused; the board has 71.',
  ]);
  assert.deepEqual(MS.writeProblems([{ k: 100, v: '72.123', ok: true }], {}), [
    '$100=72.123 was accepted, but the board did not report it back.',
  ]);
});

test('the direction mask flips the reversed axes, and the test jogs keep their feeds', () => {
  const axes = [
    { k: 'X', bit: 1 },
    { k: 'Y', bit: 2 },
    { k: 'Z', bit: 4 },
    { k: 'A', bit: 8 },
  ];
  assert.equal(MS.directionMask(0, { X: 'ok', Y: 'rev', Z: 'none', A: 'rev' }, axes), 10);
  assert.equal(MS.directionMask(10, { Y: 'rev' }, axes), 8);
  assert.equal(MS.directionMask(5, {}, axes), 5);
  assert.deepEqual(
    [
      MS.jogLine('X', 10),
      MS.jogLine('X', -5),
      MS.jogLine('Y', 1),
      MS.jogLine('Z', 10),
      MS.jogLine('A', -10),
    ],
    [
      '$J=G91G21X10F600',
      '$J=G91G21X-5F600',
      '$J=G91G21Y1F300',
      '$J=G91G21Z10F1800',
      '$J=G91G21A-10F1800',
    ],
  );
});

test('the homing order settings the board lists say whether it is Rabbit GRBL, not its version line', () => {
  /* Rabbit GRBL 1.6.2 answers $I with [VER:1.1h.20260322]: no firmware name. The old check looked for
     "rabbit" or "esp" there and warned on the right board */
  const rabbit = { 22: '1', 50: '2', 51: '4', 52: '8', 53: '0', 54: '0', 55: '0' };
  assert.equal(MS.hasHomingOrder({ ver: '1.1h.20260322', settings: rabbit }), true);
  /* stock GRBL lists no $50, whatever a line of it says */
  const stock = { 22: '1', 23: '14', 27: '2.000' };
  assert.equal(MS.hasHomingOrder({ ver: '1.1h.20190830', settings: stock }), false);
  assert.equal(MS.hasHomingOrder({ welcome: 'Rabbit GRBL v0.9', settings: stock }), false);
  /* before the settings are read, the names are all there is */
  assert.equal(MS.hasHomingOrder({ welcome: 'Rabbit GRBL v1.6.2 Build 20260322' }), true);
  assert.equal(MS.hasHomingOrder({ ver: 'Grbl_Esp32 build', settings: {} }), true);
  assert.equal(MS.hasHomingOrder({ ver: '1.1h.20260322', settings: {} }), null);
  assert.equal(MS.hasHomingOrder({}), null);
});
