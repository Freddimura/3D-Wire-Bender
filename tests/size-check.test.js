'use strict';
/* The size check (tools/size-check.js): code over the limits may shrink or move, not grow. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { SLACK, measure, grown } = require('../tools/size-check');

const finding = (name, value, file = 'app/a.js', rule = 'complexity') => ({
  rule,
  file,
  name,
  value,
  line: 1,
});
const names = (list) => list.map((g) => [g.finding.name, g.from, g.finding.value]);

test('measure reads the size of what is over the limits of eslint.config.js', () => {
  const ifs = 'if (a) b();\n'.repeat(30);
  const code = `function big(a, b) {\n${ifs}}\nfunction small() {}\n`;
  assert.deepEqual(measure(code, 'app/x.js'), [
    { rule: 'complexity', file: 'app/x.js', name: "Function 'big'", value: 31, line: 1 },
  ]);
  const long = `const f = () => {\n${'g();\n'.repeat(1600)}};\n`;
  assert.deepEqual(
    measure(long, 'app/y.js').map((f) => [f.rule, f.value]),
    [
      ['max-lines-per-function', 1602],
      ['max-lines', 1602],
    ],
  );
  /* a disable comment hides a finding from lint, not from this check */
  assert.equal(measure(`/* eslint-disable complexity */\n${code}`, 'app/x.js').length, 1);
  assert.throws(() => measure('function (', 'app/z.js'), /app\/z\.js:1/);
});

test('an old finding may grow by the slack and not more', () => {
  const base = [finding('f', 40)];
  assert.deepEqual(grown(base, [finding('f', 40 + SLACK.complexity)]), []);
  assert.deepEqual(names(grown(base, [finding('f', 41 + SLACK.complexity)])), [
    ['f', 40, 41 + SLACK.complexity],
  ]);
  const file = (n) => [finding('File', n, 'app/a.js', 'max-lines')];
  assert.deepEqual(grown(file(3000), file(3000 + SLACK['max-lines'])), []);
  assert.equal(grown(file(3000), file(3001 + SLACK['max-lines'])).length, 1);
});

test('moving, renaming, splitting and shrinking pass', () => {
  const base = [finding('f', 90), finding('g', 30)];
  assert.deepEqual(grown(base, [finding('f', 90, 'app/b.js'), finding('g', 25)]), [], 'moved');
  assert.deepEqual(grown(base, [finding('renamed', 90), finding('g', 30)]), [], 'renamed');
  assert.deepEqual(grown(base, [finding('part', 50), finding('g', 30)]), [], 'split');
  assert.deepEqual(grown(base, []), []);
});

test('a second big function does not pass because a small one left the list', () => {
  assert.deepEqual(names(grown([finding('f', 22)], [finding('h', 60)])), [['h', 22, 60]]);
  assert.deepEqual(names(grown([finding('f', 22)], [finding('f', 22), finding('h', 25)])), [
    ['h', null, 25],
  ]);
});
