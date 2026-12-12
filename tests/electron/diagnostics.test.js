/* global document, window */
'use strict';

/* Crash catcher: an uncaught error tells the user and lands in the diagnostics report; a page crash is logged
   by the desktop shell, the window offers to reload, and the report saved after the reload lists the crash. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, readFile, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { launch, seedSettings } = require('./helpers');

// every call into the main process gets a deadline, so a stuck step fails with its name instead of hanging the job
function within(ms, what, promise) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_r, no) => {
      timer = setTimeout(() => no(new Error(what + ': no answer within ' + ms + ' ms')), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

test(
  'Uncaught errors and page crashes end up in Save diagnostics',
  { timeout: 90_000 },
  async (t) => {
    const step = (what) => t.diagnostic(what);
    const profile = await mkdtemp(join(tmpdir(), 'wire-bender-diag-'));
    let app;
    try {
      await seedSettings(profile, { 'wirecam.firstRunTour': 'dismissed' });
      step('launch');
      app = await launch(profile);
      const page = await app.firstWindow({ timeout: 20_000 });
      page.setDefaultTimeout(15_000);
      await page.waitForLoadState('load');
      await page.waitForFunction(() => Boolean(window.WB && window.WBControl && window.WBDiag));

      // the native dialogs answer themselves: the save dialog picks a file, the crash dialog picks Reload
      const out = join(profile, 'report.json');
      step('stub dialogs');
      await within(
        10_000,
        'stub dialogs',
        app.evaluate(({ dialog }, file) => {
          dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
          global.__crashDialogs = 0;
          dialog.showMessageBoxSync = () => {
            global.__crashDialogs++;
            return 0;
          };
        }, out),
      );

      // 1. an uncaught error: the user is told, with a button that saves the report
      step('uncaught error');
      await page.evaluate(() =>
        setTimeout(() => {
          throw new Error('diag test boom');
        }, 0),
      );
      const toast = page.locator('#toast');
      await toast.waitFor({ state: 'visible' });
      assert.match(await toast.textContent(), /Something went wrong in the app \(.*diag test boom/);
      step('save report');
      await toast.getByRole('button', { name: 'Save report' }).click();
      await page.waitForFunction(() =>
        /Diagnostics saved/.test(document.getElementById('sline').textContent),
      );
      const rep = JSON.parse(await readFile(out, 'utf8'));
      assert.equal(rep.app, 'Wire Bender diagnostics');
      assert.equal(rep.desktop, true);
      assert.ok(
        rep.errors.some((e) => /diag test boom/.test(e.msg)),
        'the error is in the report',
      );
      assert.equal(rep.sources.control.connected, false);
      assert.equal(rep.sources.control.state, 'Disconnected');
      assert.ok(rep.settings['wirecam.firstRunTour'] !== undefined, 'settings are in the report');

      // 2. the page process crashes: logged, the window offers to reload, the report lists the crash
      step('crash the page');
      // kill the page's process from outside, as a crash would (forcefullyCrashRenderer is ignored on some machines)
      await within(
        10_000,
        'crash the page',
        app.evaluate(({ BrowserWindow }) =>
          process.kill(BrowserWindow.getAllWindows()[0].webContents.getOSProcessId(), 'SIGKILL'),
        ),
      );
      step('wait for the reload');
      // Playwright drops a crashed page, so the reloaded page is read through the main process
      const inPage = (js) =>
        Promise.race([
          app.evaluate(
            ({ BrowserWindow }, code) =>
              BrowserWindow.getAllWindows()[0].webContents.executeJavaScript(code),
            js,
          ),
          new Promise((_r, no) => setTimeout(() => no(new Error('no answer')), 2000)),
        ]);
      const until = Date.now() + 40_000;
      for (;;) {
        const ready = await inPage('Boolean(window.WBDiag && window.WBControl)').catch(() => false);
        if (ready) break;
        if (Date.now() > until) {
          // say what the window is doing, so a CI failure can be read from the log
          const state = await within(
            5_000,
            'window state',
            app.evaluate(({ BrowserWindow }) => {
              const w = BrowserWindow.getAllWindows()[0];
              return (
                w && {
                  dialogs: global.__crashDialogs,
                  crashed: w.webContents.isCrashed(),
                  loading: w.webContents.isLoading(),
                  url: w.webContents.getURL(),
                }
              );
            }),
          ).catch((e) => String(e));
          const log = await readFile(join(profile, 'data', 'logs', 'crash.log'), 'utf8').catch(
            () => 'no crash log',
          );
          assert.fail(
            'the window did not reload after the crash: ' + JSON.stringify(state) + ' ' + log,
          );
        }
        await new Promise((r) => setTimeout(r, 200));
      }
      step('check the crash log');
      assert.equal(
        await within(
          10_000,
          'count crash dialogs',
          app.evaluate(() => global.__crashDialogs),
        ),
        1,
      );
      const log = await readFile(join(profile, 'data', 'logs', 'crash.log'), 'utf8');
      assert.match(log, /"kind":"page"/);
      const after = await inPage('window.WBDiag.report()');
      assert.equal(after.crashes.length, 1);
      assert.ok(
        after.errors.some((e) => /diag test boom/.test(e.msg)),
        'errors survive the reload',
      );
    } finally {
      if (app)
        await within(10_000, 'close', app.close()).catch(() => app.process().kill('SIGKILL'));
      await rm(profile, { recursive: true, force: true });
    }
  },
);
