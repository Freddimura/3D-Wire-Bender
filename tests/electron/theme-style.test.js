/* global document, window, getComputedStyle */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdir, mkdtemp, readFile, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { _electron: electron } = require('playwright');

function launch(profile) {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  return electron.launch({
    executablePath: require('electron'),
    env,
    args: [
      join(__dirname, 'main.js'),
      `--user-data-dir=${profile}`,
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
    ],
    timeout: 30_000,
  });
}

async function seedDismissedTour(profile) {
  await mkdir(join(profile, 'data'), { recursive: true });
  await writeFile(
    join(profile, 'data', 'settings.json'),
    JSON.stringify({ 'wirecam.firstRunTour': 'dismissed' }),
  );
}

function rectsOverlap(a, b) {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

test('Design bend arrows show pending safe ranges and restore their axis colours', { timeout: 60_000 }, async () => {
  const profile = await mkdtemp(join(tmpdir(), 'wire-bender-ranges-'));
  let app;
  try {
    await seedDismissedTour(profile);
    app = await launch(profile);
    const page = await app.firstWindow();
    await page.waitForFunction(() => Boolean(window.WB && window.WBProgram));
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.evaluate(() => {
      // Inspect the actual scene meshes and control only the gizmo's animation clock.
      const prototype = window.THREE.Object3D.prototype;
      const update = prototype.updateMatrixWorld;
      const view = { gizmo: null, time: 1000 };
      window.rangeView = view;
      prototype.updateMatrixWorld = function (force) {
        if (this.isTransformControlsGizmo && !view.gizmo) {
          view.gizmo = this;
          const render = this.updateMatrixWorld.bind(this);
          this.updateMatrixWorld = (force) => {
            const now = window.performance.now;
            window.performance.now = () => view.time;
            try {
              render(force);
            } finally {
              window.performance.now = now;
            }
          };
          prototype.updateMatrixWorld = update;
        }
        update.call(this, force);
      };
      view.heads = () => view.gizmo.gizmo.translate.children.filter((mesh) =>
        mesh.geometry.type === 'CylinderGeometry' && mesh.geometry.parameters.radiusTop === 0,
      );
      view.grey = () => view.heads().some((mesh) => mesh.visible && mesh.material.color.getHex() === 0x808080);
      view.snapshot = () => view.heads().flatMap((mesh) => {
        if (!mesh.visible) return [];
        const center = mesh.geometry.boundingBox.getCenter(new window.THREE.Vector3())
          .applyMatrix4(mesh.matrixWorld).project(view.gizmo.camera);
        const dot = view.gizmo.worldPosition.clone().project(view.gizmo.camera);
        return [{
          id: mesh.id,
          geometry: mesh.geometry.id,
          color: mesh.material.color.getHex(),
          scale: mesh.scale.x,
          place: [center.x, center.y].map((value) => Math.round(value * 10000)),
          angle: Math.atan2(dot.y - center.y, center.x - dot.x),
        }];
      });
      const toggle = document.getElementById('tRng');
      if (toggle.getAttribute('aria-pressed') === 'true') toggle.click();
      // Gate the background probes so slow/fast machines see the same UI states.
      const check = window.WBProgram.check;
      const held = new Set();
      window.rangeTest = { held, outcome: 'hold', late: new Set() };
      window.WBProgram.check = (...args) => {
        if (!args[2]?.quick || window.rangeTest.outcome === 'run') return check(...args);
        if (window.rangeTest.outcome === 'error') return Promise.reject(new Error('Probe failed'));
        let release;
        const job = new Promise((resolve, reject) => {
          release = (outcome) => {
            held.delete(release);
            if (outcome === 'error') reject(new Error('Probe failed'));
            else if (outcome === 'pass') resolve({ coll: false, errors: [] });
            else resolve(outcome === 'run' ? check(...args) : null);
          };
          held.add(release);
        });
        job.cancel = () => {
          if (window.rangeTest.outcome === 'late') window.rangeTest.late.add(release);
          else release('cancel');
        };
        return job;
      };
      window.WB.setPts([
        { x: 0, y: 0, z: 0 },
        { x: 60, y: 0, z: 0 },
        { x: 60, y: 40, z: 0 },
      ]);
    });
    const waitForGrey = (pending) => page.waitForFunction(
      (pending) => window.rangeView.gizmo && window.rangeView.grey() === pending, pending,
    );
    await page.locator('#dMach:is(.ok, .warn)').waitFor();
    const { x, y, width, height } = await page.locator('#gl canvas').boundingBox();
    await page.mouse.move(x + width * 0.53, y + height * 0.29);
    await page.mouse.down({ button: 'right' });
    await page.mouse.move(x + width * 0.53, y + height * 0.13, { steps: 8 });
    await page.mouse.up({ button: 'right' });
    await page.evaluate(async () => {
      for (let frame = 0; frame < 60; frame++)
        await new Promise((resolve) => window.requestAnimationFrame(resolve));
    });
    const dot = await page.evaluate(() => window.WB.ptXY(1));
    await page.mouse.click(dot.x, dot.y);
    await page.mouse.move(x + 12, y + 12);
    await page.waitForFunction(() => window.WB.sel().sel === 1 && window.rangeView.snapshot().length >= 4);
    const original = await page.evaluate(() => window.rangeView.snapshot());
    await waitForGrey(false);
    await page.locator('#dMach').click();
    await page.locator('[data-dm="rng"]').click();
    await page.locator('#dMach').click();
    await page.locator('.dmenu').waitFor({ state: 'hidden' });
    await page.mouse.move(x + 12, y + 12);
    await waitForGrey(true);

    const evidence = process.env.WB_RANGE_EVIDENCE;
    if (evidence) await mkdir(evidence, { recursive: true });
    const capture = async (name) => {
      if (!evidence) return;
      const center = await page.evaluate(() => window.WB.ptXY(1));
      await page.screenshot({
        path: join(evidence, name + '.png'),
        clip: { x: center.x - 105, y: center.y - 105, width: 210, height: 210 },
      });
    };
    const assertPlacement = (heads) => {
      const identity = (items) => items.map(({ id, geometry }) => [id, geometry]);
      assert.deepEqual(identity(heads), identity(original));
      heads.forEach((head, i) => head.place.forEach((value, axis) => {
        assert.ok(Math.abs(value - original[i].place[axis]) <= 2, 'arrow centre shifted');
      }));
    };
    const assertOriginalScale = (heads) => {
      heads.forEach((head, index) => {
        assert.ok(Math.abs(head.scale / original[index].scale - 1) < 0.001);
      });
    };
    const ordered = [...original].sort((a, b) => a.angle - b.angle);
    const setTime = (time) => page.evaluate(async (time) => {
      window.rangeView.time = time;
      await new Promise((resolve) => window.requestAnimationFrame(resolve));
      return window.rangeView.snapshot();
    }, time);
    for (const theme of ['light', 'dark']) {
      if ((await page.locator('html').getAttribute('data-theme')) !== theme)
        await page.locator('#bTheme').click();
      await page.waitForFunction((name) => document.documentElement.dataset.theme === name, theme);
      for (let i = 0; i < original.length; i++) {
        const heads = await setTime(1070 + i * 140);
        assertPlacement(heads);
        assert.ok(heads.every((head) => head.color === 0x808080));
        const emphasized = heads.filter((head, index) => head.scale > original[index].scale * 1.1);
        assert.deepEqual(emphasized.map((head) => head.id), [ordered[i].id]);
        await capture(theme + '-' + i);
      }
    }

    await page.emulateMedia({ reducedMotion: 'reduce' });
    const staticHeads = await setTime(1070);
    assert.ok(staticHeads.every((head) => head.color === 0x808080));
    assertOriginalScale(staticHeads);
    await page.evaluate(() => window.WB.pick(0));
    await waitForGrey(false);
    await page.evaluate(() => window.WB.pick(1));
    await waitForGrey(true);

    const toggleRanges = () => page.locator('#tRng').evaluate((button) => button.click());
    await toggleRanges();
    await waitForGrey(false);
    assert.equal(await page.evaluate(() => window.rangeTest.held.size), 0);
    await toggleRanges();
    await waitForGrey(true);
    await page.evaluate(() => {
      window.rangeTest.outcome = 'error';
      for (const release of window.rangeTest.held) release('error');
    });
    await waitForGrey(false);
    await toggleRanges();
    await page.evaluate(() => { window.rangeTest.outcome = 'hold'; });
    await toggleRanges();
    await waitForGrey(true);
    await page.evaluate(() => {
      window.rangeTest.outcome = 'run';
      for (const release of window.rangeTest.held) release('run');
    });
    await waitForGrey(false);
    await page.waitForFunction(() => window.WB.insDbg().rng.keys.includes('A:1'));
    const settled = await setTime(1070);
    assertPlacement(settled);
    assert.deepEqual(settled.map((head) => head.color), original.map((head) => head.color));
    assertOriginalScale(settled);
    await capture('dark-settled');
    await page.locator('#bTheme').click();
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'light');
    await capture('light-settled');


    await page.evaluate(() => {
      window.rangeTest.outcome = 'late';
      window.WB.setPts([
        { x: 0, y: 0, z: 0 },
        { x: 62, y: 0, z: 0 },
        { x: 62, y: 40, z: 0 },
      ]);
      window.WB.pick(1);
    });
    await waitForGrey(true);
    const oldProbeCount = await page.evaluate(() => window.rangeTest.held.size);
    assert.ok(oldProbeCount > 0);
    await page.evaluate(() => {
      window.WB.setPts([
        { x: 0, y: 0, z: 0 },
        { x: 65, y: 0, z: 0 },
        { x: 65, y: 40, z: 0 },
      ]);
      window.WB.pick(1);
      window.rangeTest.outcome = 'hold';
    });
    await waitForGrey(false);
    await waitForGrey(true);
    const staleResponse = await page.evaluate(async () => {
      const { held, late } = window.rangeTest;
      const cancelled = late.size;
      const current = [...held].filter((release) => !late.has(release));
      for (const release of late) release('pass');
      late.clear();
      await new Promise((resolve) => window.requestAnimationFrame(resolve));
      return { cancelled, current: current.length, held: held.size, keys: window.WB.insDbg().rng.keys };
    });
    assert.equal(staleResponse.cancelled, oldProbeCount);
    assert.ok(staleResponse.current > 0);
    assert.equal(staleResponse.held, staleResponse.current);
    assert.deepEqual(staleResponse.keys, []);
    await waitForGrey(true);

    // Let a long drawing reach range scheduling without depending on machine clearance for the fixture.
    await page.evaluate(() => {
      window.WBProgram.inspect = () => Promise.resolve({ coll: false, errors: [], time: 0, ins: {} });
      const points = [{ x: 0, y: 0, z: 0 }];
      for (let i = 0; i < 28; i++) points.push({ x: 60, y: i * 40, z: 0 });
      points.push({ x: 120, y: 27 * 40, z: 0 });
      window.WB.setPts(points);
      window.WB.pick(1);
    });
    await waitForGrey(true);
    assert.equal(await page.evaluate(() => window.WB.insDbg().rng.total), 24);
    assert.ok(await page.evaluate(() => window.WB.ptXY(28)));
    await page.evaluate(() => window.WB.pick(28));
    await waitForGrey(false);
    assert.equal(await page.evaluate(() => window.WB.insDbg().rng.busy), true);
    await page.evaluate(() => window.WB.pick(1));
    await waitForGrey(true);
  } finally {
    if (app) await app.close();
    await rm(profile, { recursive: true, force: true });
  }
});

