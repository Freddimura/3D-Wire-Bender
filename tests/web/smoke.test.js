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
  'browser version offers the simulator only and keeps its data in the browser',
  { timeout: 90_000 },
  async () => {
    const { page, errors, url, close } = await open();
    try {
      await page.goto(url);
      await skipTour(page);
      assert.deepEqual(
        await page.evaluate(() => ({
          desktop: window.WBHost.isDesktop,
          serial: 'serial' in window.WBHost,
          menu: 'onMenu' in window.WBHost,
        })),
        { desktop: false, serial: false, menu: false },
      );

      // Control: no USB serial, so the simulator is the one way in
      await page.locator('[data-wsbtn="control"]').click();
      await page.locator('#hSim').waitFor();
      assert.equal(await page.locator('#hConnect').isVisible(), false);
      assert.equal(await page.locator('#hHelp').isVisible(), false);
      assert.match(await page.locator('#hHint').textContent(), /browser version/);
      assert.equal(
        await page.locator('#cTrans option[value="bridge"]').evaluate((el) => el.disabled),
        true,
      );
      assert.equal(await page.locator('#cTrans').inputValue(), 'sim');
      // the saved choice is left alone: the same settings file works in the desktop app
      assert.doesNotMatch(
        await page.evaluate(() => window.localStorage.getItem('wirecam.control') || ''),
        /"transport":"sim"/,
      );

      // the library lives in IndexedDB and survives a reload
      await openExample(page, 'L bracket');
      await page.keyboard.press('Control+s');
      await page.waitForFunction(async () => (await window.WBHost.parts.list()).length === 1);
      await page.evaluate(() => window.localStorage.setItem('wirecam.webtest', 'kept'));
      await page.reload();
      await page.waitForLoadState('load');
      const parts = await page.evaluate(() => window.WBHost.parts.list());
      assert.equal(parts.length, 1);
      assert.equal(parts[0].name, 'L bracket');
      assert.equal(
        await page.evaluate(() => window.localStorage.getItem('wirecam.webtest')),
        'kept',
      );
      assert.equal(
        await page.evaluate(() => window.WBHost.parts.delete(window.WB.part().id)),
        true,
      );
      assert.deepEqual(await page.evaluate(() => window.WBHost.parts.list()), []);

      // saving a file downloads it
      await page.locator('[data-wsbtn="program"]').click();
      await page.waitForFunction(() => window.WBProgram?.plan()?.part.name === 'L bracket');
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        page.evaluate(() => window.WBSaveFile('L_bracket.nc', window.WBProgram.gcode())),
      ]);
      assert.equal(download.suggestedFilename(), 'L_bracket.nc');
      assert.deepEqual(errors, [], 'page errors');
    } finally {
      await close();
    }
  },
);

test(
  'browser version designs, plans and runs an example on the simulator',
  { timeout: 120_000 },
  async () => {
    const { context, page, errors, url, close } = await open();
    let tracing = false;
    try {
      /* recording every step overloads a slow runner while the 3D view plays: clicks time out, and saving the
         recording takes minutes. So only on request (WB_TRACE=1; on GitHub: re-run the job with debug logging) */
      if (process.env.WB_TRACE) {
        await context.tracing.start({ screenshots: true, snapshots: true, sources: true });
        tracing = true;
      }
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
      assert.deepEqual(errors, [], 'page errors');
    } catch (error) {
      await mkdir(join(__dirname, '../../test-results'), { recursive: true });
      await page
        .screenshot({ path: join(__dirname, '../../test-results/web-smoke.png'), timeout: 10_000 })
        .catch(() => {});
      if (tracing) {
        await context.tracing
          .stop({ path: join(__dirname, '../../test-results/web-smoke.zip') })
          .catch(() => {});
        tracing = false;
      }
      throw error;
    } finally {
      if (tracing) await context.tracing.stop().catch(() => {});
      await close();
    }
  },
);

