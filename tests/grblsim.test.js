/* Protocol tests for the built-in GRBL simulator (app/grblsim.js). The app's homing, streaming,
   feed hold and probe logic are developed against this simulator, so it must keep answering the way
   GRBL 1.1 / Rabbit GRBL does. Runs with a fake clock: no timers, no waiting. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { SimGrbl } = require('../app/grblsim.js');
const { loadExamples, loadSim } = require('./helpers');

/* A simulator on a fake clock. send() writes bytes; run(ms) advances time in 20 ms ticks like the app. */
function board(opt = {}) {
  let t = 0;
  let out = '';
  const g = new SimGrbl(
    (s) => {
      out += s;
    },
    { manual: true, now: () => t, ...opt },
  );
  const api = {
    g,
    send(s) {
      g.input(Buffer.from(s));
      return api;
    },
    run(ms) {
      for (let k = 0; k < ms; k += 20) {
        t += 20;
        g.tick();
      }
      return api;
    },
    take() {
      const o = out;
      out = '';
      return o.split(/\r?\n/).filter(Boolean);
    },
    status() {
      out = '';
      g.report();
      return api.take()[0];
    },
    mpos() {
      return /MPos:([^|]+)/.exec(api.status())[1].split(',').map(Number);
    },
    state() {
      return /^<([A-Za-z]+)/.exec(api.status())[1];
    },
  };
  api.banner = api.take(); // the boot banner, kept apart so tests see only the replies to what they send
  /* with homing on ($22=1) the board boots locked in Alarm, as the real one does; most tests start unlocked */
  if (!opt.locked) {
    api.send('$X\n');
    api.take();
  }
  return api;
}

test('boots with the GRBL 1.1 banner and answers $I', () => {
  const b = board();
  assert.match(b.banner[0], /^Grbl 1\.1h \['\$' for help\]$/);
  assert.deepEqual(b.send('$I\n').take(), [
    '[VER:1.1h.20190825:Wire bender simulator]',
    '[OPT:V,15,128]',
    'ok',
  ]);
});

test('status report has the fields the app parses', () => {
  const s = board().status();
  assert.match(s, /^<Idle\|MPos:0\.000,0\.000,0\.000,0\.000\|FS:0,0\|WCO:[^|]+\|Pn:P\|Bf:15,127>$/);
});

test('G1 moves at the programmed feed and ends Idle at the target', () => {
  const b = board();
  b.send('G21 G90 G94\nG1 X10 F600\n');
  assert.deepEqual(b.take(), ['ok', 'ok']);
  assert.equal(b.state(), 'Run');
  b.run(500); // 600 mm/min = 10 mm/s: 5 mm after 0.5 s
  assert.ok(Math.abs(b.mpos()[0] - 5) < 0.3, `X after 0.5 s: ${b.mpos()[0]}`);
  b.run(1000);
  assert.deepEqual(b.mpos(), [10, 0, 0, 0]);
  assert.equal(b.state(), 'Idle');
});

test('G1 without a feed rate is error:22', () => {
  assert.deepEqual(board().send('G1 X5\n').take(), ['error:22']);
});

test('unsupported G-code is error:20, bad words error:1, unknown $ is error:3', () => {
  const b = board();
  assert.deepEqual(b.send('G2 X1 Y1 I1 F100\n').take(), ['error:20']);
  assert.deepEqual(b.send('X1..2\n').take(), ['error:1']);
  assert.deepEqual(b.send('$Q\n').take(), ['error:3']);
});

test('feed hold (!) stops motion and cycle start (~) resumes it', () => {
  const b = board();
  b.send('G1 X20 F1200\n').take();
  b.run(200);
  b.send('!');
  assert.equal(b.state(), 'Hold');
  const x = b.run(40).mpos()[0];
  b.run(1000);
  assert.equal(b.mpos()[0], x, 'no motion while held');
  b.send('~');
  b.run(2000);
  assert.deepEqual(b.mpos(), [20, 0, 0, 0]);
  assert.equal(b.state(), 'Idle');
});

