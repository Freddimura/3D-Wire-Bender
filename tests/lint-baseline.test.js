'use strict';
/* The lint baseline check (tools/lint-baseline.js): the baseline may shrink or move, never grow. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { ROOT } = require('./helpers');
const { totals, grown } = require('../tools/lint-baseline');

test('totals adds up the findings per rule over all files', () => {
  const t = totals({
    'app/a.js': { complexity: { count: 2 }, 'no-empty': { count: 1 } },
    'app/b.js': { complexity: { count: 3 } },
  });
  assert.deepEqual(t, { complexity: 5, 'no-empty': 1 });
  assert.deepEqual(totals({}), {});
});

test('moving findings between files is not growth', () => {
  const before = totals({ 'app/big.js': { complexity: { count: 5 } } });
  const after = totals({
    'app/big-a.js': { complexity: { count: 2 } },
    'app/big-b.js': { complexity: { count: 3 } },
  });
  assert.deepEqual(grown(before, after), []);
});

test('a higher total or a new rule is growth, a lower total is not', () => {
  const base = { complexity: 5, 'no-empty': 4 };
  assert.deepEqual(grown(base, { complexity: 6, 'no-empty': 3 }), [
    { rule: 'complexity', from: 5, to: 6 },
  ]);
  assert.deepEqual(grown(base, { complexity: 5, 'no-var': 1 }), [
    { rule: 'no-var', from: 0, to: 1 },
  ]);
  assert.deepEqual(grown(base, { complexity: 1 }), []);
});

test('the baseline file in the repository has the shape the check reads', () => {
  const file = JSON.parse(fs.readFileSync(path.join(ROOT, 'eslint-suppressions.json'), 'utf8'));
  for (const [name, rules] of Object.entries(file)) {
    assert.ok(fs.existsSync(path.join(ROOT, name)), `${name} is in the baseline but not on disk`);
    for (const [rule, entry] of Object.entries(rules)) {
      assert.ok(Number.isInteger(entry.count) && entry.count > 0, `${name} ${rule}`);
    }
  }
});
