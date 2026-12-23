/* global document, window, PointerEvent */
/* Run-safety guards on the built-in simulators: bounded jogs, interlocks before a start, no manual commands
   inside a running program, and a feed hold when GRBL rejects a program line. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { launch } = require('./helpers');
const { homeFirst } = require('../interlock-scenarios');

/* record every line and realtime byte the app writes to the simulator */
async function tap(page) {
  await page.evaluate(() => {
    const link = window.WBControl._G.link;
    window.sent = [];
    const w = link.write.bind(link);
    link.write = (bytes) => {
      window.sent.push(
        bytes.length === 1 && bytes[0] !== 10
          ? `rt:${bytes[0]}`
          : new TextDecoder().decode(bytes).trim(),
      );
      w(bytes);
    };
  });
}
const sent = (page) => page.evaluate(() => window.sent.slice());
const clear = (page) => page.evaluate(() => (window.sent.length = 0));

async function contJog(page, axis, dir) {
  await page.evaluate(
    ([k, d]) => {
      const box = document.querySelector('#jogCont');
      if (!box.checked) box.click();
      const b = document.querySelector(`#jogAxes [data-jog="${k}"][data-dir="${d}"]`);
      b.disabled = false;
      b.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1 }));
      b.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1 }));
    },
    [axis, dir],
  );
}

