/* The tables of German text (app/text-de-*.js) that i18n.js asks after its own labels: every row is German,
   comes out as written, and its English is still what the app's code writes. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { APP } = require('./helpers');
const { lookup } = require('./german');
const { sample } = require('../app/text-de-table.js');

const { tables, german } = lookup();
const rows = tables.flatMap((table) => table.ROWS);

/* the English the app writes: its scripts, its page and the note of the built-in machine, without the German
   modules themselves */
const written = fs
  .readdirSync(APP)
  .filter((file) => /\.(js|html)$/.test(file) && !/^(i18n|safety-de|text-de.*)\.js$/.test(file))
  .map((file) => fs.readFileSync(path.join(APP, file), 'utf8'))
  .concat(JSON.parse(fs.readFileSync(path.join(APP, 'machine', 'wb5.json'), 'utf8')).note)
  .join('\n')
  .replace(/&#x27;/g, "'")
  .replace(/&amp;/g, '&')
  .replace(/\\(['"`])/g, '$1')
  .replace(/\s+/g, ' ');
/* the fixed words of a row, cut where the code may have put a value or joined two pieces */
const fixedParts = (english) =>
  english
    .split(/\{(?:n|t|l|s|\?)?\}/)
    .flatMap((part) => part.split(/[.;:,()…·] /))
    .map((part) => part.replace(/^[\s.;:,()…·]+|[\s.;:,()…·]+$/g, ''))
    .filter((part) => part.split(' ').length >= 3);

test('there are tables, and i18n.js asks every one of them', () => {
  assert.ok(tables.length >= 2, `${tables.length} tables`);
  assert.ok(rows.length > 500, `${rows.length} rows`);
});

test('every row is German, comes out as written and is not taken by another row of its table', () => {
  for (const table of tables)
    for (const row of table.ROWS) {
      assert.notEqual(row[0], row[1], `the same in both languages belongs in SAME: ${row[0]}`);
      for (const plural of [true, false]) {
        const { english, german: expected } = sample(row, {
          plural,
          number: plural ? '12.5' : '1',
        });
        assert.equal(table.translate(english), expected, english);
      }
    }
});

test('the page finds every row: no earlier table or label takes its text and gives other German', () => {
  for (const row of rows) {
    const { english, german: expected } = sample(row);
    assert.equal(german(english), expected, english);
  }
});

/* sentences the code joins from pieces ('Collision' + ' in bend ' + n) are named in their module's JOINED: a search
   for the sentence cannot find them, so their words are looked for */
const joined = new Set(tables.flatMap((table) => table.JOINED || []));

test("every row's English is still in the app's code", () => {
  const gone = [];
  for (const english of joined)
    assert.ok(
      rows.some((row) => row[0] === english),
      `not a row any more: ${english}`,
    );
  for (const [english] of rows) {
    if (joined.has(english)) {
      for (const word of english.match(/[A-Za-z]{5,}/g) || [])
        if (!written.includes(word)) gone.push(`${word}  ←  ${english}`);
    } else
      for (const part of fixedParts(english))
        if (!written.includes(part)) gone.push(`${part}  ←  ${english}`);
  }
  assert.deepEqual(gone, []);
});

test('a row is in JOINED only when the search for its sentence fails', () => {
  for (const english of joined)
    assert.ok(
      fixedParts(english).some((part) => !written.includes(part)),
      `the code has this sentence whole: ${english}`,
    );
});

test('numbers keep the decimal point for i18n.js to turn into a comma', () => {
  for (const [, text] of rows) assert.doesNotMatch(text, /\d,\d/, text);
});

test('the German keeps every slot of the English', () => {
  for (const [english, text] of rows) {
    const slots = [...english.matchAll(/\{(n|t|l|s|\?)?\}/g)];
    slots.forEach((slot, index) => {
      /* a plural s has no place of its own in the German: the word it belongs to is picked by a count */
      if (slot[1] === 's') return;
      assert.match(text, new RegExp(`\\{${index + 1}[:}]`), `slot ${index + 1} of: ${english}`);
    });
    for (const place of text.matchAll(/\{(\d+)/g))
      assert.ok(+place[1] <= slots.length, `no slot ${place[1]} in: ${english}`);
  }
});
