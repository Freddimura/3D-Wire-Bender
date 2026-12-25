/* The page in the browser with values far outside of the usual: what is refused, in which words, and that the page goes
   on. */
/* global window, document */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { onPage, plan } = require('./helpers');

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
/** Types a value into a field as a person does: input, then change. */
const type = (page, selector, value) =>
  page.evaluate(
    ([at, text]) => {
      const field = document.querySelector(at);
      field.focus();
      field.value = text;
      field.dispatchEvent(new Event('input', { bubbles: true }));
      field.dispatchEvent(new Event('change', { bubbles: true }));
    },
    [selector, String(value)],
  );
const go = (page, workspace) => page.locator(`[data-wsbtn="${workspace}"]`).click();
/** Waits until Design's check on the machine says this. */
const machineSays = (page, words) => page.locator('#dMach').filter({ hasText: words }).waitFor();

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