test('Design 3D readouts stay within the canvas and clear of the bottom toolbars', { timeout: 60_000 }, async () => {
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
      const bounds = await app.evaluate(
        async ({ BrowserWindow }, { width, height }) => {
          const win = BrowserWindow.getAllWindows()[0];
          win.setSize(width, height);
          let last = win.getBounds();
          for (let attempt = 0; attempt < 20; attempt++) {
            await new Promise((resolve) => setTimeout(resolve, 50));
            const current = win.getBounds();
            // Fractional display scaling can round a requested dimension by one DIP.
            if (
              Math.abs(current.width - width) <= 1 &&
              Math.abs(current.height - height) <= 1 &&
              current.width === last.width &&
              current.height === last.height
            ) {
              return current;
            }
            last = current;
          }
          throw new Error(`Window did not settle near ${width}×${height}: ${last.width}×${last.height}`);
        },
        { width, height },
      );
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
          // Wait for OrbitControls damping to settle before picking points or measuring the layout.
          await page.evaluate(async () => {
            for (let frame = 0; frame < 60; frame++) {
              await new Promise((resolve) => window.requestAnimationFrame(resolve));
            }
          });
        };
        // Bring the bend clear of the toolbar so it can be picked with the Measure tool.
        await pan(-0.08);
        await page.keyboard.press('m');
        await page.locator('#msBar').waitFor({ state: 'visible' });
        await page.locator('#msKind [data-mk="ang"]').press('Enter');
        for (const point of [0, 1, 2]) {
          const target = await page.evaluate((i) => window.WB.ptXY(i), point);
          await page.mouse.click(target.x, target.y);
        }
        await page.locator('#labels .lbl.ms').waitFor({ state: 'visible', timeout: 5000 });
        await page.keyboard.press('m');
        await page.evaluate(() => window.WB.pick(-1));
        // Move the readouts toward the bottom toolbars, then keep this scene for the next resize.
        await pan(0.19);
      }

      for (const theme of ['light', 'dark']) {
        if ((await page.locator('html').getAttribute('data-theme')) !== theme) {
          await page.locator('#bTheme').click();
        }
        await page.waitForFunction((name) => document.documentElement.dataset.theme === name, theme);
        const layout = await page.evaluate(() => {
          const rect = (el) => el.getBoundingClientRect().toJSON();
          return {
            canvas: rect(document.querySelector('#gl canvas')),
            toolbars: ['#vp .fnav', '#fbb'].map((selector) => rect(document.querySelector(selector))),
            labels: [...document.querySelectorAll('#labels [data-edit], #labels .lbl.ms')]
              .filter((el) => el.checkVisibility({ visibilityProperty: true }))
              .map((el) => ({ id: el.dataset.edit || el.textContent.trim(), rect: rect(el) })),
          };
        });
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
      }
    }
  } finally {
    if (app) await app.close();
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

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
        bg: '#EFE9DC',
        ink: '#000000',
        muted: '#524C42',
        rule: '#8A8172',
        danger: '#B42318',
        err: '#B42318',
        viewportBg: '#FAF4E1',
        viewportGridMinor: '#E6DEC8',
        viewportGridMajor: '#CFC5AC',
        wireDesign: '#6B2FA0',
        wireProgram: '#6B2FA0',
        collision: '#C92A2A',
        warnBg: '#FFCC00',
        warnIcon: '#000000',
        warnInk: '#7A5600',
      });
      assert.deepEqual(lightCheck.designScene, {
        bg: '#FAF4E1',
        gridMinor: '#E6DEC8',
        gridMajor: '#CFC5AC',
        wire: '#6B2FA0',
        marker: '#000000',
      });
      assert.equal(lightCheck.hasChecksTab, false, 'Design right Inspector must not have a Checks tab');
      assert.equal(lightCheck.hasChecksPane, false, 'Design right Inspector must not have #p-check pane');
      assert.equal(lightCheck.dTabsHidden, true, 'redundant Design Inspector tab bar should stay hidden on Shape');
      assert.equal(lightCheck.dWarnHidden, true, 'warning triangle must stay hidden when Design issue count is 0');
      assert.equal(lightCheck.bodyBg, 'rgb(239, 233, 220)');
      assert.equal(lightCheck.bodyInk, 'rgb(0, 0, 0)');
      assert.equal(lightCheck.saveBtn.bg, 'rgba(0, 0, 0, 0)');
      assert.equal(lightCheck.saveBtn.color, 'rgb(0, 0, 0)');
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
      assert.match(lightCheck.stepOn.shadow, /inset/i);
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
      assert.match(hoverShadow, /inset/i, `expected inset hover border box-shadow, got: ${hoverShadow}`);
      assertNoPlum('Save hover shadow', hoverShadow);
      assert.ok(
        Math.abs(restBox.width - hoverBox.width) < 0.1 && Math.abs(restBox.height - hoverBox.height) < 0.1,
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
      assert.equal(focusInfo.matchesFocusVisible, true, 'Tab navigation must trigger :focus-visible');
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
        await app.evaluate(
          ({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setSize(size[0], size[1]),
          [w, h],
        );
        await page.waitForFunction((expectedW) => window.innerWidth >= expectedW - 40, w);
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
        assert.ok(headerRow.headerHeight <= 62, `at ${w}x${h}, header too tall: ${headerRow.headerHeight}px`);
      }
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 900));
      await page.waitForFunction(() => window.innerWidth >= 1400);

      // 4. Design layout checks, inverted POINTS row / BENDS pill, and borderless 3D measurement & angle labels
      await page.locator('#ptab tr td.ix').nth(3).click();
      await page.locator('#vp .insbar').waitFor({ state: 'visible', timeout: 15_000 });
      const designLayout = await page.evaluate(() => {
        const insbar = document.querySelector('#vp .insbar');
        const hud = document.querySelector('#vp .hud');
        const fbb = document.getElementById('fbb');
        const tabHint = document.getElementById('tabHint');
        const pane = document.getElementById('p-shape');
        const dside = document.querySelector('.dside');
        const hudVisible = getComputedStyle(hud).display !== 'none';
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
          hudVisible,
          hudRect: hudVisible ? hud.getBoundingClientRect().toJSON() : null,
          insbarRect: insbar.getBoundingClientRect().toJSON(),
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
      if (designLayout.hudVisible) {
        assert.equal(
          rectsOverlap(designLayout.hudRect, designLayout.insbarRect),
          false,
          '.hud must not overlap visible .insbar',
        );
      }
      assert.ok(
        designLayout.insbarRect.bottom <= designLayout.fbbRect.top + 1,
        '.insbar must sit cleanly above the bottom bends bar (#fbb)',
      );
      assert.match(designLayout.tabHintText, /bend radius at that point\./);
      assert.ok(
        designLayout.tabHintRect.bottom <= designLayout.paneRect.bottom + 1 &&
          designLayout.tabHintRect.bottom <= designLayout.dsideRect.bottom + 1,
        `#tabHint is clipped at bottom of Design inspector: hint=${JSON.stringify(designLayout.tabHintRect)} pane=${JSON.stringify(designLayout.paneRect)}`,
      );
      // Inverted selected POINTS row & BENDS pill
      assert.equal(designLayout.selRow.ariaSelected, 'true');
      assert.equal(designLayout.selRow.bg, 'rgb(0, 0, 0)');
      assert.equal(designLayout.selRow.color, 'rgb(239, 233, 220)');
      assert.match(designLayout.selRow.shadow, /inset/i);
      assert.equal(designLayout.selPill.ariaPressed, 'true');
      assert.equal(designLayout.selPill.bg, 'rgb(0, 0, 0)');
      assert.equal(designLayout.selPill.color, 'rgb(239, 233, 220)');
      assert.equal(designLayout.selPill.weight, '600');
      // Borderless 3D measurement & angle labels with opaque --viewport-bg (#FAF4E1) backing
      assert.ok(designLayout.lbls.length >= 2, 'expected visible 3D measurement/angle labels');
      for (const l of designLayout.lbls) {
        assert.equal(l.borderTopStyle, 'none', `3D label "${l.text}" must be borderless`);
        assert.equal(l.borderRadius, '0px', `3D label "${l.text}" must have square corners`);
        assert.equal(l.boxShadow, 'none', `3D label "${l.text}" must have no shadow`);
        assert.equal(l.bg, 'rgb(250, 244, 225)', `3D label "${l.text}" must use opaque Light --viewport-bg`);
        assert.equal(l.color, 'rgb(0, 0, 0)', `3D label "${l.text}" must use --ink`);
        assert.equal(l.fontSize, '12px');
        assert.equal(l.lineHeight, '16px');
        assert.equal(l.paddingTop, '2px');
        assert.equal(l.paddingLeft, '4px');
      }

      // 4b. Bigger safety-yellow Design 3D warning triangle (64x64 hit target, 56x56 SVG) & popover lifecycle
      const savedPts = await page.evaluate(() => window.WB.part().pts.map((p) => ({ ...p })));
      await page.evaluate(() => {
        window.WB.setPts([
          { x: 0, y: 0, z: 0, r: 6 },
          { x: 60, y: 0, z: 0, r: 3 },
          { x: 60, y: 9, z: 0, r: 6 },
          { x: 18, y: 12, z: 0, r: 6 },
          { x: 18, y: 75, z: 0, r: 6 },
        ]);
      });
      await page.locator('#dWarn').waitFor({ state: 'visible', timeout: 10_000 });
      await page.locator('#ptab tr td.ix').nth(2).click();
      await page.locator('#vp .insbar').waitFor({ state: 'visible', timeout: 10_000 });

      const warnTrigger = await page.evaluate(() => {
        const btn = document.getElementById('dWarnBtn');
        const svg = btn.querySelector('svg.dwarn-tri');
        const tri = btn.querySelector('.dwarn-tri-shape');
        const cnt = document.getElementById('dWarnCnt');
        const pop = document.getElementById('dWarnPop');
        const rect = btn.getBoundingClientRect().toJSON();
        const svgRect = svg.getBoundingClientRect().toJSON();
        const cntRect = cnt.getBoundingClientRect().toJSON();
        const insbar = document.querySelector('#vp .insbar').getBoundingClientRect().toJSON();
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
          insbar,
          fbb,
          radius: bs.borderRadius,
          triFill: ts.fill,
          triStroke: ts.stroke,
          triStrokeW: parseFloat(ts.strokeWidth),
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
        Math.abs(warnTrigger.svgRect.width - 56) <= 1 && Math.abs(warnTrigger.svgRect.height - 56) <= 1,
        `warning triangle SVG must be 56x56px, got ${warnTrigger.svgRect.width}x${warnTrigger.svgRect.height}`,
      );
      assert.ok(
        warnTrigger.cntRect.width >= 20 && warnTrigger.cntRect.height >= 20,
        `warning count badge must be >= 20x20px, got ${warnTrigger.cntRect.width}x${warnTrigger.cntRect.height}`,
      );
      assert.equal(warnTrigger.triFill, 'rgb(255, 204, 0)');
      assert.equal(warnTrigger.triStroke, 'rgb(0, 0, 0)');
      assert.equal(warnTrigger.triStrokeW, 4);
      assert.equal(warnTrigger.cntBg, 'rgb(255, 204, 0)');
      assert.equal(warnTrigger.cntColor, 'rgb(0, 0, 0)');
      assert.ok(
        warnTrigger.rect.bottom <= warnTrigger.fbb.top + 1,
        'warning triangle must sit above BENDS strip (#fbb)',
      );
      assert.equal(
        rectsOverlap(warnTrigger.rect, warnTrigger.insbar),
        false,
        'warning triangle must not overlap visible .insbar',
      );

      // Hover opens popover without pinning and increases clipped triangle stroke-width to 6px; moving away closes
      await page.locator('#dWarnBtn').hover();
      await page.locator('#dWarnPop').waitFor({ state: 'visible', timeout: 5_000 });
      const hoverTriStrokeW = await page.evaluate(() =>
        parseFloat(getComputedStyle(document.querySelector('#dWarnBtn .dwarn-tri-shape')).strokeWidth),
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
        const triStrokeW = parseFloat(getComputedStyle(btn.querySelector('.dwarn-tri-shape')).strokeWidth);
        const ps = getComputedStyle(pop);
        const vp = document.getElementById('vp').getBoundingClientRect().toJSON();
        const popRect = pop.getBoundingClientRect().toJSON();
        const insbar = document.querySelector('#vp .insbar').getBoundingClientRect().toJSON();
        const items = [...document.querySelectorAll('#iss .dwarn-msg')].map((el) => el.textContent.trim()).filter(Boolean);
        return {
          ariaExpanded: btn.getAttribute('aria-expanded'),
          closeHidden: closeBtn.hidden,
          triStrokeW,
          radius: ps.borderRadius,
          shadow: ps.boxShadow,
          vp,
          popRect,
          insbar,
          items,
        };
      });
      assert.equal(popInfo.ariaExpanded, 'true');
      assert.equal(popInfo.closeHidden, false);
      assert.equal(popInfo.triStrokeW, 6, 'pinned warning triangle must keep stroke-width 6');
      assert.equal(popInfo.radius, '0px');
      assert.equal(popInfo.shadow, 'none');
      assert.ok(popInfo.items.length >= 1, 'expected non-empty #iss .dwarn-msg items inside popover');
      assert.ok(popInfo.popRect.top >= popInfo.vp.top - 1, 'popover clipped above Design viewport');
      assert.equal(
        rectsOverlap(popInfo.popRect, popInfo.insbar),
        false,
        'pinned issues popover must not overlap visible .insbar',
      );

      // Tab from trigger enters popover actions, then Escape from inside closes popover and returns focus to trigger
      await page.locator('#dWarnBtn').focus();
      await page.keyboard.press('Tab');
      const focusedInsidePop = await page.evaluate(() =>
        document.getElementById('dWarnPop').contains(document.activeElement),
      );
      assert.equal(focusedInsidePop, true, 'Tab from pinned trigger must move focus into popover actions');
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

      // Restore original clean sample part -> triangle hides again
      await page.evaluate((pts) => window.WB.setPts(pts), savedPts);
      await page.locator('#dWarn').waitFor({ state: 'hidden', timeout: 10_000 });
      await page.locator('#ptab tr td.ix').nth(3).click();

      // 5. Visit Program in Light mode: shared purple wire, monochrome chrome & (i) button clearance
      await page.locator('[data-wsbtn="program"]').click();
      await page.waitForFunction(() => document.body.classList.contains('ws-program') && Boolean(window.WBProgram?.plan()));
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
        bg: '#FAF4E1',
        gridMinor: '#E6DEC8',
        gridMajor: '#CFC5AC',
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
      assert.equal(feedSwitchLight.offTrack, 'rgb(239, 233, 220)');
      assert.equal(feedSwitchLight.offBorder, 'rgb(0, 0, 0)');
      assert.equal(feedSwitchLight.offThumb, 'rgb(0, 0, 0)');
      assert.equal(feedSwitchLight.onTrack, 'rgb(0, 0, 0)');
      assert.equal(feedSwitchLight.onBorder, 'rgb(0, 0, 0)');
      assert.equal(feedSwitchLight.onThumb, 'rgb(239, 233, 220)');

      await page.locator('[data-wsbtn="design"]').click();
      await page.waitForFunction(
        () => !document.body.classList.contains('ws-program') && !document.body.classList.contains('ws-control'),
      );

      // 7. Toggle to Dark Mode via #bTheme and verify v1.2 tokens, shared purple wire, borderless dark labels & #pDel contrast
      await page.locator('#bTheme').click();
      await page.waitForFunction(
        () =>
          document.documentElement.dataset.theme === 'dark' &&
          !document.getElementById('pDel').disabled &&
          getComputedStyle(document.getElementById('pDel')).color === 'rgb(240, 113, 103)',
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
        bg: '#000000',
        ink: '#EFE9DC',
        muted: '#A8A091',
        rule: '#5E584E',
        danger: '#F07167',
        err: '#F07167',
        viewportBg: '#222222',
        viewportGridMinor: '#303030',
        viewportGridMajor: '#424242',
        wireDesign: '#C28FF0',
        wireProgram: '#C28FF0',
        collision: '#FF5C5C',
        warnBg: '#FFCC00',
        warnIcon: '#000000',
        warnInk: '#FFCC00',
      });
      assert.deepEqual(darkCheck.designScene, {
        bg: '#222222',
        gridMinor: '#303030',
        gridMajor: '#424242',
        wire: '#C28FF0',
        marker: '#EFE9DC',
      });
      assert.equal(darkCheck.bodyBg, 'rgb(0, 0, 0)');
      assert.equal(darkCheck.bodyInk, 'rgb(239, 233, 220)');
      assert.equal(darkCheck.darkLabelBg, 'rgb(34, 34, 34)');
      assert.equal(darkCheck.darkLabelColor, 'rgb(239, 233, 220)');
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
        bg: '#222222',
        gridMinor: '#303030',
        gridMajor: '#424242',
        wire: '#C28FF0',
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
      assert.equal(feedSwitchDark.offTrack, 'rgb(0, 0, 0)');
      assert.equal(feedSwitchDark.offThumb, 'rgb(239, 233, 220)');
      assert.equal(feedSwitchDark.onTrack, 'rgb(239, 233, 220)');
      assert.equal(feedSwitchDark.onThumb, 'rgb(0, 0, 0)');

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