test('Run-safety guards hold on the simulator', { timeout: 150_000 }, async () => {
  const profile = await mkdtemp(join(tmpdir(), 'wire-bender-safety-'));
  let app;
  try {
    app = await launch(profile);
    const page = await app.firstWindow({ timeout: 20_000 });
    page.setDefaultTimeout(15_000);
    await page.addInitScript(() => {
      document.addEventListener('DOMContentLoaded', () => document.querySelector('#hSim').click());
    });
    await page.reload();
    await page.locator('[data-wsbtn="control"]').click();
    await page.waitForFunction(
      () => window.WBControl.connected && /^(Idle|Alarm)$/.test(window.WBControl._G.st),
    );
    await tap(page);

    /* not homed: a continuous jog is bounded to a short blind move */
    if ((await page.evaluate(() => window.WBControl._G.st)) === 'Alarm')
      await page.evaluate(() => window.WBControl.machine.send('$X'));
    await page.waitForFunction(() => window.WBControl._G.st === 'Idle');
    await clear(page);
    await contJog(page, 'Z', 1);
    await page.waitForFunction(() => window.sent.some((l) => l.startsWith('$J=')));
    assert.ok(
      (await sent(page)).includes(
        '$J=G91G21Z45F' + (await page.evaluate(() => window.WBControl.machine.cfg().jogFeed)),
      ),
    );
    await page.waitForFunction(() => window.WBControl._G.st === 'Idle');

    /* home, then a continuous jog stops at the CAM travel */
    await page
      .locator('#cBig')
      .filter({ hasText: /^Home$/ })
      .click();
    await page.getByRole('button', { name: 'Within 30°: home' }).click();
    await page.waitForFunction(
      () => window.WBControl._G.homed && window.WBControl._G.st === 'Idle',
      null,
      {
        timeout: 60_000,
      },
    );
    await clear(page);
    await contJog(page, 'A', -1);
    await page.waitForFunction(() => window.sent.some((l) => l.startsWith('$J=')));
    const ja = (await sent(page)).find((l) => l.startsWith('$J='));
    const da = -parseFloat(/A(-?[\d.]+)/.exec(ja)[1]);
    const rot = await page.evaluate(() => window.WBProgram.profile().rotLimit);
    assert.ok(da > 0 && da <= rot + 1, `A jog ${da} within ±${rot}`);
    await page.evaluate(() => window.WBControl.machine.realtime(0x85));
    await page.waitForFunction(() => window.WBControl._G.st === 'Idle');

    /* plan the L bracket and send it */
    await page.locator('[data-wsbtn="design"]').click();
    await page.getByRole('button', { name: /^SHAPES/ }).click();
    await page.getByRole('button', { name: 'Examples', exact: true }).click();
    await page
      .locator('.excard')
      .filter({ hasText: 'L bracket' })
      .getByRole('button', { name: 'Open' })
      .click();
    await page.locator('[data-wsbtn="program"]').click();
    await page.waitForFunction(() => window.WBProgram?.plan()?.part.name === 'L bracket');
    await page.locator('#pSend').click();
    await page.getByRole('button', { name: 'Looks right — send' }).click();

    /* an open lid (feed monitor simulator) blocks the pre-flight check and a direct start */
    await page.evaluate(() => window.WBFeed.connect());
    await page.waitForFunction(() => window.WBFeed.connected);
    await page.evaluate(() => {
      window.WBFeed.FM.sim.setLid(1);
      window.WBFeed.FM.sim.emit();
    });
    await page.waitForFunction(() => window.WBFeed.blockWhy() === 'the lid is open');
    await page.locator('#rStart').click();
    const preflight = page.getByRole('dialog', { name: 'Before starting' });
    await preflight.waitFor();
    await preflight.getByText('Interlock: the lid is open').waitFor();
    for (const checkbox of await preflight.getByRole('checkbox').all()) await checkbox.check();
    assert.equal(
      await preflight.getByRole('button', { name: 'Start', exact: true }).isDisabled(),
      true,
    );
    await preflight.getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.evaluate(() => window.WBControl.machine.startJob(false));
    assert.equal(await page.evaluate(() => window.WBControl._G.job.state), 'ready');

    await page.evaluate(() => {
      window.WBFeed.FM.sim.setLid(0);
      window.WBFeed.FM.sim.emit();
    });
    await page.waitForFunction(() => window.WBFeed.blockWhy() === '');
    await page.evaluate(() => window.WBFeed.disconnect());
    await page.locator('#rStart').click();
    await preflight.waitFor();
    for (const checkbox of await preflight.getByRole('checkbox').all()) await checkbox.check();
    await preflight.getByRole('button', { name: 'Start', exact: true }).click();

    /* at the first prompt the program is running: manual commands are refused */
    await page
      .locator('#rPText')
      .filter({ hasText: /Fit tooling set/i })
      .waitFor();
    await clear(page);
    assert.equal(await page.evaluate(() => window.WBControl.machine.send('G10 L20 P0 X0')), false);
    assert.equal(
      await page.evaluate(() => window.WBControl.machine.send('$J=G91G21Z5F600')),
      false,
    );
    assert.equal(
      await page.evaluate(() => window.WBControl.machine.send('$G', { quiet: true })),
      true,
    );
    await page.waitForTimeout(300);
    assert.deepEqual(
      (await sent(page)).filter((l) => !l.startsWith('rt:')),
      ['$G'],
    );
    /* a Program change while the part runs keeps the plan it was sent from (the off-plan hold, the live view and
       the resume program follow it); the change is planned once the part has ended */
    const sentRev = await page.evaluate(() => {
      window.sentPlan = window.WBProgram.plan();
      return window.sentPlan.rev;
    });
    await page.evaluate((rev) => {
      const select = document.querySelector('#pDir');
      select.value = rev ? 'fwd' : 'rev';
      select.dispatchEvent(new Event('change'));
    }, sentRev);
    await page.waitForTimeout(500);
    assert.equal(
      await page.evaluate(
        () =>
          window.WBProgram.plan() === window.sentPlan &&
          window.WBControl._G.job.plan === window.sentPlan,
      ),
      true,
      'the running part keeps its plan',
    );
    /* the machine stands still at the prompt: its status reports keep coming, but the 3D view is not drawn again for
       them. Without a graphics card one picture takes seconds, and the screen fell behind the buttons */
    await page.evaluate(() => {
      const { frameRatio } = window.WBViewSharpness;
      window.lastDrawn = Date.now();
      window.WBViewSharpness.frameRatio = (...args) => {
        window.lastDrawn = Date.now();
        return frameRatio(...args);
      };
    });
    await page.waitForFunction(
      () => window.WBControl._G.lastStatus - window.lastDrawn > 4000,
      null,
      {
        polling: 100,
      },
    );
    await page.locator('#rResume').click();
    await page
      .locator('#rPText')
      .filter({ hasText: /Cut the part off/i })
      .waitFor();
    assert.equal(
      await page.evaluate(() => window.WBProgram.plan() === window.sentPlan),
      true,
      'still the sent plan at the last prompt',
    );
    await page.locator('#rResume').click();
    await page
      .locator('#rState')
      .filter({ hasText: /^Done$/ })
      .waitFor();
    /* the run screen covers the workspace buttons */
    await page.evaluate(() => (window.location.hash = 'program'));
    await page.waitForFunction(() => window.WBProgram.plan() !== window.sentPlan, null, {
      timeout: 30_000,
    });
    assert.equal(
      await page.evaluate(() => window.WBProgram.plan().rev),
      !sentRev,
      'the change is planned after the part',
    );
    await page.evaluate(() => (window.location.hash = 'control'));

    /* a program nobody simulated (a file opened in Control) is shown but never started */
    await page.evaluate(() => window.WBControl.load('file.nc', 'G21 G90\nG1 Z60 F300\n'));
    await clear(page);
    assert.equal(await page.evaluate(() => window.WBControl.machine.startJob(false)), false);
    assert.equal(await page.evaluate(() => window.WBControl._G.job.state), 'ready');
    assert.equal(await page.evaluate(() => window.WBControl._sim.st), 'Idle');

    /* a line GRBL rejects pauses the program and holds the machine */
    await page.evaluate(() =>
      window.WBControl.load('bad.nc', 'G21 G90\nG1 Y1 F300\nG4\nG1 Y0 F300\n', {
        appWritten: true,
      }),
    );
    await clear(page);
    await page.evaluate(() => window.WBControl.machine.startJob(false));
    await page.waitForFunction(() => window.WBControl._G.job.errors === 1);
    assert.equal(await page.evaluate(() => window.WBControl._G.job.state), 'paused');
    assert.ok((await sent(page)).includes('rt:33'), 'feed hold sent');
    /* Resume asks first whether the part may go on without the refused line; Keep paused keeps it held */
    await clear(page);
    await page.evaluate(() => {
      window.WBControl.machine.pauseJob();
    });
    await page.locator('#askT').filter({ hasText: 'Resume without the refused line?' }).waitFor();
    assert.match(await page.locator('#askOv').textContent(), /line 3: G4/);
    await page.locator('#askNo').click();
    assert.equal(await page.evaluate(() => window.WBControl._G.job.state), 'paused');
    assert.ok(!(await sent(page)).includes('rt:126'), 'no cycle start sent');
    await page.evaluate(() => window.WBControl.machine.stopJob());
    await page.waitForFunction(() => window.WBControl._G.job.state === 'stopped', null, {
      timeout: 10_000,
    });
  } finally {
    await app?.close();
    await rm(profile, { recursive: true, force: true });
  }
});

