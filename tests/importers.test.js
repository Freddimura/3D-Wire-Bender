/* Tests for the file importers (app/importers.js: DXF, LRA; app/stepwire.js: STEP).
   SVG import needs DOMParser: its path reader is tested here, the rest in tests/web/import.test.js. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const I = require('../app/importers.js');
const STEP = require('../app/stepwire.js');
const { translate } = require('../app/text-de-design.js');

const pts = (r) => r.pts.map((p) => [p.x, p.y, p.z]);
const dxfOf = (...ents) =>
  ['0', 'SECTION', '2', 'ENTITIES', ...ents.flat(), '0', 'ENDSEC', '0', 'EOF'].join('\n');
const line = (x1, y1, x2, y2) =>
  ['0', 'LINE', '8', '0', '10', x1, '20', y1, '30', '0', '11', x2, '21', y2, '31', '0'].map(String);

test('DXF: two joined lines become an L with one bend at the corner', () => {
  const r = I.dxf(dxfOf(line(0, 0, 60, 0), line(60, 0, 60, 40)));
  assert.equal(r.ok, true);
  assert.equal(r.bends, 1);
  assert.deepEqual(pts(r), [
    [0, 0, 0],
    [60, 0, 0],
    [60, 40, 0],
  ]);
  assert.equal(r.wireD, null);
});

test('DXF: the default bend radius comes from the options', () => {
  const r = I.dxf(dxfOf(line(0, 0, 60, 0), line(60, 0, 60, 40)), { defR: 3 });
  assert.deepEqual(r.radii, [3]);
});

test('DXF: a file that is not text DXF is refused with a reason', () => {
  const r = I.dxf('this is\nnot a dxf');
  assert.equal(r.ok, false);
  assert.match(r.reason, /not a text DXF/);
});

const dxfWithHeader = (headerPairs, ...ents) =>
  [
    '0',
    'SECTION',
    '2',
    'HEADER',
    ...headerPairs.map(String),
    '0',
    'ENDSEC',
    '0',
    'SECTION',
    '2',
    'ENTITIES',
    ...ents.flat(),
    '0',
    'ENDSEC',
    '0',
    'EOF',
  ].join('\n');

const arc = (cx, cy, r, startDeg, endDeg, zDir) =>
  [
    '0',
    'ARC',
    '8',
    '0',
    '10',
    cx,
    '20',
    cy,
    '30',
    0,
    '40',
    r,
    '50',
    startDeg,
    '51',
    endDeg,
    ...(zDir != null ? ['230', zDir] : []),
  ].map(String);

const lwpoly = (verts, { closed = false, elev = 0 } = {}) =>
  [
    '0',
    'LWPOLYLINE',
    '8',
    '0',
    '90',
    verts.length,
    '70',
    closed ? 1 : 0,
    ...(elev ? ['38', elev] : []),
    ...verts.flatMap(([x, y, b]) => ['10', x, '20', y, ...(b ? ['42', b] : [])]),
  ].map(String);

test('DXF: tangent arc between two lines becomes a bend with the arc radius', () => {
  // Straight (0,0)->(40,0), 90° CCW arc centered at (40,10) r=10 from 270° to 360°, straight (50,10)->(50,50)
  const r = I.dxf(dxfOf(line(0, 0, 40, 0), arc(40, 10, 10, 270, 360), line(50, 10, 50, 50)));
  assert.equal(r.ok, true, r.reason);
  assert.equal(r.bends, 1);
  assert.deepEqual(r.radii, [10]);
  assert.deepEqual(pts(r), [
    [0, 0, 0],
    [50, 0, 0],
    [50, 50, 0],
  ]);
  assert.ok(Math.abs(r.length - (40 + 40 + 10 * (Math.PI / 2))) < 1e-3);
});

test('DXF: arcs of 120° or more are split into multiple bends with a note', () => {
  // 180° U-turn arc of radius 10 joining two parallel legs
  const r = I.dxf(dxfOf(line(0, 0, 40, 0), arc(40, 10, 10, 270, 90), line(40, 20, 0, 20)));
  assert.equal(r.ok, true, r.reason);
  assert.equal(r.bends, 2);
  assert.deepEqual(r.radii, [10]);
  assert.ok(r.notes.some((n) => /120° or more/.test(n)));
});

test('DXF: LWPOLYLINE supports straight vertices, bulge fillets, and elevation', () => {
  // 90° CCW fillet bulge = tan(90° / 4) = tan(22.5°)
  const bulge90 = Math.tan(Math.PI / 8);
  const r = I.dxf(
    dxfOf(
      lwpoly(
        [
          [0, 0],
          [40, 0, bulge90],
          [50, 10],
          [50, 50],
        ],
        { elev: 5 },
      ),
    ),
  );
  assert.equal(r.ok, true, r.reason);
  assert.equal(r.bends, 1);
  assert.deepEqual(r.radii, [10]);
  assert.deepEqual(pts(r), [
    [0, 0, 5],
    [50, 0, 5],
    [50, 50, 5],
  ]);
});

test('DXF: legacy 3D POLYLINE/VERTEX entities preserve Z coordinates', () => {
  const poly3d = [
    '0',
    'POLYLINE',
    '8',
    '0',
    '70',
    '8',
    '0',
    'VERTEX',
    '10',
    '0',
    '20',
    '0',
    '30',
    '0',
    '0',
    'VERTEX',
    '10',
    '50',
    '20',
    '0',
    '30',
    '0',
    '0',
    'VERTEX',
    '10',
    '50',
    '20',
    '30',
    '30',
    '0',
    '0',
    'VERTEX',
    '10',
    '50',
    '20',
    '30',
    '30',
    '25',
    '0',
    'SEQEND',
  ];
  const r = I.dxf(dxfOf(poly3d));
  assert.equal(r.ok, true, r.reason);
  assert.equal(r.bends, 2);
  assert.deepEqual(pts(r), [
    [0, 0, 0],
    [50, 0, 0],
    [50, 30, 0],
    [50, 30, 25],
  ]);
});

test('DXF: $INSUNITS converts inches and cm to mm, and falls back when metres are implausibly huge', () => {
  const inchR = I.dxf(
    dxfWithHeader(['9', '$INSUNITS', '70', '1'], line(0, 0, 2, 0), line(2, 0, 2, 1)),
  );
  assert.equal(inchR.ok, true, inchR.reason);
  assert.equal(inchR.units, 'inches');
  assert.deepEqual(pts(inchR), [
    [0, 0, 0],
    [50.8, 0, 0],
    [50.8, 25.4, 0],
  ]);

  const cmR = I.dxf(
    dxfWithHeader(['9', '$INSUNITS', '70', '5'], line(0, 0, 6, 0), line(6, 0, 6, 4)),
  );
  assert.equal(cmR.ok, true, cmR.reason);
  assert.equal(cmR.units, 'cm');
  assert.deepEqual(pts(cmR), [
    [0, 0, 0],
    [60, 0, 0],
    [60, 40, 0],
  ]);

  // A 100-unit part marked as metres would be 100 m across, so it falls back to mm with a note
  const metreFallback = I.dxf(
    dxfWithHeader(['9', '$INSUNITS', '70', '6'], line(0, 0, 100, 0), line(100, 0, 100, 50)),
  );
  assert.equal(metreFallback.ok, true, metreFallback.reason);
  assert.match(metreFallback.units, /mm \(file says m\)/);
  assert.deepEqual(pts(metreFallback), [
    [0, 0, 0],
    [100, 0, 0],
    [100, 50, 0],
  ]);
  assert.ok(metreFallback.notes.some((n) => /read as mm/i.test(n)));
});

test('DXF: closed LWPOLYLINE leaves the closing gap and adds a note', () => {
  const r = I.dxf(
    dxfOf(
      lwpoly(
        [
          [0, 0],
          [60, 0],
          [60, 40],
          [0, 40],
        ],
        { closed: true },
      ),
    ),
    { gap: 3 },
  );
  assert.equal(r.ok, true, r.reason);
  assert.equal(r.bends, 3);
  assert.deepEqual(pts(r), [
    [0, 0, 0],
    [60, 0, 0],
    [60, 40, 0],
    [0, 40, 0],
    [0, 3, 0],
  ]);
  assert.ok(r.notes.some((n) => /outline is closed.*3 mm short/i.test(n)));
});

test('LRA: feed / rotation / bend rows build the part; the bend point sits a tangent length past the straight', () => {
  const r = I.lra('# L R A\n50 0 90\ntail 40');
  assert.equal(r.ok, true);
  assert.equal(r.bends, 1);
  assert.deepEqual(pts(r), [
    [0, 0, 0],
    [52, 0, 0],
    [52, 42, 0],
  ]); // r 2 × tan 45° = 2 mm each side
});

test('LRA: a rotation between bends takes the second bend out of plane', () => {
  const r = I.lra('40 0 90\n40 90 90\ntail 30');
  assert.equal(r.ok, true);
  assert.equal(r.bends, 2);
  assert.ok(
    Math.abs(r.pts[3].z) > 1,
    `last point should leave the XY plane: ${JSON.stringify(r.pts[3])}`,
  );
});

test('LRA: no bend rows is refused with a reason', () => {
  const r = I.lra('hello\nworld');
  assert.equal(r.ok, false);
  assert.match(r.reason, /No bend rows/);
});

test('LRA: semicolon-delimited bends and tail match comma-delimited values', () => {
  const expected = I.lra('40,0,90,3\n25,30,-45\ntail,20');
  assert.equal(expected.ok, true);
  assert.deepEqual(I.lra('40; 0; 90; 3\n25;30;-45\ntail;20'), expected);
  assert.deepEqual(
    I.lra('1;40;0;90;3 # indexed row\n25;30;-45\nTAIL;0 // flush'),
    I.lra('1,40,0,90,3\n25,30,-45\ntail,0'),
  );
});

test('LRA: semicolon rows read a comma as the decimal mark', () => {
  const expected = I.lra('40.5;0;90.25;2.5\n25;30.5;-45\ntail;20.5');
  assert.equal(expected.ok, true);
  assert.deepEqual(I.lra('40,5;0;90,25;2,5\n25;30,5;-45\ntail;20,5'), expected);
  assert.equal(expected.pts.length > 0, true);
});

test('LRA: legacy semicolon comments work after bend rows and tails', () => {
  const expected = I.lra('40 0 90\n25,30,-45\ntail 20');
  assert.equal(expected.ok, true);
  assert.deepEqual(
    I.lra('; comment\n40 0 90; first; bend\n25,30,-45; second bend\n20; end'),
    expected,
  );
  assert.deepEqual(I.lra('40 0 90\n25,30,-45\ntail 20; end'), expected);
  assert.deepEqual(I.lra('40 0 90\n25,30,-45\ntail,20; end'), expected);
});

test('LRA: a bare tail accepts a semicolon comment with multiple text segments', () => {
  const expected = I.lra('40,0,90\ntail 20');
  assert.equal(expected.ok, true);
  assert.deepEqual(I.lra('40,0,90\n20; tail length; verified'), expected);
});

test('LRA: malformed semicolon rows leave geometry and tail unchanged', () => {
  const valid = '40;0;90\ntail;20';
  const expected = I.lra(valid);
  assert.equal(expected.ok, true);
  for (const row of [
    '50;10',
    '50;',
    '50;;90',
    ';0;90',
    '50;0;',
    '50;0;90;',
    '50;NaN',
    '50;Infinity',
    '50;bad;90',
    '50;0;bad',
    '50;bad;',
    '50;bad;NaN',
    '50;0;90;bad',
    '50;0;90;3;4;5',
    '50.5;0;90;3;4',
    'tail;',
    'tail;bad',
    'tail;30mm',
    'tail;30;40',
  ]) {
    assert.deepEqual(I.lra(`${valid}\n${row}`), expected, row);
    assert.equal(I.lra(row).ok, false, row);
  }
});

test('STEP: text that is not a STEP file gives a clear failure, not an exception', () => {
  const r = STEP.findWire('not a step file');
  assert.equal(r.ok, false);
  assert.equal(typeof r.reason, 'string');
});

test('DXF: blank lines after EOF do not make the file look binary', () => {
  const text = dxfOf(line(0, 0, 60, 0), line(60, 0, 60, 40));
  const r = I.dxf(text + '\n\n');
  assert.equal(r.ok, true, r.reason);
  assert.deepEqual(pts(r), pts(I.dxf(text)));
});

test('DXF: a bulge fillet on a mirrored plane (extrusion 0,0,-1) is the mirror image of the normal one', () => {
  const verts = [
    [0, 0],
    [40, 0, Math.tan(Math.PI / 8)],
    [50, 10],
    [50, 50],
  ];
  const plain = I.dxf(dxfOf(lwpoly(verts)));
  const mirrored = I.dxf(dxfOf([...lwpoly(verts), '230', '-1']));
  assert.equal(mirrored.ok, true, mirrored.reason);
  assert.deepEqual(mirrored.radii, plain.radii);
  assert.deepEqual(
    pts(mirrored),
    pts(plain).map(([x, y, z]) => [x ? -x : 0, y, z]),
  );
  assert.equal(
    mirrored.notes.some((n) => /not tangent/.test(n)),
    false,
  );
});

/* the path reader only needs a few DOM calls, so a tiny stand-in for DOMParser covers it in Node */
const withSvgPath = (d, fn) => {
  const path = {
    nodeName: 'path',
    getAttribute: (k) => (k === 'd' ? d : null),
    closest: () => null,
  };
  const root = {
    nodeName: 'svg',
    parentNode: null,
    getAttribute: () => null,
    querySelectorAll: (tags) => (/path/.test(tags) ? [path] : []),
  };
  path.parentNode = root;
  const had = Object.prototype.hasOwnProperty.call(globalThis, 'DOMParser'),
    old = globalThis.DOMParser;
  globalThis.DOMParser = class {
    parseFromString() {
      return { documentElement: root, getElementsByTagName: () => [] };
    }
  };
  try {
    return fn(I.svg('<svg/>'));
  } finally {
    if (had) globalThis.DOMParser = old;
    else delete globalThis.DOMParser;
  }
};

