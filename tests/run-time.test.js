/* The run time a plan shows (runTime in app/sim-moves.js) is the time its G-code takes on a board that speeds up and
   slows down with the accelerations this machine is set to. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { examplePart, loadExamples, loadSim } = require('./helpers');
const { ACCEL, runTime } = require('../app/sim-moves.js');
const { expected } = require('../app/machine-settings.js');

const S = loadSim();
const P = S.cleanProfile(null);
const near = (value, want, by = 1e-9, what = '') =>
  assert.ok(Math.abs(value - want) <= by, `${what} ${value}, not ${want}`);

test('the accelerations are the ones the first setup gives the board', () => {
  const settings = expected(P),
    setting = (n) => settings.find(([number]) => number === n)[2];
  assert.deepEqual(ACCEL, { X: setting(120), Y: setting(121), Z: setting(122), A: setting(123) });
});

test('a long move loses the time to get to its speed, a short one never gets there', () => {
  const feed = (mm, more = {}) => ({
    ax: 'X',
    from: 0,
    to: mm,
    F: 6000,
    start: { X: 0, Y: 0, Z: 0, A: 0 },
    ...more,
  });
  /* 100 mm/s with 200 mm/s²: half a second and 25 mm to speed up, and the same to slow down */
  near(runTime(feed(200)), 2 + 0.5);
  near(runTime(feed(50)), 1);
  near(runTime(feed(8)), 2 * Math.sqrt(8 / 200));
  near(runTime(feed(200, { dwell: 300 })), 2.5 + 0.3);
  assert.equal(runTime(feed(0)), 0);
  /* the axis that needs the longest to get to its speed holds the others back */
  near(runTime(feed(200, { dur: 2, also: { A: [0, 90], Z: [0, 10] } })), 2.5);
  near(runTime(feed(20, { dur: 2, also: { A: [0, 288] } })), 2 + 144 / 720);
});

/** The seconds a G-code program takes: every line from rest to rest, each axis within its acceleration */
function timeOf(gcode) {
  const at = { X: 0, Y: 0, Z: 0, A: 0 };
  let speed = 0,
    time = 0;
  for (const line of gcode.split('\n')) {
    const code = line.replace(/;.*|\(.*?\)/g, ''),
      words = [...code.matchAll(/([XYZA])(-?[\d.]+)/g)].map((m) => [m[1], +m[2]]);
    if (/^G92 /.test(code)) for (const [axis, v] of words) at[axis] = v;
    if (!/^G1 /.test(code)) continue;
    speed = +(/F([\d.]+)/.exec(code) || [0, speed * 60])[1] / 60;
    const way = words.map(([axis, v]) => [axis, Math.abs(v - at[axis])]),
      path = Math.hypot(...way.map(([, d]) => d));
    for (const [axis, v] of words) at[axis] = v;
    if (path < 1e-9) continue;
    const accel = Math.min(...way.map(([axis, d]) => (ACCEL[axis] * path) / Math.max(d, 1e-9)));
    time +=
      (speed * speed) / accel <= path ? path / speed + speed / accel : 2 * Math.sqrt(path / accel);
  }
  return time;
}

test('the run time of a plan is the time its G-code takes', () => {
  for (const { n } of loadExamples()) {
    const R = S.plan(examplePart(S, P, n), P, { optimize: false });
    near(S.summarize(R).time / timeOf(S.gcode(R)), 1, 0.01, n);
  }
});
