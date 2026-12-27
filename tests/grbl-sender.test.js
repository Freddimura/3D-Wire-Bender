/* The GRBL sender (app/grbl-sender.js) streaming to the built-in GRBL simulator on a fake clock: the
   character-counting protocol, feed hold, Stop, alarms, resets, a lost board and the interlocks. This is
   protected machine code (CLAUDE.md, "Safety first"), so every rule it keeps has a test here. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { SimGrbl } = require('../app/grblsim.js');
const {
  RT,
  JOB,
  JOB_EVENTS,
  nextJobState,
  DROPPED,
  asciiOnly,
  movesAxis,
  isMotion,
  formatDuration,
  parseProgram,
  refusedReason,
  isWelcome,
  createSender,
} = require('../app/grbl-sender.js');

const RX = 127;

/* A sender wired to a simulator. Time only moves in step(); the board's answers arrive at the next tick,
   like the real serial port, which hands them over after the write returns. */
function rig(opt = {}) {
  let now = 0;
  let nextId = 0;
  /** @type {{id: number, at: number, fn: () => void, period: number}[]} */
  let timers = [];
  let pending = '';
  let answering = true;
  const sim = new SimGrbl(
    (text) => {
      if (answering) pending += text;
    },
    { manual: true, now: () => now, ...opt.sim },
  );
  const written = [];
  const logs = [];
  const toasts = [];
  const events = [];
  let peakInFlight = 0;
  const env = {
    cfg: () => ({ proto: opt.proto || 'count', rx: opt.rx || RX, verbose: false }),
    log: (text, kind) => logs.push({ text, kind }),
    toast: (text) => toasts.push(text),
    interlock: () => r.blocked,
    jobBlock: () => r.notHomed,
    feed: () => opt.feed || {},
    errorText: (code) => (code === 20 ? 'Unsupported command' : ''),
    alarmText: () => '',
    now: () => now,
    setTimeout: (fn, ms) => {
      timers.push({ id: ++nextId, at: now + ms, fn, period: 0 });
      return nextId;
    },
    setInterval: (fn, ms) => {
      timers.push({ id: ++nextId, at: now + ms, fn, period: ms });
      return nextId;
    },
    clearInterval: (id) => {
      timers = timers.filter((t) => t.id !== id);
    },
    on: {
      ended: (state) => events.push('ended:' + state),
      finished: () => events.push('finished'),
      alarm: (code) => events.push('alarm:' + code),
      noResponse: () => events.push('noResponse'),
    },
  };
  const sender = createSender(env);
  const link = {
    name: 'test',
    open: async () => {},
    close: async () => {},
    write(bytes) {
      const inFlight = sender.G.inflight.reduce((a, b) => a + b.len, 0);
      peakInFlight = Math.max(peakInFlight, inFlight);
      written.push(...bytes);
      sim.input(bytes);
    },
  };
  function runDue() {
    for (const t of timers.filter((x) => x.at <= now)) {
      if (t.period) t.at += t.period;
      else timers = timers.filter((x) => x !== t);
      t.fn();
    }
  }
  const r = {
    sim,
    sender,
    G: sender.G,
    link,
    written,
    logs,
    toasts,
    events,
    blocked: '',
    notHomed: '',
    get peakInFlight() {
      return peakInFlight;
    },
    /* stop (false) or restart (true) everything the board says, like a frozen board or a pulled cable */
    answer(on) {
      answering = on;
    },
    deliver() {
      while (pending) {
        const text = pending;
        pending = '';
        link.onData(text);
      }
    },
    /* advance the clock in 20 ms ticks: the board moves, due timers run, answers arrive */
    step(ms) {
      for (let k = 0; k < ms; k += 20) {
        now += 20;
        sim.tick();
        runDue();
        r.deliver();
      }
      return r;
    },
    /* the page is busy for ms: the board goes on, but no timer runs and nothing is read until it is over.
       A repeating timer then fires once, as setInterval does, not once for every time it missed */
    freeze(ms) {
      for (let k = 0; k < ms; k += 20) {
        now += 20;
        sim.tick();
      }
      for (const t of timers) if (t.period) t.at = Math.max(t.at, now);
      runDue();
      r.deliver();
      return r;
    },
    /* step until cond() holds, at most ms */
    until(cond, ms = 60000) {
      for (let k = 0; k < ms && !cond(); k += 20) r.step(20);
      assert.ok(cond(), 'condition not reached in ' + ms + ' ms');
      return r;
    },
    rt: (code) => written.includes(code),
    clearWritten() {
      written.length = 0;
    },
  };
  return r;
}