test('SVG: a number straight after Z ends the path instead of hanging', () => {
  withSvgPath('M0 0 L50 0 L50 40 Z 5 5', (r) => {
    assert.equal(r.ok, true, r.reason);
  });
});

test('SVG: arc flags written without separators read the same as spaced flags', () => {
  const spaced = withSvgPath('M0 0 L50 0 A10 10 0 0 0 60 -10 L60 -40', (r) => r);
  const compact = withSvgPath('M0 0 L50 0 A10 10 0 0060-10 L60 -40', (r) => r);
  assert.equal(spaced.ok, true, spaced.reason);
  assert.equal(compact.ok, true, compact.reason);
  assert.deepEqual(pts(compact), pts(spaced));
  assert.deepEqual(compact.radii, spaced.radii);
});

/* blocks: named groups of lines and arcs that INSERT places */
const dxfWithBlocks = (blocks, ...ents) =>
  [
    ...['0', 'SECTION', '2', 'BLOCKS'],
    ...Object.entries(blocks).flatMap(([name, { base = [0, 0], ents: inside }]) => [
      ...['0', 'BLOCK', '8', '0', '2', name, '70', '0', '10', base[0], '20', base[1], '30', '0'],
      ...['3', name],
      ...inside.flat(),
      ...['0', 'ENDBLK', '8', '0'],
    ]),
    ...['0', 'ENDSEC'],
    dxfOf(...ents),
  ].join('\n');