test(
  'A silent feed monitor blocks motion, and an A move is recorded before it starts',
  { timeout: 90_000 },
  async () => {
    const profile = await mkdtemp(join(tmpdir(), 'wire-bender-safety2-'));
    let app;
    try {
      app = await launch(profile);
      const page = await app.firstWindow({ timeout: 20_000 });
      page.setDefaultTimeout(15_000);
      await page.addInitScript(() => {
        document.addEventListener('DOMContentLoaded', () =>
          document.querySelector('#hSim').click(),
        );
      });
      await page.reload();
      await page.locator('[data-wsbtn="control"]').click();
      await page.waitForFunction(
        () => window.WBControl.connected && /^(Idle|Alarm)$/.test(window.WBControl._G.st),
      );
      await page
        .locator('#cBig')
        .filter({ hasText: /^Home$/ })
        .click();
      await page.getByRole('button', { name: 'Within 30°: home' }).click();
      await page.waitForFunction(
        () => window.WBControl._G.homed && window.WBControl._G.st === 'Idle',
        null,
        {
          timeout: 60_000,
        },
      );

      /* an A jog marks the head as moving the moment it is sent */
      await page.evaluate(() => {
        window.WBControl.machine.send('$J=G91G21A10F1800');
      });
      assert.equal(
        await page.evaluate(() => JSON.parse(localStorage.getItem('wirecam.lastA')).moving),
        true,
      );
      await page.evaluate(() => window.WBControl.machine.realtime(0x85));

      /* the Pico simulator goes quiet: within two seconds nothing may start or move */
      await page.evaluate(() => window.WBFeed.connect());
      await page.waitForFunction(() => window.WBFeed.connected);
      assert.equal(await page.evaluate(() => window.WBFeed.blockWhy()), '');
      await page.evaluate(() => {
        const sim = window.WBFeed.FM.sim;
        sim.emit = () => {};
      });
      await page.waitForFunction(
        () => window.WBFeed.blockWhy() === 'the feed monitor stopped answering',
        null,
        {
          timeout: 5_000,
        },
      );
      await page.waitForFunction(() => window.WBFeed.PI.stale === true, null, { timeout: 2_000 });
    } finally {
      await app?.close();
      await rm(profile, { recursive: true, force: true });
    }
  },
);

