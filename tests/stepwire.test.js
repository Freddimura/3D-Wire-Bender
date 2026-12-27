/* Tests for app/stepwire.js (synthetic STEP curve/solid wire extraction and malformed input handling). */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const STEP = require('../app/stepwire.js');

const stepDoc = (body, unitLine = '#1=(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT(.MILLI.,.METRE.));') =>
  [
    'ISO-10303-21;',
    'HEADER;',
    "FILE_DESCRIPTION(('synthetic test'),'2;1');",
    'ENDSEC;',
    'DATA;',
    unitLine,
    body,
    'ENDSEC;',
    'END-ISO-10303-21;',
  ].join('\n');

const roundPts = (pts) => pts.map((p) => [p.x, p.y, p.z, p.r]);

test('STEP curve path: two lines joined by a 90° circle arc yield an L bend with the arc radius', () => {
  // Straight from (0,0,0) to (40,0,0), 90° arc of radius 10 centered at (40,10,0)
  // from (40,0,0) to (50,10,0), then straight from (50,10,0) to (50,50,0).
  const text = stepDoc(`
#10=CARTESIAN_POINT('',(0.,0.,0.));
#11=CARTESIAN_POINT('',(40.,0.,0.));
#12=CARTESIAN_POINT('',(50.,10.,0.));
#13=CARTESIAN_POINT('',(50.,50.,0.));
#14=CARTESIAN_POINT('',(40.,10.,0.));
#15=DIRECTION('',(0.,0.,1.));
#16=DIRECTION('',(1.,0.,0.));
#17=DIRECTION('',(0.,1.,0.));
#18=VECTOR('',#16,1.);
#19=VECTOR('',#17,1.);
#20=VERTEX_POINT('',#10);
#21=VERTEX_POINT('',#11);
#22=VERTEX_POINT('',#12);
#23=VERTEX_POINT('',#13);
#30=LINE('',#10,#18);
#31=AXIS2_PLACEMENT_3D('',#14,#15,#16);
#32=CIRCLE('',#31,10.);
#33=LINE('',#12,#19);
#40=EDGE_CURVE('',#20,#21,#30,.T.);
#41=EDGE_CURVE('',#21,#22,#32,.T.);
#42=EDGE_CURVE('',#22,#23,#33,.T.);
`);
  const r = STEP.findWire(text);
  assert.equal(r.ok, true, r.reason);
  assert.equal(r.path, true);
  assert.equal(r.wireD, null);
  assert.equal(r.bends, 1);
  assert.deepEqual(r.radii, [10]);
  assert.deepEqual(roundPts(r.pts), [
    [0, 0, 0, 2],
    [50, 0, 0, 10],
    [50, 50, 0, 2],
  ]);
  assert.ok(Math.abs(r.length - (40 + 40 + 10 * (Math.PI / 2))) < 1e-3);
});

test('STEP curve path: 3D POLYLINE and inch conversion scale coordinates to mm', () => {
  const inchUnit = "#1=(CONVERSION_BASED_UNIT('INCH',#2)LENGTH_UNIT()NAMED_UNIT(*));";
  const text = stepDoc(
    `
#10=CARTESIAN_POINT('',(0.,0.,0.));
#11=CARTESIAN_POINT('',(2.,0.,0.));
#12=CARTESIAN_POINT('',(2.,1.,0.));
#13=CARTESIAN_POINT('',(2.,1.,1.));
#20=POLYLINE('',(#10,#11,#12,#13));
`,
    inchUnit,
  );
  const r = STEP.findWire(text);
  assert.equal(r.ok, true, r.reason);
  assert.equal(r.units, 'inch');
  assert.equal(r.bends, 2);
  assert.deepEqual(
    r.pts.map((p) => [p.x, p.y, p.z]),
    [
      [0, 0, 0],
      [50.8, 0, 0],
      [50.8, 25.4, 0],
      [50.8, 25.4, 25.4],
    ],
  );
});

