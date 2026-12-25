/* Results on the page follow what they were made with: when the part, a setting or the machine changes, what was worked
   out before does not stay on screen as if it still counted. */
/* global window, document */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { onPage, openExample, plan } = require('./helpers');

const go = (page, workspace) => page.locator(`[data-wsbtn="${workspace}"]`).click();
/** Waits until Design's check on the machine says this. */
const machineSays = (page, words) => page.locator('#dMach').filter({ hasText: words }).waitFor();
/** Changes a setting in Program; gives the value before. */
const set = (page, key, value) =>
  page.evaluate(
    ([name, text]) => {
      const field = document.querySelector(`[data-pk="${name}"]`),
        before = field.value;
      field.value = text;
      field.dispatchEvent(new Event('change', { bubbles: true }));
      return before;
    },
    [key, String(value)],
  );

test("Design's check follows a setting that was changed in Program", { timeout: 90_000 }, () =>
  onPage(async (page) => {
    await openExample(page, 'Z bracket');
    await machineSays(page, 'clears');
    await plan(page);
    /* a disc that turns less can't make the bends: Design said "clears" until the part was changed */
    const before = await set(page, 'zMax', 60);
    await go(page, 'design');
    await machineSays(page, "can't be made");
    await go(page, 'program');
    await set(page, 'zMax', before);
    await go(page, 'design');
    await machineSays(page, 'clears');
  }),
);

test(
  'the changes that are offered belong to the machine they were tried on',
  { timeout: 90_000 },
  () =>
    onPage(async (page) => {
      await openExample(page, 'Long frame with gap');
      await plan(page);
      /* Program lists the changes of the drawing that clear, each with an Apply button */
      await page.locator('.fixa.ok').first().waitFor({ state: 'attached' });
      await page.evaluate(() => {
        const { check } = window.WBProgram;
        window.tried = 0;
        window.WBProgram.check = (part, progress, options) => {
          window.tried++;
          return check(part, progress, options);
        };
      });
      await set(page, 'margin', 2);
      /* applying one now would put a change on the drawing that nobody has tried with this setting */
      assert.equal(await page.evaluate(() => window.WB.fixApply(0)), false);
      await page.waitForFunction(
        () => window.tried > 0 && window.WB.fixState().st === 'done',
        undefined,
        { timeout: 60_000 },
      );
    }),
);

test(
  'the geometry helper stops when the part changes under it, also in a preview',
  { timeout: 90_000 },
  () =>
    onPage(async (page) => {
      await go(page, 'design');
      /* hold the answer of the helper's first check on the machine */
      await page.evaluate(() => {
        const { check } = window.WBProgram;
        window.WBProgram.check = (part, progress, options) => {
          const job = check(part, progress, options);
          if (!options.bg || options.verdict) return job;
          const held = new Promise((resolve) => (window.answer = resolve)).then(() => job);
          window.waiting = true;
          return Object.assign(held, { cancel: () => {} });
        };
        const corners = [
          [0, 0],
          [80, 0],
          [80, 40],
          [0, 40],
        ];
        window.WB.setPts(
          Array.from({ length: 14 }, (_, i) => ({
            x: corners[i % 4][0],
            y: corners[i % 4][1],
            z: 3 * i,
          })),
        );
      });
      await page.waitForFunction(() => window.waiting);
      /* the dialog previews a square: fewer points than the part the helper looks at, which ended in an error */
      await page.locator('#ribbon [data-shape="poly"]').first().click({ force: true });
      await page.waitForFunction(() => window.WB.pts().length < 10);
      await page.evaluate(() => window.answer());
      await page.waitForTimeout(500);
      assert.notEqual(await page.evaluate(() => window.WB.fixState().st), 'busy');
    }),
);
