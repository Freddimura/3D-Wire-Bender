/* A part that is stopped on the simulator and finished by the resume program (Control's run screen). What the simulated
   machine really did, from the first start to the end, is recorded, and the separate machine of the Node tests
   (wire-machine.js) bends a wire by it. */
/* global window, document */
const test = require('node:test');
const assert = require('node:assert/strict');
const { open, skipTour, openExample } = require('./helpers');
const { distanceTo, run } = require('../wire-machine');

const EXAMPLE = 'Cable hook';
const AXES = 'XYZA';

/* the example on the simulator, homed, its program started and past the first prompt; the way of the machine is
   recorded, and stopAt(axis, value) presses Stop when an axis passes a value (X = the wire fed since the start). Not
   before a report says that the machine runs: a report from the prompt before that is still on its way would end Stop's
   wait for the standstill too early */
async function started(page, url) {
  await page.goto(url);
  await skipTour(page);
  await openExample(page, EXAMPLE);
  await page.locator('[data-wsbtn="program"]').click();
  await page.waitForFunction(
    (name) => window.WBProgram?.planCurrent() && window.WBProgram.plan().part.name === name,
    EXAMPLE,
  );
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
  /* the feed has no home: a part starts wherever it is */
  await jog(page, 'X', 7);
  await page.locator('[data-wsbtn="program"]').click();
  await page.locator('#pSend').click();
  await page.getByRole('button', { name: 'Looks right — send' }).click();
  await page.evaluate(() => {
    const { _sim: sim, machine } = window.WBControl,
      tick = sim.tick.bind(sim),
      start = sim.pos[0],
      record = (window.record = { way: [], stopAt: null });
    sim.tick = () => {
      tick();
      const at = sim.pos.slice(0, 4).map((v, i) => v - (i ? sim.wco[i] : start)),
        last = record.way.at(-1);
      if (!last || at.some((v, i) => v !== last[i])) record.way.push(at);
      const { stopAt } = record;
      if (stopAt && at[stopAt.axis] > stopAt.slowFrom) sim.ov[0] = 20;
      if (stopAt && at[stopAt.axis] > stopAt.value && window.WBControl._G.st === 'Run') {
        record.stopAt = null;
        machine.stopJob();
      }
    };
  });
  await start(page);
  await pass(page, /Fit tooling set/);
}
/* Start, through the list "Before starting" */
async function start(page) {
  await page.locator('#rStart').click();
  const list = page.getByRole('dialog', { name: 'Before starting' });
  await list.waitFor();
  for (const box of await list.getByRole('checkbox').all()) await box.check();
  const ticks = await list.getByRole('checkbox').evaluateAll((all) => all.map((b) => b.ariaLabel));
  await list.getByRole('button', { name: 'Start', exact: true }).click();
  return ticks;
}
async function pass(page, prompt) {
  await page.locator('#rPText').filter({ hasText: prompt }).waitFor({ timeout: 60_000 });
  await page.locator('#rResume').click();
}
/* the machine goes slowly on the last bit before (slowFrom; without it from now on), so that a busy page doesn't miss
   the move */
const stopAt = (page, axis, value, slowFrom = -Infinity) =>
  page.evaluate(
    (at) => {
      window.record.stopAt = at;
    },
    { axis: AXES.indexOf(axis), value, slowFrom },
  );
async function stopped(page) {
  await page.waitForFunction(() => window.WBControl._G.job.state === 'stopped', null, {
    timeout: 60_000,
  });
  /* the reset at the end of Stop: idle, and still homed */
  await page.waitForFunction(() => window.WBControl._G.st === 'Idle' && window.WBControl._G.homed);
  await page.locator('#rResumeC').waitFor();
}
const card = (page) =>
  page.evaluate(() => {
    const text = (id) => document.getElementById(id).textContent;
    return {
      where: text('rResAt'),
      note: text('rResNote'),
      ready: !document.getElementById('rResGo').disabled,
    };
  });
