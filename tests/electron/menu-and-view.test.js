/* global document, window, requestAnimationFrame, getComputedStyle */
const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { launch: launchApp, seedSettings } = require('./helpers');

async function launch(profile) {
  await seedSettings(profile, { 'wirecam.firstRunTour': 'dismissed', 'wirecam.toured': '1' });
  return launchApp(profile);
}

test(
  'File menu commands, idle Design drawing and the fitted starter part',
  { timeout: 90_000 },
  async () => {
    const profile = await mkdtemp(join(tmpdir(), 'wire-bender-menu-'));
    let app;
    try {
      app = await launch(profile);
      const page = await app.firstWindow();
      page.setDefaultTimeout(30_000);
      await page.waitForFunction(() => Boolean(window.WB && window.WBProgram));

      // The native File menu has the part and G-code commands; this test build keeps Reload
      const labels = await app.evaluate(({ Menu }) =>
        Menu.getApplicationMenu()
          .items.find((m) => m.label === 'File')
          .submenu.items.map((i) => i.label),
      );
      for (const l of ['New Part', 'Open from the Library…', 'Save Part', 'Export G-code…'])
        assert.ok(labels.includes(l), `File menu has ${l}`);

      // The starter part fits above the Bends bar: every bend dot is inside the free part of the view
      await page.waitForFunction(() => {
        const dots = [...document.querySelectorAll('#labels .lbl.ix')];
        const top = document.getElementById('fbb').getBoundingClientRect().top;
        return dots.length >= 5 && dots.every((e) => e.getBoundingClientRect().bottom <= top);
      });
      const fit = await page.evaluate(() => {
        const bar = document.getElementById('fbb').getBoundingClientRect();
        const dots = [...document.querySelectorAll('#labels .lbl.ix')].map((e) =>
          e.getBoundingClientRect(),
        );
        return { n: dots.length, low: Math.max(...dots.map((r) => r.bottom)), bar: bar.top };
      });
      assert.ok(fit.n >= 5, 'point numbers are shown');
      assert.ok(
        fit.low <= fit.bar,
        `lowest point label ${fit.low} is above the Bends bar at ${fit.bar}`,
      );

      // A still Design view draws a few frames a second, not every frame
      // (measured once the launch's machine check and safe-range probes are done: their results redraw the view)
      await page.waitForFunction(() => {
        const d = window.WB.insDbg();
        return !d.job && d.sig && !d.rng.busy && d.rng.total > 0 && d.rng.done >= d.rng.total;
      });
      const frames = await page.evaluate(async () => {
        let n = 0;
        const canvas = document.querySelector('#gl canvas');
        const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
        // each drawn Design frame clears the canvas once (and the view cube's depth once)
        const clear = gl.clear.bind(gl);
        gl.clear = (...a) => {
          n++;
          return clear(...a);
        };
        const counts = [];
        for (let k = 0; k < 2; k++) {
          n = 0;
          let frames = 0;
          const t0 = performance.now();
          await new Promise((res) => {
            const tick = () => {
              frames++;
              if (performance.now() - t0 < 1500) requestAnimationFrame(tick);
              else res();
            };
            requestAnimationFrame(tick);
          });
          counts.push({ draws: n, frames });
        }
        return counts[1];
      });
      assert.ok(frames.draws > 0, 'the view still refreshes');
      assert.ok(
        frames.draws < frames.frames / 2,
        `idle view cleared ${frames.draws} times in ${frames.frames} frames`,
      );

      // Export G-code opens Program's G-code tab
      await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0].webContents.send('menu:cmd', 'gcode'),
      );
      await page.waitForFunction(() =>
        document.querySelector('[data-wsbtn="program"]').classList.contains('on'),
      );
      await page.waitForFunction(
        () => document.querySelector('[data-ptab="gc"]').getAttribute('aria-selected') === 'true',
      );

      // New Part goes back to Design with an empty part
      await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0].webContents.send('menu:cmd', 'new'),
      );
      await page.waitForFunction(() =>
        document.querySelector('[data-wsbtn="design"]').classList.contains('on'),
      );
    } finally {
      await app?.close();
      await rm(profile, { recursive: true, force: true, maxRetries: 5 });
    }
  },
);

