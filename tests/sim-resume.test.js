/* A part that was stopped is finished by the resume program (sim-resume.js, resumeProgram in sim.js). It goes on with
   the very move it stopped in: a bend that is begun again is bent twice, and wire that is out can't go back. The two
   programs, the one that was stopped and the one that goes on, are bent one after the other by the separate machine
   (wire-machine.js), and the wire is laid on the drawing. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { examplePart, loadExamples, loadSim, randomFrom, randomParts } = require('./helpers');
const { distanceTo, run } = require('./wire-machine');

const S = loadSim();
const AXES = ['X', 'Y', 'Z', 'A'];
const HOME = { Y: 0, Z: 0, A: 0 };
const AS_DRAWN = 0.005; // mm: the G-code has three decimals

/* a plan with the lines of its program, and how far the wire is from the drawing when a program was run */
function planned(part, profile = S.cleanProfile(null)) {
  const R = S.plan(part, profile, { optimize: false }),
    points = R.rev ? part.pts.slice().reverse() : part.pts,
    lines = S.gcode(R).split('\n');
  function bent(program) {
    const machine = run(program.join('\n'), R.T, profile),
      off = distanceTo(machine, points, (i) => Math.max(R.T.Rc, points[i].r || 0));
    return { machine, off };
  }
  return { R, lines, bent };
}
const example = (name, wireD = 2, profile = undefined) =>
  planned(examplePart(S, S.cleanProfile(null), name, wireD), profile);

/* where the machine stands when move k is done to this share, as the board reports it: three decimals */
function placeOf(R, k, share) {
  const state = R.moves[k].at(share);
  return Object.fromEntries(AXES.map((axis) => [axis, +state[axis].toFixed(3)]));
}
/* the program up to that place: the lines before the move, and the piece of the move that was made */
function stoppedIn({ R, lines }, k, share) {
  const place = placeOf(R, k, share),
    before = R.moves[k].at(0),
    words = AXES.filter((axis) => Math.abs(place[axis] - before[axis]) > 1e-6).map(
      (axis) => axis + place[axis],
    );
  return lines.slice(0, R.lineOf[k]).concat(words.length ? `G1 ${words.join(' ')} F600` : []);
}
const movesWithLine = (R) => R.moves.map((_, k) => k).filter((k) => R.lineOf[k] >= 0);
const firstOf = (R, kind) => R.moves.findIndex((move) => move.kind === kind);

test('the exact place in the plan is found, at every moment of every move', () => {
  const { R } = example('Cable hook');
  for (const k of movesWithLine(R))
    for (const share of [0, 0.01, 0.37, 0.5, 0.99, 1]) {
      const place = placeOf(R, k, share),
        stop = S.placeIn(R, place, k);
      assert.ok(stop, `move ${k} at ${share}`);
      const state = R.moves[stop.k].at(stop.t);
      for (const axis of AXES)
        assert.ok(Math.abs(state[axis] - place[axis]) < 0.002, `move ${k} at ${share}: ${axis}`);
    }
});

test('a place the plan never comes to is not found', () => {
  const { R } = example('Cable hook'),
    k = firstOf(R, 'bend'),
    place = placeOf(R, k, 0.5);
  assert.equal(S.placeIn(R, place).k, k);
  assert.equal(S.placeIn(R, { ...place, X: place.X + 0.2 }), null, 'wire that slipped');
  assert.equal(S.placeIn(R, { ...place, A: place.A + 1 }), null, 'the head was turned');
  assert.equal(S.placeIn(R, { ...place, Z: 150 }), null, 'past every bend');
  assert.equal(S.placeIn(R, { ...place, Y: undefined }), null, 'nothing was reported');
});

test('the place is looked for from the last move the machine was seen in', () => {
  /* the disc passes the end of a bend twice: on its way there, and when it lets go of the wire */
  const { R } = example('Cable hook'),
    k = firstOf(R, 'release'),
    place = placeOf(R, k, 0.5);
  assert.equal(S.placeIn(R, place, 0).k, k - 1);
  assert.equal(S.placeIn(R, place, k).k, k);
});