test('STEP curve path: a sharp corner takes the radius that is asked for, and a closed path its gap', () => {
  const corners = [
    [0, 0, 0],
    [60, 0, 0],
    [60, 40, 0],
    [0, 40, 0],
  ];
  const path = (list) =>
    stepDoc(
      `${list.map((p, i) => `#${10 + i}=CARTESIAN_POINT('',(${p.map((v) => v.toFixed(1))}));`).join('\n')}
#30=POLYLINE('',(${list.map((_, i) => `#${10 + i}`)}));`,
    );
  const open = path(corners);
  assert.deepEqual(STEP.findWire(open).radii, [2]);
  assert.deepEqual(STEP.findWire(open, { defR: 3.5 }).radii, [3.5]);
  const closed = path([...corners, corners[0]]);
  const end = (r) => r.pts[r.pts.length - 1].y;
  assert.equal(end(STEP.findWire(closed)), 2);
  assert.equal(end(STEP.findWire(closed, { gap: 4.5 })), 4.5);
});

test('STEP curve path: TRIMMED_CURVE with parameter values and degree-1 B_SPLINE_CURVE extract legs', () => {
  const text = stepDoc(`
#10=CARTESIAN_POINT('',(0.,0.,0.));
#11=CARTESIAN_POINT('',(30.,0.,0.));
#12=CARTESIAN_POINT('',(30.,25.,0.));
#13=DIRECTION('',(1.,0.,0.));
#14=VECTOR('',#13,1.);
#15=LINE('',#10,#14);
#16=TRIMMED_CURVE('',#15,(PARAMETER_VALUE(0.)),(PARAMETER_VALUE(30.)),.T.,.PARAMETER.);
#17=DIRECTION('',(0.,1.,0.));
#18=VECTOR('',#17,1.);
#19=LINE('',#11,#18);
#20=TRIMMED_CURVE('',#19,(#11),(#12),.T.,.CARTESIAN.);
`);
  const r = STEP.findWire(text);
  assert.equal(r.ok, true, r.reason);
  assert.equal(r.bends, 1);
  assert.deepEqual(
    r.pts.map((p) => [p.x, p.y, p.z]),
    [
      [0, 0, 0],
      [30, 0, 0],
      [30, 25, 0],
    ],
  );
});

