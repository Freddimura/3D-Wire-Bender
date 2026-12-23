/* global document, window */
const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdir, mkdtemp, readFile, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { launch } = require('./helpers');

function tour(page) {
  return page.locator('#firstRunTour');
}

async function assertStep(page, title, workspace) {
  await tour(page).getByRole('heading', { name: title }).waitFor();
  assert.equal(
    await tour(page)
      .getByRole('heading')
      .evaluate((el) => el === document.activeElement),
    true,
  );
  assert.equal(await page.locator('.steps .on').getAttribute('data-wsbtn'), workspace);
}

test(
  'Electron first-run tour supports keyboard navigation, Finish and replay',
  { timeout: 90_000 },
  async () => {
    const profile = await mkdtemp(join(tmpdir(), 'wire-bender-tour-'));
    let app;
    try {
      app = await launch(profile);
      let page = await app.firstWindow();
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(900, 600));
      await assertStep(page, '1 / 3 · Design', 'design');
      const before = await page.evaluate(() => ({
        part: window.WB.part(),
        settings: window.WBHost.kv.all(),
      }));
      await page.locator('#firstRunTourRing').waitFor();
      // The card sits clear of the Design toolbar it describes, with a pointer up to the Shapes button
      const spot = await page.evaluate(() => {
        const box = (id) => document.getElementById(id).getBoundingClientRect();
        const arrow = box('firstRunTourArrow');
        const ring = box('firstRunTourRing');
        return {
          card: box('firstRunTourCard').top,
          ribbon: box('ribbon').bottom,
          arrow: {
            shown: !document.getElementById('firstRunTourArrow').hidden,
            top: arrow.top,
            bottom: arrow.bottom,
          },
          ring: ring.bottom,
        };
      });
      assert.ok(
        spot.card >= spot.ribbon,
        `tour card at ${spot.card} is below the toolbar ending at ${spot.ribbon}`,
      );
      assert.ok(spot.arrow.shown, 'the tour points at its target');
      assert.ok(
        Math.abs(spot.arrow.top - spot.ring) <= 1 && Math.abs(spot.arrow.bottom - spot.card) <= 1,
        'the pointer runs from the ring to the card',
      );
      await page.keyboard.press('Tab');
      assert.equal(
        await page.locator('#firstRunSkip').evaluate((el) => el === document.activeElement),
        true,
      );
      await page.keyboard.press('Shift+Tab');
      assert.equal(
        await page.locator('#firstRunNext').evaluate((el) => el === document.activeElement),
        true,
      );
      await page.keyboard.press('Enter');
      await assertStep(page, '2 / 3 · Program', 'program');
      await page.locator('#firstRunTourRing').waitFor();
      // The tour points at More actions when it fits in the window, otherwise at the status chip
      const moreFits = await page.locator('#pMore').evaluate((el) => {
        const r = el.getBoundingClientRect();
        return (
          r.width > 0 &&
          r.height > 0 &&
          r.left >= 0 &&
          r.top >= 0 &&
          r.right <= window.innerWidth &&
          r.bottom <= window.innerHeight
        );
      });
      assert.match(
        await page.locator('#firstRunTourText').textContent(),
        moreFits
          ? /choose More actions → Simulate again/
          : /status chip shows simulation progress and results/,
      );
      // the ring lands on the target once Program has finished sliding in
      await page.waitForFunction(
        (sel) => {
          const ring = document.querySelector('#firstRunTourRing').getBoundingClientRect();
          const target = document.querySelector(sel).getBoundingClientRect();
          return Math.abs(ring.x - (target.x - 4)) < 1 && Math.abs(ring.y - (target.y - 4)) < 1;
        },
        moreFits ? '#pMore' : '#pChip',
      );
      assert.equal(await page.evaluate(() => Boolean(window.WBProgram.plan())), false);
      await page.keyboard.press('Tab');
      await page.keyboard.press('Tab');
      await page.keyboard.press('Enter');
      await assertStep(page, '1 / 3 · Design', 'design');

      await page.keyboard.press('Shift+Tab');
      await page.keyboard.press('Enter');
      await page.keyboard.press('Shift+Tab');
      await page.keyboard.press('Enter');
      await assertStep(page, '3 / 3 · Control', 'control');
      await page.locator('#firstRunTourRing').waitFor();
      const card = await page.locator('#firstRunTourCard').boundingBox();
      const viewport = await page.evaluate(() => ({
        width: window.innerWidth,
        height: window.innerHeight,
      }));
      assert.ok(
        card.x >= 0 &&
          card.y >= 0 &&
          card.x + card.width <= viewport.width &&
          card.y + card.height <= viewport.height,
        'card and navigation fit at minimum window size',
      );
      assert.equal(await page.locator('#hdrConn').textContent(), 'Offline');
      await page.keyboard.press('Shift+Tab');
      await page.keyboard.press('Enter');
      await tour(page).waitFor({ state: 'hidden' });
      assert.equal(await page.evaluate(() => document.activeElement.dataset.wsbtn), 'design');
      assert.deepEqual(await page.evaluate(() => window.WB.part()), before.part);
      const {
        'wirecam.firstRunTour': dismissal,
        'wirecam.draft': draft,
        ...settings
      } = await page.evaluate(() => window.WBHost.kv.all());
      assert.equal(dismissal, 'dismissed');
      // Design can finish autosaving the startup part while the tour is open.
      const { 'wirecam.draft': startupDraft, ...startupSettings } = before.settings;
      if (draft) assert.deepEqual(JSON.parse(draft), before.part);
      if (startupDraft) assert.equal(draft, startupDraft);
      assert.deepEqual(settings, startupSettings);

      await app.close();
      const disk = JSON.parse(await readFile(join(profile, 'data', 'settings.json'), 'utf8'));
      assert.equal(disk['wirecam.firstRunTour'], 'dismissed');
      app = await launch(profile);
      page = await app.firstWindow();
      // the Help menu works as soon as Design has loaded; the tour listens from the page's last script
      await page.waitForLoadState('load');
      await page.locator('#bHelp').focus();
      assert.equal(await tour(page).isVisible(), false);
      await page.keyboard.press('Enter');
      assert.equal(await page.evaluate(() => document.activeElement.dataset.h), 'first-run');
      await page.keyboard.press('Enter');
      await assertStep(page, '1 / 3 · Design', 'design');
      await page.keyboard.press('Escape');
      await tour(page).waitFor({ state: 'hidden' });
      assert.equal(await page.evaluate(() => document.activeElement.id), 'bHelp');
    } finally {
      await app?.close();
      await rm(profile, { recursive: true, force: true, maxRetries: 5 });
    }
  },
);

