'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { ACTION, nextStep } = require('../app/next-step.js');
const { JOB } = require('../app/grbl-sender.js');

/* a part that is drawn, checked and planned, with its plan on a connected machine */
const ready = (over = {}) => ({
  jobState: JOB.READY,
  points: 4,
  drawingErrors: 0,
  machineCheckRunning: false,
  machineCheck: { coll: false, errors: [] },
  workspace: 'design',
  plan: { coll: false, errors: [] },
  planCurrent: true,
  sent: true,
  connected: true,
  ...over,
});

test('a running or paused part always points at the run screen', () => {
  for (const jobState of [JOB.RUN, JOB.PAUSED]) {
    const step = nextStep(ready({ jobState, points: 0, drawingErrors: 3 }));
    assert.equal(step.key, 'Running');
    assert.equal(step.action, ACTION.OPEN_RUN);
  }
  assert.equal(nextStep(ready({ jobState: JOB.PAUSED })).text, 'Paused: open the run screen');
});

test('the drawing comes first: draw it, then fix its errors', () => {
  assert.equal(nextStep(ready({ jobState: null, points: 1 })).action, ACTION.DRAW);
  const one = nextStep(ready({ drawingErrors: 1 }));
  assert.deepEqual([one.key, one.text, one.level], ['Fix', '1 problem in the drawing', 'err']);
  assert.equal(nextStep(ready({ drawingErrors: 2 })).text, '2 problems in the drawing');
});

test('the machine check: wait for it, then fix what hits', () => {
  const wait = nextStep(ready({ machineCheckRunning: true }));
  assert.deepEqual([wait.key, wait.disabled, wait.action], ['Wait', true, undefined]);
  const hit = nextStep(
    ready({ machineCheck: { coll: true, errors: [], hit: { pt: 3, prim: 'pin' } } }),
  );
  assert.deepEqual([hit.text, hit.action], ['Bend at point 3 hits the pin', ACTION.OPEN_FIX]);
  assert.equal(
    nextStep(ready({ machineCheck: { coll: true, errors: [] } })).text,
    'Bend at point undefined hits the machine',
  );
  assert.equal(
    nextStep(ready({ machineCheck: { coll: false, errors: ['x'] } })).text,
    "A bend can't be made",
  );
});

test('a plan that is not on the machine yet: check it in Program, then send it', () => {
  const notSent = { sent: false };
  assert.equal(nextStep(ready(notSent)).action, ACTION.SEND_FROM_PROGRAM);
  assert.equal(nextStep(ready({ ...notSent, planCurrent: false })).action, ACTION.OPEN_PROGRAM);
  assert.equal(nextStep(ready({ ...notSent, plan: null })).action, ACTION.OPEN_PROGRAM);
  const inProgram = { ...notSent, workspace: 'program' };
  assert.equal(nextStep(ready({ ...inProgram, plan: null })).key, 'Wait');
  const coll = nextStep(ready({ ...inProgram, plan: { coll: true, errors: [] } }));
  assert.deepEqual([coll.level, coll.action], ['err', ACTION.SEARCH_PLAN]);
  assert.equal(nextStep(ready(inProgram)).action, ACTION.SEND);
});

test('a plan on the machine: connect, start, and say when the part is done', () => {
  assert.equal(nextStep(ready({ connected: false })).action, ACTION.CONNECT);
  assert.equal(nextStep(ready()).action, ACTION.START_PART);
  const done = nextStep(ready({ jobState: JOB.DONE }));
  assert.deepEqual([done.key, done.level, done.action], ['Done', 'ok', ACTION.SHOW_RUN]);
});

test('costly facts are read only when the decision needs them', () => {
  const read = [];
  const facts = ready({ drawingErrors: 1 });
  Object.defineProperty(facts, 'sent', { get: () => (read.push('sent'), true) });
  Object.defineProperty(facts, 'planCurrent', { get: () => (read.push('planCurrent'), true) });
  nextStep(facts);
  assert.deepEqual(read, []);
});