test('M0 answers ok only after cycle start, and blocks the lines behind it', () => {
  const b = board();
  b.send('G1 X5 F6000\nM0\nG1 X8\n');
  assert.deepEqual(b.take(), ['ok'], 'only the move is acknowledged');
  b.run(500);
  assert.equal(b.state(), 'Hold');
  assert.deepEqual(b.take(), []);
  b.send('~');
  assert.deepEqual(b.take(), ['ok', 'ok'], 'M0 then the queued move');
  b.run(500);
  assert.deepEqual(b.mpos(), [8, 0, 0, 0]);
});

test('settings: $x=val is accepted when idle, refused while moving, unknown numbers are error:3', () => {
  const b = board();
  assert.deepEqual(b.send('$100=66\n').take(), ['ok']);
  assert.ok(b.send('$$\n').take().includes('$100=66'));
  assert.deepEqual(b.send('$999=1\n').take(), ['error:3']);
  b.send('G1 X50 F600\n').take();
  assert.deepEqual(b.send('$100=70\n').take(), ['error:8']);
});

test('the default settings match the machine (CAD v3 homing setup)', () => {
  const S = board().g.S;
  assert.equal(S[21], 0, 'hard limits off: Z and A pass their home targets in normal moves');
  assert.equal(S[22], 1, 'homing on');
  assert.equal(S[23], 14, 'Y, Z, A home negative');
});

test('$H homes Y, Z and A to 0 after the homing time (seek distance at $25 included); X keeps its place', () => {
  const b = board();
  b.send('G1 X4 Y3 Z10 A20 F3000\n').run(2000).take();
  b.send('$H\n');
  assert.equal(b.state(), 'Home');
  assert.deepEqual(b.take(), []);
  b.run(1600);
  assert.equal(b.state(), 'Home', '5 + 12 + 22 units of seek at 600/min take 3.9 s more');
  b.run(4000);
  assert.deepEqual(b.take(), ['ok']);
  assert.deepEqual(b.mpos(), [4, 0, 0, 0], 'X (wire fed) has no switch and is not homed');
  assert.equal(b.state(), 'Idle');
});

test('homeToTravel: $H leaves machine zero at the end of the travel, as stock GRBL 1.1 does', () => {
  const b = board({ homeToTravel: true });
  b.send('$131=12\n$132=20\n$133=20\nG1 X4 Y3 Z10 A20 F3000\n').run(2000).take();
  for (const round of ['first', 'second']) {
    b.send('$H\n').run(6000);
    assert.deepEqual(b.take(), ['ok'], `${round} home`);
    assert.deepEqual(b.mpos(), [4, -10, -18, -18], `${round} home: $27 = 2 less the max travel`);
    assert.doesNotMatch(b.status(), /Pn:P?[YZA]/, 'every target just clear, 2 past its edge');
  }
  /* the targets stay where they are on the machine */
  b.send('G1 Z-23 F3000\n').run(1000);
  assert.match(
    b.status(),
    /Pn:P?Z/,
    '5 below the home point the Z target is in front of its sensor',
  );
});

test('Rabbit mode: the welcome line, $I and the receive buffer are those of Rabbit GRBL 1.6.2', () => {
  /* from the firmware source (SourceRabbit/RabbitGRBL v1.6.2: Report.cpp, Grbl.h, Config.h) */
  const b = board({ rabbit: true, locked: true });
  assert.deepEqual(b.banner, [
    'Rabbit GRBL v1.6.2 Build 20260322',
    '[MSG:Simulator: no machine is attached]',
    "[MSG:'$H'|'$X' to unlock]",
  ]);
  assert.deepEqual(b.send('$I\n').take(), ['[VER:1.1h.20260322]', '[OPT:MPH]', 'ok']);
  assert.match(b.status(), /\|Bf:15,255>/, 'a 256-byte receive buffer');
  b.send('\x18').run(100);
  assert.equal(b.take()[0], 'Rabbit GRBL v1.6.2 Build 20260322', 'after a soft reset too');
});

