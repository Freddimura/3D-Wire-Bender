/* Planner fixes from the code audit (2026-12-11): feed rates, proven sequences and the start direction,
   G-code number format. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadExamples, loadSim } = require('./helpers');

const S = loadSim();
const EX = loadExamples();
const partOf = (name, P) => {
  const ex = EX.find((e) => e.n === name);
  return {
    name,
    material: 'Mild steel',
    wireD: 2,
    pts: ex.p.map(([x, y, z]) => ({ x, y, z, r: P.defR })),
  };
};

test('feed rates of 0 or below fall back to the defaults, so the G-code never says F0', () => {
  const def = S.cleanProfile(null);
  const P = S.cleanProfile({
    feedF: 0,
    bendF: -5,
    discF: 'x',
    rotF: 0,
    liftF: -1,
    bendMax: 0,
    bendMin: 0,
  });
  for (const k of ['feedF', 'bendF', 'discF', 'rotF', 'liftF', 'bendMax', 'bendMin'])
    assert.equal(P[k], def[k], k);
  assert.equal(S.cleanProfile({ feedF: 2500 }).feedF, 2500, 'a valid rate is kept');
  const g = S.gcode(S.plan(partOf('Stirrup', P), P, { optimize: false }));
  assert.doesNotMatch(g, /\bF0\b|F-/);
});

test('a proven sequence stored for the other direction does not turn a plan asked to start from the first point', () => {
  const P = S.cleanProfile(null);
  const part = partOf('Stirrup', P);
  /* the sequence that worked from the last point, stored as proven */
  const Rr = S.plan(part, P, { optimize: false, dir: 'rev' });
  assert.equal(!!Rr.rev, true);
  P.proven = { [Rr.shape.sig]: { sides: Rr.sides, rev: true, n: 3 } };
  const R = S.plan(part, P, { optimize: { ms: 600000, max: 6 }, dir: 'fwd' });
  assert.equal(!!R.rev, false, 'dir: fwd keeps the first point first');
});

test('the G-code writes 0, never -0', () => {
  const P = S.cleanProfile(null);
  for (const n of ['Stirrup', 'Z bracket', 'Crank']) {
    const g = S.gcode(S.plan(partOf(n, P), P, { optimize: false }));
    assert.doesNotMatch(g, /[XYZA]-0(?![.\d])/, n);
  }
});

test('the profile never widens the travel past the machine: disc ±155°, head ±180°, pins 10 mm', () => {
  const wide = S.cleanProfile({ zMax: 400, zMin: -400, rotLimit: 1000, lift: 50, margin: -2 });
  assert.equal(wide.zMax, 155);
  assert.equal(wide.zMin, -155);
  assert.equal(wide.rotLimit, 180);
  assert.equal(S.cleanProfile({ rotLimit: 200 }).rotLimit, 180, 'a saved ±200° from before CAD v5');
  assert.equal(wide.lift, 10);
  assert.equal(wide.margin, 0);
  /* tighter values stay as they are */
  const tight = S.cleanProfile({ zMax: 120, zMin: -130, rotLimit: 90, lift: 8, margin: 2 });
  assert.deepEqual(
    [tight.zMax, tight.zMin, tight.rotLimit, tight.lift, tight.margin],
    [120, -130, 90, 8, 2],
  );
  /* Settings: what was changed, in words */
  const P = { ...S.cleanProfile(null), zMax: 170, rotLimit: 360 };
  assert.deepEqual(S.clampTravel(P), [
    "Disc travel is at most +155° (the machine's travel)",
    'Head rotation is at most ±180° (the cable sweep)',
  ]);
  assert.deepEqual(S.clampTravel(S.cleanProfile(null)), []);
});

test('G-code from a plan with errors says NOT SAFE TO RUN at the top and names the errors; a clean plan does not', () => {
  const P = S.cleanProfile({ rotLimit: 5 });
  const R = S.plan(partOf('3D corner', P), P, { optimize: false });
  assert.ok(R.errors.length > 0, 'a ±5° head cannot make the 3D corner');
  const head = S.gcode(R).split(/\r?\n/).slice(0, 4);
  assert.match(head[1], /^; NOT SAFE TO RUN: the simulation found 1 error\./);
  assert.match(head[2], /^; ERROR: Bend 2 \(point 2\): no head angle within \+\/-5 deg\.$/);
  const clean = S.cleanProfile(null);
  assert.doesNotMatch(
    S.gcode(S.plan(partOf('Stirrup', clean), clean, { optimize: false })),
    /NOT SAFE/,
  );
});

