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

const texts = (/** @type {{ prims: any[] }} */ drawing) =>
  drawing.prims.filter((p) => p.t === 'tx');
/* the straight pieces of the lines of a sheet, each as [x, y, x, y] */
const pieces = (/** @type {{ prims: any[] }} */ drawing) =>
  drawing.prims
    .filter((p) => p.t === 'l')
    .flatMap(({ pts }) => pts.slice(1).map((q, i) => [...pts[i], ...q]));
/* the width of a text in Helvetica (mm), from the font's own table (thousandths of its size) */
const WIDTHS = Object.entries({
  222: 'ijl',
  278: ' ,.:ft',
  333: 'r()-',
  500: 'ckvxsyz',
  722: 'wDHR',
  778: 'Ø',
  833: 'm',
  944: 'W',
  1000: '…',
});
const width = (/** @type {{ txt: string, s: number }} */ { txt, s }) =>
  ([...txt].reduce(
    (sum, ch) => sum + +(WIDTHS.find(([, letters]) => letters.includes(ch)) || [556])[0],
    0,
  ) *
    s) /
  1000;

test('a long name, material and drawn-by get smaller, or are cut with …, so they stay in the title block', () => {
  const long =
    'Handrail bracket for the west staircase, second floor, left side, revision 12 (galvanised)';
  const drawing = sheet({ name: long, material: long, by: 'W'.repeat(40) });
  const [name, wire, by] = [/^Handrail/, /^Wire Ø/, /^Drawn/].map((start) =>
    texts(drawing).find((p) => start.test(p.txt)),
  );
  for (const p of [name, wire, by]) {
    assert.ok(p.max > 0 && p.s >= 1.8, p.txt);
    assert.ok(width(p) <= p.max, `${p.txt}: ${width(p).toFixed(1)} mm in ${p.max} mm`);
    assert.ok(width(p) > 0.8 * p.max, `${p.txt}: no smaller than it has to be`);
  }
  assert.ok(name.s < 4.2, 'the name is smaller than usual');
  assert.ok(by.txt.endsWith('…'), 'what would become too small to read is cut');
  const usual = texts(sheet({ name: 'Hook' })).find((p) => p.txt === 'Hook');
  assert.equal(usual.s, 4.2, 'a short one has its usual size');
});

test('a long note is written in lines beside the title block, word by word, and nothing of it is lost', () => {
  const note = Array.from({ length: 60 }, (_, i) => `word${i}`).join(' ');
  const drawing = sheet({ notes: note }),
    lines = texts(drawing).filter((p) => /^word/.test(p.txt));
  assert.ok(lines.length > 1);
  assert.equal(lines.map((p) => p.txt).join(' '), note);
  const [, titleBlock] = drawing.prims.filter((p) => p.t === 'rect');
  for (const [i, p] of lines.entries()) {
    assert.ok(p.y < 200, 'inside the frame');
    assert.ok(p.x + width(p) < titleBlock.x, 'beside the title block');
    if (i) assert.ok(p.y - lines[i - 1].y > p.s, 'the lines do not touch');
  }
  /* a word longer than a line is broken too */
  const link = 'x'.repeat(400);
  const broken = texts(sheet({ notes: link })).filter((p) => /^x+$/.test(p.txt));
  assert.equal(broken.map((p) => p.txt).join(''), link);
});

