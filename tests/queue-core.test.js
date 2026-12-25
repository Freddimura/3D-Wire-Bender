'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Q = require('../app/queue-core.js');

const item = (id, U, extra = {}) => ({
  id,
  qty: 1,
  name: id + '.nc',
  gcode: 'G1 X10\nG1 Z90',
  meta: { wireD: 2, material: 'Steel', U },
  ...extra,
});
const turnsHead = 'G1 X10\nG1 A90\nG1 Z45';

test('each item names its wire, and a change of wire is found', () => {
  const a = item('a', 100),
    b = item('b', 100, { meta: { wireD: 3, material: 'Steel', U: 100 } });
  assert.equal(Q.wireOf(a), 'Ø2 Steel');
  assert.equal(Q.wireOf({ ...a, meta: { material: 'Brass' } }), 'Brass');
  assert.equal(Q.wireOf({ ...a, meta: {} }), '');
  assert.equal(Q.wireChanges(a, item('c', 50)), false);
  assert.equal(Q.wireChanges(a, b), true);
  assert.equal(Q.wireChanges(undefined, a), true);
  assert.equal(Q.itemName({ ...a, part: 'L bracket' }), 'L bracket');
  assert.equal(Q.itemName(a), 'a.nc');
});

test('quantities stay within 1 to 999', () => {
  assert.deepEqual(['0', '-4', '2.6', 'x', '', '5000', 12].map(Q.cleanQty), [
    1,
    1,
    3,
    1,
    1,
    Q.MAX_QTY,
    12,
  ]);
});

test('a program that turns the head is a 3D part; comments and A0 do not count', () => {
  assert.equal(Q.is3D(turnsHead), true);
  assert.equal(Q.is3D('G1 X10\nG1 A0\nG1 A-0.0'), false);
  assert.equal(Q.is3D('(A90 in a comment)\n; A45\nG1 X5 ; A30'), false);
  assert.equal(Q.is3D('G1 A-12.5'), true);
  assert.equal(Q.is3D(null), false);
});

test('the rods follow the feed settings, with or without rod-to-rod pushing', () => {
  assert.deepEqual(Q.rodConfig(null), { rodLen: 1000, loose: 419, tail3D: false, pushed: true });
  assert.deepEqual(Q.rodConfig({ rodLen: 1500, sensorToExit: 600, toX1: 100, tail3D: true }), {
    rodLen: 1500,
    loose: 500,
    tail3D: true,
    pushed: true,
  });
  assert.deepEqual(Q.rodConfig({ rodLen: 1000, sensorToExit: 574, push: false }), {
    rodLen: 426,
    loose: 0,
    tail3D: true,
    pushed: false,
  });
  assert.equal(Q.rodConfig({ rodLen: 'x', toX1: 900 }).loose, 0);
});

test('totals, row marks, the run button and the first item to run follow the queue state', () => {
  const queue = [
    { ...item('a', 100), qty: 3 },
    { ...item('b', 0), qty: 2 },
  ];
  assert.deepEqual(Q.totals(queue), { parts: 5, wire: 300 });
  const idle = { on: false, k: 0, done: new Set() };
  assert.equal(Q.runLabel(queue, idle), 'Run the queue');
  assert.deepEqual(Q.firstToRun(queue, idle.done), { index: 0, restart: false });
  const running = { on: true, k: 1, done: new Set(['a']) };
  assert.equal(Q.runLabel(queue, running), 'Running item 2 of 2');
  assert.deepEqual(
    queue.map((q, i) => Q.itemStatus(q, i, running)),
    ['done', 'now'],
  );
  assert.equal(Q.runLabel(queue, { ...running, on: false }), 'Run the rest');
  assert.deepEqual(Q.firstToRun(queue, running.done), { index: 1, restart: false });
  const all = new Set(['a', 'b']);
  assert.equal(Q.runLabel(queue, { on: false, k: 0, done: all }), 'Run it again');
  assert.deepEqual(Q.firstToRun(queue, all), { index: 0, restart: true });
});

