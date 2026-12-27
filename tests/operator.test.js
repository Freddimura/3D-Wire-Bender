/* Operator controls (app/operator-core.js): which key presses move or stop the machine, the safety bar and the
   run screen buttons in each machine and job state. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const O = require('../app/operator-core.js');

const { KEY_ACTIONS: K, HOLD_ACTIONS: H } = O;
const ctl = (state, extra = {}) => ({ connected: true, state, controlShown: true, ...extra });
const key = (k, extra = {}) => ({ key: k, ...extra });

test('Space holds and Escape stops only while the machine moves', () => {
  for (const state of ['Run', 'Home']) {
    assert.deepEqual(O.keyAction(key(' '), ctl(state)), { action: K.HOLD });
    assert.deepEqual(O.keyAction(key('Escape'), ctl(state)), { action: K.STOP });
  }
  for (const state of ['Idle', 'Alarm', 'Hold:0', 'Door:1']) {
    assert.equal(O.keyAction(key(' '), ctl(state)), null, state);
    assert.equal(O.keyAction(key('Escape'), ctl(state)), null, state);
  }
  assert.equal(O.keyAction(key(' '), { connected: false, state: 'Run' }), null);
});

test('Escape during a jog cancels the jog, and Space holds it', () => {
  assert.deepEqual(O.keyAction(key('Escape'), ctl('Jog')), { action: K.JOG_CANCEL });
  assert.deepEqual(O.keyAction(key(' '), ctl('Jog')), { action: K.HOLD });
});

test('Escape stops a moving machine even while typing or with a dialog open', () => {
  assert.deepEqual(O.keyAction(key('Escape', { typing: true }), ctl('Run')), { action: K.STOP });
  assert.deepEqual(
    O.keyAction(key('Escape', { dialogOpen: true }), ctl('Run', { runOpen: true })),
    {
      action: K.STOP,
    },
  );
});

test('Space in a text field or a held-down Space does nothing', () => {
  assert.equal(O.keyAction(key(' ', { typing: true }), ctl('Run')), null);
  assert.equal(O.keyAction(key(' ', { repeat: true }), ctl('Run')), null);
  assert.equal(O.keyAction(key(' ', { modifier: true }), ctl('Run')), null);
});

test('Escape closes the run screen only when nothing moves and no dialog has it', () => {
  assert.deepEqual(O.keyAction(key('Escape'), ctl('Idle', { runOpen: true })), {
    action: K.CLOSE_RUN,
  });
  assert.deepEqual(O.keyAction(key('Escape'), ctl('Hold:0', { runOpen: true })), {
    action: K.CLOSE_RUN,
  });
  assert.equal(
    O.keyAction(key('Escape', { dialogOpen: true }), ctl('Idle', { runOpen: true })),
    null,
  );
  assert.deepEqual(O.keyAction(key('Escape'), ctl('Run', { runOpen: true })), { action: K.STOP });
});

test('arrow keys jog only with keyboard jog switched on, on Control, with the run screen closed', () => {
  assert.equal(O.keyAction(key('ArrowRight'), ctl('Idle')), null);
  const on = ctl('Idle', { keyboardJog: true });
  assert.deepEqual(O.keyAction(key('ArrowRight'), on), { action: K.JOG, axis: 0, dir: 1 });
  assert.deepEqual(O.keyAction(key('ArrowDown'), on), { action: K.JOG, axis: 1, dir: -1 });
  assert.deepEqual(O.keyAction(key('PageUp'), on), { action: K.JOG, axis: 2, dir: 1 });
  assert.equal(O.keyAction(key('ArrowRight'), { ...on, controlShown: false }), null);
  assert.equal(O.keyAction(key('ArrowRight'), { ...on, runOpen: true }), null);
  assert.equal(O.keyAction(key('ArrowRight', { typing: true }), on), null);
  assert.equal(O.keyAction(key('ArrowRight', { dialogOpen: true }), on), null);
  assert.equal(O.keyAction(key('ArrowRight', { repeat: true }), on), null);
  assert.equal(O.keyAction(key('ArrowRight', { modifier: true }), on), null);
  assert.equal(O.keyAction(key('a'), on), null);
});

test('jog is refused in alarm, while a program owns the machine and while the app homes', () => {
  assert.equal(O.canJog({ connected: true, state: 'Idle' }), true);
  assert.equal(O.canJog({ connected: true, state: 'Idle', jobState: 'done' }), true);
  assert.equal(O.canJog({ connected: true, state: 'Alarm' }), false);
  assert.equal(O.canJog({ connected: true, state: 'Idle', jobState: 'run' }), false);
  assert.equal(O.canJog({ connected: true, state: 'Hold:0', jobState: 'paused' }), false);
  assert.equal(O.canJog({ connected: true, state: 'Idle', homing: true }), false);
  assert.equal(O.canJog({ connected: false, state: 'Idle' }), false);
});

test('the safety bar holds, resumes and stops what is going on', () => {
  const base = { connected: true, axes: [{ k: 'X', label: 'Feed', unit: 'mm', value: 59.934 }] };
  const idle = O.safetyBar({ ...base, state: 'Idle' });
  assert.equal(idle.state, 'Idle');
  assert.equal(idle.tone, 'ok');
  assert.deepEqual(idle.axes, [{ k: 'X', label: 'Feed', unit: 'mm', text: '59.93' }]);
  assert.deepEqual(idle.hold, { action: null, label: 'Hold', enabled: false });
  assert.equal(idle.stop.enabled, false);

  const running = O.safetyBar({ ...base, state: 'Run', jobState: 'run' });
  assert.deepEqual(running.hold, { action: H.PAUSE_JOB, label: 'Hold', enabled: true });
  assert.equal(running.stop.enabled, true);

  const paused = O.safetyBar({ ...base, state: 'Hold:0', jobState: 'paused' });
  assert.deepEqual(paused.hold, { action: H.RESUME_JOB, label: 'Resume', enabled: true });
  assert.equal(paused.stop.enabled, true);

  assert.equal(O.safetyBar({ ...base, state: 'Jog' }).hold.action, H.FEED_HOLD);
  assert.equal(O.safetyBar({ ...base, state: 'Jog' }).stop.enabled, true);
  assert.equal(O.safetyBar({ ...base, state: 'Hold:1' }).hold.action, H.CYCLE_START);
  assert.equal(O.safetyBar({ ...base, state: 'Hold:1' }).hold.label, 'Resume');
});

test('the safety bar says Homing while the app homes, and Stop stays live between its jogs', () => {
  const bar = O.safetyBar({ connected: true, state: 'Idle', homing: true, axes: [] });
  assert.equal(bar.state, 'Homing');
  assert.equal(bar.tone, 'run');
  assert.equal(bar.stop.enabled, true);
  assert.equal(O.safetyBar({ connected: true, state: 'Alarm', homing: true }).state, 'Alarm');
});

test('the safety bar shows dashes and nothing to press when not connected', () => {
  const bar = O.safetyBar({
    connected: false,
    state: 'Run',
    axes: [{ k: 'Z', unit: '°', value: 3 }],
  });
  assert.equal(bar.state, 'Disconnected');
  assert.equal(bar.tone, 'off');
  assert.equal(bar.axes[0].text, '—');
  assert.equal(bar.hold.enabled, false);
  assert.equal(bar.stop.enabled, false);
});

test('run screen: Start only while no program runs, Hold only while one does, Stop always in place', () => {
  const ready = O.runButtons({ connected: true, state: 'Idle', hasJob: true, jobState: 'ready' });
  assert.deepEqual(ready.start, { shown: true, enabled: true, label: 'Start' });
  assert.equal(ready.hold.shown, false);
  assert.deepEqual(ready.stop, { shown: true, enabled: false });

  const run = O.runButtons({ connected: true, state: 'Run', hasJob: true, jobState: 'run' });
  assert.equal(run.start.shown, false);
  assert.deepEqual(run.hold, { shown: true, enabled: true, label: 'Hold', resume: false });
  assert.deepEqual(run.stop, { shown: true, enabled: true });

  const prompt = O.runButtons({
    connected: true,
    state: 'Hold:0',
    hasJob: true,
    jobState: 'run',
    atPrompt: true,
  });
  assert.equal(prompt.hold.enabled, false);
  assert.equal(prompt.stop.enabled, true);

  const paused = O.runButtons({
    connected: true,
    state: 'Hold:0',
    hasJob: true,
    jobState: 'paused',
  });
  assert.deepEqual(paused.hold, { shown: true, enabled: true, label: 'Resume', resume: true });

  const stopping = O.runButtons({
    connected: true,
    state: 'Hold:0',
    hasJob: true,
    jobState: 'stopping',
  });
  assert.equal(stopping.start.shown, false);
  assert.equal(stopping.hold.enabled, false);
  assert.equal(stopping.stop.enabled, true);

  const done = O.runButtons({ connected: true, state: 'Idle', hasJob: true, jobState: 'done' });
  assert.deepEqual(done.start, { shown: true, enabled: true, label: 'Run again' });
  assert.equal(done.hold.shown, false);
  assert.equal(done.stop.enabled, false);

  const none = O.runButtons({ connected: true, state: 'Idle', hasJob: false });
  assert.equal(none.start.enabled, false);
  const alarm = O.runButtons({ connected: true, state: 'Alarm', hasJob: true, jobState: 'ready' });
  assert.equal(alarm.start.enabled, false);
});

test('an interlock pauses a program, resets homing and holds a jog or move as the status shows them', () => {
  const S = O.STOP_ACTIONS;
  const stop = (state, extra = {}) =>
    O.interlockStop({ connected: true, state, lastStatus: 10_000, ...extra });
  assert.equal(O.interlockStop({ connected: false, state: 'Run' }), null);
  assert.equal(stop('Run', { jobState: 'run' }), S.PAUSE_JOB);
  assert.equal(stop('Home'), S.RESET);
  assert.equal(stop('Jog'), S.FEED_HOLD);
  assert.equal(stop('Run'), S.FEED_HOLD);
  assert.equal(stop('Idle'), null);
  assert.equal(stop('Hold:0'), null, 'already held');
  assert.equal(stop('Alarm'), null);
});

test('an interlock right after a move was sent acts on that move, before the status shows it', () => {
  const S = O.STOP_ACTIONS;
  const sent = (line, t, lastStatus) =>
    O.interlockStop({ connected: true, state: 'Idle', lastMove: { line, t }, lastStatus });
  /* the last status report came before the move, or too soon after it to show it */
  assert.equal(sent('$J=G91G21Z60F300', 1000, 900), S.JOG_CANCEL);
  assert.equal(sent('$H', 1000, 1200), S.RESET);
  assert.equal(sent('$h', 1000, 0), S.RESET);
  assert.equal(sent('G91 G1 Z5 F600', 1000, 1000 + O.STATUS_SETTLE_MS - 1), S.FEED_HOLD);
  /* a status report well after the move says Idle: it has ended */
  assert.equal(sent('$J=G91G21Z60F300', 1000, 1000 + O.STATUS_SETTLE_MS), null);
  assert.equal(sent('$H', 1000, 5000), null);
  /* what the status shows wins for a move it already shows */
  assert.equal(
    O.interlockStop({
      connected: true,
      state: 'Home',
      lastMove: { line: '$J=G91G21Y-1F150', t: 1000 },
      lastStatus: 1100,
    }),
    S.RESET,
  );
  assert.equal(
    O.interlockStop({
      connected: true,
      state: 'Run',
      jobState: 'run',
      lastMove: { line: '$H', t: 1000 },
      lastStatus: 0,
    }),
    S.PAUSE_JOB,
  );
});

