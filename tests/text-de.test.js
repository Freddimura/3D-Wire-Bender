/* The changing text of a normal job in German (app/text-de.js): the sentences Design's check, the next step, the
   geometry helper, the planner and the run screen write are taken from the code that writes them, so an English
   change that the German no longer matches fails here instead of showing English in the German interface. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const DE = require('../app/text-de.js');
const D = require('../app/design-core.js');
const Fix = require('../app/design-fix.js');
const Next = require('../app/next-step.js');
const Run = require('../app/run-screen-core.js');
const { JOB } = require('../app/grbl-sender.js');
const fs = require('node:fs');
const path = require('node:path');
const { APP, loadExamples, loadSim } = require('./helpers');

const S = loadSim();
const EX = loadExamples();
const M = D.cleanM({});
const LABELS = fs.readFileSync(path.join(APP, 'i18n.js'), 'utf8');

const de = (text) => {
  const out = DE.translate(text);
  assert.ok(out, `no German for: ${text}`);
  assert.notEqual(out, text);
  assert.doesNotMatch(out, /\bundefined\b|\bNaN\b|\[object/, `a gap in the German of: ${text}`);
  return out;
};
const part = (points, more) =>
  D.cleanPart({
    name: 'test',
    wireD: 2,
    material: 'Spring steel',
    pts: points.map(([x, y, z, r]) => ({ x, y, z, r: r == null ? M.defR : r })),
    ...more,
  });
const issues = (points, machine) => D.compute(part(points), machine || M).iss;

test('names, numbers and text it does not know stay as they are', () => {
  for (const text of [
    '',
    '  ',
    'L bracket',
    'Sample bracket',
    '12.5',
    'G1 X10 F1200',
    'Wire Bender',
  ])
    assert.equal(DE.translate(text), null, text);
});

test('every table entry is German and has no gap', () => {
  for (const [en, german] of Object.entries(DE.EXACT)) {
    assert.equal(DE.translate(en), german);
    assert.notEqual(german, en);
  }
  /* a sentence wrapped over several lines by the page's markup is the same sentence */
  assert.equal(
    DE.translate('Check the first part before making\n          the rest'),
    DE.EXACT['Check the first part before making the rest'],
  );
});

test('next step: every step the button can show has German words', () => {
  const base = {
    jobState: null,
    points: 3,
    drawingErrors: 0,
    machineCheckRunning: false,
    machineCheck: null,
    workspace: 'design',
    plan: null,
    planCurrent: false,
    sent: false,
    connected: false,
  };
  const clean = { coll: false, errors: [] };
  const facts = [
    { jobState: JOB.RUN },
    { jobState: JOB.PAUSED },
    { points: 0 },
    { drawingErrors: 1 },
    { drawingErrors: 3 },
    { machineCheckRunning: true },
    { machineCheck: { coll: true, errors: [], hit: { pt: 1, prim: 'pin +y' } } },
    {
      machineCheck: {
        coll: true,
        errors: [],
        hit: { pt: 2, prim: 'head / hd-04 nozzle block 18 mm' },
      },
    },
    { machineCheck: { coll: false, errors: ['x'] } },
    {},
    { plan: clean, planCurrent: true },
    { workspace: 'program' },
    { workspace: 'program', plan: { coll: true, errors: [] } },
    { workspace: 'program', plan: clean },
    { sent: true },
    { sent: true, connected: true },
    { sent: true, connected: true, jobState: JOB.DONE },
  ];
  const seen = new Set();
  for (const change of facts) {
    const step = Next.nextStep({ ...base, ...change });
    seen.add(step.text);
    /* "Send to Control" is the button's own label too: i18n.js has it in its table of fixed labels */
    if (step.text === 'Send to Control') assert.match(LABELS, /'Send to Control': '[^']+'/);
    else de(step.text);
  }
  assert.ok(seen.size >= 14, 'the facts reach the steps');
  assert.equal(
    de('Bend at point 1 hits the pin +y'),
    'Biegung an Punkt 1 kollidiert mit „Stift +Y“',
  );
  assert.equal(de('3 problems in the drawing'), '3 Probleme in der Zeichnung');
  assert.equal(de('1 problem in the drawing'), '1 Problem in der Zeichnung');
});