test('a run moves the queue on only when it finished the last part of the item it was loaded for', () => {
  const queue = [item('a', 100), item('b', 0)];
  const state = { on: true, k: 0, done: new Set() };
  const run = { item: 'a', finished: true, lastPart: true, check: false };
  assert.equal(Q.afterRun(queue, state, run), 'next');
  assert.equal(Q.afterRun(queue, { ...state, k: 1 }, { ...run, item: 'b' }), 'finished');
  assert.equal(Q.afterRun(queue, state, { ...run, finished: false }), null, 'stopped');
  assert.equal(Q.afterRun(queue, state, { ...run, lastPart: false }), null, 'more parts to make');
  assert.equal(Q.afterRun(queue, state, { ...run, check: true }), null, 'a check run');
  /* a calibration program loaded in between once counted as the item */
  assert.equal(Q.afterRun(queue, state, { ...run, item: undefined }), null, 'another program');
  assert.equal(Q.afterRun(queue, { ...state, on: false }, run), null, 'the queue is off');
  assert.equal(Q.afterRun([], state, run), null, 'the queue was emptied');
});

test('rod use of the current order counts each wire on its own rods', () => {
  const rods = { rodLen: 1000, loose: 0, tail3D: true, pushed: true };
  const thick = { ...item('t', 600), meta: { wireD: 3, material: 'Steel', U: 600 } };
  const queue = [{ ...item('a', 400), qty: 3 }, thick];
  /* 2 mm wire: 400 + 400 on rod 1 (200 left), 400 on rod 2 (3 cut off with the joint, 597 left); 3 mm: 400 left */
  const use = Q.rodUse(queue, rods);
  assert.deepEqual(use && [use.rods, use.scrap], [3, 1200]);
  assert.ok(use && Math.abs(use.scrapPct - 40) < 1e-9);
  assert.equal(Q.rodUse([], rods), null);
  assert.equal(Q.rodUse([item('x', 0)], rods), null);
  assert.equal(Q.rodUse([item('x', 1200)], rods), null);
  assert.equal(Q.canNest([item('x', 0)]), false);
});

test('nesting puts 3D parts first, fills rods, and the nested queue keeps runs of a part together', () => {
  const rods = { rodLen: 1000, loose: 400, tail3D: false, pushed: true };
  const queue = [
    { ...item('flat', 300), qty: 4 },
    { ...item('bent', 490, { gcode: turnsHead }), qty: 2 },
  ];
  const nested = Q.nest(queue, rods);
  assert.ok(!('error' in nested));
  if ('error' in nested) return;
  /* the two 3D parts fill rod 1; three flat parts on rod 2, the last on rod 3 */
  assert.deepEqual([nested.rods, nested.scrap], [3, 820]);
  assert.deepEqual(
    nested.groups[0].rods.map((r) => r.parts),
    [['bent', 'bent'], ['flat', 'flat', 'flat'], ['flat']],
  );
  /* the current order (4 flat, then 2 bent) takes 3 rods and leaves 820 mm too */
  const current = Q.rodUse(queue, rods);
  assert.deepEqual(current && [current.rods, current.scrap], [3, 820]);
  assert.equal(Q.alreadyAsGood(current, nested), true);
  assert.equal(Q.alreadyAsGood(null, nested), false);
  assert.equal(Q.alreadyAsGood({ rods: 3, scrap: 822 }, nested), false);
  assert.equal(Q.alreadyAsGood({ rods: 4, scrap: 820 }, nested), false);
  assert.deepEqual(Q.partRuns(['a', 'a', 'b', 'a']), [
    { id: 'a', count: 2 },
    { id: 'b', count: 1 },
    { id: 'a', count: 1 },
  ]);
  /* runs that continue across a rod joint stay one item */
  const reordered = Q.nestedQueue(queue, nested, (k) => 'n' + k);
  assert.deepEqual(
    reordered.map((q) => [q.id, q.name, q.qty]),
    [
      ['n0', 'bent.nc', 2],
      ['n1', 'flat.nc', 4],
    ],
  );
  assert.ok(reordered.every((q) => !('source' in q)));
  reordered[0].meta.U = 1;
  assert.equal(queue[1].meta.U, 490);
  const missing = Q.nest([item('x', 0)], rods);
  assert.ok('error' in missing && missing.noLength && missing.error === Q.NO_LENGTH);
  const tooLong = Q.nest([item('x', 1200)], rods);
  assert.ok('error' in tooLong && !tooLong.noLength);
});