test(
  'Moves obey the interlock, a lost feed monitor holds the run, and Done waits for the machine to stop',
  { timeout: 120_000 },
  async () => {
    const profile = await mkdtemp(join(tmpdir(), 'wire-bender-safety3-'));
    let app;
    try {
      app = await launch(profile);
      const page = await app.firstWindow({ timeout: 20_000 });
      page.setDefaultTimeout(15_000);
      await page.addInitScript(() => {
        document.addEventListener('DOMContentLoaded', () =>
          document.querySelector('#hSim').click(),
        );
      });
      await page.reload();
      await page.locator('[data-wsbtn="control"]').click();
      await page.waitForFunction(
        () => window.WBControl.connected && /^(Idle|Alarm)$/.test(window.WBControl._G.st),
      );
      if ((await page.evaluate(() => window.WBControl._G.st)) === 'Alarm')
        await page.evaluate(() => window.WBControl.machine.send('$X'));
      await page.waitForFunction(() => window.WBControl._G.st === 'Idle');
      /* a program starts only on a homed machine */
      await homeFirst(page);
      await tap(page);

      /* storage full: a machine record the next start relies on is not saved, and the Control log says so */
      const storageFull = await page.evaluate(() => {
        const setItem = Storage.prototype.setItem;
        Storage.prototype.setItem = () => {
          throw new Error('QuotaExceededError');
        };
        try {
          return {
            set: window.WBU.LS.set('wirecam.test', 1),
            zero: window.WBControl.machine.recordZero(),
            log: document.querySelector('#clog').textContent,
          };
        } finally {
          Storage.prototype.setItem = setItem;
        }
      });
      assert.equal(storageFull.set, false, 'a failed write returns false');
      assert.equal(storageFull.zero, true);
      await page.waitForFunction(() =>
        /Could not save wirecam\.g54/.test(document.querySelector('#clog').textContent),
      );

      /* a program without M30: the last ok arrives while the disc is still turning */
      await page.evaluate(() =>
        window.WBControl.load('slow.nc', 'G21 G90\nG1 Z60 F1200\n', { appWritten: true }),
      );
      await page.evaluate(() => window.WBControl.machine.startJob(false));
      await page.waitForFunction(() => {
        const j = window.WBControl._G.job;
        return j.acked >= j.cmds.length && window.WBControl._G.st === 'Run';
      });
      assert.equal(
        await page.evaluate(() => window.WBControl._G.job.state),
        'run',
        'still a running job while it moves',
      );
      await page.waitForFunction(() => window.WBControl._G.job.state === 'done', null, {
        timeout: 30_000,
      });
      assert.equal(await page.evaluate(() => window.WBControl._G.st), 'Idle');

      /* a driver alarm blocks a move from any button or the console, not only Start, Home and Jog */
      await page.evaluate(() => window.WBFeed.connect());
      await page.waitForFunction(() => window.WBFeed.connected);
      await page.evaluate(() => (window.WBFeed.PI.alarm = 4));
      await clear(page);
      assert.equal(
        await page.evaluate(() => window.WBControl.machine.send('G90 G0 X0 Y0 Z0 A0')),
        false,
      );
      assert.equal(
        await page.evaluate(() => window.WBControl.machine.send('G53 G1 Z10 F600')),
        false,
      );
      assert.equal(
        await page.evaluate(() => window.WBControl.machine.send('$G')),
        true,
        'reports still go out',
      );
      assert.equal(
        await page.evaluate(() => window.WBControl.machine.send('G92 X0')),
        true,
        'offsets are not moves',
      );
      await page.waitForFunction(() => window.sent.includes('G92 X0'));
      assert.equal(
        (await sent(page)).some((l) => /G0 X0|G53/.test(l)),
        false,
      );
      await page.evaluate(() => (window.WBFeed.PI.alarm = 0));
      /* the driver alarm cost the home: home again before the next program */
      await homeFirst(page);
      await clear(page);

      /* the feed monitor's link drops during a run: the run is held and stays held */
      await page.evaluate(() =>
        window.WBControl.load('long.nc', 'G21 G90\nG1 Z0 F300\nG1 Z60 F300\nG1 Z0 F300\nM30\n', {
          appWritten: true,
        }),
      );
      await page.evaluate(() => window.WBControl.machine.startJob(false));
      await page.waitForFunction(() => window.WBControl._G.st === 'Run');
      await clear(page);
      await page.evaluate(() => window.WBFeed.FM.link.onClose());
      assert.equal(await page.evaluate(() => window.WBControl._G.job.state), 'paused');
      assert.ok((await sent(page)).includes('rt:33'), 'feed hold sent');
      assert.equal(
        await page.evaluate(() => window.WBFeed.blockWhy()),
        'the feed monitor disconnected',
      );
      assert.equal(
        await page.evaluate(() => window.WBControl.machine.realtime(0x7e)),
        false,
        'resume refused',
      );
      await page.locator('#fmNote button').click();
      assert.equal(await page.evaluate(() => window.WBFeed.blockWhy()), '');
      await page.evaluate(() => window.WBControl.machine.stopJob());
      await page.waitForFunction(() => window.WBControl._G.job.state === 'stopped', null, {
        timeout: 10_000,
      });
    } finally {
      await app?.close();
      await rm(profile, { recursive: true, force: true });
    }
  },
);