test("Design's check: every problem and every recommendation has German words", () => {
  const cases = [
    /* nothing drawn */
    issues([[0, 0, 0]]),
    /* a short lead-in and tail, a short straight between bends */
    issues([
      [0, 0, 0],
      [10, 0, 0],
      [10, 12, 0],
      [30, 12, 0],
      [30, 20, 0],
    ]),
    /* a duplicate point and a point without a bend */
    issues([
      [0, 0, 0],
      [60, 0, 0],
      [60, 0, 0],
      [60, 40, 0],
      [60, 80, 0],
    ]),
    /* overlapping bends: big radii on a short straight */
    issues([
      [0, 0, 0],
      [60, 0, 0, 20],
      [60, 10, 0, 20],
      [0, 10, 0],
    ]),
    /* a bend past the limit, a fold back, a radius below the minimum and below the wire */
    issues([
      [0, 0, 0],
      [80, 0, 0, 0.5],
      [0, 30, 0, 1],
      [80, 31, 0],
      [0, 31.5, 0],
      [80, 90, 0],
    ]),
    /* the wire crossing itself and a part longer than the rod */
    issues([
      [0, 0, 0],
      [3000, 0, 0],
      [3000, 60, 0],
      [1500, 60, 0],
      [1500, -60, 0],
    ]),
    /* another radius than the machine's, on one bend and on two */
    issues([
      [0, 0, 0],
      [60, 0, 0, 6],
      [60, 60, 0],
      [120, 60, 0],
    ]),
    issues([
      [0, 0, 0],
      [60, 0, 0, 6],
      [60, 60, 0, 6],
      [120, 60, 0],
    ]),
    /* bends the head can't turn to, with two-sided bending off and on */
    ...[false, true].map((bidir) =>
      issues(
        [
          [0, 0, 0],
          [60, 0, 0],
          [60, 60, 0],
          [60, 60, 60],
          [120, 60, 60],
          [120, 0, 60],
          [120, 0, 0],
          [180, 0, 0],
        ],
        D.cleanM({ rotLimit: 20, bidir }),
      ),
    ),
    ...EX.map((example) => issues(example.p)),
  ];
  const kinds = new Set();
  for (const list of cases)
    for (const issue of list) {
      kinds.add(issue.msg.replace(/[\d.,–-]+/g, '#'));
      de(issue.msg);
      if (issue.rec) de(issue.rec);
    }
  assert.ok(kinds.size >= 12, `the cases reach the checks (${kinds.size} kinds)`);
  assert.equal(
    de('Segment 2–3: tail straight is 22.5 mm, below the 27 mm minimum.'),
    'Segment 2–3: Die Gerade am Ende ist 22.5 mm lang, weniger als das Minimum von 27 mm.',
  );
});

test('geometry helper: every kind of change has German words', () => {
  const n = 5;
  const changes = [
    { d: { t: 'len', i: 0, v0: 20 }, v: 29.5 },
    { d: { t: 'len', i: 1, v0: 120 }, v: 126.3 },
    { d: { t: 'len', i: 3, v0: 90 }, v: 84.3 },
    { d: { t: 'ang', i: 2, v0: 90 }, v: 88 },
    { d: { t: 'roll', i: 2, v0: 0 }, v: 2 },
    { d: { t: 'roll', i: 2, v0: 0 }, v: -1.5 },
    { d: { t: 'rad', i: 1, v0: 2.5 }, v: 2.5 },
    { d: { t: 'rad', i: 1, v0: 2.5 }, v: 12 },
  ];
  for (const change of changes) de(Fix.fixText({ chs: [change] }, n, M));
  de(Fix.fixText({ chs: changes.slice(0, 2) }, n, M));
  for (const split of [1, 3]) de(Fix.fixText({ split }, n, M));
  assert.equal(
    de('✓ Lengthen straight 1–2 from 120 to 126.3 mm'),
    '✓ Die Gerade 1–2 von 120 auf 126.3 mm verlängern',
  );
  assert.equal(
    de("It's the tail (3–4) (shown in red) that swings into it while bending."),
    'Das Ende (3–4) (rot dargestellt) schwenkt beim Biegen hinein.',
  );
  de('· lengths any · angles ±2° · plane kept · radii kept');
  de('· lengths ±1 mm · angles kept · plane ±5° · radii may change · 2 critical');
  de(
    'The bend at point 1 (3rd in the bending order): the wire hits the head / hd-04 nozzle block 18 mm',
  );
  de("The bend at point 2 can't be made");
});

