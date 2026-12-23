/* Tests for app/design-explain.js: how Design says what the background simulation found (clearance levels,
   the hover tip's sentence, the safe range of a dimension). */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const E = require('../app/design-explain.js');

test('clearance level: into the machine, within 5 mm, or clear', () => {
  assert.equal(E.clearanceLevel(null), E.LEVEL.OK, 'not reached: clear');
  assert.equal(E.clearanceLevel({ c: -0.1 }), E.LEVEL.ERR);
  assert.equal(E.clearanceLevel({ c: 0 }), E.LEVEL.WARN, 'touching is a warning, not a hit');
  assert.equal(E.clearanceLevel({ c: 4.99 }), E.LEVEL.WARN);
  assert.equal(E.clearanceLevel({ c: E.NEAR_MM }), E.LEVEL.OK);
  assert.deepEqual(Object.values(E.LEVEL), ['ok', 'warn', 'err'], 'the CSS classes');
});

test('machine part names lose their drawing number', () => {
  assert.equal(E.machinePartName('BH-02 nozzle holder'), 'nozzle holder');
  assert.equal(E.machinePartName('bend tower'), 'bend tower');
  assert.equal(E.machinePartName(undefined), 'machine');
});

test('when it happens, for each kind of machine move', () => {
  assert.equal(E.whenText({ tail: true, kind: 'bend', bend: 3 }), 'while the tail feeds out');
  assert.equal(E.whenText({ kind: 'feed', bend: 2 }), 'while the wire feeds out for bend 2');
  assert.equal(E.whenText({ kind: 'rot', bend: 2 }), 'while the head turns for bend 2');
  assert.equal(E.whenText({ kind: 'lift', bend: 2 }), 'while the pins move for bend 2');
  assert.equal(E.whenText({ kind: 'disc', bend: 2 }), 'while the disc moves for bend 2');
  assert.equal(E.whenText({ kind: 'bend', bend: 2 }), 'while bend 2 is made');
  assert.equal(E.whenText({ kind: 'release', bend: 2 }), 'while bend 2 springs back');
  assert.equal(E.whenText({ kind: 'move', bend: 2 }), 'while the machine moves to bend 2');
  assert.equal(
    E.whenText({ kind: 'toString' }),
    'while the machine moves to bend ',
    'no prototype lookups',
  );
});

test('the hover tip: hits, comes close, clears, or stays far', () => {
  const hit = { c: -1.25, prim: 'BH-02 nozzle holder', kind: 'bend', bend: 2, where: 'behind' };
  assert.equal(
    E.clearanceText('s1', hit),
    'This straight (1–2) hits the nozzle holder while bend 2 is made (1.3 mm into it). At that moment it swings back towards the head.',
  );
  assert.equal(
    E.clearanceText('p3', { c: 2.04, prim: 'bend tower', kind: 'rot', bend: 4, where: 'below' }),
    'The bend at point 3 comes within 2 mm of the bend tower while the head turns for bend 4. At that moment it hangs below the wire, over the bend tower.',
  );
  assert.equal(
    E.clearanceText('s0', { c: 12.6, prim: 'pin', kind: 'feed', bend: 1, where: 'side' }),
    'This straight (0–1) clears the machine. Closest 13 mm, to the pin, while the wire feeds out for bend 1.',
  );
  assert.equal(
    E.clearanceText('s2', null),
    'This straight (2–3) stays more than 30 mm from the machine all the way.',
  );
});

test('safe ranges are rounded inwards', () => {
  const range = (t, lo, hi) => ({ t, lo: { v: lo }, hi: { v: hi } });
  assert.equal(E.rangeText(range('len', 12.341, 30.009)), '12.35–30');
  assert.equal(E.rangeText(range('ang', -91.5, -88.25)), '-91.5–-88.25°');
  assert.equal(E.rangeText(range('len', 20, 20)), '20');
  assert.equal(
    E.rangeText(range('len', 20.001, 20.009)),
    'Current value',
    'nothing left after rounding',
  );
  assert.equal(
    E.rangeTip('L1', range('len', 10, 20)),
    'Length (mm): 10–20. Estimated from sampled simulations with everything after this dimension moving along.',
  );
  assert.match(E.rangeTip('A2', range('ang', 80, 95)), /^Bend angle: 80–95°\. /);
});

