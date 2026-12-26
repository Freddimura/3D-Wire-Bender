/* Static checks on the page itself (app/index.html), which ESLint does not read. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { APP } = require('./helpers');

const html = fs.readFileSync(path.join(APP, 'index.html'), 'utf8');

test('scripts and stylesheets referenced by index.html exist on disk', () => {
  const paths = [
    ...html.matchAll(/<script\s+defer\s+src="([^"]+)"|<link\s+rel="stylesheet"\s+href="([^"]+)"/g),
  ].map((match) => match[1] || match[2]);
  assert.ok(paths.includes('design.js'), 'Design script linked');
  assert.ok(paths.includes('styles.css'), 'stylesheet linked');
  const missing = paths.filter((s) => !fs.existsSync(path.join(APP, s)));
  assert.deepEqual(missing, []);
});

test('workspace scripts load after their dependencies', () => {
  const at = (s) => html.indexOf(`<script defer src="${s}"></script>`);
  const dependencies = {
    'design-core.js': ['sim-vector.js', 'sim-travel.js'],
    'design.js': [
      'design-examples.js',
      'setup-backup.js',
      'design-core.js',
      'design-shapes.js',
      'design-fix.js',
      'design-sketches.js',
      'design-explain.js',
      'design-library.js',
      'next-step.js',
      'view-sharpness.js',
    ],
    'control.js': [
      'grblsim.js',
      'homing.js',
      'grbl-sender.js',
      'control-reference.js',
      'control-charts.js',
      'preflight-core.js',
      'run-log-core.js',
      'queue-core.js',
      'run-screen-core.js',
      'machine-settings.js',
    ],
    'sim.js': [
      'sim-vector.js',
      'sim-travel.js',
      'sim-nest.js',
      'sim-accuracy.js',
      'sim-kinematics.js',
      'sim-model.js',
      'sim-shapes.js',
      'sim-distance.js',
      'sim-beside.js',
      'sim-pose.js',
      'sim-notice.js',
      'sim-clear.js',
      'sim-wire.js',
      'sim-track.js',
      'sim-moves.js',
      'sim-result.js',
      'sim-insight.js',
      'sim-resume.js',
      'sim-part.js',
      'sim-notes.js',
      'sim-score.js',
      'sim-plan.js',
    ],
    'feed.js': ['grbl-sender.js', 'feed-core.js', 'operator-core.js', 'control.js'],
    'setup.js': ['machine-settings.js', 'control.js'],
    'program.js': [
      'view-sharpness.js',
      'sim.js',
      'program-workers.js',
      'program-photo.js',
      'program-insights.js',
      'program-testpiece.js',
      'program-calibration.js',
      'program-measure.js',
      'setup-sheet.js',
    ],
    'setup-sheet.js': ['sim-notes.js'],
  };
  for (const [script, before] of Object.entries(dependencies)) {
    for (const dep of before) {
      assert.ok(at(dep) >= 0 && at(dep) < at(script), `${dep} must load before ${script}`);
    }
  }
});

test('the planning worker loads the planner parts in the page order', () => {
  const worker = fs.readFileSync(path.join(APP, 'planworker.js'), 'utf8');
  const call = worker.match(/importScripts\(([^)]*)\)/);
  assert.ok(call, 'planworker.js calls importScripts');
  const loaded = [...call[1].matchAll(/'([^']+)'/g)].map((match) => match[1]);
  const inPage = [...html.matchAll(/<script defer src="([^"]+)"><\/script>/g)]
    .map((match) => match[1])
    .filter((src) => /^sim(-[a-z]+)?\.js$/.test(src));
  assert.deepEqual(loaded, inPage);
  assert.equal(loaded[loaded.length - 1], 'sim.js');
});

test('every script is deferred, so they download in parallel and still run in page order', () => {
  // A script without defer would run before the deferred ones above it; async would run in any order.
  const tags = [...html.matchAll(/<script\b[^>]*>/g)].map((match) => match[0]);
  assert.ok(tags.length > 30, 'script tags found');
  assert.deepEqual(
    tags.filter((tag) => !/^<script defer src="[^"]+">$/.test(tag)),
    [],
  );
});

test('index.html uses external scripts and stylesheets', () => {
  assert.doesNotMatch(html, /<script\b(?![^>]*\bsrc=)[^>]*>|<style\b/);
});

test('no network loads: scripts and styles come from the app folder (the app is 100% offline)', () => {
  const remote = [...html.matchAll(/<(?:script|link)[^>]+(?:src|href)="(https?:)?\/\/[^"]+"/g)].map(
    (m) => m[0],
  );
  assert.deepEqual(remote, []);
});

test('all HTML id attributes in index.html are unique', () => {
  const counts = new Map();
  for (const match of html.matchAll(/(?<![-\w])id=(?:"([^"]+)"|'([^']+)')/g)) {
    const id = match[1] || match[2];
    counts.set(id, (counts.get(id) || 0) + 1);
  }
  const duplicates = [...counts.entries()].filter(([, count]) => count > 1).map(([id]) => id);
  assert.deepEqual(duplicates, []);
});

test('other workspaces reach the machine through WBControl.machine, with named realtime bytes', () => {
  const files = fs.readdirSync(APP).filter((f) => f.endsWith('.js'));
  const offenders = [];
  for (const file of files) {
    const text = fs.readFileSync(path.join(APP, file), 'utf8');
    if (/WBControl\._int\b/.test(text)) offenders.push(`${file}: WBControl._int`);
    if (file !== 'control.js' && /WBControl\._G\b/.test(text))
      offenders.push(`${file}: WBControl._G`);
    if (/realtime\(\s*0x/i.test(text)) offenders.push(`${file}: bare realtime byte`);
  }
  assert.deepEqual(offenders, []);
});

test("the page's security policy runs no code from the page text or from strings", () => {
  const policy = /http-equiv="Content-Security-Policy"\s+content="([^"]+)"/.exec(html)[1];
  const scripts = policy.split(';').find((part) => part.trim().startsWith('script-src'));
  assert.ok(scripts, 'script-src is set');
  assert.doesNotMatch(scripts, /'unsafe-inline'|'unsafe-eval'/);
});
