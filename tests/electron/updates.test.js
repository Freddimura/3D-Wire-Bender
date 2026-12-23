/* global document, window */
'use strict';

/* A new version of the app (a stand-in for the release on GitHub, see main.js in this folder): the user is told,
   it downloads by itself, and installing never cuts off a running program. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { launch, seedSettings } = require('./helpers');

/** @param {object} appSettings */
async function start(appSettings) {
  const profile = await mkdtemp(join(tmpdir(), 'wire-bender-update-'));
  await seedSettings(profile, {
    'wirecam.firstRunTour': 'dismissed',
    'wirecam.toured': '1',
    'wirecam.app': JSON.stringify(appSettings),
  });
  const app = await launch(profile, ['--test-update']);
  const page = await app.firstWindow();
  page.setDefaultTimeout(30_000);
  await page.waitForFunction(() => Boolean(window.WB && window.WBControl && window.WBUpdates));
  return {
    app,
    page,
    async stop() {
      await app.close();
      await rm(profile, { recursive: true, force: true, maxRetries: 5 });
    },
  };
}

test(
  'A new version is announced, downloads, and installs after the app has closed',
  { timeout: 90_000 },
  async () => {
    const { app, page, stop } = await start({ lang: 'en' });
    try {
      // by itself, some seconds after the start
      const toast = page.locator('#toast');
      await toast.filter({ hasText: 'Version 9.9.9 is out' }).waitFor();
      await page.locator('#bSet').click();
      const line = page.locator('#appUpdateText');
      await line.filter({ hasText: 'Downloading version 9.9.9: 40 %' }).waitFor();
      const button = page.locator('#appUpdateDo');
      assert.equal(await button.isDisabled(), true);
      assert.equal(await page.locator('[data-app="updates"]').isChecked(), true);
      await page.keyboard.press('Escape');

      await app.evaluate(() => globalThis.testUpdate.endDownload());
      await toast.filter({ hasText: 'Version 9.9.9 is downloaded' }).waitFor();
      await toast.getByRole('button', { name: 'Restart and install' }).waitFor();
      await page.waitForFunction(() =>
        document.getElementById('bSet').classList.contains('hasupdate'),
      );
      // Settings opens at the section with the update
      await page.locator('#bSet').click();
      await page.waitForFunction(() => {
        const box = document.getElementById('appUpdateDo').getBoundingClientRect();
        return box.top >= 0 && box.bottom <= window.innerHeight;
      });
      if (process.env.WB_SHOT) await page.screenshot({ path: `${process.env.WB_SHOT}-en.png` });

      // the app closes the normal way, and the installer comes after the windows
      const finished = app.evaluate(
        ({ app: electronApp }) =>
          new Promise((resolve) =>
            electronApp.once('will-quit', (event) => {
              event.preventDefault();
              resolve(globalThis.testUpdate.finished);
            }),
          ),
      );
      await button.click();
      assert.equal(await finished, true);
    } finally {
      await stop();
    }
  },
);

test(
  'Installing during a program asks first, and keeping it running installs nothing',
  { timeout: 120_000 },
  async () => {
    const { app, page, stop } = await start({ lang: 'de', updates: false });
    try {
      // switched off: nothing by itself, but the menu item looks
      await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0].webContents.send('menu:cmd', 'update'),
      );
      const toast = page.locator('#toast');
      await toast.filter({ hasText: 'Version 9.9.9 ist erschienen' }).waitFor();
      await app.evaluate(() => globalThis.testUpdate.endDownload());
      await toast.filter({ hasText: 'Version 9.9.9 ist heruntergeladen' }).waitFor();
      await page.locator('#bSet').click();
      await page
        .locator('#appUpdateText')
        .filter({ hasText: 'wird installiert, wenn Sie Wire Bender schließen' })
        .waitFor();
      if (process.env.WB_SHOT) await page.screenshot({ path: `${process.env.WB_SHOT}-de.png` });

      // stands in for a running program: the page refuses to unload (control.js), the user keeps it running
      await app.evaluate(({ dialog }) => {
        globalThis.asked = 0;
        dialog.showMessageBoxSync = () => {
          globalThis.asked++;
          return 0;
        };
      });
      await page.evaluate(() => {
        window.keepOpen = (event) => event.preventDefault();
        window.addEventListener('beforeunload', window.keepOpen);
      });
      await page.locator('#appUpdateDo').click();
      while (!(await app.evaluate(() => globalThis.asked)))
        await page.evaluate(() => new Promise((resolve) => window.requestIdleCallback(resolve)));
      assert.equal(await app.evaluate(() => globalThis.testUpdate.finished), false);
      assert.equal(await page.locator('#appUpdateDo').isVisible(), true);
      await page.evaluate(() => window.removeEventListener('beforeunload', window.keepOpen));
    } finally {
      await stop();
    }
  },
);