test(
  'bring-up checklist ticks what it sees on the simulator and puts it in slow mode',
  { timeout: 90_000 },
  async () => {
    const { page, errors, url, close } = await open();
    try {
      await page.goto(url);
      await skipTour(page);
      await page.locator('[data-wsbtn="control"]').click();
      // the browser version shows the connection card once the simulator runs
      await page.getByRole('button', { name: 'Try the simulator', exact: true }).click();
      await page.waitForFunction(() => window.WBControl.connected);
      await page.getByRole('button', { name: 'Bring-up checklist…' }).click();
      const dialog = page.locator('#buOv0');
      await dialog.waitFor();
      // a panel on the right, below the header, that leaves Stop and Hold in view
      const spot = await page.evaluate(() => {
        const panel = document.getElementById('buOv0').getBoundingClientRect();
        const stop = document.getElementById('cStop').getBoundingClientRect();
        return {
          panel: panel.toJSON(),
          header: document.querySelector('header.top').getBoundingClientRect().bottom,
          stop: stop.toJSON(),
          width: window.innerWidth,
        };
      });
      assert.ok(spot.panel.top >= spot.header - 1, 'below the header');
      assert.ok(
        spot.panel.width <= 480 && Math.abs(spot.panel.right - spot.width) < 1,
        'at most 480 px, on the right',
      );
      assert.ok(spot.stop.right <= spot.panel.left, 'Stop stays in view beside it');
      // the step list on its left opens a step; the current step is open to start with
      assert.equal(await dialog.locator('.burl.on').getAttribute('data-bu-go'), 'power');
      await dialog.locator('[data-bu-go="slow"]').click();
      await dialog.locator('[data-bu-step="slow"][open]').waitFor();
      assert.equal(await dialog.locator('[data-bu-step="power"]').evaluate((d) => d.open), false);
      await dialog.locator('[data-bu-go="power"]').click();
      await dialog.locator('[data-bu-step="power"][open]').waitFor();
      // later steps are locked until the first one is ticked
      assert.equal(await dialog.locator('[data-bu-skipstep="board"]').isDisabled(), true);
      for (const id of ['wiring', 'pe', 'dip', 'clear', 'estopIn'])
        await dialog.locator(`[data-bu-pass="${id}"]`).click();
      assert.equal(await dialog.locator('[data-bu-skipstep="board"]').isDisabled(), false);
      // the board answers: connected, firmware and buffer pass by themselves
      await page.waitForFunction(() => {
        const checks = JSON.parse(window.localStorage.getItem('wirecam.bringup')).checks;
        return ['connected', 'firmware', 'buffer'].every(
          (id) => checks[id] && checks[id].s === 'pass',
        );
      });
      // the operator connects again and sees no restart (an ESP32 board can reset on connect)
      await dialog.locator('[data-bu-pass="noReset"]').click();
      // the Pico is not connected in this test: skip the safety and feed monitor steps
      await dialog.locator('[data-bu-skipstep="safety"]').click();
      await dialog.locator('[data-bu-skipstep="pico"]').click();
      await dialog.locator('#buSlow').click();
      await page.waitForFunction(() => {
        const checks = JSON.parse(window.localStorage.getItem('wirecam.bringup')).checks;
        return checks.slowOn && checks.slowOn.s === 'pass';
      });
      assert.deepEqual(
        await page.evaluate(() => window.WBControl.status().ov.slice(0, 2)),
        [25, 25],
      );
      // a soft reset puts the overrides back to 100 %: the checklist warns
      await page.evaluate(() => window.WBControl._sim.input([0x18]));
      await dialog.locator('#buWarn').waitFor({ state: 'visible' });
      assert.deepEqual(errors, []);
    } finally {
      await close();
    }
  },
);