test('a part that is stopped in any move, and goes on, comes out as drawn', () => {
  for (const [name, wireD] of [
    ['Cable hook', 2],
    ['U clip', 4],
    ['Z bracket', 1],
  ]) {
    const plan = example(name, wireD),
      { R } = plan;
    for (const k of movesWithLine(R))
      for (const share of [0.5, 1]) {
        const what = `${name}, wire ${wireD}, stopped in “${S.moveName(R.moves[k], R)}” at ${share}`,
          place = placeOf(R, k, share),
          rest = S.resumeProgram(R, S.placeIn(R, place, k), place),
          { machine, off } = plan.bent(stoppedIn(plan, k, share).concat(rest.text.split('\n')));
        assert.deepEqual(rest.way.moves, [], `${what}: no way back`);
        assert.deepEqual(machine.trouble, [], what);
        assert.equal(machine.strokes.length, R.bends.length, `${what}: bends`);
        assert.ok(off < AS_DRAWN, `${what}: ${off.toFixed(3)} mm from the drawing`);
      }
  }
});

test('random parts, curves in steps and corrected bends among them, go on from anywhere', () => {
  const random = randomFrom(7);
  let stops = 0;
  for (const drawn of randomParts(S, S.cleanProfile(null), 40, 30)) {
    const profile = S.cleanProfile(random() < 0.5 ? { lidMode: 2 } : { prompts: false }),
      plan = planned({ ...drawn, corr: { 1: 2.5 } }, profile),
      { R } = plan;
    if ((R.errors || []).length || R.coll) continue;
    const whole = plan.bent(plan.lines).off,
      moves = movesWithLine(R);
    for (let i = 0; i < 3; i++) {
      const k = moves[Math.floor(random() * moves.length)],
        share = random(),
        place = placeOf(R, k, share),
        rest = S.resumeProgram(R, S.placeIn(R, place, Math.max(0, k - 2)), place),
        { off } = plan.bent(stoppedIn(plan, k, share).concat(rest.text.split('\n')));
      assert.ok(
        Math.abs(off - whole) < AS_DRAWN,
        `${drawn.name}, move ${k} at ${share.toFixed(2)}: ${off.toFixed(3)} mm, in one go ${whole.toFixed(3)} mm`,
      );
      stops++;
    }
  }
  assert.ok(stops >= 20, `${stops} stops`);
});

test('in the middle of a bend the pins have to stay where they are', () => {
  const { R } = example('Cable hook'),
    k = firstOf(R, 'bend'),
    place = placeOf(R, k, 0.5),
    stop = S.placeIn(R, place, k);
  assert.equal(S.midBend(R, stop), true);
  assert.equal(S.canGoOn(R, stop, place), true);
  assert.equal(S.canGoOn(R, stop, { ...place, Z: place.Z + 0.04 }), true, 'a step of the motor');
  for (const now of [
    { ...place, Y: 0 },
    { ...place, Z: place.Z - 5 },
    { ...place, A: place.A + 1 },
    HOME,
  ]) {
    assert.equal(S.canGoOn(R, stop, now), false);
    assert.equal(S.resumeProgram(R, stop, now), null);
  }
});

test('a bend may be let go of at its end, in the release, and before the pins meet the wire', () => {
  const plan = example('Cable hook'),
    { R } = plan,
    k = firstOf(R, 'bend');
  assert.equal(R.moves[k].at(0.001).bend.al, 0, 'the pins have not met the wire yet');
  /* the last number: the bend it goes on with */
  for (const [move, share, bend] of [
    [k, 0.001, 1],
    [k, 1, 2],
    [k + 1, 0.4, 2],
    [k + 1, 1, 2],
  ]) {
    const place = placeOf(R, move, share),
      stop = S.placeIn(R, place, move);
    assert.equal(S.midBend(R, stop), false, `move ${move} at ${share}`);
    /* the pins were lowered and the disc was turned back by hand */
    const rest = S.resumeProgram(R, stop, HOME),
      byHand = ['G1 Y0 F600', 'G1 Z0 F600'],
      { off } = plan.bent(stoppedIn(plan, move, share).concat(byHand, rest.text.split('\n')));
    assert.equal(rest.way.hit, false);
    assert.deepEqual([rest.notes.resume, rest.notes.k0], [bend, rest.way.k]);
    assert.ok(off < AS_DRAWN, `move ${move} at ${share}: ${off.toFixed(3)} mm`);
  }
});

