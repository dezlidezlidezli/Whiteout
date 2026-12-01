// Game-phase e2e (Playwright, globally preinstalled): in every phase of the game — start, mid-game, each
// finale phase and Open Season — every queued customer is drawn with a body, and bodies = blob shadows.
// Also checks the gate arches stand centred on their gateways. Usage: node tests/e2e/phases.cjs
//   FK_URL=http://localhost:5173/ FK_SHOTS=/some/dir

const { chromium } = require('playwright');
const fs = require('fs');
const os = require('os');
const path = require('path');

const URL = process.env.FK_URL || 'http://localhost:5173/';
const OUT = process.env.FK_SHOTS || path.join(os.tmpdir(), 'frostkettle-phases');
fs.mkdirSync(OUT, { recursive: true });

function assert(cond, msg) {
  if (!cond) throw new Error('ASSERT: ' + msg);
  console.log('ok -', msg);
}

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
    const errors = [];
    page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
    for (let a = 0; a < 5; a++) {
      try {
        await page.goto(URL + '?seed=4&fresh=1&skiptitle=1', { waitUntil: 'load' });
        await page.waitForFunction(() => window.__fk && window.__fk.sim, null, { timeout: 30000 });
        break;
      } catch (e) { if (a === 4) throw e; }
    }
    const check = async (label) => {
      await page.waitForTimeout(400);
      const c = await page.evaluate(() => __fk.view.debugCrowdCounts());
      assert(c.bodies === c.blobs, `${label}: every crowd body has its shadow and no shadow lacks a body (${c.bodies} bodies, ${c.blobs} shadows)`);
      assert(c.queueDrawn === c.queued, `${label}: every queued customer is drawn (${c.queueDrawn}/${c.queued})`);
    };
    await page.evaluate(() => __fk.cheat.quality(0));
    await check('start');
    // Gate arches: centred on their gateway, perpendicular to the way through.
    const arches = await page.evaluate(() => __fk.view.debugGateArches());
    for (const g of arches) assert(g.off <= 0.2 && g.yawErr <= 3, `gate arch for ${g.area} centred on its gateway (off ${g.off} m, yaw error ${g.yawErr}°)`);
    await page.evaluate(() => __fk.cheat.fastForward(240));
    await check('mid-game');
    await page.evaluate(() => __fk.cheat.lateFinale());
    const seen = new Set();
    for (let k = 0; k < 40; k++) {
      const ph = await page.evaluate(() => __fk.sim.state.finale.phase);
      if (!seen.has(ph)) {
        seen.add(ph);
        await check('finale ' + ph);
      }
      if (ph === 'done') break;
      await page.waitForTimeout(1000);
    }
    await page.evaluate(() => __fk.cheat.lateOpenSeason(false));
    await page.evaluate(() => __fk.cheat.fastForward(90));
    await check('Open Season');
    const busiest = await page.evaluate(() => {
      const cs = __fk.sim.data.stations.filter((s) => s.type === 'counter' && __fk.sim.isActive(s.id));
      cs.sort((a, b) => __fk.sim.state.stations[b.id].queue.length - __fk.sim.state.stations[a.id].queue.length);
      const d = cs[0];
      __fk.cheat.teleport(d.x, d.z + 3);
      return d.id;
    });
    await page.waitForTimeout(1500);
    await page.screenshot({ path: path.join(OUT, 'open-season-queue.png') });
    await check('Open Season at ' + busiest);
    assert(errors.length === 0, 'no page errors (' + errors.slice(0, 3).join(' | ') + ')');
    console.log('phases OK');
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