test(
  'operator keys: jog is greyed in alarm, arrows jog only when switched on, Escape cancels a jog',
  { timeout: 90_000 },
  async () => {
    const { page, errors, url, close } = await open();
    try {
      await page.goto(url);
      await skipTour(page);
      await page.locator('[data-wsbtn="control"]').click();
      await page.getByRole('button', { name: 'Try the simulator', exact: true }).click();
      await page.waitForFunction(() => window.WBControl.connected);
      // in alarm the jog buttons are greyed and say why. Wait for the settings: they come after the board's
      // reset banner, so an unlock sent before them could be undone by that reset
      await page.waitForFunction(
        () =>
          Object.keys(window.WBControl._G.settings).length > 20 &&
          window.WBControl._G.st === 'Alarm',
      );
      assert.equal(await page.locator('#jogAxes [data-jog="X"][data-dir="1"]').isDisabled(), true);
      await page.locator('#jogWhy').filter({ hasText: /alarm/ }).waitFor();
      await page.locator('#aUnlock').click();
      await page.waitForFunction(() => window.WBControl._G.st === 'Idle');
      assert.equal(await page.locator('#jogAxes [data-jog="X"][data-dir="1"]').isDisabled(), false);

      // keyboard jog is off by default: an arrow key leaves the machine where it is
      await page.locator('#sbState').click();
      await page.keyboard.press('ArrowRight');
      assert.equal(await page.evaluate(() => window.WBControl._G.inflight.length), 0);
      assert.equal(await page.evaluate(() => window.WBControl._G.mpos[0]), 0);

      // switched on, it jogs X by the chosen step
      await page.locator('#jogKeys').check();
      await page.locator('#sbKeys').waitFor();
      await page.locator('#sbState').click();
      await page.keyboard.press('ArrowRight');
      await page.waitForFunction(
        () => window.WBControl._G.mpos[0] > 0 && window.WBControl._G.st === 'Idle',
      );

      // a long, slow jog lights up Stop
      await page.locator('#jogFeed').fill('100');
      await page.locator('#jogFeed').dispatchEvent('change');
      await page.locator('[data-step="3"]').click();
      await page.locator('#jogAxes [data-jog="X"][data-dir="1"]').click();
      await page.waitForFunction(() => window.WBControl._G.st === 'Jog');
      assert.equal(await page.locator('#cStop').isDisabled(), false);
      await page.locator('#sbState').click();
      await page.keyboard.press('Escape');
      // Escape during a jog cancels it
      await page.waitForFunction(() => window.WBControl._G.st === 'Idle');
      assert.equal(await page.locator('#cStop').isDisabled(), true);
      assert.deepEqual(errors, []);
    } finally {
      await close();
    }
  },
);

test(
  'browser version: E-stop, driver alarm and lid stop a program and a jog',
  { timeout: 120_000 },
  async () => {
    const { page, errors, url, close } = await open();
    try {
      await page.goto(url);
      await skipTour(page);
      await page.locator('[data-wsbtn="control"]').click();
      await page.getByRole('button', { name: 'Try the simulator', exact: true }).click();
      await prepare(page);
      await lidNotFitted(page);
      for (const input of Object.keys(INPUTS)) await scenario(page, input, 'run');
      await scenario(page, 'alarm', 'jog');
      assert.deepEqual(errors, []);
    } finally {
      await close();
    }
  },
);

/* The built-in machine's 3D mesh loads after its collision boxes (program.js ensureBuiltinMesh). The Machine tab is drawn
   as soon as the boxes arrive, before the mesh: it used to throw there, so the page logged "built-in machine not loaded"
   and showed "Loading the built-in machine…" for good. */
test(
  'browser version: the Machine tab names the built-in machine before its 3D mesh has loaded',
  { timeout: 60_000 },
  async () => {
    const { page, url, close } = await open();
    const warnings = [];
    page.on('console', (message) => {
      if (message.type() === 'warning') warnings.push(message.text());
    });
    try {
      await page.goto(url);
      await page.waitForFunction(() =>
        /Using the built-in machine/.test(document.querySelector('#mStat')?.textContent || ''),
      );
      assert.match(await page.locator('#mStat').textContent(), /\d+ parts · \d+ collision boxes/);
      assert.deepEqual(
        warnings.filter((text) => /built-in machine not loaded/.test(text)),
        [],
      );
    } finally {
      await close();
    }
  },
);