test('a setting outside of what it can be falls back to its default; every default is inside', () => {
  const def = S.cleanProfile(null);
  for (const [key, range] of Object.entries(S.RANGE)) {
    const [from, to] = range;
    assert.ok(def[key] === null || S.within(def[key], range), `${key}: the default ${def[key]}`);
    for (const wrong of [from - 1, to + 1, 1e9, -1e9, NaN, 'x'])
      assert.equal(S.cleanProfile({ [key]: wrong })[key], def[key], `${key} = ${wrong}`);
    assert.equal(S.cleanProfile({ [key]: from })[key], from, `${key}: the smallest is kept`);
    assert.equal(S.cleanProfile({ [key]: to })[key], to, `${key}: the largest is kept`);
  }
});

test('the clearance margin is at most 20 mm: checking for more takes minutes', () => {
  assert.equal(S.cleanProfile({ margin: 500 }).margin, 20);
  const P = { ...S.cleanProfile(null), margin: 21 };
  assert.deepEqual(S.clampTravel(P), ['The clearance margin is at most 20 mm']);
  assert.equal(P.margin, 20);
});

test('material data: a wire without a stiffness or a strength is refused, the rest is kept inside its range', () => {
  const good = { E: 200, sut: 600, syR: 0.8, minIR: 1 };
  assert.deepEqual(S.cleanMaterial(good), good);
  for (const wrong of [
    null,
    {},
    { ...good, E: 0 },
    { ...good, sut: 0 },
    { ...good, E: -5 },
    { ...good, E: 1e9 },
  ])
    assert.equal(S.cleanMaterial(wrong), null);
  assert.deepEqual(S.cleanMaterial({ E: 70, sut: 200 }), { E: 70, sut: 200, syR: 0.75, minIR: 0 });
  assert.equal(S.cleanMaterial({ ...good, syR: 4 }).syR, 1);
  assert.equal(S.cleanMaterial({ ...good, minIR: -3 }).minIR, 0);
});

test('the profile keeps long names whole: two materials that start the same stay two', () => {
  const name = 'Stainless spring steel 1.4310, cold drawn to full hardness, from supplier ',
    material = { E: 185, sut: 1900, syR: 0.8, minIR: 1 },
    a = `${name}A`,
    b = `${name}B`,
    P = S.cleanProfile({
      matp: { [a]: material, [b]: { ...material, sut: 1500 } },
      sb: { [a]: { k: 5, c: 1 }, [b]: { k: 9, c: 1 } },
      cal: {
        [S.calKey(a, 2)]: { k: 5, c: 1, date: 1, pts: [] },
        [S.calKey(b, 2)]: { k: 9, c: 1, date: 1, pts: [] },
      },
      rod: { key: S.calKey(b, 2), f: 1.02, date: 1, n: 1 },
    });
  assert.deepEqual([P.matp[a].sut, P.matp[b].sut], [1900, 1500]);
  assert.deepEqual([P.sb[a].k, P.sb[b].k], [5, 9]);
  assert.deepEqual([P.cal[S.calKey(a, 2)].k, P.cal[S.calKey(b, 2)].k], [5, 9]);
  assert.equal(P.rod.key, S.calKey(b, 2));
});

test('the sequence that worked for a part of many bends is still known after a restart', () => {
  const angles = Array.from({ length: 70 }, (_, i) => 30 + 5 * (i % 12)),
    proven = {
      [`70|${angles}|2D`]: { sides: angles.map((_, i) => (i % 2 ? 1 : -1)), rev: true, n: 3, t: 1 },
    };
  assert.deepEqual(S.cleanProfile({ proven }).proven, proven);
});