test('closing the window holds a program, resets homing and cancels a jog', () => {
  const S = O.STOP_ACTIONS;
  const close = (state, extra = {}) =>
    O.closingStop({ connected: true, state, lastStatus: 10_000, ...extra });
  assert.equal(close('Run', { jobActive: true }), S.FEED_HOLD);
  assert.equal(close('Idle', { jobActive: true }), S.FEED_HOLD, 'a paused program too');
  assert.equal(close('Home'), S.RESET);
  assert.equal(close('Jog'), S.FEED_HOLD);
  assert.equal(close('Idle'), null);
  assert.equal(close('Alarm'), null);
  assert.equal(O.closingStop({ connected: false, state: 'Jog' }), null);
  /* sent just now, not in a status report yet */
  const sent = (line) => close('Idle', { lastMove: { line, t: 10_100 } });
  assert.equal(sent('$J=G91G21Z60F300'), S.JOG_CANCEL);
  assert.equal(sent('$H'), S.RESET);
});

test('the safety bar names an active interlock and offers no resume while it lasts', () => {
  const base = { connected: true, axes: [], interlock: 'driver alarm on Z bend' };
  const paused = O.safetyBar({ ...base, state: 'Hold:0', jobState: 'paused' });
  assert.equal(paused.interlock, 'Driver alarm on Z bend');
  assert.deepEqual(paused.hold, { action: H.RESUME_JOB, label: 'Resume', enabled: false });
  assert.equal(paused.stop.enabled, true, 'Stop still works');
  assert.equal(O.safetyBar({ ...base, state: 'Hold:0' }).hold.enabled, false, 'no cycle start');
  assert.equal(
    O.safetyBar({ ...base, state: 'Jog' }).hold.enabled,
    true,
    'a hold is still offered',
  );
  assert.equal(O.safetyBar({ ...base, state: 'Idle' }).interlock, 'Driver alarm on Z bend');
  assert.equal(O.safetyBar({ ...base, connected: false }).interlock, '');
  assert.equal(O.safetyBar({ connected: true, state: 'Idle' }).interlock, '');
});