test(
  'G-code from a plan with errors downloads only after a confirmation, marked NOT SAFE TO RUN',
  { timeout: 90_000 },
  async () => {
    const { page, errors, url, close } = await open();
    try {
      await page.goto(url);
      await skipTour(page);
      await openExample(page, '3D corner');
      await page.locator('[data-wsbtn="program"]').click();
      await page.waitForFunction(() => window.WBProgram?.plan()?.part.name === '3D corner');
      /* a head that turns ±5° cannot make the 3D corner */
      const before = await page.evaluate(() => window.WBProgram.plan());
      await page.evaluate(() => {
        const input = document.querySelector('[data-pk="rotLimit"]');
        input.value = '5';
        input.dispatchEvent(new Event('change', { bubbles: true }));
      });
      await page.waitForFunction(
        (old) => {
          const plan = window.WBProgram.plan();
          return plan && plan.errors.length > 0 && plan.time !== old.time;
        },
        before,
        { timeout: 30_000 },
      );
      /* Download asks first: Cancel saves nothing */
      let downloads = 0;
      page.on('download', () => downloads++);
      await page.locator('#pMore').click();
      await page.locator('[data-pm="pDl"]').click();
      await page.locator('#askT').filter({ hasText: 'not safe to run' }).waitFor();
      await page.locator('#askNo').click();
      await page.waitForTimeout(500);
      assert.equal(downloads, 0, 'Cancel downloads nothing');
      await page.locator('#pMore').click();
      await page.locator('[data-pm="pDl"]').click();
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        page.locator('#askOk').click(),
      ]);
      const text = await readFile(await download.path(), 'utf8');
      assert.match(text.split('\n')[1], /^; NOT SAFE TO RUN: the simulation found/);
      assert.deepEqual(errors, [], 'page errors');
    } finally {
      await close();
    }
  },
);

test(
  'a number typed in the Settings dialog is saved and used by the plan',
  { timeout: 90_000 },
  async () => {
    const { page, errors, url, close } = await open();
    try {
      await page.goto(url);
      await skipTour(page);
      await openExample(page, 'L bracket');
      /* the feed rate of the first wire feed in the program */
      const wireFeed = () =>
        page.evaluate(() => {
          const line = /^G1 X\S+.* F([\d.]+)/m.exec(window.WBProgram.gcode() || '');
          return line ? Number(line[1]) : 0;
        });
      await page.locator('[data-wsbtn="program"]').click();
      await page.waitForFunction(() => window.WBProgram.planCurrent());
      const before = await wireFeed();
      assert.ok(before > 2000, `the default feed is fast (F${before})`);
      /* typed as a person does: Settings shows Program's fields in its own dialog */
      await page.locator('#bSet').click();
      const feed = page.locator('#setOv [data-pk="feedF"]');
      await feed.click();
      await page.keyboard.press('Control+a');
      await page.keyboard.type('1000');
      await page.keyboard.press('Tab');
      await page.locator('#setClose').click();
      await page.locator('#setOv').waitFor({ state: 'hidden' });
      assert.equal(await page.evaluate(() => window.WBProgram.profile().feedF), 1000);
      assert.equal(
        await page.evaluate(
          () => JSON.parse(window.localStorage.getItem('wirecam.program') || '{}').feedF,
        ),
        1000,
        'saved',
      );
      await page.waitForFunction(() => window.WBProgram.planCurrent(), null, { timeout: 30_000 });
      const after = await wireFeed();
      assert.ok(
        after > 0 && after < before / 2,
        `the program feeds slower (F${before} to F${after})`,
      );
      /* the dialog shows the same value again, now from the saved profile */
      await page.locator('#bSet').click();
      assert.equal(await page.locator('#setOv [data-pk="feedF"]').inputValue(), '1000');
      assert.deepEqual(errors, [], 'page errors');
    } finally {
      await close();
    }
  },
);

test(
  'the top bar keeps its tabs, the next-step label and the unsaved badge apart, in English and in German',
  { timeout: 120_000 },
  async () => {
    for (const lang of ['en', 'de'])
      for (const width of [1280, 1440]) {
        const { context, page, errors, url, close } = await open();
        try {
          await context.addInitScript((value) => {
            if (!window.localStorage.getItem('wirecam.app'))
              window.localStorage.setItem('wirecam.app', JSON.stringify({ lang: value }));
          }, lang);
          await page.setViewportSize({ width, height: 900 });
          await page.goto(url);
          await skipTour(page);
          /* an unsaved part whose next step has a long hint: "Fix: Bend at point 1 hits the head / …" */
          await page.getByRole('button', { name: /^(SHAPES|FORMEN)/ }).click();
          await page.getByRole('button', { name: /^(Examples|Beispiele)$/ }).click();
          await page
            .locator('.excard')
            .filter({ hasText: lang === 'de' ? 'Langer Rahmen mit Lücke' : 'Long frame with gap' })
            .locator('button')
            .first()
            .click();
          await page.locator('#bNext.err').waitFor({ timeout: 30_000 });
          const problems = await page.evaluate(() => {
            const box = (selector) => document.querySelector(selector).getBoundingClientRect();
            const found = [];
            const tabs = box('nav.steps');
            for (const tab of document.querySelectorAll('nav.steps .step'))
              if (tab.getBoundingClientRect().right > tabs.right + 1)
                found.push(`the ${tab.dataset.wsbtn} tab leaves the tab bar`);
            if (tabs.right > box('#bNext').left + 1) found.push('the tabs run under the next step');
            const label = document.querySelector('#bNextK');
            if (label.scrollWidth > label.clientWidth + 1)
              found.push('the next-step label is squeezed into its hint');
            if (box('#dirty').width === 0) found.push('no unsaved badge');
            if (box('#dirty').right > box('.pn').right + 1) found.push('the badge leaves the name');
            if (box('.pn').right > box('#bUndo').left + 1) found.push('the name runs under Undo');
            if (document.documentElement.scrollWidth > window.innerWidth)
              found.push('the page is wider than the window');
            return found;
          });
          assert.deepEqual(problems, [], `${lang} at ${width} px`);
          assert.deepEqual(errors, [], 'page errors');
        } finally {
          await close();
        }
      }
  },
);