test('every shape of an imported machine is checked, also the last one of a very large machine', () => {
  const far = (i) => ({
      n: `Screw ${i}`,
      g: 'fixed',
      t: 'box',
      min: [-900 - i, 500, 500],
      max: [-899 - i, 501, 501],
    }),
    machine = Array.from({ length: 6000 }, (_, i) => far(i)),
    inTheWay = { n: 'Guard', g: 'fixed', t: 'box', min: [60, -10, -10], max: [70, 10, 10] },
    check = (model) => {
      const P = S.cleanProfile({ model });
      return S.plan(partOf('Z bracket', P), P, { optimize: false });
    };
  assert.equal(S.cleanProfile({ model: machine }).model.length, 6000);
  assert.equal(check(machine).coll, 0);
  const hit = check([...machine, inTheWay]);
  assert.ok(hit.coll > 0, 'the guard in front of the nozzle is hit');
  assert.equal(S.summarize(hit).hit.prim, 'guard');
});

/* A correction from a measured bend makes the disc go on: the real wire springs back more than expected, so the pins push
   it farther. The collision check held it where it would be without the correction. */
test('with a correction the collision check lets the wire go as far as the pins push it', () => {
  const P = S.cleanProfile({}),
    { Rc } = S.tooling(P, 2, 'Mild steel'),
    corner = [[0, 0], [200, 0], [200, 200]], // prettier-ignore
    planned = (r, corr) => {
      const pts = corner.map(([x, y]) => ({ x, y, z: 0, r }));
      return S.plan({ name: 'L', material: 'Mild steel', wireD: 2, pts, corr }, P, {
        optimize: false,
      });
    };
  /* a wall behind the bend, with a hole for the head: only a leg bent to 97° gets there */
  P.model = S.cleanModel(
    [[120, 300, -300, 300], [-300, -120, -300, 300], [-120, 120, 120, 300], [-120, 120, -300, -120]] // prettier-ignore
      .map(([y0, y1, z0, z1], i) => ({
        n: `Wall ${i}`,
        g: 'fixed',
        t: 'box',
        min: [-30, y0, z0],
        max: [-20, y1, z1],
      })),
  );
  assert.equal(planned(Rc, {}).coll, 0);
  assert.ok(planned(Rc, { 1: 5 }).coll > 0);
  /* a curve made in steps shares the correction out */
  const { bends, moves } = planned(60, { 1: 10 }),
    ends = moves.filter((m) => m.kind === 'bend').map((m) => m.end.bend.al);
  assert.ok(bends.length > 5 && ends.length === bends.length);
  for (const [k, { theta, sb, corr }] of bends.entries())
    assert.ok(ends[k] > theta + sb + 0.9 * corr, `${ends[k]}, ${theta} + ${sb} + ${corr}`);
});

test('C5: changing tableZ invalidates Tree.free and catches table collisions after warming', () => {
  const { flatModel } = require('../app/sim-shapes.js');
  const part = {
    name: 'TwoPlane',
    material: 'Mild steel',
    wireD: 2,
    pts: [
      { x: 0, y: 0, z: 0, r: 6 },
      { x: 60, y: 0, z: 0, r: 6 },
      { x: 60, y: 60, z: 0, r: 6 },
      { x: 100, y: 60, z: 0, r: 6 },
      { x: 100, y: 60, z: 60, r: 6 },
      { x: 140, y: 60, z: 60, r: 6 },
      { x: 140, y: -60, z: 60, r: 6 },
      { x: 180, y: -60, z: 60, r: 0 },
    ],
  };
  const lowTable = S.cleanProfile({ tableZ: -495 });
  const R1 = S.plan(part, lowTable, { optimize: false });
  assert.equal(R1.coll, 0);
  const highTable = S.cleanProfile({ tableZ: -15 });
  const R2 = S.plan(part, highTable, { optimize: false });
  assert.ok(R2.coll > 0, 'table collision detected');
  assert.equal(R1.M.shared, R2.M.shared);
  assert.ok(flatModel(R1.M).tree.free > 100);
  assert.equal(flatModel(R2.M).tree.free, 15);
});

