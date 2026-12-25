/* The printed setup sheet (app/setup-sheet.js): what it tells the operator, and that a German one is German from
   start to end. It is a file of its own, so nothing on the page translates it later. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { html } = require('../app/setup-sheet.js');
const { examplePart, loadSim } = require('./helpers');
const { htmlPieces, lookup } = require('./german');

const S = loadSim();
const P = S.cleanProfile({});
const { german, isSame } = lookup();

const esc = (/** @type {unknown} */ text) =>
  String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const ENGLISH = { esc, lang: 'en', say: (/** @type {string} */ text) => text };

/* the bends of the drawing the way Program groups them (program.js prepCues): a curve made in steps is one */
function bendsOf(/** @type {any} */ plan) {
  /** @type {Map<number, any>} */
  const byNumber = new Map();
  for (const bend of plan.bends) {
    const one = byNumber.get(bend.dn) || {
      dn: bend.dn,
      pt: bend.pt,
      step: bend.step,
      bends: [],
      first: bend,
      theta: 0,
      min: Infinity,
    };
    one.bends.push(bend);
    one.theta += bend.theta;
    one.min = Math.min(one.min, bend.min);
    byNumber.set(bend.dn, one);
  }
  return [...byNumber.values()];
}
const sheetOf = (/** @type {any} */ part, /** @type {object} */ more) => {
  const plan = S.plan(part, P, { optimize: false });
  return {
    plan,
    bends: bendsOf(plan),
    status: 'Collision-free',
    springback: 'starting guess',
    time: '0:12',
    made: '25.12.2026, 18:00:00',
    image: 'data:image/png;base64,AAAA',
    ...more,
  };
};
const textOf = (/** @type {string} */ page) => htmlPieces(page).map((piece) => piece.text);
/* the cells of the bend table, row by row */
const table = (/** @type {string} */ page) =>
  [...page.matchAll(/<tr>(<td>.*?)<\/tr>/g)].map((row) =>
    [...row[1].matchAll(/<td>(.*?)<\/td>/g)].map((cell) => cell[1]),
  );

/* a curve far over the machine's own bend radius: made in steps */
const CURVE = {
  name: 'Curve',
  material: 'Mild steel',
  wireD: 2,
  pts: [
    { x: 0, y: 0, z: 0, r: 0 },
    { x: 100, y: 0, z: 0, r: 30 },
    { x: 100, y: 100, z: 0, r: 0 },
  ],
};

test('the sheet names the wire, the tooling, where to start and every bend with the numbers of the plan', () => {
  const sheet = sheetOf(examplePart(S, P, '3D corner')),
    page = html(sheet, ENGLISH),
    texts = textOf(page),
    { T, minC, rev, bends } = sheet.plan;
  for (const text of [
    'Setup sheet: 3D corner',
    'Ø2 mm Mild steel',
    `${T.set} (pin head Ø${T.head}, $100 ${+T.s100.toFixed(2)})`,
    '0:12',
    `Collision-free, closest ${+minC.toFixed(1)} mm`,
    `${rev ? 'last' : 'first'} point of the drawing`,
  ])
    assert.ok(texts.includes(text), `${text} is not on the sheet: ${texts.join(' | ')}`);
  const rows = table(page);
  assert.ok(rows.length >= 2);
  assert.equal(rows.length, bends.length);
  bends.forEach((/** @type {any} */ bend, /** @type {number} */ index) => {
    const [number, point, angle, disc, head, feed, side, clear] = rows[index];
    assert.deepEqual([+number, +point], [bend.dn, bend.pt]);
    const near = (
      /** @type {string} */ shown,
      /** @type {number} */ real,
      /** @type {number} */ digits,
    ) =>
      assert.ok(Math.abs(parseFloat(shown) - real) <= 0.51 / 10 ** digits, `${shown} for ${real}`);
    near(angle, bend.theta, 1);
    near(disc, bend.s * bend.zcmd, 2);
    near(head, bend.A, 1);
    near(feed, bend.X, 2);
    near(clear, bend.min, 1);
    assert.equal(side, bend.s < 0 ? '−' : '+');
  });
});

