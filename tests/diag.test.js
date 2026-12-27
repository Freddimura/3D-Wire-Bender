/* Tests for the crash catcher: app/diag.js (error records, report) and desktop/crashlog.js (crash log file). */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const D = require('../app/diag.js');
const crashlog = require('../desktop/crashlog.js');

/* a localStorage stand-in */
function storage(o) {
  const keys = Object.keys(o);
  return { length: keys.length, key: (i) => keys[i], getItem: (k) => (k in o ? o[k] : null) };
}

test('describeError reads script errors and rejected promises', () => {
  const err = new TypeError("Cannot read properties of null (reading 'x')");
  err.stack =
    'TypeError: Cannot read properties of null\n    at f (app://wire-bender/design.js:10:5)';
  const now = new Date('2026-12-11T10:00:00Z');
  const r = D.describeError(
    {
      type: 'error',
      message: err.message,
      filename: 'app://wire-bender/design.js',
      lineno: 10,
      colno: 5,
      error: err,
    },
    now,
  );
  assert.equal(r.kind, 'error');
  assert.equal(r.src, 'design.js:10:5');
  assert.match(r.stack, /at f \(design\.js:10:5\)/);
  assert.equal(r.at, '2026-12-11T10:00:00.000Z');

  const p = D.describeError({ type: 'unhandledrejection', reason: new Error('disk full') }, now);
  assert.equal(p.kind, 'promise');
  assert.equal(p.msg, 'Error: disk full');
  assert.equal(D.describeError({ type: 'unhandledrejection', reason: 'no port' }).msg, 'no port');
  assert.equal(
    D.describeError({ type: 'unhandledrejection', reason: undefined }).msg,
    'Unknown error',
  );
});

test('addError counts repeats and keeps the newest errors only', () => {
  let list = [];
  const a = { at: '1', msg: 'A', src: 'x.js:1:1', stack: '', n: 1 };
  const b = { at: '2', msg: 'B', src: 'x.js:2:1', stack: '', n: 1 };
  list = D.addError(list, a);
  list = D.addError(list, b);
  list = D.addError(list, { ...a, at: '3' });
  assert.deepEqual(
    list.map((r) => [r.msg, r.n]),
    [
      ['B', 1],
      ['A', 2],
    ],
  );
  assert.equal(list[1].last, '3');
  for (let i = 0; i < 50; i++)
    list = D.addError(list, { at: String(i), msg: 'E' + i, src: '', stack: '', n: 1 });
  assert.equal(list.length, D.MAX_ERRORS);
  assert.equal(list[list.length - 1].msg, 'E49');
});

test('buildReport collects settings and sources, and survives a failing source', () => {
  const big = 'x'.repeat(200 * 1024);
  const rep = D.buildReport({
    now: new Date('2026-12-11T10:00:00Z'),
    version: '0.1.0',
    platform: 'win32',
    desktop: true,
    errors: [{ msg: 'A' }],
    crashes: [{ kind: 'page', reason: 'oom' }],
    sources: {
      control: () => ({ state: 'Idle', settings: { 100: '80' } }),
      broken: () => {
        throw new Error('nope');
      },
    },
    storage: storage({
      'wirecam.app': '{"lang":"de"}',
      'wirecam.port': 'COM3',
      'wirecam.errors': '[]',
      'wirecam.big': big,
      other: '1',
    }),
  });
  assert.equal(rep.app, 'Wire Bender diagnostics');
  assert.equal(rep.date, '2026-12-11T10:00:00.000Z');
  assert.deepEqual(rep.settings['wirecam.app'], { lang: 'de' });
  assert.equal(rep.settings['wirecam.port'], 'COM3');
  assert.equal(rep.settings['wirecam.errors'], undefined, 'errors are listed once, under errors');
  assert.equal(rep.settings.other, undefined, 'only wirecam.* keys');
  assert.equal(rep.settings['wirecam.big'].truncated, true);
  assert.equal(rep.sources.control.state, 'Idle');
  assert.equal(rep.sources.broken.failed, 'nope');
  assert.equal(rep.crashes[0].reason, 'oom');
  assert.ok(JSON.stringify(rep).length < 20000, 'a big setting does not bloat the report');
});

test('reportName is a dated file name', () => {
  assert.equal(
    D.reportName(new Date(2026, 11, 1, 9, 5)),
    'wire-bender-diagnostics-2026-12-01-0905.json',
  );
});

test('crash log appends, reads back and stays small', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wire-bender-crash-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  assert.deepEqual(crashlog.readCrashes(dir), []);
  assert.ok(
    crashlog.appendCrash(
      dir,
      { kind: 'page', reason: 'crashed' },
      new Date('2026-12-11T10:00:00Z'),
    ),
  );
  assert.deepEqual(crashlog.readCrashes(dir), [
    { at: '2026-12-11T10:00:00.000Z', kind: 'page', reason: 'crashed' },
  ]);
  fs.appendFileSync(crashlog.logFile(dir), 'not json\n');
  const pad = 'p'.repeat(1000);
  for (let i = 0; i < 400; i++) crashlog.appendCrash(dir, { kind: 'gpu', i, pad });
  assert.ok(fs.statSync(crashlog.logFile(dir)).size <= crashlog.MAX_BYTES);
  const last = crashlog.readCrashes(dir, 5);
  assert.equal(last.length, 5);
  assert.equal(last[4].i, 399);
});

test('crashlog handles circular entries, single-line truncation and max=0; readSettings skips draft/queue and throwing storage', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wire-bender-crash2-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const circ = {};
  circ.self = circ;
  assert.equal(crashlog.appendCrash(dir, circ), false);
  fs.mkdirSync(path.dirname(crashlog.logFile(dir)), { recursive: true });
  fs.writeFileSync(crashlog.logFile(dir), 'x'.repeat(crashlog.MAX_BYTES), 'utf8');
  assert.ok(crashlog.appendCrash(dir, { kind: 'ok' }));
  assert.equal(crashlog.readCrashes(dir, 0).length, 0);
  assert.deepEqual(crashlog.readCrashes(dir, 5), [crashlog.readCrashes(dir, 1)[0]]);

  const filtered = D.readSettings(
    storage({
      'wirecam.app': '{"lang":"en"}',
      'wirecam.draft': '{"secret":true}',
      'wirecam.queue': '[]',
    }),
  );
  assert.deepEqual(Object.keys(filtered), ['wirecam.app']);

  const broken = {
    get length() {
      throw new Error('blocked');
    },
    key: () => null,
    getItem: () => null,
  };
  assert.deepEqual(D.readSettings(broken), {});
});
