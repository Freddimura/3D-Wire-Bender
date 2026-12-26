/* The feed monitor's decisions (app/feed-core.js): the feed-length check (slip, jam, top-up, too long), the rod
   joint and rod change rules, the probe move at the rod's tail, and the interlock decision (E-stop, lost or
   silent monitor, driver alarm, lid). This is protected machine code (CLAUDE.md, "Safety first"). */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  AXIS_NAMES,
  FEED,
  PAUSE,
  feedTarget,
  probeLine,
  lineStart,
  partLength,
  turnsHead,
  rodPosition,
  jointCheck,
  expectedJoint,
  crossesExpected,
  jointInside,
  scrapStep,
  feedCheck,
  rodChange,
  probeDue,
  axisList,
  blockReason,
  monitorMissing,
} = require('../app/feed-core.js');

/* the defaults of the feed card (FDEF in feed.js) */
const CFG = { tol: 0.1, maxFix: 2, toX2: 62.5, toX1: 155, push: true };
const lines = (...texts) => texts.map((t) => ({ t }));

test('feedTarget: only absolute feeds count', () => {
  assert.equal(feedTarget('G1X12.5F1500'), 12.5);
  assert.equal(feedTarget('N20G1X-3F900'), -3);
  assert.equal(feedTarget('G1X.5'), 0.5);
  assert.equal(feedTarget('G1Z45F3000'), null);
  for (const t of ['G92X0', 'N5G92X10', 'G10L20P1X0', 'G53G0X5', 'G28X0', 'G30X0', 'G91G1X5']) {
    assert.equal(feedTarget(t), null, t);
  }
  /* G92.1 clears offsets: not a G92 line, and it has no X */
  assert.equal(feedTarget('G92.1'), null);
  assert.equal(feedTarget('G91.1G1X4'), 4, 'G91.1 (arc mode) is not relative motion');
});

test("probeLine: every axis of the line comes along, at the line's own speed", () => {
  assert.equal(probeLine('G1X62.252Y0F1232'), 'G38.5X62.252Y0F1232');
  assert.equal(probeLine('N20G1X80Z-12.5A-90F3000'), 'G38.5X80Z-12.5A-90F3000');
  assert.equal(probeLine('G1X12.5F900'), 'G38.5X12.5F900');
  assert.equal(probeLine('G1X.5'), 'G38.5X0.5F1500', 'a line without a speed');
});

test("lineStart: every axis goes its share, so the pause is on the line's own way", () => {
  /* 2 mm of wire while the pins go from 8 mm down to 0: after a quarter of the wire a quarter of the way */
  assert.equal(lineStart('G1X62Y0F1232', 0.5, [60, 8, 30, 0]), 'X0.5Y-2');
  assert.equal(lineStart('G1X100Z-30A90', 25, [50, 0, 10, -10]), 'X25Z-20A50');
  assert.equal(lineStart('G1X100F1500', 40, [50, 10, 30, 90]), 'X40', 'a plain feed as before');
  assert.equal(lineStart('G1X52Y0', 9, [50, 8, 0, 0]), 'X2Y-8', 'never past the end of the line');
});

test('partLength: the furthest feed (the planner writes the extra feed after the part into it)', () => {
  const cmds = lines('G92X0', 'G1X40F1500', 'G1Z90', 'G1X120', 'G1X80', 'G91G1X500', 'G90');
  assert.equal(partLength(cmds), 120);
  assert.equal(partLength(lines('G1Z90')), 0, 'no feed: zero, never negative');
});

test('turnsHead: any non-zero A word', () => {
  assert.equal(turnsHead(lines('G1X10', 'G1A0', 'G1A-0.0')), false);
  assert.equal(turnsHead(lines('G1X10', 'G1A90')), true);
  assert.equal(turnsHead(lines('G1A-0.5')), true);
});

