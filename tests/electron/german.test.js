/* global document, window */
'use strict';

/* The German interface (Settings › App › Language) must not change what the app does: the same L bracket is
   designed, planned and run on the simulator, and the places that once broke in German (Settings sections,
   File › Export…, machine test readings, numbers the code reads back) are checked. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { launch, seedSettings } = require('./helpers');

test(
  'The German interface designs, plans and runs the L bracket like the English one',
  { timeout: 150_000 },
  async () => {
    const profile = await mkdtemp(join(tmpdir(), 'wire-bender-de-'));
    let app;
    try {
      await seedSettings(profile, {
        'wirecam.firstRunTour': 'dismissed',
        'wirecam.app': JSON.stringify({ lang: 'de' }),
      });
      app = await launch(profile);
      const page = await app.firstWindow({ timeout: 20_000 });
      page.setDefaultTimeout(15_000);
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      page.on('console', (message) => {
        if (message.type() === 'error') errors.push(message.text());
      });
      await page.waitForFunction(() => Boolean(window.WB && window.WBControl && window.WBI18N));
      assert.equal(await page.locator('html').getAttribute('lang'), 'de');
      assert.equal(
        (await page.locator('[data-wsbtn="design"]').textContent()).includes('Entwurf'),
        true,
      );

      // Design: open the L bracket from Shapes › Examples
      await page.getByRole('button', { name: /^(FORMEN|SHAPES)/ }).click();
      await page.getByRole('button', { name: 'Beispiele', exact: true }).click();
      await page
        .locator('.excard')
        .filter({ hasText: 'L bracket' })
        .locator('button')
        .first()
        .click();
      await page.waitForFunction(() => window.WB.part().name === 'L bracket');

      // File › Export… shows the export buttons
      await page.locator('#bFile').click();
      await page.locator('[data-fm="exp"]').click();
      await page.waitForFunction(() => {
        const b = document.querySelector('[data-exp="json"]');
        if (!b) return false;
        const r = b.getBoundingClientRect();
        return r.top >= 0 && r.bottom <= window.innerHeight && r.width > 0;
      });

      // Settings: every section is there
      await page.locator('#bSet').click();
      await page.locator('#setOv').waitFor();
      const sections = await page.evaluate(() =>
        Object.fromEntries(
          ['machine', 'motion', 'safety', 'material'].map((k) => [
            k,
            document.querySelectorAll(`#set-${k} .blk`).length,
          ]),
        ),
      );
      for (const [k, n] of Object.entries(sections))
        assert.ok(n > 0, `Settings › ${k} is empty in German`);
      await page.locator('#setClose').click();
      await page.locator('#setOv').waitFor({ state: 'hidden' });

      // Control: simulator, home, then the run
      await page.locator('[data-wsbtn="control"]').click();
      await page.getByRole('button', { name: 'Simulator ausprobieren', exact: true }).click();
      await page.waitForFunction(() => window.WBControl.connected);
      // with homing on, the board (and the simulator) starts locked in Alarm until it is homed
      await page.waitForFunction(() => ['Idle', 'Alarm'].includes(window.WBControl._G.st));
      await page.locator('#aHome').click();
      await page.locator('#askOk').click();
      await page.waitForFunction(
        () => window.WBControl._G.homed && window.WBControl._G.st === 'Idle',
        null,
        {
          timeout: 60_000,
        },
      );
      await page.locator('[data-wsbtn="program"]').click();
      await page.waitForFunction(() => window.WBProgram?.plan()?.part.name === 'L bracket');
      await page.locator('#pSend').click();
      await page.getByRole('button', { name: 'Passt — senden' }).click();
      await page.locator('#rStart').click();
      const preflight = page.locator('#pfT').locator('xpath=..');
      await preflight.waitFor();
      // the safety text is German too (safety-de.js): the items, the boxes ticked and the program's prompts
      await preflight.getByText('Vor dem Start', { exact: true }).waitFor();
      await preflight.getByText('Maschine verbunden', { exact: true }).waitFor();
      await preflight
        .getByText('Nichts Loses im Biegebereich; Hände weg', { exact: true })
        .waitFor();
      for (const checkbox of await preflight.getByRole('checkbox').all()) await checkbox.check();
      await preflight.getByRole('button', { name: 'Start', exact: true }).click();
      await page
        .locator('#rPText')
        .filter({ hasText: /^Werkzeugsatz T\d .*-Draht laden.*Dann Fortsetzen drücken\.$/ })
        .waitFor();
      for (let i = 0; i < 2; i++) {
        await page.waitForFunction(() => {
          const b = document.getElementById('rResume');
          return b && !b.disabled && b.offsetParent;
        });
        await page.locator('#rResume').click();
      }
      await page.waitForFunction(
        () => window.WBControl._G.job && window.WBControl._G.job.state === 'done',
        null,
        {
          timeout: 60_000,
        },
      );
      assert.equal(await page.evaluate(() => window.WBControl._G.job.errors), 0);
      assert.deepEqual(errors, [], 'renderer errors');
    } finally {
      if (app) await app.close().catch(() => {});
      await rm(profile, { recursive: true, force: true, maxRetries: 5 });
    }
  },
);
