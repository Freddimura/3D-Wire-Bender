'use strict';

/* Code that is over the size limits may not grow.

   The lint baseline (eslint-suppressions.json) counts the findings per file and rule. It does not see that a
   function which is on it already gets longer or more complex. This check measures every function and file
   over the limits of eslint.config.js on the base branch and in this checkout, and fails when one of them
   grew by more than SLACK, or when a function newly passes a limit while another one left the list (the
   counts in the baseline stay equal then). A small fix inside an old function fits in the slack; more than
   that belongs in a function or module of its own.

   Usage: node tools/size-check.js [base ref]     (default: origin/main)
   CI runs it on every pull request. See docs/coding-standards.md, "The lint baseline". */

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { Linter } = require('eslint');

const ROOT = path.resolve(__dirname, '..');
/** What an old finding may gain in one pull request: branches, lines of a function, lines of a file. */
const SLACK = { complexity: 3, 'max-lines-per-function': 15, 'max-lines': 40 };
const WHAT = {
  complexity: 'complexity',
  'max-lines-per-function': 'lines',
  'max-lines': 'lines',
};

/**
 * @typedef {object} Finding
 * @property {string} rule a key of SLACK
 * @property {string} file
 * @property {string} name the function as ESLint names it, or 'File'
 * @property {number} value
 * @property {number} line
 */

/** The size rules with the limits eslint.config.js sets, so there is one place to change them. */
function sizeRules() {
  /** @type {any[]} */
  const config = require('../eslint.config.js');
  const shape = config.find((c) => c.rules && c.rules.complexity);
  return Object.fromEntries(Object.keys(SLACK).map((rule) => [rule, shape.rules[rule]]));
}

/**
 * Everything in one file that is over a size limit.
 * @param {string} code
 * @param {string} file
 * @param {Record<string, any>} [rules]
 * @returns {Finding[]}
 */
function measure(code, file, rules = sizeRules()) {
  const messages = new Linter().verify(code, {
    languageOptions: { ecmaVersion: 2022, sourceType: 'commonjs' },
    linterOptions: { noInlineConfig: true, reportUnusedDisableDirectives: 'off' },
    rules,
  });
  const broken = messages.find((m) => m.fatal);
  if (broken) throw new Error(`${file}:${broken.line}: ${broken.message}`);
  /* the rest without a rule are notes that an eslint-disable comment is ignored here */
  const findings = messages.filter((m) => m.ruleId);
  return findings.map((m) => {
    const value = /(?:complexity of |too many lines \()(\d+)/.exec(m.message);
    const name = /^(.*?) has /.exec(m.message);
    if (!value || !name) throw new Error(`unknown message from ESLint: ${m.message}`);
    return { rule: m.ruleId, file, name: name[1], value: +value[1], line: m.line };
  });
}

/**
 * The findings of `head` that grew past the slack. A finding is compared with the one of the same name, first in
 * the same file, then in any file (moved code). One without such a partner is compared with the largest finding
 * that disappeared: splitting or renaming a big function passes, a second big function does not.
 * @param {Finding[]} base
 * @param {Finding[]} head
 * @returns {{ finding: Finding, from: number | null }[]}
 */
function grown(base, head) {
  const byValue = (/** @type {Finding} */ a, /** @type {Finding} */ b) => b.value - a.value;
  const left = [...base].sort(byValue);
  let open = [...head].sort(byValue);
  const out = [];
  const passes = [
    (/** @type {Finding} */ a, /** @type {Finding} */ b) => a.file === b.file && a.name === b.name,
    (/** @type {Finding} */ a, /** @type {Finding} */ b) =>
      a.name === b.name && a.rule !== 'max-lines',
    () => true,
  ];
  for (const same of passes) {
    const next = [];
    for (const finding of open) {
      const i = left.findIndex((b) => b.rule === finding.rule && same(b, finding));
      if (i < 0) {
        next.push(finding);
        continue;
      }
      const [was] = left.splice(i, 1);
      if (finding.value > was.value + SLACK[/** @type {keyof typeof SLACK} */ (finding.rule)])
        out.push({ finding, from: was.value });
    }
    open = next;
  }
  return [...out, ...open.map((finding) => ({ finding, from: null }))];
}

/**
 * @param {string[]} args
 * @returns {string}
 */
function git(args) {
  return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}
/** The first-party files the size limits apply to (eslint.config.js, SHAPE). */
const checked = (/** @type {string} */ file) =>
  /^(app|desktop|web|tools)\/.*\.js$/.test(file) &&
  !file.startsWith('app/vendor/') &&
  file !== 'app/occt-import-js.js';

if (require.main === module) {
  const ref = process.argv[2] || 'origin/main';
  const rules = sizeRules();
  const names = (/** @type {string} */ text) => text.split('\n').filter(checked);
  let tree = '';
  try {
    tree = git(['ls-tree', '-r', '--name-only', ref]);
  } catch (_) {
    console.error(`Size check: cannot find "${ref}". Fetch it first (git fetch origin main).`);
    process.exit(2);
  }
  const base = names(tree).flatMap((file) => measure(git(['show', `${ref}:${file}`]), file, rules));
  const files = names(git(['ls-files', '--cached', '--others', '--exclude-standard']));
  const head = files
    .filter((file) => fs.existsSync(path.join(ROOT, file)))
    .flatMap((file) => measure(fs.readFileSync(path.join(ROOT, file), 'utf8'), file, rules));
  const up = grown(base, head);
  if (up.length) {
    console.error(`Size check: code over the limits grew since ${ref}:`);
    for (const { finding: f, from } of up)
      console.error(
        `  ${f.file}:${f.line} ${f.name}: ${WHAT[/** @type {keyof typeof WHAT} */ (f.rule)]} ` +
          `${from === null ? 'newly over the limit at' : `${from} ->`} ${f.value}`,
      );
    console.error(
      'Put the new code in a function or module of its own (docs/coding-standards.md).',
    );
    process.exit(1);
  }
  console.log(`Size check: ${head.length} findings over the limits (${base.length} on ${ref}).`);
}

module.exports = { SLACK, measure, grown };
