/* global document, window */
/* Control › Machine tests…: a setting counts as written only when the board accepted it and reads it back, and
   a test move on Y, Z or A needs a homed machine. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { launch } = require('./helpers');

test('Machine tests report a setting the board did not take', { timeout: 90_000 }, async () => {
  const profile = await mkdtemp(join(tmpdir(), 'wire-bender-mtest-'));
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
    await page.waitForFunction(
      () => window.WBControl?.connected && window.WBControl._G.st === 'Alarm',
    );
    await page.evaluate(() => {
      const { machine } = window.WBControl;
      machine.send('$X');
      machine.send('$$');
      /* what the board gets instead of the next "$101=": a line it refuses, or one it accepts */
      const { link } = window.WBControl._G;
      const write = link.write.bind(link);
      link.write = (bytes) => {
        const line = new TextDecoder().decode(bytes);
        const swap = window.swapLine && line.startsWith('$101=');
        write(swap ? new TextEncoder().encode(window.swapLine) : bytes);
      };
    });
    await page.waitForFunction(
      () => window.WBControl._G.st === 'Idle' && window.WBControl._G.settings[101] != null,
    );
    const before = await page.evaluate(() => +window.WBControl._G.settings[101]);

    /* move 10 mm, measured 9.9 mm: write the corrected $101 and return what the app says about it */
    const write = async (swapLine) => {
      await page.evaluate((line) => {
        window.swapLine = line;
        window.said = [];
        const msg = window.WBMsg;
        window.WBMsg = (text, opt) => {
          window.said.push(text);
          return msg(text, opt);
        };
      }, swapLine);
      await page.locator('#mtMY').fill('9.9');
      await page.locator('#mtWY').click();
      await page.locator('#askOk').click();
      await page.waitForFunction(() => window.said.some((t) => /written/i.test(t)));
      return page.evaluate(() => window.said.find((t) => /written/i.test(t)));
    };
    await page.evaluate(() => window.WBTests.open());

    assert.match(await write('$999=1\n'), /not written\. \$101=[\d.]+ was refused/);
    assert.equal(await page.locator('#mtMY').inputValue(), '9.9', 'the measurement stays');

    assert.match(await write('G21\n'), /not written\. \$101 reads back as/);

    assert.equal(await write(''), 'Settings written and read back.');
    const after = await page.evaluate(() => +window.WBControl._G.settings[101]);
    assert.ok(Math.abs(after - (before * 10) / 9.9) < 0.01, `${before} became ${after}`);
  } finally {
    if (app) await app.close();
    await rm(profile, { recursive: true, force: true });
  }
});

test('Machine tests move Y, Z and A only on a homed machine', { timeout: 90_000 }, async () => {
  const profile = await mkdtemp(join(tmpdir(), 'wire-bender-mtest-'));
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
    await page.waitForFunction(
      () => window.WBControl?.connected && window.WBControl._G.st === 'Alarm',
    );
    /* unlocked, not homed: the board reports Z 0 wherever the disc stands */
    await page.evaluate(() => {
      window.WBControl.machine.send('$X');
      window.moves = [];
      window.said = [];
      const { link } = window.WBControl._G;
      const write = link.write.bind(link);
      link.write = (bytes) => {
        const line = new TextDecoder().decode(bytes);
        if (/^G1/.test(line)) window.moves.push(line.trim());
        write(bytes);
      };
      const msg = window.WBMsg;
      window.WBMsg = (text, opt) => {
        window.said.push(text);
        return msg(text, opt);
      };
    });
    await page.waitForFunction(() => window.WBControl._G.st === 'Idle');
    assert.equal(await page.evaluate(() => window.WBControl._G.homed), false);
    await page.evaluate(() => window.WBTests.open());

    for (const axis of ['Y', 'Z', 'A']) {
      await page.locator(`[data-mts="${axis}"]`).click();
      await page.waitForFunction(() => window.said.length > 0);
      assert.match(await page.evaluate(() => window.said.pop()), /not homed.*Home first/, axis);
    }
    /* the backlash test sits in a folded section */
    await page.locator('[data-mtl="Z"]').evaluate((button) => {
      button.closest('details').open = true;
    });
    await page.locator('[data-mtl="Z"]').click();
    await page.waitForFunction(() => window.said.length > 0);
    assert.match(await page.evaluate(() => window.said.pop()), /not homed/, 'backlash');
    assert.deepEqual(await page.evaluate(() => window.moves), []);
  } finally {
    if (app) await app.close();
    await rm(profile, { recursive: true, force: true });
  }
});