test(
  'in German a part that hits the machine is explained in German, and the fix card shows its buttons whole',
  { timeout: 120_000 },
  async () => {
    const { context, page, errors, url, close } = await open();
    try {
      await context.addInitScript(() => {
        if (!window.localStorage.getItem('wirecam.app'))
          window.localStorage.setItem('wirecam.app', JSON.stringify({ lang: 'de' }));
      });
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(url);
      await skipTour(page);
      await page.getByRole('button', { name: /^FORMEN/ }).click();
      await page.getByRole('button', { name: 'Beispiele', exact: true }).click();
      await page
        .locator('.excard')
        .filter({ hasText: 'Langer Rahmen mit Lücke' })
        .locator('button')
        .first()
        .click();
      /* the sentences with the part's numbers in them: text-de.js, asked by i18n.js */
      await page.locator('#bNext.err').waitFor({ timeout: 30_000 });
      await page.waitForFunction(() =>
        /^Biegung an Punkt \d+ kollidiert mit/.test(document.querySelector('#bNextT').textContent),
      );
      assert.equal(await page.locator('#bNextK').textContent(), 'Korrigieren');
      /* the geometry helper's card: its German words are longer than "Apply" and "2 more…" */
      await page.locator('.fixchip.ok .btn').first().waitFor({ timeout: 60_000 });
      await page.waitForFunction(
        () =>
          /^✓ /.test(document.querySelector('.fixchip .fct b').textContent) &&
          document.querySelector('.fixchip .btn').textContent === 'Übernehmen',
      );
      const squeezed = await page.evaluate(() =>
        [...document.querySelectorAll('.fixchip button')]
          .filter((button) => button.scrollWidth > button.clientWidth + 1)
          .map((button) => button.textContent.trim() || 'close'),
      );
      assert.deepEqual(squeezed, [], 'buttons cut off in the fix card');
      const [card, triangle] = await Promise.all(
        ['.fixchip', '#dWarnBtn'].map((part) => page.locator(part).boundingBox()),
      );
      assert.ok(card.x + card.width <= triangle.x, 'the card is not under the warning triangle');
      assert.match(
        await page.locator('.fixchip .fct small').textContent(),
        /^kollidiert nicht mit der Maschine/,
      );
      assert.deepEqual(errors, [], 'page errors');
    } finally {
      await close();
    }
  },
);

