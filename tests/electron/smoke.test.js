/* global window */
const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { _electron: electron } = require('playwright');

test(
  'Electron designs, plans and runs an example on the simulator',
  { timeout: 120_000 },
  async () => {
    const profile = await mkdtemp(join(tmpdir(), 'wire-bender-smoke-'));
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    let app;
    try {
      app = await electron.launch({
        executablePath: require('electron'),
        env,
        args: [
          join(__dirname, 'main.js'),
          `--user-data-dir=${profile}`,
          '--enable-unsafe-swiftshader',
        ],
        timeout: 30_000,
      });
      const page = await app.firstWindow({ timeout: 20_000 });
      page.setDefaultTimeout(15_000);
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      page.on('console', (message) => {
        if (message.type() === 'error') errors.push(message.text());
      });
      // Reload with listeners attached so startup errors count too.
      await page.reload();

      await page.locator('[data-wsbtn="control"]').click();
      await page.getByRole('button', { name: 'Try the simulator', exact: true }).click();
      await page
        .locator('#cBig')
        .filter({ hasText: /^Home$/ })
        .click();
      await page.getByRole('button', { name: 'It is within 160°: home' }).click();
      await page.locator('#cBig').filter({ hasText: 'Open a program' }).waitFor();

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
      await page.locator('#rStart').click();

      const preflight = page.getByRole('dialog', { name: 'Before starting' });
      await preflight.waitFor();
      for (const checkbox of await preflight.getByRole('checkbox').all()) await checkbox.check();
      await preflight.getByRole('button', { name: 'Start', exact: true }).click();

      for (const prompt of [/Fit tooling set/i, /Cut the part off/i]) {
        await page.locator('#rPText').filter({ hasText: prompt }).waitFor();
        await page.locator('#rResume').click();
      }
      await page
        .locator('#rState')
        .filter({ hasText: /^Done$/ })
        .waitFor();
      assert.match(await page.locator('#rBend').textContent(), /All 1 bends made/);
      assert.equal(await page.evaluate(() => window.WBControl._G.job.errors), 0);
      assert.deepEqual(errors, [], 'renderer errors');
    } finally {
      try {
        await app?.close();
      } finally {
        await rm(profile, { recursive: true, force: true, maxRetries: 5 });
      }
    }
  },
);