test('the run screen greys Resume while an interlock is active, but keeps Stop', () => {
  const s = { connected: true, state: 'Hold:0', hasJob: true, jobState: 'paused' };
  assert.equal(O.runButtons(s).hold.enabled, true);
  const held = O.runButtons({ ...s, interlock: 'the lid is open' });
  assert.equal(held.hold.enabled, false);
  assert.equal(held.stop.enabled, true);
  assert.equal(
    O.runButtons({ ...s, jobState: 'run', interlock: 'the lid is open' }).hold.enabled,
    true,
  );
});

test('in the seconds before the next part of a batch, Hold, Stop, Space and Escape keep it from starting', () => {
  const due = { connected: true, state: 'Idle', jobState: 'done', nextPartDue: true };
  const bar = O.safetyBar(due);
  assert.deepEqual(bar.hold, { action: O.HOLD_ACTIONS.CANCEL_NEXT, label: 'Hold', enabled: true });
  assert.equal(bar.stop.enabled, true);
  const run = O.runButtons({ ...due, hasJob: true });
  assert.equal(run.start.shown, false);
  assert.deepEqual(run.hold, { shown: true, enabled: true, label: 'Hold', resume: false });
  assert.deepEqual(run.stop, { shown: true, enabled: true });
  assert.deepEqual(O.keyAction(key(' '), ctl('Idle', { nextPartDue: true })), { action: K.HOLD });
  assert.deepEqual(O.keyAction(key('Escape'), ctl('Idle', { nextPartDue: true, runOpen: true })), {
    action: K.STOP,
  });
  /* a disconnected board starts nothing */
  assert.equal(O.safetyBar({ ...due, connected: false }).stop.enabled, false);
  assert.equal(O.runButtons({ ...due, connected: false, hasJob: true }).stop.enabled, false);
});