/* connect, read the banner and unlock (the simulator boots locked in Alarm with homing on) */
async function connected(opt) {
  const r = rig(opt);
  assert.equal(await r.sender.open(r.link, 115200), true);
  r.deliver();
  r.step(2000);
  r.sender.send('$X', { quiet: true });
  r.until(() => r.G.st === 'Idle');
  return r;
}

/* a job record as control.js startJob makes it, and the first pump */
function start(r, text, extra = {}) {
  const { cmds, raw } = parseProgram(text, true);
  r.G.job = {
    name: 'test part',
    raw,
    cmds,
    idx: 0,
    sent: 0,
    acked: 0,
    errors: 0,
    done: {},
    state: 'run',
    t0: 0,
    end: 0,
    check: false,
    finishing: 0,
    settled: false,
    skip: null,
    stepMode: false,
    gate: 0,
    meta: {},
    ...extra,
  };
  r.sender.pump();
  return r.G.job;
}

const moves = (n) =>
  ['G21 G90 G94'].concat(Array.from({ length: n }, (_, i) => `G1 X${i + 1} F6000`)).join('\n');

test('helpers: ASCII only, which lines move, durations and program parsing', () => {
  /* the named realtime bytes (GRBL 1.1) */
  assert.equal(RT.JOG_CANCEL, 0x85);
  assert.deepEqual([RT.FEED_100, RT.FEED_PLUS_10, RT.FEED_MINUS_10], [0x90, 0x91, 0x92]);
  for (const code of [RT.FEED_100, RT.FEED_PLUS_10, RT.FEED_MINUS_10]) {
    assert.ok(code >= RT.OVERRIDE_FIRST && code <= RT.OVERRIDE_LAST);
  }
  assert.equal(asciiOnly('G1 X−5 (90°)'), 'G1 X-5 (90 deg)');
  assert.equal(movesAxis('G1 X5'), true);
  assert.equal(movesAxis('$J=G91 Y1 F100'), true);
  assert.equal(movesAxis('$H'), true);
  for (const line of ['G28', 'g30', 'G28 X0', 'G91 G28', 'N5G30', 'G 28', 'G28.0'])
    assert.equal(movesAxis(line), true, line);
  for (const line of ['G28.1', 'G30.1', '$28=1', 'G4 P28', 'G2'])
    assert.equal(movesAxis(line), false, line);
  assert.equal(movesAxis('G92 X0'), false);
  assert.equal(movesAxis('$100=70'), false);
  assert.equal(isMotion('N10G1X5'), true);
  assert.equal(isMotion('G4 P1'), false);
  assert.equal(formatDuration(75), '1:15');
  assert.equal(formatDuration(3725), '1:02:05');
  const p = parseProgram('%\n(comment)\ng1 x5 ; note\n\nG0 Y1 °\n', true);
  assert.deepEqual(
    p.cmds.map((c) => [c.t, c.ln]),
    [
      ['G1X5', 2],
      ['G0Y1DEG', 4],
    ],
  );
  assert.equal(p.nonAscii, 1);
});

test('realtime characters in a comment that is not closed never reach the board', async () => {
  const text = 'G21 G90 G94\nG1 X30 F600\nG4 P0.1 (ready? go! ~ on\nG1\tX31\u0018';
  const p = parseProgram(text, false);
  assert.deepEqual(
    p.cmds.map((c) => c.t),
    ['G21 G90 G94', 'G1 X30 F600', 'G4 P0.1 (READY GO  ON', 'G1X31'],
  );
  assert.equal(p.nonAscii, 2, 'both lines are reported');
  assert.equal(parseProgram('G1 X5 (all right? yes!)\nG1\tX6', false).nonAscii, 0);

  /* a held part stays held: the ~ in a line streamed after it would have been a cycle start */
  const r = await connected();
  r.clearWritten();
  const j = start(r, text);
  r.until(() => j.idx === j.cmds.length);
  assert.equal(r.rt(RT.CYCLE_START), false);
  assert.equal(r.rt(RT.FEED_HOLD), false);
  assert.equal(r.rt(RT.SOFT_RESET), false);
});

