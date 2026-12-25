/* Curves and the straights beside them: arcs drawn end to end (an S, an arc of more than 155°, which an import cuts in
   two) just touch, and the rounding of the points must not make a mistake of it. Arcs that need more room than they have are
   one, in Design and in Program alike: the steps of a curve would still fit, but another part would come out. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const D = require('../app/design-core.js');
const { dxf } = require('../app/importers.js');
const X = require('../app/stepexport.js');
const { loadSim } = require('./helpers.js');

const S = loadSim();
globalThis.WBSim = S; // Design's check asks it how a curve is made in steps
const P = S.cleanProfile(null);
const M = D.cleanM({});
const T = S.tooling(P, 2, 'Mild steel');
const DEG = Math.PI / 180;

/* a drawing of lines and arcs drawn one after the other, starting at 0,0 in the direction `heading` (deg):
   {line: mm} or {arc: radius, turn: deg, left if positive}; the text of its DXF file */
function drawing(heading, pieces) {
  const at = [0, 0],
    out = ['0', 'SECTION', '2', 'ENTITIES'];
  let to = heading;
  const go = (length, angle) => {
    at[0] += length * Math.cos(angle * DEG);
    at[1] += length * Math.sin(angle * DEG);
  };
  for (const piece of pieces) {
    if (piece.line) {
      out.push('0', 'LINE', '10', at[0], '20', at[1]);
      go(piece.line, to);
      out.push('11', at[0], '21', at[1]);
      continue;
    }
    const { arc: r, turn } = piece,
      side = Math.sign(turn) * 90;
    go(r, to + side); // to the centre
    const ends = [to - side, to - side + turn];
    if (turn < 0) ends.reverse();
    out.push('0', 'ARC', '10', at[0], '20', at[1], '40', r, '50', ends[0], '51', ends[1]);
    to += turn;
    go(r, to - side);
  }
  return [...out, '0', 'ENDSEC', '0', 'EOF'].join('\n');
}
const partOf = (pts) => ({ name: 'curve', material: 'Mild steel', wireD: 2, pts });
const errorsInDesign = (part) =>
  D.compute(part, M, { stepTool: () => ({ T, P }) })
    .iss.filter((issue) => issue.lvl === 'err')
    .map((issue) => issue.msg);
const errorsInProgram = (part) =>
  S.plan(part, P, { optimize: false }).errors.map((error) => error.msg);

test('arcs drawn end to end are no mistake: not in Design, not in Program, not for a STEP file', () => {
  let hairs = 0;
  for (let i = 0; i < 40; i++) {
    const r = 15 + i * 1.237,
      turn = 40 + ((i * 7.3) % 50),
      long = 156 + ((i * 11) % 24),
      parts = [
        [{ line: 70 }, { arc: r, turn }, { arc: r, turn: -turn }, { line: 70 }],
        [{ line: 70 }, { arc: r, turn: long }, { line: 70 }],
      ];
    for (const pieces of parts) {
      const read = dxf(drawing(i * 31.7, pieces), { defR: 2 });
      assert.ok(read.ok, read.reason);
      const part = partOf(read.pts),
        between = D.compute(part, M).S[1].straight;
      assert.ok(Math.abs(between) < 0.001, `the arcs touch (${between} mm between them)`);
      if (between < -1e-6) hairs++;
      assert.deepEqual(errorsInDesign(part), []);
      if (i % 4 === 0) assert.deepEqual(errorsInProgram(part), []);
      const solid = X.toStep(part);
      assert.ok(solid.ok, solid.reason);
    }
  }
  assert.ok(hairs > 20, `rounding makes ${hairs} of the 80 overlap by a hair`);
});

test('a curve that needs more straight than it has is an error in Program too', () => {
  /* an R 30 curve of 90° takes up 30 mm of the straight on each side */
  const bend = (first) =>
    partOf([
      { x: 0, y: 0, z: 0, r: 0 },
      { x: first, y: 0, z: 0, r: 30 },
      { x: first, y: 80, z: 0, r: 0 },
    ]);
  assert.deepEqual(errorsInProgram(bend(30)), []);
  for (const first of [29.9, 28.5, 25]) {
    const said = `the bends at each end overlap by ${+(30 - first).toFixed(1)} mm`;
    assert.ok(errorsInDesign(bend(first)).some((msg) => msg.includes(said)));
    assert.ok(
      errorsInProgram(bend(first)).some((msg) => msg.includes(said)),
      `${first} mm: ${errorsInProgram(bend(first))[0]}`,
    );
  }
  /* two curves that share a straight, and a curve beside a plain bend (made at the machine's radius, 2.5 mm) */
  const shared = (length, r) =>
    partOf([
      { x: -80, y: 0, z: 0, r: 0 },
      { x: 0, y: 0, z: 0, r: 20 },
      { x: 0, y: length, z: 0, r },
      { x: 80, y: length, z: 0, r: 0 },
    ]);
  assert.match(errorsInProgram(shared(39, 20))[0], /^Segment \d–\d: .* overlap by 1 mm\.$/);
  assert.match(errorsInProgram(shared(22, 2))[0], /^Segment \d–\d: .* overlap by 0\.5 mm\.$/);
  assert.ok(!errorsInProgram(shared(40, 20)).some((msg) => msg.includes('overlap')));
});