const insert = (name, x, y, more = []) =>
  ['0', 'INSERT', '8', '0', '2', name, '10', x, '20', y, '30', '0', ...more].map(String);
const bracket = [line(0, 0, 40, 0), arc(40, 10, 10, 270, 360), line(50, 10, 50, 50)];

test('DXF: a part inside a block is read at its place, turned and scaled', () => {
  const plain = I.dxf(dxfOf(...bracket));
  const read = (more, base) =>
    I.dxf(dxfWithBlocks({ PART: { base, ents: bracket } }, insert('Part', 100, 20, more)));
  const same = read();
  assert.equal(same.ok, true, same.reason);
  assert.deepEqual(same.radii, plain.radii);
  assert.deepEqual(
    pts(same),
    pts(plain).map(([x, y, z]) => [x + 100, y + 20, z]),
  );
  const turned = read([50, 90, 41, 2, 42, 2, 43, 2], [50, 50]);
  assert.deepEqual(turned.radii, [20]);
  assert.deepEqual(
    pts(turned),
    pts(plain).map(([x, y, z]) => [100 - 2 * (y - 50), 20 + 2 * (x - 50), z]),
  );
  assert.equal(turned.bends, 1);
});

test('DXF: a mirrored block turns its arcs the other way', () => {
  const plain = I.dxf(dxfOf(...bracket));
  for (const more of [
    [41, -1],
    [230, -1],
  ]) {
    const r = I.dxf(dxfWithBlocks({ P: { ents: bracket } }, insert('P', 0, 0, more)));
    assert.equal(r.ok, true, r.reason);
    assert.deepEqual(r.radii, plain.radii);
    assert.deepEqual(
      pts(r),
      pts(plain).map(([x, y, z]) => [x ? -x : 0, y, z]),
    );
    assert.equal(
      r.notes.some((n) => /not tangent/.test(n)),
      false,
    );
  }
});

