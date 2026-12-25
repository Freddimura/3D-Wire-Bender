/* The table format of the text-de-*.js modules (app/text-de-table.js): rows of English and German with slots
   for what changes. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { make, sample, clean, known, useLabels } = require('../app/text-de-table.js');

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
  ['{n} close call{s}', '{1} {2:Engstelle|Engstellen}'],
  ['{n} part{s} planned', '{1} {1:Teil|Teile} geplant'],
  ['Stopped{?}', 'Angehalten{1}'],
  ['Trying: {l}', 'Versuch: {1}'],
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

/* a row that is nearly all slots would also fit German text, and i18n.js meets its own German again when the page
   changes: "$100=66 schreiben" was taken for a setting with the label "schreiben", colon after colon */
test('a {T} slot must have German: without it the row does not apply', () => {
  const settings = make([
    ['Idle', 'Bereit'],
    ['${}={} {T}', '${1}={2} {3}'],
    ['${}={} {T} (was {})', '${1}={2} {3} (war {4})'],
  ]);
  assert.equal(settings.translate('$100=66.2 Idle'), '$100=66.2 Bereit');
  assert.equal(settings.translate('$100=66.2  Idle (was 80)'), '$100=66.2 Bereit (war 80)');
  assert.equal(settings.translate('$100=66.2 Bereit'), null);
  assert.equal(settings.translate('$100=66 schreiben'), null);
  assert.deepEqual(sample(['${}={} {T}', '${1}={2} {3}'], { known: ['Idle', 'Bereit'] }), {
    english: '$Xq7=Xq7 Idle',
    german: '$Xq7=Xq7 Bereit',
  });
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

test('a plural s, a word picked by a count, and text that may be missing', () => {
  assert.equal(table.translate('1 close call'), '1 Engstelle');
  assert.equal(table.translate('3 close calls'), '3 Engstellen');
  assert.equal(table.translate('1 part planned'), '1 Teil geplant');
  assert.equal(table.translate('2 parts planned'), '2 Teile geplant');
  assert.equal(table.translate('Stopped'), 'Angehalten');
  assert.equal(table.translate('Stopped (lid)'), 'Angehalten (lid)');
  assert.deepEqual(
    sample(['{n} close call{s}', '{1} {2:Engstelle|Engstellen}'], { number: '1', plural: false }),
    {
      english: '1 close call',
      german: '1 Engstelle',
    },
  );
});

test('a list slot looks up each item between the commas', () => {
  assert.equal(
    table.translate('Trying: Idle, Save part, something else'),
    'Versuch: Bereit, Teil speichern, something else',
  );
});

test('a {t} slot may also be a name that another table knows', () => {
  const other = make([['Bent {t} wire', '{1}-Draht gebogen']], (name) =>
    name === 'Brass' ? 'Messing' : null,
  );
  assert.equal(other.translate('Bent Brass wire'), 'Messing-Draht gebogen');
  assert.equal(other.translate('Bent Copper wire'), 'Copper-Draht gebogen');
});

test('a slot for the cut-off end of a text: the German leaves it out', () => {
  const cut = make([
    [
      'The rod ends in this part. Take the part{…}',
      'Die Stange endet in diesem Teil. Das Teil entnehmen.',
    ],
  ]);
  /* a notification holds 140 characters (feed.js), wherever that is in the sentence */
  for (const end of ['', ' out and', ' out and load a new rod.'])
    assert.equal(
      cut.translate(`The rod ends in this part. Take the part${end}`),
      'Die Stange endet in diesem Teil. Das Teil entnehmen.',
    );
  assert.equal(cut.translate('The rod ends in this part. Take'), null);
});

/* German sentences kept English names in the middle, because a slot was only looked up in the table of its own row */
test('a slot knows the words of every other table of the app, and the labels of i18n.js', () => {
  const words = make([['Bend the test piece', 'Probestück biegen']], known);
  const messages = make([['Step done: {t}', 'Schritt fertig: {1}']], known);
  assert.equal(words.translate('Bend the test piece'), 'Probestück biegen');
  assert.equal(
    messages.translate('Step done: Bend the test piece'),
    'Schritt fertig: Probestück biegen',
  );
  assert.equal(messages.translate('Step done: Mild steel'), 'Schritt fertig: Baustahl');
  assert.equal(messages.translate('Step done: Wind it'), 'Schritt fertig: Wind it');
  useLabels({ 'Wind it': 'Aufwickeln' });
  assert.equal(messages.translate('Step done: Wind it'), 'Schritt fertig: Aufwickeln');
  useLabels({});
  /* a table on its own (this one) keeps out of the others */
  assert.equal(known('Save part'), null);
});
