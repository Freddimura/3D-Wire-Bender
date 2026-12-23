/* The table format of the text-de-*.js modules (app/text-de-table.js): rows of English and German with slots
   for what changes. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { make, sample, clean } = require('../app/text-de-table.js');

const table = make([
  ['Save part', 'Teil speichern'],
  ['Plan', 'Plan'],
  ['Opened “{}”', '„{1}“ geöffnet'],
  ['{n} of {n} simulations', '{1} von {2} Simulationen'],
  ['State: {t}', 'Zustand: {1}'],
  ['Idle', 'Bereit'],
  ['{} is not connected', '{1} ist nicht verbunden'],
  ['The feed monitor is not connected', 'Der Vorschubwächter ist nicht verbunden'],
  ['Moved {} to {}', '{2} hat jetzt {1}'],
]);

test('a whole piece is found whatever the white space around and inside it', () => {
  assert.equal(table.translate('Save part'), 'Teil speichern');
  assert.equal(table.translate('  Save\n      part '), 'Teil speichern');
  assert.equal(clean(' a \n b '), 'a b');
});

test('text the table does not know, an empty text and a word that is the same in German give null', () => {
  assert.equal(table.translate('Save'), null);
  assert.equal(table.translate('Save part now'), null);
  assert.equal(table.translate(''), null);
  assert.equal(table.translate(null), null);
  assert.equal(table.translate('Plan'), null);
});

test('slots: any text stays as it is, a number must be a number, and the German may reorder them', () => {
  assert.equal(table.translate('Opened “L bracket”'), '„L bracket“ geöffnet');
  assert.equal(table.translate('3 of 12 simulations'), '3 von 12 Simulationen');
  assert.equal(table.translate('−1.5 of 12 simulations'), '−1.5 von 12 Simulationen');
  assert.equal(table.translate('few of 12 simulations'), null);
  assert.equal(table.translate('Moved the pin to Y'), 'Y hat jetzt the pin');
});

test('a {t} slot is itself looked up, and stays as it is when the table does not know it', () => {
  assert.equal(table.translate('State: Idle'), 'Zustand: Bereit');
  assert.equal(table.translate('State: Alarm'), 'Zustand: Alarm');
});

test('the row with more fixed text wins over a general one', () => {
  assert.equal(
    table.translate('The feed monitor is not connected'),
    'Der Vorschubwächter ist nicht verbunden',
  );
  assert.equal(table.translate('The board is not connected'), 'The board ist nicht verbunden');
});

test('sample fills a row the way the tests of each table check it', () => {
  assert.deepEqual(sample(['{n} of {n} simulations', '{1} von {2} Simulationen']), {
    english: '12.5 of 12.5 simulations',
    german: '12.5 von 12.5 Simulationen',
  });
  assert.deepEqual(sample(['Opened “{}”', '„{1}“ geöffnet'], { text: 'A' }), {
    english: 'Opened “A”',
    german: '„A“ geöffnet',
  });
});
