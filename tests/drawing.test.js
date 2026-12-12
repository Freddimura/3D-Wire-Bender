'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { toPDF } = require('../app/drawing.js');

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
