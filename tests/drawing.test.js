'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { build, toPDF } = require('../app/drawing.js');
const { lookup } = require('./german');

const labelPDF = (txt, b = false) => toPDF([{ t: 'tx', x: 10, y: 10, s: 3, txt, b }]);

test('PDF drawing labels encode Latin-1 text with WinAnsi fonts', () => {
  const pdf = labelPDF('Español, façade, Ångström', true);
  assert.ok(pdf.includes(String.raw`(Espa\361ol, fa\347ade, \305ngstr\366m) Tj`));
  assert.match(pdf, /\/BaseFont \/Helvetica-Bold \/Encoding \/WinAnsiEncoding/);
  // eslint-disable-next-line no-control-regex -- the range is the test: the PDF must be plain ASCII
  assert.doesNotMatch(pdf, /[^\x00-\x7f]/);
});

test('PDF drawing labels preserve drawing symbols and escape literal delimiters', () => {
  const pdf = labelPDF('Øø 90° ±×· ²³µ –—… (A\\B) −');
  assert.ok(
    pdf.includes(
      String.raw`(\330\370 90\260 \261\327\267 \262\263\265 \226\227\205 \(A\\B\) -) Tj`,
    ),
  );
});

test('PDF drawing labels write letters and signs their fonts lack as the nearest ones', () => {
  const pdf = labelPDF('Dvořák Łódź ≤ 5 ≥ 3 ≈ ⌀2 €');
  assert.ok(pdf.includes(String.raw`(Dvor\341k L\363dz <= 5 >= 3 ~ \3302 \200) Tj`), pdf);
  assert.ok(labelPDF('“Š” ‘ž’ •').includes(String.raw`(\223\212\224 \221\236\222 \225) Tj`));
});

test('PDF drawing labels replace unsupported code points with question marks', () => {
  const pdf = labelPDF('A\n\x7f\x85東京😀Z');
  assert.ok(pdf.includes('(A??????Z) Tj'));
});

test('PDF stream length and cross-reference offsets address UTF-8 bytes', () => {
  const pdf = Buffer.from(labelPDF('Ångström'));
  const start = Number(/startxref\n(\d+)/.exec(pdf.toString())[1]);
  const [xref, range, , ...entries] = pdf.subarray(start).toString().split('\n');
  assert.equal(xref, 'xref');
  const count = Number(/^0 (\d+)$/.exec(range)[1]);
  for (let id = 1; id < count; id++) {
    const offset = Number(entries[id - 1].slice(0, 10));
    assert.ok(pdf.subarray(offset).toString().startsWith(`${id} 0 obj\n`));
  }
  const stream = /<< \/Length (\d+) >>\nstream\n/.exec(pdf.toString());
  const end =
    Buffer.byteLength(pdf.toString().slice(0, stream.index + stream[0].length)) + Number(stream[1]);
  assert.ok(pdf.subarray(end).toString().startsWith('\nendstream\n'));
});

/* a part for the sheet: two bends, more wire than fits one table row less */
const sheet = (/** @type {object} */ more) =>
  build({
    name: 'Front',
    material: 'Spring steel',
    wireD: 2,
    length: 142.5,
    bends: 1,
    points: [
      { x: 0, y: 0, z: 0, r: 0 },
      { x: 60.5, y: 0, z: 0, r: 6 },
      { x: 60.5, y: 40, z: 0, r: 0 },
    ],
    path: [
      [0, 0, 0],
      [60.5, 0, 0],
      [60.5, 40, 0],
    ],
    lra: [{ n: 1, L: 54.5, R: 0, A: 90 }],
    tail: 34.5,
    tolL: 0.5,
    tolA: 1,
    by: 'F. N.',
    notes: 'Deburr both ends. Bend 0.5 mm over.',
    date: '2026-12-23',
    ...more,
  });
const words = (/** @type {{ prims: any[] }} */ drawing) =>
  drawing.prims.filter((p) => p.t === 'tx').map((p) => p.txt);

test('the drawing sheet is English as built, and German with decimal commas when the interface is German', () => {
  const { german } = lookup();
  /* what WBU.say does on the German page for the place "drawing": that place's row, then decimal commas */
  const say = (/** @type {string} */ text) =>
    (german(`drawing: ${text}`) || text).replace(/(?<![\d.\w])(\d+)\.(\d+)(?![.\d])/g, '$1,$2');
  const english = words(sheet({}));
  for (const text of ['Front', 'Bend table', 'Developed length 142.5 mm · 1 bend', 'Tail 34.5 mm'])
    assert.ok(english.includes(text), text);
  const drawing = sheet({ say });
  const shown = words(drawing);
  for (const text of [
    'Vorderansicht',
    'Draufsicht',
    'Biegetabelle',
    'Biegepunkte (Mittellinie, mm)',
    'Draht Ø2 mm Federstahl',
    'Maßstab 1:1',
    'Gestreckte Länge 142,5 mm · 1 Biegung',
    'Ende 34,5 mm',
    'Allgemeintoleranzen: Längen ±0,5 mm, Winkel ±1°',
    'Gezeichnet: F. N.',
    'Blatt A4 · 2026-12-23',
    '60,5',
  ])
    assert.ok(shown.includes(text), `${text} is not on the sheet: ${shown.join(' | ')}`);
  /* the user's own words stay as typed: a part named like a view, and notes with a number */
  assert.equal(shown.filter((text) => text === 'Front').length, 1, 'the part name');
  assert.ok(shown.includes('Deburr both ends. Bend 0.5 mm over.'), 'the notes');
  /* preview, SVG and PDF are the same sheet */
  assert.match(drawing.svg, />Biegetabelle</);
  assert.match(drawing.pdf(), /\(Biegetabelle\) Tj/);
  assert.match(drawing.pdf(), /\(Ma\\337stab 1:1\) Tj/);
});

test('every word of the drawing sheet has its German: a new label without a row fails here', () => {
  const { german } = lookup();
  const many = Array.from({ length: 40 }, (_, i) => ({ x: i * 10, y: i % 2 ? 10 : 0, z: 0, r: 3 }));
  const texts = [
    ...words(sheet({ name: '', by: '', notes: '' })),
    ...words(
      sheet({
        name: 'Zigzag',
        points: many,
        path: many.map((p) => [p.x, p.y, p.z]),
        lra: many.map((_, n) => ({ n, L: 10, R: 0, A: 90 })),
        bends: 38,
        material: '',
      }),
    ),
  ];
  const same = new Set([
    'X',
    'Y',
    'Z',
    'R',
    'Wire Bender CAM',
    'Zigzag',
    'Deburr both ends. Bend 0.5 mm over.',
  ]);
  for (const text of new Set(texts))
    if (/[A-Za-z]{2}/.test(text) && !same.has(text))
      assert.ok(german(`drawing: ${text}`), `no German for the sheet's text: ${text}`);
});