test('parts of every size stay inside the frame, with their dimensions and the note', () => {
  const flat = (/** @type {number} */ across, /** @type {number} */ depth) => {
    const points = [
      { x: 0, y: 0, z: 0, r: 0 },
      { x: across, y: 0, z: 0, r: 6 },
      { x: across, y: depth, z: 0, r: 0 },
    ];
    return sheet({ points, path: points.map((p) => [p.x, p.y, p.z]), notes: 'Deburr both ends' });
  };
  /* 70 to 90 mm deep: the dimension under the top view was on the note */
  for (const [across, depth] of [
    [60, 70],
    [60, 80],
    [60, 90],
    [5, 5],
    [2400, 900],
    [5000, 3000],
    [90000, 60000],
  ]) {
    const drawing = flat(across, depth);
    for (const [x1, y1, x2, y2] of pieces(drawing))
      assert.ok(
        Math.min(x1, x2) >= 10 &&
          Math.max(x1, x2) <= 287 &&
          Math.min(y1, y2) >= 10 &&
          Math.max(y1, y2) <= 200,
        `${across} × ${depth}: a line from ${x1}, ${y1} to ${x2}, ${y2} leaves the frame`,
      );
    const noteY = texts(drawing).find((p) => p.txt === 'Deburr both ends').y;
    for (const p of texts(drawing))
      if (p.txt === String(across))
        assert.ok(p.y < noteY - 2.4, `${across} × ${depth}: the dimension is on the note`);
  }
});

test('the number of a point stands beside the wire, not on it', () => {
  /* a point in the middle of a straight has no outside: its number goes to one side */
  const straight = (/** @type {number[]} */ [x, y, z]) => {
    const points = [0, 40, 90].map((at) => ({ x: at * x, y: at * y, z: at * z, r: 0 }));
    return sheet({ points, path: points.map((p) => [p.x, p.y, p.z]) });
  };
  for (const drawing of [
    sheet({}),
    straight([1, 0, 0]),
    straight([0, 1, 0]),
    straight([1, 2, 0]),
    straight([1, 1, 3]),
  ]) {
    const numbers = texts(drawing).filter(
      (p) => /^[012]$/.test(p.txt) && p.s === 2.4 && p.a === 'c',
    );
    assert.equal(numbers.length, 3);
    for (const { txt, x, y } of numbers) {
      const middle = y - 0.85; // a digit is 1.7 mm high
      const away = pieces(drawing).map(([x1, y1, x2, y2]) => {
        const [vx, vy] = [x2 - x1, y2 - y1],
          along = ((x - x1) * vx + (middle - y1) * vy) / (vx * vx + vy * vy || 1),
          t = Math.max(0, Math.min(1, along));
        return Math.hypot(x1 + t * vx - x, y1 + t * vy - middle);
      });
      assert.ok(
        Math.min(...away) > 1.2,
        `${txt} is ${Math.min(...away).toFixed(2)} mm from a line`,
      );
    }
  }
});

test('centred text in the PDF is in the centre, in both fonts, with and without accents', () => {
  /* the widths in Helvetica and Helvetica Bold (thousandths of the size) */
  for (const [txt, regular, bold] of [
    ['Front', 611 + 333 + 556 + 556 + 278, 611 + 389 + 611 + 611 + 333],
    ['Îlot Š', 278 + 222 + 556 + 278 + 278 + 667, 278 + 278 + 611 + 333 + 278 + 667],
  ])
    for (const b of [false, true]) {
      const pdf = toPDF([{ t: 'tx', x: 100, y: 10, s: 10, a: 'c', txt, b }]),
        [, x] = /([\d.]+) [\d.]+ T[dm]/.exec(pdf),
        middle = +x / (72 / 25.4) + ((b ? bold : regular) * 10) / 2000;
      assert.ok(Math.abs(middle - 100) < 0.01, `${txt}${b ? ' (bold)' : ''}: ${middle} mm`);
    }
});

test('a very long note caps height instead of collapsing the orthographic scale to 1:1000', () => {
  const note = Array.from({ length: 240 }, (_, i) => `word${i}`).join(' ');
  const drawing = sheet({ notes: note });
  assert.ok(drawing.scale[0] / drawing.scale[1] >= 1 / 2, `scale ${drawing.scale.join(':')}`);
  const lines = texts(drawing).filter((p) => /^word/.test(p.txt));
  assert.equal(lines.map((p) => p.txt).join(' '), note);
  for (const p of lines) assert.ok(p.y < 200 && p.y > 125, `note line y=${p.y}`);
});
