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
  'Visual Style Rules v1.0: Light/Dark tokens, square geometry, outlined buttons, layout clearances, persistence, and clean rendering',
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

      // 1. Fresh profile defaults to Light Mode (Warm Stone) with exact Style Rules v1.0 tokens
      const lightCheck = await page.evaluate(() => {
        const root = document.documentElement;
        const rs = getComputedStyle(root);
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
            bg: rs.getPropertyValue('--bg').trim().toUpperCase(),
            ink: rs.getPropertyValue('--ink').trim().toUpperCase(),
            muted: rs.getPropertyValue('--muted').trim().toUpperCase(),
            rule: rs.getPropertyValue('--rule').trim().toUpperCase(),
            accent: rs.getPropertyValue('--accent').trim().toUpperCase(),
          },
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
      });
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

      // 5. Visit Program in Light mode: verify (i) button does not overlap any Program bend row or sidebar
      await page.locator('[data-wsbtn="program"]').click();
      await page.waitForFunction(() => document.body.classList.contains('ws-program') && Boolean(window.WBProgram?.plan()));
      const progOverlap = await page.evaluate(() => {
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
        return { infoBtn, pside, rows };
      });
      assert.ok(progOverlap.rows.length > 0, 'expected visible Program bend rows');
      assert.ok(
        progOverlap.pside.bottom <= progOverlap.infoBtn.y + 1,
        `Program sidebar (${progOverlap.pside.bottom}) must end above (i) button (${progOverlap.infoBtn.y})`,
      );
      assert.equal(
        rectsOverlap(progOverlap.infoBtn, progOverlap.pside),
        false,
        '(i) button must not overlap the Program right sidebar',
      );
      for (const row of progOverlap.rows) {
        assert.equal(
          rectsOverlap(progOverlap.infoBtn, row),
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

      // 7. Toggle to Dark Mode (Exact Inversion) via #bTheme and verify contrast of Delete selected (#pDel)
      await page.locator('#bTheme').click();
      const darkCheck = await page.evaluate(() => {
        const root = document.documentElement;
        const rs = getComputedStyle(root);
        const bs = getComputedStyle(document.body);
        const pDel = getComputedStyle(document.getElementById('pDel'));
        const stored = JSON.parse(window.localStorage.getItem('wirecam.app') || '{}');
        return {
          theme: root.dataset.theme,
          pressed: document.getElementById('bTheme').getAttribute('aria-pressed'),
          storedTheme: stored.theme,
          tokens: {
            bg: rs.getPropertyValue('--bg').trim().toUpperCase(),
            ink: rs.getPropertyValue('--ink').trim().toUpperCase(),
            muted: rs.getPropertyValue('--muted').trim().toUpperCase(),
            rule: rs.getPropertyValue('--rule').trim().toUpperCase(),
            accent: rs.getPropertyValue('--accent').trim().toUpperCase(),
          },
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
      });
      assert.equal(darkCheck.bodyBg, 'rgb(0, 0, 0)');
      assert.equal(darkCheck.bodyInk, 'rgb(239, 233, 220)');
      const delContrast = rgbContrast(darkCheck.pDelColor, darkCheck.bodyBg);
      assert.ok(
        delContrast >= 4.5,
        `expected dark-mode Delete selected contrast >= 4.5:1, got ${delContrast.toFixed(2)}:1 (${darkCheck.pDelColor} on ${darkCheck.bodyBg})`,
      );

      // 8. Visit Program and Control in Dark mode cleanly
      await page.locator('[data-wsbtn="program"]').click();
      await page.waitForFunction(() => document.body.classList.contains('ws-program'));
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