test('a curve made in steps is one line, a hit and a pin shift are named, and a gap is only given when there is one', () => {
  const curve = sheetOf(CURVE),
    steps = curve.plan.bends.length,
    [row] = table(html(curve, ENGLISH));
  assert.ok(steps > 3, `${steps} steps`);
  assert.equal(table(html(curve, ENGLISH)).length, 1);
  assert.equal(row[3], `R 30, ${steps} steps`);
  assert.equal(row[2], '90°');

  const hit = sheetOf(examplePart(S, P, 'L bracket'), { status: '1 collision' });
  hit.plan.minC = -1.2;
  hit.bends[0].min = -1.2;
  hit.bends[0].first = { ...hit.bends[0].first, shift: true, s: 1 };
  const page = html(hit, ENGLISH);
  assert.equal(table(page)[0][6], '+ shift');
  assert.equal(table(page)[0][7], 'HIT');
  assert.ok(textOf(page).includes('1 collision'), 'the status without a gap');
  assert.doesNotMatch(page, /closest/);
});

test("the part's name is text, never markup, and a part without a name or a material has a whole sheet", () => {
  const named = html(
    sheetOf({ ...examplePart(S, P, 'L bracket'), name: '<img src=x> & "Co"' }),
    ENGLISH,
  );
  assert.ok(named.includes('<h1>&lt;img src=x> &amp; &quot;Co&quot;</h1>'), 'the heading');
  assert.equal([...named.matchAll(/<img /g)].length, 1, 'only the picture of the part');
  const bare = html(
    sheetOf({ ...examplePart(S, P, 'L bracket'), name: '', material: '' }),
    ENGLISH,
  );
  assert.ok(textOf(bare).includes('Wire part'));
  assert.ok(textOf(bare).includes('Ø2 mm'));
  for (const page of [named, bare]) assert.doesNotMatch(page, /undefined|null|NaN|Infinity/);
});

test('on the German page every word of the sheet is German: a new label without a row fails here', () => {
  /** @type {Set<string>} */
  const missing = new Set();
  /* what WBU.say does on the German page: that place's row, or every table without a place; then decimal commas */
  const say = (/** @type {string} */ text, /** @type {string} */ place) => {
    const found = german(place ? `${place}: ${text}` : text);
    if (!found && !isSame(text) && /[A-Za-z]{2}/.test(text.replace(/\bmm\b/g, '')))
      missing.add(text);
    return (found || text).replace(/(?<![\d.\w])(\d+)\.(\d+)(?![.\d])/g, '$1,$2');
  };
  const hit = sheetOf({ ...examplePart(S, P, 'L bracket'), name: 'Steps' });
  hit.bends[0].min = -1;
  hit.bends[0].first = { ...hit.bends[0].first, shift: true };
  hit.plan.rev = !hit.plan.rev;
  const pages = [sheetOf(CURVE), sheetOf(examplePart(S, P, 'L bracket')), hit].map((sheet) =>
    html(sheet, { esc, say, lang: 'de' }),
  );
  assert.deepEqual([...missing], []);
  assert.match(pages[0], /^<!DOCTYPE html><html lang="de">/);
  const texts = pages.flatMap(textOf);
  for (const text of [
    'Rüstblatt: Curve',
    'Draht',
    'Ø2 mm Baustahl',
    'Beginn',
    'am ersten Punkt der Zeichnung',
    'am letzten Punkt der Zeichnung',
    'Abstand mm',
    'TREFFER',
  ])
    assert.ok(texts.includes(text), `${text} is not on the sheets: ${texts.join(' | ')}`);
  assert.match(pages[0], / alt="Fertiges Teil in der Maschine">/);
  assert.ok(texts.some((text) => /^Kollisionsfrei, kleinster Abstand \d+(,\d)? mm$/.test(text)));
  assert.ok(texts.some((text) => /^\d+(,\d+)? % \+ \d+(,\d+)?° \(Startschätzung\)$/.test(text)));
  /* the part is called "Steps" by its maker: a name is never translated */
  assert.ok(pages[2].includes('<h1>Steps</h1>'));
});