test('Rabbit mode: $H leaves Y, Z and A at the pull-off ($27) and seeks at most 1.1 × max travel', () => {
  const b = board({ rabbit: true });
  b.send('$131=12\n$132=20\n$133=20\nG1 X4 Y3 Z10 A20 F3000\n').run(2000).take();
  for (const round of ['first', 'second']) {
    b.send('$H\n').run(6000);
    assert.deepEqual(b.take(), ['ok'], `${round} home`);
    assert.deepEqual(b.mpos(), [4, 2, 2, 2], `${round} home: Home/Mpos 0 plus $27 = 2`);
    assert.doesNotMatch(b.status(), /Pn:P?[YZA]/, 'every target just clear, 2 past its edge');
  }
  /* the head 25° past its target: more than 1.1 × $133 = 22°, less than the 30° stock GRBL would seek */
  b.send('G1 A27 F3000\n').run(2000).take();
  b.send('$H\n').run(10000);
  const out = b.take();
  assert.ok(out.includes('ALARM:9'), out.join(' | '));
  assert.ok(out.includes('Rabbit GRBL v1.6.2 Build 20260322'), out.join(' | '));
  assert.equal(b.mpos()[3], 5, 'A moved 22° (1.1 × $133) and stopped');
});

test('point targets: Y below its home point, Z just below Z0, A once per turn', () => {
  const b = board();
  const pn = (y, z, a) => {
    b.g.pos = [0, y, z, a, 0, 0];
    return /Pn:([A-Z]*)/.exec(b.status())[1];
  };
  assert.equal(pn(0, 0, 0), 'P', 'home point: every target just clear ($27 = 2 pull-off)');
  assert.equal(pn(-3, 0, 0), 'PY');
  assert.equal(pn(0, -5, 0), 'PZ');
  assert.equal(pn(0, -30, 0), 'P', 'Z is clear again past the screw head');
  assert.equal(pn(0, 0, -5), 'PA');
  assert.equal(pn(0, 0, 355), 'PA', 'one turn on, the A target is back');
  assert.equal(pn(0, 0, -30), 'P');
});

test('$H seeks at most 1.5 × max travel: a far target ends in ALARM:9 after that much travel', () => {
  const b = board();
  b.send('$133=20\n').take();
  b.send('G1 A100 F3000\n').run(4000).take();
  b.send('$H\n').run(10000);
  const out = b.take();
  assert.ok(out.includes('ALARM:9'), out.join(' | '));
  assert.equal(b.state(), 'Alarm');
  assert.equal(b.mpos()[3], 70, 'A moved 30° (1.5 × $133) and stopped');
});

test('$H with a sensor already active ends in ALARM:8; the board is then locked until $X', () => {
  const b = board();
  b.send('G1 Z-5 F3000\n').run(2000).take();
  assert.match(b.status(), /Pn:P?Z/, 'Z target in front of its sensor');
  b.send('$H\n').run(1600);
  assert.ok(b.take().includes('ALARM:8'));
  assert.equal(b.state(), 'Alarm');
  assert.deepEqual(b.send('G1 X1 F100\n').take(), ['error:9']);
  assert.deepEqual(b.send('$X\n').take(), ['[MSG:Caution: Unlocked]', 'ok']);
  assert.deepEqual(b.send('G1 X1 F100\n').take(), ['ok']);
});

test('soft reset (Ctrl-X) during motion raises ALARM:3', () => {
  const b = board();
  b.send('G1 X50 F600\n').run(100).take();
  b.send('\x18');
  assert.ok(b.take().includes('ALARM:3'));
  assert.equal(b.state(), 'Alarm');
});

