// iOS-specific behaviour that Chromium can emulate (Playwright, globally preinstalled — never
// `npm install playwright`). Run against a dev server:
//
//   npm run dev -- --port 5173 --strictPort &
//   node tests/e2e/ios.cjs                   # FK_URL=http://localhost:5173/
//
// Covers:
//  - frame pacing: synthetic rAF clocks at 60 Hz (clean, jittery, with dropped frames), 30 Hz (Low
//    Power Mode) and 120 Hz (ProMotion) keep the sim at real-time speed, without runaway step bursts
//  - the joystick is released by pointercancel, by the page being hidden mid-drag, and a stale pointer
//    that never got its pointerup cannot lock out the next touch
//  - a QuotaExceededError from localStorage.setItem is survived and the save still lands
//  - after a text field loses focus the page is scrolled back to the top (iOS keyboard leftovers)

const { chromium } = require('playwright');

const URL = process.env.FK_URL || 'http://localhost:5173/';

let failed = 0;
function assert(cond, msg) {
  if (!cond) {
    failed++;
    console.log('FAIL -', msg);
  } else console.log('ok -', msg);
}

// Replaces requestAnimationFrame with a virtual display clock: callbacks run back to back (as fast as
// the machine allows) but receive synthetic timestamps following window.__fkClock.next().
const VIRTUAL_RAF = `
(() => {
  const q = [];
  let T = 1000;
  window.__fkClock = { next: () => 1000 / 60, T: () => T, frames: 0, on: true };
  window.requestAnimationFrame = (cb) => { q.push(cb); return q.length; };
  window.cancelAnimationFrame = () => {};
  const pump = () => {
    if (window.__fkClock.on) {
      T += window.__fkClock.next();
      const run = q.splice(0, q.length);
      for (const cb of run) { try { cb(T); } catch (e) { console.error(e); } }
      window.__fkClock.frames++;
    }
    setTimeout(pump, 0);
  };
  setTimeout(pump, 0);
})();
`;

