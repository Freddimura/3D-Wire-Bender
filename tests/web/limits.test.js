/* The page in the browser with values far outside of the usual: what is refused, in which words, and that the page goes
   on. */
/* global window, document */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { onPage, openExample, plan } = require('./helpers');

/** Keeps the messages that the page shows from now on. */
const listen = (page) =>
  page.evaluate(() => {
    const show = window.WBMsg;
    window.said = [];
    window.WBMsg = (text, options) => {
      window.said.push(String(text));
      show(text, options);
    };
  });
/** The messages since the last call, in order. */
const said = (page) => page.evaluate(() => window.said.splice(0));
/** Types a value into a field as a person does: input, then change. Done once the page has dealt with it: some fields are
    read in a timer of 0 ms after the event. */
const type = (page, selector, value) =>
  page.evaluate(
    ([at, text]) => {
      const field = document.querySelector(at);
      field.focus();
      field.value = text;
      field.dispatchEvent(new Event('input', { bubbles: true }));
      field.dispatchEvent(new Event('change', { bubbles: true }));
      return new Promise((done) => {
        setTimeout(done, 0);
      });
    },
    [selector, String(value)],
  );
const valueOf = (page, selector) =>
  page.evaluate((at) => document.querySelector(at).value, selector);
const go = (page, workspace) => page.locator(`[data-wsbtn="${workspace}"]`).click();
/** Waits until Design's check on the machine says this. */
const machineSays = (page, words) => page.locator('#dMach').filter({ hasText: words }).waitFor();

test(
  'Design: a coordinate with some zeros too many is refused, and the part stays',
  { timeout: 60_000 },
  () =>
    onPage(async (page) => {
      await listen(page);
      await openExample(page, 'L bracket');
      const points = () => page.evaluate(() => window.WB.pts());
      const before = await points();
      for (const [typed, message] of [
        ['1e9', 'A point can be up to 100 m from the origin.'],
        ['-100001', 'A point can be up to 100 m from the origin.'],
      ]) {
        await said(page);
        await type(page, '#ptab [data-key="1-x"]', typed);
        assert.deepEqual(await points(), before, typed);
        assert.ok((await said(page)).includes(message), typed);
      }
      await type(page, '#ptab [data-key="1-x"]', '70');
      assert.equal((await points())[1][0], 70, 'a usual one is taken');
    }),
);

test('Program: a setting outside of what it can be is refused, in words', { timeout: 60_000 }, () =>
  onPage(async (page) => {
    await listen(page);
    await openExample(page, 'L bracket');
    await plan(page);
    /* a rod of a negative length once sent Design and Program round and round for ever */
    for (const [key, typed, message] of [
      ['maxStock', -300, 'Enter a value from 50 to 100000. The one before is kept.'],
      ['bendF', 0, 'Enter a value from 1 to 100000. The one before is kept.'],
      ['margin', 500, 'The clearance margin is at most 20 mm'],
    ]) {
      const field = `[data-pk="${key}"]`,
        before = await valueOf(page, field);
      await said(page);
      await type(page, field, typed);
      assert.ok((await said(page)).includes(message), `${key}: ${message}`);
      assert.equal(await valueOf(page, field), key === 'margin' ? '20' : before);
    }
    await page.waitForFunction(() => window.WBProgram.planCurrent());
  }),
);

test(
  'Program: the data of your own material can be entered, one field after the other',
  { timeout: 60_000 },
  () =>
    onPage(async (page) => {
      await listen(page);
      await openExample(page, 'L bracket');
      await page.evaluate(() => {
        const list = document.querySelector('#wMatSel');
        list.value = '__other';
        list.dispatchEvent(new Event('change', { bubbles: true }));
      });
      await type(page, '#wMat', 'My alloy');
      await plan(page);
      const stored = () =>
        page.evaluate(() => JSON.parse(localStorage.getItem('wirecam.program')).matp['My alloy']);
      await type(page, '[data-matp="E"]', 120);
      await type(page, '[data-matp="sut"]', 450);
      const { E, sut } = await stored();
      assert.deepEqual([E, sut], [120, 450]);
      assert.deepEqual(
        [await valueOf(page, '[data-matp="E"]'), await valueOf(page, '[data-matp="sut"]')],
        ['120', '450'],
      );
      /* a wire without a stiffness can't be worked out */
      await said(page);
      await type(page, '[data-matp="E"]', 0);
      assert.equal((await stored()).E, 120);
      assert.equal(await valueOf(page, '[data-matp="E"]'), '120');
      assert.ok(
        (await said(page)).includes('Enter a value from 1 to 1000. The one before is kept.'),
      );
    }),
);

