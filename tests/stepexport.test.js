/* Tests for app/stepexport.js: the STEP solid reads back as the same wire (stepwire.js) and as a valid closed
   solid with the right volume (OpenCascade, the same reader the app uses for machine STEP files). */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const X = require('../app/stepexport.js');
const W = require('../app/stepwire.js');
const { loadExamples } = require('./helpers.js');
const occtimportjs = require(path.join(__dirname, '..', 'app', 'occt-import-js.js'));

const asPart = (name, p, r = 4, wireD = 2) => ({
  name,
  wireD,
  pts: p.map(([x, y, z]) => ({ x, y, z, r })),
});

let occtP = null;
async function occtVolume(text) {
  occtP = occtP || occtimportjs();
  const occt = await occtP;
  const res = occt.ReadStepFile(new TextEncoder().encode(text), {
    linearUnit: 'millimeter',
    linearDeflectionType: 'absolute_value',
    linearDeflection: 0.005,
    angularDeflection: 0.05,
  });
  assert.ok(res.success, 'OpenCascade reads the file');
  let vol = 0;
  for (const m of res.meshes) {
    const P = m.attributes.position.array,
      I = m.index.array;
    for (let t = 0; t < I.length; t += 3) {
      const a = I[t] * 3,
        b = I[t + 1] * 3,
        c = I[t + 2] * 3;
      vol +=
        (P[a] * (P[b + 1] * P[c + 2] - P[b + 2] * P[c + 1]) -
          P[a + 1] * (P[b] * P[c + 2] - P[b + 2] * P[c]) +
          P[a + 2] * (P[b] * P[c + 1] - P[b + 1] * P[c])) /
        6;
    }
  }
  return { meshes: res.meshes.length, vol };
}

function assertReadsBack(part, out) {
  const w = W.findWire(out.text);
  assert.ok(w.ok, w.reason);
  assert.equal(w.wireD, part.wireD);
  assert.equal(w.pts.length, part.pts.length);
  w.pts.forEach((p, i) => {
    const q = part.pts[i];
    assert.ok(Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z) < 1e-3, `point ${i + 1} moved`);
    if (i > 0 && i < part.pts.length - 1)
      assert.ok(Math.abs(p.r - q.r) < 1e-3, `radius ${i + 1} changed`);
  });
}

test('every example exports as a closed solid that reads back as the same wire', async () => {
  for (const ex of Object.values(loadExamples())) {
    const part = asPart(ex.n, ex.p);
    const out = X.toStep(part, { date: new Date('2026-12-11T10:00:00Z') });
    assert.ok(out.ok, `${ex.n}: ${out.reason}`);
    assert.match(out.text, /^ISO-10303-21;\nHEADER;/);
    assert.match(out.text, /END-ISO-10303-21;\n$/);
    assertReadsBack(part, out);
    const o = await occtVolume(out.text);
    assert.equal(o.meshes, 1, `${ex.n}: one body`);
    // a positive volume also means every face points outwards
    assert.ok(
      Math.abs(o.vol / out.volume - 1) < 0.002,
      `${ex.n}: volume ${o.vol} vs ${out.volume}`,
    );
  }
});

test('bends back to back, a straight through a point, and a 3D path', async () => {
  // two bends whose tangent points meet (no straight between them): 10 = 4·tan(45°) + 6·tan(45°)
  const p1 = {
    name: 'tight',
    wireD: 1.5,
    pts: [
      { x: 0, y: 0, z: 0, r: 0 },
      { x: 20, y: 0, z: 0, r: 4 },
      { x: 20, y: 10, z: 0, r: 6 },
      { x: 0, y: 10, z: 0, r: 0 },
    ],
  };
  const o1 = X.toStep(p1);
  assert.ok(o1.ok, o1.reason);
  assert.equal(X.sections(p1).sec.filter((s) => s.kind === 'line').length, 2);
  // (stepwire.js does not chain two bends with no straight between them yet, so only OpenCascade checks this one)
  assert.ok(Math.abs((await occtVolume(o1.text)).vol / o1.volume - 1) < 0.002);

  // a point on a straight line adds no face
  const p2 = asPart('inline', [
    [0, 0, 0],
    [10, 0, 0],
    [30, 0, 0],
    [30, 20, 5],
  ]);
  const s2 = X.sections(p2);
  assert.ok(s2.ok);
  assert.deepEqual(
    s2.sec.map((s) => s.kind),
    ['line', 'arc', 'line'],
  );

  // a helix-like 3D path with five bends in different planes
  const p3 = asPart(
    '3d',
    [
      [0, 0, 0],
      [30, 0, 0],
      [30, 25, 0],
      [30, 25, 20],
      [5, 25, 20],
      [5, 0, 30],
      [5, 0, 60],
    ],
    5,
    3,
  );
  const o3 = X.toStep(p3);
  assert.ok(o3.ok, o3.reason);
  assertReadsBack(p3, o3);
  assert.ok(Math.abs((await occtVolume(o3.text)).vol / o3.volume - 1) < 0.002);
});

test('parts that cannot be a solid are refused with a reason', () => {
  assert.match(X.toStep(asPart('one', [[0, 0, 0]])).reason, /two points/);
  assert.match(
    X.toStep(
      asPart(
        'sharp',
        [
          [0, 0, 0],
          [10, 0, 0],
          [10, 10, 0],
        ],
        0,
      ),
    ).reason,
    /radius of 0 mm/,
  );
  assert.match(
    X.toStep(
      asPart(
        'thin',
        [
          [0, 0, 0],
          [10, 0, 0],
          [10, 10, 0],
        ],
        1,
        2,
      ),
    ).reason,
    /more than half the wire diameter/,
  );
  assert.match(
    X.toStep(
      asPart(
        'overlap',
        [
          [0, 0, 0],
          [10, 0, 0],
          [10, 3, 0],
          [0, 3, 0],
        ],
        4,
      ),
    ).reason,
    /overlap/,
  );
  assert.match(
    X.toStep(
      asPart('back', [
        [0, 0, 0],
        [10, 0, 0],
        [0, 0, 0],
      ]),
    ).reason,
    /straight back/,
  );
  assert.match(
    X.toStep({
      name: 'no d',
      wireD: 0,
      pts: [
        { x: 0, y: 0, z: 0 },
        { x: 1, y: 0, z: 0 },
      ],
    }).reason,
    /diameter/,
  );
});

test('names with quotes and non-ASCII letters stay valid STEP strings', () => {
  const out = X.toStep(
    asPart("Bügel 'A'", [
      [0, 0, 0],
      [10, 0, 0],
    ]),
  );
  assert.ok(out.ok);
  assert.match(out.text, /PRODUCT\('B_gel ''A''','B_gel ''A'''/);
  // eslint-disable-next-line no-control-regex -- the range is the test: tab, line feed and printable ASCII
  assert.ok(!/[^\x09\x0a\x20-\x7e]/.test(out.text), 'plain ASCII only');
});