async function pacing(browser) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => assert(false, 'pageerror: ' + e.message));
  await page.addInitScript(VIRTUAL_RAF);
  await page.goto(URL + '?seed=21&fresh=1&skiptitle', { waitUntil: 'load' });
  await page.waitForFunction(() => window.__fk && window.__fk.sim, null, { timeout: 30000 });
  await page.evaluate(() => {
    __fk.view.skipRender = true; // pacing only: keep the run fast
  });
  const cases = [
    { name: '60 Hz clean', hz: 60, drop: 0, jitter: 0 },
    { name: '60 Hz, 1 ms jitter', hz: 60, drop: 0, jitter: 1 },
    { name: '60 Hz, 10% dropped frames + jitter', hz: 60, drop: 0.1, jitter: 1 },
    { name: '60 Hz, 25% dropped frames', hz: 60, drop: 0.25, jitter: 0.5 },
    { name: '30 Hz Low Power Mode + jitter', hz: 30, drop: 0, jitter: 1.5 },
    { name: '120 Hz ProMotion + jitter', hz: 120, drop: 0, jitter: 0.5 },
    { name: '120 Hz with 15% dropped frames', hz: 120, drop: 0.15, jitter: 0.5 },
  ];
  for (const c of cases) {
    const r = await page.evaluate(async (c) => {
      let s = 12345;
      const rnd = () => ((s = (s * 1103515245 + 12345) >>> 0) / 4294967296);
      const period = 1000 / c.hz;
      __fk.cheat.perfReset();
      __fk.view.skipRender = true;
      window.__fkClock.next = () => {
        let d = period;
        if (rnd() < c.drop) d += period;
        d += (rnd() * 2 - 1) * c.jitter;
        return d;
      };
      // settle (the loop learns the display rate), then measure
      const wait = (n) => new Promise((res) => { const f0 = window.__fkClock.frames; const t = () => (window.__fkClock.frames - f0 >= n ? res() : setTimeout(t, 5)); t(); });
      await wait(240);
      const t0 = window.__fkClock.T();
      const s0 = __fk.sim.state.time;
      __fk.cheat.perfReset();
      await wait(900);
      const real = (window.__fkClock.T() - t0) / 1000;
      const simT = __fk.sim.state.time - s0;
      const p = __fk.cheat.perf(900);
      return { real, sim: simT, ratio: simT / real, stepsMax: p.stepsMax, stepsAvg: p.stepsAvg };
    }, c);
    const ok = Math.abs(r.ratio - 1) < 0.01 && r.stepsMax <= 4;
    assert(ok, `${c.name}: sim/real ${r.ratio.toFixed(4)} over ${r.real.toFixed(1)} s, steps max ${r.stepsMax} avg ${r.stepsAvg.toFixed(2)}`);
  }
  // Clean 60 Hz must step exactly once per frame (no periodic double steps = no judder).
  const even = await page.evaluate(async () => {
    window.__fkClock.next = () => 1000 / 60;
    const wait = (n) => new Promise((res) => { const f0 = window.__fkClock.frames; const t = () => (window.__fkClock.frames - f0 >= n ? res() : setTimeout(t, 5)); t(); });
    await wait(400);
    __fk.cheat.perfReset();
    await wait(600);
    const st = __fk.cheat.perf(600);
    return { max: st.stepsMax, avg: st.stepsAvg };
  });
  assert(even.max === 1 && Math.abs(even.avg - 1) < 1e-6, `clean 60 Hz after a jittery spell steps exactly once per frame (max ${even.max}, avg ${even.avg.toFixed(4)})`);
  // After a long stall (rAF paused without visibilitychange, e.g. Notification Centre), no catch-up burst.
  const stall = await page.evaluate(async () => {
    const wait = (n) => new Promise((res) => { const f0 = window.__fkClock.frames; const t = () => (window.__fkClock.frames - f0 >= n ? res() : setTimeout(t, 5)); t(); });
    let first = true;
    window.__fkClock.next = () => (first ? ((first = false), 8000) : 1000 / 60);
    __fk.cheat.perfReset();
    await wait(30);
    return __fk.cheat.perf(30).stepsMax;
  });
  assert(stall <= 4, `an 8 s stall runs at most 4 sim steps in one frame (${stall})`);
  await ctx.close();
}