test('a queue in the nested order is as good as the nesting says', () => {
  const rods = Q.rodConfig(null);
  const queue = [
    { ...item('flat', 450), qty: 2 },
    { ...item('bent', 500, { gcode: turnsHead }), qty: 2 },
  ];
  const nested = Q.nest(queue, rods);
  assert.ok(!('error' in nested));
  if ('error' in nested) return;
  const before = Q.rodUse(queue, rods);
  /* a flat and a bent part on each rod, instead of two flat ones and then one bent part per rod */
  assert.deepEqual([before && before.rods, nested.rods, nested.scrap], [3, 2, 100]);
  assert.equal(Q.alreadyAsGood(before, nested), false);
  const after = Q.rodUse(
    Q.nestedQueue(queue, nested, (k) => 'n' + k),
    rods,
  );
  assert.deepEqual(after, { rods: 2, scrap: 100, scrapPct: nested.scrapPct });
  assert.equal(Q.alreadyAsGood(after, nested), true, 'nothing to gain by using the order again');
});

test('rods too short for the parts: no count, and the nesting says why', () => {
  const turned = item('turned', 100, { gcode: turnsHead });
  const short = Q.rodConfig({ rodLen: 400 });
  assert.equal(Q.rodUse([turned], short), null);
  const refused = Q.nest([turned], short);
  assert.ok('error' in refused && /3D part .* 400 mm rod.* last 419 mm/.test(refused.error));
  assert.ok(Q.rodUse([turned], Q.rodConfig({ rodLen: 400, tail3D: true })));
  /* without rod-to-rod pushing 426 mm of a 1000 mm rod can be used */
  const single = Q.rodConfig({ push: false });
  assert.ok(Q.rodUse([item('a', 426)], single));
  const tooLong = Q.nest([item('a', 430)], single);
  assert.ok('error' in tooLong && /longer than the 426 mm/.test(tooLong.error));
});

test('a damaged saved queue reads as the items that can still run', () => {
  assert.deepEqual(Q.cleanQueue(null), []);
  assert.deepEqual(Q.cleanQueue({ a: 1 }), []);
  const kept = Q.cleanQueue([
    null,
    'x',
    { id: 'no-gcode', qty: 2, meta: {} },
    {
      id: 'a',
      qty: '5000',
      name: 'a.nc',
      gcode: 'G1 Z90',
      meta: { wireD: -2, material: 3, U: 'x' },
    },
    { qty: 0, gcode: 'G1 Z45' },
    { id: 'a', qty: 3, gcode: 'G1 Z30', meta: [1], part: 'Hook' },
  ]);
  assert.deepEqual(kept, [
    { id: 'a', qty: 999, name: 'a.nc', gcode: 'G1 Z90', meta: {} },
    { id: 'saved-4', qty: 1, name: 'queued.nc', gcode: 'G1 Z45', meta: {} },
    { id: 'a-5', qty: 3, name: 'queued.nc', gcode: 'G1 Z30', meta: {}, part: 'Hook' },
  ]);
  /* every item the reader keeps can be drawn and counted */
  for (const q of kept) {
    assert.equal(typeof Q.wireOf(q), 'string');
    assert.equal(typeof Q.itemName(q), 'string');
  }
  assert.deepEqual(Q.totals(kept).parts, 1003);
  /* a good entry is kept as it was */
  const good = item('g', 120);
  assert.deepEqual(Q.cleanQueue([good]), [good]);
});
