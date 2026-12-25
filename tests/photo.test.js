/* Tests for app/program-photo.js (homography, angle measurement, and dialog lifecycle resilience). */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const WBProgramPhoto = require('../app/program-photo.js');

const { homography, hApply, sheetHomography, measureAngle } = WBProgramPhoto;

/* ---------- pure perspective / angle math ---------- */

test('sheetHomography and measureAngle recover a true 90° bend under strong perspective skew', () => {
  // Project a 297x210 A4 sheet through a synthetic camera projection so its pixel angles are skewed.
  const project = ([u, v]) => {
    const x = 100 + 2.2 * u + 0.35 * v;
    const y = 80 + 0.15 * u + 1.8 * v;
    const w = 1 + 0.0012 * u + 0.0018 * v;
    return [x / w, y / w];
  };
  const corners = [project([0, 0]), project([297, 0]), project([297, 210]), project([0, 210])];
  const H = sheetHomography(corners, 297, 210);
  assert.ok(H, 'valid quad should produce a homography matrix');

  // Verify corners map back to exact sheet coordinates
  const mappedCorners = corners.map((c) => hApply(H, c));
  const expected = [
    [0, 0],
    [297, 0],
    [297, 210],
    [0, 210],
  ];
  for (let i = 0; i < 4; i++) {
    assert.ok(
      Math.hypot(mappedCorners[i][0] - expected[i][0], mappedCorners[i][1] - expected[i][1]) < 1e-6,
    );
  }

  // A 90° wire bend on the sheet: leg (60,100)->(150,100)->(150,180)
  const bend90 = measureAngle(H, [project([60, 100]), project([150, 100]), project([150, 180])]);
  assert.ok(Math.abs(bend90 - 90) < 1e-4, `expected 90°, got ${bend90}`);

  // A 45° wire bend (inner angle 135°): (50,50)->(120,50)->(170,100)
  const bend45 = measureAngle(H, [project([50, 50]), project([120, 50]), project([170, 100])]);
  assert.ok(Math.abs(bend45 - 45) < 1e-4, `expected 45°, got ${bend45}`);

  // A straight wire (0° bend, inner angle 180°)
  const bend0 = measureAngle(H, [project([20, 40]), project([100, 40]), project([200, 40])]);
  assert.ok(Math.abs(bend0) < 1e-4, `expected 0°, got ${bend0}`);
});

test('homography, hApply, and measureAngle return null cleanly on degenerate inputs', () => {
  // All four corners collinear
  assert.equal(
    sheetHomography(
      [
        [0, 0],
        [100, 0],
        [200, 0],
        [300, 0],
      ],
      297,
      210,
    ),
    null,
  );
  // Three corners collinear
  assert.equal(
    sheetHomography(
      [
        [0, 0],
        [100, 0],
        [200, 0],
        [100, 100],
      ],
      297,
      210,
    ),
    null,
  );
  // Duplicate corner
  assert.equal(
    sheetHomography(
      [
        [0, 0],
        [297, 0],
        [297, 0],
        [0, 210],
      ],
      297,
      210,
    ),
    null,
  );
  // Wrong arity / non-finite values
  assert.equal(homography([[0, 0]], [[0, 0]]), null);
  assert.equal(
    sheetHomography(
      [
        [NaN, 0],
        [297, 0],
        [297, 210],
        [0, 210],
      ],
      297,
      210,
    ),
    null,
  );

  assert.equal(hApply(null, [10, 20]), null);
  assert.equal(
    measureAngle(null, [
      [0, 0],
      [10, 0],
      [10, 10],
    ]),
    null,
  );

  // Coincident bend clicks must not produce NaN
  const H = sheetHomography(
    [
      [0, 0],
      [297, 0],
      [297, 210],
      [0, 210],
    ],
    297,
    210,
  );
  assert.equal(
    measureAngle(H, [
      [50, 50],
      [50, 50],
      [100, 50],
    ]),
    null,
  );
});

/* ---------- minimal DOM harness for dialog lifecycle & resilience tests ---------- */