/* what Design's Checks list says about the machine: it must agree with the machine chip */
const clears = { coll: 0, warn: 0, errors: [], hit: null, errAt: null };
const hits = { ...clears, coll: 2, hit: { pt: 1, dn: 3, prim: 'nozzle holder' } };
const noReach = { ...clears, errors: ['no head angle', 'more'], errAt: { pt: 2, dn: 1 } };

test('Checks: a hit on the machine is an error in the list, also beside errors in the drawing', () => {
  const [issue, ...more] = E.machineIssues(hits, []);
  assert.deepEqual(more, []);
  assert.equal(issue.lvl, 'err');
  assert.equal(issue.v, 1, 'Focus goes to the point');
  assert.equal(issue.helper, true, 'offers the geometry helper');
  assert.equal(
    issue.msg,
    'The bend at point 1 (3rd in the bending order): the wire hits the nozzle holder',
  );
  assert.equal(E.machineIssues(hits, [{ lvl: 'err' }]).length, 1);
});

test('Checks: a hit without a bend, or without details, is still listed', () => {
  const tail = { ...hits, hit: { pt: null, dn: null, prim: 'bend tower' } };
  assert.equal(E.machineIssues(tail, [])[0].msg, 'The wire hits the bend tower');
  assert.equal('v' in E.machineIssues(tail, [])[0], false, 'nothing to focus');
  assert.equal(E.machineIssues({ ...hits, hit: null }, [])[0].msg, 'The wire hits the machine');
});

test("Checks: a bend that can't be made is listed once, not again when the drawing has the error", () => {
  const [issue] = E.machineIssues(noReach, [{ lvl: 'warn' }]);
  assert.equal(issue.msg, 'no head angle');
  assert.equal(issue.v, 2);
  assert.deepEqual(E.machineIssues(noReach, [{ lvl: 'err' }]), []);
});

test('Checks says "no issues" only after a simulation that clears', () => {
  assert.deepEqual(E.machineIssues(clears, []), []);
  assert.deepEqual(E.machineIssues(null, []), [], 'no result yet');
  assert.equal(E.noIssuesText(clears, false), 'No issues found for this machine.');
  assert.match(E.noIssuesText(null, true), /still running/);
  assert.match(E.noIssuesText(null, false), /not checked on the machine/);
  assert.equal(E.noIssuesText({ ...clears, warn: 1 }, false), 'No collisions, 1 close call.');
  assert.equal(E.noIssuesText({ ...clears, warn: 2 }, false), 'No collisions, 2 close calls.');
});

test('a bend by its point and its place in the bending order', () => {
  const order = (n) => /\((\S+) in/.exec(E.bendText(4, n))[1];
  assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 22, 30, 101, 111].map(order), [
    '1st',
    '2nd',
    '3rd',
    '4th',
    '11th',
    '12th',
    '13th',
    '21st',
    '22nd',
    '30th',
    '101st',
    '111th',
  ]);
  assert.equal(E.bendText(4, null), 'The bend at point 4');
  assert.equal(E.bendText(null, 2), 'A bend');
});

test('a problem in few words names the point in the drawing, not the place in the bending order', () => {
  assert.equal(E.problemText(hits), 'Bend at point 1 hits the nozzle holder');
  assert.equal(E.problemText(noReach), "Bend at point 2 can't be made");
  assert.equal(E.problemText({ ...clears, errors: ['two points'] }), "The part can't be bent");
  assert.equal(E.problemText({ ...hits, hit: null }), 'The wire hits the machine');
  const tail = { ...hits, hit: { pt: null, dn: null, prim: 'bend tower' } };
  assert.equal(E.problemText(tail), 'The wire hits the bend tower');
});
