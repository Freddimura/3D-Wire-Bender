/* How messages name the parts of the machine: in plain words, with German for every part of the machine the app comes
   with, and an imported machine's parts as its CAD names them. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { examplePart, loadSim } = require('./helpers');
const { lookup } = require('./german');
const { partGerman } = require('../app/text-de.js');

const S = loadSim();
const P = S.cleanProfile(null);
const { german } = lookup();
/* every part the collision check knows, on the built-in machine and on the simple one */
const shapes = [P, S.cleanProfile({ simpleModel: true })].flatMap(
  (profile) => S.buildModel(profile, S.tooling(profile, 2, 'Mild steel')).prims,
);
const names = [...new Set(shapes.map((shape) => S.partName(shape.n)))];

test('a part of the machine has a plain name: no group, no drawing number, no size', () => {
  assert.ok(names.length > 40, `${names.length} names`);
  for (const name of names) {
    assert.doesNotMatch(name, /\/|\d[a-z]|[a-z]\d|\d{2}|\bmm\b/i, name);
    assert.match(name, /[a-z]{3}/, name);
  }
  const plain = {
    'head / HD-02 nose': 'nose',
    'head / HD-01 head plate 15 mm': 'head plate',
    'lift / AR-01 arm 30x60 with D80 boss and nut window 44x': 'arm',
    'head / P05 head cover upper -Y': 'head cover upper -Y',
    'fixed / Floor beam 4040x600 front': 'floor beam front',
    'fixed / HRP130 stage housing 3': 'stage housing 3',
    'fixed / Foot 2 stud M8': 'foot 2 stud',
    'fixed / EL-01': 'cabinet side +Y',
    'Pin −Y': 'pin −Y',
    'Nozzle bushing (die)': 'nozzle bushing (die)',
  };
  for (const [name, said] of Object.entries(plain)) {
    assert.ok(shapes.some((shape) => shape.n === name) || name === 'Pin −Y', name);
    assert.equal(S.partName(name), said);
  }
});

test('a part of another machine: the last level of its name that somebody chose', () => {
  const said = {
    'BH-02 nozzle holder': 'nozzle holder',
    'Bend head v3 / Guide rail MGN12 300 mm': 'guide rail',
    'HD-02 nose / Body1': 'nose',
    'HD-02 nose / Körper1': 'nose',
    'Cover / Component2 v1:1': 'cover',
    'Assembly / Winkel40': 'Winkel40',
    'fixed / XY-99': 'XY-99',
    'Bracket 12.5 mm': 'bracket',
    'Part 12': 'part 12',
    /* nobody named anything: the whole name, so the body can be found in the CAD */
    'head / Körper3': 'head / körper3',
  };
  for (const [name, plain] of Object.entries(said)) assert.equal(S.partName(name), plain, name);
});

test('every part of the machine has a German name, alone and in a message', () => {
  for (const name of names) {
    const de = partGerman(name);
    assert.ok(de && de !== name, name);
    assert.doesNotMatch(de, /#|\b(?:head|cover|stage|foot|side|front|rear|upper|lower)\b/, de);
    assert.equal(german(`machine part: ${name}`), de);
    assert.equal(
      german(`Bend 2, bending: the wire hits the ${name}.`),
      `Biegung 2, Biegen: Der Draht kollidiert mit „${de}“.`,
    );
  }
  assert.equal(partGerman('Winkel40'), null);
  assert.equal(partGerman('foot 2 cover'), null);
});

test('a plan, its summary and its G-code name the part the wire hits', () => {
  /* the last leg folded back over the nose */
  const hook = examplePart(S, P, 'L bracket');
  hook.pts[2] = { ...hook.pts[2], x: hook.pts[1].x - 60, y: 8 };
  const R = S.plan(hook, P, { optimize: false }),
    { hit, minPrim } = S.summarize(R);
  assert.deepEqual([hit.prim, minPrim], ['nose', 'nose']);
  assert.match(R.warnings[0].msg, /: the wire hits the nose\.$/);
  assert.match(S.gcode(R), /^; Simulated: \d+ collision\(s\), closest -[\d.]+ mm \(nose\);/m);
  const places = Object.values(S.insight(R)).map((place) => place.prim);
  assert.ok(places.includes('nose'));
  assert.ok(places.every((name) => names.includes(name)));
});