test('the way back: pins down before the head and the disc turn, pins up last, each move simulated', () => {
  const plan = example('Cable hook'),
    { R } = plan,
    /* the pins go up for a bend with the head turned; before that, the wire was fed with the pins down */
    lift = R.moves.findIndex((m) => m.kind === 'lift' && m.to > m.from && m.start.A !== 0);
  for (const [k, axes, by] of [
    [lift, 'A, Z, Y', { Y: 0 }],
    [lift - 1, 'Y, A, Z', { Y: 10 }],
  ]) {
    const place = placeOf(R, k, 0.5),
      now = { ...by, Z: 90, A: place.A + 30 },
      { way, text } = S.resumeProgram(R, S.placeIn(R, place, k), now),
      lines = text.split('\n'),
      way0 = lines.slice(
        0,
        lines.findIndex((line) => line.startsWith('M0')),
      );
    assert.equal(way.moves.map((m) => m.ax).join(', '), axes);
    /* where it ends is where the part stopped, each move is written, and that before the prompt */
    const last = Object.fromEntries(way.moves.map((m) => [m.ax, m.to]));
    for (const axis of ['Y', 'Z', 'A'])
      assert.ok(Math.abs((last[axis] ?? now[axis]) - place[axis]) < 0.001, axis);
    assert.deepEqual(
      way0.filter((line) => line.startsWith('G1')).map((line) => line.split(' ')[1]),
      way.moves.map((m) => m.ax + +m.to.toFixed(3)),
    );
    assert.equal(way.hit, false);
    assert.equal(way.min, Math.min(...way.moves.map((m) => m.min)));
    assert.ok(way.min > 0 && way.moves.some((m) => m.prim === way.prim && m.min === way.min));
    assert.ok(way0.some((line) => line.startsWith(`; Way back to it (${axes}): clears, closest`)));
    const byHand = ['Y0', `A${now.A}`, `Z${now.Z}`, `Y${now.Y}`].map((word) => `G1 ${word} F600`),
      { off } = plan.bent(stoppedIn(plan, k, 0.5).concat(byHand, lines));
    assert.ok(off < AS_DRAWN, `${off.toFixed(3)} mm`);
  }
});

test('pins that were turned while they were up bent the wire: the way back shows it', () => {
  const { R } = example('Cable hook'),
    k = firstOf(R, 'bend');
  /* the pins stand beside the wire, before the bend and once it is let go of */
  for (const [move, share] of [
    [k, 0.001],
    [k + 1, 1],
  ]) {
    const place = placeOf(R, move, share),
      stop = S.placeIn(R, place, move),
      wayFrom = (now) => S.resumeWay(R, stop, { ...place, ...now });
    for (const turn of [-40, -5, 5, 40]) {
      const { hit, prim } = wayFrom({ Z: place.Z + turn });
      assert.ok(hit && /^pin/.test(prim), `turned by ${turn}° after move ${move}: ${prim}`);
      assert.equal(wayFrom({ Y: 0, Z: place.Z + turn }).hit, false, 'lowered before');
    }
  }
  /* pins that end below the wire can't touch it: they are lowered first, whether they stood there or stand there now */
  const beside = S.placeIn(R, placeOf(R, k, 0.001), k),
    below = R.P.lift - R.P.pinTop - R.T.wr - 0.1;
  for (const [stop, now] of [
    [beside, { Y: below }],
    [{ ...beside, Y: below }, { Y: 10 }],
  ])
    assert.deepEqual(
      S.resumeWay(R, stop, { ...beside, ...now, Z: 40 })
        .moves.map((m) => [m.ax, m.to])
        .slice(0, 1),
      [['Y', 0]],
    );
  /* only raised or lowered: straight back */
  assert.deepEqual(
    S.resumeWay(R, beside, { ...beside, Y: below }).moves.map((m) => [m.ax, m.to]),
    [['Y', 10]],
  );
  /* there is half a millimetre of room beside a straight wire */
  const place = placeOf(R, k, 0.001);
  for (const turn of [-0.5, 0.5]) {
    const { hit, moves } = S.resumeWay(R, S.placeIn(R, place, k), { ...place, Z: place.Z + turn });
    assert.deepEqual([hit, moves.map((m) => m.ax)], [false, ['Z']], `turned by ${turn}°`);
  }
});

test('pins that would only go down again are not raised first', () => {
  const { R } = example('Cable hook'),
    down = (m) => m.end.Y < m.start.Y,
    k = R.moves.findIndex((m, i) => m.kind === 'release' && down(R.moves[i + 1]));
  /* the pins go down after the release: stopped before, in and after that move, then lowered by hand */
  for (const [move, share] of [
    [k, 1],
    [k + 1, 0.5],
    [k + 1, 1],
  ]) {
    const place = placeOf(R, move, share),
      { way } = S.resumeProgram(R, S.placeIn(R, place, move), { ...place, Y: 0 });
    assert.deepEqual(way.moves, [], `move ${move} at ${share}`);
  }
});

