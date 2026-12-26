'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const RS = require('../app/run-screen-core.js');
const { JOB } = require('../app/grbl-sender.js');
const { partName } = require('../app/sim-model.js');
const { examplePart, loadSim } = require('./helpers');

const facts = (over = {}) => ({
  connected: true,
  machineState: 'Idle',
  hasJob: true,
  jobState: JOB.READY,
  check: false,
  offPlan: false,
  atPrompt: false,
  ...over,
});

test('the state pill follows connection, prompt, path and job state, in that order', () => {
  const cases = [
    [{ connected: false, machineState: 'Disconnected' }, 'Not connected', 'off'],
    [{ hasJob: false }, 'No program', 'off'],
    [{ hasJob: false, machineState: 'Alarm' }, 'No program', 'err'],
    [{ jobState: JOB.RUN, machineState: 'Hold', atPrompt: true }, 'Waiting for you', 'warn'],
    [{ jobState: JOB.RUN, machineState: 'Hold', offPlan: true }, 'Held: off the plan', 'err'],
    [{ jobState: JOB.PAUSED }, 'Held', 'warn'],
    [{ jobState: JOB.RUN, machineState: 'Hold' }, 'Held', 'warn'],
    [{ jobState: JOB.RUN, machineState: 'Run' }, 'Running', 'run'],
    [{ jobState: JOB.RUN, check: true }, 'Checking', 'run'],
    [{ jobState: JOB.STOPPING }, 'Stopping', 'warn'],
    [{ jobState: JOB.DONE }, 'Done', 'ok'],
    [{ jobState: JOB.STOPPED }, 'Stopped', 'off'],
    [{ machineState: 'Alarm' }, 'Alarm', 'err'],
    [{}, 'Ready', 'ok'],
  ];
  for (const [over, label, level] of cases) {
    const s = RS.stateOf(facts(over));
    assert.deepEqual([s.label, s.level], [label, level], JSON.stringify(over));
  }
  assert.equal(RS.stateOf(facts()).key, RS.STATE.READY);
  assert.equal(RS.LABELS[RS.STATE.NOT_READY], 'Not ready');
});

test('progress follows the planned moves while running, and counts lines without a plan', () => {
  const plan = { moves: 10, nDesign: 3, time: 90 };
  const bendOf = (k) => (k < 2 ? null : k < 9 ? { dn: 2, of: 3 } : { tail: true });
  const job = (over) => ({ state: JOB.RUN, k: 4, lt: 0.5, acked: 5, lines: 20, ...over });
  assert.deepEqual(RS.progress(plan, job(), true, bendOf), {
    fraction: 0.45,
    bend: 'Bend <b>2</b> of 3',
  });
  assert.equal(RS.progress(plan, job({ k: 0, lt: 0 }), true, bendOf).bend, 'Starting');
  assert.equal(RS.progress(plan, job({ k: 9 }), true, bendOf).bend, 'Tail: feed out');
  assert.equal(RS.progress(plan, job({ k: 30 }), true, bendOf).fraction, 1);
  assert.deepEqual(RS.progress(plan, job({ state: JOB.DONE }), false, bendOf), {
    fraction: 1,
    bend: 'All 3 bends made',
  });
  assert.equal(
    RS.progress({ ...plan, nDesign: 1 }, job({ state: JOB.DONE }), false, bendOf).bend,
    'The bend is made',
  );
  /* loaded, not started: the plan's summary, progress from the lines */
  assert.deepEqual(RS.progress(plan, job({ state: JOB.READY, acked: 0 }), false, bendOf), {
    fraction: 0,
    bend: '3 bends · about 1:30',
  });
  assert.deepEqual(RS.progress(null, job(), true, bendOf), {
    fraction: 0.25,
    bend: 'Line 6 of 20',
  });
  assert.equal(RS.progress(null, job({ acked: 20 }), false, bendOf).bend, 'Line 20 of 20');
  assert.deepEqual(RS.progress(null, null, false, bendOf), { fraction: 0, bend: '' });
});

test('the time line shows the time left once the part is under way', () => {
  const plan = { moves: 10, nDesign: 3, time: 100 };
  assert.equal(RS.timeText(null, 0, true, plan, 0.5), '');
  assert.equal(RS.timeText({ t0: 0 }, 5000, true, plan, 0.5), '');
  assert.equal(RS.timeText({ t0: 1000 }, 31000, true, plan, 0.5), '0:30 · about 0:50 left');
  assert.equal(RS.timeText({ t0: 1000 }, 31000, true, plan, 0.01), '0:30');
  assert.equal(RS.timeText({ t0: 1000, end: 11000 }, 99000, false, plan, 1), '0:10');
});

