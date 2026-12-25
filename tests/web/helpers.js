/* Shared pieces of the browser tests: the page served over http in Chromium. Set WB_CHROMIUM to a Chromium binary to
   use it instead of Playwright's own. */
/* global window, document, NodeFilter */
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { createServer } = require('../../web/serve');

/** @param {object} [options] more options for the browser context, such as the system language (locale) */
async function open(options = {}) {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium
    .launch({
      ...(process.env.WB_CHROMIUM ? { executablePath: process.env.WB_CHROMIUM } : {}),
      // CI has no hardware GPU. Select ANGLE's software renderer explicitly.
      args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    })
    .catch((error) => {
      // no browser: a server left open would keep the test run from ever ending
      server.close();
      throw error;
    });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    acceptDownloads: true,
    ...options,
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  const url = `http://127.0.0.1:${server.address().port}/`;
  const close = async () => {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  };
  return { context, page, errors, url, close };
}

/**
 * Runs a test on the page after the first-run tour, and fails on any error the page had.
 * @param {(page: import('playwright').Page) => Promise<void>} run
 */
async function onPage(run) {
  const { page, errors, url, close } = await open();
  try {
    await page.goto(url);
    await skipTour(page);
    await run(page);
    assert.deepEqual(errors, []);
  } finally {
    await close();
  }
}

async function skipTour(page) {
  await page.locator('#firstRunSkip').click();
  await page.locator('#firstRunTour').waitFor({ state: 'hidden' });
}

async function openExample(page, name) {
  await page.locator('[data-wsbtn="design"]').click();
  await page.getByRole('button', { name: /^SHAPES/ }).click();
  await page.getByRole('button', { name: 'Examples', exact: true }).click();
  await page
    .locator('.excard')
    .filter({ hasText: name })
    .getByRole('button', { name: 'Open' })
    .click();
}

/** Goes to Program and waits for the plan of the open part. */
async function plan(page) {
  await page.locator('[data-wsbtn="program"]').click();
  await page.waitForFunction(() => window.WBProgram?.planCurrent());
}

/** In the German interface: the pieces of an element's text that still read like English once i18n.js has gone over it. */
async function englishIn(page, selector) {
  const left = (at) => {
    const walk = document.createTreeWalker(document.querySelector(at), NodeFilter.SHOW_TEXT),
      found = [];
    while (walk.nextNode()) {
      const text = walk.currentNode.nodeValue.replace('Wire Bender', '').trim();
      if (
        /\b(?:the|of|and|with|or|is|are|bends?|moves?|lines?|leg|wire|hits?|part|none)\b/i.test(
          text,
        )
      )
        found.push(text);
    }
    return found;
  };
  for (let tries = 0; tries < 20; tries++) {
    if (!(await page.evaluate(left, selector)).length) return [];
    await page.waitForTimeout(100);
  }
  return page.evaluate(left, selector);
}

module.exports = { open, onPage, skipTour, openExample, plan, englishIn };