test('a change that could not be stored is told, once', { timeout: 60_000 }, () =>
  onPage(async (page) => {
    await listen(page);
    await openExample(page, 'L bracket');
    await said(page);
    await page.evaluate(() => {
      Storage.prototype.setItem = () => {
        throw new DOMException('full', 'QuotaExceededError');
      };
    });
    const lost = /could not be saved: the storage of the app is full/;
    for (const x of [71, 72]) {
      await type(page, '#ptab [data-key="1-x"]', x);
      await page.waitForTimeout(600);
    }
    const messages = await said(page);
    assert.equal(messages.filter((text) => lost.test(text)).length, 1, messages.join(' | '));
    assert.equal(await page.evaluate(() => window.WB.pts()[1][0]), 72, 'the page goes on');
  }),
);

test(
  'a spring that is too long to check: Design and Program say so, and nothing can be sent',
  { timeout: 90_000 },
  () =>
    onPage(async (page) => {
      await listen(page);
      await go(page, 'design');
      await page.locator('#ribbon [data-shape="coil"]').first().click({ force: true });
      for (const [field, value] of [
        ['t', 60],
        ['D', 30],
        ['p', 30],
      ])
        await type(page, `input[data-shk="${field}"]`, value);
      /* the yellow warning of a part like this covered the button */
      await page.locator('#cmdOK').click();
      await machineSays(page, "can't be bent");
      await plan(page);
      const shown = await page.evaluate(() => document.body.innerText);
      assert.match(shown, /The part takes \d+ bends .* too much to check in one piece/);
      assert.doesNotMatch(shown, /NaN/);
      await said(page);
      await page.locator('#pSend').click();
      assert.ok((await said(page)).includes('Nothing to send yet'));
      assert.equal(await page.evaluate(() => window.WBProgram.gcode()), '');
    }),
);

test('Control: a long macro is kept whole', { timeout: 60_000 }, () =>
  onPage(async (page) => {
    await go(page, 'control');
    const lines = Array.from({ length: 60 }, (_, i) => `G1 X${i} F1200`).join('\n');
    await page.evaluate((text) => {
      const saved = JSON.parse(localStorage.getItem('wirecam.control') || '{}');
      saved.macros = Array.from({ length: 50 }, (_, i) => ({ n: `Macro ${i}`, g: text }));
      localStorage.setItem('wirecam.control', JSON.stringify(saved));
    }, lines);
    await page.reload();
    const read = await page.evaluate(() =>
      [...document.querySelectorAll('#mList textarea')].map((field) => field.value),
    );
    assert.equal(read.length, 50);
    assert.ok(
      read.every((text) => text === lines),
      'half a line would be another command',
    );
  }),
);

test(
  'Design: every size of a family is saved whole, and the part on screen stays',
  { timeout: 90_000 },
  () =>
    onPage(async (page) => {
      const part = () => page.evaluate(() => window.WB.part());
      await openExample(page, 'L bracket');
      /* a closed outline: its ends meet, which is no mistake as long as it is marked so */
      for (const button of ['#tClose', '#parAdd', '#famOpen'])
        await page.evaluate((at) => document.querySelector(at).click(), button);
      await page.locator('#famAdd').click();
      await page.locator('#famAdd').click();
      const before = await part();
      await page.locator('#famSave').click();
      await page.locator('#famMsg').filter({ hasText: 'Saved 2 parts' }).waitFor();
      assert.deepEqual(await part(), before);
      const saved = await page.evaluate(() => window.WBHost.parts.list());
      assert.equal(before.closed, true);
      assert.deepEqual(
        saved.filter((p) => p.name.startsWith(`${before.name} `)).map((p) => p.closed),
        [true, true],
      );
    }),
);
