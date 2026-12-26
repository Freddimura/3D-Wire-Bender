/* The bend planner (sim-plan.js): sim.js connects it and plans through it; the planner's phases decide the
   direction and keep the whole-part search's choice repeatable. The golden files check every plan in detail. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { APP, loadExamples, loadSim, randomParts } = require('./helpers');
const SP = require('../app/sim-plan.js');

const S = loadSim();
const EX = loadExamples();
S.setBuiltinModel(JSON.parse(fs.readFileSync(path.join(APP, 'machine', 'wb5.json'), 'utf8')).model);
const partOf = (name, P) => ({
  name,
  material: 'Mild steel',
  wireD: 2,
  pts: EX.find((e) => e.n === name).p.map(([x, y, z]) => ({ x, y, z, r: P.defR })),
});
const gcodeOf = (R) => S.gcode(R).replace(/, generated [^)]*\)/, ')');

test('sim.js plans through the connected planner', () => {
  assert.equal(S.planGen, SP.planGen);
  assert.deepEqual(Object.keys(SP).sort(), ['clearPrefix', 'connect', 'planGen']);
});

test('a critical leg at the cut makes the planner start from the last point and say why', () => {
  const P = S.cleanProfile(null),
    part = partOf('L bracket', P),
    lastLeg = part.pts.length - 2;
  const plain = S.plan(part, P, { optimize: false });
  assert.equal(plain.rev, false);
  assert.ok(!plain.notes.some((n) => n.tol));
  const crit = S.plan(part, P, { optimize: false, critLegs: [lastLeg] });
  assert.equal(crit.rev, true);
  assert.ok(crit.ok);
  assert.match(
    crit.notes.find((n) => n.tol).msg,
    /starts from the last point so the leg cut off the rod/,
  );
});

test("the whole-part search's chosen sequence rebuilds the same plan", () => {
  const P = S.cleanProfile(null),
    [part] = randomParts(S, P, 1, 1);
  const searched = S.plan(part, P, { optimize: { ms: 1e9, max: 12 } });
  assert.ok(searched.search.improved, 'the search should find a better sequence for this part');
  assert.ok(searched.force && searched.force.keys);
  const rebuilt = S.plan(part, P, { force: searched.force });
  assert.equal(rebuilt.search, null);
  assert.deepEqual(
    rebuilt.bends.map((b) => b.key),
    searched.bends.map((b) => b.key),
  );
  assert.equal(gcodeOf(rebuilt), gcodeOf(searched));
});