test(
  'Design labels wait for their spot and fold-out sections show a chevron',
  { timeout: 90_000 },
  async () => {
    const profile = await mkdtemp(join(tmpdir(), 'wire-bender-labels-'));
    let app;
    try {
      app = await launch(profile);
      const page = await app.firstWindow();
      page.setDefaultTimeout(30_000);
      await page.waitForFunction(() => Boolean(window.WB && window.WB.setPts));
      // A rebuilt label is hidden until it is placed next to its point, so it never shows at the view's top-left corner
      const built = await page.evaluate(() => {
        window.WB.setPts([
          { x: 0, y: 0, z: 0 },
          { x: 60, y: 0, z: 0 },
          { x: 60, y: 40, z: 0 },
          { x: 60, y: 40, z: 35 },
        ]);
        return [...document.querySelectorAll('#labels > div')].map((e) => ({
          text: e.textContent,
          placed: Boolean(e.style.transform),
          hidden: getComputedStyle(e).visibility === 'hidden',
        }));
      });
      assert.ok(built.length > 0, 'the part has labels');
      for (const label of built)
        assert.ok(label.placed || label.hidden, `label ${label.text} is placed or hidden`);
      await page.waitForFunction(() =>
        [...document.querySelectorAll('#labels .lbl.ix')].some(
          (e) => e.style.transform && getComputedStyle(e).visibility !== 'hidden',
        ),
      );

      /* the chevron turns with a 240 ms transition, and a transition only advances when the window draws a
         frame, which Xvfb on CI does not always do: with reduced motion there is no transition, so the open
         section's chevron is checked in its end position */
      await page.emulateMedia({ reducedMotion: 'reduce' });
      for (const name of ['Sketch controls', 'Transform tools']) {
        const summary = page.locator('summary', { hasText: name });
        const turn = () => summary.evaluate((e) => getComputedStyle(e, '::before').transform);
        assert.notEqual(
          await summary.evaluate((e) => getComputedStyle(e, '::before').content),
          'none',
          `${name} has a chevron`,
        );
        const closed = await turn();
        await summary.click();
        await page.waitForFunction((el) => el.parentElement.open, await summary.elementHandle());
        assert.notEqual(await turn(), closed, `${name}'s chevron turns when it opens`);
      }
    } finally {
      await app?.close();
      await rm(profile, { recursive: true, force: true, maxRetries: 5 });
    }
  },
);

test(
  'Toasts keep clear of the playback bar; Next follows the plan; the first setup offer sits in the Connection card',
  { timeout: 90_000 },
  async () => {
    const profile = await mkdtemp(join(tmpdir(), 'wire-bender-toast-'));
    let app;
    try {
      app = await launch(profile);
      const page = await app.firstWindow();
      page.setDefaultTimeout(30_000);
      await page.waitForFunction(() => Boolean(window.WB && window.WBProgram));
      await page.locator('[data-wsbtn="program"]').click();
      await page.waitForFunction(() => window.WBProgram.plan());
      await page.evaluate(() =>
        window.WBMsg('Opened “Test part”', { label: 'Undo', fn: () => {} }),
      );
      const toast = page.locator('#toast');
      await toast.waitFor({ state: 'visible' });
      const spot = await page.evaluate(() => ({
        toast: document.getElementById('toast').getBoundingClientRect().toJSON(),
        bar: document.querySelector('.ptrans').getBoundingClientRect().toJSON(),
        line: document.querySelector('#sline .slt').textContent,
        history: document.querySelector('#sline ol').textContent,
      }));
      assert.ok(
        spot.toast.bottom <= spot.bar.top,
        `toast ends at ${spot.toast.bottom}, above the playback bar at ${spot.bar.top}`,
      );
      // the toast is the one copy on screen; the status line keeps it in its history only
      assert.doesNotMatch(spot.line, /Test part/);
      assert.match(spot.history, /Test part/);

      // the closest-moment check opens while the toast shows: the toast moves off it, so its buttons can be pressed
      await page.waitForFunction(() => window.WBProgram.planCurrent());
      await page.evaluate(() =>
        window.WBMsg('Opened “Test part”', { label: 'Undo', fn: () => {} }),
      );
      await page.locator('#pSend').click();
      const go = page.locator('#pRiskGo');
      await go.waitFor({ state: 'visible' });
      const clear = await page.evaluate(() => {
        const t = document.getElementById('toast').getBoundingClientRect();
        const r = document.getElementById('pRisk').getBoundingClientRect();
        const b = document.getElementById('pRiskGo').getBoundingClientRect();
        const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
        return {
          apart: t.bottom <= r.top || t.top >= r.bottom,
          onButton: hit && hit.id === 'pRiskGo',
        };
      });
      assert.deepEqual(clear, { apart: true, onButton: true });
      await page.locator('#pRiskNo').click();

      // on Control, a current plan that clears makes the next step "send", and the button shows its whole text
      await page.waitForFunction(() => window.WBProgram.planCurrent());
      await page.locator('[data-wsbtn="control"]').click();
      await page
        .locator('#bNextT')
        .filter({ hasText: /^Send the plan to Control$/ })
        .waitFor();
      assert.equal(
        await page.locator('#bNextT').evaluate((e) => e.scrollWidth <= e.clientWidth),
        true,
        'not cut off',
      );

      // a board with no saved setup: the offer is in the Connection card, not a toast over the page
      await page.locator('#hSim').click();
      const note = page.locator('#cNewMachine');
      await note.waitFor({ state: 'visible' });
      assert.equal(
        await page.locator('#cNewMachine').evaluate((n) => Boolean(n.closest('.card'))),
        true,
      );
      assert.doesNotMatch(
        (await toast.isVisible()) ? await toast.textContent() : '',
        /New machine/,
      );
      await note.getByRole('button', { name: 'Not now' }).click();
      await note.waitFor({ state: 'hidden' });
      await page.waitForTimeout(1200);
      assert.equal(await note.isVisible(), false, 'Not now keeps it closed');
    } finally {
      await app?.close();
      await rm(profile, { recursive: true, force: true, maxRetries: 5 });
    }
  },
);

