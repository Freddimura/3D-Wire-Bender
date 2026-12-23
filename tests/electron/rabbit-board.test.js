/* global document, window */
/* The simulator answering the way the Rabbit GRBL 1.6.2 source says the board does (grblsim.js, opt.rabbit): the
   welcome line "Rabbit GRBL v1.6.2 Build 20260322", a version line without a firmware name, and Y, Z and A at the
   pull-off (+2) after $H. Control has to see its restart, home it and take it for the right firmware. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { launch } = require('./helpers');
const { homeFirst } = require('../interlock-scenarios');

test(
  'Control sees a Rabbit GRBL board restart, homes it and knows its firmware',
  { timeout: 150_000 },
  async () => {
    const profile = await mkdtemp(join(tmpdir(), 'wire-bender-rabbit-'));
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
        () => window.WBControl?.connected && window.WBControl._G.st === 'Alarm',
      );
      const idle = () =>
        page.waitForFunction(
          () => window.WBControl._G.st === 'Idle' && window.WBControl._sim.st === 'Idle',
        );
      await page.evaluate(() => {
        window.WBControl._sim.opt.rabbit = true;
        window.WBControl.machine.send('$X');
      });
      await idle();

      /* a restart with lines in flight: the console's reset button sends the soft reset and nothing else, so
         only the board's welcome line tells the app that those lines are gone */
      await page.evaluate(() => {
        window.answers = [];
        /* more lines than the board's 15 planner blocks, so some stay unanswered in its receive buffer */
        for (let i = 1; i <= 40; i++)
          window.WBControl.machine.send(`G1 X${i * 40} F300`, {
            quiet: true,
            cb: (ok, code) => window.answers.push(ok ? 'ok' : code),
          });
      });
      await page.waitForFunction(
        () => window.answers.length >= 10 && window.WBControl._G.inflight.length > 0,
      );
      await page.locator('#aReset').click();
      await page.waitForFunction(() => /^Rabbit GRBL v/.test(window.WBControl._G.welcome));
      await page.waitForFunction(() => window.answers.length === 40);
      assert.ok(
        (await page.evaluate(() => window.answers)).includes('dropped'),
        'the lines the board forgot were failed',
      );
      assert.equal(
        await page.evaluate(
          () => window.WBControl._G.inflight.length + window.WBControl._G.queue.length,
        ),
        0,
      );
      await page
        .locator('#clog')
        .getByText('GRBL reset: buffered commands were dropped.')
        .first()
        .waitFor({ state: 'attached' });
      /* the next question reaches the one who asked */
      assert.equal(
        await page.evaluate(
          () => new Promise((resolve) => window.WBControl.machine.send('$X', { cb: resolve })),
        ),
        true,
      );

      /* $H leaves Y, Z and A at the pull-off, and the version line says nothing about Rabbit */
      await homeFirst(page);
      await idle();
      assert.deepEqual(await page.evaluate(() => window.WBControl._G.mpos.slice(1, 4)), [2, 2, 2]);
      assert.equal(await page.evaluate(() => window.WBControl._G.ver), '1.1h.20260322');
      assert.equal(
        await page.evaluate(() =>
          window.WBMachineSettings.hasHomingOrder({
            settings: window.WBControl._G.settings,
            ver: window.WBControl._G.ver,
          }),
        ),
        true,
      );
    } finally {
      if (app) await app.close();
      await rm(profile, { recursive: true, force: true });
    }
  },
);
