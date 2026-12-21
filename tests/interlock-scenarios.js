/* global window, document */
'use strict';

/* The safety inputs on the built-in simulators, shared by the Electron and browser tests: the E-stop (second
   contact on GRBL's X limit input, Pn:X), a driver alarm (Pico "A <mask>") and the lid (Pico "D 1"). Each one
   must show in the app and stop motion wherever it happens: in a running program, during a jog, during the
   homing search jogs and during GRBL's own $H. Then nothing may resume or move until it is cleared.
   The lid switch is not fitted yet (LID_PIN = None in the firmware): lidNotFitted() checks that the app then
   shows no lid and blocks nothing. */
const assert = require('node:assert/strict');

/** what each input looks like in the app: the feed card's input line and the interlock reason */
const INPUTS = {
  estop: { card: 'E-stop pressed', why: 'the E-stop is pressed', message: /E-stop pressed/ },
  alarm: {
    card: 'Driver alarm: Z bend',
    why: 'driver alarm on Z bend',
    message: /Driver alarm on Z bend/,
  },
  lid: { card: 'Lid open', why: 'the lid is open', message: /lid/i },
};
/** where the input happens: the program is held, the jog is cancelled, homing is reset or stopped */
const CONTEXTS = ['run', 'jog', 'search', 'home'];

/**
 * Connect the feed monitor simulator next to the GRBL simulator (already connected), turn on "E-stop's second
 * contact is on the X limit input", and record what the app writes to GRBL and the messages it shows.
 * @param {import('playwright').Page} page
 */
async function prepare(page) {
  await page.waitForFunction(
    () => window.WBControl.connected && /^(Idle|Alarm)$/.test(window.WBControl._G.st),
  );
  await page.evaluate(async () => {
    const link = window.WBControl._G.link;
    window.sent = [];
    const write = link.write.bind(link);
    link.write = (bytes) => {
      window.sent.push(
        bytes.length === 1 && bytes[0] !== 10
          ? `rt:${bytes[0]}`
          : new TextDecoder().decode(bytes).trim(),
      );
      write(bytes);
    };
    window.msgs = [];
    const show = window.WBMsg;
    window.WBMsg = (text, opt) => {
      window.msgs.push(String(text));
      show(text, opt);
    };
    window.WBFeed.FC.estopX = true;
    await window.WBFeed.connect();
  });
  await page.waitForFunction(() => window.WBFeed.connected && window.WBFeed.blockWhy() === '');
  await idle(page);
}

/** unlock the simulator if it is in Alarm and wait until it is Idle with a fresh status report (a $X sent while
   the board is still answering its reset can be dropped, so it is sent again) */
async function idle(page) {
  for (let tries = 0; tries < 5; tries++) {
    if ((await page.evaluate(() => window.WBControl._sim.st)) === 'Alarm')
      await page.evaluate(() => window.WBControl.machine.send('$X', { quiet: true }));
    const ok = await page
      .waitForFunction(
        () => window.WBControl._sim.st === 'Idle' && window.WBControl._G.st === 'Idle',
        null,
        {
          timeout: 3_000,
        },
      )
      .then(() => true)
      .catch(() => false);
    if (ok) return;
  }
  assert.fail(
    `the simulator did not get back to Idle (${await page.evaluate(() => window.WBControl._sim.st)})`,
  );
}

/** press (on = true) or release one safety input on the simulators */
async function setInput(page, input, on) {
  await page.evaluate(
    ([k, v]) => {
      const pico = window.WBFeed.FM.sim;
      if (k === 'estop') window.WBControl._sim.estop = v;
      else if (k === 'alarm') pico.setAlarm(v ? 4 : 0);
      else pico.setLid(v ? 1 : 0);
    },
    [input, on],
  );
}

/**
 * Home the simulator unless it is homed already: a program may not start on a machine that lost its home (a
 * driver alarm or the E-stop in an earlier scenario, or a board only unlocked with $X).
 * @param {import('playwright').Page} page
 */
