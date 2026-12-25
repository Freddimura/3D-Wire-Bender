/* The German of a piece of text the way the page finds it (i18n.js): its own table of labels first, then the
   safety text, the text of a normal job and the tables of the text-de-*.js modules. And the pieces of text a
   page file holds, cut the way the browser cuts them into text nodes and help attributes. For the tests that
   check that nothing the page shows is left without German. No dependencies. */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { APP } = require('./helpers');

/* i18n.js is page code: it runs here against a stand-in page, far enough to hand out its table (and to hand it to the
   other tables, for the names in their texts) */
function labels() {
  const window = /** @type {any} */ ({ WBTextTable: require(path.join(APP, 'text-de-table.js')) });
  vm.runInNewContext(fs.readFileSync(path.join(APP, 'i18n.js'), 'utf8'), {
    window,
    console,
    localStorage: { getItem: () => JSON.stringify({ lang: 'de' }) },
    document: { documentElement: {}, addEventListener() {} },
  });
  return (text) => {
    const german = window.WBI18N.t(text);
    return german === text ? null : german;
  };
}

/* the tables i18n.js asks, by the names it asks them under: a table missing from its list fails here */
function tables() {
  const source = fs.readFileSync(path.join(APP, 'i18n.js'), 'utf8');
  const list = /const TABLES = \[([^\]]*)\]/.exec(source);
  if (!list) throw new Error('i18n.js: the list TABLES was not found');
  const asked = [...list[1].matchAll(/'(\w+)'/g)].map((name) => name[1]);
  const files = fs.readdirSync(APP).filter((file) => /^text-de-(?!table\.).+\.js$/.test(file));
  const byGlobal = new Map();
  for (const file of files) {
    const global = /\(root\)\.(WBTextDE\w+) = API/.exec(
      fs.readFileSync(path.join(APP, file), 'utf8'),
    );
    if (!global) throw new Error(`${file}: no WBTextDE… global`);
    byGlobal.set(global[1], require(path.join(APP, file)));
  }
  for (const name of byGlobal.keys())
    if (!asked.includes(name)) throw new Error(`i18n.js does not ask ${name}`);
  return asked.map((name) => {
    if (!byGlobal.has(name))
      throw new Error(`i18n.js asks ${name}, which no text-de-*.js file defines`);
    return byGlobal.get(name);
  });
}

function lookup() {
  const label = labels();
  const safety = require(path.join(APP, 'safety-de.js'));
  const job = require(path.join(APP, 'text-de.js'));
  const more = tables();
  const same = new Set(more.flatMap((table) => table.SAME || []));
  /** @param {string} text @returns {string | null} the German, or null when the page would leave it English */
  const german = (text) => {
    const key = text.trim().replace(/\s+/g, ' ');
    let found = label(key) || safety.translate(key) || job.translate(key);
    for (const table of more) found = found || table.translate(key);
    return found || null;
  };
  /** @param {string} text is the same word in German, on purpose */
  const isSame = (text) => same.has(text.trim().replace(/\s+/g, ' '));
  return { german, isSame, tables: more };
}

const VOID = new Set('area base br col embed hr img input link meta source track wbr'.split(' '));
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' };
const decode = (text) =>
  text
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(+code))
    .replace(/&([a-z]+);/gi, (whole, name) => (name in ENTITIES ? ENTITIES[name] : whole));
/* what i18n.js never touches (its SKIP list) */
const SKIP_TAGS = ['script', 'style', 'textarea', 'code', 'pre'];
const SKIP_IDS = ['clog', 'pG', 'cInfo'];
const HELP = ['title', 'aria-label', 'placeholder', 'data-tip'];

/**
 * The text nodes and help attributes of an HTML page.
 * @param {string} html
 * @returns {Array<{ kind: string, where: string, text: string }>}
 */
function htmlPieces(html) {
  const token =
    /<!--[\s\S]*?-->|<![^>]*>|<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:\s+[^\s=>/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*(\/?)>|([^<]+)/g;
  /** @type {Array<{ tag: string, id: string, skip: boolean }>} */
  const open = [];
  const pieces = [];
  const skipping = () => open.some((element) => element.skip);
  const where = () => {
    for (let i = open.length - 1; i >= 0; i--) if (open[i].id) return open[i].id;
    return '';
  };
  for (const found of html.matchAll(token)) {
    if (found[0].startsWith('<!')) continue;
    if (found[5] != null) {
      const text = decode(found[5]).replace(/\s+/g, ' ').trim();
      if (text && !skipping()) pieces.push({ kind: 'text', where: where(), text });
      continue;
    }
    const tag = found[2].toLowerCase();
    if (found[1]) {
      let i = open.length - 1;
      while (i >= 0 && open[i].tag !== tag) i--;
      if (i >= 0) open.length = i;
      continue;
    }
    /** @type {Record<string, string>} */
    const attributes = {};
    for (const pair of found[3].matchAll(
      /([^\s=>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g,
    ))
      attributes[pair[1].toLowerCase()] = decode(pair[2] ?? pair[3] ?? pair[4] ?? '');
    const classes = ` ${attributes.class || ''} `;
    const skip =
      SKIP_TAGS.includes(tag) ||
      attributes.translate === 'no' ||
      SKIP_IDS.includes(attributes.id) ||
      classes.includes(' gc ') ||
      classes.includes(' raw ');
    if (!skip && !skipping())
      for (const name of HELP) {
        const text = (attributes[name] || '').replace(/\s+/g, ' ').trim();
        if (text) pieces.push({ kind: name, where: attributes.id || where(), text });
      }
    if (!VOID.has(tag) && !found[4]) open.push({ tag, id: attributes.id || '', skip });
  }
  return pieces;
}

/** The same of an HTML file. @param {string} file */
const pagePieces = (file) => htmlPieces(fs.readFileSync(file, 'utf8'));

/* small words of English that are no German words. In capitals they are part of a mark in a file (NOT SAFE TO RUN) */
const SMALL_WORDS =
  'the of and with from to is are or by at it its this that than for when while into your you has have does after before between each first last then there only need needs bend bends move moves'
    .split(' ')
    .map((word) => `[${word[0].toUpperCase()}${word[0]}]${word.slice(1)}`);
const ENGLISH = new RegExp(`(?<![\\w-])(?:${SMALL_WORDS.join('|')})(?![\\w-])`);

/**
 * The first English word left in a German text, or null. What stands in quotes is a name and doesn't count.
 * @param {string} german
 * @returns {string | null}
 */
function englishWord(german) {
  const found = ENGLISH.exec(german.replace(/“[^”]*”|„[^“”]*[“”]|"[^"]*"/g, ''));
  return found && found[0];
}

module.exports = { lookup, htmlPieces, pagePieces, englishWord };
