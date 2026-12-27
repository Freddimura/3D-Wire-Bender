'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const RL = require('../app/run-log-core.js');
const { JOB } = require('../app/grbl-sender.js');

const job = {
  name: 'L.nc',
  t0: 1000,
  cmds: ['G1 X1', 'G1 X2'],
  stepMode: false,
  meta: { part: 'L bracket', material: 'Steel', wireD: 2, bends: 1, plan: true, k0: 4, resume: 2 },
};

test('the stored log keeps entries with an id, the newest 400', () => {
  assert.deepEqual(RL.cleanRunLog(null), []);
  assert.deepEqual(RL.cleanRunLog({ id: 1 }), []);
  const many = Array.from({ length: 450 }, (_, i) => ({ id: i + 1 }));
  const kept = RL.cleanRunLog([null, { x: 1 }, ...many]);
  assert.equal(kept.length, RL.MAX_ENTRIES);
  assert.equal(kept[0].id, 51);
});

test('a run that was going on when the app closed reads as stopped after the next start', () => {
  const running = RL.newEntry(job, { i: 1, n: 1 }, 77);
  const done = RL.endEntry(RL.newEntry(job, { i: 1, n: 1 }, 78), 'done', 0, null, 99);
  const kept = RL.cleanRunLog([running, done]);
  assert.deepEqual(kept.map(RL.resultOf), [
    { text: 'stopped', level: 'warn' },
    { text: 'done', level: 'ok' },
  ]);
  assert.equal(running.state, RL.RUNNING, 'the stored value itself is not changed');
});

test('a new entry is running, with the batch position; ending it records how and where', () => {
  const e = RL.newEntry(job, { i: 2, n: 5 }, 77);
  assert.deepEqual(
    [e.id, e.state, e.lines, e.batch, e.resume, e.cal],
    [77, RL.RUNNING, 2, '2/5', 2, false],
  );
  assert.equal(RL.newEntry(job, { i: 1, n: 1 }, 1).batch, '');
  RL.endEntry(e, JOB.STOPPED, 1, 3, 99);
  assert.deepEqual([e.state, e.t1, e.errors, e.atBend], [JOB.STOPPED, 99, 1, 3]);
});

test('the active run record resumes from the right bend and keeps the plan signature', () => {
  assert.deepEqual(RL.activeRecord(job, 'abc', 5), {
    name: 'L.nc',
    part: 'L bracket',
    plan: true,
    sig: 'abc',
    t0: 5,
    k: 4,
    dn: 2,
    x: null,
    resume: 2,
  });
  assert.equal(
    RL.activeRecord({ ...job, meta: {} }, 'abc', 5).sig,
    null,
    'a loaded file has no plan',
  );
});

test('the result column: done, running, or stopped at a bend, with the errors', () => {
  const r = (over) => RL.resultOf({ ...RL.newEntry(job, { i: 1, n: 1 }, 1), ...over });
  assert.deepEqual(r({ state: JOB.DONE }), { text: 'done', level: 'ok' });
  assert.deepEqual(r({}), { text: 'running', level: '' });
  assert.deepEqual(r({ state: JOB.STOPPED, atBend: 3, errors: 2 }), {
    text: 'stopped at bend 3 · 2 err',
    level: 'warn',
  });
});

test('the CSV quotes commas, quotes and line breaks, and lists the measurements', () => {
  const e = {
    ...RL.newEntry({ ...job, name: 'a,"b".nc' }, { i: 1, n: 1 }, 1),
    t0: Date.UTC(2026, 0, 2),
    state: JOB.DONE,
    meas: { 1: 89.5, 2: 91 },
  };
  const lines = RL.toCsv([e]).trim().split('\n');
  assert.equal(lines.length, 2);
  assert.ok(lines[0].startsWith('start,end,file,part'));
  assert.ok(lines[1].includes('"a,""b"".nc"'));
  assert.ok(lines[1].endsWith(',1=89.5 2=91'));
  assert.equal(RL.measuredText(e), '1: 89.5°, 2: 91°');
  assert.equal(RL.measuredText({ ...e, meas: undefined }), null);
  assert.deepEqual(
    RL.shown([{ id: 1 }, { id: 2 }]).map((x) => x.id),
    [2, 1],
  );
});

test('the batch line: made, time each, rate, wire, parts per rod and feed top-ups', () => {
  const line = RL.productionLine(
    { times: [60, 60], n: 5, rod: 3000, used: 500 },
    250,
    Date.UTC(2026, 0, 1),
    { fixes: 2, stops: 1 },
  );
  assert.ok(line.startsWith('<b>2 of 5</b> made'));
  assert.ok(line.includes('60/h'));
  assert.ok(line.includes('1.3 m of wire'));
  assert.ok(line.includes('12 per rod · 2,500 mm left'));
  assert.ok(line.endsWith('feed top-ups 2 · stops 1'));
  assert.equal(RL.productionLine({ times: [], n: 3, used: 0 }, 0, 0, null), '<b>0 of 3</b> made');
});

test('productionLine computes wire length accurately at 100 m and above without NaN', () => {
  const line = RL.productionLine({ times: [10], n: 1000, used: 0 }, 1200, 0, null);
  assert.ok(line.includes('1200 m of wire'), line);
  assert.doesNotMatch(line, /NaN/);
});

test('cleanRunLog sanitizes stored display fields and whenText formats timestamps', () => {
  const [entry, entry2] = RL.cleanRunLog([
    {
      id: 1,
      wireD: '<img src=x>',
      batch: '1/2' + 'x'.repeat(30),
      resume: '2<script>',
      atBend: '3',
      meas: { 1: 90, bad: 'x' },
      exp: { 1: 88, 2: 'NaN' },
      bends: 4,
    },
    { id: 2, batch: 42 },
  ]);
  assert.equal(entry.wireD, null);
  assert.equal(entry.batch.length, 20);
  assert.equal(entry2.batch, '');
  assert.equal(entry.resume, null);
  assert.equal(entry.atBend, 3);
  assert.deepEqual(entry.meas, { 1: 90 });
  assert.deepEqual(entry.exp, { 1: 88 });
  assert.equal(typeof RL.whenText(Date.UTC(2026, 5, 1, 10, 30)), 'string');
});