async function homeFirst(page) {
  if (await page.evaluate(() => window.WBControl._G.homed)) return;
  await page.evaluate(() => {
    window.homing = window.WBControl.machine.home();
  });
  /* the app asks when it doesn't know where Z and A were left. It asks only after unlocking and a fresh status
     report, about 1 s here and 3 s or more on a slow CI runner, so wait for the question or for the home, not for a
     fixed time: a question missed here left homing waiting for an answer until the next test clicked it */
  const ask = page.getByRole('button', { name: 'Within 30°: home' });
  const first = await Promise.race([
    ask.waitFor({ timeout: 60_000 }).then(
      () => 'asked',
      () => 'timeout',
    ),
    page
      .waitForFunction(() => window.WBControl._G.homed, null, { timeout: 60_000 })
      .then(
        () => 'homed',
        () => 'timeout',
      ),
  ]);
  const asked = first === 'asked';
  if (asked) await ask.click();
  /* the app itself waits up to 180 s for $H; on failure, say where homing stood */
  const done = await page
    .waitForFunction(() => window.WBControl._G.homed && window.WBControl._G.st === 'Idle', null, {
      timeout: 180_000,
    })
    .then(() => true)
    .catch(() => false);
  if (!done) {
    const where = await page.evaluate(() => ({
      app: window.WBControl._G.st,
      homed: window.WBControl._G.homed,
      board: window.WBControl._sim.st,
      boardHoming: !!window.WBControl._sim.home,
      messages: (window.msgs || []).slice(-8),
      sent: (window.sent || []).filter((l) => l !== 'rt:63').slice(-12),
      console: (document.querySelector('#clog')?.textContent || '').slice(-1500),
    }));
    assert.fail(
      `homing did not finish (asked to confirm: ${asked}): ${JSON.stringify(where, null, 1)}`,
    );
  }
}

/**
 * Get the machine moving in the given context and resolve while it is still moving. timing 'seen' waits until
 * the app's own status shows the motion; 'early' trips the input right after the board started, before the
 * app's next status report (it polls every 200 ms).
 */
async function startMoving(page, context, timing) {
  if (context === 'run') await homeFirst(page);
  await page.evaluate(() => {
    window.sent.length = 0;
    window.msgs.length = 0;
  });
  const until = (fn, arg) => page.waitForFunction(fn, arg, { polling: 5, timeout: 60_000 });
  if (context === 'run') {
    await page.evaluate(() => {
      window.WBControl.load('interlock.nc', 'G21 G90\nG1 Z0 F300\nG1 Z60 F300\nG1 Z0 F300\nM30\n', {
        appWritten: true,
      });
      window.WBControl.machine.startJob(false);
    });
    await until(
      () => window.WBControl._sim.st === 'Run' && window.WBControl._G.job.state === 'run',
    );
    if (timing === 'seen') await until(() => window.WBControl._G.st === 'Run');
  } else if (context === 'jog') {
    assert.equal(
      await page.evaluate(() => window.WBControl.machine.send('$J=G91G21Z60F300')),
      true,
    );
    await until(() => window.WBControl._sim.st === 'Jog');
    if (timing === 'seen') await until(() => window.WBControl._G.st === 'Jog');
  } else {
    /* homing: the app's own target search (short jogs), then GRBL's $H */
    await page.evaluate(() => {
      window.homing = window.WBControl.machine.home();
    });
    /* the app asks when it doesn't know where Z and A were left (always, here: no homing has finished) */
    await page.getByRole('button', { name: 'Within 30°: home' }).click();
    if (context === 'search')
      await until(() => window.sent.filter((l) => l.startsWith('$J=')).length >= 2);
    else {
      await until(() => !!window.WBControl._sim.home);
      if (timing === 'seen') await until(() => window.WBControl._G.st === 'Home');
    }
  }
}

/** the simulator's position does not change over ms, and it is not in a moving state */
async function assertStill(page, label, ms = 600) {
  const before = await page.evaluate(() => window.WBControl._sim.pos.slice(0, 4));
  await page.waitForTimeout(ms);
  const after = await page.evaluate(() => ({
    pos: window.WBControl._sim.pos.slice(0, 4),
    st: window.WBControl._sim.st,
  }));
  assert.deepEqual(after.pos, before, `${label}: no motion after the input`);
  assert.doesNotMatch(after.st, /^(Run|Jog|Home)$/, `${label}: the board is not moving`);
  return after.st;
}