test('a typed line cannot carry a cycle start past the interlock', async () => {
  const r = await connected();
  r.blocked = 'the lid is open';
  r.clearWritten();
  r.sender.send('G4 P0 ~');
  r.sender.send('~');
  assert.equal(r.rt(RT.CYCLE_START), false);
});

test('a long program streams to the end without overfilling the receive buffer', async () => {
  const r = await connected();
  const j = start(r, moves(80));
  r.until(() => j.state === 'done');
  assert.equal(r.sim.rxLost, 0, 'no byte was dropped by a full receive buffer');
  assert.ok(r.peakInFlight <= RX, `at most ${RX} bytes in flight (peak ${r.peakInFlight})`);
  assert.ok(r.peakInFlight > 64, 'character counting keeps several lines in flight');
  assert.equal(j.acked, j.cmds.length);
  assert.equal(j.errors, 0);
  assert.deepEqual(r.events, ['finished', 'ended:done']);
  assert.ok(Math.abs(r.sim.pos[0] - 80) < 1e-6, 'the machine ends at the last line');
});

test('a receive buffer set larger than the board has does not overfill it', async () => {
  const r = await connected({ rx: 4096 });
  r.sender.send('$I', { quiet: true });
  r.until(() => r.G.opt !== '');
  assert.equal(r.sender.rxLimit(), 127, 'the simulator reports 128 bytes');
  assert.ok(
    r.logs.some((l) => /Streaming uses 127 bytes, not the 4096 in Setup/.test(l.text)),
    'the console says so',
  );
  const j = start(r, moves(80));
  r.until(() => j.state === 'done');
  assert.equal(r.sim.rxLost, 0, 'no byte was dropped');
  assert.ok(r.peakInFlight <= 127, `peak ${r.peakInFlight}`);
  assert.equal(j.errors, 0);
});

test('the receive buffer limit: stock GRBL until the board reports, then the smaller of Setup and board', async () => {
  const r = await connected({ rx: 4096 });
  r.G.opt = '';
  assert.equal(r.sender.rxLimit(), 127, 'not reported yet');
  r.G.opt = 'V,15,256';
  assert.equal(r.sender.rxLimit(), 255, 'a larger board');
  r.G.opt = 'V';
  assert.equal(r.sender.rxLimit(), 127, 'a report without the buffer');
  const small = await connected({ rx: 64 });
  small.G.opt = 'V,15,256';
  assert.equal(small.sender.rxLimit(), 64, 'Setup can only make it smaller');
});

test("'ping' sends one line at a time", async () => {
  const r = await connected({ proto: 'ping' });
  let most = 0;
  const write = r.link.write;
  r.link.write = (bytes) => {
    write(bytes);
    most = Math.max(most, r.G.inflight.length);
  };
  const j = start(r, moves(10));
  r.until(() => j.state === 'done');
  assert.equal(most, 1);
});

test('a program that does not end in M30 stays running until the machine is idle', async () => {
  const r = await connected();
  const j = start(r, 'G21 G90 G94\nG1 X40 F600');
  r.until(() => j.acked === j.cmds.length);
  assert.equal(j.state, 'run', 'every line is answered but the move is still being made');
  r.until(() => j.state === 'done');
  assert.ok(Math.abs(r.sim.pos[0] - 40) < 1e-6);
});

test('an error on a program line pauses the part and holds the machine', async () => {
  const r = await connected();
  const j = start(r, 'G21 G90 G94\nG1 X30 F600\nG5 X1\nG1 X31 F600');
  r.until(() => j.errors === 1);
  assert.equal(j.state, 'paused');
  assert.ok(r.rt(RT.FEED_HOLD), 'feed hold sent');
  assert.equal(j.done[2], 2, 'the refused line is marked');
  assert.ok(r.logs.some((l) => /Program paused at line 3/.test(l.text)));
  r.step(500);
  assert.equal(r.G.st, 'Hold');
});