test(
  'Saving after Undo past the first save updates the same library entry',
  { timeout: 90_000 },
  async () => {
    const profile = await mkdtemp(join(tmpdir(), 'wire-bender-undo-'));
    let app;
    try {
      app = await launch(profile);
      const page = await app.firstWindow();
      page.setDefaultTimeout(30_000);
      await page.waitForFunction(() => Boolean(window.WB && window.WB.setPts));
      const menu = (k) =>
        app.evaluate(
          ({ BrowserWindow }, cmd) =>
            BrowserWindow.getAllWindows()[0].webContents.send('menu:cmd', cmd),
          k,
        );
      const count = () => page.evaluate(() => window.WB.libParts().length);
      const saved = (n) =>
        page.waitForFunction(
          (want) => window.WB.libParts().length === want && window.WB.part().id,
          n,
        );
      const move = (d) =>
        page.evaluate((dx) => {
          const p = window.WB.part().pts;
          p[p.length - 1].x += dx;
          window.WB.setPts(p);
        }, d);
      const undo = () => page.evaluate(() => document.querySelector('#tlPrev').click());

      await move(5);
      await move(5);
      await menu('save');
      await saved(1);
      // The steps before the first save now belong to the saved part
      await undo();
      assert.ok(await page.evaluate(() => window.WB.part().id), 'undo keeps the library id');
      await menu('save');
      await undo();
      await undo();
      await menu('save');
      await page.waitForTimeout(300);
      assert.equal(await count(), 1);
    } finally {
      await app?.close();
      await rm(profile, { recursive: true, force: true, maxRetries: 5 });
    }
  },
);

