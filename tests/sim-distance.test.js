/* Equivalence tests for the collision distance engine (sim-distance.js), stationary-group caching,
   cached insight(), recorded whole-part search replay, and Monte Carlo tolPredict(). */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadExamples, loadSim } = require('./helpers');
const Dist = require('../app/sim-distance.js');

/* Reference brute-force golden-section distance from a segment to a box or axis-aligned cylinder. */
function refPointDist(x, y, z, q) {
  if (q.t === 'box') {
    const dx = Math.max(q.min[0] - x, 0, x - q.max[0]),
      dy = Math.max(q.min[1] - y, 0, y - q.max[1]),
      dz = Math.max(q.min[2] - z, 0, z - q.max[2]);
    return Math.sqrt(dx * dx + dy * dy + dz * dz);
  }
  const ax = q.ax,
    u = ax === 0 ? x : ax === 1 ? y : z,
    v = (ax === 0 ? y : x) - q.c[0],
    w = (ax === 2 ? y : z) - q.c[1],
    rad = Math.max(Math.sqrt(v * v + w * w) - q.r, 0),
    a = Math.max(q.lo - u, 0, u - q.hi);
  return Math.sqrt(rad * rad + a * a);
}

function refSegDist(a, b, q) {
  const dx = b[0] - a[0],
    dy = b[1] - a[1],
    dz = b[2] - a[2],
    L = Math.hypot(dx, dy, dz);
  const best = Math.min(refPointDist(a[0], a[1], a[2], q), refPointDist(b[0], b[1], b[2], q));
  if (L < 1e-9 || best === 0) return best;
  const g = 0.6180339887498949;
  let lo = 0,
    hi = 1,
    x1 = hi - g,
    x2 = g,
    f1 = refPointDist(a[0] + dx * x1, a[1] + dy * x1, a[2] + dz * x1, q),
    f2 = refPointDist(a[0] + dx * x2, a[1] + dy * x2, a[2] + dz * x2, q);
  for (let k = 0; k < 70 && hi - lo > 1e-9; k++) {
    if (f1 <= f2) {
      hi = x2;
      x2 = x1;
      f2 = f1;
      x1 = hi - g * (hi - lo);
      f1 = refPointDist(a[0] + dx * x1, a[1] + dy * x1, a[2] + dz * x1, q);
    } else {
      lo = x1;
      x1 = x2;
      f1 = f2;
      x2 = lo + g * (hi - lo);
      f2 = refPointDist(a[0] + dx * x2, a[1] + dy * x2, a[2] + dz * x2, q);
    }
    if (f1 === 0 || f2 === 0) break;
  }
  return Math.min(best, f1, f2);
}

function makeSeededRng(seed) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
}

test('analytical segment-to-box and segment-to-cylinder distances match golden-section reference', () => {
  const S = loadSim();
  const P = S.cleanProfile(null);
  const T = S.tooling(P, 2, 'Mild steel');
  const rng = makeSeededRng(424242);
  const rand = (lo, hi) => lo + (hi - lo) * rng();

  const shapes = [
    { n: 'box1', g: 'fixed', t: 'box', min: [10, 5, -12], max: [25, 22, 8] },
    { n: 'box2', g: 'fixed', t: 'box', min: [-30, 12, 15], max: [-5, 35, 30] },
    { n: 'cylX', g: 'fixed', t: 'cyl', ax: 0, c: [18, 12], r: 6, lo: -10, hi: 20 },
    { n: 'cylY', g: 'fixed', t: 'cyl', ax: 1, c: [15, -8], r: 5, lo: 5, hi: 30 },
    { n: 'cylZ', g: 'fixed', t: 'cyl', ax: 2, c: [20, 20], r: 7, lo: -15, hi: 10 },
  ];

  for (const prim of shapes) {
    const primCopy = { ...prim, id: 0 };
    if (primCopy.t === 'cyl') {
      const o = [0, 1, 2].filter((k) => k !== primCopy.ax);
      primCopy.bmin = [0, 0, 0];
      primCopy.bmax = [0, 0, 0];
      primCopy.bmin[primCopy.ax] = primCopy.lo;
      primCopy.bmax[primCopy.ax] = primCopy.hi;
      primCopy.bmin[o[0]] = primCopy.c[0] - primCopy.r;
      primCopy.bmax[o[0]] = primCopy.c[0] + primCopy.r;
      primCopy.bmin[o[1]] = primCopy.c[1] - primCopy.r;
      primCopy.bmax[o[1]] = primCopy.c[1] + primCopy.r;
    } else {
      primCopy.bmin = primCopy.min;
      primCopy.bmax = primCopy.max;
    }
    const M = {
      prims: [primCopy],
      groups: { fixed: [primCopy], head: [], lift: [], disc: [] },
      clusters: {
        fixed: [{ g: 'fixed', bmin: primCopy.bmin, bmax: primCopy.bmax, prims: [primCopy] }],
        head: [],
        lift: [],
        disc: [],
      },
      Rhead: 100,
      Rdisc: 50,
    };
    const ctx = { P, T, M };

    for (let k = 0; k < 200; k++) {
      // Keep points away from the X axis (not exempted by onAx) and lam > T.rn + 0.5
      const a = [rand(-40, 45), rand(2, 45), rand(-25, 40)];
      const b = [rand(-40, 45), rand(2, 45), rand(-25, 40)];
      const ref = refSegDist(a, b, prim);
      // clearance caps exact distance evaluation above CAP=40 mm
      if (ref > 35) continue;
      const st = {
        X: 100,
        Y: 0,
        Z: 0,
        A: 0,
        arcEnd: null,
        forkLen: 0,
        W: { p: [a, b], lam: [10, 10 + Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2])] },
      };
      const got = Dist.clearance(st, ctx).c + T.wr;
      assert.ok(
        Math.abs(got - ref) < 1e-4,
        `${prim.n} iter ${k}: got=${got} ref=${ref} diff=${Math.abs(got - ref)}`,
      );
    }
  }
});