test(
  'a first start on a German system is German: the interface, the sample part, the examples and the drawing sheet',
  { timeout: 120_000 },
  async () => {
    const { page, errors, url, close } = await open({ locale: 'de-DE' });
    try {
      await page.goto(url);
      await page.waitForFunction(() => Boolean(window.WB && window.WBI18N));
      assert.equal(await page.evaluate(() => document.documentElement.lang), 'de');
      assert.equal(
        await page.evaluate(() => JSON.parse(window.localStorage.getItem('wirecam.app')).lang),
        'de',
        'the language is kept as if chosen',
      );
      assert.equal(await page.evaluate(() => window.WB.part().name), 'Beispielwinkel');
      await skipTour(page);
      await page.locator('[data-wsbtn="design"]').filter({ hasText: 'Entwurf' }).waitFor();
      /* an example is named in German on its card and as the part it opens */
      await page.getByRole('button', { name: /^FORMEN/ }).click();
      await page.getByRole('button', { name: 'Beispiele', exact: true }).click();
      await page
        .locator('.excard')
        .filter({ hasText: 'L-Winkel' })
        .locator('button')
        .first()
        .click();
      await page.waitForFunction(() => window.WB.part().name === 'L-Winkel');
      /* the drawing sheet: its own words in German, with decimal commas */
      const sheet = await page.evaluate(() => {
        const part = window.WB.part();
        return window.WBDraw.build({
          name: part.name,
          material: part.material,
          wireD: part.wireD,
          length: 94.5,
          bends: 1,
          points: part.pts,
          path: part.pts.map((p) => [p.x, p.y, p.z]),
          lra: [{ n: 1, L: 54.5, R: 0, A: 90 }],
          tail: 34.5,
          tolL: 0.5,
          tolA: 1,
          date: '2026-12-23',
        }).svg;
      });
      for (const text of [
        'Vorderansicht',
        'Biegetabelle',
        'Gestreckte Länge 94,5 mm · 1 Biegung',
        '>L-Winkel<',
      ])
        assert.ok(sheet.includes(text), `${text} is not on the drawing sheet`);
      assert.deepEqual(errors, [], 'page errors');
    } finally {
      await close();
    }
  },
);

test(
  'a German system does not change the language of a profile that has settings already',
  { timeout: 60_000 },
  async () => {
    const { context, page, errors, url, close } = await open({ locale: 'de-DE' });
    try {
      await context.addInitScript(() => {
        if (!window.localStorage.getItem('wirecam.firstRunTour'))
          window.localStorage.setItem('wirecam.firstRunTour', 'dismissed');
      });
      await page.goto(url);
      await page.waitForFunction(() => Boolean(window.WB));
      assert.notEqual(await page.evaluate(() => document.documentElement.lang), 'de');
      assert.equal(await page.evaluate(() => window.WBI18N), undefined);
      assert.equal(await page.evaluate(() => window.WB.part().name), 'Sample bracket');
      await page.locator('[data-wsbtn="design"]').filter({ hasText: 'Design' }).waitFor();
      assert.deepEqual(errors, [], 'page errors');
    } finally {
      await close();
    }
  },
);

test(
  'in German Control names the machine state, the board settings, the bring-up checklist and the first setup in German',
  { timeout: 120_000 },
  async () => {
    const { context, page, errors, url, close } = await open();
    try {
      await context.addInitScript(() => {
        if (!window.localStorage.getItem('wirecam.app'))
          window.localStorage.setItem('wirecam.app', JSON.stringify({ lang: 'de', expert: true }));
      });
      await page.goto(url);
      await skipTour(page);
      await page.locator('[data-wsbtn="control"]').click();
      await page.getByRole('button', { name: 'Simulator ausprobieren', exact: true }).click();
      await page.waitForFunction(() => window.WBControl.connected);
      /* GRBL's state word on the pills: a row "state: Idle" of text-de-control.js, asked for the place the pill names */
      await page
        .locator('#cBig')
        .filter({ hasText: /^Referenzfahrt$/ })
        .click();
      await page.getByRole('button', { name: 'Innerhalb von 30°: Referenzfahrt' }).click();
      await page.waitForFunction(
        () => window.WBControl._G.homed && window.WBControl._G.st === 'Idle',
        null,
        { timeout: 60_000 },
      );
      await page.waitForFunction(() => document.querySelector('#sbState').textContent === 'Bereit');
      assert.equal(await page.locator('#hdrConn').textContent(), 'Bereit');
      /* the board's settings, described in German (text-de-setup.js) */
      await page.locator('[data-ctab="fw"]').click();
      await page.locator('#fsRead').click();
      await page.locator('#fsTab').filter({ hasText: 'Dauer des Schrittimpulses' }).waitFor();
      assert.doesNotMatch(await page.locator('#fsTab').innerText(), /Step pulse|Homing|max rate/);
      /* the bring-up checklist and the first setup */
      await page.locator('#cBringup').click();
      await page.locator('#buOv0').filter({ hasText: 'Vor dem Einschalten' }).waitFor();
      assert.doesNotMatch(
        await page.locator('#buOv0').innerText(),
        /Before power-on|Safety inputs|First bends/,
      );
      await page.keyboard.press('Escape');
      await page.locator('#cAuto').click();
      await page
        .locator('.modal, [role="dialog"]')
        .filter({ hasText: 'Eine Hand am Not-Halt lassen.' })
        .first()
        .waitFor();
      assert.deepEqual(errors, [], 'page errors');
    } finally {
      await close();
    }
  },
);