/** what the board should be in once the input has stopped it */
function expectedState(input, context) {
  /* a search jog is a fraction of a second: the E-stop's reset may land just after it ended (no ALARM:3 then) */
  if (input === 'estop' && context === 'search') return /^(Alarm|Idle)$/;
  if (input === 'estop' || context === 'home') return /^Alarm$/; // soft reset while moving or homing
  if (context === 'run') return /^Hold/; // the program is paused
  return /^Idle$/; // a jog, including a homing search jog, is cancelled
}

/** the machine is held: no resume, no move, no new program, no homing while the input is active */
async function assertBlocked(page, input, label) {
  const why = INPUTS[input].why;
  assert.equal(await page.evaluate(() => window.WBFeed.blockWhy()), why, label);
  const tries = await page.evaluate(() => {
    const C = window.WBControl.machine;
    window.sent.length = 0;
    return {
      resume: C.realtime(0x7e),
      move: C.send('G91 G1 Z5 F600'),
      jog: C.send('$J=G91G21Z5F600'),
      home: C.send('$H'),
    };
  });
  const job = await page.evaluate(() => window.WBControl._G.job && window.WBControl._G.job.state);
  if (job === 'paused') {
    /* a paused program: the screen's Resume (pauseJob) leaves it paused */
    await page.evaluate(() => window.WBControl.machine.pauseJob());
    assert.equal(
      await page.evaluate(() => window.WBControl._G.job.state),
      'paused',
      `${label}: Resume refused`,
    );
  }
  assert.equal(tries.resume, false, `${label}: cycle start refused`);
  assert.equal(tries.move, false, `${label}: move refused`);
  assert.equal(tries.jog, false, `${label}: jog refused`);
  assert.equal(tries.home, false, `${label}: $H refused`);
  await page.waitForTimeout(100);
  const sent = await page.evaluate(() => window.sent.filter((l) => l !== 'rt:63'));
  assert.deepEqual(sent, [], `${label}: nothing went to the board`);
}

/** homing ends (successfully or not) within ms; it must never stay busy */
async function homingEnds(page, label, ms = 10_000) {
  const ended = await page.evaluate(
    (wait) =>
      Promise.race([
        window.homing.then(() => true),
        new Promise((r) => setTimeout(() => r(false), wait)),
      ]),
    ms,
  );
  assert.equal(ended, true, `${label}: homing ended`);
}

/** leave the machine Idle and released for the next scenario, whatever the last one left behind */
async function cleanUp(page) {
  for (const input of Object.keys(INPUTS)) await setInput(page, input, false);
  await page.evaluate(() => {
    const C = window.WBControl.machine;
    const j = window.WBControl._G.job;
    if (j && (j.state === 'run' || j.state === 'paused')) C.stopJob();
    C.realtime(0x85);
  });
  await page.waitForFunction(() => window.WBFeed.blockWhy() === '');
  await page.waitForFunction(
    () =>
      !window.WBControl._G.job || !/^(run|paused|stopping)$/.test(window.WBControl._G.job.state),
    null,
    { timeout: 10_000 },
  );
  await idle(page);
}

/**
 * One cell of the matrix: start moving in `context`, press `input`, check that motion stopped, that the app
 * shows it, and that nothing resumes until it is released; then release it and leave the machine Idle.
 * @param {import('playwright').Page} page
 * @param {'estop' | 'alarm' | 'lid'} input
 * @param {'run' | 'jog' | 'search' | 'home'} context
 * @param {'seen' | 'early'} [timing]
 */