test('rodPosition: nothing until the tail passed the sensor, then the joint position', () => {
  assert.equal(rodPosition({ tailAt: null, joint: null, newRod: false }, 300, CFG), null);
  const rod = rodPosition({ tailAt: 100, joint: 674, newRod: false }, 170, CFG);
  assert.deepEqual(rod, {
    past: 70,
    toExit: 504,
    pastX2: true,
    pastX1: false,
    loose: false,
    newRod: false,
  });
  assert.equal(rodPosition({ tailAt: 100, joint: 674, newRod: true }, 255, CFG).loose, true);
});

test('rod joint: scrap first when the part would cross it', () => {
  const rod = rodPosition(
    { tailAt: 0, joint: 574, newRod: true },
    500,
    CFG,
  ); /* 74 mm to the nozzle */
  const base = { rod, turnsHead: false, tail3D: false };
  assert.equal(jointCheck({ ...base, partLength: 72 }), null, 'ends 2 mm before the joint');
  assert.deepEqual(jointCheck({ ...base, partLength: 73.5 }), {
    scrap: 77,
    why: 'the part would cross the joint between two rods',
  });
  assert.equal(
    jointCheck({ ...base, partLength: 200, resume: true }),
    null,
    'a resume program never feeds scrap',
  );
  assert.equal(jointCheck({ ...base, rod: null, partLength: 200 }), null, 'no tail seen yet');
  const gone = rodPosition({ tailAt: 0, joint: 574, newRod: true }, 600, CFG);
  assert.equal(jointCheck({ ...base, rod: gone, partLength: 200 }), null, 'joint already out');
});

test('rod joint: 3D parts are not made from the loose end of the old rod', () => {
  const rod = rodPosition({ tailAt: 0, joint: 574, newRod: true }, 200, CFG); /* past X1: loose */
  assert.equal(rod.loose, true);
  const part = { rod, partLength: 50, tail3D: false };
  assert.deepEqual(jointCheck({ ...part, turnsHead: true }), {
    scrap: 377,
    why: '3D parts are not made from the loose end of the old rod',
  });
  assert.equal(jointCheck({ ...part, turnsHead: false }), null, 'a flat part may use it');
  assert.equal(jointCheck({ ...part, turnsHead: true, tail3D: true }), null, 'allowed in the card');
});

test('rod joint: expected from the rod length before the tail is seen', () => {
  const at = {
    wire: 1,
    tailSeen: false,
    rodLen: 1000,
    used: 874,
    sensorToExit: 574,
    probeWin: 40,
  };
  const expected = expectedJoint(at);
  assert.deepEqual(expected, { tailIn: 126, toExit: 700 });
  assert.equal(expectedJoint({ ...at, tailSeen: true }), null);
  assert.equal(expectedJoint({ ...at, wire: 0 }), null, 'no wire at the sensor');
  assert.equal(expectedJoint({ ...at, wire: null }), null, 'no sensor');
  assert.equal(expectedJoint({ ...at, rodLen: 0 }), null, 'length unknown');
  assert.equal(expectedJoint({ ...at, used: 1041 }), null, 'longer than its setting');
  const part = { expected, partLength: 750, push: true };
  assert.equal(crossesExpected(part), true);
  assert.equal(crossesExpected({ ...part, partLength: 699 }), false, 'ends before it');
  assert.equal(crossesExpected({ ...part, resume: true }), false);
  assert.equal(
    crossesExpected({ ...part, push: false }),
    false,
    'without pushing there is no joint',
  );
  assert.equal(crossesExpected({ ...part, expected: null }), false);
});

test('rod joint: a tail that comes while a part is made', () => {
  const rod = rodPosition({ tailAt: 0, joint: 574, newRod: false }, 0, CFG);
  assert.equal(jointInside({ rod, left: 574, push: true }), false, 'ends at the joint');
  assert.equal(jointInside({ rod, left: 600, push: true }), true);
  assert.equal(jointInside({ rod, left: 600, push: false }), false);
  assert.equal(jointInside({ rod: null, left: 600, push: true }), false);
  const out = rodPosition({ tailAt: 0, joint: 574, newRod: true }, 580, CFG);
  assert.equal(jointInside({ rod: out, left: 600, push: true }), false, 'the joint is out');
});