/* GRBL 1.1: "Hold:1 Hold in-progress. Reset will throw an alarm." Once it is complete ("Hold:0") the position is known,
   and the board needs no homing: that is how Stop ends a part, so that it can be finished */
test('soft reset in a hold that is complete keeps the position, without an alarm', () => {
  const b = board();
  b.send('G92 X-7\nG1 X50 F600\n').run(1000).take();
  b.send('!');
  assert.match(b.status(), /^<Hold:1\|/);
  b.run(20);
  assert.match(b.status(), /^<Hold:0\|/);
  const at = b.mpos();
  assert.ok(at[0] > 5 && at[0] < 15, String(at));
  b.send('\x18');
  assert.deepEqual(
    b.take().filter((line) => /ALARM|unlock/.test(line)),
    [],
  );
  assert.match(b.status(), /^<Idle\|.*WCO:0\.000,/, 'idle, and the G92 is gone');
  assert.deepEqual(b.mpos(), at);
  /* the rest of the program is gone too, and the board takes the next line */
  b.run(500);
  assert.deepEqual(b.mpos(), at);
  assert.deepEqual(b.send('G1 X20 F600\n').take(), ['ok']);
  /* a reset before the hold is complete still loses the position */
  b.run(100).send('!');
  b.send('\x18');
  assert.ok(b.take().includes('ALARM:3'));
});

test('G92 X0 sets the wire zero without moving (the trim-cut zero for X)', () => {
  const b = board();
  b.send('G1 X12 F6000\n').run(500).take();
  assert.deepEqual(b.send('G92 X0\n').take(), ['ok']);
  assert.match(b.status(), /WCO:12\.000,/);
  b.send('G1 X3\n').run(500);
  assert.deepEqual(b.mpos(), [15, 0, 0, 0]);
});

test('G38.5 probes for the rod tail: stops with PRB:...:1 when the wire leaves the sensor', () => {
  let wire = true;
  const b = board({ wire: () => wire });
  b.send('G38.5 X100 F600\n').take();
  b.run(1000);
  assert.match(b.status(), /Pn:P/, 'wire present');
  wire = false;
  b.run(20);
  const lines = b.take();
  const prb = lines.find((l) => l.startsWith('[PRB:'));
  assert.ok(prb && prb.endsWith(':1]'), `probe trip: ${lines}`);
  assert.equal(b.state(), 'Idle');
  assert.ok(b.mpos()[0] < 100);
});

test('the planner rings the buffer: at most 15 blocks are queued, the rest wait in the 128-byte receive buffer', () => {
  const b = board();
  const line = (i) => `G1 X${i} F60000\n`; // 14 bytes for X10–X99
  b.send(Array.from({ length: 15 }, (_, i) => line(i + 10)).join(''));
  assert.equal(b.take().length, 15);
  assert.match(b.status(), /Bf:0,127/);
  b.send(Array.from({ length: 8 }, (_, i) => line(i + 25)).join('')); // 112 bytes, as a character-counting sender may
  assert.deepEqual(b.take(), []);
  assert.match(b.status(), /Bf:0,15>/, 'the waiting lines use 112 of the 127 bytes');
  b.run(5000);
  assert.equal(b.take().length, 8);
  assert.deepEqual(b.mpos(), [32, 0, 0, 0]);
});

test('bytes sent past the full receive buffer are lost, so a sender that miscounts gets broken lines', () => {
  const b = board();
  const lines = Array.from({ length: 30 }, (_, i) => `G1 X${i + 10} F60000`).join('\n') + '\n';
  b.send(lines); // 420 bytes while the planner fills up after 15 lines
  b.run(10000);
  const replies = b.take();
  assert.ok(replies.length < 30, 'some lines never arrived');
  assert.notDeepEqual(b.mpos(), [39, 0, 0, 0]);
});