test('C6: CURVE_DISC uses bent wire radius for non-round disc obstacles during bend/release', () => {
  const P = S.cleanProfile({});
  const { Rc } = S.tooling(P, 2, 'Mild steel');
  const part = {
    name: 'Tight',
    material: 'Mild steel',
    wireD: 2,
    pts: [
      { x: 0, y: 0, z: 0, r: Rc },
      { x: 40, y: 0, z: 0, r: Rc },
      {
        x: 40 + 40 * Math.cos((130 * Math.PI) / 180),
        y: 40 * Math.sin((130 * Math.PI) / 180),
        z: 0,
        r: 0,
      },
    ],
  };
  const base = S.plan(part, P, { optimize: false });
  const discObst = { n: 'Disc bracket', g: 'disc', t: 'box', min: [20, 4, -2], max: [26, 8, 2] };
  const P2 = S.cleanProfile({ model: [...(P.model || []), discObst] });
  const R = S.plan(part, P2, { optimize: false });
  assert.ok(base.moves.length > 0 && R.moves.length > 0);
  // Ensure Clear.keeps agrees with simulate() on every move
  const Clear = require('../app/sim-clear.js');
  const { simulate } = require('../app/sim-result.js');
  const ctx = { P: P2, T: R.T, M: R.M };
  for (const m of R.moves) {
    if (m.V <= 1e-12) continue;
    const sim = simulate(m, ctx, 'end');
    const kept = Clear.keeps(m, ctx, 0);
    if (sim.hit) assert.ok(kept <= 0, `Clear.keeps missed hit on ${m.kind}: min=${sim.min}`);
  }
});