test('scrap: up to the tail, up to the rod change, then the rest', () => {
  const cfg = { ...CFG, push: true, sensor: 'probe' };
  const at = (past, newRod = false) => rodPosition({ tailAt: 0, joint: 574, newRod }, past, CFG);
  /* the tail is not seen: one probe move, or short steps when the sensor can't stop the move */
  assert.deepEqual(scrapStep({ left: null, seek: 166 }, null, cfg), { seek: 166 });
  assert.deepEqual(scrapStep({ left: null, seek: 166 }, null, { ...cfg, sensor: 'pico' }), {
    seek: 20,
  });
  assert.equal(scrapStep({ left: null, seek: 0 }, null, cfg), null, 'the tail never came');
  /* the tail is there: the joint is 574 mm away, and the next rod is needed on the way */
  assert.deepEqual(scrapStep({ left: null, seek: 40 }, at(0), cfg), { feed: 64.5, left: 512.5 });
  assert.deepEqual(scrapStep({ left: 512.5, seek: 40 }, at(64.5), cfg), { pause: PAUSE.ROD });
  assert.deepEqual(scrapStep({ left: 512.5, seek: 40 }, at(64.5, true), cfg), {
    feed: 512.5,
    left: 0,
  });
  assert.equal(scrapStep({ left: 0, seek: 40 }, at(577, true), cfg), null);
});

test('feed check: within tolerance, top-up, too long, slip and jam', () => {
  assert.deepEqual(feedCheck(20, 19.95, CFG), { kind: FEED.OK, error: 20 - 19.95 });
  assert.equal(feedCheck(20, 20.05, CFG).kind, FEED.OK);
  /* the wire came up short: the rest is fed */
  const short = feedCheck(20, 18.5, CFG);
  assert.equal(short.kind, FEED.TOP_UP);
  assert.equal(short.error, 1.5);
  assert.equal(feedCheck(20, 18, CFG).kind, FEED.TOP_UP, 'exactly maxFix');
  /* too much wire: it can't go back, the part is flagged and the program goes on */
  assert.equal(feedCheck(20, 21, CFG).kind, FEED.TOO_LONG);
  assert.equal(feedCheck(20, 22, CFG).kind, FEED.TOO_LONG, 'exactly maxFix');
  /* further off: slipped or jammed, the program stops */
  assert.equal(feedCheck(20, 5, CFG).kind, FEED.SLIP_OR_JAM, 'slipped');
  assert.equal(feedCheck(20, 0, CFG).kind, FEED.SLIP_OR_JAM, 'jammed: the wheel did not turn');
  assert.equal(feedCheck(20, 22.5, CFG).kind, FEED.SLIP_OR_JAM, 'far too long');
  assert.equal(feedCheck(20, NaN, CFG).kind, FEED.SLIP_OR_JAM, 'no reading stops too');
});

test('rod change: pushing rods through one another', () => {
  const at = (past, newRod = false) => rodPosition({ tailAt: 0, joint: 574, newRod }, past, CFG);
  assert.equal(rodChange(null, 50, CFG), null, 'no tail seen: nothing to do');
  assert.equal(rodChange(at(10), 40, CFG), null, 'the joint stays behind the rear rolls');
  assert.deepEqual(rodChange(at(10), 60, CFG), { split: 54.5 }, 'stop 2 mm past the rear rolls');
  assert.deepEqual(rodChange(at(10), 53, CFG), { split: 53 }, 'never more than the feed itself');
  assert.deepEqual(rodChange(at(62.5), 1, CFG), { pause: PAUSE.ROD }, 'already past: change now');
  assert.equal(rodChange(at(100, true), 60, CFG), null, 'the next rod is in');
});

test('rod change: without pushing, the rod ends 5 mm before the front rolls', () => {
  const cfg = { ...CFG, push: false };
  const rod = rodPosition({ tailAt: 0, joint: 574, newRod: false }, 100, CFG);
  assert.equal(rodChange(rod, 49, cfg), null);
  assert.deepEqual(rodChange(rod, 51, cfg), { pause: PAUSE.ROD_END });
});