test('with homing on the board boots locked in Alarm, like Rabbit GRBL; $X unlocks it', () => {
  const b = board({ locked: true });
  assert.ok(b.banner.includes("[MSG:'$H'|'$X' to unlock]"));
  assert.equal(b.state(), 'Alarm');
  assert.deepEqual(b.send('G1 X1 F100\n').take(), ['error:9']);
  assert.deepEqual(b.send('$X\n').take(), ['[MSG:Caution: Unlocked]', 'ok']);
  assert.equal(b.state(), 'Idle');
});

test('soft reset during homing ends in ALARM:6', () => {
  const b = board();
  b.send('G1 Y3 F3000\n').run(1000).take();
  b.send('$H\n').run(200);
  assert.equal(b.state(), 'Home');
  b.send('\x18');
  const out = b.take();
  assert.equal(out[0], 'ALARM:6');
  assert.equal(b.state(), 'Alarm');
});

test('soft reset puts the parser back to G0, F0 and G90', () => {
  const b = board();
  b.send('G91 G1 X1 F500\n').run(1000).take();
  b.send('\x18').take();
  assert.deepEqual(b.send('$G\n').take(), ['[GC:G0 G54 G17 G21 G90 G94 M5 M9 T0 F0 S0]', 'ok']);
  assert.deepEqual(b.send('G1 X2\n').take(), ['error:22'], 'no feed rate after the reset');
});

test('$H, $C, $$, $I and $# are refused (error:8) while the machine moves', () => {
  const b = board();
  b.send('G1 X50 F100\n').run(100).take();
  assert.equal(b.state(), 'Run');
  for (const c of ['$H', '$C', '$$', '$I', '$#'])
    assert.deepEqual(b.send(c + '\n').take(), ['error:8'], c);
  assert.deepEqual(b.send('$G\n').take().slice(-1), ['ok'], '$G still answers');
});

test('G38.5 stops at the tail also when a busy page makes the steps long', () => {
  let t = 0;
  let out = '';
  const g = new SimGrbl((s) => (out += s), {
    manual: true,
    now: () => t,
    wire: () => g.pos[0] < 12.3,
  });
  g.input(Buffer.from('$X\nG38.5 X100 F6000\n'));
  for (let k = 0; k < 3; k++) {
    t += 400; // 40 mm at this feed
    g.tick();
  }
  const x = Number(/\[PRB:([\d.]+),.*:1\]/.exec(out)[1]);
  assert.ok(x >= 12.3 && x <= 12.8, `stopped at ${x}`);
});

test('G38.5 with no wire at the inlet sensor ends in ALARM:4 instead of a probe result', () => {
  const b = board({ wire: () => false });
  b.send('G38.5 X100 F500\n').take();
  b.run(100);
  const out = b.take();
  assert.equal(out[0], 'ALARM:4');
  assert.ok(!out.some((l) => l.startsWith('[PRB:')));
  assert.equal(b.state(), 'Alarm');
});

test('with homing on, the board is in Alarm from the first status query, before its banner', () => {
  let out = '';
  const g = new SimGrbl((s) => {
    out += s;
  });
  try {
    g.report();
    assert.match(out, /^<Alarm\|/);
  } finally {
    g.stop();
  }
});

test('a board unlocked before its welcome line stays unlocked', (t) => {
  /* the simulator says its welcome line 250 ms after it starts. It used to lock itself again there, so a $X
     that arrived earlier was answered ok and then undone: Control stayed in Alarm */
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  let out = '';
  const g = new SimGrbl((s) => {
    out += s;
  });
  try {
    g.input(Buffer.from('$X\n'));
    t.mock.timers.tick(100);
    assert.match(out, /\[MSG:Caution: Unlocked\]\r\nok/);
    t.mock.timers.tick(300);
    assert.match(out, /Grbl 1\.1h/, 'the welcome line came');
    assert.doesNotMatch(out, /to unlock/);
    out = '';
    g.report();
    assert.match(out, /^<Idle\|/);
  } finally {
    g.stop();
  }
});

