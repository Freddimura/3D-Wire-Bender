'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../app/sim.js');
const PF = require('../app/preflight-core.js');

const P = S.cleanProfile({});
const part = {
  name: 'L',
  material: 'Mild steel',
  wireD: 2,
  pts: [
    { x: 0, y: 0, z: 0, r: 0 },
    { x: 60, y: 0, z: 0, r: 4 },
    { x: 60, y: 40, z: 0, r: 0 },
  ],
};
const plan = S.plan(part, P, { optimize: false });
const ready = (over = {}) => ({
  connected: true,
  state: 'Idle',
  interlock: '',
  homed: true,
  settings: { 22: '1', 20: '0', 100: String(plan.T.s100) },
  plan,
  feedCalibration: {},
  simulator: false,
  workZero: { Y: 2.5, Z: -14.2, A: 3.75, t: 1 },
  wco: [12, 2.5, -14.2, 3.75],
  feedMonitor: true,
  ...over,
});
const statuses = (items) => items.map((x) => x.status);

test('a ready machine with a clean plan passes every item', () => {
  const items = PF.checkItems(ready());
  assert.equal(PF.isBlocked(items), false);
  assert.ok(
    items.every((x) => x.status === PF.STATUS.OK),
    JSON.stringify(items),
  );
});

test('not connected, not idle, an interlock or not homed blocks the start', () => {
  for (const over of [
    { connected: false },
    { state: 'Alarm' },
    { interlock: 'E-stop' },
    { homed: false },
  ])
    assert.equal(PF.isBlocked(PF.checkItems(ready(over))), true, JSON.stringify(over));
  assert.match(PF.checkItems(ready({ state: 'Alarm' }))[1].text, /home \(\$H\) or unlock/);
  assert.equal(PF.checkItems(ready({ interlock: 'E-stop' }))[2].text, 'Interlock: E-stop');
});

test('homing off and unread settings are warnings, not blocks', () => {
  const off = PF.checkItems(ready({ settings: { 22: '0' } }));
  assert.equal(PF.isBlocked(off), false);
  assert.ok(statuses(off).includes(PF.STATUS.WARN));
  const unread = PF.checkItems(ready({ settings: {} }));
  assert.ok(unread.some((x) => /not read yet/.test(x.text)));
  assert.equal(PF.isBlocked(unread), false);
});

test('not homed blocks the start even when the board settings were not read', () => {
  const unread = PF.checkItems(ready({ settings: {}, homed: false }));
  assert.equal(PF.isBlocked(unread), true);
  assert.ok(unread.some((x) => x.status === PF.STATUS.BAD && /Not homed/.test(x.text)));
});

test('a program may not start or resume without a home, unless homing is off', () => {
  assert.equal(PF.notHomedReason({ 22: '1' }, true), '');
  assert.equal(PF.notHomedReason({ 22: '0' }, false), '');
  assert.match(PF.notHomedReason({ 22: '1' }, false), /not homed/);
  assert.match(PF.notHomedReason({}, false), /not homed/);
  assert.match(PF.notHomedReason(undefined, false), /not homed/);
});

test('a plan with errors or collisions blocks; close calls warn', () => {
  assert.equal(
    PF.isBlocked(PF.checkItems(ready({ plan: { ...plan, errors: [{ msg: 'x' }] } }))),
    true,
  );
  assert.equal(PF.isBlocked(PF.checkItems(ready({ plan: { ...plan, coll: 2 } }))), true);
  const warn = PF.checkItems(ready({ plan: { ...plan, coll: 0, warn: 1 } }));
  assert.equal(PF.isBlocked(warn), false);
  assert.ok(warn.some((x) => x.text === 'Plan clears, with 1 close call.'));
});

test('soft limits: the plan must fit inside the max travel of each axis', () => {
  const range = PF.axisRanges(plan.moves);
  assert.ok(range.X[1] > 60, 'the feed covers the wire');
  assert.deepEqual(PF.softLimitProblems(range, { 130: '10' }), [
    `X needs ${(range.X[1] - range.X[0]).toFixed(1)} but $130 is 10`,
  ]);
  const items = PF.checkItems(ready({ settings: { 22: '1', 20: '1', 130: '10' } }));
  assert.equal(PF.isBlocked(items), true);
});

test('feed steps: $100 must match the tooling set; a fix is offered; only a warning on the simulator', () => {
  const wrong = { 22: '1', 100: String(plan.T.s100 + 5) };
  const item = PF.checkItems(ready({ settings: wrong })).find((x) => x.fix);
  assert.equal(item.status, PF.STATUS.BAD);
  assert.deepEqual(item.fix, {
    label: `Write $100=${plan.T.s100}`,
    s100: plan.T.s100,
    set: plan.T.set,
  });
  const sim = PF.checkItems(ready({ settings: wrong, simulator: true })).find((x) => x.fix);
  assert.equal(sim.status, PF.STATUS.WARN);
  const calibrated = { [plan.T.set]: plan.T.s100 + 5 };
  assert.equal(
    PF.s100For(plan.T, calibrated),
    plan.T.s100 + 5,
    'a calibration wins over the CAD value',
  );
  assert.equal(
    PF.isBlocked(PF.checkItems(ready({ settings: wrong, feedCalibration: calibrated }))),
    false,
  );
  assert.equal(PF.s100For(plan.T, { [plan.T.set]: -1 }), plan.T.s100);
  assert.equal(PF.s100For(null, {}), null);
});

