/* Rod changes on the built-in simulators: no part may get the joint between two rods inside it, scrap waits for the
   next rod, and the end of every rod is noticed. The machine is made short (rods of 300 mm, 150 mm from the wire
   sensor to the nozzle), so a run takes seconds. */
/* global window, document */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { open, skipTour } = require('./helpers');
const { prepare, homeFirst } = require('../interlock-scenarios');

const SHORT = { simSlip: 0, simRod: 300, rodLen: 300, sensorToExit: 150, toX2: 20, toX1: 60 };

/** The app with both simulators connected and homed, on the short machine. `push`: rods through one another */
async function machine(run, change = {}) {
  const { page, errors, url, close } = await open();
  try {
    await page.goto(url);
    await skipTour(page);
    await page.locator('[data-wsbtn="control"]').click();
    await page.evaluate((settings) => Object.assign(window.WBFeed.FC, settings), {
      ...SHORT,
      ...change,
    });
    await page.locator('#hSim').click();
    await prepare(page);
    await homeFirst(page);
    await run(page);
    assert.deepEqual(errors, []);
  } finally {
    await close();
  }
}

/**
 * Makes one flat part of `length` mm and answers each question on the way with Continue, after pushing a rod in
 * where the app asks for one.
 * @returns the titles of the questions, the state of the part, and where the simulated wire is
 */
async function make(page, length, { answer = '#fmGo' } = {}) {
  await page.evaluate((mm) => {
    window.WBControl.load('part.nc', `G21\nG90\nG92 X0\nG1 X${mm} F6000\nG92 X0\n`, {
      calibration: true,
    });
    window.WBControl.machine.startJob(false);
  }, length);
  const asked = [];
  for (;;) {
    const now = await page
      .waitForFunction(
        () => {
          const box = document.querySelector('#fmOv:not([hidden])'),
            state = window.WBControl._G.job.state;
          if (box) return { title: box.querySelector('h3').textContent, text: box.textContent };
          return state === 'done' || state === 'stopped' ? { state } : null;
        },
        null,
        { timeout: 60_000 },
      )
      .then((handle) => handle.jsonValue());
    if (now.state) {
      const wire = await page.evaluate(() => ({
        fed: window.WBFeed.fed(),
        joint: window.WBFeed.RT.joint,
        left: window.WBFeed.FM.sim.rodLeft,
      }));
      return { asked, state: now.state, ...wire };
    }
    asked.push(now.title);
    if (now.title === 'Change the rod') await page.locator('#fmSimIns').click();
    await page.locator(answer).click();
    await page.waitForFunction(() => document.querySelector('#fmOv').hidden);
  }
}
const near = (value, want, by = 6) =>
  assert.ok(Math.abs(value - want) <= by, `${value} is not about ${want}`);

test(
  'a part that would hold the expected joint waits, and scrap goes out first',
  { timeout: 120_000 },
  () =>
    machine(async (page) => {
      const first = await make(page, 200);
      assert.deepEqual(first.asked, []);
      /* 200 mm fed: the rod ends after 100 more, its joint is at the nozzle after 250. The part needs 280 */
      const part = await make(page, 280);
      assert.deepEqual(part.asked, [
        'The rod ends in this part',
        'Change the rod',
        'Cut off the scrap',
        'Change the rod',
      ]);
      assert.equal(part.state, 'done');
      /* the first rod's joint at 450 mm, 3 mm past it, then the part: all of it from the second rod */
      near(part.fed, 453 + 280);
      /* and the end of the second rod is noticed too: it was pushed in at about 322 mm, so it ends at 622 */
      near(part.joint, 622 + 150, 12);
      assert.deepEqual(
        (await page.evaluate(() => window.msgs)).filter((m) => /slipped/.test(m)),
        [],
      );
    }),
);

test(
  'a rod that ends sooner than expected: the part with the joint stops',
  { timeout: 120_000 },
  () =>
    machine(async (page) => {
      /* half a rod was in the machine when the app started to count */
      await page.evaluate(() => {
        window.WBFeed.FM.sim.rodLeft = 150;
      });
      const part = await make(page, 320, { answer: '#fmStop' });
      assert.deepEqual(part.asked, ['Rod joint in this part']);
      assert.equal(part.state, 'stopped');
      near(part.fed, 150, 8);
    }),
);

