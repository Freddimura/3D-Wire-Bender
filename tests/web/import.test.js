/* The SVG import needs a real DOMParser, so it is tested in the browser; and two texts that only the page has. */
/* global window, document, getComputedStyle */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { open, skipTour, englishIn } = require('./helpers');

const svg = (body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="200mm" viewBox="0 0 200 200">${body}</svg>`;

test('SVG: rounded rectangles keep their corners, and what is left out is said', async () => {
  const { page, errors, url, close } = await open();
  try {
    await page.goto(url);
    await skipTour(page);
    const read = (body) => page.evaluate((text) => window.WBImp.svg(text), svg(body));
    const round = await read('<rect x="10" y="10" width="80" height="50" rx="8"/>');
    assert.equal(round.ok, true, round.reason);
    assert.equal(round.bends, 4);
    assert.deepEqual(round.radii, [8]);
    assert.deepEqual(
      round.pts.slice(1, 5).map((p) => [p.x, p.y]),
      [
        [90, -10],
        [90, -60],
        [10, -60],
        [10, -10],
      ],
    );
    /* a radius larger than half the side is half the side */
    assert.deepEqual((await read('<rect width="80" height="40" ry="30" rx="30"/>')).radii, [20]);
    const sharp = await read('<rect x="10" y="10" width="80" height="50"/>');
    assert.equal(sharp.bends, 3);

    const mixed = await read(
      '<defs><circle id="c" r="3"/></defs><path d="M0 0 L50 0 L50 40"/><circle r="5"/><ellipse rx="4" ry="2"/><use href="#c"/>',
    );
    assert.equal(mixed.ok, true);
    assert.ok(mixed.notes.includes('2 circles or ellipses skipped: a wire needs two ends.'));
    assert.ok(
      mixed.notes.includes('1 linked clone skipped. Unlink them in the drawing program first.'),
    );
    for (const note of mixed.notes)
      assert.ok(await page.evaluate((text) => window.WBTextDEDesign.translate(text), note), note);
    assert.deepEqual(errors, []);
  } finally {
    await close();
  }
});

test('the queue shows its rods right after the start, and the empty program list speaks German', async () => {
  const { page, errors, url, close } = await open();
  try {
    await page.goto(url);
    await skipTour(page);
    await page.evaluate(() => {
      const item = {
        id: 1,
        qty: 3,
        name: 'a.nc',
        part: 'Clip',
        gcode: 'G21\nG90\nG1 X200 F1000\n',
        meta: { part: 'Clip', material: 'Mild steel', wireD: 2, U: 200 },
      };
      localStorage.setItem('wirecam.queue', JSON.stringify([item]));
      localStorage.setItem('wirecam.app', JSON.stringify({ lang: 'de' }));
    });
    await page.reload();
    await page.locator('[data-wsbtn="control"]').click();
    await page.waitForFunction(() =>
      /Stange/.test(document.querySelector('#qRodNow')?.textContent || ''),
    );
    await page.locator('#qNest').click();
    await page.waitForFunction(() =>
      /Stange 1:/.test(document.querySelector('#qNestR ol')?.textContent || ''),
    );
    assert.doesNotMatch(await page.locator('#cQueue').textContent(), /Each item runs/);
    assert.match(
      await page.evaluate(
        () => getComputedStyle(document.querySelector('#plist'), '::after').content,
      ),
      /Noch kein G-Code/,
    );
    assert.deepEqual(errors, []);
  } finally {
    await close();
  }
});

test('a STEP file: the window speaks German, and a wide curve keeps its radius', async () => {
  const { context, page, errors, url, close } = await open();
  try {
    await context.addInitScript(() =>
      window.localStorage.setItem('wirecam.app', JSON.stringify({ lang: 'de' })),
    );
    await page.goto(url);
    await skipTour(page);
    /* a corner of R 3, then a half circle of R 30 as two bends that touch */
    const file = await page.evaluate(() => {
      const pts = [
        [0, 0, 0],
        [40, 0, 3],
        [40, 90, 30],
        [-20, 90, 30],
        [-20, 40, 0],
      ].map(([x, y, r]) => ({ x, y, z: 0, r }));
      return window.WBStepOut.toStep({ name: 'Haken', wireD: 2, pts }).text;
    });
    const choose = (name, text) =>
      page
        .locator('#imp')
        .setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(text) });
    await choose('Haken.step', file);
    await page.locator('#stepRad').waitFor();
    assert.deepEqual(await englishIn(page, '#modal'), []);
    assert.match(
      await page.locator('#mbody').textContent(),
      /Bögen über R 6 behalten ihren Radius/,
    );
    assert.equal(await page.locator('#stepRad').isChecked(), true);
    await page.locator('[data-stepimp]').click();
    assert.deepEqual(
      await page.evaluate(() => window.WB.part().pts.map((p) => p.r)),
      [2.5, 2.5, 30, 30, 2.5],
    );
    await page.waitForFunction(() =>
      /„Haken“ importiert: 3 Biegungen/.test(document.body.textContent),
    );

    /* a closed path without a solid opens as far as this wire needs */
    const corners = ['0.,0.', '60.,0.', '60.,40.', '0.,40.', '0.,0.'];
    await choose(
      'Rahmen.step',
      `ISO-10303-21;\nDATA;\n#1=(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT(.MILLI.,.METRE.));
${corners.map((xy, i) => `#${i + 2}=CARTESIAN_POINT('',(${xy},0.));`).join('\n')}
#9=POLYLINE('',(#2,#3,#4,#5,#6));\nENDSEC;`,
    );
    await page.locator('[data-stepimp]').waitFor();
    assert.deepEqual(await englishIn(page, '#modal'), []);
    assert.match(await page.locator('#mbody').textContent(), /endet 3 mm vorher/);
    await page.locator('[data-stepimp]').click();
    assert.deepEqual(await page.evaluate(() => window.WB.part().pts.map((p) => [p.x, p.y, p.r])), [
      [0, 0, 2.5],
      [60, 0, 2.5],
      [60, 40, 2.5],
      [0, 40, 2.5],
      [0, 3, 2.5],
    ]);

    /* a file without a wire says why, in German too */
    await choose('Platte.step', file.replace(/=PLANE\(/g, '=CONICAL_SURFACE('));
    await page.locator('#mbody p').first().waitFor();
    assert.deepEqual(await englishIn(page, '#modal'), []);
    assert.match(await page.locator('#mbody').textContent(), /2 kegelige Flächen/);
    assert.deepEqual(errors, []);
  } finally {
    await close();
  }
});
