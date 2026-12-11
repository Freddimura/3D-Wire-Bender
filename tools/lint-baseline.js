'use strict';

/* The lint baseline may only shrink.

   eslint-suppressions.json lists the lint findings that were in the code when the stricter rules were
   turned on (see eslint.config.js). ESLint itself fails on any new finding. This check closes the one way
   around it: writing new findings into the baseline. It adds up the findings per rule and fails when a
   total is higher than on the base branch. Moving code between files keeps the totals the same, so a
   file split passes.

   Usage: node tools/lint-baseline.js [base ref]     (default: origin/main)
   CI runs it on every pull request. See docs/coding-standards.md, "The lint baseline". */

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const FILE = 'eslint-suppressions.json';

/**
 * Findings per rule, added up over all files.
 * @param {Record<string, Record<string, { count: number }>>} suppressions the parsed baseline file
 * @returns {Record<string, number>}
 */
function totals(suppressions) {
  /** @type {Record<string, number>} */
  const out = {};
  for (const rules of Object.values(suppressions || {})) {
    for (const [rule, entry] of Object.entries(rules || {})) {
      out[rule] = (out[rule] || 0) + (Number(entry && entry.count) || 0);
    }
  }
  return out;
}

/**
 * The rules with more findings in `head` than in `base`.
 * @param {Record<string, number>} base totals on the base branch
 * @param {Record<string, number>} head totals in this checkout
 * @returns {{ rule: string, from: number, to: number }[]}
 */
function grown(base, head) {
  return Object.keys(head)
    .filter((rule) => head[rule] > (base[rule] || 0))
    .sort()
    .map((rule) => ({ rule, from: base[rule] || 0, to: head[rule] }));
}

/**
 * @param {string[]} args
 * @returns {string | null} git's output, or null when git fails
 */
function git(args) {
  try {
    return execFileSync('git', args, {
      cwd: ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch (_) {
    return null;
  }
}

if (require.main === module) {
  const ref = process.argv[2] || 'origin/main';
  if (git(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]) === null) {
    console.error(`Lint baseline: cannot find "${ref}". Fetch it first (git fetch origin main).`);
    process.exit(2);
  }
  const baseText = git(['show', `${ref}:${FILE}`]);
  if (baseText === null) {
    console.log(`Lint baseline: ${ref} has no ${FILE} yet, so there is nothing to compare.`);
    process.exit(0);
  }
  const head = totals(JSON.parse(fs.readFileSync(path.join(ROOT, FILE), 'utf8')));
  const base = totals(JSON.parse(baseText));
  const up = grown(base, head);
  const sum = (/** @type {Record<string, number>} */ t) =>
    Object.values(t).reduce((a, b) => a + b, 0);
  if (up.length) {
    console.error(`Lint baseline: ${FILE} has more findings than ${ref}:`);
    for (const g of up) console.error(`  ${g.rule}: ${g.from} -> ${g.to}`);
    console.error(
      'Fix the new findings in the code. The baseline is only for findings that were already there.',
    );
    process.exit(1);
  }
  console.log(`Lint baseline: ${sum(head)} findings left (${sum(base)} on ${ref}).`);
}

module.exports = { totals, grown };