test('DXF: blocks inside blocks, in rows, and what cannot be read is said', () => {
  const nested = I.dxf(
    dxfWithBlocks(
      { IN: { ents: bracket }, OUT: { ents: [insert('IN', 5, 0)] } },
      insert('OUT', 5, 0),
    ),
  );
  assert.equal(nested.pts[0].x, 10);
  const rows = I.dxf(
    dxfWithBlocks({ P: { ents: bracket } }, insert('P', 0, 0, [70, 2, 71, 3, 44, 200, 45, 100])),
  );
  assert.match(rows.notes[0], /^The file holds 6 separate paths/);
  /* a block that holds itself ends instead of running forever */
  const loop = I.dxf(
    dxfWithBlocks({ P: { ents: [...bracket, insert('P', 200, 0)] } }, insert('P', 0, 0)),
  );
  assert.ok(loop.notes.includes('1 block skipped: not found in the file.'));
  const odd = I.dxf(
    dxfWithBlocks(
      { P: { ents: bracket } },
      ...bracket,
      insert('P', 0, 0, [41, 2]),
      insert('gone', 0, 0),
    ),
  );
  assert.equal(odd.ok, true);
  assert.match(odd.notes.join(' '), /1 block with arcs skipped: stretched/);
  assert.match(odd.notes.join(' '), /1 block skipped: not found/);
});

test('every note of an import has German', () => {
  const circle = ['0', 'CIRCLE', '8', '0', '10', '0', '20', '0', '40', '5'];
  const spline = ['0', 'SPLINE', '8', '0'];
  const sharp = line(50, 10, 90, 50);
  const read = [
    I.dxf(dxfOf(...bracket, circle, spline, spline)),
    I.dxf(dxfOf(...bracket, circle, circle, spline)),
    I.dxf(dxfOf(bracket[0], bracket[1], sharp)),
    I.dxf(dxfWithBlocks({ P: { ents: bracket } }, ...bracket, insert('P', 0, 0, [41, 2]))),
    I.dxf(dxfOf(...bracket, insert('gone', 0, 0), insert('gone', 0, 0))),
  ];
  for (const note of read.flatMap((r) => r.notes)) assert.ok(translate(note), note);
  for (const curves of [
    'M0 0 L50 0 C55 0 60 5 60 10 L60 40',
    'M0 0 L50 0 C55 0 60 5 60 10 L60 40 C60 45 65 50 70 50 L90 50',
  ])
    withSvgPath(curves, (r) => r.notes.forEach((note) => assert.ok(translate(note), note)));
  assert.ok(read.flatMap((r) => r.notes).length >= 7);
});