test('probe move at the rod tail: only when the tail is due and the sensor is on the probe input', () => {
  const due = {
    wire: 1,
    tailSeen: false,
    sensor: 'probe',
    rodLen: 1000,
    used: 950,
    len: 20,
    probeWin: 40,
  };
  assert.equal(probeDue(due), true);
  assert.equal(probeDue({ ...due, used: 900 }), false, 'more than the window left');
  assert.equal(probeDue({ ...due, wire: 0 }), false, 'no wire at the sensor');
  assert.equal(probeDue({ ...due, wire: null }), false, 'no sensor');
  assert.equal(probeDue({ ...due, tailSeen: true }), false, 'tail already seen');
  assert.equal(probeDue({ ...due, sensor: 'pico' }), false, 'sensor on the Pico');
  assert.equal(probeDue({ ...due, rodLen: 0 }), false, 'rod length unknown');
});

/* the monitor connected with nothing to report */
const CLEAR = { estop: false, stale: false, lost: false, connected: true, alarm: 0, lid: 0 };

test('interlock: nothing blocks when every input is clear', () => {
  assert.equal(blockReason(CLEAR), '');
  assert.equal(blockReason({ ...CLEAR, lid: -1 }), '', 'lid switch not fitted');
  assert.equal(
    blockReason({ ...CLEAR, connected: false }),
    '',
    'no monitor, chosen by the operator',
  );
});

test('interlock: E-stop, silent monitor, lost monitor, driver alarm and lid each block', () => {
  assert.equal(blockReason({ ...CLEAR, estop: true }), 'the E-stop is pressed');
  assert.equal(blockReason({ ...CLEAR, stale: true }), 'the feed monitor stopped answering');
  assert.equal(
    blockReason({ ...CLEAR, connected: false, lost: true }),
    'the feed monitor disconnected',
  );
  assert.equal(blockReason({ ...CLEAR, alarm: 4 }), 'driver alarm on Z bend');
  assert.equal(
    blockReason({ ...CLEAR, alarm: 0b1011 }),
    'driver alarm on X feed, Y lift, A rotate',
  );
  assert.equal(blockReason({ ...CLEAR, lid: 1 }), 'the lid is open');
});

test('interlock: the E-stop is named first, and the monitor inputs only count while it is connected', () => {
  const all = { estop: true, stale: true, lost: true, connected: true, alarm: 15, lid: 1 };
  assert.equal(blockReason(all), 'the E-stop is pressed');
  assert.equal(blockReason({ ...all, estop: false }), 'the feed monitor stopped answering');
  assert.equal(
    blockReason({ ...all, estop: false, stale: false }),
    'the feed monitor disconnected',
  );
  assert.equal(
    blockReason({ ...all, estop: false, stale: false, lost: false }),
    'driver alarm on X feed, Y lift, Z bend, A rotate',
  );
  /* gone() clears the alarm and lid when the monitor disconnects; stale ones would not block anyway */
  assert.equal(blockReason({ ...CLEAR, connected: false, alarm: 4, lid: 1 }), '');
});

test('axis names follow the bit order of the Pico alarm mask', () => {
  assert.deepEqual(AXIS_NAMES, ['X feed', 'Y lift', 'Z bend', 'A rotate']);
  assert.equal(axisList(1), 'X feed');
  assert.equal(axisList(8), 'A rotate');
  assert.equal(axisList(0), '');
  assert.equal(axisList(16), '', 'bits past the four drivers are ignored');
});

test('a program on the real machine needs the feed monitor; the simulator and a connected monitor pass', () => {
  assert.match(
    monitorMissing({ simulator: false, connected: false }),
    /feed monitor is not connected/,
  );
  assert.equal(monitorMissing({ simulator: false, connected: true }), '');
  assert.equal(monitorMissing({ simulator: true, connected: false }), '');
});