test('a test move stays inside the pin lift, the disc travel and the head cable sweep', () => {
  const L = { lift: 10, zTravel: 155, rotLimit: 180 };
  /* the head: the old 360° steps test from A0 ran past the ±180° cables */
  assert.match(O.testMoveRoom('A', 0, 360, L), /the head from 0° to 360°, outside -180° to 180°/);
  assert.equal(O.testMoveRoom('A', 0, 180, L), '');
  assert.equal(O.testMoveRoom('A', -150, 180, L), '');
  assert.notEqual(O.testMoveRoom('A', 150, 180, L), '');
  /* 0 is a head that may not turn, as the planner and the pre-flight check read it (it was endless here) */
  assert.notEqual(O.testMoveRoom('A', 0, 10, { ...L, rotLimit: 0 }), '');
  /* the disc and the pins */
  assert.notEqual(O.testMoveRoom('Z', 100, 90, L), '');
  assert.equal(O.testMoveRoom('Z', -60, 90, L), '');
  assert.equal(O.testMoveRoom('Y', 0, 10, L), '');
  assert.match(O.testMoveRoom('Y', 2, 10, L), /pin lift from 2 mm to 12 mm/);
  assert.notEqual(O.testMoveRoom('Y', 0, -1, L), '');
  /* the feed has no end; an unknown position refuses */
  assert.equal(O.testMoveRoom('X', 0, 5000, L), '');
  assert.match(O.testMoveRoom('A', NaN, 10, L), /not known/);
  /* defaults when Program has no profile yet */
  assert.notEqual(O.testMoveRoom('A', 0, 360), '');
});

test('quick jog clicks add up, but never past the travel', () => {
  /* GRBL queues jogs and the reported position lags: four clicks of 100° on a homed disc at 0° used to send
     400° on a ±155° axis, because each click measured its room from the position last reported */
  const limits = /** @type {[number, number]} */ ([-155, 155]);
  let span = null,
    sent = 0;
  for (let click = 0; click < 4; click++) {
    const room = O.jogRoom({ axis: 'Z', dir: 1, pos: 0, homed: true, limits, span }),
      step = Math.min(100, room);
    if (!(step > 0)) continue;
    span = O.jogSent(span, 0, step);
    sent += step;
  }
  assert.equal(sent, 155);
  assert.equal(O.jogRoom({ axis: 'Z', dir: 1, pos: 0, homed: true, limits, span }), 0);
});

