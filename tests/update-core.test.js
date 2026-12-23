/* What the page says about the app's own updates (app/update-core.js), in English and German. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Core = require('../app/update-core.js');
const { lookup } = require('./german');

const at = (phase, more = {}) => ({
  phase,
  version: ['idle', 'off', 'checking', 'current'].includes(phase) ? '' : '0.3.0',
  percent: 0,
  how: 'restart',
  byHand: false,
  ...more,
});

test('Settings shows where the update stands and offers what can be done', () => {
  const does = (state) => Core.describe(state, '0.2.0').does;
  assert.equal(does(at('idle')), 'check');
  assert.equal(does(at('current')), 'check');
  assert.equal(does(at('failed')), 'check');
  assert.equal(does(at('ready')), 'install');
  for (const phase of ['off', 'checking', 'downloading']) assert.equal(does(at(phase)), null);
  assert.match(Core.describe(at('current'), '0.2.0').text, /0\.2\.0 is the newest/);
  assert.match(Core.describe(at('downloading', { percent: 41 }), '0.2.0').text, /0\.3\.0: 41 %/);
  assert.match(Core.describe(at('ready', { how: 'open' }), '0.2.0').text, /onto Applications/);
});

test('a new version is told when found and when downloaded, once each', () => {
  const found = Core.announce(at('downloading'), at('checking'), '0.2.0');
  assert.match(found.text, /0\.3\.0 is out/);
  assert.equal(
    Core.announce(at('downloading', { percent: 50 }), at('downloading'), '0.2.0'),
    null,
    'progress is not a message',
  );
  const ready = Core.announce(at('ready'), at('downloading'), '0.2.0');
  assert.equal(ready.install, 'Restart and install');
  assert.equal(Core.announce(at('ready'), at('ready'), '0.2.0'), null);
});

test('a download dropped for the machine is not told again each time', () => {
  const told = at('downloading');
  assert.equal(Core.announce(at('waiting'), told, '0.2.0'), null);
  assert.equal(
    Core.announce(at('downloading'), at('checking', { version: '0.3.0' }), '0.2.0'),
    null,
  );
  assert.ok(Core.announce(at('waiting'), at('checking'), '0.2.0'), 'found while connected');
});

test('nothing new and no internet are told only to a user who asked', () => {
  for (const phase of ['current', 'failed']) {
    assert.equal(Core.announce(at(phase), at('checking'), '0.2.0'), null);
    assert.ok(
      Core.announce(at(phase, { byHand: true }), at('checking', { byHand: true }), '0.2.0').text,
    );
  }
  /* asked while a downloaded version is there: offer it again */
  assert.ok(Core.announce(at('ready', { byHand: true }), at('ready'), '0.2.0').install);
});

test('every text and button has German', () => {
  const { german } = lookup();
  const texts = new Set(['connected', 'failed'].map(Core.refusal));
  for (const phase of 'off idle checking current waiting downloading ready failed'.split(' '))
    for (const how of ['restart', 'open'])
      for (const version of phase === 'failed' ? ['', '0.3.0'] : ['0.3.0']) {
        const state = at(phase, { how, version, byHand: true });
        const view = Core.describe(state, '0.2.0');
        const message = Core.announce(state, null, '0.2.0');
        for (const text of [view.text, view.button, message && message.text])
          if (text) texts.add(text);
      }
  assert.ok(texts.size >= 14, `${texts.size} texts`);
  for (const text of texts) {
    const translated = german(text);
    assert.ok(translated && translated !== text, `no German: ${text}`);
  }
});
