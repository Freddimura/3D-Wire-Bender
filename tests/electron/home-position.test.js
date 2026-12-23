/* global document, window */
/* Stock GRBL 1.1 leaves machine zero at the far end of the travel after $H, so Y, Z and A stand at −10, −18 and −18
   there and not at 0. Whether the Rabbit board does the same is not known yet, so Control has to work with both:
   everything it bounds, checks and stores goes through the work zero (G54). */
const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { launch } = require('./helpers');
const { homeFirst } = require('../interlock-scenarios');

test(
  'Control works on a board that homes to the end of its travel',
  { timeout: 150_000 },
  async () => {
    const profile = await mkdtemp(join(tmpdir(), 'wire-bender-home-'));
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
      const send = (line) => page.evaluate((l) => window.WBControl.machine.send(l), line);
      const idle = () =>
        page.waitForFunction(
          () => window.WBControl._G.st === 'Idle' && window.WBControl._sim.st === 'Idle',
        );
      const work = () =>
        page.evaluate(() => {
          const { mpos, wco } = window.WBControl._G;
          return mpos.slice(1, 4).map((v, i) => Math.round((v - wco[i + 1]) * 100) / 100);
        });
      await page.evaluate(() => (window.WBControl._sim.opt.homeToTravel = true));
      await send('$X');
      for (const line of ['$131=12', '$132=20', '$133=20']) await send(line);
      await homeFirst(page);
      await page.waitForFunction(() => window.WBControl._G.mpos[1] === -10);
      assert.deepEqual(
        await page.evaluate(() => window.WBControl._G.mpos.slice(1, 4)),
        [-10, -18, -18],
      );

      /* store the bend zero there, as the first setup does */
      await page.evaluate(
        () =>
          new Promise((resolve) =>
            window.WBControl.machine.send('G10 L20 P1 Y0 Z0 A0', {
              cb: () => resolve(window.WBControl.machine.recordZero()),
            }),
          ),
      );
      await page.waitForFunction(() => window.WBControl._G.wco[1] === -10);
      assert.deepEqual(await work(), [0, 0, 0]);

      /* a program runs in work coordinates and turns the machine by the right amounts */
      await page.evaluate(() =>
        window.WBControl.load('job.nc', 'G21 G90\nG0 Y10\nG0 Z60 A90\nG0 Y0\nM30\n', {
          appWritten: true,
        }),
      );
      await page.evaluate(() => window.WBControl.machine.startJob(false));
      await page.waitForFunction(() => window.WBControl._G.job.state === 'done', null, {
        timeout: 40_000,
      });
      await idle();
      assert.deepEqual(
        await page.evaluate(() => window.WBControl._sim.pos.slice(1, 4)),
        [-10, 42, 72],
      );

      /* home again from there: the app knows where Z and A were left, and the work zero still fits. It keeps a
         position as stopped only a moment after the move, and only while homed, so wait for that first */
      await page.waitForFunction(() =>
        ['wirecam.lastZ', 'wirecam.lastA'].every((key, i) => {
          const kept = JSON.parse(window.localStorage.getItem(key));
          return kept && !kept.moving && kept.a === [42, 72][i];
        }),
      );
      await page.evaluate(() => {
        window.WBControl._G.homed = false;
        window.asked = false;
        const ask = window.WBAsk;
        window.WBAsk = (o) => {
          window.asked = true;
          return ask(o);
        };
      });
      await homeFirst(page);
      await idle();
      assert.equal(await page.evaluate(() => window.asked), false, 'the saved Z and A were enough');
      await page.waitForFunction(() => window.WBControl._G.mpos[2] === -18);
      assert.deepEqual(await work(), [0, 0, 0]);

      /* the pre-flight check agrees, and a jog to the end of the travel is measured from the work zero */
      await page.evaluate(() => {
        document.querySelector('#rStart').click();
      });
      const preflight = page.getByRole('dialog', { name: 'Before starting' });
      await preflight.getByText('Bend zero (G54) where the setup stored it').waitFor();
      await preflight.getByRole('button', { name: 'Cancel', exact: true }).click();
      await page.evaluate(() => {
        const { machine } = window.WBControl;
        window.jogs = [];
        const { link } = window.WBControl._G;
        const write = link.write.bind(link);
        link.write = (bytes) => {
          const line = new TextDecoder().decode(bytes);
          if (line.startsWith('$J=')) window.jogs.push(line.trim());
          write(bytes);
        };
        machine.cfg().steps[machine.cfg().stepI] = 100;
        document.querySelector('#jogAxes [data-jog="Y"][data-dir="1"]').disabled = false;
      });
      await page.locator('#jogAxes [data-jog="Y"][data-dir="1"]').click();
      await page.waitForFunction(() => window.jogs.length > 0);
      assert.match(await page.evaluate(() => window.jogs[0]), /^\$J=G91G21Y10F/);

      /* quick clicks add up, but only to the end of the travel: GRBL queues the jogs and its position report
         lags, so the second click gets the 55° that the first one leaves, and the next two get nothing */
      await page.evaluate(() => {
        const plus = document.querySelector('#jogAxes [data-jog="Z"][data-dir="1"]');
        plus.disabled = false;
        for (let click = 0; click < 4; click++)
          plus.dispatchEvent(new Event('pointerdown', { bubbles: true }));
      });
      assert.deepEqual(
        await page.evaluate(() =>
          window.jogs.filter((line) => /Z/.test(line)).map((line) => line.replace(/F.*$/, '')),
        ),
        ['$J=G91G21Z100', '$J=G91G21Z55'],
      );
      await page.waitForFunction(() => window.WBControl._G.mpos[2] === -18 + 155);
      await idle();
    } finally {
      if (app) await app.close();
      await rm(profile, { recursive: true, force: true });
    }
  },
);
