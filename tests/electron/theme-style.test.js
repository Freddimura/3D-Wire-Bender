/* global document, window, getComputedStyle */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdir, mkdtemp, readFile, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { _electron: electron } = require('playwright');

function launch(profile) {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  return electron.launch({
    executablePath: require('electron'),
    env,
    args: [
      join(__dirname, 'main.js'),
      `--user-data-dir=${profile}`,
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
    ],
    timeout: 30_000,
  });
}

async function seedDismissedTour(profile) {
  await mkdir(join(profile, 'data'), { recursive: true });
  await writeFile(
    join(profile, 'data', 'settings.json'),
    JSON.stringify({ 'wirecam.firstRunTour': 'dismissed' }),
  );
}

function rectsOverlap(a, b) {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

function rgbContrast(rgbFg, rgbBg) {
  const parse = (s) => s.match(/\d+/g).slice(0, 3).map(Number);
  const lum = (rgb) => {
    const [r, g, b] = parse(rgb).map((v) => {
      const c = v / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const l1 = lum(rgbFg);
  const l2 = lum(rgbBg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

test(
  'Visual Style Rules v1.1: Light/Dark tokens, 3D scene/wire colors, Design issues triangle/popover, layout clearances, persistence, and clean rendering',
  { timeout: 90_000 },
  async () => {
    const profile = await mkdtemp(join(tmpdir(), 'wire-bender-theme-'));
    let app;
    try {
      await seedDismissedTour(profile);
      app = await launch(profile);
      let page = await app.firstWindow({ timeout: 20_000 });
      page.setDefaultTimeout(15_000);
      await app.evaluate(({ BrowserWindow }) => {
        BrowserWindow.getAllWindows()[0].setSize(1440, 900);
      });

      const errors = [];
      const attachErrorListeners = (p) => {
        p.on('pageerror', (error) => errors.push(error.message));
        p.on('console', (message) => {
          if (message.type() === 'error') errors.push(message.text());
        });
      };
      attachErrorListeners(page);

      await page.waitForLoadState('load');
      await page.waitForFunction(() => Boolean(window.WB && window.WBProgram && window.WBControl));

      // 1. Fresh profile defaults to Light Mode (Warm Stone) with exact Style Rules v1.1 tokens & 3D colors
      const lightCheck = await page.evaluate(() => {
        const root = document.documentElement;
        const rs = getComputedStyle(root);
        const get = (k) => rs.getPropertyValue(k).trim().toUpperCase();
        const bs = getComputedStyle(document.body);
        const save = getComputedStyle(document.getElementById('bSave'));
        const pname = getComputedStyle(document.getElementById('pname'));
        const dropCard = getComputedStyle(document.querySelector('#fileDropOverlay .fdrop-card'));
        const tourCard = getComputedStyle(document.getElementById('firstRunTourCard'));
        const tourRing = getComputedStyle(document.getElementById('firstRunTourRing'));
        return {
          theme: root.dataset.theme,
          pressed: document.getElementById('bTheme').getAttribute('aria-pressed'),
          tokens: {
            bg: get('--bg'),
            ink: get('--ink'),
            muted: get('--muted'),
            rule: get('--rule'),
            accent: get('--accent'),
            danger: get('--danger'),
            viewportBg: get('--viewport-bg'),
            viewportGridMinor: get('--viewport-grid-minor'),
            viewportGridMajor: get('--viewport-grid-major'),
            wireDesign: get('--wire-design'),
            wireProgram: get('--wire-program'),
            collision: get('--collision'),
            warnBg: get('--warn-bg'),
            warnIcon: get('--warn-icon'),
            warnInk: get('--warn-ink'),
          },
          designScene: window.WB.sceneColors(),
          hasChecksTab: Boolean(document.querySelector('.dside [data-tab="check"]')),
          hasChecksPane: Boolean(document.getElementById('p-check')),
          dTabsHidden: Boolean(document.getElementById('dTabs').hidden),
          dWarnHidden: Boolean(document.getElementById('dWarn').hidden),
          bodyBg: bs.backgroundColor,
          bodyInk: bs.color,
          saveBtn: {
            bg: save.backgroundColor,
            color: save.color,
            borderRadius: save.borderRadius,
            borderTopStyle: save.borderTopStyle,
            borderTopColor: save.borderTopColor,
            borderTopWidth: parseFloat(save.borderTopWidth),
            boxShadow: save.boxShadow,
          },
          radii: {
            pname: pname.borderRadius,
            dropCard: dropCard.borderRadius,
            tourCard: tourCard.borderRadius,
            tourRing: tourRing.borderRadius,
          },
        };
      });

      assert.equal(lightCheck.theme, 'light');
      assert.equal(lightCheck.pressed, 'false');
      assert.deepEqual(lightCheck.tokens, {
        bg: '#EFE9DC',
        ink: '#000000',
        muted: '#524C42',
        rule: '#8A8172',
        accent: '#642B8F',
        danger: '#B42318',
        viewportBg: '#FAF4E1',
        viewportGridMinor: '#E6DEC8',
        viewportGridMajor: '#CFC5AC',
        wireDesign: '#383633',
        wireProgram: '#6B2FA0',
        collision: '#C92A2A',
        warnBg: '#D9A426',
        warnIcon: '#000000',
        warnInk: '#7A5600',
      });
      assert.deepEqual(lightCheck.designScene, {
        bg: '#FAF4E1',
        gridMinor: '#E6DEC8',
        gridMajor: '#CFC5AC',
        wire: '#383633',
        accent: '#642B8F',
      });
      assert.equal(lightCheck.hasChecksTab, false, 'Design right Inspector must not have a Checks tab');
      assert.equal(lightCheck.hasChecksPane, false, 'Design right Inspector must not have #p-check pane');
      assert.equal(lightCheck.dTabsHidden, true, 'redundant Design Inspector tab bar should stay hidden on Shape');
      assert.equal(lightCheck.dWarnHidden, true, 'warning triangle must stay hidden when Design issue count is 0');
      assert.equal(lightCheck.bodyBg, 'rgb(239, 233, 220)');
      assert.equal(lightCheck.bodyInk, 'rgb(0, 0, 0)');
      assert.equal(lightCheck.saveBtn.bg, 'rgba(0, 0, 0, 0)');
      assert.equal(lightCheck.saveBtn.color, 'rgb(0, 0, 0)');
      assert.equal(lightCheck.saveBtn.borderRadius, '0px');
      assert.equal(lightCheck.saveBtn.borderTopStyle, 'solid');
      assert.equal(lightCheck.saveBtn.borderTopColor, 'rgb(0, 0, 0)');
      assert.ok(
        lightCheck.saveBtn.borderTopWidth > 0 && lightCheck.saveBtn.borderTopWidth <= 1.5,
        `expected 1px hairline border (scaled by DPR), got ${lightCheck.saveBtn.borderTopWidth}`,
      );
      assert.equal(lightCheck.saveBtn.boxShadow, 'none');
      assert.deepEqual(lightCheck.radii, {
        pname: '0px',
        dropCard: '0px',
        tourCard: '0px',
        tourRing: '0px',
      });

      // Clicking ribbon Checks when 0 issues exist keeps the warning triangle hidden
      await page.locator('#rChk').click();
      assert.equal(
        await page.evaluate(() => document.getElementById('dWarn').hidden),
        true,
        'warning triangle must remain hidden after clicking Checks with 0 issues',
      );

      // 2. Resting vs hovered button applies 3px inward border (inset 2px box-shadow) with zero layout shift
      const saveBtn = page.locator('#bSave');
      await page.mouse.move(10, 10);
      const restBox = await saveBtn.boundingBox();
      const restShadow = await saveBtn.evaluate((el) => getComputedStyle(el).boxShadow);
      await saveBtn.hover();
      const hoverBox = await saveBtn.boundingBox();
      const hoverShadow = await saveBtn.evaluate((el) => getComputedStyle(el).boxShadow);
      await page.mouse.move(10, 10);
      assert.equal(restShadow, 'none');
      assert.match(hoverShadow, /inset/i, `expected inset hover border box-shadow, got: ${hoverShadow}`);
      assert.ok(
        Math.abs(restBox.width - hoverBox.width) < 0.1 && Math.abs(restBox.height - hoverBox.height) < 0.1,
        `button hover caused layout shift: rest=${JSON.stringify(restBox)} hover=${JSON.stringify(hoverBox)}`,
      );

      // 3. Single-row Design top header at 1440x900 (and 1280x800)
      for (const [w, h] of [
        [1440, 900],
        [1280, 800],
      ]) {
        await app.evaluate(
          ({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setSize(size[0], size[1]),
          [w, h],
        );
        await page.waitForFunction((expectedW) => window.innerWidth >= expectedW - 40, w);
        const headerRow = await page.evaluate(() => {
          const top = document.querySelector('header.top').getBoundingClientRect();
          const ids = ['[data-wsbtn="design"]', '#bSave', '#bTheme', '#bSet', '#bHelp'];
          const rects = ids.map((s) => {
            const r = document.querySelector(s).getBoundingClientRect();
            return { s, top: r.top, bottom: r.bottom, mid: (r.top + r.bottom) / 2, right: r.right };
          });
          return { headerHeight: top.height, viewportW: window.innerWidth, rects };
        });
        const baseMid = headerRow.rects[0].mid;
        for (const r of headerRow.rects) {
          assert.ok(
            Math.abs(r.mid - baseMid) <= 4,
            `at ${w}x${h}, ${r.s} wrapped onto another row (mid=${r.mid}, baseMid=${baseMid})`,
          );
          assert.ok(
            r.right <= headerRow.viewportW + 1,
            `at ${w}x${h}, ${r.s} overflowed viewport right (${r.right} > ${headerRow.viewportW})`,
          );
        }
        assert.ok(headerRow.headerHeight <= 62, `at ${w}x${h}, header too tall: ${headerRow.headerHeight}px`);
      }
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 900));
      await page.waitForFunction(() => window.innerWidth >= 1400);

      // 4. Design layout checks: no HUD/insbar overlap and Points helper text (#tabHint) is not clipped
      await page.locator('#ptab tr td.ix').nth(3).click();
      await page.locator('#vp .insbar').waitFor({ state: 'visible', timeout: 15_000 });
      const designLayout = await page.evaluate(() => {
        const insbar = document.querySelector('#vp .insbar');
        const hud = document.querySelector('#vp .hud');
        const fbb = document.getElementById('fbb');
        const tabHint = document.getElementById('tabHint');
        const pane = document.getElementById('p-shape');
        const dside = document.querySelector('.dside');
        const hudVisible = getComputedStyle(hud).display !== 'none';
        return {
          hudVisible,
          hudRect: hudVisible ? hud.getBoundingClientRect().toJSON() : null,
          insbarRect: insbar.getBoundingClientRect().toJSON(),
          fbbRect: fbb.getBoundingClientRect().toJSON(),
          tabHintText: tabHint.textContent.trim(),
          tabHintRect: tabHint.getBoundingClientRect().toJSON(),
          paneRect: pane.getBoundingClientRect().toJSON(),
          dsideRect: dside.getBoundingClientRect().toJSON(),
        };
      });
      if (designLayout.hudVisible) {
        assert.equal(
          rectsOverlap(designLayout.hudRect, designLayout.insbarRect),
          false,
          '.hud must not overlap visible .insbar',
        );
      }
      assert.ok(
        designLayout.insbarRect.bottom <= designLayout.fbbRect.top + 1,
        '.insbar must sit cleanly above the bottom bends bar (#fbb)',
      );
      assert.match(designLayout.tabHintText, /bend radius at that point\./);
      assert.ok(
        designLayout.tabHintRect.bottom <= designLayout.paneRect.bottom + 1 &&
          designLayout.tabHintRect.bottom <= designLayout.dsideRect.bottom + 1,
        `#tabHint is clipped at bottom of Design inspector: hint=${JSON.stringify(designLayout.tabHintRect)} pane=${JSON.stringify(designLayout.paneRect)}`,
      );

      // 4b. Design 3D warning triangle & issues popover lifecycle (trigger real geometry issues, then restore)
      const savedPts = await page.evaluate(() => window.WB.part().pts.map((p) => ({ ...p })));
      await page.evaluate(() => {
        window.WB.setPts([
          { x: 0, y: 0, z: 0, r: 6 },
          { x: 60, y: 0, z: 0, r: 3 },
          { x: 60, y: 9, z: 0, r: 6 },
          { x: 18, y: 12, z: 0, r: 6 },
          { x: 18, y: 75, z: 0, r: 6 },
        ]);
      });
      await page.locator('#dWarn').waitFor({ state: 'visible', timeout: 10_000 });
      await page.locator('#ptab tr td.ix').nth(2).click();
      await page.locator('#vp .insbar').waitFor({ state: 'visible', timeout: 10_000 });

      const warnTrigger = await page.evaluate(() => {
        const btn = document.getElementById('dWarnBtn');
        const cnt = document.getElementById('dWarnCnt');
        const pop = document.getElementById('dWarnPop');
        const rect = btn.getBoundingClientRect().toJSON();
        const insbar = document.querySelector('#vp .insbar').getBoundingClientRect().toJSON();
        const bs = getComputedStyle(btn);
        return {
          count: Number(cnt.textContent.trim()),
          popHidden: pop.hidden,
          ariaExpanded: btn.getAttribute('aria-expanded'),
          rect,
          insbar,
          radius: bs.borderRadius,
        };
      });
      assert.ok(warnTrigger.count >= 1, `expected >= 1 Design issue, got ${warnTrigger.count}`);
      assert.equal(warnTrigger.popHidden, true);
      assert.equal(warnTrigger.ariaExpanded, 'false');
      assert.equal(warnTrigger.radius, '0px');
      assert.ok(
        warnTrigger.rect.width >= 36 && warnTrigger.rect.height >= 36,
        `warning triangle hit target must be >= 36x36px, got ${warnTrigger.rect.width}x${warnTrigger.rect.height}`,
      );
      assert.equal(
        rectsOverlap(warnTrigger.rect, warnTrigger.insbar),
        false,
        'warning triangle must not overlap visible .insbar',
      );

      // Hover opens popover without pinning; moving away closes after hover delay
      await page.locator('#dWarnBtn').hover();
      await page.locator('#dWarnPop').waitFor({ state: 'visible', timeout: 5_000 });
      assert.equal(await page.locator('#dWarnBtn').getAttribute('aria-expanded'), 'false');
      await page.mouse.move(10, 10);
      await page.locator('#dWarnPop').waitFor({ state: 'hidden', timeout: 5_000 });

      // Click pins popover open; verify flat styling, readable issues, and zero overlap with .insbar
      await page.locator('#dWarnBtn').click();
      await page.locator('#dWarnPop').waitFor({ state: 'visible', timeout: 5_000 });
      const popInfo = await page.evaluate(() => {
        const btn = document.getElementById('dWarnBtn');
        const pop = document.getElementById('dWarnPop');
        const closeBtn = document.getElementById('dWarnClose');
        const ps = getComputedStyle(pop);
        const vp = document.getElementById('vp').getBoundingClientRect().toJSON();
        const popRect = pop.getBoundingClientRect().toJSON();
        const insbar = document.querySelector('#vp .insbar').getBoundingClientRect().toJSON();
        const items = [...document.querySelectorAll('#iss .ic')].map((el) => el.textContent.trim());
        return {
          ariaExpanded: btn.getAttribute('aria-expanded'),
          closeHidden: closeBtn.hidden,
          radius: ps.borderRadius,
          shadow: ps.boxShadow,
          vp,
          popRect,
          insbar,
          items,
        };
      });
      assert.equal(popInfo.ariaExpanded, 'true');
      assert.equal(popInfo.closeHidden, false);
      assert.equal(popInfo.radius, '0px');
      assert.equal(popInfo.shadow, 'none');
      assert.ok(popInfo.items.length >= 1, 'expected readable issue items inside popover');
      assert.ok(popInfo.popRect.top >= popInfo.vp.top - 1, 'popover clipped above Design viewport');
      assert.equal(
        rectsOverlap(popInfo.popRect, popInfo.insbar),
        false,
        'pinned issues popover must not overlap visible .insbar',
      );

      // Escape closes pinned popover
      await page.keyboard.press('Escape');
      await page.locator('#dWarnPop').waitFor({ state: 'hidden', timeout: 5_000 });
      assert.equal(await page.locator('#dWarnBtn').getAttribute('aria-expanded'), 'false');

      // Click pins again, outside click closes popover
      await page.locator('#dWarnBtn').click();
      await page.locator('#dWarnPop').waitFor({ state: 'visible', timeout: 5_000 });
      await page.locator('header.top').click({ position: { x: 40, y: 12 } });
      await page.locator('#dWarnPop').waitFor({ state: 'hidden', timeout: 5_000 });
      assert.equal(await page.locator('#dWarnBtn').getAttribute('aria-expanded'), 'false');

      // Restore original clean sample part -> triangle hides again
      await page.evaluate((pts) => window.WB.setPts(pts), savedPts);
      await page.locator('#dWarn').waitFor({ state: 'hidden', timeout: 10_000 });
      await page.locator('#ptab tr td.ix').nth(3).click();

      // 5. Visit Program in Light mode: verify v1.1 Program 3D colors (purple wire) & (i) button clearance
      await page.locator('[data-wsbtn="program"]').click();
      await page.waitForFunction(() => document.body.classList.contains('ws-program') && Boolean(window.WBProgram?.plan()));
      const progLight = await page.evaluate(() => {
        const infoBtn = document.querySelector('#sline .slb').getBoundingClientRect().toJSON();
        const pside = document.querySelector('.pside').getBoundingClientRect().toJSON();
        const pane = document.getElementById('pp-plan').getBoundingClientRect().toJSON();
        const rows = [...document.querySelectorAll('#pTab .brow')]
          .map((el) => {
            const r = el.getBoundingClientRect();
            const top = Math.max(r.top, pane.top);
            const bottom = Math.min(r.bottom, pane.bottom);
            if (bottom <= top) return null;
            return { x: r.left, y: top, width: r.width, height: bottom - top };
          })
          .filter(Boolean);
        return { infoBtn, pside, rows, scene: window.WBProgram.sceneColors() };
      });
      assert.deepEqual(progLight.scene, {
        bg: '#FAF4E1',
        gridMinor: '#E6DEC8',
        gridMajor: '#CFC5AC',
        wire: '#6B2FA0',
        collision: '#C92A2A',
      });
      assert.ok(progLight.rows.length > 0, 'expected visible Program bend rows');
      assert.ok(
        progLight.pside.bottom <= progLight.infoBtn.y + 1,
        `Program sidebar (${progLight.pside.bottom}) must end above (i) button (${progLight.infoBtn.y})`,
      );
      assert.equal(
        rectsOverlap(progLight.infoBtn, progLight.pside),
        false,
        '(i) button must not overlap the Program right sidebar',
      );
      for (const row of progLight.rows) {
        assert.equal(
          rectsOverlap(progLight.infoBtn, row),
          false,
          '(i) button must not overlap any visible Program bend row',
        );
      }

      // 6. Visit Control in Light mode cleanly
      await page.locator('[data-wsbtn="control"]').click();
      await page.waitForFunction(() => document.body.classList.contains('ws-control'));
      await page.locator('[data-wsbtn="design"]').click();
      await page.waitForFunction(
        () => !document.body.classList.contains('ws-program') && !document.body.classList.contains('ws-control'),
      );

      // 7. Toggle to Dark Mode (Exact Inversion) via #bTheme and verify v1.1 tokens, 3D colors & #pDel contrast
      await page.locator('#bTheme').click();
      await page.waitForFunction(
        () =>
          document.documentElement.dataset.theme === 'dark' &&
          !document.getElementById('pDel').disabled &&
          getComputedStyle(document.getElementById('pDel')).color === 'rgb(240, 113, 103)',
      );
      const darkCheck = await page.evaluate(() => {
        const root = document.documentElement;
        const rs = getComputedStyle(root);
        const get = (k) => rs.getPropertyValue(k).trim().toUpperCase();
        const bs = getComputedStyle(document.body);
        const pDel = getComputedStyle(document.getElementById('pDel'));
        const stored = JSON.parse(window.localStorage.getItem('wirecam.app') || '{}');
        return {
          theme: root.dataset.theme,
          pressed: document.getElementById('bTheme').getAttribute('aria-pressed'),
          storedTheme: stored.theme,
          tokens: {
            bg: get('--bg'),
            ink: get('--ink'),
            muted: get('--muted'),
            rule: get('--rule'),
            accent: get('--accent'),
            danger: get('--danger'),
            viewportBg: get('--viewport-bg'),
            viewportGridMinor: get('--viewport-grid-minor'),
            viewportGridMajor: get('--viewport-grid-major'),
            wireDesign: get('--wire-design'),
            wireProgram: get('--wire-program'),
            collision: get('--collision'),
            warnBg: get('--warn-bg'),
            warnIcon: get('--warn-icon'),
            warnInk: get('--warn-ink'),
          },
          designScene: window.WB.sceneColors(),
          bodyBg: bs.backgroundColor,
          bodyInk: bs.color,
          pDelColor: pDel.color,
        };
      });

      assert.equal(darkCheck.theme, 'dark');
      assert.equal(darkCheck.pressed, 'true');
      assert.equal(darkCheck.storedTheme, 'dark');
      assert.deepEqual(darkCheck.tokens, {
        bg: '#000000',
        ink: '#EFE9DC',
        muted: '#A8A091',
        rule: '#5E584E',
        accent: '#B68AD9',
        danger: '#F07167',
        viewportBg: '#222222',
        viewportGridMinor: '#303030',
        viewportGridMajor: '#424242',
        wireDesign: '#F2EBDC',
        wireProgram: '#C28FF0',
        collision: '#FF5C5C',
        warnBg: '#E2B23B',
        warnIcon: '#000000',
        warnInk: '#E2B23B',
      });
      assert.deepEqual(darkCheck.designScene, {
        bg: '#222222',
        gridMinor: '#303030',
        gridMajor: '#424242',
        wire: '#F2EBDC',
        accent: '#B68AD9',
      });
      assert.equal(darkCheck.bodyBg, 'rgb(0, 0, 0)');
      assert.equal(darkCheck.bodyInk, 'rgb(239, 233, 220)');
      const delContrast = rgbContrast(darkCheck.pDelColor, darkCheck.bodyBg);
      assert.ok(
        delContrast >= 4.5,
        `expected dark-mode Delete selected contrast >= 4.5:1, got ${delContrast.toFixed(2)}:1 (${darkCheck.pDelColor} on ${darkCheck.bodyBg})`,
      );

      // 8. Visit Program and Control in Dark mode and verify Dark Program 3D purple wire & dark canvas
      await page.locator('[data-wsbtn="program"]').click();
      await page.waitForFunction(() => document.body.classList.contains('ws-program'));
      const progDarkScene = await page.evaluate(() => window.WBProgram.sceneColors());
      assert.deepEqual(progDarkScene, {
        bg: '#222222',
        gridMinor: '#303030',
        gridMajor: '#424242',
        wire: '#C28FF0',
        collision: '#FF5C5C',
      });
      await page.locator('[data-wsbtn="control"]').click();
      await page.waitForFunction(() => document.body.classList.contains('ws-control'));

      // 9. Persist across restart and toggle back to Light
      await app.close();
      app = null;

      const disk = JSON.parse(await readFile(join(profile, 'data', 'settings.json'), 'utf8'));
      assert.equal(JSON.parse(disk['wirecam.app']).theme, 'dark');

      app = await launch(profile);
      page = await app.firstWindow({ timeout: 20_000 });
      page.setDefaultTimeout(15_000);
      attachErrorListeners(page);
      await page.waitForLoadState('load');
      await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark');

      assert.equal(await page.locator('#bTheme').getAttribute('aria-pressed'), 'true');
      await page.locator('#bTheme').click();
      await page.waitForFunction(() => document.documentElement.dataset.theme === 'light');
      assert.equal(await page.locator('#bTheme').getAttribute('aria-pressed'), 'false');

      assert.deepEqual(errors, [], 'renderer errors during theme switching');
    } finally {
      await app?.close();
      await rm(profile, { recursive: true, force: true, maxRetries: 5 });
    }
  },
);