test('after GRBL refuses a line, Resume waits for the operator to confirm; Stop always works', async () => {
  const r = await connected();
  const j = start(r, 'G21 G90 G94\nG1 X30 F600\nG5 X1\nG1 X31 F600');
  r.until(() => j.errors === 1);
  r.until(() => r.G.st === 'Hold');
  assert.deepEqual(j.refused, [{ ln: 2, line: 'G5X1' }]);
  assert.match(refusedReason(j), /GRBL refused line 3 \(G5X1\) and skipped it/);
  assert.ok(r.logs.some((l) => /Resume first asks you to confirm/.test(l.text)));
  /* Resume, the cycle start button or a typed ~: refused until confirmed */
  r.clearWritten();
  r.sender.pauseJob();
  assert.equal(j.state, 'paused', 'still paused');
  assert.equal(r.rt(RT.CYCLE_START), false, 'no cycle start sent');
  assert.equal(r.sender.realtime(RT.CYCLE_START), false);
  assert.ok(r.toasts.some((t) => /^Resume refused: GRBL refused line 3/.test(t)));
  /* confirmed: the part goes on without that line */
  r.sender.confirmRefused();
  assert.equal(refusedReason(j), '');
  assert.ok(r.logs.some((l) => /Carrying on without line 3 \(G5X1\): confirmed/.test(l.text)));
  r.sender.pauseJob();
  assert.equal(j.state, 'run');
  r.until(() => j.state === 'done');
});

test('Stop ends a part GRBL refused a line of, without any confirmation', async () => {
  const r = await connected();
  const j = start(r, 'G21 G90 G94\nG1 X30 F600\nG5 X1\nG1 X31 F600');
  r.until(() => j.errors === 1);
  r.sender.stopJob();
  r.until(() => j.state === 'stopped');
});

test('a refused line in check mode ($C) needs no confirmation', async () => {
  const r = await connected();
  const j = start(r, 'G21 G90 G94\nG5 X1\nG1 X31 F600', { check: true });
  r.until(() => j.errors === 1);
  assert.equal(refusedReason(j), '');
});

test('Pause holds, Resume continues, and an interlock refuses the Resume', async () => {
  const r = await connected();
  const j = start(r, moves(30));
  r.step(300);
  r.sender.pauseJob();
  assert.equal(j.state, 'paused');
  r.until(() => r.G.st === 'Hold');
  r.blocked = 'E-stop is pressed';
  r.clearWritten();
  r.sender.pauseJob();
  assert.equal(j.state, 'paused', 'still paused');
  assert.equal(r.rt(RT.CYCLE_START), false, 'no cycle start sent');
  assert.ok(r.toasts.includes('Resume refused: E-stop is pressed'));
  r.blocked = '';
  r.sender.pauseJob();
  assert.equal(j.state, 'run');
  r.until(() => j.state === 'done');
});

test('a part whose machine lost its home (driver alarm) cannot be resumed until homed', async () => {
  const r = await connected();
  const j = start(r, moves(30));
  r.step(300);
  /* the driver alarm: feed.js holds the part and forgets the home */
  r.blocked = 'driver alarm on Z bend';
  r.sender.pauseJob();
  r.until(() => r.G.st === 'Hold');
  r.notHomed = 'the machine is not homed';
  /* the operator power-cycles the driver: the alarm clears, the position stays lost */
  r.blocked = '';
  r.clearWritten();
  r.sender.pauseJob();
  assert.equal(j.state, 'paused', 'still paused');
  assert.equal(r.rt(RT.CYCLE_START), false, 'no cycle start sent');
  assert.ok(r.toasts.includes('Resume refused: the machine is not homed'));
  /* Stop still works */
  r.sender.stopJob();
  r.until(() => j.state === 'stopped');
});

test('a move to a stored position (G28, G30) obeys the interlock like any other move', async () => {
  const r = await connected();
  r.blocked = 'the lid is open';
  r.clearWritten();
  assert.equal(r.sender.send('G28'), false);
  assert.equal(r.sender.send('G30'), false);
  assert.deepEqual(r.written, [], 'nothing went to the board');
  assert.ok(r.toasts.includes('Not moving: the lid is open'));
  assert.equal(r.sender.send('G28.1'), true, 'storing a position moves nothing');
  r.blocked = '';
  assert.equal(r.sender.send('G28'), true);
});

