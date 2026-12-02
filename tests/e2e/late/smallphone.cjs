// Late-game checks on the smallest and largest supported iPhones (Playwright, globally preinstalled —
// never `npm install playwright`).
//
//   FK_URL=http://localhost:5173/ node tests/e2e/late/smallphone.cjs     # FK_SHOTS=/some/dir for screenshots
//
//  - credits: the "Into Open Season" button is on screen without scrolling at 375×667, 390×844, 430×932
//  - Open Season: the orders tracker's Season badge never overlaps the quest chip
//  - importing a save that is already past the finale into fresh storage goes straight to Open Season
//    (no cinematic, no credits), and the credits can be re-watched from the Journal

const { chromium } = require('playwright');
const fs = require('fs');
const os = require('os');
const path = require('path');

const URL = process.env.FK_URL || 'http://localhost:5173/';
const OUT = process.env.FK_SHOTS || path.join(os.tmpdir(), 'frostkettle-smallphone');
fs.mkdirSync(OUT, { recursive: true });

function assert(cond, msg) {
  if (!cond) throw new Error('ASSERT: ' + msg);
  console.log('ok -', msg);
}
const overlap = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

(async () => {
  const browser = await chromium.launch({
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  });
  const errors = [];
  const newPage = async (w, h) => {
    const context = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    const page = await context.newPage();
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(`${w}x${h}: ${m.text()}`);
    });
    page.on('pageerror', (e) => errors.push(`${w}x${h} pageerror: ${e.message}`));
    return { context, page };
  };
  const ready = (page) => page.waitForFunction(() => window.__fk && window.__fk.sim && window.__fk.cheat.lateFinale, null, { timeout: 60000 });
  let saveCode = '';

  try {
    for (const [w, h] of [[375, 667], [390, 844], [430, 932]]) {
      const { context, page } = await newPage(w, h);
      await page.goto(URL + `?seed=6${w}&fresh=1&skiptitle=1`, { waitUntil: 'load' });
      await ready(page);
      await page.evaluate(() => {
        window.__fk.cheat.lateReady();
        window.__fk.cheat.lateFinale();
      });
      await page.waitForFunction(() => !!document.querySelector('.fk-ui.fk-cinema'), null, { timeout: 15000 });
      await page.waitForTimeout(2600);
      await page.evaluate(() => document.getElementById('game').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })));
      await page.waitForSelector('.fk-cr-go', { timeout: 15000 });
      await page.waitForTimeout(2500);
      const r = await page.evaluate(() => {
        const b = document.querySelector('.fk-cr-go').getBoundingClientRect();
        return { top: b.top, bottom: b.bottom, left: b.left, right: b.right, vh: window.innerHeight, vw: window.innerWidth };
      });
      assert(r.top >= 0 && r.bottom <= r.vh - 8 && r.left >= 0 && r.right <= r.vw, `${w}x${h}: "Into Open Season" fully on screen without scrolling (y ${Math.round(r.top)}–${Math.round(r.bottom)} of ${r.vh})`);
      await page.screenshot({ path: path.join(OUT, `credits-${w}x${h}.png`), timeout: 120000 });
      await page.click('.fk-cr-go', { force: true });
      await page.waitForFunction(() => !document.querySelector('.fk-credits'), null, { timeout: 5000 });

      // Open Season: Season badge vs the quest chip.
      await page.evaluate(() => window.__fk.cheat.lateAdvance(20));
      await page.waitForFunction(() => document.querySelectorAll('.fk-orders:not(.fk-hidden) .fk-ord').length === 3, null, { timeout: 15000 });
      await page.waitForTimeout(1200);
      const lay = await page.evaluate(() => {
        const q = document.querySelector('.fk-quest').getBoundingClientRect();
        const s = document.querySelector('.fk-ord-season').getBoundingClientRect();
        const o = document.querySelector('.fk-orders').getBoundingClientRect();
        return { q: { left: q.left, right: q.right, top: q.top, bottom: q.bottom }, s: { left: s.left, right: s.right, top: s.top, bottom: s.bottom }, ob: o.bottom, vh: window.innerHeight };
      });
      assert(!overlap(lay.q, lay.s), `${w}x${h}: Season badge clear of the quest chip`);
      assert(lay.ob <= lay.vh, `${w}x${h}: orders tracker fits on screen`);
      await page.screenshot({ path: path.join(OUT, `open-season-${w}x${h}.png`), timeout: 120000 });
      if (w === 375) {
        // Export the finished save through Settings, exactly as a player moving it would.
        await page.evaluate(() => document.querySelector('button[aria-label="Settings"]').click());
        await page.waitForTimeout(500);
        await page.evaluate(() => [...document.querySelectorAll('.fk-sheet .fk-act')].find((b) => b.textContent === 'Export').click());
        saveCode = await page.evaluate(() => document.querySelector('.fk-sheet textarea').value);
      }
      await context.close();
    }

    // ---------------------------------------------------------------- a finished save in fresh storage
    const { page } = await newPage(375, 667);
    await page.goto(URL + '?seed=699&fresh=1&skiptitle=1', { waitUntil: 'load' });
    await ready(page);
    assert(saveCode.length > 50, 'exported a post-finale save code');
    await page.evaluate(() => document.querySelector('button[aria-label="Settings"]').click());
    await page.waitForTimeout(500);
    await page.fill('.fk-sheet textarea', saveCode);
    await page.evaluate(() => [...document.querySelectorAll('.fk-sheet .fk-act')].find((b) => b.textContent === 'Import').click());
    await page.waitForFunction(() => window.__fk.sim.state.finale.phase === 'done', null, { timeout: 10000 });
    await page.waitForTimeout(4000);
    const st = await page.evaluate(() => ({
      cinema: !!document.querySelector('.fk-ui.fk-cinema'),
      credits: !!document.querySelector('.fk-credits'),
      skip: !!document.querySelector('.fk-skip.fk-on'),
    }));
    assert(!st.cinema && !st.credits && !st.skip, 'a post-finale save loaded into fresh storage goes straight to Open Season (no cinematic, no credits)');
    await page.screenshot({ path: path.join(OUT, 'imported-finished-save.png'), timeout: 120000 });
    // The credits can still be watched again, from the Journal.
    await page.evaluate(() => document.querySelector('.fk-journal-btn').click());
    await page.waitForSelector('.fk-jcredits', { state: 'attached', timeout: 20000 });
    await page.evaluate(() => document.querySelector('.fk-jcredits').click());
    await page.waitForSelector('.fk-credits .fk-cr-go', { state: 'attached', timeout: 20000 });
    assert(true, 'credits can be re-watched from the Journal');
    assert(errors.length === 0, 'no console errors' + (errors.length ? ': ' + errors.slice(0, 5).join(' | ') : ''));
    console.log('smallphone e2e: all good. Screenshots in', OUT);
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
