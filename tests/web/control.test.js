/* Control in the browser, on the built-in simulator: the queue, the batch quantity, angles typed on the run screen,
   a speed test that is closed too early, the machine setup and the bring-up checklist. */
/* global window, document */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { open, skipTour, openExample, plan } = require('./helpers');

const press = (page, selector) =>
  page.evaluate((at) => document.querySelector(at).click(), selector);

test(
  'the queue can be stopped, and its quantity stays with its program',
  { timeout: 90_000 },
  async () => {
    const { page, errors, url, close } = await open();
    try {
      await page.goto(url);
      await skipTour(page);
      await openExample(page, 'L bracket');
      await plan(page);
      await press(page, '#pQueue');
      await press(page, '#pQueue');
      await page.locator('[data-wsbtn="control"]').click();
      await page.evaluate(() => {
        const quantity = document.querySelector('[data-qq="0"]');
        quantity.value = '3';
        quantity.dispatchEvent(new Event('change', { bubbles: true }));
        document.querySelector('#qRun').click();
      });
      const quantity = (value) =>
        page.waitForFunction((n) => document.querySelector('#rQty').value === n, value);
      await quantity('3');

      /* another program, loaded while the queue waits, once was made three times */
      await page.evaluate(() =>
        window.WBControl.load('test.nc', 'G21\nG90\nG1 Z5 F3000\nG1 Z0\n', {}),
      );
      await quantity('1');

      /* a running queue had no way out here: Clear answered "Stop the queue first" */
      assert.equal(await page.locator('#qRun').isDisabled(), true);
      await press(page, '#cQueue [data-qstop]');
      await page.waitForFunction(() => !document.querySelector('#qRun').disabled);
      await press(page, '#qClear');
      assert.equal(await page.locator('#cQueue').isVisible(), false);
      assert.deepEqual(errors, []);
    } finally {
      await close();
    }
  },
);

test('a typo in a measured angle changes nothing', { timeout: 90_000 }, async () => {
  const { page, errors, url, close } = await open();
  try {
    await page.goto(url);
    await skipTour(page);
    await openExample(page, 'L bracket');
    await plan(page);
    await press(page, '#pSend');
    await page.getByRole('button', { name: 'Looks right — send' }).click();
    await page.waitForFunction(() => window.WBControl._G.job);
    /* the part is made: the run screen asks for its angles */
    await page.evaluate(() => {
      Object.assign(window.WBControl._G.job, { state: 'done', logId: 1 });
      window.WBRun.onShow(null);
    });
    const angle = page.locator('[data-rm]').first();
    await angle.fill('9');
    const stored = () =>
      page.evaluate(() => JSON.stringify([window.WB.part().corr, window.WBProgram.profile()]));
    const before = await stored();
    await page.locator('#rMeasSave').click();
    assert.match(
      await page.locator('#rMeasMsg').textContent(),
      /Check for a typo; nothing was saved/,
    );
    assert.equal(await stored(), before);
    await angle.fill('89');
    await page.locator('#rMeasSave').click();
    assert.doesNotMatch(await page.locator('#rMeasMsg').textContent(), /typo/);
    assert.notEqual(await stored(), before);
    assert.deepEqual(errors, []);
  } finally {
    await close();
  }
});

test(
  'a speed test closed while the axis moves gives the old speed back',
  { timeout: 120_000 },
  async () => {
    const { page, errors, url, close } = await open();
    try {
      await page.goto(url);
      await skipTour(page);
      await page.locator('[data-wsbtn="control"]').click();
      await page.locator('#hSim').click();
      const idle = () =>
        page.waitForFunction(() => window.WBControl._G.st === 'Idle', null, { timeout: 60_000 });
      await page.waitForFunction(
        () => window.WBControl.connected && window.WBControl._G.st === 'Alarm',
      );
      await page.evaluate(() => {
        window.WBControl.machine.send('$X');
        window.WBControl.machine.send('$$');
        /* the test checks its room from the home position */
        window.WBControl._G.homed = true;
      });
      await idle();
      await page.waitForFunction(() => window.WBControl._G.settings[112] != null);
      const rate = () => page.evaluate(() => +window.WBControl._G.settings[112]);
      const note = () =>
        page.evaluate(() => JSON.parse(localStorage.getItem('wirecam.mtest.rate')));
      const before = await rate();
      await page.evaluate(() => {
        window.WBTests.open();
        document.querySelector('#mtSA').value = 'Z';
        document.querySelector('#mtS').click();
      });
      await page.waitForFunction(() => window.WBControl._G.st === 'Run');
      assert.ok(await note(), 'the raised speed is on the board');
      await press(page, '#mtX');
      await idle();
      await page.waitForFunction(() => !JSON.parse(localStorage.getItem('wirecam.mtest.rate')));
      /* what the board really holds now */
      await page.evaluate(() => {
        delete window.WBControl._G.settings[112];
        window.WBControl.machine.send('$$');
      });
      await page.waitForFunction(() => window.WBControl._G.settings[112] != null);
      assert.equal(await rate(), before);
      assert.deepEqual(errors, []);
    } finally {
      await close();
    }
  },
);

test(
  'a click on Pass counts while the note is still being typed',
  { timeout: 60_000 },
  async () => {
    const { page, errors, url, close } = await open();
    try {
      await page.goto(url);
      await skipTour(page);
      await page.locator('[data-wsbtn="control"]').click();
      await press(page, '#cBringup');
      const step = page.locator('#buSteps details[open]').first();
      await step.locator('[data-bu-note]').fill('Checked twice');
      const pass = step.locator('[data-bu-pass]').first();
      const id = await pass.getAttribute('data-bu-pass');
      await pass.click();
      await page.locator(`[data-bu-clear="${id}"]`).waitFor();
      assert.equal(await step.locator('[data-bu-note]').inputValue(), 'Checked twice');
      assert.deepEqual(errors, []);
    } finally {
      await close();
    }
  },
);

test('Machine setup goes on after a test move that was refused', { timeout: 90_000 }, async () => {
  const { page, errors, url, close } = await open();
  try {
    await page.goto(url);
    await skipTour(page);
    await page.locator('[data-wsbtn="control"]').click();
    await page.locator('#hSim').click();
    await page.waitForFunction(
      () => window.WBControl.connected && window.WBControl._G.st === 'Alarm',
    );
    await page.evaluate(async () => {
      window.WBControl.machine.send('$X');
      window.WBControl.machine.send('$$');
      await window.WBFeed.connect();
    });
    await page.waitForFunction(
      () => window.WBFeed.connected && window.WBControl._G.settings[132] != null,
    );
    await press(page, '#cSetup');
    const next = page.locator('#cw button').filter({ hasText: /^Next/ });
    const move = page.locator('[data-cwj]').first();
    while (!(await move.count())) await next.first().click();

    /* the lid opens in the moment of the click: the move is refused, and nothing answers it */
    await page.evaluate(() => window.WBFeed.FM.sim.setLid(1));
    await page.waitForFunction(() => window.WBFeedBlock());
    await press(page, '[data-cwj]');
    await page.evaluate(() => window.WBFeed.FM.sim.setLid(0));
    await page.waitForFunction(() => !document.querySelector('[data-cwj]').disabled);
    assert.deepEqual(errors, []);
  } finally {
    await close();
  }
});
