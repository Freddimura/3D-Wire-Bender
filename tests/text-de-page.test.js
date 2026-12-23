/* The page's own text in German (app/text-de-page.js): every piece of text and every hover help in index.html
   has German, in i18n.js's table of labels or in one of the tables it asks. A new English text in the page's
   markup fails here until it has German too. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { APP } = require('./helpers');
const { lookup, pagePieces } = require('./german');
const Page = require('../app/text-de-page.js');
const { sample } = require('../app/text-de-table.js');

const { german, isSame } = lookup();
/* text with a word in it: numbers, signs and axis letters are not for translating */
const hasWords = (text) => /[A-Za-z]{2}/.test(text);

test('index.html: every piece of text and every hover help has German', () => {
  const pieces = pagePieces(path.join(APP, 'index.html')).filter((piece) => hasWords(piece.text));
  assert.ok(pieces.length > 500, `${pieces.length} pieces read from index.html`);
  const kinds = new Set(pieces.map((piece) => piece.kind));
  assert.deepEqual([...kinds].sort(), ['aria-label', 'data-tip', 'placeholder', 'text', 'title']);
  const missing = pieces
    .filter((piece) => !german(piece.text) && !isSame(piece.text))
    .map((piece) => `${piece.kind} in #${piece.where}: ${piece.text}`);
  assert.deepEqual(missing, []);
});

test('every row is German, comes out as written and is not taken by another row', () => {
  assert.ok(Page.ROWS.length > 200, `${Page.ROWS.length} rows`);
  for (const row of Page.ROWS) {
    const { english, german: expected } = sample(row);
    assert.notEqual(row[0], row[1], `the same in both languages belongs in SAME: ${row[0]}`);
    assert.equal(Page.translate(english), expected, english);
  }
});

test('the words that are the same in German are not rows as well, and each is still on the page', () => {
  const onPage = new Set(pagePieces(path.join(APP, 'index.html')).map((piece) => piece.text));
  for (const word of Page.SAME) {
    assert.equal(Page.translate(word), null, word);
    assert.ok(onPage.has(word), `no longer in index.html: ${word}`);
  }
});

test('numbers keep the decimal point for i18n.js to turn into a comma', () => {
  for (const [, text] of Page.ROWS) assert.doesNotMatch(text, /\d,\d/, text);
});
