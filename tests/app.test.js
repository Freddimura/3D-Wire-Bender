/* Static checks on the page itself (app/index.html), which ESLint does not read. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { APP } = require('./helpers');

const html = fs.readFileSync(path.join(APP, 'index.html'), 'utf8');

test('every <script src> in index.html exists on disk', () => {
  const srcs = [...html.matchAll(/<script\s+src="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(srcs.length > 10, 'script tags found');
  const missing = srcs.filter((s) => !fs.existsSync(path.join(APP, s)));
  assert.deepEqual(missing, []);
});

test('the GRBL simulator loads before control.js uses it', () => {
  const at = (s) => html.indexOf(`<script src="${s}"></script>`);
  assert.ok(at('grblsim.js') >= 0 && at('grblsim.js') < at('control.js'));
});

test('every inline <script> in index.html parses (the Design workspace lives there)', () => {
  const blocks = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  assert.ok(blocks.length > 0, 'inline scripts found');
  blocks.forEach((code, i) => {
    assert.doesNotThrow(() => new vm.Script(code, { filename: `index.html inline script #${i + 1}` }));
  });
});

test('no network loads: scripts and styles come from the app folder (the app is 100% offline)', () => {
  const remote = [...html.matchAll(/<(?:script|link)[^>]+(?:src|href)="(https?:)?\/\/[^"]+"/g)].map((m) => m[0]);
  assert.deepEqual(remote, []);
});
