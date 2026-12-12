/* global document */
/* The E-stop, a driver alarm and the lid on the built-in GRBL and feed monitor simulators: each one stops a
   running program, a jog, the homing search and $H, shows in the app, and blocks every resume and move until it
   is cleared. The lid switch is not fitted yet, so the "no lid" state is checked too. See ../interlock-scenarios.js. */
const test = require('node:test');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { launch } = require('./helpers');
const { INPUTS, prepare, scenario, lidNotFitted } = require('../interlock-scenarios');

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

/* every input in a running program, a jog and the homing search, as the app sees them in its status; and the
   E-stop right after a jog starts (it is read from that status, so it cannot come earlier) */
const CASES = [];
for (const context of ['run', 'jog', 'search'])
  for (const input of Object.keys(INPUTS)) CASES.push({ input, context, timing: 'seen' });
CASES.push({ input: 'estop', context: 'jog', timing: 'early' });

test(
  'E-stop, driver alarm and lid stop every kind of motion on the simulators',
  { timeout: 300_000 },
  (t) =>
    onSimulators(async (page) => {
      await t.test('lid switch not fitted: no lid shown, nothing blocked', () =>
        lidNotFitted(page),
      );
      for (const c of CASES)
        await t.test(`${c.input} during ${c.context} (${c.timing})`, () =>
          scenario(page, c.input, c.context, c.timing),
        );
    }),
);
