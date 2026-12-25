/* The other way round from text-de-tables.test.js: what the app's code writes has German. A new hint or message
   without its row in a text-de-*.js table shows up here, not as English in the German interface. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Linter } = require('eslint');
const { APP } = require('./helpers');
const { lookup, htmlPieces, englishWord } = require('./german');

const { german, isSame } = lookup();
const { partGerman } = require('../app/text-de.js');

const scripts = fs.readdirSync(APP).filter((file) => file.endsWith('.js'));
const GERMAN_MODULE = /^(i18n|safety-de|text-de.*)\.js$/;
/* what never shows its text on the page: the planner's G-code, the simulated boards, which answer like the real ones, the
   STEP writer, and the vendored STEP reader's worker */
const NOT_SHOWN = /^(sim|grblsim|stepexport|planworker|machworker|occt-import-js)\.js$/;

/* the words of the German modules, a pattern's as plain text: "GRBL is \(\w+\)" counts as "GRBL is (\w+)" */
const germanModules = scripts
  .filter((file) => GERMAN_MODULE.test(file))
  .map((file) => fs.readFileSync(path.join(APP, file), 'utf8'))
  .join('\n')
  .replace(/\\\\?([.()?+*$[\]{}|/'"`])/g, '$1')
  .replace(/'\s*\+\s*'/g, '')
  .replace(/\s+/g, ' ');

/* a text i18n.js looks up in one place only: the drawing sheet, the names the app gives, the hint at the pointer */
const PLACES = ['drawing', 'example', 'sheet', 'hint', 'name', 'state'];

/* English on purpose, or no text at all */
const NOT_TRANSLATED = new Set([
  /* what files, reports and G-code comments hold */
  'Wire Bender CAM',
  'Wire Bender diagnostics',
  'Wire Bender setup',
  'GRBL settings backup',
  'GRBL settings before the automatic setup',
  'mm # bend feed_mm rotate_deg bend_deg radius_mm',
  'One L-shaped piece per disc angle',
  'no springback correction',
  'Rod test bend',
  '90 deg with the calibrated springback',
  /* for the diagnostics report, never on the page */
  'Design 3D: WebGL context lost',
  'replay out of step',
  /* the part Design checks itself with */
  'Self-test bracket',
  /* said while the language changes, in the new language */
  'Sprache: Deutsch. Lädt neu…',
  'Language: English. Reloading…',
  /* names of DXF entities, a style, a selector, a shader */
  'SEQEND VERTEX POINT TEXT MTEXT DIMENSION HATCH SOLID ATTRIB ATTDEF VIEWPORT',
  '22px "Geist","Segoe UI",system-ui,sans-serif',
  'label, tr, .chk',
  'nav.steps [data-wsbtn]',
  'uniform float hw;',
  'uniform float hw',
  /* a pattern with alternatives has them (text-de.js; tests/text-de.test.js runs it) */
  'comes from the material model fitted on Ø',
  'started from the sequence that worked on this shape before',
  'started from its usual side pattern',
]);

/** Where the values of a template go in the joined text. */
const VALUE = '\u0001';
const PLURAL = new RegExp(`([a-z])${VALUE}`, 'g');
const MORE = new RegExp(`\\. ?${VALUE}$`);

/** @param {string} text */
const words = (text) => text.match(/[A-Za-z]{2,}/g) || [];
/* text to read: three words or more, and none of the signs of code, styles or a pattern */
const isText = (text) =>
  words(text).length >= 3 &&
  / /.test(text) &&
  !/[<>{}=\\]|;\s*\w+:|var\(--|^[.#[]|^\((?:prefers|max|min)-/.test(text);
const clean = (text) => text.replace(/\s+/g, ' ').trim();

/**
 * The texts a script writes: its strings, templates and joined strings, HTML cut into what the page shows as one
 * piece. The place of a value is marked in the text.
 * @param {string} file
 * @returns {Array<{ line: number, text: string, alone: boolean }>} alone: not a part of a longer text
 */
function written(file) {
  /** @type {Array<{ line: number, text: string, alone: boolean }>} */
  const found = [];
  const joins = (node) =>
    node.type === 'TemplateLiteral' || (node.type === 'BinaryExpression' && node.operator === '+');
  const inside = (node) => {
    for (let up = node.parent; up; up = up.parent) if (joins(up)) return true;
    return false;
  };
  const textOf = (node) => {
    if (node.type === 'Literal') return typeof node.value === 'string' ? node.value : VALUE;
    if (node.type === 'TemplateLiteral')
      return node.quasis.map((part) => part.value.cooked).join(VALUE);
    return joins(node) ? textOf(node.left) + textOf(node.right) : VALUE;
  };
  /* console.warn(…): for whoever has the developer tools open */
  const inConsole = (node) => {
    for (let up = node.parent; up; up = up.parent)
      if (up.type === 'CallExpression' && up.callee.object && up.callee.object.name === 'console')
        return true;
    return false;
  };
  const take = (node) => {
    if (inConsole(node)) return;
    if (node.type === 'BinaryExpression' && joins(node.parent) && node.parent.type === node.type)
      return;
    const text = textOf(node);
    const pieces = /<\w/.test(text) ? htmlPieces(text).map((piece) => piece.text) : [text];
    for (const piece of pieces)
      found.push({ line: node.loc.start.line, text: clean(piece), alone: !inside(node) });
  };
  /* ESLint reads the script; the "rule" only collects its texts */
  const collect = {
    create: () => ({
      Literal: (node) => typeof node.value === 'string' && take(node),
      TemplateLiteral: take,
      'BinaryExpression[operator="+"]': take,
    }),
  };
  const problems = new Linter().verify(
    fs.readFileSync(path.join(APP, file), 'utf8'),
    {
      languageOptions: { ecmaVersion: 'latest', sourceType: 'script' },
      plugins: { texts: { rules: { collect } } },
      rules: { 'texts/collect': 'error' },
    },
    { filename: file, allowInlineConfig: false },
  );
  assert.deepEqual(problems, [], file);
  return found;
}

const texts = scripts
  .filter((file) => !GERMAN_MODULE.test(file) && !NOT_SHOWN.test(file))
  .flatMap((file) => written(file).map((entry) => ({ ...entry, at: `${file}:${entry.line}` })));

/** @param {string} text */
const hasGerman = (text) =>
  isSame(text) ||
  partGerman(text) ||
  german(text) ||
  german(`${text}.`) ||
  PLACES.some((place) => ![null, text].includes(german(`${place}: ${text}`)));
/* the words between the values, cut where a German row may have a slot */
const fixedParts = (text) =>
  text
    .split(VALUE)
    .flatMap((part) => part.split(/[.;:,()…·“”] /))
    .map((part) => part.replace(/^[\s.;:,()…·“”°%]+|[\s.;:,()…·“”°%]+$/g, ''))
    .filter(isText);

test("every whole text in the app's code has German", () => {
  const missing = new Set();
  let count = 0;
  for (const { at, text, alone } of texts) {
    if (text.includes(VALUE) || !isText(text) || NOT_TRANSLATED.has(text)) continue;
    count++;
    /* a part of a longer text (joined to it, or in small letters): the row of the whole text has its words. Or a
       German module names the part */
    const part = text.replace(/\.$/, '');
    const inLonger =
      !alone || /^[a-z]/.test(text)
        ? fixedParts(text).every((piece) => germanModules.includes(piece))
        : [`'${part}'`, `"${part}"`].some((quoted) => germanModules.includes(quoted));
    if (!hasGerman(text) && !inLonger) missing.add(`${at} ${text}`);
  }
  assert.ok(count > 1200, `${count} texts`);
  assert.deepEqual([...missing], []);
});

test('every text with a value in it has its words in a German module', () => {
  const missing = new Set();
  let count = 0;
  for (const { at, text } of texts) {
    if (!text.includes(VALUE)) continue;
    for (const part of fixedParts(text)) {
      if (NOT_TRANSLATED.has(part)) continue;
      count++;
      if (!germanModules.includes(part)) missing.add(`${at} ${part}`);
    }
  }
  assert.ok(count > 700, `${count} texts`);
  assert.deepEqual([...missing], []);
});

test('the German of a text holds no English words', () => {
  const half = new Set();
  let count = 0;
  for (const { at, text } of texts) {
    if (!/[A-Za-z]{2,} [A-Za-z]{2,}/.test(text)) continue;
    /* a number fits every slot (after a letter the plural s, after a full stop nothing more), so what is left in
       English comes from the text itself. A text the page shows with its full stop is asked for that way */
    const filled = text.replace(PLURAL, '$1s').replace(MORE, '.').split(VALUE).join('7');
    const found = [german(filled), german(`${filled}.`)].filter(Boolean);
    if (!found.length) continue;
    count++;
    if (found.every(englishWord)) half.add(`${at} ${filled} => ${found[0]}`);
  }
  assert.ok(count > 1800, `${count} texts`);
  assert.deepEqual([...half], []);
});