test(
  'Electron upgraded German profile can skip with an unavailable target',
  { timeout: 90_000 },
  async () => {
    const profile = await mkdtemp(join(tmpdir(), 'wire-bender-tour-upgrade-'));
    const settingsPath = join(profile, 'data', 'settings.json');
    let app;
    try {
      await mkdir(join(profile, 'data'));
      await writeFile(
        settingsPath,
        JSON.stringify({
          'wirecam.app': JSON.stringify({ lang: 'de' }),
          'wirecam.toured': '1',
        }),
      );
      app = await launch(profile);
      let page = await app.firstWindow();
      await assertStep(page, '1 / 3 · Entwurf', 'design');
      await page.locator('#hSim').evaluate((el) => {
        el.hidden = true;
      });
      await tour(page).getByRole('button', { name: 'Weiter' }).click();
      await assertStep(page, '2 / 3 · Programm', 'program');
      await tour(page).getByRole('button', { name: 'Weiter' }).click();
      await assertStep(page, '3 / 3 · Steuerung', 'control');
      assert.equal(await page.locator('#firstRunTourRing').isVisible(), false);
      await tour(page).getByRole('button', { name: 'Überspringen' }).click();
      await app.close();
      assert.equal(
        JSON.parse(await readFile(settingsPath, 'utf8'))['wirecam.firstRunTour'],
        'dismissed',
      );
      app = await launch(profile);
      page = await app.firstWindow();
      // the Help menu works as soon as Design has loaded; the tour listens from the page's last script
      await page.waitForLoadState('load');
      await page.locator('#bHelp').focus();
      assert.equal(await tour(page).isVisible(), false);
      assert.equal(await page.locator('html').getAttribute('lang'), 'de');
    } finally {
      await app?.close();
      await rm(profile, { recursive: true, force: true, maxRetries: 5 });
    }
  },
);

