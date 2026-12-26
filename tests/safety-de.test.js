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
const { parseProgram } = require('../app/grbl-sender.js');
const { APP, loadExamples, loadSim } = require('./helpers');
const { englishWord, lookup } = require('./german');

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
    { ...base, plan: null, travel: ['line 3: Z167 is outside Z -155 to 155°'] },
    { ...base, plan: { ...R, errors: [{ msg: 'x' }, { msg: 'y' }], coll: 2 } },
    { ...base, plan: { ...R, coll: 0, warn: 1 } },
    { ...base, settings: { ...base.settings, 100: '66' } },
    { ...base, resumeMoved: 'X 55.00 mm → 56.20, Z 12.50° → 40.00' },
    { ...base, resumeLost: true },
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
  for (const text of [...PF.confirmations(null), ...PF.confirmations(R, true)]) de(text);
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
    PF.programReason({ plan: {}, travel: ['line 3: Z167 is outside Z -155 to 155°'] }),
    PF.programReason({ plan: { errors: [{ msg: 'x' }] } }),
    PF.programReason({ plan: {}, resumeMoved: 'Z 12.50° → 40.00' }),
    PF.programReason({ plan: {}, resumeLost: true }),
  ];
  for (const why of reasons) {
    assert.ok(why);
    assert.notEqual(DE.reason(why), why, why);
    de(`Start refused: ${why}.`);
    de(`Resume refused: ${why}`);
    de(`Interlock: ${why}`);
  }
  assert.equal(
    de(`Interlock: ${FC.blockReason({ connected: true, alarm: 5 })}`),
    'Verriegelung: Treiberalarm an X (Vorschub), Z (Biegescheibe)',
  );
  for (const axis of FC.AXIS_NAMES)
    assert.notEqual(DE.reason(`driver alarm on ${axis}`), `Treiberalarm an ${axis}`, axis);
});

/* the reason was looked up only in a few sentences: "Referenzfahrt abgelehnt: the lid is open". Here every sentence
   that ends in a reason is asked the way the page asks, and must still be written like that in the code */
test('every sentence that names a reason is German to the last word, whatever the reason', () => {
  const { german } = lookup();
  const files = ['control.js', 'feed.js', 'grbl-sender.js', 'homing.js', 'preflight-core.js'];
  const code = files.map((file) => fs.readFileSync(path.join(APP, file), 'utf8')).join('\n');
  const reasons = [
    ...Object.keys(DE.REASON),
    ...FC.AXIS_NAMES.map((axis) => `driver alarm on ${axis}`),
    `driver alarm on ${FC.AXIS_NAMES.join(', ')}`,
  ];
  const sentences = [
    ['Start refused: ', ''],
    ['Start refused: ', '.'],
    ['Resume refused: ', ''],
    ['Resume refused: ', '.'],
    ['Cycle start refused: ', '.'],
    ['Homing refused: ', ''],
    ['Go to zero refused: ', ''],
    ['Jog refused: ', ''],
    ['Homing stopped: ', ''],
    ['Not moving: ', ''],
    ['Not sent (', '): $J=G91 X5 F600'],
    ['Homing not accepted: ', '. Clear it, then home again.'],
    ['Feed hold: ', '.'],
    ['Reset: ', " (homing can't be held)."],
    ['Jog cancelled: ', '.'],
    ["Can't continue: ", '.'],
    ['Interlock: ', ''],
  ];
  for (const [before, after] of sentences) {
    assert.ok(code.includes(before.trim()), `the code no longer says "${before}…"`);
    for (const why of reasons) {
      const found = german(before + why + after);
      assert.ok(found, `no German for: ${before}${why}${after}`);
      assert.equal(englishWord(found), null, found);
    }
  }
  /* the safety bar shows the reason as a line of its own */
  for (const why of reasons) {
    const line = why.charAt(0).toUpperCase() + why.slice(1),
      found = german(line);
    assert.ok(found, `no German for: ${line}`);
    assert.equal(englishWord(found), null, found);
  }
});