async function input(browser) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => assert(false, 'pageerror: ' + e.message));
  await page.goto(URL + '?seed=22&fresh=1&skiptitle', { waitUntil: 'load' });
  await page.waitForFunction(() => window.__fk && window.__fk.sim, null, { timeout: 30000 });
  await page.waitForTimeout(800);
  const stickOn = () => page.evaluate(() => !!document.querySelector('.fk-stick.fk-on'));
  const fire = (type, id, x, y, extra = {}) =>
    page.evaluate(
      ([type, id, x, y, extra]) => {
        const target = document.getElementById('game');
        target.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: 'touch', isPrimary: extra.isPrimary ?? true, clientX: x, clientY: y, bubbles: true, cancelable: true }));
      },
      [type, id, x, y, extra],
    );

  // pointercancel mid-drag (the system took the gesture over)
  await fire('pointerdown', 101, 200, 600);
  await fire('pointermove', 101, 200, 520);
  assert(await stickOn(), 'drag engages the joystick');
  await fire('pointercancel', 101, 200, 520);
  assert(!(await stickOn()), 'pointercancel mid-drag releases the joystick');
  const v1 = await page.evaluate(() => __fk.sim.state.player);
  await page.waitForTimeout(300);
  const v2 = await page.evaluate(() => __fk.sim.state.player);
  assert(Math.hypot(v2.x - v1.x, v2.z - v1.z) < 0.05, 'player stops after pointercancel');

  // the pointer is lost with no up/cancel at all (app switched mid-drag): the next touch must steer
  await fire('pointerdown', 102, 200, 600);
  await fire('pointermove', 102, 260, 600);
  await fire('pointerdown', 103, 200, 600, { isPrimary: true }); // a fresh touch sequence
  await fire('pointermove', 103, 200, 680);
  const p0 = await page.evaluate(() => ({ ...__fk.sim.state.player }));
  await page.waitForTimeout(400);
  const p1 = await page.evaluate(() => ({ ...__fk.sim.state.player }));
  // the new touch drags straight down the screen (+z); the stale one pointed right (+x)
  assert(p1.z - p0.z > 0.3 && Math.abs(p1.x - p0.x) < 0.2, `a fresh touch steers after a stale pointer (dx ${(p1.x - p0.x).toFixed(2)}, dz ${(p1.z - p0.z).toFixed(2)})`);
  await fire('pointerup', 103, 200, 680);
  assert(!(await stickOn()), 'its pointerup releases the stick');

  // a second finger (not primary) never steals the stick
  await fire('pointerdown', 104, 200, 600);
  await fire('pointerdown', 105, 300, 300, { isPrimary: false });
  await fire('pointerup', 105, 300, 300, { isPrimary: false });
  assert(await stickOn(), 'a second finger lifting does not release the first');
  await fire('pointerup', 104, 200, 600);

  // page hidden mid-drag: released
  await fire('pointerdown', 106, 200, 600);
  await fire('pointermove', 106, 200, 520);
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  assert(!(await stickOn()), 'hiding the page mid-drag releases the joystick');
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    document.dispatchEvent(new Event('visibilitychange'));
  });

  // keyboard leftovers: iOS leaves the page scrolled after a text field loses focus; it must be reset.
  // (Chromium cannot scroll this fixed page, so the scroll position is faked and scrollTo observed.)
  const scrolled = await page.evaluate(async () => {
    const ta = document.createElement('textarea');
    document.body.appendChild(ta);
    ta.focus();
    let calls = 0;
    let y = 40;
    const orig = window.scrollTo;
    Object.defineProperty(window, 'scrollY', { configurable: true, get: () => y });
    window.scrollTo = (...a) => {
      calls++;
      y = 0;
      return orig.apply(window, a);
    };
    ta.blur();
    ta.remove();
    await new Promise((r) => setTimeout(r, 500));
    window.scrollTo = orig;
    delete window.scrollY;
    return { calls, y };
  });
  assert(scrolled.calls >= 1 && scrolled.y === 0, `page scrolled back to the top after the field lost focus (${JSON.stringify(scrolled)})`);
  await ctx.close();
}

async function lostContext(browser) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  await page.goto(URL + '?seed=24&fresh=1&skiptitle', { waitUntil: 'load' });
  await page.waitForFunction(() => window.__fk && window.__fk.sim, null, { timeout: 30000 });
  await page.waitForTimeout(500);
  await page.evaluate(() => {
    __fk.sim.state.embers = 4242;
    window.__fkMarker = 1;
    const ext = __fk.view.renderer.getContext().getExtension('WEBGL_lose_context');
    ext.loseContext(); // and never restore it
  });
  // within ~6 visible seconds the page saves and reloads itself
  await page.waitForFunction(() => !window.__fkMarker && window.__fk && window.__fk.sim, null, { timeout: 20000 });
  const r = await page.evaluate(() => ({ lost: __fk.view.renderer.getContext().isContextLost() }));
  assert(!r.lost, 'a WebGL context that is never restored leads to a reload with a working context');
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('frostkettle.save.seed24')).state.embers);
  assert(saved === 4242, `progress was saved before that reload (embers ${saved})`);
  await ctx.close();
}