test('cycle start without a program is not tied to homing', async () => {
  const r = await connected();
  r.notHomed = 'the machine is not homed';
  r.clearWritten();
  assert.equal(r.sender.realtime(RT.CYCLE_START), true);
  assert.equal(r.rt(RT.CYCLE_START), true);
});

test('the work offset counts as known once the board reports it, and is forgotten on reconnect', async () => {
  const r = await connected();
  r.until(() => r.G.wcoSeen === true, 5000);
  assert.equal(r.G.wco.length >= 4, true);
  await r.sender.close();
  assert.equal(await r.sender.open(r.link, 115200), true);
  assert.equal(r.G.wcoSeen, false);
});

test('Stop holds, resets once the board holds still, and drops what was buffered', async () => {
  const r = await connected();
  const j = start(r, moves(60));
  r.step(400);
  let dropped = 0;
  r.G.queue.push({ line: '$G', src: 'user', cb: (ok, code) => code === DROPPED && dropped++ });
  r.clearWritten();
  r.sender.stopJob();
  assert.equal(j.state, 'stopping');
  assert.equal(r.G.queue.length, 0, 'nothing more is streamed');
  assert.equal(r.written[0], RT.FEED_HOLD);
  r.until(() => j.state === 'stopped' && r.G.inflight.length === 0);
  assert.ok(r.rt(RT.SOFT_RESET), 'soft reset after the hold');
  assert.equal(dropped, 0, 'the queue was cleared before the reset');
  /* the part ends once: its run log entry is closed and the console says so */
  assert.deepEqual(
    r.events.filter((e) => e.startsWith('ended')),
    ['ended:stopped'],
  );
  assert.equal(r.logs.filter((l) => l.text === 'Program stopped.').length, 1);
  const at = r.sim.pos[0];
  r.step(1000);
  assert.equal(r.sim.pos[0], at, 'the machine does not move after Stop');
});

test('Stop resets after 3 s even if the board never reports the hold', async () => {
  const r = await connected();
  const j = start(r, moves(60));
  r.step(400);
  r.answer(false);
  r.clearWritten();
  r.sender.stopJob();
  r.step(2900);
  assert.equal(r.rt(RT.SOFT_RESET), false);
  r.step(200);
  assert.ok(r.rt(RT.SOFT_RESET));
  assert.equal(j.state, 'stopped');
  assert.deepEqual(r.events, ['ended:stopped']);
});

test('an alarm pauses a running part and reports the code', async () => {
  const r = await connected();
  const j = start(r, moves(40));
  r.step(300);
  r.link.onData('ALARM:1\r\n');
  assert.equal(j.state, 'paused');
  assert.equal(r.G.st, 'Alarm');
  assert.equal(r.G.homed, false);
  assert.ok(r.events.includes('alarm:1'));
});

test('a board reset mid-part stops the part and fails every waiting line', async () => {
  const r = await connected();
  const j = start(r, moves(60));
  r.step(300);
  const answers = [];
  r.sender.send('$G', { cb: (ok, code) => answers.push([ok, code]), quiet: true });
  r.sim.reset();
  r.deliver();
  assert.equal(j.state, 'stopped');
  assert.equal(r.G.inflight.length + r.G.queue.length, 0);
  assert.deepEqual(answers, [[false, DROPPED]]);
  assert.ok(r.events.includes('ended:stopped'));
  assert.ok(r.logs.some((l) => /buffered commands were dropped/.test(l.text)));
});

test('the welcome line of GRBL and of Rabbit GRBL counts as a restart, nothing else does', () => {
  assert.equal(isWelcome("Grbl 1.1h ['$' for help]"), true);
  assert.equal(isWelcome('Rabbit GRBL v1.6.2 Build 20260322'), true, 'RabbitGRBL Report.cpp');
  for (const line of [
    '[VER:1.1h.20260322]',
    '[MSG:Rabbit GRBL]',
    '[OPT:MPH]',
    'Rabbit',
    'Grbl',
    'ok',
    'ets Jul 29 2019 12:21:46',
  ])
    assert.equal(isWelcome(line), false, line);
});