test('bend ticks mark where each design bend starts', () => {
  const plan = {
    moves: [{}, { bend: 0 }, { bend: 1 }, { bend: 2 }, {}],
    bends: [
      { i: 0, dn: 1 },
      { i: 1, dn: 2 },
      { i: 2, dn: 2 },
    ],
  };
  assert.deepEqual(RS.bendTicks(plan), [
    { dn: 1, left: '20.00' },
    { dn: 2, left: '40.00' },
  ]);
});

test('the bends list adds up a stepped curve and marks done and current bends', () => {
  const bends = [
    { i: 0, dn: 1, theta: 90, A: 0 },
    { i: 1, dn: 2, theta: 10, A: 45.04, step: { R: 30 } },
    { i: 2, dn: 2, theta: 10.04, A: 45.04, step: { R: 30 } },
    { i: 3, dn: 3, theta: -45, A: 180 },
  ];
  const rows = RS.bendRows(bends, { dn: 2 }, false);
  assert.deepEqual(
    rows.map((r) => [r.dn, r.mark, r.text, r.plane]),
    [
      [1, 'done', '90.0°', '0.0'],
      [2, 'cur', 'R 30.0 curve, 20.0° in 2 steps', '45.0'],
      [3, '', '-45.0°', '180.0'],
    ],
  );
  assert.deepEqual(
    RS.bendRows(bends, { tail: true }, false).map((r) => r.mark),
    ['done', 'done', 'done'],
  );
  assert.deepEqual(
    RS.bendRows(bends, null, true).map((r) => r.mark),
    ['done', 'done', 'done'],
  );
  assert.deepEqual(
    RS.bendRows(bends, null, false).map((r) => r.mark),
    ['', '', ''],
  );
});

test('the Now line names the nearest machine part', () => {
  const near = (lvl, c) => RS.clearanceOf({ lvl, c }, partName);
  assert.equal(near('ok', null), null);
  assert.deepEqual(near('warn', { c: 1.26, prim: { n: 'head / HD-02 nose' } }), {
    lead: 'Clearance 1.3 mm to the ',
    part: 'nose',
  });
  assert.equal(near('err', { c: 0, prim: { n: 'Pin +Y' } })?.lead, 'Touching the ');
});

test('a program is on the plan once every line before its moves is answered', () => {
  const cmds = [2, 3, 5, 8, 9].map((ln) => ({ ln }));
  const at = (acked, planLine) => RS.onPlan({ acked, cmds }, planLine);
  /* the moves begin at line 8: before, the machine is on its way there, or waits at the prompt */
  assert.deepEqual(
    [0, 1, 2, 3, 4, 5].map((acked) => at(acked, 8)),
    [false, false, false, true, true, true],
  );
  assert.equal(at(0), true, 'a program from before this was noted');
});

test('a report tells where a part was stopped only when the machine stands still', () => {
  const still = [
    ['Idle', ''],
    ['Hold', '0'],
    ['Door', '0'],
    ['Door', '1'],
  ];
  const moving = [
    ['Run', ''],
    ['Hold', '1'],
    ['Hold', ''],
    ['Door', '2'],
    ['Door', '3'],
    ['Jog', ''],
    ['Home', ''],
    ['Alarm', ''],
    ['No response', ''],
    ['Disconnected', ''],
  ];
  for (const [state, sub] of still) assert.equal(RS.standsStill(state, sub), true, state + sub);
  for (const [state, sub] of moving) assert.equal(RS.standsStill(state, sub), false, state + sub);
});

/* a part that was stopped half way through its second bend, and what the machine reports then */
function stoppedPart() {
  const S = loadSim(),
    P = S.cleanProfile(null),
    plan = S.plan(examplePart(S, P, 'U clip', 2), P, { optimize: false }),
    bend = plan.moves.findIndex((m) => m.kind === 'bend' && m.bend === plan.bends[1].i),
    report = (k, share, over = {}) => {
      const { X, Y, Z, A } = plan.moves[k].at(share);
      return { X, Y, Z, A, machineX: X + 312, state: 'Hold', sub: '0', ...over };
    };
  return { plan, bend, report };
}