test('the planner: the notes, warnings, shape and moves of every example have German words', () => {
  const profile = S.cleanProfile(null);
  const wires = [
    { wireD: 2, material: 'Spring steel' },
    { wireD: 4, material: 'Stainless steel' },
  ];
  const kinds = new Set();
  for (const example of EX)
    for (const wire of wires) {
      const plan = S.plan(
        {
          name: example.n,
          ...wire,
          pts: example.p.map(([x, y, z]) => ({ x, y, z, r: profile.defR })),
        },
        profile,
        { optimize: false },
      );
      for (const note of [...plan.notes, ...plan.warnings]) {
        if (!note.msg) continue;
        kinds.add(note.msg.replace(/[\d.]+/g, '#'));
        de(note.msg);
      }
      de(plan.shape.label);
      for (const moveRecord of plan.moves) {
        const name = S.moveName(moveRecord, plan);
        kinds.add(name.replace(/\d+/g, '#'));
        de(name);
      }
    }
  assert.ok(kinds.size >= 12, `the examples reach the planner's words (${kinds.size} kinds)`);
  /* what the whole-part search says it gained */
  de('Whole-part planning tried 12 other sequences; the first plan was already the best.');
  de(
    'Whole-part planning tried 40 sequences and changed 2 bends: no collisions instead of 3, closest approach 0.0 → 1.9 mm, cycle 12.0 → 13.5 s, started from the other end. The bends list says what changed.',
  );
  de('Whole-part planning tried 8 sequences: 1 close call instead of 3.');
});

test('Program: tiles, readout, bend list, details and accuracy', () => {
  const lines = [
    ['Collision-free', 'Kollisionsfrei'],
    ['2 collisions', '2 Kollisionen'],
    ['1 collision', '1 Kollision'],
    ['shape within 0.01 mm of the drawing', 'Form innerhalb von 0.01 mm der Zeichnung'],
    ['98.9 mm of wire · from the first point', '98.9 mm Draht · vom ersten Punkt aus'],
    ['Bend 1, pins down · pin +y', 'Biegung 1, Stifte runter · „Stift +Y“'],
    [
      'Bend 3, bending · head / hd-04 nozzle block 18 mm',
      'Biegung 3, Biegen · „head / hd-04 nozzle block 18 mm“',
    ],
    ['Clearance 9 mm to the bend disc', 'Abstand 9 mm zu „Biegescheibe“'],
    ['Touching the pin −y', 'Berührt „Stift −Y“'],
    [
      'Bend 3, release: the wire hits the head / hd-04 nozzle block 18 mm.',
      'Biegung 3, Entlasten: Der Draht kollidiert mit „head / hd-04 nozzle block 18 mm“.',
    ],
    ['Bend 3 from the + side', 'Biegung 3 von der +-Seite'],
    ['disc -98.4°', 'Scheibe -98.4°'],
    ['plane -90° · X 88.9', 'Ebene -90° · X 88.9'],
    ['plane 0° · X 59.9 · corr +0.5°', 'Ebene 0° · X 59.9 · Korr. +0.5°'],
    ['Ø2 Spring steel', 'Ø2 Federstahl'],
    ['Ø2 mm Spring steel', 'Ø2 mm Federstahl'],
    ['Ø2 · Spring steel', 'Ø2 · Federstahl'],
    ['Calibrate Ø2 Spring steel', 'Ø2 Federstahl kalibrieren'],
    ['6 % of 38 N·m · gearbox nominal 30', '6 % von 38 N·m · Getriebe-Nennmoment 30'],
    ['Length 0–1', 'Länge 0–1'],
    ['Bend 2 angle', 'Winkel Biegung 2'],
    [
      '· 95 % of parts: far end ±4 mm · closing gap ±2.4 mm',
      '· 95 % der Teile: fernes Ende ±4 mm · Schließspalt ±2.4 mm',
    ],
  ];
  for (const [en, german] of lines) assert.equal(de(en), german);
  de('— Bend 1, pins down: the wire 1.9 mm from the pin +y. Playing slowly in a loop.');
  de('— Bend 2, bending: the wire touches the bend disc. Shown paused.');
  assert.match(
    de(
      'Mostly from: bend angle scatter 56 %, feed length 29 %, bend plane (head) 15 %. Worst corner ±1.8 mm, measured from the first leg. Assumes bend angles ±0.8° (typical), bend planes ±0.3°, feed ±0.15 mm + 0.1 %, the cut ±0.5 mm (1σ each). Tolerances: lengths ±1 mm, angles ±2° (Settings › speeds). ★ = critical in Design (right-click a length or bend).',
    ),
    /^Hauptsächlich aus: Streuung der Biegewinkel 56 %, Vorschublänge 29 %, Biegeebene \(Kopf\) 15 %\./,
  );
});