test('a Rabbit GRBL board that restarts mid-part is seen: the part stops and every waiting line fails', async () => {
  /* Rabbit GRBL says "Rabbit GRBL v1.6.2 Build …" where stock GRBL says "Grbl 1.1h". The sender waited for
     "Grbl", so after a restart it kept counting lines the board had forgotten and credited their answers */
  const r = await connected({ sim: { rabbit: true } });
  const j = start(r, moves(60));
  r.step(300);
  assert.ok(r.G.inflight.length > 0);
  const answers = [];
  r.sender.send('$G', { cb: (ok, code) => answers.push([ok, code]), quiet: true });
  r.sim.reset();
  r.deliver();
  assert.equal(j.state, 'stopped');
  assert.equal(r.G.inflight.length + r.G.queue.length, 0);
  assert.deepEqual(answers, [[false, DROPPED]]);
  assert.ok(r.logs.some((l) => /buffered commands were dropped/.test(l.text)));
  /* and the next question is answered to the one who asked it */
  r.step(400);
  const later = [];
  r.sender.send('$G', { cb: (ok) => later.push(ok), quiet: true });
  r.step(200);
  assert.deepEqual(later, [true]);
});

test('a board that was still starting when the app asked for its settings is asked again after its welcome line', async () => {
  /* an ESP32 that restarts when the port opens is silent for a moment: the $$ the app sends 1.5 s after
     connecting is lost. The welcome line fails it, and the settings would stay unread until the pre-flight check */
  const r = rig({ sim: { rabbit: true } });
  assert.equal(await r.sender.open(r.link, 115200), true);
  r.answer(false);
  r.step(1800);
  r.answer(true);
  assert.deepEqual(r.G.settings, {});
  r.sim.reset();
  r.deliver();
  assert.equal(
    r.G.inflight.length + r.G.queue.length,
    0,
    'the lost lines are not counted any more',
  );
  r.step(600);
  assert.equal(r.G.settings[22], '1', 'settings read');
  assert.equal(r.G.ver, '1.1h.20260322');
});

test('the Rabbit GRBL version line names no firmware and its options no buffer: streaming keeps the stock 127 bytes', async () => {
  const r = await connected({ sim: { rabbit: true } });
  r.sender.send('$I', { quiet: true });
  r.step(200);
  assert.equal(r.G.ver, '1.1h.20260322');
  assert.equal(r.G.opt, 'MPH');
  assert.match(
    r.G.welcome,
    /^Rabbit GRBL v1\.6\.2 Build 20260322$/,
    'the name is only in the welcome line',
  );
  const j = start(r, moves(120));
  r.until(() => j.state === 'done', 600000);
  assert.ok(r.peakInFlight <= 127, `peak ${r.peakInFlight}`);
});

test('a board that stops answering mid-part is held and the part paused', async () => {
  const r = await connected();
  const j = start(r, moves(60));
  r.step(300);
  r.answer(false);
  r.clearWritten();
  r.step(4400);
  assert.equal(r.G.st, 'No response');
  assert.equal(j.state, 'paused');
  assert.ok(r.rt(RT.FEED_HOLD));
  assert.ok(r.events.includes('noResponse'));
});

test('a page that froze is not taken for a board that stopped answering', async () => {
  const r = await connected();
  /* idle: the machine stays Idle, so a start right after the freeze is not refused */
  r.freeze(10_000);
  assert.equal(r.G.st, 'Idle');
  const j = start(r, moves(60));
  r.step(300);
  r.clearWritten();
  r.freeze(10_000);
  assert.equal(j.state, 'run');
  assert.equal(r.rt(RT.FEED_HOLD), false);
  assert.equal(r.events.includes('noResponse'), false);
  r.until(() => j.state === 'done', 600000);
});

test('a board that went silent during a freeze still pauses the part, 4 s after the freeze', async () => {
  const r = await connected();
  const j = start(r, moves(60));
  r.step(300);
  r.answer(false);
  r.clearWritten();
  r.freeze(10_000);
  r.step(3600);
  assert.equal(j.state, 'run');
  r.step(800);
  assert.equal(r.G.st, 'No response');
  assert.equal(j.state, 'paused');
  assert.ok(r.rt(RT.FEED_HOLD));
});