test('closing the page stops a jog and homing', { timeout: 90_000 }, async () => {
  const profile = await mkdtemp(join(tmpdir(), 'wire-bender-closing-'));
  let app;
  try {
    app = await launch(profile);
    const page = await app.firstWindow({ timeout: 20_000 });
    page.setDefaultTimeout(15_000);
    await page.addInitScript(() => {
      document.addEventListener('DOMContentLoaded', () => document.querySelector('#hSim').click());
    });
    /* connected to the simulator, unlocked; the bytes go to sessionStorage, which outlives the page */
    const ready = async () => {
      await page.waitForFunction(
        () => window.WBControl?.connected && window.WBControl._G.st === 'Alarm',
      );
      await page.evaluate(() => window.WBControl.machine.send('$X'));
      await page.waitForFunction(() => window.WBControl._G.st === 'Idle');
      await page.evaluate(() => {
        window.sessionStorage.setItem('bytes', '');
        const link = window.WBControl._G.link;
        const write = link.write.bind(link);
        link.write = (bytes) => {
          if (bytes.length === 1 && bytes[0] !== 0x3f)
            window.sessionStorage.setItem(
              'bytes',
              window.sessionStorage.getItem('bytes') + bytes[0] + ' ',
            );
          write(bytes);
        };
      });
    };
    const bytes = async () =>
      (await page.evaluate(() => window.sessionStorage.getItem('bytes'))).trim().split(' ');
    await page.reload();
    await ready();

    await page.evaluate(() => window.WBControl.machine.send('$J=G91G21Z40F300'));
    await page.waitForFunction(() => window.WBControl._G.st === 'Jog');
    await page.reload();
    assert.equal((await bytes())[0], String(0x21), 'the jog is held');

    await ready();
    await page.evaluate(() => window.WBControl.machine.send('$H'));
    await page.waitForFunction(() => window.WBControl._G.st === 'Home');
    await page.reload();
    assert.equal((await bytes())[0], String(0x18), 'homing is reset');

    /* nothing moves: nothing is sent */
    await ready();
    await page.reload();
    assert.deepEqual(await bytes(), ['']);
  } finally {
    await app?.close();
    await rm(profile, { recursive: true, force: true, maxRetries: 5 });
  }
});