test(
  'scrap waits for the next rod, and the end of the rod after it is noticed',
  { timeout: 120_000 },
  () =>
    machine(async (page) => {
      /* ends 10 mm after the rod's tail has passed the sensor */
      assert.deepEqual((await make(page, 310)).asked, []);
      const second = await make(page, 200);
      /* the second change belongs to the second rod: it was pushed in at about 322 mm and ends at 622 */
      assert.deepEqual(second.asked, ['Change the rod', 'Cut off the scrap', 'Change the rod']);
      assert.equal(second.state, 'done');
      near(second.fed, 453 + 200);
      assert.ok(second.joint > second.fed, `the second rod's joint is known: ${second.joint}`);
    }),
);

test(
  'a joint that is out of the nozzle is forgotten, so the next rod end counts',
  { timeout: 120_000 },
  () =>
    machine(async (page) => {
      await make(page, 290);
      /* 160 mm to the joint: this part ends before it, and the next one goes past it only by accepting it */
      assert.deepEqual((await make(page, 100)).asked, ['Change the rod']);
      const third = await make(page, 58);
      assert.deepEqual(third.asked, []);
      /* 2 mm to the joint: fed out by hand */
      await page.evaluate(() => window.WBControl.machine.send('G91G1X5F2000'));
      await page.waitForFunction(
        () => window.WBFeed.RT.joint == null && window.WBControl._G.st === 'Idle',
      );
      const last = await make(page, 230);
      assert.deepEqual(last.asked, ['Change the rod']);
      assert.equal(last.state, 'done');
    }),
);

/**
 * Runs a program whose last feed also moves the pins (and the head), answers the questions, and notes where the
 * simulated machine was meanwhile, in the program's numbers: [wire, pins, head].
 */
async function along(page, lines) {
  await page.evaluate((text) => {
    const sim = window.WBControl._sim,
      tick = sim.tick.bind(sim),
      start = sim.pos[0];
    window.path = [];
    sim.tick = () => {
      tick();
      window.path.push([sim.pos[0] - start, sim.pos[1] - sim.wco[1], sim.pos[3] - sim.wco[3]]);
    };
    window.WBControl.load('part.nc', text, { calibration: true });
    window.WBControl.machine.startJob(false);
  }, lines.join('\n'));
  const asked = [];
  for (;;) {
    const now = await page
      .waitForFunction(
        () => {
          const box = document.querySelector('#fmOv:not([hidden]) h3');
          if (box)
            return {
              title: box.textContent,
              at: window.path.at(-1),
              tail: window.WBFeed.RT.Fs,
            };
          return window.WBControl._G.job.state === 'done' ? { path: window.path } : null;
        },
        null,
        { timeout: 60_000 },
      )
      .then((handle) => handle.jsonValue());
    if (now.path) return { asked, path: now.path };
    asked.push(now);
    await page.locator('#fmSimIns').click();
    await page.locator('#fmGo').click();
    await page.waitForFunction(() => document.querySelector('#fmOv').hidden);
  }
}
/** The moments of the last feed (from `x0` to `x1` mm of wire), each held against the straight way between its ends */
function onTheWay(path, x0, x1, from, to) {
  const during = path.filter(([x]) => x > x0 + 0.01 && x < x1 - 0.01);
  assert.ok(during.length > 3, `${during.length} moments of the line seen`);
  for (const [x, ...axes] of during)
    axes.forEach((v, i) => {
      const want = from[i] + ((to[i] - from[i]) * (x - x0)) / (x1 - x0);
      assert.ok(Math.abs(v - want) < 0.06, `at ${x} mm of wire axis ${i} is at ${v}, not ${want}`);
    });
}

test(
  'a feed that lowers the pins stays on its way when the rod ends in it and when the rod is changed in it',
  { timeout: 120_000 },
  () =>
    machine(
      async (page) => {
        const { asked, path } = await along(page, [
          'G21',
          'G90',
          'G92 X0',
          'G1 Y10 F1200',
          'G1 X99 F6000',
          /* the rod's tail passes the sensor after 100 mm */
          'G1 X103 Y0 F300 ; pins down + feed',
          'G1 Y8 F1200',
          'G1 X110 F6000',
          /* and is past the rear rolls after 120: the program waits for the next rod at 122 */
          'G1 X130 Y0 A40 F600 ; pins down + feed + turn head',
          'G92 X0',
        ]);
        assert.deepEqual(
          asked.map((q) => q.title),
          ['Change the rod'],
        );
        near(asked[0].at[0], 122, 0.5);
        /* the probe move of the first of them stopped exactly at the tail */
        near(asked[0].tail, 100, 0.6);
        onTheWay(path, 99, 103, [10, 0], [0, 0]);
        onTheWay(path, 110, 130, [8, 0], [0, 40]);
      },
      { simRod: 100, rodLen: 100 },
    ),
);
