/* Bring-up checklist (app/bringup-core.js): slow-mode overrides against the GRBL simulator, the automatic checks
   from machine snapshots, step locking, the stored record and the report. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { SimGrbl } = require('../app/grblsim.js');
const B = require('../app/bringup-core.js');

const T0 = Date.UTC(2026, 11, 12, 10, 0, 0);
const passAll = (rec, stepId) => {
  const step = B.STEPS.find((s) => s.id === stepId);
  return step.checks.reduce((r, c) => B.setCheck(r, c.id, B.CHECK_STATES.PASS, T0), rec);
};

test('slow mode bytes bring the simulator to the chosen feed and rapid override from any start', () => {
  for (const [pct, rapid] of [
    [25, 25],
    [10, 25],
    [37, 25],
    [50, 50],
    [80, 50],
    [100, 100],
  ]) {
    const g = new SimGrbl(() => {}, { manual: true, now: () => 0 });
    g.input(Buffer.from([0x91, 0x91, 0x91])); // someone turned the feed up to 130 % first
    g.input(Buffer.from(B.slowOverrides(pct)));
    assert.deepEqual(g.ov.slice(0, 2), [pct, rapid], `${pct} %`);
    assert.equal(B.isSlow(g.ov, pct), true);
  }
});

test('slow mode percentage is clamped to what GRBL can do', () => {
  assert.equal(B.clampPct(3), B.SLOW_MIN_PCT);
  assert.equal(B.clampPct(250), 100);
  assert.equal(B.clampPct('abc'), B.SLOW_DEFAULT_PCT);
  assert.equal(B.isSlow([100, 100, 100], 25), false);
  assert.equal(B.isSlow([25, 50, 100], 25), false, 'rapid still at 50 %');
  assert.equal(B.isSlow(null, 25), false);
});

test('inputs have to be seen both ways before their check passes', () => {
  const rec = B.fresh(T0);
  const snap = (feed, extra = {}) => ({
    connected: true,
    pins: '',
    feed: { connected: true, stale: false, lid: 0, alarm: 0, ...feed },
    ...extra,
  });
  rec.seen = B.observe(rec.seen, snap({ lid: 1 }));
  assert.ok(!B.autoPasses(rec, snap({ lid: 1 })).includes('lid'), 'open only');
  rec.seen = B.observe(rec.seen, snap({ lid: 0 }));
  assert.ok(B.autoPasses(rec, snap({})).includes('lid'));

  rec.seen = B.observe(rec.seen, snap({ estop: true }));
  rec.seen = B.observe(rec.seen, snap({ estop: false }));
  assert.ok(B.autoPasses(rec, snap({})).includes('estop'));

  for (const mask of [1, 2, 4]) rec.seen = B.observe(rec.seen, snap({ alarm: mask }));
  assert.ok(!B.autoPasses(rec, snap({})).includes('drivers'), 'three of four drivers');
  rec.seen = B.observe(rec.seen, snap({ alarm: 8 }));
  assert.ok(B.autoPasses(rec, snap({})).includes('drivers'));

  rec.seen = B.observe(rec.seen, snap({ counts: 100 }));
  rec.seen = B.observe(rec.seen, snap({ counts: 100 + B.ENCODER_MIN_COUNTS - 1 }));
  assert.ok(!B.autoPasses(rec, snap({})).includes('encoder'));
  rec.seen = B.observe(rec.seen, snap({ counts: 100 + B.ENCODER_MIN_COUNTS }));
  assert.ok(B.autoPasses(rec, snap({})).includes('encoder'));

  rec.seen = B.observe(rec.seen, snap({}, { pins: 'P' }));
  rec.seen = B.observe(rec.seen, snap({}, { pins: '' }));
  assert.ok(B.autoPasses(rec, snap({})).includes('wireSeen'));
});

test('a stale feed monitor does not count as an input change', () => {
  const rec = B.fresh(T0);
  const seen = B.observe(rec.seen, {
    connected: true,
    feed: { connected: true, stale: true, lid: 1, alarm: 15 },
  });
  assert.equal(seen.lidOpen, false);
  assert.equal(seen.alarmMask, 0);
});

test('board, setup, tests and calibration checks come from the snapshot', () => {
  const rec = B.fresh(T0);
  const snap = {
    connected: true,
    ver: '1.1h',
    opt: 'VL,15,128',
    ov: [25, 25, 100],
    homed: true,
    setupDate: T0 + 1000,
    tests: {
      stepsX: { v: 80 },
      stepsY: { v: 400 },
      stepsZ: { v: 44 },
      stepsA: { v: 20 },
      home: { spread: 0.01, n: 5 },
    },
    calBends: 3,
    feed: { connected: true, stale: false },
  };
  const ids = B.autoPasses(rec, snap);
  for (const id of [
    'connected',
    'firmware',
    'buffer',
    'slowOn',
    'homed',
    'setupSaved',
    'steps',
    'repeat',
    'cal',
    'picoUp',
  ])
    assert.ok(ids.includes(id), id);
  assert.ok(
    !B.autoPasses(rec, { ...snap, setupDate: T0 - 1 }).includes('setupSaved'),
    'a setup from before the bring-up',
  );
  assert.ok(!B.autoPasses(rec, { ...snap, connected: false }).includes('homed'));
  assert.ok(
    !B.autoPasses(rec, { ...snap, opt: 'VL' }).includes('buffer'),
    'no buffer size in [OPT:]',
  );
  assert.ok(
    !B.autoPasses(B.setCheck(rec, 'connected', 'skip', T0), snap).includes('connected'),
    'already set',
  );
});

test('steps unlock one after another; skip and fail are kept apart', () => {
  let rec = B.fresh(T0);
  let v = B.stepView(rec);
  assert.equal(v.current, 'power');
  assert.equal(v.steps[1].locked, true);
  rec = passAll(rec, 'power');
  v = B.stepView(rec);
  assert.equal(v.current, 'board');
  assert.equal(v.steps[1].locked, false);
  assert.equal(v.steps[2].locked, true);
  rec = B.skipStep(rec, 'board', T0);
  assert.equal(B.stepView(rec).steps[1].state, B.STEP_STATES.SKIPPED);
  rec = B.setCheck(rec, 'estop', B.CHECK_STATES.FAIL, T0);
  v = B.stepView(rec);
  assert.equal(v.steps[2].state, B.STEP_STATES.FAILED);
  assert.equal(v.current, 'safety');
  assert.equal(v.steps[3].locked, true, 'a failed step keeps the next ones locked');
  rec = B.redoStep(rec, 'safety');
  assert.equal(B.stepView(rec).steps[2].state, B.STEP_STATES.OPEN);
  for (const s of B.STEPS) rec = B.skipStep(rec, s.id, T0);
  assert.equal(B.stepView(rec).finished, true);
});

test('redo forgets the inputs seen for that step', () => {
  let rec = B.fresh(T0);
  rec.seen = { ...rec.seen, lidOpen: true, lidClosed: true, wireOn: true };
  rec = B.redoStep(rec, 'safety');
  assert.equal(rec.seen.lidOpen, false);
  assert.equal(rec.seen.wireOn, true);
});

test('the stored record is cleaned: unknown checks, bad states and junk are dropped', () => {
  const rec = B.cleanBringup({
    started: T0,
    pct: 5,
    checks: {
      wiring: { s: 'pass', t: T0 },
      bogus: { s: 'pass' },
      lid: { s: 'maybe' },
      estop: { s: 'fail', t: 'x', auto: 1 },
    },
    seen: { lidOpen: 'yes', wireOn: true, alarmMask: 255, countsMin: 10, countsMax: 5 },
    notes: { power: 'x'.repeat(900), nope: 'y' },
  });
  assert.equal(rec.pct, B.SLOW_MIN_PCT);
  assert.deepEqual(Object.keys(rec.checks).sort(), ['estop', 'wiring']);
  assert.deepEqual(rec.checks.estop, { s: 'fail', t: 0, auto: true });
  assert.equal(rec.seen.lidOpen, false);
  assert.equal(rec.seen.wireOn, true);
  assert.equal(rec.seen.alarmMask, 15);
  assert.equal(rec.seen.countsMin, null);
  assert.equal(rec.notes.power.length, 500);
  assert.equal(rec.notes.nope, undefined);
  assert.deepEqual(B.cleanBringup(null), B.fresh());
  assert.deepEqual(
    B.cleanBringup(JSON.parse(JSON.stringify(rec))),
    rec,
    'a cleaned record reads back the same',
  );
});

test('the report lists every check, the measured values and what is still not verified', () => {
  let rec = B.fresh(T0);
  rec = passAll(rec, 'power');
  rec = B.setCheck(rec, 'connected', 'pass', T0, true);
  rec = B.setCheck(rec, 'estop', 'pass', T0, true);
  rec = B.setCheck(rec, 'lid', 'skip', T0);
  rec = { ...rec, notes: { safety: 'Lid switch not fitted yet' } };
  const txt = B.buildReport(
    rec,
    {
      ver: '1.1h',
      opt: 'VL,15,128',
      tests: { stepsX: { v: 80.125 }, home: { spread: 0.012, n: 5 } },
    },
    T0,
  );
  assert.match(txt, /^# Bring-up report, 2026-12-12/);
  assert.match(txt, /## Before power-on: PASS/);
  assert.match(txt, /PASS: Connected to the board \(2026-12-12, seen by the app\)/);
  assert.match(txt, /SKIPPED \(not verified\): Lid/);
  assert.match(txt, /Note: Lid switch not fitted yet/);
  assert.match(txt, /Firmware: 1\.1h/);
  assert.match(txt, /Receive buffer: 128 bytes/);
  assert.match(txt, /\$100 \(X\) measured: 80\.125/);
  assert.match(txt, /Homing spread: 0\.012 over 5 homings/);
  assert.match(txt, /- Verified: E-stop second contact on LIM X/);
  assert.match(txt, /- Still open: Lid switch/);
  for (const s of B.STEPS) for (const c of s.checks) assert.ok(txt.includes(c.text), c.id);
});

test('the home sensor fix gives a gap the inductive sensors can switch at (under 1 mm)', () => {
  const fix = B.STEPS.flatMap((s) => s.fixes).find((f) => /home sensor/i.test(f));
  assert.ok(fix, 'a fix for an unseen home sensor');
  assert.doesNotMatch(fix, /1\.5 mm/);
  assert.match(fix, /0\.3–0\.5 mm/);
});

test('an ESP32 board: the checklist asks about a restart on connect and where homing leaves machine zero', () => {
  const step = (id) => B.STEPS.find((s) => s.id === id);
  const check = (stepId, id) => step(stepId).checks.find((c) => c.id === id);
  assert.equal(check('board', 'noReset').verifies, 'ESP32 reset on connect');
  assert.equal(check('setup', 'homeZero').verifies, 'Machine zero after homing');
  assert.ok(step('board').fixes.some((f) => /Grbl_Esp32/.test(f) && /127 bytes/.test(f)));
  assert.ok(step('board').fixes.some((f) => /restarts each time it is connected/.test(f)));
  assert.ok(step('setup').fixes.some((f) => /pull-off point/.test(f)));
  /* manual checks: the app never ticks them by itself */
  assert.equal(check('board', 'noReset').auto, undefined);
  assert.equal(check('setup', 'homeZero').auto, undefined);
});

test('Rabbit GRBL [OPT:MPH] without RX buffer size passes the automatic buffer check', () => {
  const rec = B.fresh(T0);
  assert.ok(
    B.autoPasses(rec, { connected: true, opt: 'MPH', rabbit: true }).includes('buffer'),
    'passes when rabbit is true and opt is present',
  );
  assert.ok(
    !B.autoPasses(rec, { connected: true, opt: 'MPH', rabbit: false }).includes('buffer'),
    'still fails for unknown firmware without RX buffer size',
  );
});
