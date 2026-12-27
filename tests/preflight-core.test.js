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

test('a feed calibration of the old rolls is dropped, one of the new rolls is kept', () => {
  assert.deepEqual(PF.cleanFeedCalibration(null), {});
  assert.deepEqual(PF.cleanFeedCalibration([66]), {});
  /* what writing the old CAD values to the board left behind */
  const old = { T1: 64.81, T2: 66, T3: 67.5, T4: 68.51, T5: 69.84 };
  assert.deepEqual(PF.cleanFeedCalibration(old), {});
  assert.deepEqual(PF.cleanFeedCalibration({ T2: 63.4, T5: 66.9, T3: 'x', T4: -1 }), {
    T2: 63.4,
    T5: 66.9,
  });
  /* the CAD values in use now are never taken for the old ones */
  for (const wireD of [0.5, 1, 1.25, 2, 2.25, 3, 3.25, 4, 4.25, 5]) {
    const T = S.tooling(P, wireD, 'Mild steel');
    for (const k of [0.98, 1, 1.02]) {
      const cal = { [T.set]: T.s100 * k };
      assert.deepEqual(PF.cleanFeedCalibration(cal), cal);
    }
  }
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
  /* a resume program has the half-made part in the machine: nothing is loaded, and its tip is far from the nozzle */
  assert.deepEqual(PF.confirmations(plan, true), [
    list[0],
    'The part made so far is still in the machine, untouched',
    list[2],
  ]);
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

test('a program nobody simulated blocks the start; a test program the app wrote does not', () => {
  const items = PF.checkItems(ready({ plan: null }));
  assert.equal(PF.isBlocked(items), true);
  const item = items.find((x) => /not simulated/.test(x.text));
  assert.ok(item, JSON.stringify(items));
  assert.equal(item.status, PF.STATUS.BAD);
  assert.match(PF.programReason({ plan: null }), /not simulated/);

  const appTest = PF.checkItems(ready({ plan: null, calibration: true }));
  assert.equal(PF.isBlocked(appTest), false, JSON.stringify(appTest));
  assert.equal(PF.programReason({ plan: null, calibration: true }), '');
  assert.equal(PF.programReason({ plan }), '');
});

const GS = require('../app/grbl-sender.js');
const LIMITS = PF.travelLimits(P);
const travelOf = (text) => PF.travelProblems(GS.parseProgram(text, false).cmds, LIMITS);

test('the travel limits come from the profile, with the CAD travel when a value is missing', () => {
  assert.deepEqual(PF.travelLimits(P), { Y: [0, 10], Z: [-155, 155], A: [-180, 180] });
  assert.deepEqual(PF.travelLimits(null), { Y: [0, 10], Z: [-155, 155], A: [-180, 180] });
  assert.deepEqual(PF.travelLimits({ zMin: -120, zMax: 130, rotLimit: 90, lift: 8 }), {
    Y: [0, 8],
    Z: [-120, 130],
    A: [-90, 90],
  });
});

test('every Y, Z and A target of the plan stays inside the travel', () => {
  assert.deepEqual(travelOf(S.gcode(plan)), []);
  assert.equal(PF.checkItems(ready()).find((x) => /travel/.test(x.text)).status, PF.STATUS.OK);
});

test('a target past the travel, or a move the text cannot be checked for, blocks the start', () => {
  const bad = travelOf(
    'G21 G90\nG1 Y0 Z150 A-170\nG1 Z167.164 F7200 ; bend\nG1 A-180.5\nG1 Y10.5\nG92 X0\nG92 Z0\nG91\nG1 X5\nG1 A5\nG90',
  );
  assert.deepEqual(bad, [
    'line 3: Z167.164 is outside Z -155 to 155°',
    'line 4: A-180.5 is outside A -180 to 180°',
    'line 5: Y10.5 is outside Y 0 to 10 mm',
    'line 7: G92 shifts Z',
    'line 10: a relative move (G91) on A',
  ]);
  assert.deepEqual(travelOf('G28\nG30\nG53 G0 Z0\nG10 L20 P1 Y0\nG2 X1 Y1 I1\n$H'), [
    'line 1: a move to a stored position (G28)',
    'line 2: a move to a stored position (G30)',
    'line 3: a move in machine coordinates (G53)',
    'line 4: a work offset change (G10)',
    'line 5: an arc move (G2)',
    '…',
  ]);
  /* numbers in inches, or counted from another zero, are not the machine's mm and degrees */
  assert.deepEqual(travelOf('G20\nG1 Y0.3\nG55\nG59 G1 Z10\nG43.1 Z5\nG54'), [
    'line 1: inches (G20)',
    'line 3: another work offset (G55)',
    'line 4: another work offset (G59)',
    'line 5: a tool length offset (G43.1)',
  ]);
  /* written with 3 decimals: a hair past the limit is the limit */
  assert.deepEqual(travelOf('G1 Z155.0004 A-180.0004 Y10.0004'), []);
  const items = PF.checkItems(ready({ travel: bad }));
  assert.equal(PF.isBlocked(items), true);
  assert.match(items.find((x) => /leaves the travel/.test(x.text)).text, /Z167\.164/);
  assert.match(PF.programReason({ plan, travel: bad }), /leaves the travel \(line 3/);
  assert.match(
    PF.programReason({ plan: null, calibration: true, travel: bad }),
    /leaves the travel/,
  );
});

test('a plan with errors or collisions never starts, whatever starts it', () => {
  assert.match(PF.programReason({ plan: { ...plan, coll: 2 } }), /errors or collisions/);
  assert.match(PF.programReason({ plan: { ...plan, errors: ['x'] } }), /errors or collisions/);
});

test('a resume program is refused once the machine moved from where it was made', () => {
  const cleanPlan = { errors: [], coll: 0 };
  const at = { machineX: 55, Y: 0, Z: 12.5, A: -30 };
  const moved = PF.resumeMoved(at, { ...at, Z: 40 });
  assert.equal(moved, 'Z 12.50° → 40.00');
  assert.equal(PF.resumeMoved(at, at), '');
  assert.equal(
    PF.resumeMoved(at, { machineX: 55.02, Y: 0.03, Z: 12.52, A: -30.04 }),
    '',
    'within 0.05',
  );
  assert.equal(PF.resumeMoved(at, { ...at, Y: 10, A: 0 }), 'Y 0.00 mm → 10.00, A -30.00° → 0.00');
  /* the program tells the board how much wire is out: that is wrong once the wire was fed on */
  assert.equal(PF.resumeMoved(at, { ...at, machineX: 56.2 }), 'X 55.00 mm → 56.20');
  assert.equal(PF.resumeMoved(null, at), '', 'not a resume program');
  assert.equal(PF.resumeMoved(at, { ...at, A: NaN }), 'A -30.00° → NaN', 'nobody knows where');
  assert.match(
    PF.programReason({ plan: cleanPlan, resumeMoved: moved }),
    /moved since the resume program was made \(Z 12\.50° → 40\.00\)/,
  );
  assert.equal(PF.programReason({ plan: cleanPlan, resumeMoved: '' }), '');
  const item = PF.programItems({ plan: cleanPlan, resumeMoved: moved }).find((i) =>
    /resume program/.test(i.text),
  );
  assert.equal(item && item.status, PF.STATUS.BAD);
});

test('a resume program is refused once the machine lost its position, also when it stands there again', () => {
  const facts = { plan: { errors: [], coll: 0 }, resumeMoved: '', resumeLost: true },
    items = PF.programItems(facts).filter((item) => item.status === PF.STATUS.BAD);
  assert.deepEqual(
    items.map((item) => item.text),
    [
      "The machine lost its position since the part stopped, so this part can't be finished. Cut it off at the nozzle and start again.",
    ],
  );
  assert.match(PF.programReason(facts), /^the machine lost its position since the part stopped/);
  /* that it moved as well makes no difference: making the program again doesn't help */
  assert.equal(PF.programItems({ ...facts, resumeMoved: 'Z 0.00° → 5.00' }).length, 2);
  assert.match(PF.programReason({ ...facts, resumeMoved: 'Z 0.00° → 5.00' }), /lost its position/);
});

test('travelLimits treats null and empty string profile fields as unset, not zero', () => {
  assert.deepEqual(PF.travelLimits({ zMin: null, zMax: '', rotLimit: null, lift: '' }), {
    Y: [0, 10],
    Z: [-155, 155],
    A: [-180, 180],
  });
});