test('Design: tab status, machine chip, footer and messages', () => {
  const lines = [
    ['1 bend · ready', '1 Biegung · bereit'],
    ['4 bends · ready', '4 Biegungen · bereit'],
    ['1 error', '1 Fehler'],
    ['2 warnings', '2 Warnungen'],
    ['No errors ·', 'Keine Fehler ·'],
    ['Machine: clears · 0:03', 'Maschine: frei · 0:03'],
    ['Machine: clears, 2 close calls', 'Maschine: frei, 2 Engstellen'],
    ["Machine: Bend at point 2 can't be made", 'Maschine: Biegung an Punkt 2 ist nicht machbar'],
    ["Machine: The part can't be bent", 'Maschine: Das Teil ist nicht biegbar'],
    ["✕ Bend at point 2 can't be made", '✕ Biegung an Punkt 2 ist nicht machbar'],
    ['✕ Bend at point 1 hits the bend tower', '✕ Biegung an Punkt 1 kollidiert mit „bend tower“'],
    [
      'Machine: Bend at point 1 hits the head / hd-04 nozzle block 18 mm',
      'Maschine: Biegung an Punkt 1 kollidiert mit „head / hd-04 nozzle block 18 mm“',
    ],
    [
      'Machine: clears · 0:11 · finding safe ranges 78 %',
      'Maschine: frei · 0:11 · sichere Bereiche werden gesucht 78 %',
    ],
    ['Opened “L bracket”', '„L bracket“ geöffnet'],
    ['The wire hits the bend tower', 'Der Draht kollidiert mit „bend tower“'],
    ['No collisions, 1 close call.', 'Keine Kollision, 1 Engstelle.'],
    ['No collisions, 2 close calls.', 'Keine Kollision, 2 Engstellen.'],
    ['Fix all (2)', 'Alle korrigieren (2)'],
    ['clears the machine · 2 close calls', 'kollidiert nicht mit der Maschine · 2 Engstellen'],
    [
      '· closest 1 mm · 0:10 · from the last point',
      '· kleinster Abstand 1 mm · 0:10 · vom letzten Punkt aus',
    ],
  ];
  for (const [en, german] of lines) assert.equal(de(en), german);
});