test('the lid: an open door blocks when the lid is wired to the door input', () => {
  const lidPlan = { ...plan, P: { ...plan.P, lidMode: 1 } };
  const open = PF.checkItems(ready({ plan: lidPlan, state: 'Door' }));
  assert.ok(open.some((x) => x.text === 'The lid is open (door input)'));
});

test('the operator confirms the tooling, the wire and a clear area, and the lid when asked', () => {
  const list = PF.confirmations(plan);
  assert.equal(list.length, 3);
  assert.match(list[1], /^Ø2 mm Mild steel wire is loaded/);
  assert.equal(PF.confirmations({ ...plan, P: { lidMode: 2 } }).at(-1), 'The lid is closed');
  assert.deepEqual(PF.confirmations(null), [
    'The tooling for this program is fitted',
    'The wire is loaded',
    'Nothing loose in the bending area; hands clear',
  ]);
  assert.match(PF.hashText('G1 X10'), /^[0-9a-z]+$/);
});

test('the bend zero must still be where the setup stored it', () => {
  const ok = PF.zeroItem(ready());
  assert.equal(ok.status, PF.STATUS.OK);
  /* X (the wire, zeroed with G92 at every part) is not part of the bend zero */
  assert.equal(PF.zeroItem(ready({ wco: [0, 2.5, -14.2, 3.75] })).status, PF.STATUS.OK);
  assert.equal(PF.zeroItem(ready({ wco: [12, 2.5, -14.205, 3.75] })).status, PF.STATUS.OK);
  /* a DRO zero, a G10 or G92 from the console: Start is blocked and the axis is named */
  const moved = PF.zeroItem(ready({ wco: [12, 2.5, 40, 3.75] }));
  assert.equal(moved.status, PF.STATUS.BAD);
  assert.match(moved.text, /Z 40\.00 instead of -14\.20/);
  assert.equal(PF.isBlocked(PF.checkItems(ready({ wco: [12, 2.5, -14.2, 0] }))), true);
  assert.equal(PF.zeroItem(ready({ wco: [12, NaN, -14.2, 3.75] })).status, PF.STATUS.BAD);
  /* no recorded zero, or no WCO reported yet: a warning, not a block */
  assert.equal(PF.zeroItem(ready({ workZero: null })).status, PF.STATUS.WARN);
  assert.equal(PF.zeroItem(ready({ wco: null })).status, PF.STATUS.WARN);
  assert.equal(PF.zeroItem(ready({ connected: false })), null);
});

test('the stored bend zero is read back only when it is whole', () => {
  assert.deepEqual(PF.cleanWorkZero({ Y: 1, Z: -2, A: 3, t: 5 }), { Y: 1, Z: -2, A: 3, t: 5 });
  assert.deepEqual(PF.cleanWorkZero({ Y: 1, Z: -2, A: 3 }), { Y: 1, Z: -2, A: 3, t: 0 });
  for (const bad of [
    null,
    'x',
    [],
    { Y: 1, Z: 2 },
    { Y: '1', Z: 2, A: 3 },
    { Y: 1, Z: Infinity, A: 3 },
  ])
    assert.equal(PF.cleanWorkZero(bad), null, JSON.stringify(bad));
});

test('the real machine needs the feed monitor; the simulator only warns', () => {
  const real = PF.checkItems(ready({ feedMonitor: false }));
  assert.equal(PF.isBlocked(real), true);
  assert.ok(
    real.some((x) => x.status === PF.STATUS.BAD && /feed monitor is not connected/.test(x.text)),
  );
  const sim = PF.checkItems(ready({ feedMonitor: false, simulator: true }));
  assert.equal(PF.isBlocked(sim), false);
  assert.ok(
    sim.some((x) => x.status === PF.STATUS.WARN && /Feed monitor not connected/.test(x.text)),
  );
  assert.ok(PF.checkItems(ready()).some((x) => x.text === 'Feed monitor connected'));
  /* not connected to a machine: the machine item says so, no feed monitor item */
  assert.ok(
    !PF.checkItems(ready({ connected: false, feedMonitor: false })).some((x) =>
      /eed monitor/.test(x.text),
    ),
  );
});

test('a program without a matching plan is flagged as not simulated', () => {
  const items = PF.checkItems(ready({ plan: null }));
  assert.equal(PF.isBlocked(items), false);
  const item = items.find((x) => /not simulated/.test(x.text));
  assert.ok(item, JSON.stringify(items));
  assert.equal(item.status, PF.STATUS.WARN);
});
