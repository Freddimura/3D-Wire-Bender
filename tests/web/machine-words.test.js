/* What the app says about the machine, in German: the self-test, the collision rules, and a part that runs into the
   nozzle's nose, whose name comes from the CAD as "head / HD-02 nose". */
/* global window, document */
const test = require('node:test');
const assert = require('node:assert/strict');
const { open, skipTour, englishIn } = require('./helpers');

/* a bend of 160° in 2 mm wire: the leg folds back into the nose */
const TURN = (160 * Math.PI) / 180;
const HOOK = {
  name: 'Haken',
  material: 'Mild steel',
  wireD: 2,
  pts: [
    { x: 0, y: 0, z: 0, r: 0 },
    { x: 60, y: 0, z: 0, r: 2.5 },
    { x: 60 + 50 * Math.cos(TURN), y: 50 * Math.sin(TURN), z: 0, r: 0 },
  ],
};

test(
  'the self-test passes, and the app speaks of the machine in German',
  { timeout: 120_000 },
  async () => {
    const { context, page, errors, url, close } = await open();
    try {
      await context.addInitScript((part) => {
        window.localStorage.setItem('wirecam.app', JSON.stringify({ lang: 'de' }));
        window.localStorage.setItem('wirecam.draft', JSON.stringify(part));
      }, HOOK);
      await page.goto(url);
      await skipTour(page);
      const fromHelp = async (item) => {
        await page.locator('#bHelp').click();
        await page.locator(`[data-h="${item}"]`).click();
      };

      await fromHelp('test');
      await page.locator('#stl b').waitFor({ timeout: 60_000 });
      const checks = await page.locator('#stl li').allTextContents();
      assert.equal(checks.length, 10);
      assert.deepEqual(
        checks.filter((line) => !line.startsWith('✓')),
        [],
      );
      assert.deepEqual(await englishIn(page, '#mbody'), []);
      await page.keyboard.press('Escape');

      await fromHelp('rules');
      assert.equal(await page.locator('#mbody .rule').count(), 4);
      assert.deepEqual(await englishIn(page, '#mbody'), []);
      assert.match(await page.locator('#mbody').textContent(), /Die Düsennase ist vorn Ø18 /);
      await page.keyboard.press('Escape');

      await page.locator('[data-wsbtn="program"]').click();
      const hit = page.locator('#pIss li.err details').first();
      await hit.waitFor({ timeout: 60_000 });
      const said = await hit.evaluate((el) => el.textContent);
      assert.match(said, /^Biegung 1, Biegen: Der Draht kollidiert mit „Düsennase“\./);
      assert.match(said, /Dieser Draht lässt sich in einer Biegung bis 137,9° biegen\./);
      assert.match(await page.locator('#pTiles').textContent(), / · „Düsennase“/);
      /* the hardware insights keep the name of the CAD and show the plain one */
      const insights = page.locator('#hwBody');
      assert.match(await insights.evaluate((el) => el.textContent), /Düsennase/);
      assert.deepEqual(await englishIn(page, '#hwBody'), []);

      /* the machine changes: the v5 machine has no cone and no tower to change */
      await page.locator('#hwGo').evaluate((el) => el.click());
      const results = page.locator('#hwBody .hwt tbody tr');
      await results.first().waitFor({ state: 'attached', timeout: 60_000 });
      assert.deepEqual(await englishIn(page, '#hwBody'), []);
      assert.deepEqual(
        await results.evaluateAll((rows) => rows.map((r) => r.cells[0].textContent)),
        [
          'Die Maschine, wie sie ist',
          'Düsennase 10 mm länger',
          'Düsennase 20 mm länger',
          'Düsennase 30 mm länger',
          'Stiftkreis R 20 statt R 25',
        ],
      );
      assert.doesNotMatch(
        await page.evaluate(() => document.body.innerText + document.body.textContent),
        /hd-02/i,
      );
      assert.deepEqual(errors, []);
    } finally {
      await close();
    }
  },
);
