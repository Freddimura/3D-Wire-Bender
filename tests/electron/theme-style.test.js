/* global document, window, getComputedStyle */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdir, mkdtemp, readFile, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { launch, seedSettings } = require('./helpers');

function seedDismissedTour(profile) {
  return seedSettings(profile, { 'wirecam.firstRunTour': 'dismissed' });
}

function rectsOverlap(a, b) {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

async function resizeDesign(app, page, width, height) {
  const { bounds, content } = await app.evaluate(
    async ({ BrowserWindow }, { width, height }) => {
      const win = BrowserWindow.getAllWindows()[0];
      win.setSize(width, height);
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline) {
        const bounds = win.getBounds();
        // Fractional display scaling can round a requested dimension by one DIP.
        if (Math.abs(bounds.width - width) <= 1 && Math.abs(bounds.height - height) <= 1) {
          return { bounds, content: win.getContentBounds() };
        }
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error(
        `Window did not reach ${width}×${height}: ${JSON.stringify(win.getBounds())}`,
      );
    },
    { width, height },
  );
  await page.waitForFunction(({ width, height }) => {
    const canvas = document.querySelector('#gl canvas');
    const ratio = Math.min(window.devicePixelRatio, 2);
    return (
      Math.abs(window.innerWidth - width) <= 1 &&
      Math.abs(window.innerHeight - height) <= 1 &&
      canvas?.clientWidth > 0 &&
      canvas.width === Math.floor(canvas.clientWidth * ratio) &&
      canvas.height === Math.floor(canvas.clientHeight * ratio)
    );
  }, content);
  await page.evaluate(
    () =>
      new Promise((resolve) =>
        window.requestAnimationFrame(() => window.requestAnimationFrame(resolve)),
      ),
  );
  return bounds;
}

test(
  'Undo reuses the last machine check and clears only the canceled check from the busy bar',
  { timeout: 60_000 },
  async () => {
    const profile = await mkdtemp(join(tmpdir(), 'wire-bender-check-undo-'));
    let app;
    try {
      await seedDismissedTour(profile);
      app = await launch(profile);
      const page = await app.firstWindow();
      await page.waitForFunction(() => Boolean(window.WB && window.WBProgram));
      await page.evaluate(() => {
        const inspect = window.WBProgram.inspect;
        const fixture = { held: [], calls: 0 };
        window.checkUndoTest = fixture;
        window.WBProgram.inspect = (...args) => {
          fixture.calls++;
          if (args[0].pts[2]?.y !== 45) return inspect(...args);
          const job = { cancellations: 0 };
          const pending = new Promise((resolve) => {
            job.finish = resolve;
          });
          pending.cancel = () => {
            job.cancellations++;
          };
          fixture.held.push(job);
          return pending;
        };
        window.WB.setPts([
          { x: 0, y: 0, z: 0 },
          { x: 60, y: 0, z: 0 },
          { x: 60, y: 40, z: 0 },
        ]);
      });
      const cleared = page.locator('#dMach:is(.ok, .warn)');
      await page.waitForFunction(() => {
        const check = window.WB.insDbg();
        return check.sig && !check.job;
      });
      await cleared.waitFor();
      const outcomeText = () =>
        cleared.evaluate((el) =>
          el.firstChild.textContent.replace(/ · finding safe ranges.*$/, ''),
        );
      const cachedText = await outcomeText();
      await page.evaluate(() => {
        window.WBBusy.set('test-other-job', 0.4);
        window.WB.setPts([
          { x: 0, y: 0, z: 0 },
          { x: 60, y: 0, z: 0 },
          { x: 60, y: 45, z: 0 },
        ]);
      });
      await page.waitForFunction(
        () => window.checkUndoTest.held.length === 1 && window.WBBusy.keys().includes('check'),
      );
      const calls = await page.evaluate(() => window.checkUndoTest.calls);
      await page.locator('#bUndo').click();
      await cleared.waitFor();
      assert.equal(await outcomeText(), cachedText);
      assert.deepEqual(
        await page.evaluate(() => ({
          busy: window.WBBusy.keys().filter((key) => key === 'check' || key === 'test-other-job'),
          cancels: window.checkUndoTest.held[0].cancellations,
          calls: window.checkUndoTest.calls,
        })),
        { busy: ['test-other-job'], cancels: 1, calls },
      );
      await page.locator('#bRedo').click();
      await page.waitForFunction(() => window.checkUndoTest.held.length === 2);
      await page.evaluate(async () => {
        window.checkUndoTest.held[0].finish({ errors: ['Stale machine result'], coll: false });
        await new Promise((resolve) => window.requestAnimationFrame(resolve));
      });
      assert.ok(await page.evaluate(() => window.WBBusy.keys().includes('check')));
      assert.ok(await page.locator('#dMach.run').isVisible());
    } finally {
      if (app) await app.close();
      await rm(profile, { recursive: true, force: true, maxRetries: 5 });
    }
  },
);

test(
  'Where next animates its real inner sectors and restores the calculated overlay',
  { timeout: 60_000 },
  async () => {
    const profile = await mkdtemp(join(tmpdir(), 'wire-bender-where-next-'));
    let app;
    try {
      await seedDismissedTour(profile);
      app = await launch(profile);
      const page = await app.firstWindow();
      await page.waitForFunction(() => Boolean(window.WB && window.WBProgram));
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await page.evaluate(() => {
        const fixture = {
          held: [],
          gate: true,
          time: 1000,
          now: window.performance.now,
          group: null,
        };
        window.reachTest = fixture;
        const schedule = window.setTimeout;
        window.setTimeout = (callback, delay, ...args) =>
          schedule(callback, delay === 900 ? 3000 : delay, ...args);
        const add = window.THREE.Object3D.prototype.add;
        window.THREE.Object3D.prototype.add = function (...objects) {
          const group = objects.find((object) => object.name === 'Where next');
          if (group) {
            fixture.group = group;
            window.THREE.Object3D.prototype.add = add;
          }
          return add.apply(this, objects);
        };
        const check = window.WBProgram.check;
        window.WBProgram.check = (...args) => {
          if (!fixture.gate || args[2]?.quick || args[0].pts.length !== 4) return check(...args);
          let release;
          const pending = new Promise((resolve) => {
            release = (real) => resolve(real ? check(...args) : { coll: false, errors: [] });
          });
          release.cancellations = 0;
          pending.cancel = () => {
            release.cancellations++;
          };
          fixture.held.push(release);
          return pending;
        };
        fixture.snapshot = () =>
          fixture.group.children.map((mesh) => ({
            id: mesh.id,
            geometry: mesh.geometry.id,
            vertices: [...mesh.geometry.attributes.position.array],
            color: mesh.material.color.getHex(),
            opacity: mesh.material.opacity,
            scale: mesh.scale.x,
            position: mesh.position.toArray().map((value) => value || 0),
          }));
        window.WB.setPts([
          { x: 0, y: 0, z: 0 },
          { x: 60, y: 0, z: 0 },
          { x: 60, y: 40, z: 0 },
        ]);
      });
      const legend = page.locator('.reachleg');
      const evidence = process.env.WB_REACH_EVIDENCE;
      if (evidence) await mkdir(evidence, { recursive: true });
      const capture = async (name) => {
        if (evidence) await page.locator('#vp').screenshot({ path: join(evidence, name + '.png') });
      };
      if (evidence) {
        const { x, y, width, height } = await page.locator('#gl canvas').boundingBox();
        await page.mouse.move(x + width / 2, y + height / 2);
        await page.mouse.wheel(0, 900);
        await page.evaluate(async () => {
          for (let frame = 0; frame < 60; frame++)
            await new Promise((resolve) => window.requestAnimationFrame(resolve));
        });
      }
      const start = await page.evaluate(() => {
        window.reachTest.time = window.performance.now();
        window.performance.now = () => window.reachTest.time;
        return window.reachTest.time;
      });
      await page.locator('#ptab td.ix').nth(1).click();
      await page.locator('#mDraw').click();
      await page.keyboard.press('Shift+Digit1');
      const canvas = await page.locator('#gl canvas').boundingBox();
      // Drawing over the canvas must not keep pushing the base check back.
      for (let frame = 0; frame < 50; frame++) {
        await page.mouse.move(canvas.x + canvas.width / 2 + frame, canvas.y + canvas.height / 3);
        await page.waitForTimeout(70);
      }
      assert.ok(
        await page.evaluate(() => window.reachTest.held.length > 0),
        'candidate checks should start while the pointer is still moving',
      );
      await legend.getByText('Where next').waitFor();
      await page.waitForFunction(
        () => window.reachTest.group?.children.length && window.reachTest.held.length,
      );
      assert.match(await legend.innerText(), /simulating/);
      const setTime = (time) =>
        page.evaluate(async (time) => {
          window.reachTest.time = time;
          await new Promise((resolve) =>
            window.requestAnimationFrame(() => window.requestAnimationFrame(resolve)),
          );
          return window.reachTest.snapshot();
        }, time);
      const inner = await setTime(start);
      assert.ok(inner.length >= 15);
      assert.ok(inner.every(({ color, scale }) => color === 0x808080 && scale === 1));
      for (let i = 0; i < inner.length; i++) {
        const phase = await setTime(start + 70 + i * 140);
        assert.deepEqual(
          phase.filter(({ scale }) => scale > 1).map(({ id }) => id),
          [inner[i].id],
        );
        assert.ok(phase.every(({ color }) => color === 0x808080));
        await capture('pending-' + i);
      }
      await page.emulateMedia({ reducedMotion: 'reduce' });
      assert.deepEqual(await setTime(start + 70), inner);
      await page.evaluate(() => {
        const fixture = window.reachTest;
        window.performance.now = fixture.now;
        fixture.gate = false;
        for (const release of fixture.held.splice(0)) release(true);
      });
      await page.waitForFunction(() =>
        document.querySelector('.reachleg').textContent.includes('green:'),
      );
      const settled = await page.evaluate(() => window.reachTest.snapshot());
      assert.equal(settled.length, inner.length * 3);
      const geometry = (items) =>
        items.map(({ id, geometry, vertices, scale, position }) => ({
          id,
          geometry,
          vertices,
          scale,
          position,
        }));
      assert.deepEqual(geometry(settled.slice(0, inner.length)), geometry(inner));
      assert.ok(settled.some(({ opacity }) => opacity === 0.32));
      assert.ok(settled.some(({ opacity }) => opacity === 0.3));
      await capture('settled');

      await page.evaluate(() => {
        window.reachTest.gate = true;
      });
      await page.keyboard.press('Shift+Digit2');
      await page.waitForFunction(() => window.reachTest.held.length > 0);
      const oldPlane = await page.evaluate(() => {
        window.reachTest.stale = window.reachTest.held.splice(0);
        return window.reachTest.snapshot();
      });
      await page.keyboard.press('Shift+Digit3');
      await page.waitForFunction(() => window.reachTest.held.length > 0);
      const cancellations = await page.evaluate(() =>
        window.reachTest.stale.map((job) => job.cancellations),
      );
      assert.ok(cancellations.length > 0 && cancellations.every((count) => count === 1));
      const replacement = await page.evaluate(() => window.reachTest.snapshot());
      assert.ok(replacement.length >= 15);
      assert.ok(replacement.every(({ color }) => color === 0x808080));
      assert.notDeepEqual(replacement[0].vertices, oldPlane[0].vertices);
      const afterStale = await page.evaluate(async () => {
        const fixture = window.reachTest;
        for (const release of fixture.stale) release(false);
        await new Promise((resolve) => window.requestAnimationFrame(resolve));
        return { sectors: fixture.snapshot(), pending: fixture.held.length };
      });
      assert.deepEqual(afterStale.sectors, replacement);
      assert.ok(afterStale.pending > 0);
      assert.match(await legend.innerText(), /simulating/);
      await page.locator('#mSel').click();
      await legend.waitFor({ state: 'hidden' });
      await page.evaluate(async () => {
        for (const release of window.reachTest.held.splice(0)) release(false);
        await new Promise((resolve) => window.requestAnimationFrame(resolve));
      });
      assert.deepEqual(await page.evaluate(() => window.reachTest.snapshot()), []);
    } finally {
      if (app) await app.close();
      await rm(profile, { recursive: true, force: true });
    }
  },
);

test(
  'Bend radius editor keeps both modes usable at desktop and compact sizes',
  { timeout: 60_000 },
  async () => {
    const profile = await mkdtemp(join(tmpdir(), 'wb-radius-'));
    let app;
    try {
      await seedDismissedTour(profile);
      app = await launch(profile);
      const page = await app.firstWindow();
      await page.locator('#fbb').waitFor();
      // #fbb is in the page markup, so it can be there before design.js has set up window.WB
      await page.waitForFunction(() => window.WB && window.WB.setPts);
      await page.evaluate(() => {
        window.WB.setPts([
          { x: 0, y: 0, z: 0, r: 2.5 },
          { x: 60, y: 0, z: 0, r: 2.5 },
          { x: 60, y: 12, z: 0, r: 2.5 },
        ]);
      });
      const dialog = page.locator('#cmd');
      const details = dialog.locator('.beinfo');
      const footer = dialog.locator('.fcfoot');
      const evidence = process.env.WB_DESIGN_EVIDENCE;
      if (evidence) await mkdir(evidence, { recursive: true });

      const canvas = page.locator('#vp');
      const assertFooterInCanvas = async () => {
        // the dialog is kept in view by a ResizeObserver, which runs a frame after the content changes
        await page
          .waitForFunction(
            () => {
              const f = document.querySelector('#cmd .fcfoot')?.getBoundingClientRect(),
                v = document.querySelector('#vp')?.getBoundingClientRect();
              return f && v && f.bottom <= v.bottom + 1;
            },
            null,
            { timeout: 2000 },
          )
          .catch(() => {});
        const bounds = await footer.boundingBox();
        const viewport = await canvas.boundingBox();
        assert.ok(
          bounds.y + bounds.height <= viewport.y + viewport.height + 1,
          'radius footer is in view',
        );
        assert.ok(
          bounds.x >= viewport.x - 1 && bounds.x + bounds.width <= viewport.x + viewport.width + 1,
          'radius footer fits across the canvas',
        );
      };

      await resizeDesign(app, page, 1440, 900);
      await page.locator('#fbbS [data-bb]').first().dblclick();
      const title = await dialog.locator('.fch').boundingBox();
      await page.mouse.move(title.x + 30, title.y + title.height / 2);
      await page.mouse.down();
      await page.mouse.move(title.x + 480, title.y + title.height / 2 + 450);
      await page.mouse.up();
      assert.ok((await dialog.boundingBox()).y > title.y + 150, 'title drag moves the dialog down');
      await resizeDesign(app, page, 900, 600);
      await assertFooterInCanvas();
      if (evidence)
        await canvas.screenshot({ path: join(evidence, 'radius-drag-resize-machine.png') });
      await dialog.locator('[data-bem="big"]').click();
      await assertFooterInCanvas();
      if (evidence)
        await canvas.screenshot({ path: join(evidence, 'radius-drag-resize-larger.png') });
      await dialog.locator('#cmdCancel').click();
      await dialog.waitFor({ state: 'hidden' });

      for (const [width, height] of [
        [1440, 900],
        [900, 600],
      ]) {
        await resizeDesign(app, page, width, height);
        for (const theme of ['light', 'dark']) {
          if ((await page.locator('html').getAttribute('data-theme')) !== theme) {
            await page.locator('#bTheme').click();
          }
          await page.locator('#fbbS [data-bb]').first().dblclick();
          await dialog.locator('[data-bem="std"]').click();
          assert.match(await details.textContent(), /Bent in one stroke/);
          assert.equal(await dialog.locator('#beR').count(), 0);
          if (width === 900) {
            const body = await dialog.locator('#cmdB').boundingBox();
            const box = await details.boundingBox();
            assert.ok(
              box.y + box.height <= body.y + body.height + 1,
              'machine radius details fit in compact view',
            );
          }
          if (evidence) {
            await dialog.locator('#cmdB').evaluate((el) => {
              el.scrollTop = 0;
            });
            await page
              .locator('#vp')
              .screenshot({ path: join(evidence, `radius-machine-${width}-${theme}.png`) });
          }

          await dialog.locator('[data-bem="big"]').click();
          assert.equal(
            await dialog.locator('[data-bem="big"]').getAttribute('aria-checked'),
            'true',
          );
          await dialog.locator('[data-ber="8"]').click();
          assert.equal(Number(await dialog.locator('#beR').inputValue()), 8);
          assert.match(await details.textContent(), /steps/);
          assert.match(await details.locator('.warn').textContent(), /shorter than the minimum/);
          const boxStyle = await details.evaluate((el) => {
            const s = getComputedStyle(el);
            return [
              s.borderTopStyle,
              s.borderRightStyle,
              s.borderBottomStyle,
              s.borderLeftStyle,
              s.paddingTop,
            ];
          });
          assert.deepEqual(boxStyle, ['solid', 'solid', 'solid', 'solid', '8px']);
          await assertFooterInCanvas();
          await details.scrollIntoViewIfNeeded();
          assert.ok(await details.isVisible());
          if (evidence) {
            if (width === 900) {
              await page
                .locator('#vp')
                .screenshot({ path: join(evidence, `radius-details-${width}-${theme}.png`) });
            }
            await dialog.locator('#cmdB').evaluate((el) => {
              el.scrollTop = 0;
            });
            await page
              .locator('#vp')
              .screenshot({ path: join(evidence, `radius-larger-${width}-${theme}.png`) });
          }
          await dialog.locator('#cmdOK').click();
          await dialog.waitFor({ state: 'hidden' });
          assert.equal(await page.evaluate(() => window.WB.part().pts[1].r), 8);
        }
      }
    } finally {
      if (app) await app.close();
      await rm(profile, { recursive: true, force: true });
    }
  },
);

test(
  'Design 3D readouts stay within the canvas and clear of the bottom toolbars',
  { timeout: 60_000 },
  async () => {
    const profile = await mkdtemp(join(tmpdir(), 'wire-bender-readouts-'));
    let app;
    try {
      await seedDismissedTour(profile);
      app = await launch(profile);
      const page = await app.firstWindow();
      await page.waitForFunction(() => Boolean(window.WB));
      const evidence = join(__dirname, '../../test-results/design-readouts/live-resize');
      await mkdir(evidence, { recursive: true });

      for (const [width, height] of [
        [1200, 800],
        [900, 600],
      ]) {
        const bounds = await resizeDesign(app, page, width, height);
        const size = `${bounds.width}x${bounds.height}`;
        if (width === 1200) {
          await page.evaluate(() => {
            window.WB.setPts([
              { x: 0, y: 0, z: 0 },
              { x: 60, y: 0, z: 0 },
              { x: 60, y: 40, z: 0 },
            ]);
          });
          const { x, y, width: w, height: h } = await page.locator('#gl canvas').boundingBox();
          const pan = async (delta) => {
            await page.mouse.move(x + w * 0.53, y + h * 0.29);
            await page.mouse.down({ button: 'right' });
            await page.mouse.move(x + w * 0.53, y + h * (0.29 + delta), { steps: 8 });
            await page.mouse.up({ button: 'right' });
            await page.mouse.move(x + 12, y + 12);
            // Wait for the projected bend to stop moving as OrbitControls damps the pan.
            await page.waitForFunction(async () => {
              const start = window.WB.ptXY(1);
              for (let frame = 0; frame < 3; frame++) {
                await new Promise((resolve) => window.requestAnimationFrame(resolve));
                const next = window.WB.ptXY(1);
                if (!start || !next || Math.hypot(next.x - start.x, next.y - start.y) >= 0.25)
                  return false;
              }
              return true;
            });
          };
          // Bring the bend clear of the toolbar so it can be picked with the Measure tool.
          await pan(-0.08);
          const pickPoint = async (point) => {
            const target = await page.waitForFunction((i) => {
              const p = window.WB.ptXY(i);
              return p && document.elementFromPoint(p.x, p.y)?.matches('#gl canvas') && p;
            }, point);
            const { x, y } = await target.jsonValue();
            await page.mouse.click(x, y);
          };
          await pickPoint(1);
          assert.equal(await page.evaluate(() => window.WB.sel().sel), 1);
          const angle = page.locator('#labels [data-edit="A:1"]');
          await angle.hover();
          // Design rebuilds every label when the view settles; a label replaced during a one-shot read is
          // detached and has no style. Wait for the label that is under the pointer now.
          await page.waitForFunction(() => {
            const el = document.querySelector('#labels [data-edit="A:1"]');
            return el && /inset/.test(getComputedStyle(el).boxShadow);
          });
          await angle.click();
          assert.equal(await page.evaluate(() => document.activeElement.id), 'edIn');
          await page.keyboard.press('Escape');
          await page.mouse.click(x + w * 0.3, y + h * 0.2);
          await page.keyboard.press('m');
          await page.locator('#msBar').waitFor({ state: 'visible' });
          const measureAngle = page.locator('#msKind [data-mk="ang"]');
          await measureAngle.press('Enter');
          await page.locator('#msKind [data-mk="ang"][aria-pressed="true"]').waitFor();
          for (const point of [0, 1, 2]) {
            await pickPoint(point);
            if (point < 2)
              await page
                .locator('#hud')
                .filter({ hasText: `${point + 1} picked` })
                .waitFor();
          }
          await page.locator('#labels .lbl.ms').filter({ hasText: /^90°$/ }).waitFor();
          await page.keyboard.press('m');
          await page.evaluate(() => window.WB.pick(-1));
          // Move the readouts toward the bottom toolbars, then keep this scene for the next resize.
          await pan(0.19);
        }

        for (const theme of ['light', 'dark']) {
          if ((await page.locator('html').getAttribute('data-theme')) !== theme) {
            await page.locator('#bTheme').click();
          }
          await page.waitForFunction(
            (name) => document.documentElement.dataset.theme === name,
            theme,
          );
          // Design rebuilds the labels when the theme changes, and a new label stays hidden until the next frame
          // places it: read the layout once the four labels are placed again (or give up after 5 s and report).
          const readLayout = () =>
            page.evaluate(() => {
              const rect = (el) => el.getBoundingClientRect().toJSON();
              return {
                canvas: rect(document.querySelector('#gl canvas')),
                toolbars: ['#vp .fnav', '#fbb'].map((selector) =>
                  rect(document.querySelector(selector)),
                ),
                labels: [...document.querySelectorAll('#labels [data-edit], #labels .lbl.ms')]
                  .filter((el) => el.checkVisibility({ visibilityProperty: true }))
                  .map((el) => ({ id: el.dataset.edit || el.textContent.trim(), rect: rect(el) })),
              };
            });
          let layout = await readLayout();
          for (const until = Date.now() + 5000; layout.labels.length < 4 && Date.now() < until;) {
            await page.waitForTimeout(50);
            layout = await readLayout();
          }
          assert.deepEqual(
            layout.labels.map(({ id }) => id).sort(),
            ['90°', 'A:1', 'L:1', 'L:2'],
            `${size} ${theme} must show the measurement, both lengths and the bend angle`,
          );
          for (const { id, rect } of layout.labels) {
            const info = `${size} ${theme} ${id}`;
            assert.ok(
              rect.left >= layout.canvas.left &&
                rect.right <= layout.canvas.right &&
                rect.top >= layout.canvas.top &&
                rect.bottom <= layout.canvas.bottom,
              `${info} must fit inside the canvas`,
            );
            assert.ok(
              layout.toolbars.every((toolbar) => !rectsOverlap(rect, toolbar)),
              `${info} overlaps a bottom toolbar`,
            );
          }
          await page.locator('#vp').screenshot({ path: join(evidence, `${size}-${theme}.png`) });
          const snap = page.locator('#snap');
          const normal = await snap.boundingBox();
          assert.equal(await snap.evaluate((el) => getComputedStyle(el).boxShadow), 'none');
          await snap.hover();
          assert.deepEqual(await snap.boundingBox(), normal);
          assert.match(
            await snap.evaluate((el) => getComputedStyle(el).boxShadow),
            /0px 0px 0px 2px inset/,
          );
          await page
            .locator('#vp')
            .screenshot({ path: join(evidence, `${size}-${theme}-dropdown-hover.png`) });
          await page.mouse.move(10, 10);
        }
      }
    } finally {
      if (app) await app.close();
      await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  },
);

function rgbContrast(rgbFg, rgbBg) {
  const parse = (s) => s.match(/\d+/g).slice(0, 3).map(Number);
  const lum = (rgb) => {
    const [r, g, b] = parse(rgb).map((v) => {
      const c = v / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const l1 = lum(rgbFg);
  const l2 = lum(rgbBg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

const FORBIDDEN_PLUM = [/100,\s*43,\s*143/, /182,\s*138,\s*217/];

function assertNoPlum(label, value) {
  const s = String(value || '');
  for (const re of FORBIDDEN_PLUM) {
    assert.equal(re.test(s), false, `${label} must not contain Studio Plum purple: ${s}`);
  }
}

test(
  'Visual Style Rules v1.2: Monochrome chrome, shared purple wire, borderless 3D labels, safety-yellow warning triangle/popover, layout clearances, persistence, and clean rendering',
  { timeout: 120_000 },
  async () => {
    const profile = await mkdtemp(join(tmpdir(), 'wire-bender-theme-'));
    let app;
    try {
      await seedDismissedTour(profile);
      app = await launch(profile);
      let page = await app.firstWindow({ timeout: 20_000 });
      page.setDefaultTimeout(15_000);
      await app.evaluate(({ BrowserWindow }) => {
        BrowserWindow.getAllWindows()[0].setSize(1440, 900);
      });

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

      // read settled styles: buttons fade into their pressed state, which the faster start can catch halfway
      await page.waitForFunction(() =>
        document.getAnimations().every((a) => a.effect?.getTiming().iterations === Infinity),
      );
      // 1. Fresh profile defaults to Light Mode with exact Style Rules v1.2 tokens & shared purple wire
      const lightCheck = await page.evaluate(() => {
        const root = document.documentElement;
        const rs = getComputedStyle(root);
        const get = (k) => rs.getPropertyValue(k).trim().toUpperCase();
        const bs = getComputedStyle(document.body);
        const save = getComputedStyle(document.getElementById('bSave'));
        const nextBtn = document.getElementById('bNext');
        const nextStyle = getComputedStyle(nextBtn);
        const nextKStyle = getComputedStyle(document.getElementById('bNextK'));
        const stepOn = document.querySelector('nav.steps [data-wsbtn="design"]');
        const stepStyle = getComputedStyle(stepOn);
        const stepSlStyle = getComputedStyle(stepOn.querySelector('.sl'));
        const inspBtn = document.getElementById('rInsp');
        const inspStyle = getComputedStyle(inspBtn);
        const gridBtn = document.getElementById('nGrid');
        const gridStyle = getComputedStyle(gridBtn);
        const pname = getComputedStyle(document.getElementById('pname'));
        const dropCard = getComputedStyle(document.querySelector('#fileDropOverlay .fdrop-card'));
        const tourCard = getComputedStyle(document.getElementById('firstRunTourCard'));
        const tourRing = getComputedStyle(document.getElementById('firstRunTourRing'));
        return {
          theme: root.dataset.theme,
          pressed: document.getElementById('bTheme').getAttribute('aria-pressed'),
          tokens: {
            bg: get('--bg'),
            ink: get('--ink'),
            muted: get('--muted'),
            rule: get('--rule'),
            danger: get('--danger'),
            err: get('--err'),
            viewportBg: get('--viewport-bg'),
            viewportGridMinor: get('--viewport-grid-minor'),
            viewportGridMajor: get('--viewport-grid-major'),
            wireDesign: get('--wire-design'),
            wireProgram: get('--wire-program'),
            collision: get('--collision'),
            warnBg: get('--warn-bg'),
            warnIcon: get('--warn-icon'),
            warnInk: get('--warn-ink'),
          },
          designScene: window.WB.sceneColors(),
          hasChecksTab: Boolean(document.querySelector('.dside [data-tab="check"]')),
          hasChecksPane: Boolean(document.getElementById('p-check')),
          dTabsHidden: Boolean(document.getElementById('dTabs').hidden),
          dWarnHidden: Boolean(document.getElementById('dWarn').hidden),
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
          nextBtn: {
            bg: nextStyle.backgroundColor,
            color: nextStyle.color,
            borderColor: nextStyle.borderTopColor,
            kColor: nextKStyle.color,
            radius: nextStyle.borderRadius,
          },
          stepOn: {
            ariaCurrent: stepOn.getAttribute('aria-current'),
            color: stepStyle.color,
            shadow: stepStyle.boxShadow,
            mark: (() => {
              // v1.3: the active-step underline is a gliding marker (feel.js) when present
              const m = document.querySelector('nav.steps .stepmark');
              if (!m || m.hidden) return null;
              const a = m.getBoundingClientRect(),
                b = stepOn.getBoundingClientRect();
              return {
                bg: getComputedStyle(m).backgroundColor,
                h: Math.round(a.height),
                under:
                  Math.abs(a.left - b.left) < 1.5 &&
                  Math.abs(a.width - b.width) < 1.5 &&
                  Math.abs(a.bottom - b.bottom) < 1.5,
              };
            })(),
            slWeight: stepSlStyle.fontWeight,
            slColor: stepSlStyle.color,
          },
          inspBtn: {
            ariaPressed: inspBtn.getAttribute('aria-pressed'),
            color: inspStyle.color,
            borderColor: inspStyle.borderTopColor,
            weight: inspStyle.fontWeight,
            shadow: inspStyle.boxShadow,
          },
          gridBtn: {
            ariaPressed: gridBtn.getAttribute('aria-pressed'),
            color: gridStyle.color,
            borderColor: gridStyle.borderTopColor,
            shadow: gridStyle.boxShadow,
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
        bg: '#F1ECE1',
        ink: '#000000',
        muted: '#3F3A32',
        rule: '#6E6658',
        danger: '#A1180F',
        err: '#A1180F',
        viewportBg: '#FBF7EC',
        viewportGridMinor: '#E6DEC8',
        viewportGridMajor: '#CBBFA3',
        wireDesign: '#6B2FA0',
        wireProgram: '#6B2FA0',
        collision: '#C92A2A',
        warnBg: '#FFCC00',
        warnIcon: '#000000',
        warnInk: '#664600',
      });
      assert.deepEqual(lightCheck.designScene, {
        bg: '#FBF7EC',
        gridMinor: '#E6DEC8',
        gridMajor: '#CBBFA3',
        wire: '#6B2FA0',
        marker: '#FFCC00',
      });
      assert.equal(
        lightCheck.hasChecksTab,
        false,
        'Design right Inspector must not have a Checks tab',
      );
      assert.equal(
        lightCheck.hasChecksPane,
        false,
        'Design right Inspector must not have #p-check pane',
      );
      assert.equal(
        lightCheck.dTabsHidden,
        true,
        'redundant Design Inspector tab bar should stay hidden on Shape',
      );
      assert.equal(
        lightCheck.dWarnHidden,
        true,
        'warning triangle must stay hidden when Design issue count is 0',
      );
      assert.equal(lightCheck.bodyBg, 'rgb(241, 236, 225)');
      assert.equal(lightCheck.bodyInk, 'rgb(0, 0, 0)');
      assert.equal(lightCheck.saveBtn.bg, 'rgb(0, 0, 0)');
      assert.equal(lightCheck.saveBtn.color, 'rgb(241, 236, 225)');
      assert.equal(lightCheck.saveBtn.borderRadius, '0px');
      assert.equal(lightCheck.saveBtn.borderTopStyle, 'solid');
      assert.equal(lightCheck.saveBtn.borderTopColor, 'rgb(0, 0, 0)');
      assert.ok(
        lightCheck.saveBtn.borderTopWidth > 0 && lightCheck.saveBtn.borderTopWidth <= 1.5,
        `expected 1px hairline border (scaled by DPR), got ${lightCheck.saveBtn.borderTopWidth}`,
      );
      assert.equal(lightCheck.saveBtn.boxShadow, 'none');

      // Monochrome NEXT, step tab, and toolbar toggles (zero Studio Plum)
      assert.equal(lightCheck.nextBtn.bg, 'rgba(0, 0, 0, 0)');
      assert.equal(lightCheck.nextBtn.radius, '0px');
      assertNoPlum('NEXT border', lightCheck.nextBtn.borderColor);
      assertNoPlum('NEXT kicker', lightCheck.nextBtn.kColor);
      assert.equal(lightCheck.stepOn.ariaCurrent, 'page');
      assert.equal(lightCheck.stepOn.color, 'rgb(0, 0, 0)');
      assert.equal(lightCheck.stepOn.slColor, 'rgb(0, 0, 0)');
      assert.equal(lightCheck.stepOn.slWeight, '600');
      if (lightCheck.stepOn.mark) {
        assert.deepEqual(lightCheck.stepOn.mark, { bg: 'rgb(0, 0, 0)', h: 3, under: true });
      } else assert.match(lightCheck.stepOn.shadow, /inset/i);
      assertNoPlum('step tab shadow', lightCheck.stepOn.shadow);
      assert.equal(lightCheck.inspBtn.ariaPressed, 'true');
      assert.equal(lightCheck.inspBtn.color, 'rgb(0, 0, 0)');
      assert.equal(lightCheck.inspBtn.borderColor, 'rgb(0, 0, 0)');
      assert.equal(lightCheck.inspBtn.weight, '600');
      assert.match(lightCheck.inspBtn.shadow, /inset/i);
      assertNoPlum('Inspector toggle shadow', lightCheck.inspBtn.shadow);
      assert.equal(lightCheck.gridBtn.ariaPressed, 'true');
      assert.equal(lightCheck.gridBtn.borderColor, 'rgb(0, 0, 0)');
      assertNoPlum('Grid toggle shadow', lightCheck.gridBtn.shadow);
      assert.deepEqual(lightCheck.radii, {
        pname: '0px',
        dropCard: '0px',
        tourCard: '0px',
        tourRing: '0px',
      });

      // Clicking ribbon Checks when 0 issues exist keeps the warning triangle hidden
      await page.locator('#rChk').click();
      assert.equal(
        await page.evaluate(() => document.getElementById('dWarn').hidden),
        true,
        'warning triangle must remain hidden after clicking Checks with 0 issues',
      );

      // 2. Resting vs hovered button applies 3px inward border (inset 2px box-shadow) with zero layout shift
      const saveBtn = page.locator('#bSave');
      await page.mouse.move(10, 10);
      const restBox = await saveBtn.boundingBox();
      const restShadow = await saveBtn.evaluate((el) => getComputedStyle(el).boxShadow);
      await saveBtn.hover();
      const hoverBox = await saveBtn.boundingBox();
      const hoverShadow = await saveBtn.evaluate((el) => getComputedStyle(el).boxShadow);
      await page.mouse.move(10, 10);
      assert.equal(restShadow, 'none');
      assert.match(
        hoverShadow,
        /inset/i,
        `expected inset hover border box-shadow, got: ${hoverShadow}`,
      );
      assertNoPlum('Save hover shadow', hoverShadow);
      assert.ok(
        Math.abs(restBox.width - hoverBox.width) < 0.1 &&
          Math.abs(restBox.height - hoverBox.height) < 0.1,
        `button hover caused layout shift: rest=${JSON.stringify(restBox)} hover=${JSON.stringify(hoverBox)}`,
      );

      // Keyboard :focus-visible outline is monochrome 2px solid --ink with 2px offset
      await page.locator('#bSave').focus();
      await page.keyboard.press('Tab');
      const focusInfo = await page.evaluate(() => {
        const el = document.activeElement;
        const s = getComputedStyle(el);
        return {
          id: el.id,
          matchesFocusVisible: el.matches(':focus-visible'),
          outlineStyle: s.outlineStyle,
          outlineWidth: s.outlineWidth,
          outlineOffset: s.outlineOffset,
          outlineColor: s.outlineColor,
        };
      });
      assert.equal(
        focusInfo.matchesFocusVisible,
        true,
        'Tab navigation must trigger :focus-visible',
      );
      assert.equal(focusInfo.outlineStyle, 'solid');
      assert.equal(focusInfo.outlineWidth, '2px');
      assert.equal(focusInfo.outlineOffset, '2px');
      assert.equal(focusInfo.outlineColor, 'rgb(0, 0, 0)');
      assertNoPlum('focus-visible outline', focusInfo.outlineColor);

      // 3. Single-row Design top header at 1440x900 and 1280x800
      for (const [w, h] of [
        [1440, 900],
        [1280, 800],
      ]) {
        await resizeDesign(app, page, w, h);
        const headerRow = await page.evaluate(() => {
          const top = document.querySelector('header.top').getBoundingClientRect();
          const ids = ['[data-wsbtn="design"]', '#bSave', '#bTheme', '#bSet', '#bHelp'];
          const rects = ids.map((s) => {
            const r = document.querySelector(s).getBoundingClientRect();
            return { s, top: r.top, bottom: r.bottom, mid: (r.top + r.bottom) / 2, right: r.right };
          });
          return { headerHeight: top.height, viewportW: window.innerWidth, rects };
        });
        const baseMid = headerRow.rects[0].mid;
        for (const r of headerRow.rects) {
          assert.ok(
            Math.abs(r.mid - baseMid) <= 4,
            `at ${w}x${h}, ${r.s} wrapped onto another row (mid=${r.mid}, baseMid=${baseMid})`,
          );
          assert.ok(
            r.right <= headerRow.viewportW + 1,
            `at ${w}x${h}, ${r.s} overflowed viewport right (${r.right} > ${headerRow.viewportW})`,
          );
        }
        assert.ok(
          headerRow.headerHeight <= 62,
          `at ${w}x${h}, header too tall: ${headerRow.headerHeight}px`,
        );
      }
      await resizeDesign(app, page, 1440, 900);

      // 4. Design layout checks, inverted POINTS row / BENDS pill, and borderless 3D measurement & angle labels
      await page.locator('#ptab tr td.ix').nth(3).click();
      assert.equal(await page.locator('#vp .insbar, #vp .bstrip, #tStrip, #ibShow').count(), 0);
      const designLayout = await page.evaluate(() => {
        const fbb = document.getElementById('fbb');
        const tabHint = document.getElementById('tabHint');
        const pane = document.getElementById('p-shape');
        const dside = document.querySelector('.dside');
        const selRow = document.querySelector('#ptab tbody tr.sel');
        const selIx = selRow.querySelector('td.ix');
        const selRowStyle = getComputedStyle(selIx);
        const selPill = document.querySelector('#fbbS button.sel');
        const selPillStyle = getComputedStyle(selPill);
        const lbls = [...document.querySelectorAll('#labels .lbl.ed')]
          .filter((el) => getComputedStyle(el).display !== 'none')
          .map((el) => {
            const s = getComputedStyle(el);
            return {
              text: el.textContent.trim(),
              borderTopStyle: s.borderTopStyle,
              borderRadius: s.borderRadius,
              boxShadow: s.boxShadow,
              bg: s.backgroundColor,
              color: s.color,
              fontSize: s.fontSize,
              lineHeight: s.lineHeight,
              paddingTop: s.paddingTop,
              paddingLeft: s.paddingLeft,
            };
          });
        return {
          fbbRect: fbb.getBoundingClientRect().toJSON(),
          tabHintText: tabHint.textContent.trim(),
          tabHintRect: tabHint.getBoundingClientRect().toJSON(),
          paneRect: pane.getBoundingClientRect().toJSON(),
          dsideRect: dside.getBoundingClientRect().toJSON(),
          selRow: {
            ariaSelected: selRow.getAttribute('aria-selected'),
            bg: selRowStyle.backgroundColor,
            color: selRowStyle.color,
            shadow: selRowStyle.boxShadow,
          },
          selPill: {
            ariaPressed: selPill.getAttribute('aria-pressed'),
            bg: selPillStyle.backgroundColor,
            color: selPillStyle.color,
            weight: selPillStyle.fontWeight,
          },
          lbls,
        };
      });
      assert.match(designLayout.tabHintText, /bend radius at that point\./);
      assert.ok(
        designLayout.tabHintRect.bottom <= designLayout.paneRect.bottom + 1 &&
          designLayout.tabHintRect.bottom <= designLayout.dsideRect.bottom + 1,
        `#tabHint is clipped at bottom of Design inspector: hint=${JSON.stringify(designLayout.tabHintRect)} pane=${JSON.stringify(designLayout.paneRect)}`,
      );
      // Inverted selected POINTS row & BENDS pill
      assert.equal(designLayout.selRow.ariaSelected, 'true');
      assert.equal(designLayout.selRow.bg, 'rgb(0, 0, 0)');
      assert.equal(designLayout.selRow.color, 'rgb(241, 236, 225)');
      assert.match(designLayout.selRow.shadow, /inset/i);
      assert.equal(designLayout.selPill.ariaPressed, 'true');
      assert.equal(designLayout.selPill.bg, 'rgb(0, 0, 0)');
      assert.equal(designLayout.selPill.color, 'rgb(241, 236, 225)');
      assert.equal(designLayout.selPill.weight, '600');
      // Borderless 3D measurement & angle labels with opaque --viewport-bg (#FBF7EC) backing
      assert.ok(designLayout.lbls.length >= 2, 'expected visible 3D measurement/angle labels');
      for (const l of designLayout.lbls) {
        assert.equal(l.borderTopStyle, 'none', `3D label "${l.text}" must be borderless`);
        assert.equal(l.borderRadius, '0px', `3D label "${l.text}" must have square corners`);
        assert.equal(l.boxShadow, 'none', `3D label "${l.text}" must have no shadow`);
        assert.equal(l.bg, 'rgba(0, 0, 0, 0)', `3D label "${l.text}" must be transparent`);
        assert.equal(l.color, 'rgb(0, 0, 0)', `3D label "${l.text}" must use --ink`);
        assert.equal(l.fontSize, '12px');
        assert.equal(l.lineHeight, '16px');
        assert.equal(l.paddingTop, '2px');
        assert.equal(l.paddingLeft, '4px');
      }

      // 4b. Bigger safety-yellow Design 3D warning triangle (64x64 hit target, 56x56 SVG) & popover lifecycle
      // R 1 at point 1 is tighter than the machine can bend, so the check has a real warning to show
      const savedPts = await page.evaluate(() => window.WB.part().pts.map((p) => ({ ...p })));
      await page.evaluate(() => {
        window.WB.setPts([
          { x: 0, y: 0, z: 0, r: 6 },
          { x: 60, y: 0, z: 0, r: 1 },
          { x: 60, y: 9, z: 0, r: 6 },
          { x: 18, y: 12, z: 0, r: 6 },
          { x: 18, y: 75, z: 0, r: 6 },
        ]);
      });
      await page.locator('#dWarn').waitFor({ state: 'visible', timeout: 10_000 });
      await page.waitForFunction(() => {
        const check = window.WB.insDbg();
        return check.sig && !check.job && check.ins > 0;
      });
      await page.locator('#ptab tr td.ix').nth(2).click();

      const warnTrigger = await page.evaluate(() => {
        const btn = document.getElementById('dWarnBtn');
        const svg = btn.querySelector('svg.dwarn-tri');
        const tri = btn.querySelector('.dwarn-tri-shape');
        const cnt = document.getElementById('dWarnCnt');
        const pop = document.getElementById('dWarnPop');
        const rect = btn.getBoundingClientRect().toJSON();
        const svgRect = svg.getBoundingClientRect().toJSON();
        const cntRect = cnt.getBoundingClientRect().toJSON();
        const fbb = document.getElementById('fbb').getBoundingClientRect().toJSON();
        const bs = getComputedStyle(btn);
        const ts = getComputedStyle(tri);
        const cs = getComputedStyle(cnt);
        return {
          count: Number(cnt.textContent.trim()),
          cntAriaHidden: cnt.getAttribute('aria-hidden'),
          svgAriaHidden: svg.getAttribute('aria-hidden'),
          popHidden: pop.hidden,
          ariaExpanded: btn.getAttribute('aria-expanded'),
          ariaControls: btn.getAttribute('aria-controls'),
          ariaLabel: btn.getAttribute('aria-label'),
          rect,
          svgRect,
          cntRect,
          fbb,
          radius: bs.borderRadius,
          triFill: ts.fill,
          triStroke: ts.stroke,
          triStrokeW: parseFloat(ts.strokeWidth),
          triJoin: ts.strokeLinejoin,
          cntBg: cs.backgroundColor,
          cntColor: cs.color,
        };
      });
      assert.ok(warnTrigger.count >= 1, `expected >= 1 Design issue, got ${warnTrigger.count}`);
      assert.equal(warnTrigger.cntAriaHidden, 'true');
      assert.equal(warnTrigger.svgAriaHidden, 'true');
      assert.equal(warnTrigger.popHidden, true);
      assert.equal(warnTrigger.ariaExpanded, 'false');
      assert.equal(warnTrigger.ariaControls, 'dWarnPop');
      assert.match(warnTrigger.ariaLabel, new RegExp(String(warnTrigger.count)));
      assert.equal(warnTrigger.radius, '0px');
      assert.ok(
        warnTrigger.rect.width >= 64 && warnTrigger.rect.height >= 64,
        `warning triangle hit target must be >= 64x64px, got ${warnTrigger.rect.width}x${warnTrigger.rect.height}`,
      );
      assert.ok(
        Math.abs(warnTrigger.svgRect.width - 280) <= 1 &&
          Math.abs(warnTrigger.svgRect.height - 280) <= 1,
        `warning triangle SVG must be 280x280px at 1440x900, got ${warnTrigger.svgRect.width}x${warnTrigger.svgRect.height}`,
      );
      assert.ok(
        warnTrigger.cntRect.width >= 20 && warnTrigger.cntRect.height >= 20,
        `warning count badge must be >= 20x20px, got ${warnTrigger.cntRect.width}x${warnTrigger.cntRect.height}`,
      );
      assert.equal(warnTrigger.triFill, 'rgb(255, 204, 0)');
      assert.equal(warnTrigger.triStroke, 'rgb(0, 0, 0)');
      assert.equal(warnTrigger.triStrokeW, 4);
      assert.equal(warnTrigger.triJoin, 'round');
      assert.equal(warnTrigger.cntBg, 'rgb(255, 204, 0)');
      assert.equal(warnTrigger.cntColor, 'rgb(0, 0, 0)');
      assert.ok(
        warnTrigger.rect.bottom <= warnTrigger.fbb.top + 1,
        'warning triangle must sit above BENDS strip (#fbb)',
      );
      // Hover opens popover without pinning and increases clipped triangle stroke-width to 6px; moving away closes
      await page.locator('#dWarnBtn').hover();
      await page.locator('#dWarnPop').waitFor({ state: 'visible', timeout: 5_000 });
      const hoverTriStrokeW = await page.evaluate(() =>
        parseFloat(
          getComputedStyle(document.querySelector('#dWarnBtn .dwarn-tri-shape')).strokeWidth,
        ),
      );
      assert.equal(hoverTriStrokeW, 6, 'hovering warning triangle must raise stroke-width to 6');
      assert.equal(await page.locator('#dWarnBtn').getAttribute('aria-expanded'), 'false');
      await page.mouse.move(10, 10);
      await page.locator('#dWarnPop').waitFor({ state: 'hidden', timeout: 5_000 });

      // Click pins popover open; verify 6px stroke, flat styling, readable .dwarn-msg items, zero overlap, Tab reachability
      await page.locator('#dWarnBtn').click();
      await page.locator('#dWarnPop').waitFor({ state: 'visible', timeout: 5_000 });
      await page.mouse.move(10, 10);
      await page.waitForTimeout(220);
      assert.equal(
        await page.evaluate(() => document.getElementById('dWarnPop').hidden),
        false,
        'pinned popover must stay open after pointer exit',
      );
      const popInfo = await page.evaluate(() => {
        const btn = document.getElementById('dWarnBtn');
        const pop = document.getElementById('dWarnPop');
        const closeBtn = document.getElementById('dWarnClose');
        const triStrokeW = parseFloat(
          getComputedStyle(btn.querySelector('.dwarn-tri-shape')).strokeWidth,
        );
        const ps = getComputedStyle(pop);
        const vp = document.getElementById('vp').getBoundingClientRect().toJSON();
        const popRect = pop.getBoundingClientRect().toJSON();
        const items = [...document.querySelectorAll('#iss .dwarn-msg')]
          .map((el) => el.textContent.trim())
          .filter(Boolean);
        return {
          ariaExpanded: btn.getAttribute('aria-expanded'),
          closeHidden: closeBtn.hidden,
          triStrokeW,
          radius: ps.borderRadius,
          shadow: ps.boxShadow,
          vp,
          popRect,
          items,
        };
      });
      assert.equal(popInfo.ariaExpanded, 'true');
      assert.equal(popInfo.closeHidden, false);
      assert.equal(popInfo.triStrokeW, 6, 'pinned warning triangle must keep stroke-width 6');
      assert.equal(popInfo.radius, '0px');
      assert.equal(popInfo.shadow, 'none');
      assert.ok(
        popInfo.items.length >= 1,
        'expected non-empty #iss .dwarn-msg items inside popover',
      );
      assert.ok(popInfo.popRect.top >= popInfo.vp.top - 1, 'popover clipped above Design viewport');
      // Tab from trigger enters popover actions, then Escape from inside closes popover and returns focus to trigger
      await page.locator('#dWarnBtn').focus();
      await page.keyboard.press('Tab');
      const focusedInsidePop = await page.evaluate(() =>
        document.getElementById('dWarnPop').contains(document.activeElement),
      );
      assert.equal(
        focusedInsidePop,
        true,
        'Tab from pinned trigger must move focus into popover actions',
      );
      await page.keyboard.press('Escape');
      await page.locator('#dWarnPop').waitFor({ state: 'hidden', timeout: 5_000 });
      assert.equal(await page.locator('#dWarnBtn').getAttribute('aria-expanded'), 'false');
      assert.equal(
        await page.evaluate(() => document.activeElement && document.activeElement.id),
        'dWarnBtn',
        'Escape from inside popover must return focus to #dWarnBtn',
      );

      // Click pins again, outside click closes popover
      await page.locator('#dWarnBtn').click();
      await page.locator('#dWarnPop').waitFor({ state: 'visible', timeout: 5_000 });
      await page.locator('header.top').click({ position: { x: 40, y: 12 } });
      await page.locator('#dWarnPop').waitFor({ state: 'hidden', timeout: 5_000 });
      assert.equal(await page.locator('#dWarnBtn').getAttribute('aria-expanded'), 'false');

      const evidence = process.env.WB_DESIGN_EVIDENCE;
      if (evidence) await mkdir(evidence, { recursive: true });
      const capture = async (name) => {
        if (evidence) await page.locator('#vp').screenshot({ path: join(evidence, name + '.png') });
      };
      for (const [width, height] of [
        [1440, 900],
        [900, 600],
      ]) {
        await resizeDesign(app, page, width, height);
        for (const theme of ['light', 'dark']) {
          if ((await page.locator('html').getAttribute('data-theme')) !== theme)
            await page.locator('#bTheme').click();
          await page.mouse.move(10, 10);
          await capture(`warning-${width}-${theme}`);
          const trigger = page.locator('#dWarnBtn');
          const warning = await trigger.boundingBox();
          const svg = await trigger.locator('svg').boundingBox();
          const canvas = await page.locator('#vp').boundingBox();
          assert.ok(!rectsOverlap(warning, await page.locator('#vp .fnav').boundingBox()));
          assert.ok(svg.width >= 56 && svg.width <= 280);
          if (width === 900) assert.ok(svg.width < 280);
          await trigger.hover();
          const pop = page.locator('#dWarnPop');
          await pop.waitFor({ state: 'visible' });
          assert.ok((await pop.boundingBox()).y >= canvas.y - 1);
          await capture(`warning-hover-${width}-${theme}`);
          await trigger.click();
          assert.equal(await trigger.getAttribute('aria-expanded'), 'true');
          await page.keyboard.press('Escape');
          await page.mouse.move(10, 10);
          await pop.waitFor({ state: 'hidden' });
        }
      }
      await resizeDesign(app, page, 1440, 900);
      await page.locator('#bTheme').click();
      await page.waitForFunction(() => document.documentElement.dataset.theme === 'light');

      // Restore original clean sample part -> triangle hides again
      await page.evaluate((pts) => window.WB.setPts(pts), savedPts);
      await page.locator('#dWarn').waitFor({ state: 'hidden', timeout: 10_000 });
      await page.locator('#ptab tr td.ix').nth(3).click();

      // 5. Visit Program in Light mode: shared purple wire, monochrome chrome & (i) button clearance
      await page.locator('[data-wsbtn="program"]').click();
      await page.waitForFunction(
        () => document.body.classList.contains('ws-program') && Boolean(window.WBProgram?.plan()),
      );
      const progLight = await page.evaluate(() => {
        const infoBtn = document.querySelector('#sline .slb').getBoundingClientRect().toJSON();
        const pside = document.querySelector('.pside').getBoundingClientRect().toJSON();
        const pane = document.getElementById('pp-plan').getBoundingClientRect().toJSON();
        const activeTab = document.querySelector('[data-ptab="plan"]');
        const activeTabStyle = getComputedStyle(activeTab);
        const fcOn = document.querySelector('#pFC .seg2b.on');
        const fcStyle = getComputedStyle(fcOn);
        const rows = [...document.querySelectorAll('#pTab .brow')]
          .map((el) => {
            const r = el.getBoundingClientRect();
            const top = Math.max(r.top, pane.top);
            const bottom = Math.min(r.bottom, pane.bottom);
            if (bottom <= top) return null;
            return { x: r.left, y: top, width: r.width, height: bottom - top };
          })
          .filter(Boolean);
        return {
          infoBtn,
          pside,
          rows,
          scene: window.WBProgram.sceneColors(),
          tabWeight: activeTabStyle.fontWeight,
          tabShadow: activeTabStyle.boxShadow,
          fcColor: fcStyle.color,
          fcWeight: fcStyle.fontWeight,
          fcShadow: fcStyle.boxShadow,
        };
      });
      assert.deepEqual(progLight.scene, {
        bg: '#FBF7EC',
        gridMinor: '#E6DEC8',
        gridMajor: '#CBBFA3',
        wire: '#6B2FA0',
        collision: '#C92A2A',
      });
      assert.equal(progLight.tabWeight, '600');
      assert.match(progLight.tabShadow, /inset/i);
      assertNoPlum('Program inspector tab shadow', progLight.tabShadow);
      assert.equal(progLight.fcColor, 'rgb(0, 0, 0)');
      assert.equal(progLight.fcWeight, '600');
      assertNoPlum('Program Follow/Cabinet shadow', progLight.fcShadow);
      assert.ok(progLight.rows.length > 0, 'expected visible Program bend rows');
      assert.ok(
        progLight.pside.bottom <= progLight.infoBtn.y + 1,
        `Program sidebar (${progLight.pside.bottom}) must end above (i) button (${progLight.infoBtn.y})`,
      );
      assert.equal(
        rectsOverlap(progLight.infoBtn, progLight.pside),
        false,
        '(i) button must not overlap the Program right sidebar',
      );
      for (const row of progLight.rows) {
        assert.equal(
          rectsOverlap(progLight.infoBtn, row),
          false,
          '(i) button must not overlap any visible Program bend row',
        );
      }

      // 6. Visit Control in Light mode: verify monochrome feed correction switch (#fmOn) off & on
      await page.locator('[data-wsbtn="control"]').click();
      await page.waitForFunction(() => document.body.classList.contains('ws-control'));
      const feedSwitchLight = await page.evaluate(() => {
        const sw = document.getElementById('fmOn');
        const was = sw.checked;
        sw.checked = false;
        const offTrack = getComputedStyle(sw).backgroundColor;
        const offBorder = getComputedStyle(sw).borderTopColor;
        const offThumb = getComputedStyle(sw, '::before').backgroundColor;
        sw.checked = true;
        const onTrack = getComputedStyle(sw).backgroundColor;
        const onBorder = getComputedStyle(sw).borderTopColor;
        const onThumb = getComputedStyle(sw, '::before').backgroundColor;
        sw.checked = was;
        return { offTrack, offBorder, offThumb, onTrack, onBorder, onThumb };
      });
      assert.equal(feedSwitchLight.offTrack, 'rgb(241, 236, 225)');
      assert.equal(feedSwitchLight.offBorder, 'rgb(0, 0, 0)');
      assert.equal(feedSwitchLight.offThumb, 'rgb(0, 0, 0)');
      assert.equal(feedSwitchLight.onTrack, 'rgb(0, 0, 0)');
      assert.equal(feedSwitchLight.onBorder, 'rgb(0, 0, 0)');
      assert.equal(feedSwitchLight.onThumb, 'rgb(241, 236, 225)');

      await page.locator('[data-wsbtn="design"]').click();
      await page.waitForFunction(
        () =>
          !document.body.classList.contains('ws-program') &&
          !document.body.classList.contains('ws-control'),
      );

      // 7. Toggle to Dark Mode via #bTheme and verify v1.2 tokens, shared purple wire, borderless dark labels & #pDel contrast
      await page.locator('#bTheme').click();
      await page.waitForFunction(
        () =>
          document.documentElement.dataset.theme === 'dark' &&
          !document.getElementById('pDel').disabled &&
          getComputedStyle(document.getElementById('pDel')).color === 'rgb(255, 138, 128)',
      );
      const darkCheck = await page.evaluate(() => {
        const root = document.documentElement;
        const rs = getComputedStyle(root);
        const get = (k) => rs.getPropertyValue(k).trim().toUpperCase();
        const bs = getComputedStyle(document.body);
        const pDel = getComputedStyle(document.getElementById('pDel'));
        const stored = JSON.parse(window.localStorage.getItem('wirecam.app') || '{}');
        const lbl = [...document.querySelectorAll('#labels .lbl.ed')].find(
          (el) => getComputedStyle(el).display !== 'none',
        );
        const lblStyle = lbl ? getComputedStyle(lbl) : null;
        return {
          theme: root.dataset.theme,
          pressed: document.getElementById('bTheme').getAttribute('aria-pressed'),
          storedTheme: stored.theme,
          tokens: {
            bg: get('--bg'),
            ink: get('--ink'),
            muted: get('--muted'),
            rule: get('--rule'),
            danger: get('--danger'),
            err: get('--err'),
            viewportBg: get('--viewport-bg'),
            viewportGridMinor: get('--viewport-grid-minor'),
            viewportGridMajor: get('--viewport-grid-major'),
            wireDesign: get('--wire-design'),
            wireProgram: get('--wire-program'),
            collision: get('--collision'),
            warnBg: get('--warn-bg'),
            warnIcon: get('--warn-icon'),
            warnInk: get('--warn-ink'),
          },
          designScene: window.WB.sceneColors(),
          bodyBg: bs.backgroundColor,
          bodyInk: bs.color,
          pDelColor: pDel.color,
          darkLabelBg: lblStyle ? lblStyle.backgroundColor : null,
          darkLabelColor: lblStyle ? lblStyle.color : null,
          darkLabelBorder: lblStyle ? lblStyle.borderTopStyle : null,
        };
      });

      assert.equal(darkCheck.theme, 'dark');
      assert.equal(darkCheck.pressed, 'true');
      assert.equal(darkCheck.storedTheme, 'dark');
      assert.deepEqual(darkCheck.tokens, {
        bg: '#0D0C0A',
        ink: '#F7F1E3',
        muted: '#C2B9A8',
        rule: '#7D7566',
        danger: '#FF8A80',
        err: '#FF8A80',
        viewportBg: '#1A1814',
        viewportGridMinor: '#2A2722',
        viewportGridMajor: '#3E3A32',
        wireDesign: '#C894F2',
        wireProgram: '#C894F2',
        collision: '#FF5C5C',
        warnBg: '#FFCC00',
        warnIcon: '#000000',
        warnInk: '#FFD23F',
      });
      assert.deepEqual(darkCheck.designScene, {
        bg: '#1A1814',
        gridMinor: '#2A2722',
        gridMajor: '#3E3A32',
        wire: '#C894F2',
        marker: '#FFCC00',
      });
      assert.equal(darkCheck.bodyBg, 'rgb(13, 12, 10)');
      assert.equal(darkCheck.bodyInk, 'rgb(247, 241, 227)');
      assert.equal(darkCheck.darkLabelBg, 'rgba(0, 0, 0, 0)');
      assert.equal(darkCheck.darkLabelColor, 'rgb(247, 241, 227)');
      assert.equal(darkCheck.darkLabelBorder, 'none');
      const delContrast = rgbContrast(darkCheck.pDelColor, darkCheck.bodyBg);
      assert.ok(
        delContrast >= 4.5,
        `expected dark-mode Delete selected contrast >= 4.5:1, got ${delContrast.toFixed(2)}:1 (${darkCheck.pDelColor} on ${darkCheck.bodyBg})`,
      );

      // 8. Visit Program and Control in Dark mode and verify Dark Program 3D purple wire & feed switch
      await page.locator('[data-wsbtn="program"]').click();
      await page.waitForFunction(() => document.body.classList.contains('ws-program'));
      const progDarkScene = await page.evaluate(() => window.WBProgram.sceneColors());
      assert.deepEqual(progDarkScene, {
        bg: '#1A1814',
        gridMinor: '#2A2722',
        gridMajor: '#3E3A32',
        wire: '#C894F2',
        collision: '#FF5C5C',
      });
      await page.locator('[data-wsbtn="control"]').click();
      await page.waitForFunction(() => document.body.classList.contains('ws-control'));
      const feedSwitchDark = await page.evaluate(() => {
        const sw = document.getElementById('fmOn');
        const was = sw.checked;
        sw.checked = false;
        const offTrack = getComputedStyle(sw).backgroundColor;
        const offThumb = getComputedStyle(sw, '::before').backgroundColor;
        sw.checked = true;
        const onTrack = getComputedStyle(sw).backgroundColor;
        const onThumb = getComputedStyle(sw, '::before').backgroundColor;
        sw.checked = was;
        return { offTrack, offThumb, onTrack, onThumb };
      });
      assert.equal(feedSwitchDark.offTrack, 'rgb(13, 12, 10)');
      assert.equal(feedSwitchDark.offThumb, 'rgb(247, 241, 227)');
      assert.equal(feedSwitchDark.onTrack, 'rgb(247, 241, 227)');
      assert.equal(feedSwitchDark.onThumb, 'rgb(13, 12, 10)');

      // 9. Persist across restart and toggle back to Light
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
