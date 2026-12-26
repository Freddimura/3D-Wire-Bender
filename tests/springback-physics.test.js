/* The springback a first part is planned with, from the material data alone (physics in app/sim.js), held against a
   wire worked out here piece by piece: elastic and plastic, bent round the nozzle's edge by the pin, then let go. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSim } = require('./helpers');
const { legAngle } = require('../app/sim-kinematics.js');

const S = loadSim();
const RAD = Math.PI / 180;

/** The bending moment (N·mm) of a round wire at each curvature (1/mm): elastic up to its flow stress, then plastic. */
function momentTable(wireD, E, flow) {
  const r = wireD / 2,
    slices = 300,
    table = [];
  for (let i = 0; i <= 900; i++) {
    const curve = 10 ** (-5 + (5.2 * i) / 900);
    let moment = 0;
    for (let j = 0; j < slices; j++) {
      const y = ((j + 0.5) / slices) * r;
      moment += Math.min(E * curve * y, flow) * y * 4 * Math.sqrt(r * r - y * y) * (r / slices);
    }
    table.push([moment, curve]);
  }
  return table;
}
/** The curvature at a moment, read from the table */
function curvatureAt(table, moment) {
  if (moment <= table[0][0]) return (moment / table[0][0]) * table[0][1];
  let lo = 0,
    hi = table.length - 1;
  if (moment >= table[hi][0]) return Infinity;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (table[mid][0] > moment) hi = mid;
    else lo = mid;
  }
  const [m0, k0] = table[lo],
    [m1, k1] = table[hi];
  return k0 + ((k1 - k0) * (moment - m0)) / (m1 - m0);
}

/**
 * The wire from the pin, where its direction is `end` (rad), back to where it lies on the nozzle's edge, with the
 * pin pushing with `force` (N) square to it.
 * @returns {{dir: number, x: number, y: number, back: number} | null} the direction where it leaves the edge, that
 *   place seen from the pin's contact, and how far the free piece straightens when it is let go
 */
function freePiece(end, force, { table, EI, Rc }) {
  const ds = 0.005,
    push = [-Math.sin(end), Math.cos(end)];
  let x = 0,
    y = 0,
    dir = end,
    moment = 0,
    back = 0;
  while (dir > -0.5) {
    const curve = curvatureAt(table, moment);
    if (curve >= 1 / Rc) return { dir, x, y, back };
    const mid = dir - (curve * ds) / 2;
    x -= Math.cos(mid) * ds;
    y -= Math.sin(mid) * ds;
    dir -= curve * ds;
    const next = force * (-x * push[1] + y * push[0]);
    back += ((moment + next) / 2 / EI) * ds;
    moment = next;
  }
  return null;
}

/** One bend: the disc's travel, and the angle the wire keeps, when its direction at the pin is `end` (deg) */
function bendOnce(P, T, end) {
  const wireD = 2 * T.wr,
    E = T.sb.mp.E * 1000,
    EI = (E * Math.PI * wireD ** 4) / 64,
    table = momentTable(wireD, E, T.sb.ph.s.sf),
    dir = end * RAD,
    full = table.find(([, curve]) => curve >= 1 / T.Rc)[0];
  /* the pin's centre for a force, and how far it is off the pins' circle round the bend axis */
  const pinFor = (force) => {
    const free = freePiece(dir, force, { table, EI, Rc: T.Rc });
    if (!free) return null;
    const x = -T.rn + T.Rc * Math.sin(free.dir) - free.x + Math.sin(dir) * (T.hr + T.wr),
      y = T.Rc - T.Rc * Math.cos(free.dir) - free.y - Math.cos(dir) * (T.hr + T.wr);
    return { free, x, y, off: Math.hypot(x, y) - P.pinR };
  };
  /* less force has the longer arm */
  let lo = full / 60,
    hi = full / 3;
  for (let i = 0; i < 40; i++) {
    const mid = Math.sqrt(lo * hi),
      pin = pinFor(mid);
    if (!pin || pin.off > 0) lo = mid;
    else hi = mid;
  }
  const { free, x, y, off } = pinFor(hi);
  assert.ok(Math.abs(off) < 0.05, 'the pin is on its circle');
  const onEdge = (free.dir * T.Rc * full) / EI;
  return {
    disc: Math.atan2(y, x) / RAD + P.pinAng,
    keeps: (dir - free.back - onEdge) / RAD,
  };
}

test('the springback from material data is what a wire bent round the edge shows', () => {
  const P = S.cleanProfile(null);
  for (const [material, wireD] of [
    ['Mild steel', 1],
    ['Mild steel', 4],
    ['Stainless steel', 2],
    ['Music wire', 2],
    ['Aluminium', 3],
  ]) {
    const T = S.tooling(P, wireD, material);
    assert.equal(T.sb.src, 'physics');
    for (const end of [60, 90, 120]) {
      const { disc, keeps } = bendOnce(P, T, end),
        real = legAngle(disc, T, P) - keeps,
        planned = (T.sb.k / 100) * keeps + T.sb.c;
      assert.ok(
        Math.abs(planned / real - 1) < 0.12,
        `${material} ${wireD} mm, ${keeps.toFixed(0)}°: springs back ${real.toFixed(2)}°, planned with ${planned.toFixed(2)}°`,
      );
    }
  }
});