test('freeze after freeze does not put off the pause for a silent board', async () => {
  const r = await connected();
  const j = start(r, moves(60));
  r.step(300);
  r.answer(false);
  let waited = 0;
  while (j.state === 'run' && waited < 60_000) {
    r.freeze(1200);
    waited += 1200;
  }
  assert.equal(j.state, 'paused');
  assert.ok(waited <= 6000, `paused after ${waited} ms`);
});

test('a lost link stops the part and fails every waiting line', async () => {
  const r = await connected();
  const j = start(r, moves(60));
  r.step(300);
  let failed = 0;
  r.G.inflight[0].cb = (ok, code) => code === DROPPED && failed++;
  r.link.onClose('USB cable unplugged');
  assert.equal(r.G.connected, false);
  assert.equal(j.state, 'stopped');
  assert.equal(failed, 1);
  assert.deepEqual(r.events, ['ended:stopped']);
});

test('nothing typed or clicked slips in between the lines of a running program', async () => {
  const r = await connected();
  const j = start(r, moves(40));
  r.step(200);
  assert.equal(r.sender.send('G0 X0'), false);
  assert.equal(r.sender.send('$X'), false);
  assert.ok(r.toasts.includes('A program is running or paused. Stop it first.'));
  assert.equal(r.sender.send('$G', { quiet: true }), true, 'read-only reports still go');
  assert.equal(r.sender.send('$$', { quiet: true }), true);
  r.sender.pauseJob();
  assert.equal(r.sender.send('G0 X0'), false, 'not while paused either');
  assert.equal(j.state, 'paused');
});

test('an interlock refuses every move from outside a program, but not reports or settings', async () => {
  const r = await connected();
  r.blocked = 'the lid is open';
  assert.equal(r.sender.send('G0 X5'), false);
  assert.equal(r.sender.send('$J=G91 Z5 F500'), false);
  assert.equal(r.sender.send('$H'), false);
  assert.ok(r.toasts.includes('Not moving: the lid is open'));
  assert.equal(r.sender.send('$G', { quiet: true }), true);
  assert.equal(r.sender.send('G92 X0', { quiet: true }), true);
  r.step(200);
  assert.equal(r.sim.pos[0], 0);
});

test('the feed monitor can hold the stream or put its own lines first', async () => {
  let holding = true;
  const sent = [];
  const r = await connected({
    feed: {
      gate: (job, cmd) => {
        if (holding) return { hold: true };
        if (cmd.t === 'G1X2F6000' && !sent.length) {
          sent.push(cmd.t);
          return { lines: ['G4P0'] };
        }
        return null;
      },
    },
  });
  const j = start(r, moves(3));
  r.step(500);
  assert.equal(j.sent, 0, 'held by the feed monitor');
  holding = false;
  r.sender.pump();
  r.until(() => j.state === 'done');
  const lines = new TextDecoder().decode(new Uint8Array(r.written)).split('\n');
  assert.ok(lines.indexOf('G4P0') >= 0 && lines.indexOf('G4P0') < lines.indexOf('G1X2F6000'));
});

test('a refused feed-monitor line holds the part', async () => {
  let once = true;
  const r = await connected({
    feed: {
      gate: () => {
        if (!once) return null;
        once = false;
        return { lines: ['G5'] };
      },
    },
  });
  const j = start(r, moves(10));
  r.until(() => j.errors === 1);
  assert.equal(j.state, 'paused');
  assert.ok(r.rt(RT.FEED_HOLD));
});

test('step mode sends one move per press', async () => {
  const r = await connected();
  const j = start(r, moves(5), { stepMode: true });
  r.step(500);
  assert.equal(j.sent, 1, 'only the setup line (G21 G90 G94), no move yet');
  j.gate = 1;
  r.sender.pump();
  r.step(500);
  assert.equal(j.sent, 2);
  assert.ok(Math.abs(r.sim.pos[0] - 1) < 1e-6);
});

