// Pad-label clearance e2e (Playwright, globally preinstalled). In Open Season, at 390x844 and 375x667,
// stands at the busiest pad spots and checks, from the real label textures and the real HUD layout:
//  - no visible pad label bubble overlaps a HUD button, pill, the quest chip or the orders tracker;
//  - no two visible pad label bubbles overlap each other.
// Usage: node tests/e2e/labels.cjs   (FK_URL=http://localhost:5173/  FK_SHOTS=/some/dir)

const { chromium } = require('playwright');
const fs = require('fs');
const os = require('os');
const path = require('path');

const URL = process.env.FK_URL || 'http://localhost:5173/';
const OUT = process.env.FK_SHOTS || path.join(os.tmpdir(), 'frostkettle-labels');
fs.mkdirSync(OUT, { recursive: true });

function assert(cond, msg) {
  if (!cond) throw new Error('ASSERT: ' + msg);
  console.log('ok -', msg);
}

// HUD the labels must stay out of (CSS selectors; anything zero-sized or hidden is ignored).
const HUD = ['.fk-pill', '.fk-btn', '.fk-quest', '.fk-ord', '.fk-ord-season'];

/** In the page: screen boxes (CSS px) of every visible pad-label bubble and every HUD element. */
function measure(hudSel) {
  const v = __fk.view;
  const cam = v.rig.camera;
  const W = innerWidth;
  const H = innerHeight;
  const labels = [];
  for (const pv of v.pads.values()) {
    const lm = pv.labelMesh;
    if (!pv.root.visible || !lm.visible) continue;
    const op = lm.material.opacity;
    const sc = lm.scale.x * pv.root.scale.x;
    if (op < 0.05 || sc < 0.05) continue;
    // The bubble's opaque extent on the label canvas (rows of the canvas with any alpha).
    const cv = pv.label.canvas;
    const img = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data;
    let y0 = cv.height;
    let y1 = -1;
    let x0 = cv.width;
    let x1 = -1;
    for (let y = 0; y < cv.height; y += 2) {
      for (let x = 0; x < cv.width; x += 2) {
        if (img[(y * cv.width + x) * 4 + 3] > 40) {
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
        }
      }
    }
    if (y1 < 0) continue;
    lm.updateMatrixWorld(true);
    const pw = lm.geometry.parameters.width;
    const ph = lm.geometry.parameters.height;
    let sx0 = Infinity;
    let sx1 = -Infinity;
    let sy0 = Infinity;
    let sy1 = -Infinity;
    for (const [cx, cy] of [[x0, y0], [x1, y0], [x0, y1], [x1, y1]]) {
      const p = new cam.position.constructor((cx / cv.width - 0.5) * pw, (0.5 - cy / cv.height) * ph, 0).applyMatrix4(lm.matrixWorld).project(cam);
      const px = (p.x * 0.5 + 0.5) * W;
      const py = (0.5 - p.y * 0.5) * H;
      sx0 = Math.min(sx0, px);
      sx1 = Math.max(sx1, px);
      sy0 = Math.min(sy0, py);
      sy1 = Math.max(sy1, py);
    }
    // Off screen entirely: not visible.
    if (sx1 < 0 || sx0 > W || sy1 < 0 || sy0 > H) continue;
    labels.push({ id: pv.def.id, x0: sx0, x1: sx1, y0: sy0, y1: sy1, op: +op.toFixed(2) });
  }
  const hud = [];
  for (const el of document.querySelectorAll(hudSel.join(','))) {
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    if (r.width === 0 || r.height === 0 || cs.visibility === 'hidden' || cs.display === 'none' || +cs.opacity < 0.05) continue;
    hud.push({ cls: el.className, x0: r.left, x1: r.right, y0: r.top, y1: r.bottom });
  }
  return { labels, hud, W };
}

