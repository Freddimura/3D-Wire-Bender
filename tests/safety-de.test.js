/* The safety text in German (app/safety-de.js): every sentence the pre-flight check, the interlocks, the program
   prompts and the alarm explanations can show is checked against the code that writes it, so an English change
   that the German no longer matches fails here instead of showing English to the operator. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const DE = require('../app/safety-de.js');
const PF = require('../app/preflight-core.js');
const FC = require('../app/feed-core.js');
const { APP, loadExamples, loadSim } = require('./helpers');

const S = loadSim();
const EX = loadExamples();
const de = (text) => {
  const out = DE.translate(text);
  assert.ok(out, `no German for: ${text}`);
  assert.notEqual(out, text);
  return out;
};
const plan = (name, P) => {
  const ex = EX.find((e) => e.n === name);
  const part = {
    name,
    material: 'Mild steel',
    wireD: 2,
    pts: ex.p.map(([x, y, z]) => ({ x, y, z, r: P.defR })),
  };
  return S.plan(part, P, { optimize: false });
};

test('every "Before starting" item and every box the operator ticks has its German', () => {
  const R = plan('L bracket', S.cleanProfile({ lidMode: 1 }));
  const base = {
    connected: true,
    state: 'Idle',
    settings: { 20: '1', 22: '1', 100: '80', 130: '5', 131: '12', 132: '20', 133: '20' },
    homed: true,
    feedMonitor: true,
    simulator: false,
    plan: R,
    feedCalibration: {},
    workZero: { Y: 0, Z: 0, A: 0, t: 1 },
    wco: [0, 0, 0, 0],
    travel: [],
  };
  const variants = [
    base,
    { ...base, connected: false, state: 'Alarm', homed: false, feedMonitor: false },
    { ...base, state: 'Door', interlock: 'the lid is open', simulator: true, feedMonitor: false },
    { ...base, settings: { 22: '0' }, workZero: null },
    { ...base, settings: {}, wco: null },
    { ...base, wco: [0, 1, 2, 3] },
    { ...base, plan: null, calibration: true },
    { ...base, plan: null, travel: ['line 3: Z 167 beyond ±155'] },
    { ...base, plan: { ...R, errors: [{ msg: 'x' }, { msg: 'y' }], coll: 2 } },
    { ...base, plan: { ...R, coll: 0, warn: 1 } },
    { ...base, settings: { ...base.settings, 100: '66' } },
  ];
  const seen = new Set();
  for (const facts of variants)
    for (const item of PF.checkItems(facts)) {
      seen.add(item.text);
      de(item.text);
      if (item.fix) de(item.fix.label);
    }
  assert.ok(seen.size >= 20, `${seen.size} different items checked`);
  for (const P of [{ lidMode: 2 }, {}]) {
    const lidPlan = plan('L bracket', S.cleanProfile(P));
    for (const text of PF.confirmations(lidPlan)) de(text);
  }
  for (const text of PF.confirmations(null)) de(text);
  assert.equal(
    de('Ø2 mm Mild steel wire is loaded, tip flush with the nozzle'),
    'Ø2 mm Baustahl-Draht ist geladen, Spitze bündig mit der Düse',
  );
});

test('every reason a start, a resume or a move is refused has its German', () => {
  const reasons = [
    FC.blockReason({ estop: true }),
    FC.blockReason({ stale: true }),
    FC.blockReason({ lost: true }),
    FC.blockReason({ connected: true, alarm: 5 }),
    FC.blockReason({ connected: true, lid: 1 }),
    FC.monitorMissing({ simulator: false, connected: false }),
    PF.notHomedReason({}, false),
    PF.programReason({ plan: null }),
    PF.programReason({ plan: {}, travel: ['line 3: Z 167 beyond ±155'] }),
    PF.programReason({ plan: { errors: [{ msg: 'x' }] } }),
  ];
  for (const why of reasons) {
    assert.ok(why);
    assert.notEqual(DE.reason(why), why, why);
    de(`Start refused: ${why}.`);
    de(`Resume refused: ${why}`);
    de(`Interlock: ${why}`);
  }
  assert.equal(de('Interlock: driver alarm on X, Z'), 'Verriegelung: Treiberalarm an X, Z');
});

test('the prompts of a program (M0) have their German, as the run screen shows them', () => {
  /* control.js promptText: the comment of the M0 line, with D2 mm shown as Ø2 mm */
  const shown = (gcode) =>
    gcode
      .split('\n')
      .filter((line) => /^M0\b/.test(line))
      .map((line) =>
        /\(([^)]*)\)/
          .exec(line)[1]
          .trim()
          .replace(/\bD(\d+(?:\.\d+)?) mm\b/g, 'Ø$1 mm'),
      );
  const P = S.cleanProfile({ lidMode: 2 });
  const R = plan('Stirrup', P);
  const prompts = [...shown(S.gcode(R)), ...shown(S.gcode(R, { from: 2 }))];
  const cut = S.cleanProfile({ cutPause: true });
  prompts.push(...shown(S.gcode(plan('L bracket', cut))));
  assert.ok(prompts.length >= 5, prompts.join(' | '));
  for (const text of prompts) de(text);
  assert.match(de(prompts[0]), /^Werkzeugsatz T\d .*Ø2 mm Baustahl-Draht laden/);
  de('The program paused (M0). Press Resume to carry on.');
  de('The lid is open. The machine is holding. Close the lid, then press Resume.');
});

test('the alarm explanations have their German', () => {
  const ref = fs.readFileSync(path.join(APP, 'control-reference.js'), 'utf8');
  const block = /const ALM = \{([\s\S]*?)\};/.exec(ref)[1];
  const alarms = [...block.matchAll(/(\d+): '([^']*)'/g)].map((m) => [m[1], m[2]]);
  assert.equal(alarms.length, 10);
  for (const [n, text] of alarms) de(`Alarm ${n}: ${text}.`);
  de('Alarm 3: reset while moving, so positions may be lost. Home before running.');
  de('Alarm 12: see the console.');
  assert.equal(DE.translate('Alarm 12: something new.'), null, 'an unknown alarm stays English');
});

test('the dialogs before going on without a refused line, and before saving unsafe G-code', () => {
  const refused =
    'GRBL refused and skipped:\nline 3: G4\nline 7: G1 Y1\n\nIf that line lowered the pins, moved the disc or turned the head, the next moves start from the wrong place. Resume only if you are sure the part can go on without it; otherwise Stop and take the part out.';
  assert.match(
    de(refused),
    /^GRBL hat abgelehnt und übersprungen:\nZeile 3: G4\nZeile 7: G1 Y1\n\n/,
  );
  for (const what of ['collisions', 'errors'])
    de(
      `The simulation found ${what} in this plan, so the machine can hit the part or the tooling. The file is marked NOT SAFE TO RUN at the top. Fix the part or the setup and download it again before running it on any machine.`,
    );
  for (const text of ['Resume without the refused line?', 'Resume without it', 'Keep paused'])
    de(text);
});

test('text it does not know stays as it is', () => {
  assert.equal(DE.translate(''), null);
  assert.equal(DE.translate(null), null);
  assert.equal(DE.translate('Some planner note'), null);
  assert.equal(DE.reason('a new reason'), 'a new reason');
  assert.equal(de('  Machine connected  '), 'Maschine verbunden');
});