test('STEP solid wire: swept round L-bend with cylinders, torus, and flat round end caps', () => {
  // Ø3 mm wire (r = 1.5), L-bend with R = 10 at sharp (50, 0, 0):
  // Straight 1 along +X from x=0 to x=40; torus bend of R=10; straight 2 along +Y from y=10 to y=50.
  const text = stepDoc(`
#10=MANIFOLD_SOLID_BREP('wire',#11);
#100=CARTESIAN_POINT('',(0.,0.,0.));
#101=CARTESIAN_POINT('',(40.,0.,0.));
#102=CARTESIAN_POINT('',(50.,10.,0.));
#103=CARTESIAN_POINT('',(50.,50.,0.));
#104=CARTESIAN_POINT('',(40.,10.,0.));
#110=DIRECTION('',(1.,0.,0.));
#111=DIRECTION('',(0.,1.,0.));
#112=DIRECTION('',(0.,0.,1.));
#120=AXIS2_PLACEMENT_3D('',#100,#110,#112);
#121=AXIS2_PLACEMENT_3D('',#101,#110,#112);
#122=AXIS2_PLACEMENT_3D('',#102,#111,#112);
#123=AXIS2_PLACEMENT_3D('',#103,#111,#112);
#124=AXIS2_PLACEMENT_3D('',#104,#112,#110);
#130=CYLINDRICAL_SURFACE('',#120,1.5);
#131=CYLINDRICAL_SURFACE('',#122,1.5);
#132=TOROIDAL_SURFACE('',#124,10.,1.5);
#133=PLANE('',#120);
#134=PLANE('',#123);
#140=CIRCLE('',#120,1.5);
#141=CIRCLE('',#121,1.5);
#142=CIRCLE('',#122,1.5);
#143=CIRCLE('',#123,1.5);
#150=EDGE_CURVE('',#1,#1,#140,.T.);
#151=EDGE_CURVE('',#1,#1,#141,.T.);
#152=EDGE_CURVE('',#1,#1,#142,.T.);
#153=EDGE_CURVE('',#1,#1,#143,.T.);
#160=ORIENTED_EDGE('',*,*,#150,.T.);
#161=ORIENTED_EDGE('',*,*,#151,.T.);
#162=ORIENTED_EDGE('',*,*,#152,.T.);
#163=ORIENTED_EDGE('',*,*,#153,.T.);
#170=EDGE_LOOP('',(#160));
#171=EDGE_LOOP('',(#161));
#172=EDGE_LOOP('',(#162));
#173=EDGE_LOOP('',(#163));
#180=FACE_BOUND('',#170,.T.);
#181=FACE_BOUND('',#171,.T.);
#182=FACE_BOUND('',#172,.T.);
#183=FACE_BOUND('',#173,.T.);
#190=ADVANCED_FACE('',(#180,#181),#130,.T.);
#191=ADVANCED_FACE('',(#182,#183),#131,.T.);
#192=ADVANCED_FACE('',(#181,#182),#132,.T.);
#193=ADVANCED_FACE('',(#180),#133,.T.);
#194=ADVANCED_FACE('',(#183),#134,.T.);
`);
  const r = STEP.findWire(text);
  assert.equal(r.ok, true, r.reason);
  assert.equal(r.wireD, 3);
  assert.equal(r.bends, 1);
  assert.deepEqual(r.radii, [10]);
  assert.deepEqual(roundPts(r.pts), [
    [0, 0, 0, 0],
    [50, 0, 0, 10],
    [50, 50, 0, 0],
  ]);
  assert.ok(Math.abs(r.length - (40 + 40 + 10 * (Math.PI / 2))) < 1e-3);
  assert.equal(r.stats.cyl, 2);
  assert.equal(r.stats.tor, 1);
  assert.equal(r.stats.plane, 2);
  assert.equal(r.stats.bodies, 1);
  assert.deepEqual(r.notes, []);
});

test('STEP solid without flat round end caps is rejected as not a wire', () => {
  const text = stepDoc(`
#100=CARTESIAN_POINT('',(0.,0.,0.));
#101=CARTESIAN_POINT('',(40.,0.,0.));
#110=DIRECTION('',(1.,0.,0.));
#112=DIRECTION('',(0.,0.,1.));
#120=AXIS2_PLACEMENT_3D('',#100,#110,#112);
#121=AXIS2_PLACEMENT_3D('',#101,#110,#112);
#130=CYLINDRICAL_SURFACE('',#120,2.);
#140=CIRCLE('',#120,2.);
#141=CIRCLE('',#121,2.);
#150=EDGE_CURVE('',#1,#1,#140,.T.);
#151=EDGE_CURVE('',#1,#1,#141,.T.);
#160=ORIENTED_EDGE('',*,*,#150,.T.);
#161=ORIENTED_EDGE('',*,*,#151,.T.);
#170=EDGE_LOOP('',(#160));
#171=EDGE_LOOP('',(#161));
#180=FACE_BOUND('',#170,.T.);
#181=FACE_BOUND('',#171,.T.);
#190=ADVANCED_FACE('',(#180,#181),#130,.T.);
`);
  const r = STEP.findWire(text);
  assert.equal(r.ok, false);
  assert.match(r.reason, /flat caps|not a wire/i);
});

