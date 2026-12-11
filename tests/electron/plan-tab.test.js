/* global document, window */
const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdir, mkdtemp, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { _electron: electron } = require('playwright');

test('Space opens the Plan tab sections instead of playing', { timeout: 90_000 }, async () => {
  const profile = await mkdtemp(join(tmpdir(), 'wire-bender-plan-'));
  let app;
  try {
    await mkdir(join(profile, 'data'));
    await writeFile(
      join(profile, 'data', 'settings.json'),
      JSON.stringify({ 'wirecam.firstRunTour': 'dismissed', 'wirecam.toured': '1' }),
    );
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    app = await electron.launch({
      executablePath: require('electron'),
      env,
      args: [
        join(__dirname, 'main.js'),
        `--user-data-dir=${profile}`,
        '--use-angle=swiftshader',
        '--enable-unsafe-swiftshader',
      ],
      timeout: 30_000,
    });
    const page = await app.firstWindow();
    page.setDefaultTimeout(30_000);
    // The starter part has one warning (tight radius) and routine notes.
    await page.locator('[data-wsbtn="program"]').click();
    await page.waitForFunction(() => window.WBProgram?.plan());
    for (const selector of ['#pIss summary', '#pNotesSec > summary', '#pTdet > summary']) {
      const summary = page.locator(selector).first();
      await summary.focus();
      await page.keyboard.press('Space');
      await page.waitForFunction((s) => document.querySelector(s).parentElement.open, selector);
      assert.equal(await page.evaluate(() => window.WBProgram.rpDbg().playing), false, selector);
    }
    // Anywhere else, Space still plays.
    await page.evaluate(() => document.activeElement.blur());
    await page.keyboard.press('Space');
    assert.equal(await page.evaluate(() => window.WBProgram.rpDbg().playing), true);
  } finally {
    await app?.close();
    await rm(profile, { recursive: true, force: true, maxRetries: 5 });
  }
});
