/* The page in the browser: what a dialog, a table or a settings field does when something else happens at the same
   moment (undo, another part, a click on a button while a value is still being typed). */
/* global window, document */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { open, skipTour, openExample, plan } = require('./helpers');

/** @param {(page: import('playwright').Page) => Promise<void>} run */
async function onPage(run) {
  const { page, errors, url, close } = await open();
  try {
    await page.goto(url);
    await skipTour(page);
    await run(page);
    assert.deepEqual(errors, []);
  } finally {
    await close();
  }
}
/** Types a value into a field and leaves it, as the Tab key does. */
const change = (page, selector, value) =>
  page.evaluate(
    ([at, text]) => {
      const field = document.querySelector(at);
      field.value = text;
      field.dispatchEvent(new Event('change', { bubbles: true }));
    },
    [selector, value],
  );
/** Clicks a button that a closed panel or menu may hide. */
const press = (page, selector) =>
  page.evaluate((at) => document.querySelector(at).click(), selector);

test('one Enter answers one question', { timeout: 60_000 }, () =>
  onPage(async (page) => {
    await page.evaluate(() => {
      window.answers = [];
      (async () => {
        window.answers.push(await window.WBAsk({ title: 'First' }));
        window.answers.push(await window.WBAsk({ title: 'Second' }));
      })();
    });
    await page.keyboard.press('Enter');
    await page.locator('#askT').filter({ hasText: 'Second' }).waitFor();
    assert.deepEqual(await page.evaluate(() => window.answers), [true]);
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => window.answers.length === 2);
  }),
);

test('Design: an open dialog ends when the part under it changes', { timeout: 90_000 }, () =>
  onPage(async (page) => {
    const part = () =>
      page.evaluate(() => {
        const { name, pts } = window.WB.part();
        return { name, radii: pts.map((p) => p.r), dialog: !document.querySelector('#cmd').hidden };
      });
    const openBend = async () => {
      await page.evaluate(() => window.WB.pick(1));
      await press(page, '#designBendRadius');
      await page.locator('[data-bem="big"]').click();
      assert.ok((await part()).radii[1] > 5, 'the dialog previews a larger radius');
    };
    await openExample(page, 'L bracket');
    const start = await part();

    /* undo takes back what the dialog previews, not a step before it */
    await openBend();
    await press(page, '#bUndo');
    assert.deepEqual(await part(), start);

    /* another edit ends the dialog: its Cancel once put back the points from before the edit */
    await openBend();
    await page.evaluate(() => document.activeElement.blur());
    await page.keyboard.press('Delete');
    const deleted = await part();
    assert.equal(deleted.dialog, false);
    assert.equal(deleted.radii.length, 2);
    await press(page, '#bUndo');

    /* another part ends it as well */
    await press(page, '#ribbon [data-shape="coil"]');
    assert.equal((await part()).dialog, true);
    await openExample(page, 'Crank');
    const crank = await part();
    assert.equal(crank.dialog, false);
    assert.notDeepEqual(crank.radii, start.radii);
  }),
);

test('Design: a part keeps its own details, and only those', { timeout: 90_000 }, () =>
  onPage(async (page) => {
    await openExample(page, 'L bracket');
    await page.evaluate(() => window.WB.pick(1));
    await press(page, '#rAng');
    await change(page, '#piFolder', 'Shelf');
    await change(page, '#piNotes', 'Old notes');

    /* a copy keeps the locks (they were dropped) */
    await press(page, '#tDup');
    const copy = await page.evaluate(() => window.WB.part());
    assert.match(copy.name, /copy$/);
    assert.equal(copy.cons.length, 1);
    assert.equal(copy.folder, 'Shelf');

    /* a new part starts empty: the fields still showed the part before, and saved it into the new one */
    await press(page, '#bNew');
    assert.deepEqual(
      await page.evaluate(() =>
        ['#piFolder', '#piTags', '#piNotes'].map((at) => document.querySelector(at).value),
      ),
      ['', '', ''],
    );
    await change(page, '#piTags', 'x');
    const fresh = await page.evaluate(() => window.WB.part());
    assert.deepEqual([fresh.folder, fresh.notes, fresh.tags], [undefined, undefined, ['x']]);
  }),
);

test('Design: the family table takes a value and the click that ends it', { timeout: 60_000 }, () =>
  onPage(async (page) => {
    await openExample(page, 'L bracket');
    await press(page, '#parAdd');
    await press(page, '#famOpen');
    await page.locator('#famAdd').click();
    await page.locator('[data-fr="0"]').first().fill('12');
    await page.locator('#famAdd').click();
    await page.waitForFunction(() => document.querySelectorAll('[data-fn]').length === 2);
    const rows = await page.evaluate(() => window.WB.part().family.rows);
    assert.deepEqual(Object.values(rows[0].v), [12]);
  }),
);

