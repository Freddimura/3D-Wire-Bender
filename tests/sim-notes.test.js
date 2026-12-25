'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const N = require('../app/sim-notes.js');

const blank = () => ({ errors: [], warnings: [], notes: [], moves: [] });

test('numbers in sentences drop trailing zeros and show a dash when not finite', () => {
  assert.deepEqual(
    [N.fx(1.5), N.fx(2), N.fx(1.234, 1), N.fx(-0.001), N.fx(Infinity), N.fx(NaN)],
    ['1.5', '2', '1.2', '0', '—', '—'],
  );
});

test('the part notes name tight bends, unknown springback, torque and cracking', () => {
  const res = blank();
  const T = {
    Rc: 5,
    rn: 4,
    sb: { known: false },
    force: { lvl: 'err', T: 30, avail: 20 },
    crack: { rn: 4, need: 6 },
  };
  const base = Object.assign([{}, {}, {}], { rad: [0, 3, 0] });
  N.partNotes(res, { material: 'Steel' }, T, base, 2);
  assert.match(res.notes[0].msg, /^1 bend is drawn tighter .* R 5 \(nozzle exit R 4/);
  assert.match(res.notes[1].msg, /No springback values for “Steel”/);
  assert.match(res.errors[0].msg, /needs about 30 N·m at the disc, more than the 20 N·m/);
  assert.match(res.warnings[0].msg, /inside bend radius is 4 mm .* at least 6 mm/);
  const calm = blank();
  const roomy = Object.assign([{}, {}, {}], { rad: [0, 6, 0] });
  N.partNotes(
    calm,
    { material: 'Steel' },
    { Rc: 5, sb: { known: true, src: 'calibrated' } },
    roomy,
    2,
  );
  assert.deepEqual([calm.notes, calm.errors, calm.warnings], [[], [], []]);
});

test('what helps against a collision depends on the part that is hit and on the angle', () => {
  const T = { maxDesign: 137.24 },
    advice = (shape, theta) => N.hitAdvice(shape, { dn: 3, theta }, T),
    nose = { n: 'head / HD-02 nose', g: 'head' };
  for (const tool of [
    { n: 'Pin +Y', g: 'disc', pin: true },
    { n: 'Bend disc', g: 'disc' },
  ])
    assert.equal(
      advice(tool, 150),
      'The wire meets the bend tooling. A longer straight before bend 3 gives the pins room.',
    );
  assert.equal(
    advice(nose, 137.3),
    'This wire can be bent to 137.2° in one bend. A larger radius goes farther: such a curve is made in small steps.',
  );
  for (const [part, name] of [
    [nose, 'nose'],
    [{ n: 'fixed / RO-01 front plate 15 mm', g: 'fixed' }, 'front plate'],
    [{ n: 'lift / AR-01 arm 30x60', g: 'lift' }, 'arm'],
  ])
    assert.equal(
      advice(part, 137.2),
      `The leg made so far swings into the ${name}. A shorter leg before bend 3, or a different bend order (other start end), usually clears it.`,
    );
});

test('the search note says what improved, or that the first plan was best', () => {
  const greedy = {
    coll: 2,
    warn: 0,
    minC: 0,
    time: 20,
    rev: false,
    bends: [{ i: 1, key: 's|0|0|up' }],
  };
  const best = {
    coll: 0,
    warn: 1,
    minC: 1.5,
    time: 18,
    rev: false,
    bends: [{ i: 1, key: 'o|0|0|up' }],
  };
  const res = blank();
  N.searchNote(res, { n: 7, greedy, improved: true, seeded: null }, best, { label: 'a U' });
  assert.equal(
    res.notes[0].msg,
    'Whole-part planning tried 7 sequences and changed 1 bend: no collisions instead of 2, closest approach 0 → 1.5 mm, cycle 20 → 18 s. The bends list says what changed.',
  );
  N.explainChanges(best, greedy);
  assert.equal(
    best.bends[0].why,
    'head flipped 180°, bending with the other pin: gives the whole part a better result',
  );
  const same = blank();
  N.searchNote(same, { n: 3, greedy, improved: false, seeded: null }, greedy, { label: 'a U' });
  assert.deepEqual(same.notes[0], {
    opt: true,
    quiet: true,
    msg: 'Whole-part planning tried 3 other sequences; the first plan was already the best.',
  });
});

test('the bend speed note compares bending time with one speed', () => {
  const res = blank();
  res.moves = [
    { kind: 'bend', from: 0, to: 90, F: 3600 },
    { kind: 'release', from: 90, to: 0, F: 3600 },
    { kind: 'feed', from: 0, to: 10, F: 1000 },
  ];
  N.bendSpeedNote(res, { whip: 1, bendF: 1800 });
  assert.equal(
    res.notes[0].msg,
    'Bend speed follows each leg: 3600°/min (short legs bend faster). Bending takes 3 s instead of 6 s at one speed.',
  );
  const off = { ...blank(), moves: res.moves };
  N.bendSpeedNote(off, { whip: 0, bendF: 1800 });
  assert.deepEqual(off.notes, []);
});