test('stationary-group caching in clearance matches full uncached clearance across lift, disc and rot', () => {
  const S = loadSim();
  const P = S.cleanProfile(null);
  const ex = loadExamples().find((e) => e.n === 'Cable hook');
  const part = {
    name: ex.n,
    material: 'Mild steel',
    wireD: 2,
    pts: ex.p.map(([x, y, z]) => ({ x, y, z, r: P.defR })),
  };
  const R = S.plan(part, P, { optimize: false });
  const ctx = { P, T: R.T, M: R.M };
  for (const mv of R.moves) {
    if (!mv.vel || !mv.vel.staticMask) continue;
    const stat = {
      mask: mv.vel.staticMask,
      ready: false,
      best: Infinity,
      prim: null,
      seg: -1,
      t: 0,
    };
    for (const t of [0, 0.25, 0.5, 0.75, 1]) {
      const st = mv.at(t);
      const cached = Dist.clearance(st, ctx, mv.vel, stat);
      const fresh = Dist.clearance(st, ctx, mv.vel);
      assert.ok(Math.abs(cached.c - fresh.c) < 1e-12, `move ${mv.kind} t=${t}: clearance mismatch`);
      assert.equal(cached.prim, fresh.prim, `move ${mv.kind} t=${t}: prim mismatch`);
      assert.ok(
        cached.dt === fresh.dt || Math.abs(cached.dt - fresh.dt) < 1e-12,
        `move ${mv.kind} t=${t}: dt mismatch`,
      );
    }
  }
});

test('insight() gives identical per-segment clearances with prefix cache enabled vs disabled', () => {
  const S = loadSim();
  const P = S.cleanProfile(null);
  for (const name of ['Stirrup', 'Cable hook', 'Long frame with gap']) {
    const ex = loadExamples().find((e) => e.n === name);
    const part = {
      name: ex.n,
      material: 'Mild steel',
      wireD: 2,
      pts: ex.p.map(([x, y, z]) => ({ x, y, z, r: P.defR })),
    };
    const rUncached = S.plan(part, P, { cache: false, optimize: { ms: 600000, max: 12 } });
    const rCached = S.plan(part, P, { cache: true, optimize: { ms: 600000, max: 12 } });
    assert.deepEqual(S.insight(rCached), S.insight(rUncached), `${name}: insight mismatch`);
  }
});

test('recorded whole-part search replays identically with prefix caching active during search', () => {
  const S = loadSim();
  const P = S.cleanProfile(null);
  const ex = loadExamples().find((e) => e.n === 'Long frame with gap');
  const part = {
    name: ex.n,
    material: 'Mild steel',
    wireD: 2,
    pts: ex.p.map(([x, y, z]) => ({ x, y, z, r: P.defR })),
  };
  const opt = { optimize: { ms: 600000, max: 12 } };
  const direct = S.plan(part, P, opt);
  const recorded = S.plan(part, P, { ...opt, record: true });
  assert.ok(Array.isArray(recorded.trace) && recorded.trace.length > 0);
  const replayed = S.plan(part, P, { force: recorded.force, replay: recorded.trace });
  assert.equal(S.gcode(replayed, { date: 'fixed' }), S.gcode(direct, { date: 'fixed' }));
  assert.equal(replayed.coll, direct.coll);
  assert.ok(Math.abs(replayed.minC - direct.minC) < 1e-6);
});

test('tolPredict produces deterministic, well-formed accuracy predictions for 2D and 3D parts', () => {
  const S = loadSim();
  for (const name of ['L bracket', 'Cable hook', 'Long frame with gap']) {
    const ex = loadExamples().find((e) => e.n === name);
    const part = {
      name: ex.n,
      material: 'Mild steel',
      wireD: 2,
      pts: ex.p.map(([x, y, z]) => ({ x, y, z, r: 4 })),
    };
    const opts = {
      sa: 0.8,
      sr: 0.3,
      sf0: 0.1,
      sfp: 0.2,
      scut: 0.5,
      slead: 0.2,
      tolLen: 1,
      tolAng: 2,
      wireD: 2,
    };
    const a = S.tolPredict(part, opts);
    const b = S.tolPredict(part, opts);
    assert.deepEqual(a, b, `${name}: tolPredict must be deterministic`);
    assert.ok(a.far > 0 && a.worst >= a.far, `${name}: positive far/worst spread`);
    assert.equal(a.is3D, name === 'Cable hook', `${name}: 3D detection`);
    const shareSum = Object.values(a.share).reduce((x, y) => x + y, 0);
    assert.ok(Math.abs(shareSum - 1) < 1e-6, `${name}: variance shares sum to 1`);
  }
});