test('Settings opens with every section after a search', { timeout: 60_000 }, () =>
  onPage(async (page) => {
    const sections = () => page.locator('#setMain .setsec:visible').count();
    await page.locator('#bSet').click();
    const all = await sections();
    await page.locator('#setQ').fill('springback');
    assert.ok((await sections()) < all);
    await page.locator('#setClose').click();
    await page.locator('#bSet').click();
    assert.equal(await sections(), all);
  }),
);

test(
  'Program: settings fields, the calibration steps and a part that is gone',
  { timeout: 90_000 },
  () =>
    onPage(async (page) => {
      await openExample(page, 'L bracket');
      await plan(page);
      const feed = () =>
        page.evaluate(() => [
          window.WBProgram.profile().feedF,
          +document.querySelector('[data-pk="feedF"]').value,
        ]);
      const [before] = await feed();

      /* a speed of 0 is refused: it went into the G-code as F0 */
      await change(page, '[data-pk="feedF"]', '0');
      await page.waitForFunction(
        (value) => +document.querySelector('[data-pk="feedF"]').value === value,
        before,
      );
      assert.deepEqual(await feed(), [before, before]);

      /* undo puts the old value back into the field as well */
      await change(page, '[data-pk="feedF"]', String(before - 500));
      await page.evaluate(() => window.WBProgram.undoSettings());
      assert.deepEqual(await feed(), [before, before]);

      /* one click on Next, with the angles still being typed */
      await press(page, '#pCalOpen');
      const step = await page.locator('#wizSteps .on').textContent();
      await page.locator('#wzA').fill('30, 60');
      await page.locator('[data-wz="1"]').click();
      await page.waitForFunction(
        (was) => document.querySelector('#wizSteps .on').textContent !== was,
        step,
      );
      await press(page, '#wizX');

      /* the part goes away while its plan is being made: that plan must not come back */
      await page.evaluate(() => {
        document.querySelector('#pRe').click();
        window.WB.part = () => ({ pts: [], wireD: 2, material: '' });
        document.querySelector('#pRe').click();
      });
      await page.waitForTimeout(2500);
      assert.equal(await page.evaluate(() => !!window.WBProgram.plan()), false);
    }),
);

test(
  'Program: the springback and rod tests make what the machine can bend, and say what they leave out',
  {
    timeout: 90_000,
  },
  () =>
    onPage(async (page) => {
      await openExample(page, 'L bracket');
      await plan(page);
      const step = () => page.locator('#wizSteps .on').textContent(),
        angles = async (text) => {
          await page.locator('#wzA').fill(text);
          await page.locator('#wzA').blur();
        },
        loaded = () => page.evaluate(() => window.WBControl._G.job.text.split('\n'));

      /* nothing to bend: the wizard stays at the angles and says so */
      await press(page, '#pCalOpen');
      await angles('170');
      await page.locator('#wizBody').filter({ hasText: 'Left out: 170°.' }).waitFor();
      await page.locator('[data-wz="1"]').click();
      await page
        .locator('.slt')
        .filter({ hasText: 'Type at least one disc angle that the machine can bend' })
        .waitFor();
      assert.equal(await step(), '1. Choose');

      /* a piece past the direct reach is bent with the pin shift: its disc starts from the other side */
      await angles('30, 130, 170');
      await page
        .locator('#wizBody')
        .filter({ hasText: 'The pins reach 160.3° at most.' })
        .waitFor();
      await page.locator('[data-wz="1"]').click();
      await page.locator('#wizBody').filter({ hasText: 'per angle (30°, 130°)' }).waitFor();
      await press(page, '#wzSend');
      const lines = await loaded();
      assert.equal(lines.filter((line) => /^; --- piece \d/.test(line)).length, 2);
      assert.ok(lines.some((line) => /^G1 .*Z-37\.32 /.test(line)));
      await page.locator('[data-wz="2"]').evaluate((button) => button.click());
      assert.equal(await page.locator('#wizBody [data-wm]').count(), 2);
      await press(page, '#wizX');

      await press(page, '#rodSend');
      assert.match((await loaded())[0], /^; Rod test bend/);

      /* a wire that is too strong for the bend motor */
      await page.evaluate(() => {
        const part = window.WB.part();
        window.WB.part = () => ({ ...part, wireD: 5, material: 'Music wire' });
        document.querySelector('#pRe').click();
      });
      await page.waitForFunction(() => window.WBProgram.plan()?.part.material === 'Music wire');
      await press(page, '#rodSend');
      const said = await page.locator('#rodMsg').textContent();
      assert.match(said, /^The machine can't make the test bend\. .* would likely stall\.$/);
    }),
);