test(
  'Electron designs, plans and runs an example on the simulator',
  { timeout: 120_000 },
  async () => {
    const profile = await mkdtemp(join(tmpdir(), 'wire-bender-smoke-'));
    let app;
    let tracing = false;
    try {
      app = await launch(profile);
      const page = await app.firstWindow({ timeout: 20_000 });
      const mode = process.env.TT_MODE;
      if (mode !== 'none') {
        await app.context().tracing.start({ screenshots: mode !== 'noshots', snapshots: mode !== 'nosnaps', sources: true });
        tracing = true;
      }
      page.setDefaultTimeout(15_000);
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      page.on('console', (message) => {
        if (message.type() === 'error') errors.push(message.text());
      });
      // Start connecting before the first-run animation frame on reload.
      page.on('console', (m) => m.text().startsWith('TT ') && console.log(new Date().toISOString(), m.text()));
      await page.addInitScript(() => {
        let last = '', tick = performance.now();
        setInterval(() => {
          const now = performance.now(), G = window.WBControl && window.WBControl._G;
          if (!G) return;
          const x = [G.st, G.job && G.job.state, G.homed].join(' ');
          if (x !== last || now - tick > 1000) console.log('TT ' + Math.round(now) + ' stall ' + Math.round(now - tick) + ' ' + x);
          last = x;
          tick = now;
        }, 25);
      });
      await page.addInitScript(() => {
        document.addEventListener('DOMContentLoaded', () =>
          document.querySelector('#hSim').click(),
        );
      });
      await page.reload();
      await page.locator('[data-wsbtn="control"]').click();
      await page.waitForFunction(() => window.WBControl.connected);
      assert.equal(await tour(page).isVisible(), false);
      assert.equal(
        await page.evaluate(() => window.localStorage.getItem('wirecam.firstRunTour')),
        null,
      );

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
      await page.evaluate(() => {
        window.planBeforeTour = window.WBProgram.plan();
      });
      await page.locator('#bHelp').click();
      await page.getByRole('button', { name: 'Replay getting started tour' }).click();
      /* the message pops up for 4.2 s; on a slow runner the click can return after it has gone, so check that it
         popped (the toast keeps its text) rather than that it is still on screen */
      await page.waitForFunction(() =>
        document
          .querySelector('#toast')
          .textContent.includes('Disconnect in Control, then choose Help'),
      );
      assert.equal(await tour(page).isVisible(), false);
      assert.equal(await page.locator('.steps .on').getAttribute('data-wsbtn'), 'program');
      assert.equal(await page.evaluate(() => window.WBControl.connected), true);
      assert.equal(
        await page.evaluate(() => window.localStorage.getItem('wirecam.firstRunTour')),
        null,
      );

      await page.locator('[data-wsbtn="control"]').click();
      await page.getByRole('button', { name: 'Disconnect', exact: true }).click();
      await page.waitForFunction(() => !window.WBControl.connected);
      await page.locator('[data-wsbtn="program"]').click();
      await page.locator('#bHelp').click();
      await page.getByRole('button', { name: 'Replay getting started tour' }).click();
      await assertStep(page, '1 / 3 · Design', 'design');
      await tour(page).getByRole('button', { name: 'Next', exact: true }).click();
      await tour(page).getByRole('button', { name: 'Next', exact: true }).click();
      await tour(page).getByRole('button', { name: 'Finish', exact: true }).click();
      assert.equal(await page.locator('.steps .on').getAttribute('data-wsbtn'), 'program');
      assert.equal(
        await page.evaluate(() => window.planBeforeTour === window.WBProgram.plan()),
        true,
      );

      await page.locator('[data-wsbtn="control"]').click();
      await page.getByRole('button', { name: 'Try the simulator', exact: true }).click();
      await page
        .locator('#cBig')
        .filter({ hasText: /^Home$/ })
        .click();
      await page.getByRole('button', { name: 'Within 30°: home' }).click();
      // the target search takes a few seconds before $H: wait for the homed state, not just the button
      await page.waitForFunction(
        () => window.WBControl._G.homed && window.WBControl._G.st === 'Idle',
        null,
        {
          timeout: 60_000,
        },
      );
      await page.locator('#cBig').filter({ hasText: 'Open a program' }).waitFor();
      await page.locator('[data-wsbtn="program"]').click();
      await page.locator('#pSend').click();
      await page.getByRole('button', { name: 'Looks right — send' }).click();
      await page.locator('#rStart').click();

      const preflight = page.getByRole('dialog', { name: 'Before starting' });
      await preflight.waitFor();
      for (const checkbox of await preflight.getByRole('checkbox').all()) await checkbox.check();
      await preflight.getByRole('button', { name: 'Start', exact: true }).click();

      for (const prompt of [/Fit tooling set.*Load Ø2 mm/i, /Cut the part off/i]) {
        await page.locator('#rPText').filter({ hasText: prompt }).waitFor();
        await page.locator('#rResume').click();
      }
      await page
        .locator('#rState')
        .filter({ hasText: /^Done$/ })
        .waitFor();
      assert.match(await page.locator('#rBend').textContent(), /^The bend is made$/);
      assert.equal(await page.evaluate(() => window.WBControl._G.job.errors), 0);
      assert.deepEqual(errors, [], 'renderer errors');
    } catch (error) {
      if (tracing) {
        await mkdir(join(__dirname, '../../test-results'), { recursive: true });
        await app
          .context()
          .tracing.stop({
            path: join(__dirname, '../../test-results/electron-smoke.zip'),
          })
          .catch(() => {});
        tracing = false;
      }
      throw error;
    } finally {
      try {
        if (tracing)
          await app
            .context()
            .tracing.stop()
            .catch(() => {});
        await app?.close();
      } finally {
        await rm(profile, { recursive: true, force: true, maxRetries: 5 });
      }
    }
  },
);
