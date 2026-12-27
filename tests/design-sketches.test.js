/* Tests for app/design-sketches.js: the machine silhouettes, the facts Design › How this machine collides
   quotes from the built-in machine model, and the example thumbnails. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSim } = require('./helpers.js');

globalThis.WBSim = loadSim();
const K = require('../app/design-sketches.js');
const P = globalThis.WBSim.cleanProfile({});
const S0 = { A: 0, Y: P.lift, Z: 0, X: 0 };
const rules = K.collisionRules(P, 2, '');
const count = (svg, tag) => (svg.match(new RegExp(`<${tag}\\b`, 'g')) || []).length;
const numbers = (svg) => [...svg.matchAll(/="(-?\d+(?:\.\d+)?)"/g)].map((m) => +m[1]);

test('collision rules: the facts come from the built-in model for this wire', () => {
  assert.equal(rules.prof, P);
  assert.ok(rules.M.prims.length > 10, 'model built');
  assert.equal(rules.pinClear, Math.ceil(rules.T.pinX + rules.T.hr + rules.T.wr + 0.5));
  assert.ok(rules.decks.length >= 1, 'bend tower decks found');
  assert.deepEqual(
    rules.decks,
    [...rules.decks].sort((a, b) => b - a),
    'highest deck first',
  );
  assert.ok(
    rules.decks.every((z) => z < 0),
    'the tower is under the wire',
  );
  assert.ok(rules.noseF && rules.noseM, 'nozzle holder found');
  assert.ok(rules.noseM.r >= rules.noseF.r, 'the cone widens behind the nozzle');
  assert.ok(rules.plX < 0, 'the head plate is behind the nozzle');
  const thick = K.collisionRules(P, 4, '');
  assert.ok(thick.pinClear >= rules.pinClear, 'thicker wire: the pins need at least as much room');
});

test('machine silhouette: shapes inside the window, the wire and the nozzle', () => {
  const wires = [
    {
      pts: [
        [-60, 0, 0],
        [20, 0, 0],
        [20, 45, 0],
      ],
      cls: 'mwire h',
    },
    {
      pts: [
        [-60, 0, 0],
        [40, 0, 0],
      ],
    },
  ];
  const svg = K.machineSVG('top', rules.M, S0, P, wires, {
    w: 220,
    h: 150,
    win: [-50, 70, -40, 60],
    label: 'From above',
  });
  assert.match(
    svg,
    /^<svg class="msil" viewBox="0 0 220 150" width="220" height="150" role="img" aria-label="From above">/,
  );
  assert.ok(count(svg, 'rect') + count(svg, 'circle') > 2, 'machine parts drawn');
  assert.equal(count(svg, 'polyline'), 2);
  assert.match(svg, /<polyline class="mwire h" points="[^"]+"\/><polyline class="mwire" /);
  assert.match(
    svg,
    /<circle class="mnoz" cx="91\.7" cy="110\.0" r="1\.6"\/><\/svg>$/,
    'nozzle at 0,0',
  );
  assert.ok(numbers(svg).every((v) => Number.isFinite(v)));
});

test('machine silhouette: the cabinet and the table are left out, parts outside the window too', () => {
  const svg = K.machineSVG('end', rules.M, S0, P, [], {
    w: 100,
    h: 100,
    win: [5000, 5100, 5000, 5100],
    label: 'nothing here',
  });
  assert.equal(count(svg, 'rect'), 0);
  assert.equal(count(svg, 'circle'), 1, 'only the nozzle marker');
});

test('primitive outline: a cylinder along the view axis is a circle, anything else a rectangle', () => {
  const cyl = { t: 'cyl', g: 'head', ax: 2, i1: 0, i2: 1, c: [3, 4], lo: -5, hi: 5, r: 2 };
  assert.deepEqual(K.primitiveOutline(cyl, S0, P, 'top'), { circ: true, cx: 3, cy: 4, r: 2 });
  const box = { t: 'box', g: 'head', bmin: [0, -1, -2], bmax: [4, 1, 2] };
  assert.deepEqual(K.primitiveOutline(box, S0, P, 'end'), { x0: -1, x1: 1, y0: -2, y1: 2 });
  assert.deepEqual(K.primitiveOutline(box, S0, P, 'side'), { x0: 0, x1: 4, y0: -2, y1: 2 });
  /* a straight lift (older heads): Y above the profile's lift raises the pins by as much */
  const straight = { ...P, liftPivotX: 0 };
  const lift = K.primitiveOutline(
    { ...box, g: 'lift' },
    { ...S0, Y: P.lift + 3 },
    straight,
    'side',
  );
  assert.deepEqual([lift.y0, lift.y1], [1, 5]);
  /* the v5 arm tilts about its pivot: a box at the pin centre drops by the lift (Y is arc length there, so within
     0.1 mm), one nearer the pivot by less */
  const pinX = P.pinR * Math.cos(P.pinAng * (Math.PI / 180));
  const atPin = { t: 'box', g: 'lift', bmin: [pinX, -1, 0], bmax: [pinX, 1, 0] };
  const up = K.primitiveOutline(atPin, { ...S0, Y: P.lift - 10 }, P, 'side');
  assert.ok(Math.abs(up.y0 - -10) < 0.1 && Math.abs(up.y1 - -10) < 0.1, JSON.stringify(up));
  const back = { t: 'box', g: 'lift', bmin: [-95, -1, 0], bmax: [-95, 1, 0] };
  const nut = K.primitiveOutline(back, { ...S0, Y: P.lift - 10 }, P, 'side');
  assert.ok(Math.abs(nut.y0 - (-10 * 90) / (pinX + 185)) < 0.1, JSON.stringify(nut));
  /* the bend disc turns with Z */
  const disc = K.primitiveOutline({ ...box, g: 'disc' }, { ...S0, Z: 90 }, P, 'top');
  assert.ok(Math.abs(disc.x0 - -1) < 1e-9 && Math.abs(disc.x1 - 1) < 1e-9);
  assert.ok(Math.abs(disc.y0 - 0) < 1e-9 && Math.abs(disc.y1 - 4) < 1e-9);
});

test('example thumbnail: fits the box, the dot on the first point', () => {
  const svg = K.isoSketch([
    [0, 0, 0],
    [50, 0, 0],
    [50, 30, 0],
  ]);
  assert.equal(
    svg,
    '<svg viewBox="0 0 150 96" class="exsvg" aria-hidden="true"><polyline points="31.7,88.0 118.3,38.0 66.3,8.0"/><circle cx="31.7" cy="88.0" r="2.6"/></svg>',
  );
  const small = K.isoSketch(
    [
      [0, 0, 0],
      [10, 10, 10],
    ],
    60,
    40,
  );
  assert.ok(numbers(small).every((v) => v >= 0 && v <= 60));
  assert.ok(K.isoSketch([[0, 0, 0]]).includes('<circle'), 'one point does not divide by zero');
});

test('machineSVG escapes quotes and HTML characters in aria-label', () => {
  const svg = K.machineSVG('top', rules.M, S0, P, [], {
    w: 100,
    h: 100,
    win: [-10, 10, -10, 10],
    label: 'A "quote" & <tag>',
  });
  assert.match(svg, /aria-label="A &quot;quote&quot; &amp; &lt;tag&gt;"/);
});