test('the state of the board is part of a German sentence, whatever the board reports', () => {
  /* the states GRBL 1.1 reports, and the ones the app sets itself (grbl-sender.js) */
  const states = 'Run Hold Jog Alarm Door Check Home Sleep Connecting Disconnected'.split(' ');
  for (const state of [...states, 'No response'])
    for (const text of [
      `GRBL is ${state}`,
      `GRBL is ${state}. It must be Idle to start.`,
      `The machine is ${state}. It must be idle (home or unlock first).`,
      `The machine is ${state}: wait until it is idle`,
    ]) {
      const found = de(text);
      assert.equal(englishWord(found), null, found);
      assert.doesNotMatch(found, /im Zustand/, text);
    }
  assert.equal(
    de('GRBL is Alarm: home ($H) or unlock ($X) first').split(':')[0],
    'GRBL ist im Alarm',
  );
  assert.equal(de('GRBL is No response'), 'GRBL antwortet nicht');
  assert.equal(de('GRBL is Tool'), 'GRBL ist im Zustand Tool', 'a state this app does not know');
});

test('the question before a measured value is written to the board is German line by line', () => {
  assert.equal(
    de('Write these settings to the board?\n\n$101=640 (was 639.5)\n$111=2400 (was ?)'),
    'Diese Einstellungen auf die Platine schreiben?\n\n$101=640 (bisher 639.5)\n$111=2400 (bisher ?)',
  );
});

/* the sentence was German around an English list: "Das Programm verlässt …: line 3: Z167 is outside Z -155 to 155°" */
test('what in a program leaves the travel is German down to the last word', () => {
  const ENGLISH = /\b(?:line|is|outside|to|a|an|move|on|shifts|command|offset|inches|needs|but)\b/;
  const limits = PF.travelLimits(S.cleanProfile({}));
  const program = (/** @type {string[]} */ ...lines) =>
    PF.travelProblems(parseProgram(lines.join('\n'), true).cmds, limits);
  const lines = ['G2', 'G3', 'G10', 'G20', 'G28', 'G30', 'G43.1', 'G53', 'G55', 'G59'].map(
    (g) => `${g} X1`,
  );
  /** @type {string[]} */
  const problems = [
    ...lines.flatMap((line) => program(line)),
    ...program('G90 G1 Z167 F900', 'G1 Y-3', 'G1 A400'),
    ...program('G91 G1 Y1 Z1 F300'),
    ...program('G92 Y0 Z0'),
    ...program('$H'),
  ];
  assert.ok(problems.length >= 16, problems.join(' | '));
  const list = de(
    PF.checkItems({ connected: true, state: 'Idle', settings: {}, travel: problems }).find(
      (/** @type {{ text: string }} */ item) => /leaves the travel/.test(item.text),
    ).text,
  );
  assert.doesNotMatch(list, ENGLISH);
  assert.match(list, /Zeile 1: Z167 liegt außerhalb von Z -155 bis 155°/);
  for (const problem of problems) {
    const why = DE.reason(PF.programReason({ plan: {}, travel: [problem] }));
    assert.doesNotMatch(why, ENGLISH, problem);
  }
  const soft = PF.softLimitProblems(
    { X: [0, 10], Y: [0, 10], Z: [-150, 150], A: [-90, 90] },
    {
      130: '5',
      131: '5',
      132: '20',
      133: '180',
    },
  );
  assert.equal(soft.length, 3, soft.join(' | '));
  const stop = `Soft limits ($20=1) would stop the run: ${soft.join('; ')}. Raise the max travel or turn soft limits off for the feed axis.`;
  assert.doesNotMatch(de(stop), ENGLISH);
  assert.match(de(stop), /Z braucht 300\.0, aber \$132 ist 20\. Den/);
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
  const prompts = shown(S.gcode(R));
  /* a part that was stopped, in a bend and at the very end */
  for (const move of [R.moves.find((m) => m.kind === 'bend'), R.moves.at(-1)]) {
    const place = move.at(1);
    prompts.push(...shown(S.resumeProgram(R, S.placeIn(R, place), place).text));
  }
  assert.ok(prompts.some((text) => /^Resuming at bend 1\./.test(text)));
  assert.ok(prompts.some((text) => /^Resuming after the last bend\./.test(text)));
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