test('job states: each event is allowed only in the states the table names', () => {
  const allowed = {
    start: ['ready', 'stopped', 'done'],
    hold: ['run', 'paused'],
    resume: ['paused'],
    stop: ['run', 'paused'],
    end: ['ready', 'run', 'paused', 'stopping', 'stopped'],
    finish: ['run', 'paused'],
  };
  assert.deepEqual(Object.keys(JOB_EVENTS).sort(), Object.keys(allowed).sort());
  for (const [event, from] of Object.entries(allowed))
    for (const state of Object.values(JOB)) {
      const to = nextJobState(state, event);
      if (from.includes(state)) assert.equal(to, JOB_EVENTS[event].to, `${event} from ${state}`);
      else assert.equal(to, null, `${event} is refused from ${state}`);
    }
  assert.equal(nextJobState(JOB.RUN, 'no such event'), null);
});

test('a refused job event changes nothing and is logged', async () => {
  const r = await connected();
  const j = start(r, moves(3));
  r.until(() => j.state === JOB.DONE);
  assert.equal(r.sender.jobEvent(j, 'resume'), false);
  assert.equal(j.state, JOB.DONE);
  assert.ok(r.logs.some((l) => l.kind === 'err' && /"resume" is not possible/.test(l.text)));
});

test('a part that was reset cannot be resumed into streaming the rest', async () => {
  const r = await connected();
  const j = start(r, moves(60));
  r.step(300);
  r.sender.pauseJob();
  r.sim.reset();
  r.deliver();
  assert.equal(j.state, JOB.STOPPED);
  const sent = j.sent;
  assert.equal(r.sender.jobEvent(j, 'resume'), false, 'a late Continue is refused');
  r.sender.pump();
  r.step(500);
  assert.equal(j.sent, sent, 'no program line went out after the reset');
});

test('Stop with nothing running does nothing and says nothing', async () => {
  const r = await connected();
  r.clearWritten();
  r.sender.stopJob();
  assert.equal(r.written.length, 0);
  assert.equal(r.logs.filter((l) => l.kind === 'err').length, 0);
});

test('off-plan deviation hold blocks CYCLE_START for object, string and boolean job.dev', async () => {
  const r = await connected();
  const j = start(r, moves(10));
  r.step(200);
  r.sender.pauseJob();
  r.step(100);
  for (const dev of [{ move: 'G1 Z90', bad: ['Z off by 10'] }, 'Z off by 10', true]) {
    j.dev = dev;
    r.clearWritten();
    assert.equal(r.sender.realtime(RT.CYCLE_START), false);
    assert.equal(r.rt(RT.CYCLE_START), false);
  }
  j.dev = null;
});

test('movesAxis detects motion combined with G92.1 or comments', () => {
  assert.equal(movesAxis('G92.1 G0 X10'), true);
  assert.equal(movesAxis('G1 X50 (after G92)'), true);
  assert.equal(movesAxis('(move) G28'), true);
  assert.equal(movesAxis('G92.1'), false);
});

test('feed monitor gate receives EOF sentinel after the last command and WCO applies before WPos', async () => {
  const seen = [];
  const r = await connected({
    feed: {
      gate: (_job, cmd) => {
        seen.push(cmd);
        return null;
      },
    },
  });
  const j = start(r, moves(2));
  r.until(() => j.state === JOB.DONE);
  assert.ok(
    seen.some((c) => c && c.end === true && c.ln === -1),
    'EOF gate call received',
  );
  // WPos appearing before WCO on the same status line uses the new WCO
  r.sender.onLine('<Idle|WPos:10.000,2.000,3.000,4.000|WCO:5.000,1.000,0.500,-1.000>');
  assert.deepEqual(r.sender.G.mpos, [15, 3, 3.5, 3]);
});

test('disconnect clears pending reset/stop timers cleanly', async () => {
  const r = await connected();
  const j = start(r, moves(20));
  r.step(200);
  r.sender.stopJob();
  r.sender.onReset();
  r.sender.G.connected = false;
  r.sender.clearTimers();
  r.clearWritten();
  r.step(5000);
  assert.equal(r.written.length, 0);
  assert.equal(j.state, JOB.STOPPED);
});