function createPhotoHarness(t, bendGroups = [{ dn: 1, pt: 1, theta: 90 }]) {
  const elements = new Map();
  const docListeners = new Map();
  const createdUrls = [];
  const revokedUrls = [];
  const pendingImages = [];
  const toasts = [];
  const savedAngles = [];
  let renderMeasureCalls = 0;

  const makeEl = (id, extras = {}) => {
    const listeners = new Map();
    const el = {
      id,
      hidden: false,
      disabled: false,
      checked: false,
      value: '',
      textContent: '',
      className: '',
      isConnected: true,
      attributes: {},
      files: [],
      clicks: 0,
      setAttribute(k, v) {
        this.attributes[k] = v;
      },
      focus() {
        fakeDoc.activeElement = this;
      },
      click() {
        this.clicks++;
        if (this.onclick) this.onclick({ target: this });
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      dispatch(type, event = {}) {
        for (const fn of listeners.get(type) || []) fn(event);
      },
      getBoundingClientRect() {
        return { left: 0, top: 0, width: 400, height: 300 };
      },
      getContext() {
        return {
          setTransform() {},
          clearRect() {},
          drawImage() {},
          beginPath() {},
          arc() {},
          fill() {},
          stroke() {},
          moveTo() {},
          lineTo() {},
          closePath() {},
        };
      },
      ...extras,
    };
    elements.set(id, el);
    return el;
  };

  const triggerBtn = makeEl('mPhoto');
  /* the user types inside angles in the table: the photo must leave that switch alone */
  makeEl('mInside', { checked: true });
  makeEl('mMsg');

  const fakeDoc = {
    activeElement: triggerBtn,
    body: {
      appendChild(ov) {
        elements.set(ov.id, ov);
        makeEl('phClose');
        makeEl('phFile');
        makeEl('phStep');
        makeEl('phCv');
        makeEl('phC');
        makeEl('phSheet', { value: '297x210' });
        makeEl('phW', { value: '297' });
        makeEl('phH', { value: '210' });
        makeEl('phUndo');
        makeEl('phSkip');
        makeEl('phDone', { disabled: true });
      },
    },
    createElement() {
      return {
        id: '',
        className: '',
        hidden: false,
        innerHTML: '',
        attributes: {},
        setAttribute(k, v) {
          this.attributes[k] = v;
        },
      };
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    dispatchKey(key) {
      const ev = {
        key,
        prevented: false,
        stopped: false,
        preventDefault() {
          this.prevented = true;
        },
        stopPropagation() {
          this.stopped = true;
        },
      };
      for (const fn of docListeners.get('keydown') || []) fn(ev);
      return ev;
    },
  };

  const origDoc = globalThis.document;
  const origWin = globalThis.window;
  const origImg = globalThis.Image;
  const origCreateUrl = URL.createObjectURL;
  const origRevokeUrl = URL.revokeObjectURL;

  globalThis.document = fakeDoc;
  globalThis.window = { devicePixelRatio: 1 };
  globalThis.Image = class FakeImage {
    constructor() {
      this.width = 400;
      this.height = 300;
      pendingImages.push(this);
    }
  };
  URL.createObjectURL = () => {
    const url = `blob:photo-${createdUrls.length + 1}`;
    createdUrls.push(url);
    return url;
  };
  URL.revokeObjectURL = (url) => {
    revokedUrls.push(url);
  };

  t.after(() => {
    // Ensure any open dialog timers are cancelled before tearing down globals
    const closeBtn = elements.get('phClose');
    if (closeBtn && elements.get('phOv') && !elements.get('phOv').hidden) closeBtn.click();
    globalThis.document = origDoc;
    globalThis.window = origWin;
    globalThis.Image = origImg;
    URL.createObjectURL = origCreateUrl;
    URL.revokeObjectURL = origRevokeUrl;
  });

  const $ = (sel) => elements.get(sel.replace(/^#/, '')) || null;
  const phOpen = WBProgramPhoto({
    $,
    esc: (s) => s,
    fx: (v, d = 1) => Number(v).toFixed(d),
    toast: (msg) => toasts.push(msg),
    getBendGroups: () => bendGroups,
    saveAngle: (pt, ang) => savedAngles.push([pt, ang]),
    renderMeasure: () => {
      renderMeasureCalls++;
    },
  });

  const pickFile = (name = 'part.jpg') => {
    const inp = $('#phFile');
    inp.value = `C:\\fakepath\\${name}`;
    inp.files = [{ name }];
    inp.onchange({ target: inp });
    return pendingImages[pendingImages.length - 1];
  };

  const clickCanvas = (x, y) => {
    $('#phCv').dispatch('pointerdown', { clientX: x, clientY: y });
  };

  return {
    $,
    fakeDoc,
    triggerBtn,
    phOpen,
    pickFile,
    clickCanvas,
    createdUrls,
    revokedUrls,
    toasts,
    savedAngles,
    getRenderMeasureCalls: () => renderMeasureCalls,
  };
}

test('photo dialog handles degenerate collinear corners gracefully and recovers via Undo', (t) => {
  const h = createPhotoHarness(t);
  h.phOpen();
  const img = h.pickFile('sheet.jpg');
  img.onload();

  // Click four collinear corners on y=50
  h.clickCanvas(20, 50);
  h.clickCanvas(120, 50);
  h.clickCanvas(220, 50);
  h.clickCanvas(320, 50);

  assert.match(h.$('#phStep').textContent, /Could not correct perspective/i);
  assert.ok(h.toasts.some((m) => /Could not correct perspective/i.test(m)));

  // Subsequent clicks must not crash in phAngle()
  assert.doesNotThrow(() => {
    h.clickCanvas(100, 100);
    h.clickCanvas(150, 100);
    h.clickCanvas(150, 200);
  });
  assert.equal(h.$('#phDone').disabled, true);

  // Undo the bad 4th corner and place valid non-collinear corners (297x210 scaled 1:1)
  h.$('#phUndo').click();
  h.$('#phUndo').click();
  h.$('#phUndo').click();
  h.$('#phUndo').click();
  h.clickCanvas(0, 0);
  h.clickCanvas(297, 0);
  h.clickCanvas(297, 210);
  h.clickCanvas(0, 210);

  // Coincident bend clicks show a friendly error instead of saving NaN
  h.clickCanvas(50, 50);
  h.clickCanvas(50, 50);
  h.clickCanvas(150, 150);
  assert.match(h.$('#phStep').textContent, /Could not measure that bend/i);
  assert.equal(h.$('#phDone').disabled, true);

  // Measure a 90° bend
  h.clickCanvas(50, 50);
  h.clickCanvas(150, 50);
  h.clickCanvas(150, 150);
  assert.equal(h.$('#phDone').disabled, false);

  h.$('#phDone').click();
  assert.deepEqual(h.savedAngles, [['1', 90]]);
  assert.equal(h.$('#mInside').checked, true, 'the inside-angle switch stays as the user set it');
  assert.equal(h.getRenderMeasureCalls(), 1);
  assert.equal(h.$('#phOv').hidden, true);
  assert.deepEqual(h.revokedUrls, ['blob:photo-1']);
});

test('photo dialog ignores a stale first image load after replacing it with a second photo', (t) => {
  const h = createPhotoHarness(t);
  h.phOpen();

  const img1 = h.pickFile('first.jpg');
  const img2 = h.pickFile('second.jpg');
  img2.onload();

  // Place two corners on the second photo, then let stale img1 fire onload late
  h.clickCanvas(0, 0);
  h.clickCanvas(297, 0);
  assert.match(h.$('#phStep').textContent, /\(3 of 4\)/);

  assert.doesNotThrow(() => img1.onload());
  // Progress on the second photo must not be reset by stale img1
  assert.match(h.$('#phStep').textContent, /\(3 of 4\)/);
});

test('photo dialog guards late image load after close, revokes replaced URLs, and resets #phFile', (t) => {
  const h = createPhotoHarness(t);
  h.phOpen();

  // Pick first image, verify #phFile value resets immediately so re-picking the same file works
  const img1 = h.pickFile('same.jpg');
  assert.equal(h.$('#phFile').value, '');
  assert.deepEqual(h.createdUrls, ['blob:photo-1']);

  // Pick second image before the first finishes loading -> first URL is revoked
  const img2 = h.pickFile('same.jpg');
  assert.equal(h.$('#phFile').value, '');
  assert.deepEqual(h.createdUrls, ['blob:photo-1', 'blob:photo-2']);
  assert.deepEqual(h.revokedUrls, ['blob:photo-1']);

  // Close the dialog before either image finishes loading -> second URL is revoked
  h.$('#phClose').click();
  assert.equal(h.$('#phOv').hidden, true);
  assert.deepEqual(h.revokedUrls, ['blob:photo-1', 'blob:photo-2']);

  // Late onload / onerror callbacks must not throw on cleared PH state
  assert.doesNotThrow(() => img1.onload());
  assert.doesNotThrow(() => img2.onload());
  assert.doesNotThrow(() => img2.onerror());
});

test('photo dialog closes on Escape and restores focus to the opener', (t) => {
  const h = createPhotoHarness(t);
  h.triggerBtn.focus();
  assert.equal(h.fakeDoc.activeElement, h.triggerBtn);

  h.phOpen();
  assert.equal(h.$('#phOv').hidden, false);
  assert.equal(h.fakeDoc.activeElement, h.$('#phClose'));

  h.pickFile('angle.jpg');
  const ev = h.fakeDoc.dispatchKey('Escape');
  assert.equal(ev.prevented, true);
  assert.equal(ev.stopped, true);
  assert.equal(h.$('#phOv').hidden, true);
  assert.equal(h.fakeDoc.activeElement, h.triggerBtn);
  assert.deepEqual(h.revokedUrls, ['blob:photo-1']);
});