test(
  'Checks lists the hit that the machine chip shows, and drops it when the part changes',
  { timeout: 120_000 },
  async () => {
    const { page, errors, url, close } = await open();
    try {
      await page.goto(url);
      await skipTour(page);
      await openExample(page, 'Long frame with gap');
      await page.locator('#dMach.err').waitFor({ timeout: 30_000 });
      const shown = () =>
        page.evaluate(() => ({
          list: [...document.querySelectorAll('#iss .dwarn-msg')].map((li) => li.textContent),
          foot: document.querySelector('#foot').textContent,
          tab: document.querySelector('[data-wsbtn="design"]').textContent,
        }));
      /* the chip and the next-step button say the same, with the point in the drawing */
      await page.locator('#bNext.err').waitFor();
      const [chip, next] = await page.evaluate(() =>
        ['#dMach', '#bNextT'].map((part) => document.querySelector(part).firstChild.textContent),
      );
      assert.match(chip, /^Machine: Bend at point 1 hits the head/);
      assert.equal(chip, `Machine: ${next}`);
      const bad = await shown();
      assert.equal(bad.list.length, 1);
      assert.match(
        bad.list[0],
        /^The bend at point 1 \(3rd in the bending order\): the wire hits the head/,
      );
      assert.match(bad.foot, /1 error/);
      assert.match(bad.tab, /1 error/);
      await page.locator('#rChk').click();
      await page.locator('#dWarnPop').waitFor();
      await page.locator('#iss [data-focus]').click();
      assert.equal(await page.locator('#ptab tr.sel td.ix').textContent(), '1');

      /* 200 mm on the side beside the wire clears: the old result must not stay in the list */
      await page.evaluate(() =>
        window.WB.setPts(
          [
            [0, 0],
            [60, 0],
            [60, 200],
            [0, 200],
            [0, 110],
          ].map(([x, y]) => ({ x, y, z: 0, r: 2.5 })),
        ),
      );
      assert.deepEqual((await shown()).list, []);
      await page.locator('#dMach.ok, #dMach.warn').waitFor({ timeout: 30_000 });
      const good = await shown();
      assert.deepEqual(good.list, []);
      assert.match(good.foot, /No errors/);
      assert.match(good.tab, /ready/);

      /* back to the part that hits: the button in the list opens the geometry helper */
      await page.locator('#bUndo').click();
      await page.locator('#dMach.err').waitFor({ timeout: 30_000 });
      await page.locator('#rChk').click();
      await page.locator('#iss [data-helper]').click();
      await page.waitForFunction(() =>
        /the wire hits the/.test(document.querySelector('.fxs.err')?.textContent || ''),
      );
      assert.deepEqual(errors, [], 'page errors');
    } finally {
      await close();
    }
  },
);

test(
  'each workspace has one main landmark and the heading levels, and the bend buttons are named by their text',
  { timeout: 90_000 },
  async () => {
    const { page, errors, url, close } = await open();
    try {
      await page.goto(url);
      await skipTour(page);
      assert.equal(await page.getByRole('heading', { level: 1 }).textContent(), 'Wire Bender');
      for (const [ws, name] of [
        ['design', 'Design'],
        ['program', 'Program'],
        ['control', 'Control'],
      ]) {
        await page.locator(`[data-wsbtn="${ws}"]`).click();
        /* the click sets location.hash and the workspace changes on the hashchange event, a moment later */
        await page.locator(`[data-wsbtn="${ws}"].on`).waitFor();
        assert.equal(await page.getByRole('main').count(), 1, `${ws}: one main landmark`);
        assert.equal(
          await page.getByRole('main').getByRole('heading', { level: 2, name }).count(),
          1,
          `${ws}: its own heading`,
        );
        if (ws === 'program')
          await page.waitForFunction(() => document.querySelectorAll('[data-seg]').length > 0);
      }
      const names = await page.evaluate(() =>
        [...document.querySelectorAll('[data-seg]')].map((b) => ({
          label: b.getAttribute('aria-label'),
          text: b.textContent,
        })),
      );
      for (const { label, text } of names) assert.ok(label.includes(text), `${label} / ${text}`);
      assert.deepEqual(errors, [], 'page errors');
    } finally {
      await close();
    }
  },
);

