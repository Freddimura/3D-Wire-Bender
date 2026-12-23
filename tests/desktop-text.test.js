/* The text the Electron shell shows outside the page (desktop/text.js): the German has every piece the English
   has, and desktop/main.js takes its menu, file types and message boxes from there. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { EN, DE, languageOf, shellText } = require('../desktop/text.js');

const main = fs.readFileSync(path.join(__dirname, '..', 'desktop', 'main.js'), 'utf8');

test('the language is German only when the stored app settings say so', () => {
  assert.equal(languageOf(JSON.stringify({ lang: 'de' })), 'de');
  assert.equal(languageOf({ lang: 'de', expert: true }), 'de');
  assert.equal(languageOf(JSON.stringify({ lang: 'en' })), 'en');
  assert.equal(languageOf(JSON.stringify({ expert: true })), 'en');
  for (const damaged of [undefined, null, '', '{not json', 'null', 7, JSON.stringify('de')])
    assert.equal(languageOf(damaged), 'en', String(damaged));
  assert.equal(shellText('de'), DE);
  assert.equal(shellText('en'), EN);
});

test('the German has every piece of the English, and none is left empty or English', () => {
  for (const part of /** @type {const} */ (['menu', 'fileTypes', 'running', 'stopped'])) {
    assert.deepEqual(Object.keys(DE[part]).sort(), Object.keys(EN[part]).sort(), part);
    for (const [key, english] of Object.entries(EN[part])) {
      const german = /** @type {Record<string, string>} */ (DE[part])[key];
      assert.ok(german && german.trim(), `${part}.${key} is empty`);
      if (english !== 'JSON') assert.notEqual(german, english, `${part}.${key} is still English`);
    }
  }
  assert.ok(
    EN.stopped.message.includes('{}') && DE.stopped.message.includes('{}'),
    'the reason has its place',
  );
  assert.deepEqual(EN.roles, {}, "English keeps Electron's own labels for the built-in items");
});

test('the window menu takes every label from the text, and every built-in item has a German label', () => {
  const used = new Set([...main.matchAll(/label: label\.(\w+)/g)].map((found) => found[1]));
  assert.deepEqual([...used].sort(), Object.keys(EN.menu).sort());
  const roles = [...main.matchAll(/\brole\('(\w+)'\)/g)].map((found) => found[1]);
  assert.ok(roles.length >= 20, `${roles.length} built-in items`);
  for (const name of roles) assert.ok(DE.roles[name], `no German for the built-in item ${name}`);
  assert.doesNotMatch(
    main,
    /\{ role: '/,
    'a built-in item without the role() helper keeps its English label',
  );
});

test('the message boxes and the file types come from the text, not from main.js', () => {
  for (const text of [
    ...Object.values(EN.running),
    ...Object.values(EN.stopped),
    EN.fileTypes.all,
    EN.fileTypes.csv,
  ])
    assert.ok(
      !main.includes(`'${text.replace('{}', "' + reason + '")}'`) && !main.includes(`'${text}'`),
      text,
    );
  assert.match(main, /shellText\(language\(\)\)\.running/);
  assert.match(main, /shellText\(language\(\)\)\.stopped/);
  assert.match(main, /shellText\(language\(\)\)\.fileTypes/);
});