test('a wide curve may turn farther than one bend: it is made in small steps, and the nozzle stops a sharp one', () => {
  const hook = (r, turn = 155) => {
    const leg = 60 + r * Math.tan((turn / 2) * DEG),
      [c, s] = [Math.cos(turn * DEG), Math.sin(turn * DEG)];
    return partOf([
      { x: 0, y: 0, z: 0, r: 0 },
      { x: leg, y: 0, z: 0, r },
      { x: leg + leg * c, y: leg * s, z: 0, r: 0 },
    ]);
  };
  const hits = (part) => S.summarize(S.plan(part, P, { optimize: false })).coll;
  assert.deepEqual(errorsInDesign(hook(30)), []);
  assert.equal(hits(hook(30)), 0);
  assert.deepEqual(errorsInDesign(hook(T.Rc)), ['Point 1: bend of 155° exceeds the 150° limit.']);
  assert.ok(hits(hook(T.Rc)) > 0);
  /* the safe range of the angle ends there too */
  const farthest = (r) =>
    D.largestAngle(D.compute(hook(r, 90), M, { stepTool: () => ({ T, P }) }).V[1], M);
  assert.equal(farthest(T.Rc), 150);
  assert.ok(farthest(30) > 178 && farthest(30) < 179);
});

test('a curve far too large for its legs is one bend with an error, not thousands of steps', () => {
  /* a radius with a few zeros too many: its steps would need more memory than there is */
  const plan = (r, dir) => {
    const part = partOf([
      { x: 0, y: 0, z: 0, r: 0 },
      { x: 60, y: 0, z: 0, r },
      { x: 60, y: 40, z: 0, r: 0 },
    ]);
    return S.plan(part, P, { optimize: false, dir });
  };
  for (const r of [2500, 1e9])
    for (const dir of ['fwd', 'rev']) {
      const { bends, errors } = plan(r, dir);
      assert.equal(bends.length, 1, `R ${r} from the ${dir === 'fwd' ? 'first' : 'last'} point`);
      assert.deepEqual(
        errors.map((error) => error.msg).sort(),
        [
          `Segment 0–1: the bends at each end overlap by ${r - 60} mm.`,
          `Segment 1–2: the bends at each end overlap by ${r - 40} mm.`,
        ],
        'the same words from both ends',
      );
    }
  assert.ok(plan(30, 'fwd').bends.length > 5, 'one that fits is still made in steps');
});

test('a curve that does not fit stays in the way of its neighbours only', () => {
  /* the large curve takes more than the straight between them; the small one is made in its steps */
  const part = partOf([
      { x: 0, y: 0, z: 0, r: 0 },
      { x: 100, y: 0, z: 0, r: 400 },
      { x: 100, y: 60, z: 0, r: 20 },
      { x: 180, y: 60, z: 0, r: 0 },
    ]),
    { bends, errors } = S.plan(part, P, { optimize: false }),
    at = (point) => bends.filter((bend) => bend.pt === point).length;
  assert.equal(at(1), 1);
  assert.ok(at(2) > 5, `the small one takes ${at(2)} steps`);
  assert.deepEqual(
    errors.map((error) => error.msg).filter((msg) => /overlap/.test(msg)),
    [
      'Segment 0–1: the bends at each end overlap by 300 mm.',
      'Segment 1–2: the bends at each end overlap by 360 mm.',
    ],
  );
});

/** @param {{turns: number, across: number, pitch: number}} size */
function spring({ turns, across, pitch }) {
  const { SHAPES } = require('../app/design-shapes.js').make(() => ({ M, wireD: 2 }));
  const points = SHAPES.coil.gen({
    D: across,
    dm: 'out',
    p: pitch,
    t: turns,
    hand: 1,
    k: 8,
    Li: 30,
    Lo: 30,
  });
  return partOf(points);
}

test('a wire of too many bends for its length is refused at once, in words', () => {
  const plan = S.plan(spring({ turns: 160, across: 32, pitch: 8 }), P, { optimize: false });
  assert.equal(plan.moves.length, 0);
  assert.match(plan.errors.at(-1).msg, /^The part takes \d+ bends .* and \d+ mm of wire: too much/);
  const { coll, time, errors } = S.summarize(plan);
  assert.equal(coll, 0);
  assert.equal(time, 0);
  assert.equal(errors.length, plan.errors.length);
  const short = S.plan(spring({ turns: 3, across: 32, pitch: 8 }), P, { optimize: false });
  assert.ok(short.moves.length > 0);
  assert.ok(!short.errors.some((error) => /too much/.test(error.msg)));
});

test('a spring of 50 turns, 15 mm wide, is about the longest that is planned', () => {
  /* the first step of the planner: the whole plan takes two minutes */
  const starts = (turns) =>
    !S.planGen(spring({ turns, across: 15, pitch: 3 }), P, { optimize: false }).next().done;
  assert.ok(starts(50));
  assert.ok(!starts(55));
});