test('Control: status, homing and the run screen', () => {
  const lines = [
    ['Feed 4055 /min', 'Vorschub 4055 /min'],
    ['Feed 100% · Rapid 50%', 'Vorschub 100% · Eilgang 50%'],
    ['Inputs: PYZ', 'Eingänge: PYZ'],
    ['Within 30°: home', 'Innerhalb von 30°: Referenzfahrt'],
    ['Homing: looking for the Z target…', 'Referenzfahrt: Suche nach dem Z-Ziel…'],
    ['1 bend · about 0:03', '1 Biegung · etwa 0:03'],
    ['99 mm of wire per part', '99 mm Draht pro Teil'],
    ['· 0 / 14 lines · 0%', '· 0 / 14 Zeilen · 0%'],
    [
      '· 10 / 14 lines · 71% · elapsed 0:04 · about 0:02 left',
      '· 10 / 14 Zeilen · 71% · vergangen 0:04 · noch etwa 0:02',
    ],
    ['0:04 · about 0:03 left', '0:04 · noch etwa 0:03'],
    ['Bend 1 · 90.0°', 'Biegung 1 · 90.0°'],
    ['plane 0.0°', 'Ebene 0.0°'],
  ];
  for (const [en, german] of lines) assert.equal(de(en), german);
  for (const state of Object.values(Run.STATE || {})) if (state && state.label) de(state.label);
  for (const axes of ['bend disc (Z) and the head (A) were', 'bend disc (Z) was', 'head (A) was'])
    de(
      `The app doesn't know where the ${axes} left (first homing, or the last move was cut off). Jog ${axes.endsWith('were') ? 'each' : 'it'} until its screw head is within about 30° of its sensor (Jog card), with the pins down. The app then searches up to 45° each way.`,
    );
});

test('the rarer sentences, written as their templates in the code write them', () => {
  const lines = [
    /* design-core.js */
    '2 dimension locks were removed: the points they belong to changed',
    '1 dimension lock was removed: the points it belongs to changed',
    /* sim-plan.js */
    'Bend 2, feed + head rotation + pins up: the collision check stopped after 4000 samples and did not check the end of this move. Watch it on the first part.',
    "Bending starts from the last point so the leg cut off the rod (the least accurate, ±0.5 mm) isn't one of your critical lengths.",
    'No tooling set fits Ø6 mm wire (sets T1–T5 cover 0.5 to 5 mm).',
    'Bend 2 (point 3): no head angle within ±180°.',
    'Bend 4 (point 2), step 3 of 12 folds the wire back on itself.',
    'The part needs at least two points.',
    /* sim-notes.js */
    '2 bends are drawn tighter than the machine can bend; they come out at R 2.5 (nozzle exit R 1.5 plus half the wire). The bend points stay where you drew them.',
    'No springback values for “Titanium”. Bends will come out short until you calibrate it in Tooling.',
    'No springback values for “this material”. Bends will come out short until you calibrate it in Tooling.',
    'Springback for Ø3 Mild steel comes from the material model fitted on Ø2, Ø4 (14 bends). Calibrate it for accurate angles.',
    'Springback for Ø3 Mild steel is a starting guess. Calibrate it for accurate angles.',
    'Springback for Ø3 Mild steel is set for the material, not this wire size. Calibrate it for accurate angles.',
    'Bending Ø5 Stainless steel needs about 52 N·m at the disc, more than the 38 N·m available (bend motor through the gearbox). The bend would likely stall.',
    "Bending Ø4 Stainless steel needs about 33 N·m at the disc (87 % of what's available). That is over the gearbox's nominal 30 N·m: fine for a few parts, but it wears the gearbox.",
    "Bend speed follows each leg: 3600–7200°/min (long legs bend slower so they don't whip). Bending takes 4.1 s instead of 3.6 s at one speed.",
    /* design.js and program.js */
    'Opened “Clip”. Save it to keep it.',
    '3 more…',
    'and 2 more',
    '1 close call',
    'disc 45° · shift',
    '1 of 3',
    '90° · plane 0°',
    '90.5° · plane -180°',
    'R 30.0 · step 3/24',
    'feed out, then cut',
    'End, pins down',
    'End, disc back to 0',
    'Tail feed',
    'Bend 2, pin shift',
    /* run-screen-core.js */
    'All 4 bends made',
    'of 4',
    'Line 3 of 14',
    'Bend 2 (where it stopped)',
    'R 30.0 curve, 180.0° in 24 steps',
  ];
  for (const line of lines) de(line);
});

/* German from this module, or from the table in i18n.js that is tried first */
const shown = (text) =>
  LABELS.includes(`'${text}':`) || new RegExp(`\\n\\s+${text}: '`).test(LABELS) || de(text);