async function audioWatchdog(browser) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => assert(false, 'pageerror: ' + e.message));
  await page.goto(URL + '?seed=25&fresh=1&skiptitle', { waitUntil: 'load' });
  await page.waitForFunction(() => window.__fk && window.__fk.sim, null, { timeout: 30000 });
  await page.touchscreen.tap(200, 600);
  await page.waitForTimeout(600);
  // The dev server serves the same module instance the game uses.
  const a = await page.evaluate(async () => {
    // (after hot updates the module URL carries a ?t= stamp: use the one the page loaded)
    const url = performance.getEntriesByType('resource').map((e) => e.name).find((n) => /\/src\/audio\/index\.ts/.test(n)) || '/src/audio/index.ts';
    const { audio } = await import(url);
    window.__fkAudio = audio;
    return { state: audio.state(), has: !!audio.engine() };
  });
  assert(a.state === 'running' && a.has, `audio unlocks on the first touch (${a.state})`);
  // iOS failure mode: the context says 'running' but its clock has stopped (no sound until relaunch).
  await page.evaluate(() => {
    const ac = window.__fkAudio.engine().ac;
    window.__fkOldCtx = ac;
    const t = ac.currentTime;
    Object.defineProperty(ac, 'currentTime', { configurable: true, get: () => t });
  });
  await page.waitForTimeout(2600);
  await page.touchscreen.tap(200, 600);
  await page.waitForTimeout(600);
  const b = await page.evaluate(() => {
    const e = window.__fkAudio.engine();
    return { replaced: !!e && e.ac !== window.__fkOldCtx, state: window.__fkAudio.state(), oldState: window.__fkOldCtx.state };
  });
  assert(b.replaced && b.state === 'running' && b.oldState === 'closed', `a running context with a stopped clock is replaced on the next touch (${JSON.stringify(b)})`);
  // A healthy context is never replaced.
  await page.waitForTimeout(2600);
  await page.touchscreen.tap(200, 600);
  const d = await page.evaluate(() => {
    const e = window.__fkAudio.engine();
    const keep = e.ac;
    return new Promise((r) => setTimeout(() => r(window.__fkAudio.engine().ac === keep), 2600));
  });
  await page.touchscreen.tap(200, 600);
  assert(d, 'a healthy context is kept');
  await ctx.close();
}

async function quota(browser) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(URL + '?seed=23&fresh=1&skiptitle', { waitUntil: 'load' });
  await page.waitForFunction(() => window.__fk && window.__fk.sim, null, { timeout: 30000 });
  await page.waitForTimeout(500);
  const r = await page.evaluate(() => {
    const key = 'frostkettle.save.seed23';
    __fk.cheat.save();
    localStorage.setItem(key + '.bak', localStorage.getItem(key)); // a backup exists
    __fk.sim.state.embers += 777;
    // Simulate a nearly full store: any write that would keep two full copies fails.
    const orig = Storage.prototype.setItem;
    let throws = 0;
    Storage.prototype.setItem = function (k, v) {
      if (k.startsWith('frostkettle.save.') && this.getItem(key + '.bak') !== null) {
        throws++;
        const e = new DOMException('The quota has been exceeded.', 'QuotaExceededError');
        throw e;
      }
      return orig.call(this, k, v);
    };
    let ok = true;
    try {
      __fk.cheat.save();
    } catch {
      ok = false;
    }
    Storage.prototype.setItem = orig;
    const saved = JSON.parse(localStorage.getItem(key));
    return { ok, throws, embers: saved.state.embers, want: __fk.sim.state.embers, bak: localStorage.getItem(key + '.bak') !== null };
  });
  assert(r.ok, 'a QuotaExceededError from setItem never throws out of save()');
  assert(r.throws > 0 && r.embers === r.want, `the newest save still lands after a quota error (embers ${r.embers} = ${r.want}; backup dropped to make room: ${!r.bak})`);
  // the game keeps running
  const t0 = await page.evaluate(() => __fk.sim.state.time);
  await page.waitForTimeout(500);
  const t1 = await page.evaluate(() => __fk.sim.state.time);
  assert(t1 > t0 && errors.length === 0, 'the game keeps running after a quota error');
  await ctx.close();
}

(async () => {
  const browser = await chromium.launch({
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'],
  });
  try {
    const only = process.argv[2];
    if (!only || only === 'pacing') await pacing(browser);
    if (!only || only === 'input') await input(browser);
    if (!only || only === 'quota') await quota(browser);
    if (!only || only === 'context') await lostContext(browser);
    if (!only || only === 'audio') await audioWatchdog(browser);
  } finally {
    await browser.close();
  }
  if (failed) {
    console.log(`\n${failed} check(s) FAILED`);
    process.exit(1);
  }
  console.log('\nall iOS checks passed');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