test('a way back that touches the machine is told, with the part it hits', () => {
  let hits = 0;
  for (const { n } of loadExamples()) {
    const { R } = example(n);
    for (const k of movesWithLine(R)) {
      const place = placeOf(R, k, 1),
        /* the disc was turned on with the pins up */
        rest = S.resumeProgram(R, S.placeIn(R, place, k), { Y: 10, Z: place.Z + 40, A: place.A });
      if (!rest || !rest.way.hit) continue;
      hits++;
      const first = rest.way.moves.find((m) => m.hit);
      assert.ok(first.min <= 0 && first.prim, n);
      assert.match(rest.text, /^; Way back to it .*: COLLIDES, closest -?[\d.]+ mm \(.+\)$/m);
    }
  }
  assert.ok(hits > 0, 'no way hits: the check does not see the part');
});

test('the resume program asks before it goes on, also with the prompts switched off', () => {
  for (const profile of [undefined, S.cleanProfile({ prompts: false })]) {
    const { R } = example('U clip', 2, profile),
      second = R.moves.findIndex((m) => m.kind === 'bend' && m.bend === R.bends[1].i),
      last = R.moves.length - 1;
    for (const [k, share, asks, notes] of [
      [second, 0.5, 'M0 (Resuming at bend 2. The part made', { resume: 2, k0: second }],
      [last, 1, 'M0 (Resuming after the last bend. The', { resume: 2, k0: last }],
    ]) {
      const place = placeOf(R, k, share),
        { text, notes: noted } = S.resumeProgram(R, S.placeIn(R, place, k), place),
        lines = text.split('\n'),
        prompt = lines.findIndex((line) => line.startsWith('M0'));
      assert.ok(lines[prompt].startsWith(asks), lines[prompt]);
      assert.deepEqual({ resume: noted.resume, k0: noted.k0 }, notes);
      /* the plan's moves begin after the prompt */
      assert.equal(noted.planLine, prompt + 1);
      assert.ok(noted.lineOf.every((line) => line === -1 || line > prompt));
    }
  }
});

test('a curve that is made in steps counts as one bend', () => {
  const pts = [
      [0, 0, 0],
      [80, 0, 40],
      [80, 80, 0],
      [160, 80, 0],
    ].map(([x, y, r]) => ({ x, y, z: 0, r })),
    { R } = planned({ name: 'Curve', material: 'steel', wireD: 2, pts }),
    bends = R.moves.map((m, k) => k).filter((k) => R.moves[k].kind === 'bend');
  assert.ok(bends.length > 5, `${bends.length} bends`);
  const numbers = bends.map((k) => {
    const place = placeOf(R, k, 0.5),
      { text, notes } = S.resumeProgram(R, S.placeIn(R, place, k), place);
    assert.match(text, new RegExp(`^M0 \\(Resuming at bend ${notes.resume}\\.`, 'm'));
    return notes.resume;
  });
  assert.deepEqual([...new Set(numbers)], [1, 2]);
  assert.equal(numbers.filter((n) => n === (R.rev ? 1 : 2)).length, 1);
});

test('a straight wire goes on too, and its program says that it finishes a part', () => {
  const wire = { name: 'Straight', material: 'steel', wireD: 2 },
    pts = [0, 100].map((x) => ({ x, y: 0, z: 0, r: 0 })),
    { R, bent } = planned({ ...wire, pts }),
    place = placeOf(R, 0, 0.4),
    { text, notes } = S.resumeProgram(R, S.placeIn(R, place), place);
  /* without it the feed monitor would take it for a whole part, and could cut off the piece that is out */
  assert.ok(notes.resume > 0);
  const { off } = bent(['G1 X40 F600', ...text.split('\n')]);
  assert.ok(off < AS_DRAWN, `${off} mm from the drawing`);
});

test('the plan of the whole part stays as it is', () => {
  const { R } = example('Cable hook'),
    before = JSON.stringify([R.lineOf, R.planLine, R.prompts]),
    k = firstOf(R, 'bend'),
    place = placeOf(R, k, 0.5);
  S.resumeProgram(R, S.placeIn(R, place, k), place);
  assert.equal(JSON.stringify([R.lineOf, R.planLine, R.prompts]), before);
});