test(
  'a disc move is not saved as finished before the board reported it',
  { timeout: 60_000 },
  async () => {
    const { page, errors, url, close } = await open();
    try {
      await page.goto(url);
      await skipTour(page);
      await page.locator('[data-wsbtn="control"]').click();
      await page.getByRole('button', { name: 'Try the simulator', exact: true }).click();
      await page.waitForFunction(() => window.WBControl.connected);
      await page
        .locator('#cBig')
        .filter({ hasText: /^Home$/ })
        .click();
      await page.getByRole('button', { name: 'Within 30°: home' }).click();
      const saved = (moving, a) =>
        page.waitForFunction(
          ([wantMoving, wantA]) => {
            const last = JSON.parse(window.localStorage.getItem('wirecam.lastZ') || '{}');
            return last.moving === wantMoving && Math.abs(last.a - wantA) < 0.01;
          },
          [moving, a],
          { timeout: 40_000 },
        );
      await saved(false, 0);

      /* the board moves, but no report comes through, as when the app freezes right after it sent the move */
      const seen = await page.evaluate(async () => {
        const sim = window.WBControl._sim;
        const saves = [];
        sim.report = () => {};
        window.WBControl.machine.send('$J=G91G21Z5F600');
        const end = Date.now() + 3000;
        while (Date.now() < end) {
          saves.push(JSON.parse(window.localStorage.getItem('wirecam.lastZ')).moving);
          await new Promise((done) => setTimeout(done, 50));
        }
        delete sim.report;
        return { atRest: saves.includes(false), state: window.WBControl._G.st };
      });
      assert.deepEqual(seen, { atRest: false, state: 'Idle' });
      await saved(false, 5);
      assert.deepEqual(errors, [], 'page errors');
    } finally {
      await close();
    }
  },
);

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
      await page.getByRole('button', { name: 'Within 30°: home' }).click();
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

test(
  'Design: a dimension lock follows a typed parameter formula, and keeps its value when one is refused',
  { timeout: 60_000 },
  async () => {
    const { context, page, errors, url, close } = await open();
    try {
      /* seeded before the page starts; typed with the keyboard, because code Playwright runs in the page with
         evaluate() is not held to the page's security policy */
      await context.addInitScript(() => {
        window.localStorage.setItem('wirecam.app', JSON.stringify({ expert: true }));
        window.localStorage.setItem(
          'wirecam.draft',
          JSON.stringify({
            name: 'Formula part',
            material: 'steel',
            wireD: 3,
            pts: [
              { x: 0, y: 0, z: 0, r: 0 },
              { x: 60, y: 0, z: 0, r: 6 },
              { x: 60, y: 50, z: 0, r: 0 },
            ],
            params: [{ n: 'W', v: 40 }],
          }),
        );
      });
      await page.goto(url);
      await skipTour(page);
      await page.locator('#ptab [data-row="1"]').first().click();
      await page.locator('#cLen').click();
      const lock = page.locator('#consList [data-ce]').first();
      const length = () =>
        page.evaluate(() => {
          const [a, b] = window.WB.part().pts;
          return Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
        });
      await lock.fill('W*2');
      await lock.press('Enter');
      await page.waitForFunction(() => window.WB.part().cons[0].e === 'W*2');
      assert.equal(await length(), 80);

      /* changing the parameter moves the part */
      const width = page.locator('#parList [data-pv]').first();
      await width.fill('45');
      await width.press('Enter');
      await page.waitForFunction(() => window.WB.part().params[0].v === 45);
      assert.equal(await length(), 90);

      await lock.fill('W*');
      await lock.press('Enter');
      await page.getByText('Use a number or a parameter formula like W/2').first().waitFor();
      assert.equal(await page.evaluate(() => window.WB.part().cons[0].e), 'W*2');
      assert.equal(await lock.inputValue(), 'W*2');
      assert.equal(await length(), 90);
      assert.deepEqual(errors, [], 'page errors');
    } finally {
      await close();
    }
  },
);
