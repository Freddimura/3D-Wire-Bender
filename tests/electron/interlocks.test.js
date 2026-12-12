/* global document */
/* The E-stop, a driver alarm and the lid on the built-in GRBL and feed monitor simulators: each one stops a
   running program, a jog, the homing search and $H, shows in the app, and blocks every resume and move until it
   is cleared. The lid switch is not fitted yet, so the "no lid" state is checked too. See ../interlock-scenarios.js. */
const test = require('node:test');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { launch } = require('./helpers');
const {
  INPUTS,
  prepare,
  scenario,
  lidNotFitted,
  homingRefusedUnderAlarm,
} = require('../interlock-scenarios');

/** launch the app on the simulators, connected and prepared, and hand the page to fn */
async function onSimulators(fn) {
  const profile = await mkdtemp(join(tmpdir(), 'wire-bender-interlocks-'));
  let app;
  try {
    app = await launch(profile);
    const page = await app.firstWindow({ timeout: 20_000 });
    page.setDefaultTimeout(15_000);
    await page.addInitScript(() => {
      document.addEventListener('DOMContentLoaded', () => document.querySelector('#hSim').click());
    });
    await page.reload();
    await page.locator('[data-wsbtn="control"]').click();
    await prepare(page);
    await fn(page);
  } finally {
    await app?.close();
    await rm(profile, { recursive: true, force: true });
  }
}

/* every input in a running program, a jog, the homing search and $H: once the app's status shows the motion
   ('seen'), and for a jog and $H also right after it started, before the next status report ('early') */
const CASES = [];
for (const context of ['run', 'jog', 'search', 'home'])
  for (const timing of context === 'jog' || context === 'home' ? ['seen', 'early'] : ['seen'])
    for (const input of Object.keys(INPUTS)) CASES.push({ input, context, timing });

test(
  'E-stop, driver alarm and lid stop every kind of motion on the simulators',
  { timeout: 480_000 },
  (t) =>
    onSimulators(async (page) => {
      await t.test('lid switch not fitted: no lid shown, nothing blocked', () =>
        lidNotFitted(page),
      );
      await t.test('homing is not accepted while a driver alarm is active', () =>
        homingRefusedUnderAlarm(page),
      );
      for (const c of CASES)
        await t.test(`${c.input} during ${c.context} (${c.timing})`, () =>
          scenario(page, c.input, c.context, c.timing),
        );
    }),
);
