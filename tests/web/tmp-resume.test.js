/* The browser version (npm run web): the page served over http in Chromium, with webhost.js standing in
   for the desktop preload. Set WB_CHROMIUM to a Chromium binary to use it instead of Playwright's own. */
/* global window, document */
const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdir, readFile } = require('node:fs/promises');
const { join } = require('node:path');
const { chromium } = require('playwright');
const { createServer } = require('../../web/serve');
const { INPUTS, prepare, scenario, lidNotFitted } = require('../interlock-scenarios');

/** @param {object} [options] more options for the browser context, such as the system language (locale) */
async function open(options = {}) {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium
    .launch({
      ...(process.env.WB_CHROMIUM ? { executablePath: process.env.WB_CHROMIUM } : {}),
      // CI has no hardware GPU. Select ANGLE's software renderer explicitly.
      args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    })
    .catch((error) => {
      // no browser: a server left open would keep the test run from ever ending
      server.close();
      throw error;
    });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    acceptDownloads: true,
    ...options,
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  const url = `http://127.0.0.1:${server.address().port}/`;
  const close = async () => {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  };
  return { context, page, errors, url, close };
}

async function skipTour(page) {
  await page.locator('#firstRunSkip').click();
  await page.locator('#firstRunTour').waitFor({ state: 'hidden' });
}

async function openExample(page, name) {
  await page.locator('[data-wsbtn="design"]').click();
  await page.getByRole('button', { name: /^SHAPES/ }).click();
  await page.getByRole('button', { name: 'Examples', exact: true }).click();
  await page
    .locator('.excard')
    .filter({ hasText: name })
    .getByRole('button', { name: 'Open' })
    .click();
}

test(
  'a resume program is refused at Start once the machine was jogged after it was made',
  { timeout: 120_000 },
  async () => {
    const { page, errors, url, close } = await open();
    try {
      await page.goto(url);
      await skipTour(page);
      await openExample(page, 'L bracket');
      await page.locator('[data-wsbtn="program"]').click();
      await page.waitForFunction(() => window.WBProgram?.plan()?.part.name === 'L bracket');
      await page.locator('[data-wsbtn="control"]').click();
      await page.getByRole('button', { name: 'Try the simulator', exact: true }).click();
      await page.waitForFunction(() => window.WBControl.connected);
      await page
        .locator('#cBig')
        .filter({ hasText: /^Home$/ })
        .click();
      await page.getByRole('button', { name: 'Within 30°: home' }).click();
      await page.waitForFunction(
        () => window.WBControl._G.homed && window.WBControl._G.st === 'Idle',
        null,
        { timeout: 60_000 },
      );
      await page.locator('[data-wsbtn="program"]').click();
      await page.locator('#pSend').click();
      await page.getByRole('button', { name: 'Looks right — send' }).click();
      /* the page can freeze for seconds while it draws the run screen (software 3D on CI). After 4 s without a
         report the machine reads "No response" until the next one, and a start is refused: start once it is Idle */
      await page.waitForFunction(() => {
        const { _G: state, machine } = window.WBControl;
        if (state.st !== 'Idle') return false;
        window.__ev = [];
        const T0 = performance.now(), note = (x) => window.__ev.push(Math.round(performance.now() - T0) + ' ' + x);
        const set0 = window.__set0 || (window.__set0 = Storage.prototype.setItem);
        Storage.prototype.setItem = function (k, v) {
          if (/last[AZ]$|homeAt/.test(k)) note('SAVE ' + k.slice(8) + ' ' + v.slice(0, 28) + ' st=' + state.st + ' homed=' + state.homed);
          return set0.call(this, k, v);
        };
        let p = '', last = performance.now();
        setInterval(() => {
          const n = performance.now(), v = [state.st, state.homed, state.job.state, window.WBControl._sim.st].join('|');
          if (n - last > 500) note('FROZEN ' + Math.round(n - last));
          if (v !== p) note(v);
          p = v; last = n;
        }, 10);
        machine.startJob(false);
        return state.job.state === 'run';
      });
      await page
        .locator('#rPText')
        .filter({ hasText: /Fit tooling set/i })
        .waitFor();
      await page.evaluate(() => window.WBControl.machine.stopJob());
      await page.waitForFunction(() => window.WBControl._G.job.state === 'stopped', null, {
        timeout: 10_000,
      });
      /* Stop resets the board: unlock and home again (the simulator holds no part) */
      await page.evaluate(() => window.WBControl.machine.send('$X'));
      await page.waitForFunction(() => window.WBControl._G.st === 'Idle');
      /* the run screen covers the Home button */
      await page.evaluate(() => {
        window.WBControl.machine.home();
      });
      await page.evaluate(() => window.__ev.push('HOME called'));
      try {
        await page.getByRole('button', { name: 'Within 30°: home' }).click();
        console.log('RESULT dialog', await page.evaluate(() => window.__ev.filter((x) => /SAVE|FROZEN|HOME/.test(x)).slice(0, 14).join(' ; ')));
      } catch (e) {
        console.log('RESULT NO DIALOG', await page.evaluate(() => window.__ev.join(' ; ') + ' LOG ' + document.querySelector('#clog').textContent.slice(-900)));
        throw e;
      }

      await page.waitForFunction(
        () => window.WBControl._G.homed && window.WBControl._G.st === 'Idle',
        null,
        { timeout: 60_000 },
      );

      /* the resume program is made here; at this position it may start */
      await page.locator('#rResumeC').waitFor();
      await page.locator('#rResGo').click();
      await page.waitForFunction(() => window.WBControl._G.job.meta.resumeAt);
      const preflight = page.getByRole('dialog', { name: 'Before starting' });
      await page.locator('#rStart').click();
      await preflight.waitFor();
      assert.equal(await preflight.getByText(/moved since the resume program/).count(), 0);
      await preflight.getByRole('button', { name: 'Cancel', exact: true }).click();

      /* a jog after it was made: Start is refused until it is made again */
      const jogged = await page.evaluate(() => {
        const to = window.WBControl._G.mpos[2] + 5;
        window.WBControl.machine.send('$J=G91G21Z5F600');
        return to;
      });
      /* the jog takes half a second, which can fall between two status reports: wait for where it ends */
      await page.waitForFunction(
        (to) =>
          window.WBControl._G.st === 'Idle' && Math.abs(window.WBControl._G.mpos[2] - to) < 0.01,
        jogged,
      );
      await page.locator('#rStart').click();
      await preflight.waitFor();
      await preflight.getByText(/moved since the resume program was made \(Z /).waitFor();
      assert.equal(
        await preflight.getByRole('button', { name: 'Start', exact: true }).isDisabled(),
        true,
      );
      await preflight.getByRole('button', { name: 'Cancel', exact: true }).click();
      assert.equal(await page.evaluate(() => window.WBControl.machine.startJob(false)), false);
      await page.waitForFunction(() =>
        /Start refused: the machine moved since the resume program was made \(Z /.test(
          document.querySelector('#clog').textContent,
        ),
      );
      assert.equal(await page.evaluate(() => window.WBControl._sim.st), 'Idle');
      assert.deepEqual(errors, [], 'page errors');
    } finally {
      await close();
    }
  },
);

