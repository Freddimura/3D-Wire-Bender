/* i18n.js is page code. Here it runs against a stand-in page, far enough to show how it deals with the page's
   changes: it turns what the page wrote into German, and never meets its own German as if the page had written it. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { APP } = require('./helpers');

/* a page with one observer, as the browser runs it: every change of a text is a record that waits for the
   observer, also a change the observer's own callback makes */
function page() {
  /** @type {any[]} */
  const waiting = [];
  /** @type {(records: any[]) => void} */
  let observe = () => {};
  /** @type {() => void} */
  let ready = () => {};
  class MutationObserver {
    /** @param {(records: any[]) => void} callback */
    constructor(callback) {
      observe = callback;
    }
    observe() {}
    takeRecords() {
      return waiting.splice(0);
    }
  }
  const element = () => ({ nodeType: 1, dataset: {}, textContent: '', closest: () => null });
  const window = /** @type {any} */ ({
    /* a table with a row that also fits its own German, the way "$100=66 schreiben" once fitted a settings row */
    WBTextDEPage: {
      translate: (/** @type {string} */ text) =>
        text === 'Type $$ first'
          ? 'Erst $$ eingeben'
          : /^Wert:* \d+$/.test(text)
            ? text.replace(' ', ': ')
            : null,
    },
  });
  vm.runInNewContext(fs.readFileSync(path.join(APP, 'i18n.js'), 'utf8'), {
    window,
    console,
    MutationObserver,
    NodeFilter: { SHOW_TEXT: 4 },
    localStorage: { getItem: () => JSON.stringify({ lang: 'de' }) },
    document: {
      documentElement: {},
      body: { ...element(), getAttribute: () => null, querySelectorAll: () => [] },
      addEventListener: (/** @type {string} */ _name, /** @type {() => void} */ start) =>
        (ready = start),
      createTreeWalker: () => ({ nextNode: () => null }),
    },
  });
  ready();
  /** @param {string} value a text node that holds this */
  const text = (value) => {
    const node = {
      nodeType: 3,
      parentElement: {
        ...element(),
        get textContent() {
          return value;
        },
      },
      get nodeValue() {
        return value;
      },
      set nodeValue(next) {
        value = next;
        waiting.push({ type: 'characterData', target: node });
      },
    };
    return node;
  };
  /* the browser hands the observer what waits, once; false when nothing waited */
  const deliver = () => {
    const records = waiting.splice(0);
    if (records.length) observe(records);
    return records.length > 0;
  };
  return { text, deliver, waiting };
}

test('text the page writes is turned into German', () => {
  const { text, deliver } = page();
  const node = text('');
  node.nodeValue = 'Next';
  assert.equal(deliver(), true);
  assert.equal(node.nodeValue, 'Weiter');
  assert.equal(
    node.parentElement.dataset.en,
    'Next',
    'the element keeps its English text as the key',
  );
});

test('a GRBL command in the German keeps both of its dollar signs', () => {
  const { text, deliver } = page();
  const node = text('');
  node.nodeValue = 'Type $$ first';
  deliver();
  assert.equal(node.nodeValue, 'Erst $$ eingeben');
});

test('its own German does not come back as a change of the page: a row that fits German is applied once', () => {
  const { text, deliver, waiting } = page();
  const node = text('');
  node.nodeValue = 'Wert 66';
  deliver();
  assert.equal(node.nodeValue, 'Wert: 66');
  assert.equal(waiting.length, 0, 'nothing waits for the observer after its own writing');
  for (let round = 0; round < 5 && deliver(); round++);
  assert.equal(node.nodeValue, 'Wert: 66');
});

test('dates, times and large numbers are German whatever the system speaks, and a named language is kept', () => {
  const context = vm.createContext({
    window: {},
    console,
    localStorage: { getItem: () => JSON.stringify({ lang: 'de' }) },
    document: { documentElement: {}, addEventListener() {} },
  });
  vm.runInContext(fs.readFileSync(path.join(APP, 'i18n.js'), 'utf8'), context);
  const run = (/** @type {string} */ code) => vm.runInContext(code, context);
  const noon = 'new Date(Date.UTC(2026, 11, 23, 12, 5))';
  assert.equal(run(`${noon}.toLocaleDateString([], { timeZone: 'UTC' })`), '23.12.2026');
  assert.equal(
    run(`${noon}.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' })`),
    '12:05',
  );
  assert.equal(
    run(`${noon}.toLocaleString(undefined, { timeZone: 'UTC' })`),
    '23.12.2026, 12:05:00',
  );
  assert.equal(run(`${noon}.toLocaleDateString('en-US', { timeZone: 'UTC' })`), '12/23/2026');
  /* a point between the thousands would be shown as a decimal comma by the page's own rule */
  assert.equal(run('(1234567.5).toLocaleString()'), '1\u202f234\u202f567,5');
  assert.equal(run('(200000).toLocaleString()'), '200\u202f000');
  assert.equal(run("(1234.5).toLocaleString('en-US')"), '1,234.5');
  assert.equal(context.window.WBI18N.say('1.5 mm and 12.25'), '1,5 mm and 12,25');
});