/* a jog to its end: it takes a moment, which can fall between two status reports */
async function jog(page, axis, by) {
  await page.evaluate(
    ([k, d]) => window.WBControl.machine.send(`$J=G91G21${k}${d}F1200`),
    [axis, by],
  );
  await page.waitForFunction(
    ([i, to]) => {
      const { _G: board, _sim: sim } = window.WBControl;
      return board.st === 'Idle' && Math.abs(board.mpos[i] - to) < 0.01 && sim.st === 'Idle';
    },
    [
      AXES.indexOf(axis),
      by + (await page.evaluate((i) => window.WBControl._G.mpos[i], AXES.indexOf(axis))),
    ],
  );
}

test(
  'a part that is stopped in a bend, and again in a feed, is finished as drawn',
  { timeout: 180_000 },
  async () => {
    const { page, errors, url, close } = await open();
    try {
      await started(page, url);
      await stopAt(page, 'Z', 40);
      await stopped(page);
      const inBend = await card(page);
      assert.match(inBend.where, /^Stopped in “Bend 1, bending”, with [\d.]+ mm of wire fed/);
      assert.match(inBend.note, /^It is in the middle of a bend: don't move the pins/);
      assert.equal(inBend.ready, true);
      /* the board forgot G92 with the reset; the plan's place is exact all the same */
      const { place, fed } = await page.evaluate(() => {
        const { job } = window.WBControl._G;
        return { place: job.stop, fed: window.record.way.at(-1) };
      });
      for (const [i, axis] of ['X', 'Y', 'Z', 'A'].entries())
        assert.ok(Math.abs(place[axis] - fed[i]) < 0.002, `${axis}: ${place[axis]}, ${fed[i]}`);

      await page.locator('#rResGo').click();
      await page
        .locator('#rName')
        .filter({ hasText: / \(from bend 1\)$/ })
        .waitFor();
      await page.locator('#rResumeC').waitFor({ state: 'hidden' });
      const ticks = await start(page);
      assert.equal(ticks[1], 'The part made so far is still in the machine, untouched');
      await pass(page, /^Resuming at bend 1\./);

      /* the feed after the first bend; then the operator turns the disc and the head out of the way */
      await stopAt(page, 'X', place.X + 8);
      await stopped(page);
      const inFeed = await card(page);
      assert.match(inFeed.where, /^Stopped in “Bend 2, .*feed/);
      assert.deepEqual([inFeed.note, inFeed.ready], ['', true]);
      await jog(page, 'Z', 12);
      await jog(page, 'A', -8);
      await page.locator('#rResGo').click();
      await start(page);
      /* on the way back the machine is not held against the plan: it is not on it yet */
      await page
        .locator('#rPText')
        .filter({ hasText: /^Resuming at bend 2\./ })
        .waitFor();
      assert.equal(await page.evaluate(() => !!window.WBControl._G.job.locOk), false);
      await pass(page, /^Resuming at bend 2\./);
      await pass(page, /Cut the part off/);
      await page
        .locator('#rState')
        .filter({ hasText: /^Done$/ })
        .waitFor();
      await page.locator('#rResumeC').waitFor({ state: 'hidden' });
      assert.equal(await page.evaluate(() => window.WBControl._G.job.errors), 0);

      const { way, plan } = await page.evaluate(() => {
          const { rev, T, P, bends } = window.WBProgram.plan(),
            { pts } = window.WB.part();
          return { way: window.record.way, plan: { pts, rev, T, P, bends: bends.length } };
        }),
        lines = way.map(([X, Y, Z, A]) => `G1 X${X} Y${Y} Z${Z} A${A} F600`),
        machine = run(lines.join('\n'), plan.T, plan.P),
        points = plan.rev ? plan.pts.slice().reverse() : plan.pts,
        off = distanceTo(machine, points, (i) => Math.max(plan.T.Rc, points[i].r || 0));
      assert.equal(machine.strokes.length, plan.bends, 'bends');
      assert.deepEqual(machine.trouble, []);
      assert.ok(off < 0.02, `${off.toFixed(3)} mm from the drawing`);
      assert.deepEqual(errors, [], 'page errors');
    } finally {
      await close();
    }
  },
);

test(
  'the resume program is made for where the machine stands, and only while its position is known',
  { timeout: 150_000 },
  async () => {
    const { page, errors, url, close } = await open();
    try {
      await started(page, url);
      /* in the last feed, before the tail is out; at full speed up to the last bend */
      const whole = await page.evaluate(() => window.WBProgram.plan().U);
      await stopAt(page, 'X', whole - 6, whole - 25);
      await stopped(page);
      assert.match((await card(page)).where, /^Stopped in “Tail feed/);

      await page.locator('#rResGo').click();
      const preflight = page.getByRole('dialog', { name: 'Before starting' });
      const moved = preflight.getByText(/^The machine moved since the resume program was made/);
      await page.locator('#rStart').click();
      await preflight.waitFor();
      assert.equal(await moved.count(), 0);
      await preflight.getByRole('button', { name: 'Cancel', exact: true }).click();

      /* a jog after it was made: Start is refused until it is made again */
      await jog(page, 'Z', 5);
      await page.locator('#rStart').click();
      await preflight.waitFor();
      await moved.filter({ hasText: 'made (Z ' }).waitFor();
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
      await page.locator('#rResumeC').waitFor();
      await page.locator('#rResGo').click();
      await page.locator('#rResumeC').waitFor({ state: 'hidden' });
      await page.locator('#rStart').click();
      await preflight.waitFor();
      assert.equal(await moved.count(), 0);
      await preflight.getByRole('button', { name: 'Cancel', exact: true }).click();

      /* the wire has to be where it was: nothing in the program can put it back */
      await jog(page, 'X', 1.5);
      await page.locator('#rResNote').filter({ hasText: 'fed 1.50 mm on since' }).waitFor();
      assert.equal((await card(page)).ready, false);
      await jog(page, 'X', -1.5);
      await page.locator('#rResumeC').waitFor({ state: 'hidden' });

      /* stopped again before it goes on: the place it was made for still counts */
      await page.evaluate(() => window.WBControl.machine.startJob(false));
      await page
        .locator('#rPText')
        .filter({ hasText: /^Resuming after the last bend\./ })
        .waitFor();
      await page.locator('#rStop').click();
      await stopped(page);
      assert.match((await card(page)).where, /^Stopped in “Tail feed/);
      assert.equal((await card(page)).ready, true);

      /* a driver alarm or the E-stop: nobody knows where the wire is, also after homing again. The program that is
         loaded already is no good any more */
      await page.locator('#rResGo').click();
      await page.locator('#rResumeC').waitFor({ state: 'hidden' });
      await page.evaluate(() => window.WBControl.machine.forgetHome());
      await page.locator('#rResNote').filter({ hasText: "doesn't know where exactly" }).waitFor();
      assert.deepEqual(await card(page), {
        where: '',
        note: await page.locator('#rResNote').textContent(),
        ready: false,
      });
      await page.evaluate(() => {
        window.WBControl.machine.home();
      });
      await page.getByRole('button', { name: 'Within 30°: home' }).click();
      await page.waitForFunction(
        () => window.WBControl._G.homed && window.WBControl._G.st === 'Idle',
        null,
        { timeout: 60_000 },
      );
      assert.equal((await card(page)).ready, false);
      await page.locator('#rStart').click();
      await preflight.getByText(/^The machine lost its position since the part stopped/).waitFor();
      assert.equal(
        await preflight.getByRole('button', { name: 'Start', exact: true }).isDisabled(),
        true,
      );
      assert.deepEqual(errors, [], 'page errors');
    } finally {
      await close();
    }
  },
);