async function scenario(page, input, context, timing = 'seen') {
  const label = `${input} during ${context} (${timing})`;
  try {
    await startMoving(page, context, timing);
    await setInput(page, input, true);
    const want = expectedState(input, context);
    await page
      .waitForFunction((re) => new RegExp(re).test(window.WBControl._sim.st), want.source, {
        timeout: 5_000,
      })
      .catch(() => {});
    const st = await assertStill(page, label);
    assert.match(st, want, `${label}: board state`);

    /* shown in the app: the feed card and a message; a driver alarm or the E-stop loses the position */
    await page.waitForFunction(
      (text) => document.querySelector('#fmIn').textContent.includes(text),
      INPUTS[input].card,
    );
    assert.match(
      await page.evaluate(() => window.msgs.join('\n')),
      INPUTS[input].message,
      `${label}: message`,
    );
    /* the always-visible safety bar names it too */
    await page.waitForFunction((why) => {
      const el = document.querySelector('#sbWhy');
      return !el.hidden && el.textContent.toLowerCase() === why.toLowerCase();
    }, INPUTS[input].why);

    if (context === 'search' || context === 'home') {
      await homingEnds(page, label);
      await page.evaluate(() => (window.sent.length = 0));
      await page.waitForTimeout(500);
      assert.equal(
        await page.evaluate(() => window.sent.some((l) => /^\$(J=|H)/.test(l))),
        false,
        `${label}: homing sent no more moves`,
      );
    }
    if (input !== 'lid' || context === 'search' || context === 'home')
      assert.equal(
        await page.evaluate(() => window.WBControl._G.homed),
        false,
        `${label}: not homed`,
      );
    if (context === 'run' && input === 'estop')
      await page.waitForFunction(() => window.WBControl._G.job.state === 'stopped', null, {
        timeout: 8_000,
      });
    if (context === 'run' && input !== 'estop')
      assert.equal(
        await page.evaluate(() => window.WBControl._G.job.state),
        'paused',
        `${label}: program paused`,
      );

    await assertBlocked(page, input, label);
    await assertStill(page, `${label}, after the refused commands`, 300);

    await setInput(page, input, false);
    await page.waitForFunction(() => window.WBFeed.blockWhy() === '');
    await page.waitForFunction(() => document.querySelector('#sbWhy').hidden);
    if (context === 'run' && input === 'lid') {
      /* the lid only holds: once it is closed, the program resumes where it stopped */
      await page.evaluate(() => window.WBControl.machine.pauseJob());
      await page.waitForFunction(() => window.WBControl._sim.st === 'Run');
    }
  } finally {
    await cleanUp(page);
  }
}

/**
 * Homing whose $H ends while a driver alarm is active is not accepted, even if nothing stopped it (here the
 * alarm is set without its "A" line, so the app never sent a reset): the machine stays not homed.
 * @param {import('playwright').Page} page
 */
async function homingRefusedUnderAlarm(page) {
  try {
    await startMoving(page, 'home', 'seen');
    await page.evaluate(() => (window.WBFeed.PI.alarm = 4));
    await homingEnds(page, 'alarm set quietly during $H', 30_000);
    assert.equal(await page.evaluate(() => window.WBControl._G.homed), false, 'not homed');
    assert.match(
      await page.evaluate(() => window.msgs.join('\n')),
      /Homing not accepted: driver alarm on Z bend/,
    );
  } finally {
    await page.evaluate(() => (window.WBFeed.PI.alarm = 0));
    await cleanUp(page);
  }
}

/**
 * The lid switch is not fitted (firmware LID_PIN = None): the monitor reports lid -1 in its state line and never
 * sends a D line. The app shows no lid, blocks nothing for it, and a program runs.
 * @param {import('playwright').Page} page
 */
async function lidNotFitted(page) {
  await page.evaluate(() => {
    const pico = window.WBFeed.FM.sim;
    pico.lid = -1;
    pico.write(new TextEncoder().encode('I'));
  });
  await page.waitForFunction(() => window.WBFeed.inputs().lid === -1);
  assert.equal(await page.evaluate(() => window.WBFeed.blockWhy()), '');
  await page.waitForFunction(() => {
    const text = document.querySelector('#fmIn').textContent;
    return /Drivers OK/.test(text) && !/Lid/.test(text);
  });
  await homeFirst(page);
  await page.evaluate(() => {
    window.WBControl.load('nolid.nc', 'G21 G90\nG1 Z5 F600\nM30\n', { appWritten: true });
    window.WBControl.machine.startJob(false);
  });
  await page.waitForFunction(() => window.WBControl._G.job.state === 'done', null, {
    timeout: 15_000,
  });
  /* put the simulator's lid back (closed) for the other scenarios */
  await page.evaluate(() => {
    const pico = window.WBFeed.FM.sim;
    pico.lid = 0;
    pico.write(new TextEncoder().encode('I'));
  });
  await page.waitForFunction(() => window.WBFeed.inputs().lid === 0);
}

module.exports = {
  INPUTS,
  CONTEXTS,
  prepare,
  scenario,
  lidNotFitted,
  homingRefusedUnderAlarm,
  homeFirst,
};
