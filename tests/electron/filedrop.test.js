/* global document, window, DataTransfer, DragEvent */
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

async function seedProfile(profile) {
  await mkdir(join(profile, 'data'), { recursive: true });
  await writeFile(
    join(profile, 'data', 'settings.json'),
    JSON.stringify({ 'wirecam.firstRunTour': 'dismissed' }),
  );
}

async function dispatchFileDrop(page, filename, content, mimeType = 'text/plain') {
  await page.evaluate(
    ({ name, text, type }) => {
      const dt = new DataTransfer();
      dt.items.add(new File([text], name, { type }));
      window.dispatchEvent(new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: dt }));
      window.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
      window.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
    },
    { name: filename, text: content, type: mimeType },
  );
}

test(
  'Electron drag-and-drop opens parts and G-code safely, blocks navigation, and saves window bounds on close',
  { timeout: 90_000 },
  async () => {
    const profile = await mkdtemp(join(tmpdir(), 'wire-bender-filedrop-'));
    let app;
    try {
      await seedProfile(profile);
      app = await launch(profile);
      const page = await app.firstWindow({ timeout: 20_000 });
      page.setDefaultTimeout(15_000);

      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      page.on('console', (message) => {
        if (message.type() === 'error') errors.push(message.text());
      });

      await page.waitForLoadState('load');
      await page.waitForFunction(() =>
        Boolean(window.WB && window.WBControl && document.getElementById('fileDropOverlay')),
      );
      assert.ok(page.url().startsWith('app://wire-bender/index.html'));

      // 1. Drag overlay appears during dragover and hides on dragleave
      await page.evaluate(() => {
        const dt = new DataTransfer();
        dt.items.add(new File(['0,0,0\n40,0,0\n'], 'preview.csv', { type: 'text/csv' }));
        window.dispatchEvent(new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: dt }));
        window.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
      });
      await page.locator('#fileDropOverlay').waitFor({ state: 'visible' });
      await page.evaluate(() => {
        window.dispatchEvent(
          new DragEvent('dragleave', { bubbles: true, cancelable: true, clientX: 0, clientY: 0 }),
        );
      });
      await page.locator('#fileDropOverlay').waitFor({ state: 'hidden' });

      // 2. Dropping a valid part file while in Control routes to Design and imports the part
      await page.locator('[data-wsbtn="control"]').click();
      await page.waitForFunction(
        () => document.querySelector('.steps .on')?.dataset.wsbtn === 'control',
      );
      const samplePart = JSON.stringify({
        name: 'Dropped hook',
        wireD: 2,
        material: 'Mild steel',
        pts: [
          { x: 0, y: 0, z: 0, r: 5 },
          { x: 45, y: 0, z: 0, r: 5 },
          { x: 45, y: 35, z: 0, r: 5 },
        ],
      });
      await dispatchFileDrop(page, 'dropped-hook.json', samplePart, 'application/json');
      await page.waitForFunction(() => window.WB.part().name === 'Dropped hook');
      await page.locator('.steps .on[data-wsbtn="design"]').waitFor();
      assert.equal(await page.locator('#fileDropOverlay').isVisible(), false);
      assert.equal(await page.evaluate(() => window.WB.part().pts.length), 3);
      assert.ok(page.url().startsWith('app://wire-bender/index.html'));

      // 3. Dropping a G-code file loads it for preview in Control without starting or streaming
      const sampleGcode = '; Sample dropped program\nG21\nG90\nG1 X30 F1200\nG1 Z90 F1800\n';
      await dispatchFileDrop(page, 'dropped-job.nc', sampleGcode, 'text/plain');
      await page.waitForFunction(() => window.WBControl._G.job?.name === 'dropped-job.nc');
      await page.locator('.steps .on[data-wsbtn="control"]').waitFor();
      await page.locator('#jName').filter({ hasText: 'dropped-job.nc' }).waitFor();
      assert.equal(await page.evaluate(() => window.WBControl._G.job.state), 'ready');
      assert.equal(await page.evaluate(() => window.WBControl._G.job.sent), 0);
      assert.ok(page.url().startsWith('app://wire-bender/index.html'));

      // 4. Dropping an unsupported file shows a friendly message without disturbing existing state
      const partBefore = await page.evaluate(() => window.WB.part());
      await dispatchFileDrop(page, 'diagram.png', 'not-a-wire-part', 'image/png');
      await page.locator('#toast').filter({ hasText: /Unsupported file type.*\.png/ }).waitFor();
      assert.ok(page.url().startsWith('app://wire-bender/index.html'));
      assert.deepEqual(await page.evaluate(() => window.WB.part()), partBefore);
      assert.equal(await page.evaluate(() => window.WBControl._G.job?.name), 'dropped-job.nc');

      // 5. Navigation guard blocks file:// and external https:// navigations via will-navigate
      await app.evaluate(({ BrowserWindow }) => {
        const wc = BrowserWindow.getAllWindows()[0].webContents;
        wc._navGuardLog = [];
        wc.on('will-navigate', (ev, url) => {
          wc._navGuardLog.push({ url, defaultPrevented: ev.defaultPrevented });
        });
      });

      const fileNavBlocked = await app.evaluate(({ BrowserWindow }) => {
        const wc = BrowserWindow.getAllWindows()[0].webContents;
        const synthetic = {
          defaultPrevented: false,
          preventDefault() {
            this.defaultPrevented = true;
          },
        };
        wc.emit('will-navigate', synthetic, 'file:///C:/dropped-part.step');
        return synthetic.defaultPrevented;
      });
      assert.equal(fileNavBlocked, true, 'will-navigate should prevent file:// URLs');

      const appNavAllowed = await app.evaluate(({ BrowserWindow }) => {
        const wc = BrowserWindow.getAllWindows()[0].webContents;
        const synthetic = {
          defaultPrevented: false,
          preventDefault() {
            this.defaultPrevented = true;
          },
        };
        wc.emit('will-navigate', synthetic, 'app://wire-bender/index.html');
        return !synthetic.defaultPrevented;
      });
      assert.equal(appNavAllowed, true, 'will-navigate should allow app://wire-bender/index.html');

      await page.evaluate(() => {
        window.location.href = 'https://example.com/';
      });
      await page.waitForTimeout(250);
      assert.ok(
        page.url().startsWith('app://wire-bender/index.html'),
        `expected app URL to stay on index.html, got ${page.url()}`,
      );
      const navLog = await app.evaluate(
        ({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents._navGuardLog,
      );
      assert.ok(
        navLog.some((entry) => entry.url === 'https://example.com/' && entry.defaultPrevented),
        'will-navigate should prevent external https:// navigation',
      );

      // 6. Rapid window resizes flush cleanly to window-state.json on close
      const targetBounds = await app.evaluate(({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows()[0];
        win.setSize(980, 660);
        win.setSize(1040, 720);
        return win.getBounds();
      });
      // the X server applies the two resizes on its own schedule: wait until the window really is the last size
      for (let i = 0; i < 100; i++) {
        const b = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBounds());
        if (b.width === targetBounds.width && b.height === targetBounds.height) break;
        await page.waitForTimeout(50);
      }
      await page.waitForFunction(([w, h]) => window.innerWidth === w && window.innerHeight <= h, [
        targetBounds.width,
        targetBounds.height,
      ]);
      assert.deepEqual(errors, [], 'renderer errors');

      await app.close();
      app = null;

      const winState = JSON.parse(await readFile(join(profile, 'data', 'window-state.json'), 'utf8'));
      assert.equal(winState.width, targetBounds.width);
      assert.equal(winState.height, targetBounds.height);
      assert.equal(winState.width, 1040);
      assert.equal(winState.height, 720);
    } finally {
      await app?.close();
      await rm(profile, { recursive: true, force: true, maxRetries: 5 });
    }
  },
);