test('the room of a jog counts every place the queued jogs can stop', () => {
  const limits = /** @type {[number, number]} */ ([-155, 155]);
  /* at -150° a jog of +100° is on its way (to -50°). Cancelled at once it stops near -150°, so a jog back has
     5° of room, not the 105° measured from where the first jog would have ended */
  const span = O.jogSent(null, -150, 100);
  assert.equal(O.jogRoom({ axis: 'Z', dir: -1, pos: -148, homed: true, limits, span }), 5);
  assert.equal(O.jogRoom({ axis: 'Z', dir: 1, pos: -148, homed: true, limits, span }), 205);
  /* there and back: the far point still counts */
  const back = O.jogSent(span, -100, -50);
  assert.deepEqual(back, { lo: -150, hi: -50, end: -100, open: 2 });
  /* a reported position outside the span (the machine was moved by something else) counts too */
  assert.equal(O.jogRoom({ axis: 'Z', dir: 1, pos: 0, homed: true, limits, span }), 155);
});

test('queued jogs are forgotten once every line is answered and the machine is seen at rest', () => {
  let span = O.jogSent(O.jogSent(null, 0, 10), 0, 10);
  assert.equal(span.open, 2);
  assert.equal(O.jogSettled(span, 'Idle'), span, 'an Idle report from before the jog was read');
  span = O.jogAnswered(O.jogAnswered(span));
  assert.equal(span.open, 0);
  for (const state of ['Jog', 'Hold:0', 'Door:1'])
    assert.equal(O.jogSettled(span, state), span, state);
  for (const state of ['Idle', 'Alarm', 'Check'])
    assert.equal(O.jogSettled(span, state), null, state);
  assert.equal(O.jogSettled(null, 'Idle'), null);
  assert.equal(O.jogAnswered(null), null);
});

test('a jog without a known travel moves a fixed distance at most', () => {
  const limits = /** @type {[number, number]} */ ([-155, 155]);
  assert.equal(O.jogRoom({ axis: 'Z', dir: 1, pos: 150, homed: false, limits }), O.JOG_BLIND.Z);
  assert.equal(O.jogRoom({ axis: 'X', dir: 1, pos: 0, homed: true }), O.JOG_BLIND.X);
  assert.equal(O.jogRoom({ axis: 'A', dir: -1, pos: NaN, homed: true, limits }), O.JOG_BLIND.A);
  assert.equal(O.jogRoom({ axis: 'Y', dir: 1, pos: 4, homed: true, limits: [0, 10] }), 6);
  assert.equal(O.jogRoom({ axis: 'Y', dir: -1, pos: -1, homed: true, limits: [0, 10] }), 0);
});

test('Go to zero lowers the pins first, then turns the head and the disc, and never moves the feed', () => {
  assert.deepEqual(O.goToZeroLines(['X', 'Y', 'Z', 'A']), ['G90 G0 Y0', 'G0 A0', 'G0 Z0']);
  assert.deepEqual(O.goToZeroLines(['X', 'Z']), ['G90 G0 Z0']);
  assert.deepEqual(O.goToZeroLines(['X']), []);
});

test('a machine test moves Y, Z or A only on a homed machine', () => {
  const limits = { lift: 10, zTravel: 155, rotLimit: 180 };
  const move = (axis, delta, homed, pos = 0) =>
    O.testMoveRefusal({ axis, pos, delta, homed, limits });
  /* before homing the board counts from wherever the axis stood at power-on: "Z 0" can be the disc at 150°,
     and a 90° test move from there used to pass the travel check */
  assert.match(move('Z', 90, false), /not homed.*where Z stands.*Home first/);
  assert.match(move('Y', 8, false), /not homed.*where Y stands/);
  assert.match(move('A', 90, undefined), /not homed/, 'not known counts as not homed');
  /* homed, the travel decides */
  assert.equal(move('Z', 90, true), '');
  assert.match(move('Z', 90, true, 100), /the bend disc from 100° to 190°/);
  /* the feed has no end and no home */
  assert.equal(move('X', 50, false), '');
});

test('Space, Escape and Hold stop homing even while the board still reports Idle between jogs', () => {
  assert.equal(
    O.holdAction({ connected: true, state: 'Idle', homing: true }),
    O.HOLD_ACTIONS.FEED_HOLD,
  );
  assert.deepEqual(O.keyAction(key(' '), ctl('Idle', { homing: true })), { action: K.HOLD });
  assert.deepEqual(O.keyAction(key('Escape'), ctl('Idle', { homing: true })), { action: K.STOP });
});