test('the place where a part was stopped: exact, or none', () => {
  const { plan, bend, report } = stoppedPart(),
    stop = RS.stoppedAt(plan, report(bend, 0.5), bend - 2);
  assert.equal(stop.k, bend);
  assert.ok(Math.abs(stop.t - 0.5) < 1e-6);
  assert.equal(stop.machineX, stop.X + 312);
  /* the disc comes back through the same place when it lets go of the wire: the move seen last tells which */
  const [ending, release] = [plan.moves[bend], plan.moves[bend + 1]],
    share = 1 - Math.abs((release.to - ending.to) / ending.to) / 2;
  assert.equal(RS.stoppedAt(plan, report(bend, share), bend).k, bend);
  assert.equal(RS.stoppedAt(plan, report(bend, share), bend + 1).k, bend + 1);
  assert.equal(RS.stoppedAt(plan, report(bend, 0.5, { sub: '1' }), 0), null, 'still moving');
  assert.equal(RS.stoppedAt(plan, report(bend, 0.5, { A: 7 }), 0), null, 'not in the plan');
});

test('the card of a stopped part: where it stopped, and why it can not be finished', () => {
  const { plan, bend, report } = stoppedPart();
  const card = (k, share, over = {}, more = {}) => {
    const stop = RS.stoppedAt(plan, report(k, share), 0);
    return RS.resumeCard(plan, {
      stop,
      now: report(k, share, { state: 'Idle', ...over }),
      ...more,
    });
  };
  const [X, Z] = [plan.moves[bend].start.X, plan.moves[bend].to / 2].map((v) => v.toFixed(2));
  assert.deepEqual(card(bend, 0.5), {
    where: `Stopped in “Bend 2, bending”, with ${X} mm of wire fed, at Y 10.00 mm, Z ${Z}°, A 0.00°.`,
    why: '',
    note: "It is in the middle of a bend: don't move the pins, the disc or the head now. The bend goes on from there.",
  });
  /* the pins let go of it */
  const lost = card(bend, 0.5, { Y: 0 });
  assert.match(
    lost.why,
    /^It stopped in the middle of a bend, .* so this part can't be finished\./,
  );
  assert.equal(lost.note, '');
  /* between two bends the pins may be moved, but not the wire */
  const lift = bend - 1;
  assert.deepEqual([card(lift, 0.5, { Y: 0 }).why, card(lift, 0.5, { Y: 0 }).note], ['', '']);
  const { machineX } = report(lift, 0.5);
  assert.equal(
    card(lift, 0.5, { machineX: machineX + 1.2 }).why,
    'The wire was fed 1.20 mm on since. Jog X back by 1.20 mm first.',
  );
  assert.equal(
    card(lift, 0.5, { machineX: machineX - 0.5 }).why,
    'The wire was pulled back by 0.50 mm since. Jog X on by 0.50 mm first.',
  );
  assert.equal(card(lift, 0.5, { machineX: machineX + 0.04 }).why, '', 'a step of the motor');
  /* X itself is another number after the stop: the reset ends the G92 */
  assert.equal(card(lift, 0.5, { X: 0 }).why, '');
});

test('no card without a stopped part, and one that says so when nobody knows the place', () => {
  const { plan, bend, report } = stoppedPart(),
    now = report(bend, 0.5),
    stop = RS.stoppedAt(plan, now, 0);
  assert.equal(RS.resumeCard(plan, { now }), null, 'nothing was stopped');
  assert.equal(RS.resumeCard(plan, { stop, now, loaded: true }), null, 'its program is loaded');
  const start = report(0, 0);
  assert.equal(
    RS.resumeCard(plan, { stop: RS.stoppedAt(plan, start, 0), now: start }),
    null,
    'no wire is out: the part starts again',
  );
  const unknown = RS.resumeCard(plan, { stop: null, now });
  assert.match(unknown.why, /^The app doesn't know where exactly the part stopped/);
  assert.equal(unknown.where, '');
  assert.match(RS.wayHits({ prim: 'bend disc' }), /the wire would hit the bend disc\. Jog/);
  assert.match(RS.wayHits({ prim: null }), /the wire would hit the machine\. Jog/);
});

test('the status line', () => {
  const running = RS.stateOf(facts({ jobState: JOB.RUN, machineState: 'Run' }));
  assert.deepEqual(RS.statusLine(running, 0.426, true), { text: 'Running · 43%', level: 'ok' });
  assert.deepEqual(RS.statusLine(running, 0.426, false), { text: 'Running', level: 'ok' });
  const held = RS.stateOf(facts({ jobState: JOB.RUN, machineState: 'Hold', offPlan: true }));
  assert.deepEqual(RS.statusLine(held, 0.5, true), {
    text: 'Held: off the plan · 50%',
    level: 'err',
  });
  const done = RS.stateOf(facts({ jobState: JOB.DONE }));
  assert.deepEqual(RS.statusLine(done, 1, false), { text: 'Done', level: 'ok' });
  const off = RS.stateOf(facts({ connected: false, machineState: 'Disconnected' }));
  assert.deepEqual(RS.statusLine(off, 0, false), { text: 'Not connected', level: '' });
});
