// Carry-the-flame browser test (Playwright, globally preinstalled — never `npm install playwright`).
//
//   FK_URL=http://localhost:5173/ node tests/e2e/late/flame.cjs      # FK_SHOTS=/some/dir for screenshots
//
// Runs with ?mech=flame (headless sim steps between screenshots so it is quick on software rendering):
// take the flame at the Hearth, light the Trail of Light in order, gutter in a wind gap, let it go out,
// relight at a brazier, carry it to the finished Beacon's crown and see the finale begin. Also checks
// the mechanic-off game shows none of it and that there are no console errors.

const { chromium } = require('playwright');
const fs = require('fs');
const os = require('os');
const path = require('path');

const URL = process.env.FK_URL || 'http://localhost:5173/';
const OUT = process.env.FK_SHOTS || path.join(os.tmpdir(), 'frostkettle-flame');
fs.mkdirSync(OUT, { recursive: true });

function assert(cond, msg) {
  if (!cond) throw new Error('ASSERT: ' + msg);
  console.log('ok -', msg);
}

(async () => {
  const browser = await chromium.launch({
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  const errors = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  const ready = () => page.waitForFunction(() => window.__fk && window.__fk.sim && window.__fk.cheat.lateArea, null, { timeout: 60000 });
  const fk = async (fn, arg) => {
    await ready();
    return page.evaluate(fn, arg);
  };
  const shot = (name) => page.screenshot({ path: path.join(OUT, name + '.png'), timeout: 120000 });
  /** Stand at (x, z) for `sec` seconds of headless sim time (player still), optionally snapping the camera. */
  const standAt = (x, z, sec, snap = true) =>
    fk(
      ([x, z, sec, snap]) => {
        const sim = window.__fk.sim;
        const p = sim.state.player;
        if (snap) window.__fk.cheat.lateGo(x, z);
        for (let i = 0; i < Math.round(sec * 60); i++) {
          p.x = p.px = x;
          p.z = p.pz = z;
          p.vx = p.vz = 0;
          sim.setMove(0, 0);
          sim.step(1 / 60);
        }
        const f = sim.state.flame;
        return { held: f.held, level: f.level, lit: Object.keys(f.lit).length, beaconLit: f.beaconLit, phase: sim.state.finale.phase };
      },
      [x, z, sec, snap],
    );

  /** Walk (headless steps at walking pace, stick pointing the way) from where the player is to (x, z), then
   *  stand still there for `sec` seconds. Returns the flame state and the guide's target and reason. */
  const walkTo = (x, z, sec = 0, snap = true) =>
    fk(
      ([x, z, sec, snap]) => {
        const sim = window.__fk.sim;
        const p = sim.state.player;
        const speed = 4.5;
        for (let i = 0; i < 600; i++) {
          const dx = x - p.x;
          const dz = z - p.z;
          const d = Math.hypot(dx, dz);
          if (d < 0.05) break;
          const st = Math.min(d, speed / 60);
          p.px = p.x;
          p.pz = p.z;
          p.x += (dx / d) * st;
          p.z += (dz / d) * st;
          p.vx = (dx / d) * speed;
          p.vz = (dz / d) * speed;
          sim.setMove(dx / d, dz / d);
          sim.step(1 / 60);
        }
        for (let i = 0; i < Math.round(sec * 60); i++) {
          p.x = p.px = x;
          p.z = p.pz = z;
          p.vx = p.vz = 0;
          sim.setMove(0, 0);
          sim.step(1 / 60);
        }
        if (snap) window.__fk.cheat.lateGo(x, z);
        const f = sim.state.flame;
        const g = sim.guide();
        return { held: f.held, armed: f.armed, level: f.level, stack: p.stack.length, guide: g && { id: g.id, x: g.x, z: g.z, reason: g.reason } };
      },
      [x, z, sec, snap],
    );
  /** The flame HUD line once the HUD has caught up ('' when hidden). */
  const sayLine = async () => {
    await page.waitForTimeout(900);
    return page.evaluate(() => document.querySelector('.fk-flame-say.fk-on')?.textContent ?? '');
  };
  const setQuest = (target) =>
    fk((t) => {
      const sim = window.__fk.sim;
      sim.state.quest.index = t ? sim.data.quests.findIndex((q) => q.guide?.type === 'flame' && q.guide.target === t) : 0;
      return sim.state.quest.index;
    }, target);

  try {
    // ---------------------------------------------------------------- off
    await page.goto(URL + '?seed=51&fresh=1&skiptitle=1&mech=none', { waitUntil: 'load' });
    await ready();
    assert((await fk(() => window.__fk.sim.data.mech.braziers.length)) === 0, 'mechanic off (?mech=none): no flame braziers');
    assert(await page.evaluate(() => !document.querySelector('.fk-flame-meter.fk-on')), 'no flame meter');

    // ---------------------------------------------------------------- on
    await page.goto(URL + '?seed=51&fresh=1&skiptitle=1&mech=flame', { waitUntil: 'load' });
    await ready();
    await fk(() => {
      window.__fk.cheat.lateArea('beaconPeak', false, 2);
      window.__fk.cheat.timescale(0.0001);
      window.__fk.sim.state.player.stack = [];
    });
    const trail = await fk(() => window.__fk.sim.data.mech.braziers.filter((b) => b.kind === 'trail').sort((a, b) => a.order - b.order));
    assert(trail.length === 7, 'seven trail braziers');
    const H = await fk(() => window.__fk.sim.data.camp.hearth);
    const HR = await fk(() => window.__fk.sim.hearthRadius());
    // Before the Trail of Light quest the flame is not offered: walking in empty-handed and waiting takes nothing.
    await setQuest(null);
    await walkTo(H.x + HR + 4, H.z + 1, 0.2);
    let r = await walkTo(H.x + 1.4, H.z + 0.8, 1.5);
    assert(!r.held, 'the flame is not offered before the Trail of Light quest');
    assert((await sayLine()) === '', 'no flame line before the Trail of Light quest');
    // From the Trail of Light quest on. Delivering logs to the Hearth, then standing still, does not take it.
    assert((await setQuest('trail')) >= 0, 'Trail of Light quest set');
    await walkTo(H.x + HR + 4, H.z + 1, 0.2);
    await fk(() => { window.__fk.sim.state.player.stack = ['log', 'log']; });
    r = await walkTo(H.x + 1.4, H.z + 0.8, 0.5);
    await fk(() => { window.__fk.sim.state.player.stack = []; }); // the logs went on the fire
    r = await walkTo(H.x + 1.4, H.z + 0.8, 1.5);
    assert(!r.held && !r.armed, 'came in carrying logs: standing still at the Hearth does not take the flame');
    assert(r.guide && r.guide.reason === 'flameStepOut' && /^leave:flame:/.test(r.guide.id), `guide says step out (${r.guide && r.guide.reason})`);
    let line = await sayLine();
    assert(/Step out/.test(line), `HUD line for flameStepOut ("${line}")`);
    await shot('flame-stepout');
    // Follow the guide: out of the circle, then back to the fire with empty hands.
    r = await walkTo(r.guide.x, r.guide.z, 0.1);
    assert(r.armed && r.guide && r.guide.reason === 'flameTake', `stepped out empty-handed: guide says take it (${r.guide && r.guide.reason})`);
    line = await sayLine();
    assert(/empty hands/.test(line), `HUD line for flameTake ("${line}")`);
    r = await walkTo(H.x + 1.4, H.z + 0.8, 1.2);
    assert(r.held, 'flame taken at the Hearth');
    await page.waitForTimeout(1500);
    await shot('flame-taken');
    assert(await page.evaluate(() => !!document.querySelector('.fk-flame-meter.fk-on')), 'flame meter shows while carrying');
    // Walk out with it: the guide (and the HUD line) points at the first unlit trail brazier.
    r = await walkTo(H.x + HR + 3, H.z - 2, 0.1);
    assert(r.held && r.guide && r.guide.reason === 'flameToBrazier', `carrying it: guide to the trail (${r.guide && r.guide.reason})`);
    line = await sayLine();
    assert(/unlit brazier/.test(line), `HUD line for flameToBrazier ("${line}")`);
    // Too low to make it: relight first.
    await fk(() => (window.__fk.sim.state.flame.level = 0.03));
    r = await walkTo(H.x + HR + 3.2, H.z - 2, 0, false);
    assert(r.guide && r.guide.reason === 'flameRelight', `low flame: guide says relight (${r.guide && r.guide.reason})`);
    line = await sayLine();
    assert(/running low/.test(line), `HUD line for flameRelight ("${line}")`);
    await fk(() => (window.__fk.sim.state.flame.level = 1));
    // Nothing to do with it: standing still anywhere in the set-down ring puts it down.
    await setQuest(null);
    r = await walkTo(H.x + HR + 1.5, H.z, 0.05, false);
    assert(r.held && r.guide && r.guide.reason === 'flameSetDown', `quest does not need it: guide says set it down (${r.guide && r.guide.reason})`);
    line = await sayLine();
    assert(/set it down/.test(line), `HUD line for flameSetDown ("${line}")`);
    r = await walkTo(H.x + HR + 1.5, H.z, 1.6, false);
    assert(!r.held, 'standing still in the set-down ring sets the flame down');
    // Back to the trail: out and in again, empty-handed.
    await setQuest('trail');
    await walkTo(H.x + HR + 4, H.z + 1, 0.2);
    r = await walkTo(H.x + 1.4, H.z + 0.8, 1.2);
    assert(r.held, 'taken again after stepping out and back in');

    // Light the first trail brazier.
    r = await standAt(trail[0].x, trail[0].z + 1.2, 0.3);
    assert(r.lit >= 1, 'first trail brazier lit');
    await page.waitForTimeout(900);
    await shot('flame-trail1-lit');

    // Gutter in a wind gap.
    const gap = await fk(() => window.__fk.sim.data.mech.windGaps[0]);
    await fk(() => (window.__fk.sim.state.flame.level = 1));
    r = await standAt((gap.x0 + gap.x1) / 2, (gap.z0 + gap.z1) / 2, 0.8);
    assert(r.held && r.level < 0.6, `the wind gap makes it gutter (level ${r.level.toFixed(2)})`);
    await page.waitForTimeout(1200);
    await shot('flame-windgap');
    // Topping up at a brazier flares the meter; a set-down/pick-up blip never blinks the firepan or meter.
    const t1 = trail[0];
    await standAt(t1.x + 1.0, t1.z, 0.1, false);
    await page.waitForTimeout(400);
    assert(await page.evaluate(() => document.querySelector('.fk-flame-meter').classList.contains('fk-fm-flare')), 'topping up flares the meter');
    await fk(() => {
      const f = window.__fk.sim.state.flame;
      f.held = false;
      window.__fk.sim.emit({ type: 'flameDown' });
    });
    await page.waitForTimeout(150);
    const blip = await page.evaluate(() => document.querySelector('.fk-flame-meter').classList.contains('fk-on'));
    await fk(() => {
      const f = window.__fk.sim.state.flame;
      f.held = true;
      window.__fk.sim.emit({ type: 'flameTaken' });
    });
    assert(blip, 'no flicker when the flame is set down and taken straight back');

    // Light the rest of the trail in order (restoring at each lit brazier on the way).
    for (let i = 1; i < trail.length; i++) {
      await standAt(trail[i - 1].x + 1.0, trail[i - 1].z, 0.1, false);
      r = await standAt(trail[i].x + 0.9, trail[i].z, 0.2, false);
    }
    assert(r.lit >= 7, 'the whole Trail of Light is lit');
    await fk(() => window.__fk.cheat.lateGo(window.__fk.sim.data.mech.braziers.find((b) => b.order === 4).x + 3, -44));
    await page.waitForTimeout(1500);
    await shot('flame-trail-complete');

    // Let it go out in the cold: nothing lost, relight at a brazier.
    await fk(() => window.__fk.sim.drainEvents());
    const cold = await fk(() => {
      // A spot on the peak well away from every lit brazier (and outside the Hearth's warmth).
      const sim = window.__fk.sim;
      const m = sim.data.mech;
      const a = sim.data.areas.find((x) => x.id === 'beaconPeak').rects[0];
      let best = null;
      for (let x = a.x0 + 1; x <= a.x1 - 1; x += 0.5)
        for (let z = a.z0 + 1; z <= a.z1 - 1; z += 0.5) {
          let d = Infinity;
          for (const b of m.braziers) d = Math.min(d, Math.hypot(b.x - x, b.z - z));
          if (!best || d > best.d) best = { x, z, d };
        }
      return best;
    });
    r = await standAt(cold.x, cold.z, 22, false);
    assert(!r.held, 'the flame goes out in the cold');
    const t7 = trail[trail.length - 1];
    r = await standAt(t7.x + 1.0, t7.z, 1.2, false);
    assert(r.held, 'relit at a lit brazier');

    // The Beacon: built, but dark until the flame reaches its crown.
    await fk(() => window.__fk.cheat.lateBeacon(4));
    assert((await fk(() => window.__fk.sim.state.finale.phase)) === 'none', 'finished Beacon waits for the flame');
    r = await standAt(t7.x + 1.0, t7.z, 0.3, true);
    await setQuest('beacon');
    r = await walkTo(t7.x + 1.0, t7.z, 0.05, false);
    assert(r.held && r.guide && r.guide.reason === 'flameToBeacon', `guide to the Beacon's crown (${r.guide && r.guide.reason})`);
    line = await sayLine();
    assert(/Beacon/.test(line), `HUD line for flameToBeacon ("${line}")`);
    await page.waitForTimeout(300);
    await shot('flame-to-beacon');
    const B = await fk(() => window.__fk.sim.data.mech.beacon);
    r = await standAt(B.x, B.z + B.reach - 0.5, 0.3, false);
    assert(r.beaconLit && r.phase === 'lighting', 'carrying the flame to the crown lights the Beacon and starts the finale');
    await page.waitForTimeout(1800);
    await shot('flame-beacon-lit');
    assert(await page.evaluate(() => !!document.querySelector('.fk-ui.fk-cinema')), 'finale cinematic runs');
    // ---------------------------------------------------------------- Lantern Festival (Open Season)
    await fk(() => {
      window.__fk.cheat.lateOpenSeason(false);
      const s = window.__fk.sim.state;
      // Make sure a festival order is on the board (they are drawn at random).
      if (!s.orders.some((o) => o.festival)) {
        s.orders.pop();
        s.orders.push({ id: s.nextOrderId++, kind: 'festival', item: 'lanterns', n: window.__fk.sim.data.mech.festivalLamps.length, got: 0, reward: 900, festival: true });
      }
      s.player.stack = [];
    });
    // Wrap up the finale cinematic: skip to the thank-you card and continue into Open Season.
    await fk(() => window.__fk.cheat.timescale(1));
    await page.waitForTimeout(3000);
    await page.touchscreen.tap(195, 600);
    await page.waitForSelector('.fk-cr-go', { timeout: 20000 });
    await page.waitForTimeout(800);
    await page.click('.fk-cr-go', { force: true });
    await page.waitForTimeout(1500);
    assert(await page.evaluate(() => !!document.querySelector('.fk-ord.fk-ord-fest')), 'Lantern Festival order card shows a lamp');
    await fk(() => window.__fk.cheat.timescale(0.0001));
    await walkTo(H.x + HR + 4, H.z + 1, 0.2);
    r = await walkTo(H.x + 1.4, H.z + 0.8, 1.2);
    assert(r.held, 'flame taken for the festival');
    r = await walkTo(H.x + HR + 3, H.z - 2, 0.05);
    assert(r.guide && r.guide.reason === 'flameToLamp', `guide to a festival lamp (${r.guide && r.guide.reason})`);
    line = await sayLine();
    assert(/festival lamp/.test(line), `HUD line for flameToLamp ("${line}")`);
    const lamps = await fk(() => window.__fk.sim.data.mech.festivalLamps);
    for (let i = 0; i < lamps.length - 1; i++) await standAt(lamps[i].x + 0.5, lamps[i].z + 0.4, 0.15, false);
    const got = await fk(() => (window.__fk.sim.state.orders.find((o) => o.festival) || { got: -1 }).got);
    assert(got >= lamps.length - 1, `festival lamps light the order (${got}/${lamps.length})`);
    await fk(() => window.__fk.cheat.lateGo(window.__fk.sim.data.camp.hearth.x, window.__fk.sim.data.camp.hearth.z + 3));
    await page.waitForTimeout(1800);
    await shot('flame-festival');
    assert(errors.length === 0, 'no console errors' + (errors.length ? ': ' + errors.slice(0, 5).join(' | ') : ''));
    console.log('flame e2e: all good. Screenshots in', OUT);
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
