/* TEMPORARY: the start of the resume test, with a timeline of what the page did */
/* global window, document, MutationObserver */
const { chromium } = require('playwright');
const { createServer } = require('../../web/serve');
(async () => {
  const s = createServer();
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const b = await chromium.launch({
    ...(process.env.WB_CHROMIUM ? { executablePath: process.env.WB_CHROMIUM } : {}),
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  const page = await (await b.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  page.setDefaultTimeout(15000);
  let step = 'open';
  const t0 = Date.now();
  try {
    await page.goto(`http://127.0.0.1:${s.address().port}/`);
    await page.locator('#firstRunSkip').click();
    await page.locator('#firstRunTour').waitFor({ state: 'hidden' });
    await page.locator('[data-wsbtn="design"]').click();
    await page.getByRole('button', { name: /^SHAPES/ }).click();
    await page.getByRole('button', { name: 'Examples', exact: true }).click();
    await page.locator('.excard').filter({ hasText: 'L bracket' }).getByRole('button', { name: 'Open' }).click();
    await page.locator('[data-wsbtn="program"]').click();
    await page.waitForFunction(() => window.WBProgram?.plan()?.part.name === 'L bracket');
    await page.locator('[data-wsbtn="control"]').click();
    await page.getByRole('button', { name: 'Try the simulator', exact: true }).click();
    await page.waitForFunction(() => window.WBControl.connected);
    await page.locator('#cBig').filter({ hasText: /^Home$/ }).click();
    await page.getByRole('button', { name: 'Within 30°: home' }).click();
    await page.waitForFunction(() => window.WBControl._G.homed && window.WBControl._G.st === 'Idle', null, { timeout: 60000 });
    step = 'homed';
    await page.evaluate(() => {
      const T = (window.TT = []), t1 = performance.now();
      let last = '', lastTick = t1;
      setInterval(() => {
        const now = performance.now(), G = window.WBControl._G, j = G.job;
        const x = JSON.stringify([G.st, G.sub, G.homed, G.mpos, j && [j.state, j.idx, j.acked, j.dev, j.k], window.WBProgram.plan() === (j && j.plan), G.inflight.map((q) => q.line), document.querySelector('#pChip').textContent, document.body.className, document.querySelector('#rPText').textContent.slice(0, 12), document.querySelector('#rPrompt').hidden, document.querySelector('#run').hidden]);
        if (x !== last || now - lastTick > 400) T.push(`${Math.round(now - t1)} (${Math.round(now - lastTick)}) ${x}`);
        last = x;
        lastTick = now;
      }, 20);
      new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach((n) => /toast/i.test(n.className || '') && T.push(`${Math.round(performance.now() - t1)} TOAST ${n.textContent}`)))).observe(document.body, { childList: true, subtree: true });
    });
    await page.locator('[data-wsbtn="program"]').click();
    await page.locator('#pSend').click();
    await page.getByRole('button', { name: 'Looks right — send' }).click();
    step = 'sent';
    await page.evaluate(() => { window.TT.push('START'); window.WBControl.machine.startJob(false); });
    step = 'started';
    await page.locator('#rPText').filter({ hasText: /Fit tooling set/i }).waitFor();
    console.log('OK', Date.now() - t0);
  } catch (e) {
    console.log('FAILED at', step, Date.now() - t0, e.message.split('\n')[0]);
    console.log((await page.evaluate(() => (window.TT || []).join('\n') + '\nLOG ' + document.querySelector('#clog').textContent.slice(-1200)).catch((x) => String(x))));
  }
  await b.close();
  s.close();
})();