test('a jog while locked in Alarm is error:8, G-code error:9', () => {
  const b = board({ locked: true });
  assert.deepEqual(b.send('$J=G91G21Y-0.25F150\n').take(), ['error:8']);
  assert.deepEqual(b.send('G1 X1 F100\n').take(), ['error:9']);
});

test('comments may hold letters and numbers', () => {
  const b = board();
  assert.deepEqual(b.send('G1 X1 F100 (T1 set, 2.1 x 6 bushing)\n').take(), ['ok']);
  assert.deepEqual(b.send('G4 P10 ; wait 10 ms\n').take(), ['ok']);
});

test("every Design example's G-code is accepted by the simulator in check mode ($C)", () => {
  const S = loadSim();
  const P = S.cleanProfile(null);
  for (const ex of loadExamples()) {
    const part = {
      name: ex.n,
      material: 'Mild steel',
      wireD: 2,
      pts: ex.p.map(([x, y, z]) => ({ x, y, z, r: P.defR })),
    };
    const gcode = S.gcode(S.plan(part, P, { optimize: false }));
    const b = board();
    assert.deepEqual(b.send('$C\n').take(), ['[MSG:Enabled]', 'ok']);
    const sent = gcode
      .split(/\r?\n/)
      .map((l) => l.replace(/;.*$/, '').trim())
      .filter(Boolean);
    const replies = [];
    for (const l of sent) {
      b.send(l + '\n');
      replies.push(...b.take());
    }
    const bad = replies.filter((r) => r !== 'ok');
    assert.deepEqual(bad, [], `${ex.n}: the simulator refused lines of the generated G-code`);
    assert.equal(replies.length, sent.length, `${ex.n}: one ok per line`);
  }
});

/* ---------- the inputs the app's interlocks read, and how each kind of motion is stopped ---------- */
const pins = (b) => (/\|Pn:([A-Z]*)/.exec(b.status()) || [])[1] || '';

test('the E-stop contact on LIM X shows as Pn:X, and $5=1 inverts it like every limit input', () => {
  const b = board();
  assert.doesNotMatch(pins(b), /X/);
  b.g.estop = true;
  assert.match(pins(b), /X/);
  b.g.estop = false;
  assert.doesNotMatch(pins(b), /X/);
  b.send('$5=1\n').take();
  assert.match(
    pins(b),
    /X/,
    'inverted: a released E-stop reads active (the app keeps E-stop on LIM X off by default)',
  );
});

test('the E-stop pin alone does not stop GRBL ($21=0): only the soft reset the app sends does', () => {
  const b = board();
  b.send('G1 Z60 F600\n').run(200).take();
  b.g.estop = true;
  const z = b.mpos()[2];
  b.run(500);
  assert.ok(b.mpos()[2] > z, 'still turning: the app must react to Pn:X');
  b.send('\x18');
  assert.ok(b.take().includes('ALARM:3'));
  const stopped = b.mpos()[2];
  b.run(1000);
  assert.equal(b.mpos()[2], stopped);
  assert.equal(b.state(), 'Alarm');
});

test('feed hold during a jog cancels the jog: the board is Idle and stays put', () => {
  const b = board();
  b.send('$J=G91G21Z90F600\n').run(300).take();
  assert.equal(b.state(), 'Jog');
  b.send('!');
  const z = b.mpos()[2];
  assert.equal(b.state(), 'Idle');
  b.run(2000);
  assert.equal(b.mpos()[2], z);
  assert.ok(z > 0 && z < 90);
});

test('feed hold during homing is ignored, so the app has to soft-reset a homing cycle', () => {
  const b = board();
  b.send('G1 Y3 F3000\n').run(1000).take();
  b.send('$H\n').run(200);
  assert.equal(b.state(), 'Home');
  b.send('!');
  assert.equal(b.state(), 'Home');
  b.send('\x18');
  assert.equal(b.take()[0], 'ALARM:6');
  assert.equal(b.state(), 'Alarm');
});