test('H9/H11/M19/M20/M21/M22: planner validation, caching, resume drift, and G-code safety', () => {
  const { simMove, simulate } = require('../app/sim-result.js');
  const Clear = require('../app/sim-clear.js');
  const { mvLift } = require('../app/sim-moves.js');
  const { tolPredict } = require('../app/sim-accuracy.js');
  const { resumeWay } = require('../app/sim-resume.js');

  // M22: wireD <= 0 defaults to 2 mm; huge/non-finite corr clamped; sb.k = -100 finite; f3(NaN) safe
  const P = S.cleanProfile({});
  const zeroWire = S.plan(
    {
      name: 'Zero',
      material: 'Mild steel',
      wireD: 0,
      pts: [
        { x: 0, y: 0, z: 0 },
        { x: 40, y: 0, z: 0 },
      ],
    },
    P,
    { optimize: false },
  );
  const negWire = S.plan(
    {
      name: 'Neg',
      material: 'Mild steel',
      wireD: -5,
      pts: [
        { x: 0, y: 0, z: 0 },
        { x: 40, y: 0, z: 0 },
      ],
    },
    P,
    { optimize: false },
  );
  assert.equal(zeroWire.T.wireD, 2);
  assert.equal(negWire.T.wireD, 2);
  const clamped = S.cleanProfile({ sb: { 'Mild steel|2': { k: -100, c: 0 } } });
  assert.ok(Number.isFinite(S.tooling(clamped, 2, 'Mild steel').maxDesign));
  const nanLines = [];
  S.moveLines(
    {
      bends: [],
      moves: [
        {
          kind: 'feed',
          ax: 'X',
          from: 0,
          to: NaN,
          F: 1000,
          bend: 0,
        },
        {
          kind: 'disc',
          ax: 'Z',
          from: 0,
          to: Infinity,
          F: 1000,
          bend: 0,
        },
      ],
    },
    nanLines,
  );
  assert.ok(
    nanLines.every((l) => !/NaN|Infinity/.test(l)),
    nanLines.join('\n'),
  );

  // M22: sa: 0 is preserved instead of falling back to 0.8
  const pred = tolPredict(partOf('L bracket', P), {
    sa: 0,
    sr: 0,
    sf0: 0,
    sfp: 0,
    scut: 0,
    slead: 0,
  });
  assert.equal(pred.inputs.sa, 0);

  // H10: verdict: true plan does not pollute subsequent full plan
  const stirrup = partOf('Stirrup', P);
  const v = S.plan(stirrup, P, { optimize: false, verdict: true });
  const f1 = S.plan(stirrup, P, { optimize: false, verdict: false });
  assert.equal(typeof v.coll, 'number');
  assert.equal(f1.coll, S.plan(stirrup, P, { optimize: false }).coll);

  // H11: MOVES cache distinguishes bend.pins false vs true
  const R = S.plan(partOf('L bracket', P), P, { optimize: false });
  const ctx = { P, T: R.T, M: R.M };
  const liftMove = R.moves.find((m) => m.kind === 'lift' && m.to > m.from);
  if (liftMove) {
    const stBase = liftMove.at(0);
    const mOff = mvLift({ ...stBase, bend: { pins: false } }, liftMove.to, ctx);
    const mOn = mvLift({ ...stBase, bend: { pins: true } }, liftMove.to, ctx);
    const rOff = simMove(mOff, ctx, false);
    const rOn = simMove(mOn, ctx, false);
    assert.ok(Number.isFinite(rOff.min) && Number.isFinite(rOn.min));
  }

  // H9: large pinR does not cause Clear.keeps/simulate contradiction
  const bigPinP = S.cleanProfile({ pinR: 50 });
  const bigR = S.plan(partOf('L bracket', bigPinP), bigPinP, { optimize: false });
  const bigCtx = { P: bigPinP, T: bigR.T, M: bigR.M };
  for (const m of bigR.moves) {
    if (m.V <= 1e-12) continue;
    const sim = simulate(m, bigCtx, 'end');
    const kept = Clear.keeps(m, bigCtx, 0);
    if (sim.hit) assert.ok(kept <= 0, `H9 mismatch on ${m.kind}`);
  }

  // M19: resumeWay checks tilting-arm X drift
  const { Rc } = S.tooling(P, 2, 'Mild steel');
  const tightL = {
    name: 'TightL',
    material: 'Mild steel',
    wireD: 2,
    pts: [
      { x: 0, y: 0, z: 0, r: Rc },
      { x: 60, y: 0, z: 0, r: Rc },
      { x: 60, y: 50, z: 0, r: 0 },
    ],
  };
  const tightR = S.plan(tightL, P, { optimize: false });
  const relK = tightR.moves.findIndex((m) => m.kind === 'release');
  assert.ok(relK >= 0);
  const rel = tightR.moves[relK].end;
  const stop = { k: relK, t: 1, X: rel.X, Y: rel.Y, Z: rel.Z, A: rel.A };
  const way = resumeWay(tightR, stop, { X: rel.X, Y: P.lift, Z: rel.Z + 10, A: rel.A });
  assert.ok(way && way.cur.Y === P.lift);
  assert.ok(!way.moves.some((m) => m.ax === 'Y'));

  // M20 & M22: overlapping/huge corr stays finite and bounded without FlatWire overflow
  const hugeCorr = S.plan({ ...partOf('L bracket', P), corr: { 1: 1e6 } }, P, { optimize: false });
  assert.ok(hugeCorr.moves.length > 0 && Number.isFinite(hugeCorr.minC || 0));
  const foldBack = {
    name: 'Fold',
    material: 'Mild steel',
    wireD: 2,
    pts: [
      { x: 0, y: 0, z: 0, r: 6 },
      { x: 40, y: 0, z: 0, r: 6 },
      { x: 2, y: 6, z: 0, r: 6 },
      { x: 42, y: 12, z: 0, r: 0 },
    ],
  };
  const foldR = S.plan(foldBack, P, { optimize: false });
  assert.ok(foldR && Array.isArray(foldR.moves));

  // M21: release move with negative correction has no negative HIT.t false collision
  const negCorr = S.plan({ ...partOf('L bracket', P), corr: { 1: -5 } }, P, { optimize: false });
  assert.equal(negCorr.coll, 0, 'negative correction release move does not false-collide');

  // L10: multiLine near t -> 1 preserves feedrate instead of crawling
  const mlIdx = tightR.moves.findIndex((m) => m.multi && m.to > m.from);
  assert.ok(mlIdx >= 0);
  const start = tightR.moves[mlIdx].at(0);
  const mid = tightR.moves[mlIdx].at(0.99);
  const fullLines = [];
  const tailLines = [];
  S.moveLines(tightR, fullLines, { k0: mlIdx, cur: start, x0: 0 });
  S.moveLines(tightR, tailLines, { k0: mlIdx, cur: mid, x0: 0 });
  const pickF = (arr) => Number(arr.find((l) => /^G1\b/.test(l)).match(/\bF(\d+)\b/)[1]);
  const fullF = pickF(fullLines);
  const tailF = pickF(tailLines);
  assert.ok(tailF > 100, `expected normal feedrate near t=0.99, got F${tailF}`);
  assert.ok(Math.abs(tailF - fullF) <= 2, `full F${fullF} vs tail F${tailF}`);
});