test(
  'Run screen says what blocks Start and offers the next step',
  { timeout: 120_000 },
  async () => {
    const profile = await mkdtemp(join(tmpdir(), 'wire-bender-ready-'));
    let app;
    try {
      app = await launch(profile);
      const page = await app.firstWindow();
      page.setDefaultTimeout(30_000);
      await page.waitForFunction(() => Boolean(window.WB && window.WBProgram));
      await page.locator('[data-wsbtn="program"]').click();
      await page.waitForFunction(() => window.WBProgram.plan());
      await page.getByRole('button', { name: 'Send to Control', exact: true }).first().click();
      await page.getByRole('button', { name: /Looks right/ }).click({ force: true });
      await page.locator('#run').waitFor();

      // Not connected: the card says so, offers Connect and the simulator, and Start is disabled
      await page.locator('#rReady').waitFor();
      assert.match(await page.locator('#rReadyL').innerText(), /not connected/i);
      assert.equal(await page.locator('#rReadyB [data-rr="sim"]').count(), 1);
      assert.equal(await page.locator('#rStart').isDisabled(), true);
      assert.equal(await page.locator('#rState').textContent(), 'Not connected');

      // Connected to the simulator but not homed: the card offers Home. With homing on, the board (and the simulator)
      // boots locked in Alarm until $H, so the pill shows that
      await page.locator('#rReadyB [data-rr="sim"]').click();
      await page.locator('#rReadyB [data-rr="home"]').waitFor();
      // the Home button shows as soon as the Alarm state arrives; the homing line waits for the settings ($$)
      await page.waitForFunction(() =>
        /Not homed/.test(document.querySelector('#rReadyL').innerText),
      );
      assert.equal(await page.locator('#rState').textContent(), 'Alarm');
      assert.equal(
        await page.locator('#rStart').evaluate((b) => b.classList.contains('wait')),
        true,
      );

      // Home (through the usual head check) clears the card
      await page.locator('#rReadyB [data-rr="home"]').click();
      await page.getByRole('button', { name: /home$/ }).last().click();
      await page.locator('#rReady').waitFor({ state: 'hidden', timeout: 60_000 });
      assert.equal(await page.locator('#rState').textContent(), 'Ready');
      assert.equal(
        await page.locator('#rStart').evaluate((b) => b.classList.contains('wait')),
        false,
      );
    } finally {
      await app?.close();
      await rm(profile, { recursive: true, force: true, maxRetries: 5 });
    }
  },
);

test(
  'A still Program view stops drawing once the target glow rests, and the first plan compiles no shaders',
  { timeout: 90_000 },
  async () => {
    const profile = await mkdtemp(join(tmpdir(), 'wire-bender-pidle-'));
    let app;
    try {
      app = await launch(profile);
      const page = await app.firstWindow();
      page.setDefaultTimeout(30_000);
      await page.waitForFunction(() => Boolean(window.WB && window.WBProgram));
      // count shader links in Program's view from here on (its 3D view warms up while the app is idle)
      await page.evaluate(() => {
        window.__links = 0;
        for (const C of [window.WebGL2RenderingContext, window.WebGLRenderingContext]) {
          const link = C.prototype.linkProgram;
          C.prototype.linkProgram = function (p) {
            if (this.canvas.closest('#pgl')) window.__links++;
            return link.call(this, p);
          };
        }
      });
      await page.waitForTimeout(8000);
      await page.evaluate(() => (window.__links = 0));
      await page.locator('[data-wsbtn="program"]').click();
      await page.waitForFunction(() => window.WBProgram.plan());
      await page.evaluate(
        () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
      );
      assert.equal(
        await page.evaluate(() => window.__links),
        0,
        'the first plan uses shaders compiled ahead',
      );

      // the glow sweeps twice (about 10 s), then the view draws nothing until it is used. On a slow
      // machine a late background result can still draw a frame after that, so look for a 1.5 s
      // stretch with no frame, for up to 25 s more
      await page.waitForTimeout(11_000);
      const draws = await page.evaluate(async () => {
        const gl = document.querySelector('#pgl canvas').getContext('webgl2');
        let n = 0;
        const clear = gl.clear.bind(gl);
        gl.clear = (...a) => {
          n++;
          return clear(...a);
        };
        const until = performance.now() + 25_000;
        for (;;) {
          const before = n;
          await new Promise((r) => setTimeout(r, 1500));
          if (n === before || performance.now() > until) return n - before;
        }
      });
      assert.equal(draws, 0, `a still Program view still drew ${draws} times in 1.5 s after 25 s`);

      // using the view wakes the glow again: count from before the drag, so a frame drawn at once counts too
      await page.evaluate(() => {
        const gl = document.querySelector('#pgl canvas').getContext('webgl2');
        window.__draws = 0;
        const clear = gl.clear.bind(gl);
        gl.clear = (...a) => {
          window.__draws++;
          return clear(...a);
        };
      });
      const box = await page.locator('#pgl canvas').boundingBox();
      await page.mouse.wheel(0, 0);
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width / 2 + 30, box.y + box.height / 2);
      await page.mouse.up();
      const after = await page
        .waitForFunction(() => window.__draws > 0, null, { timeout: 5000 })
        .then(() => page.evaluate(() => window.__draws))
        .catch(() => 0);
      assert.ok(after > 0, 'the view draws again after it is used');
    } finally {
      await app?.close();
      await rm(profile, { recursive: true, force: true, maxRetries: 5 });
    }
  },
);