const hit = (a, b, m = 1) => a.x0 + m < b.x1 && a.x1 - m > b.x0 && a.y0 + m < b.y1 && a.y1 - m > b.y0;

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  try {
    for (const [w, h] of [[390, 844], [375, 667]]) {
      const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
      const errors = [];
      page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
      for (let a = 0; a < 5; a++) {
        try {
          await page.goto(URL + '?seed=4&fresh=1&skiptitle=1', { waitUntil: 'load' });
          await page.waitForFunction(() => window.__fk && window.__fk.sim && window.__fk.cheat.lateOpenSeason, null, { timeout: 30000 });
          break;
        } catch (e) { if (a === 4) throw e; }
      }
      await page.evaluate(() => {
        __fk.cheat.quality(1);
        __fk.cheat.lateOpenSeason(false);
      });
      // Let any camera pans the new season starts play out (skipped), so the view follows the player.
      for (let k = 0, idle = 0; k < 120 && idle < 6; k++) {
        const busy = await page.evaluate(() => { const r = __fk.view.rig; if (r.panning) r.skipPan(); return r.panning; });
        idle = busy ? 0 : idle + 1;
        await page.waitForTimeout(300);
      }
      // Where the pads are: every visible, unbuilt pad; stand by each cluster (and at the camp centre).
      const spots = await page.evaluate(() => {
        const s = __fk.sim;
        const pads = s.data.pads.filter((p) => s.state.pads[p.id] && s.state.pads[p.id].visible && !s.state.pads[p.id].done);
        const out = [];
        for (const p of pads) {
          if (out.some((q) => Math.hypot(q[0] - p.x, q[1] - p.z) < 6)) continue;
          out.push([p.x, p.z + 1.5, p.id]);
          // Off to each side too, so the cluster's labels sit at the screen's left and right edges.
          out.push([p.x + 5, p.z + 1.5, p.id + '@E'], [p.x - 5, p.z + 1.5, p.id + '@W']);
        }
        const h = s.data.camp.hearth;
        out.push([h.x, h.z + 3, 'camp']);
        return { pads: pads.length, spots: out };
      });
      assert(spots.pads > 0, `${w}x${h}: Open Season shows upgrade pads (${spots.pads})`);
      let checked = 0;
      for (const [x, z, name] of spots.spots) {
        await page.evaluate(([x, z]) => {
          __fk.cheat.teleport(x, z);
          __fk.view.rig.snap(x, z);
        }, [x, z]);
        // Let the camera settle, the pads pop in and the declutter fades finish.
        await page.waitForTimeout(1200);
        await page.waitForFunction(() => {
          const c = __fk.view.rig.camera.position;
          const prev = window.__fkCam || [0, 0, 0];
          window.__fkCam = [c.x, c.y, c.z];
          return !__fk.view.rig.panning && Math.hypot(c.x - prev[0], c.y - prev[1], c.z - prev[2]) < 0.005;
        }, null, { timeout: 10000, polling: 200 }).catch(() => {});
        await page.waitForFunction(() => [...__fk.view.pads.values()].every((pv) => !pv.root.visible || (Math.abs(pv.dScale - pv.declutter) < 0.02 && Math.abs(pv.root.scale.x - 1) < 0.02)), null, { timeout: 8000 }).catch(() => {});
        // Several frames: the checks hold on every one, and no label blinks on and off between them.
        const samples = [];
        for (let k = 0; k < 4; k++) {
          samples.push(await page.evaluate(measure, HUD));
          await page.waitForTimeout(150);
        }
        const m = samples[0];
        const clashes = new Set();
        const clipped = new Set();
        const pairs = new Set();
        for (const q of samples) {
          for (const l of q.labels) for (const r of q.hud) if (hit(l, r)) clashes.add(`${l.id} under ${String(r.cls).split(' ')[0]}`);
          // Wholly inside the screen horizontally (labels near an edge slide inwards).
          for (const l of q.labels) if (l.x0 < -1 || l.x1 > q.W + 1) clipped.add(`${l.id} [${Math.round(l.x0)}..${Math.round(l.x1)}]`);
          for (let i = 0; i < q.labels.length; i++) for (let j = i + 1; j < q.labels.length; j++) if (hit(q.labels[i], q.labels[j], 2)) pairs.add(`${q.labels[i].id}+${q.labels[j].id}`);
        }
        const ids = samples.map((q) => q.labels.map((l) => l.id).sort().join(','));
        if (process.env.FK_DEBUG) console.log(name, JSON.stringify(m.labels.map((l) => [l.id, Math.round(l.x0), Math.round(l.x1), Math.round(l.y0), Math.round(l.y1), l.op])));
        await page.screenshot({ path: path.join(OUT, `labels-${w}x${h}-${name}.png`) });
        assert(clashes.size === 0, `${w}x${h} at ${name}: ${m.labels.length} pad labels, none under the HUD (${m.hud.length} HUD boxes)${clashes.size ? ' — ' + [...clashes].join(', ') : ''}`);
        assert(pairs.size === 0, `${w}x${h} at ${name}: no two pad labels overlap${pairs.size ? ' — ' + [...pairs].join(', ') : ''}`);
        assert(ids.every((x) => x === ids[0]), `${w}x${h} at ${name}: labels hold steady over 4 frames (${ids.join(' | ')})`);
        assert(clipped.size === 0, `${w}x${h} at ${name}: every pad label fully on screen${clipped.size ? ' — ' + [...clipped].join(', ') : ''}`);
        if (name !== 'camp' && !name.includes('@')) assert(m.labels.some((l) => l.id === name), `${w}x${h} at ${name}: the pad the player stands by keeps its label`);
        checked += m.labels.length;
      }
      assert(checked > 0, `${w}x${h}: labels were on screen to check (${checked})`);
      assert(errors.length === 0, `${w}x${h}: no page errors (` + errors.slice(0, 3).join(' | ') + ')');
      await page.close();
    }
    console.log('labels OK');
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