test('Design › Shapes: every field and choice of every shape dialog has German words', () => {
  const { SHAPES } = require('../app/design-shapes.js').make(() => ({ M, wireD: 2 }));
  let count = 0;
  for (const shape of Object.values(SHAPES)) {
    assert.ok(shown(shape.name), shape.name);
    for (const [, label, , , choices] of shape.f()) {
      /* up to three choices are buttons, and the label is their group's name, not text on the page */
      if (!choices || choices.length > 3) assert.ok(shown(label), label);
      for (const [, text] of choices || [])
        if (/[a-z]{3}/i.test(text)) assert.ok(shown(text), text);
      count++;
    }
  }
  assert.ok(count >= 20, `${count} fields`);
  /* the lines below the fields, as design.js writes them */
  const lines = [
    'Replaces the current wire. Ctrl+Z brings it back.',
    '4 bends · 251.7 mm of wire',
    '16 arcs',
    'of 22.5° at R 14 ·',
    '5 steps',
    'each of 8.92°',
    '80 steps in all · 1.83 mm feed between steps · within 0.036 mm of the arc',
    'Head rolls 6.08° between arcs to lay in the pitch',
    'The pins push 126° back along the coil (they sit 25 mm from the bend axis), so the finished part of the coil carries the force. Expect the Ø to open a little; measure and correct after the first part.',
    'The pins push 80° back along the coil.',
    'The pins sit 25 mm from the bend axis and a coil this small never reaches them: mean Ø must be over 25 mm.',
    'Too tight to step-bend: with Ø2 wire the machine radius is R 2.5, so the smallest coil is Ø7.1 (outside). Below that every arc comes out at R 2.5.',
    'Step plan not available: open the Program workspace once.',
    '2 turns · mean Ø 28 · 241.6 mm of wire',
    'Pitch below 2.1 mm: the turns touch each other.',
    'Turns round to whole arcs (1/8 turn).',
    'Simulating… 14 %',
    'Open the Program workspace once to check the coil against the machine.',
    'Check failed: no machine model',
    'Clears the machine',
    '· 2 tight spots (under 1.5 mm)',
    'Closest 1.9 mm to the Pin +Y · run time 1:05',
    'Closest 12.4 mm · run time 0:48',
    'At 1.25 turns',
    'On the tail feed',
    'Early',
    ', the wire hits the nozzle holder.',
    'A pin rises into the wire made so far, usually the lead-in leg swinging round. A shorter lead-in or another Ø usually clears it.',
    'As the coil winds, the lead-in leg and the finished turns swing round behind the nozzle. A shorter lead-in, more pitch, another Ø or fewer turns can clear it.',
    'Find settings that clear',
    'Use 1.5 turns',
    'Lead-in 20 mm',
    'Try 2 of 9: pitch 6.5 mm, lead-in 20 mm… 40 %',
    'Clears with pitch 6.5 mm and a 20 mm lead-in',
    'Nothing near these settings clears 4 turns. The most that clears is 2.5 turns (pitch 6 mm, lead-in 20 mm). Another Ø often helps.',
    'Nothing near these settings clears 4 turns. The most that clears is 2.5 turns. Another Ø often helps.',
    'Nothing near these settings clears 4 turns. Another Ø often helps.',
  ];
  for (const line of lines) de(line);
  assert.equal(
    de('At 1.25 turns') + de(', the wire hits the nozzle holder.'),
    'Bei 1.25 Windungen trifft der Draht „Düsenhalter“.',
  );
});

test("Design's sketch help: every piece of the list in index.html has German words", () => {
  const html = fs.readFileSync(path.join(APP, 'index.html'), 'utf8');
  const list = /<summary>Sketch controls<\/summary>\s*<ul[^>]*>([\s\S]*?)<\/ul>/.exec(html);
  assert.ok(list, 'the Sketch controls list');
  /* the key names in <b> stay as they are; i18n.js translates each piece of text between them */
  const pieces = list[1]
    .replace(/\s+/g, ' ')
    .replace(/<b>[^<]*<\/b>|<[^>]+>/g, '|')
    .split('|')
    .map((piece) => piece.trim())
    .filter((piece) => /[a-z]{3}/i.test(piece));
  assert.ok(pieces.length >= 12, `${pieces.length} pieces`);
  for (const piece of pieces) assert.ok(shown(piece), piece);
});