test('STEP malformed and unsupported inputs fail cleanly without throwing', () => {
  // Missing DATA section
  const noData = STEP.findWire('ISO-10303-21;\nHEADER;\nENDSEC;\n');
  assert.equal(noData.ok, false);
  assert.match(noData.reason, /no DATA section/i);

  // Empty DATA section (no faces and no wire path)
  const emptyData = STEP.findWire(stepDoc(''));
  assert.equal(emptyData.ok, false);
  assert.match(emptyData.reason, /no solid faces and no wire path/i);

  // Curved spline path (degree 3) explains why it cannot be imported
  const curvedSpline = STEP.findWire(
    stepDoc(`
#10=CARTESIAN_POINT('',(0.,0.,0.));
#11=CARTESIAN_POINT('',(10.,20.,0.));
#12=CARTESIAN_POINT('',(30.,20.,0.));
#13=CARTESIAN_POINT('',(40.,0.,0.));
#20=VERTEX_POINT('',#10);
#21=VERTEX_POINT('',#13);
#30=B_SPLINE_CURVE_WITH_KNOTS('',3,(#10,#11,#12,#13),.UNSPECIFIED.,.F.,.F.,(4,4),(0.,1.),.UNSPECIFIED.);
#40=EDGE_CURVE('',#20,#21,#30,.T.);
`),
  );
  assert.equal(curvedSpline.ok, false);
  assert.match(curvedSpline.reason, /curved splines/i);

  // Solid with only planar faces (no cylinders)
  const boxFace = STEP.findWire(
    stepDoc(`
#10=CARTESIAN_POINT('',(0.,0.,0.));
#11=DIRECTION('',(0.,0.,1.));
#12=AXIS2_PLACEMENT_3D('',#10,#11,$);
#13=PLANE('',#12);
#14=ADVANCED_FACE('',(),#13,.T.);
`),
  );
  assert.equal(boxFace.ok, false);
  assert.match(boxFace.reason, /No round straight sections/i);
});

test('STEP parseArgs parses strings, escaped quotes, refs, enums, nulls, and typed numbers', () => {
  const parsed = STEP.parseArgs("('it''s',#42,.T.,$,*,1.5E-2,PARAMETER_VALUE(90.),(1,2))");
  assert.deepEqual(parsed, [
    "it's",
    { ref: 42 },
    '.T.',
    null,
    null,
    0.015,
    { type: 'PARAMETER_VALUE', args: [90] },
    [1, 2],
  ]);
});

test('STEP: a file cut off inside an argument list fails cleanly instead of running out of memory', () => {
  assert.deepEqual(STEP.parseArgs("('',(#3,#4"), STEP.parseArgs("('',(#3,#4))"));
  const r = STEP.findWire("ISO-10303-21;\nDATA;\n#2=ADVANCED_FACE('',(#3,#4");
  assert.equal(r.ok, false);
  assert.equal(typeof r.reason, 'string');
});

test('STEP parser caps deep nesting, cyclic TRIMMED_CURVE, and zero-length cylinders cleanly', () => {
  const deep = '('.repeat(80) + '1' + ')'.repeat(80);
  assert.throws(() => STEP.parseArgs(deep), /nesting is too deep/i);

  const cyclic = stepDoc(`
#10=CARTESIAN_POINT('',(0.,0.,0.));
#11=CARTESIAN_POINT('',(10.,0.,0.));
#20=VERTEX_POINT('',#10);
#21=VERTEX_POINT('',#11);
#30=TRIMMED_CURVE('',#31,(#10),(#11),.T.,.CARTESIAN.);
#31=TRIMMED_CURVE('',#30,(#10),(#11),.T.,.CARTESIAN.);
#40=EDGE_CURVE('',#20,#21,#30,.T.);
`);
  const rCycle = STEP.findWire(cyclic);
  assert.equal(rCycle.ok, false);

  const zeroCyl = stepDoc(`
#100=CARTESIAN_POINT('',(0.,0.,0.));
#110=DIRECTION('',(1.,0.,0.));
#112=DIRECTION('',(0.,0.,1.));
#120=AXIS2_PLACEMENT_3D('',#100,#110,#112);
#130=CYLINDRICAL_SURFACE('',#120,2.);
#140=CIRCLE('',#120,2.);
#150=VERTEX_POINT('',#100);
#160=EDGE_CURVE('',#150,#150,#140,.T.);
#170=ORIENTED_EDGE('',*,*,#160,.T.);
#180=EDGE_LOOP('',(#170));
#190=FACE_BOUND('',#180,.T.);
#200=ADVANCED_FACE('',(#190),#130,.T.);
`);
  const rZero = STEP.findWire(zeroCyl);
  assert.equal(rZero.ok, false);
});
