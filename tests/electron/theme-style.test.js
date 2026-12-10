/* global document, window, getComputedStyle */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdir, mkdtemp, readFile, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { _electron: electron } = require('playwright');

function launch(profile) {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  return electron.launch({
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
}

async function seedDismissedTour(profile) {
  await mkdir(join(profile, 'data'), { recursive: true });
  await writeFile(
    join(profile, 'data', 'settings.json'),
    JSON.stringify({ 'wirecam.firstRunTour': 'dismissed' }),
  );
}

test(
  'Visual Style Rules v1.0: Light/Dark tokens, square geometry, outlined buttons, persistence, and clean rendering across workspaces',
  { timeout: 90_000 },
  async () => {
    const profile = await mkdtemp(join(tmpdir(), 'wire-bender-theme-'));
    let app;
    try {
      await seedDismissedTour(profile);
      app = await launch(profile);
      let page = await app.firstWindow({ timeout: 20_000 });
      page.setDefaultTimeout(15_000);

      const errors = [];
      const attachErrorListeners = (p) => {
        p.on('pageerror', (error) => errors.push(error.message));
        p.on('console', (message) => {
          if (message.type() === 'error') errors.push(message.text());
        });
      };
      attachErrorListeners(page);

      await page.waitForLoadState('load');
      await page.waitForFunction(() => Boolean(window.WB && window.WBProgram && window.WBControl));

      // 1. Fresh profile defaults to Light Mode (Warm Stone) with exact Style Rules v1.0 tokens
      const lightCheck = await page.evaluate(() => {
        const root = document.documentElement;
        const rs = getComputedStyle(root);
        const bs = getComputedStyle(document.body);
        const save = getComputedStyle(document.getElementById('bSave'));
        const pname = getComputedStyle(document.getElementById('pname'));
        const dropCard = getComputedStyle(document.querySelector('#fileDropOverlay .fdrop-card'));
        const tourCard = getComputedStyle(document.getElementById('firstRunTourCard'));
        const tourRing = getComputedStyle(document.getElementById('firstRunTourRing'));
        return {
          theme: root.dataset.theme,
          pressed: document.getElementById('bTheme').getAttribute('aria-pressed'),
          tokens: {
            bg: rs.getPropertyValue('--bg').trim().toUpperCase(),
            ink: rs.getPropertyValue('--ink').trim().toUpperCase(),
            muted: rs.getPropertyValue('--muted').trim().toUpperCase(),
            rule: rs.getPropertyValue('--rule').trim().toUpperCase(),
            accent: rs.getPropertyValue('--accent').trim().toUpperCase(),
          },
          bodyBg: bs.backgroundColor,
          bodyInk: bs.color,
          saveBtn: {
            bg: save.backgroundColor,
            color: save.color,
            borderRadius: save.borderRadius,
            borderTopStyle: save.borderTopStyle,
            borderTopColor: save.borderTopColor,
            borderTopWidth: parseFloat(save.borderTopWidth),
            boxShadow: save.boxShadow,
          },
          radii: {
            pname: pname.borderRadius,
            dropCard: dropCard.borderRadius,
            tourCard: tourCard.borderRadius,
            tourRing: tourRing.borderRadius,
          },
        };
      });

      assert.equal(lightCheck.theme, 'light');
      assert.equal(lightCheck.pressed, 'false');
      assert.deepEqual(lightCheck.tokens, {
        bg: '#EFE9DC',
        ink: '#000000',
        muted: '#524C42',
        rule: '#8A8172',
        accent: '#642B8F',
      });
      assert.equal(lightCheck.bodyBg, 'rgb(239, 233, 220)');
      assert.equal(lightCheck.bodyInk, 'rgb(0, 0, 0)');
      assert.equal(lightCheck.saveBtn.bg, 'rgba(0, 0, 0, 0)');
      assert.equal(lightCheck.saveBtn.color, 'rgb(0, 0, 0)');
      assert.equal(lightCheck.saveBtn.borderRadius, '0px');
      assert.equal(lightCheck.saveBtn.borderTopStyle, 'solid');
      assert.equal(lightCheck.saveBtn.borderTopColor, 'rgb(0, 0, 0)');
      assert.ok(
        lightCheck.saveBtn.borderTopWidth > 0 && lightCheck.saveBtn.borderTopWidth <= 1.5,
        `expected 1px hairline border (scaled by DPR), got ${lightCheck.saveBtn.borderTopWidth}`,
      );
      assert.equal(lightCheck.saveBtn.boxShadow, 'none');
      assert.deepEqual(lightCheck.radii, {
        pname: '0px',
        dropCard: '0px',
        tourCard: '0px',
        tourRing: '0px',
      });

      // 2. Visit Program and Control in Light mode cleanly
      await page.locator('[data-wsbtn="program"]').click();
      await page.waitForFunction(() => document.body.classList.contains('ws-program'));
      await page.locator('[data-wsbtn="control"]').click();
      await page.waitForFunction(() => document.body.classList.contains('ws-control'));
      await page.locator('[data-wsbtn="design"]').click();
      await page.waitForFunction(
        () => !document.body.classList.contains('ws-program') && !document.body.classList.contains('ws-control'),
      );

      // 3. Toggle to Dark Mode (Exact Inversion) via #bTheme
      await page.locator('#bTheme').click();
      const darkCheck = await page.evaluate(() => {
        const root = document.documentElement;
        const rs = getComputedStyle(root);
        const bs = getComputedStyle(document.body);
        const stored = JSON.parse(window.localStorage.getItem('wirecam.app') || '{}');
        return {
          theme: root.dataset.theme,
          pressed: document.getElementById('bTheme').getAttribute('aria-pressed'),
          storedTheme: stored.theme,
          tokens: {
            bg: rs.getPropertyValue('--bg').trim().toUpperCase(),
            ink: rs.getPropertyValue('--ink').trim().toUpperCase(),
            muted: rs.getPropertyValue('--muted').trim().toUpperCase(),
            rule: rs.getPropertyValue('--rule').trim().toUpperCase(),
            accent: rs.getPropertyValue('--accent').trim().toUpperCase(),
          },
          bodyBg: bs.backgroundColor,
          bodyInk: bs.color,
        };
      });

      assert.equal(darkCheck.theme, 'dark');
      assert.equal(darkCheck.pressed, 'true');
      assert.equal(darkCheck.storedTheme, 'dark');
      assert.deepEqual(darkCheck.tokens, {
        bg: '#000000',
        ink: '#EFE9DC',
        muted: '#A8A091',
        rule: '#5E584E',
        accent: '#B68AD9',
      });
      assert.equal(darkCheck.bodyBg, 'rgb(0, 0, 0)');
      assert.equal(darkCheck.bodyInk, 'rgb(239, 233, 220)');

      // 4. Visit Program and Control in Dark mode cleanly
      await page.locator('[data-wsbtn="program"]').click();
      await page.waitForFunction(() => document.body.classList.contains('ws-program'));
      await page.locator('[data-wsbtn="control"]').click();
      await page.waitForFunction(() => document.body.classList.contains('ws-control'));

      // 5. Persist across restart and toggle back to Light
      await app.close();
      app = null;

      const disk = JSON.parse(await readFile(join(profile, 'data', 'settings.json'), 'utf8'));
      assert.equal(JSON.parse(disk['wirecam.app']).theme, 'dark');

      app = await launch(profile);
      page = await app.firstWindow({ timeout: 20_000 });
      page.setDefaultTimeout(15_000);
      attachErrorListeners(page);
      await page.waitForLoadState('load');
      await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark');

      assert.equal(await page.locator('#bTheme').getAttribute('aria-pressed'), 'true');
      await page.locator('#bTheme').click();
      await page.waitForFunction(() => document.documentElement.dataset.theme === 'light');
      assert.equal(await page.locator('#bTheme').getAttribute('aria-pressed'), 'false');

      assert.deepEqual(errors, [], 'renderer errors during theme switching');
    } finally {
      await app?.close();
      await rm(profile, { recursive: true, force: true, maxRetries: 5 });
    }
  },
);
