// Layout audit: nothing in the world may visibly stand inside something else, inside a frost wall or a
// palisade, on a conveyor or a walk lane, or hidden behind a tall building from the fixed camera.
// Footprints here are VISUAL radii (how big the model looks), not collision solids.
import { beforeAll, describe, expect, it } from 'vitest';
import { ALL_MECHANICS, FLAT_DECOR, FOOTPRINT, FROST_SOLID_HALF, GAME_DATA, NATURAL_DECOR, PROP_SOLID, TOLERANCE, segDist, tentLevel, wallGoneBy, wallSolids, withMechanics, edgeCircles } from '../src/data';
import { fitBoxes, HEARTH_FOOTPRINT, HEARTH_SOLID_R, MODEL_FOOTPRINT, TENT_SOLID_R } from '../src/data/footprint';
import type { CounterDef, GameData, Vec2 } from '../src/data';
import { Sim } from '../src/sim';
import { queueSlotPos } from '../src/sim/agents';
import { startFinale } from '../src/sim/finale';
import { badGap, gapProblems, type GapSolid } from '../src/data/clearance';
import { labelledSolids } from './gaps';

/** The configuration under audit (both the shipped one, mechanics off, and every mechanic on). */
let D: GameData = GAME_DATA;

const R = (m: string, fallback = 0.8) => FOOTPRINT[m] ?? fallback;
/** Buildings that need 1.5 m of clear ground to pads/counters/conveyors and hide what stands behind them. */
const TALL = new Set(['cabin', 'smokehouse', 'greatKitchen', 'sawmill', 'beacon', 'forge']);

interface Thing { id: string; kind: string; x: number; z: number; r: number; natural: boolean; group?: string }

function things(): Thing[] {
  const out: Thing[] = [];
  for (const s of D.stations) {
    const m = (s as { model?: string }).model ?? s.type;
    out.push({ id: s.id, kind: m, x: s.x, z: s.z, r: R(m, 1), natural: false, group: s.type === 'counter' ? 'counter' : 'station' });
  }
  for (const d of D.decor) {
    if (FLAT_DECOR.has(d.model)) continue;
    out.push({ id: d.id, kind: d.model, x: d.x, z: d.z, r: R(d.model) * (d.scale ?? 1), natural: NATURAL_DECOR.has(d.model), group: 'decor' });
  }
  for (const a of D.dressing) for (const l of a.landmarks) out.push({ id: `lm:${a.area}:${l.prop}@${l.x},${l.z}`, kind: l.prop, x: l.x, z: l.z, r: R(l.prop, 0.6), natural: false, group: 'decor' });
  D.camp.tentSpots.forEach((t, i) => out.push({ id: `tent${i}`, kind: 'tent', x: t.x, z: t.z, r: FOOTPRINT.tent, natural: false }));
  for (const p of D.pads) out.push({ id: p.id, kind: 'pad', x: p.x, z: p.z, r: FOOTPRINT.pad, natural: false, group: 'pad' });
  return out;
}

/** A pad and the thing it builds/hires/unlocks may share a spot (the pad disappears when the building appears). */
function padBuilds(padId: string, otherId: string): boolean {
  const def = D.pads.find((p) => p.id === padId);
  if (!def) return false;
  return def.effects.some((e) => (e as { id?: string }).id === otherId || (e as { helper?: string }).helper === otherId
    || ((e as { ids?: string[] }).ids ?? []).includes(otherId));
}
const linkIds = (l: (typeof D.links)[number]) => new Set([l.from, l.to, l.id]);

export function findProblems(): string[] {
  const all = things();
  const bad: string[] = [];
  const TOL = TOLERANCE;
  const at = (t: Thing) => `(${t.x.toFixed(1)}, ${t.z.toFixed(1)})`;
  // 1. Things inside each other.
  for (let i = 0; i < all.length; i++) {
    for (let j = i + 1; j < all.length; j++) {
      const a = all[i];
      const b = all[j];
      if (a.natural && b.natural) continue;
      if (a.group === 'pad' && b.group === 'pad' && Math.hypot(a.x - b.x, a.z - b.z) < 0.05) continue;
      if ((a.group === 'pad' && padBuilds(a.id, b.id)) || (b.group === 'pad' && padBuilds(b.id, a.id))) continue;
      const d = Math.hypot(a.x - b.x, a.z - b.z);
      // Buildings keep 1.5 m of clear ground to pads and counters.
      const gap = (TALL.has(a.kind) && (b.group === 'pad' || b.group === 'counter')) || (TALL.has(b.kind) && (a.group === 'pad' || a.group === 'counter')) ? 1.5 : 0;
      const pen = a.r + b.r + gap - d;
      if (pen > TOL) bad.push(`${a.kind}:${a.id} x ${b.kind}:${b.id} overlap ${pen.toFixed(2)} m at ${at(a)}`);
    }
  }
  // 2. Frost walls (the ice plugging a closed gateway): nothing stands in the ice block.
  for (const w of D.walls) {
    for (const t of all) {
      // The gateway's own arch frames the ice plug.
      if (t.kind === 'woodenArch') continue;
      for (let k = 0; k + 1 < w.points.length; k++) {
        const d = segDist(t.x, t.z, w.points[k], w.points[k + 1]);
        const pen = t.r + FROST_SOLID_HALF + 0.2 - d;
        if (pen > TOL) {
          bad.push(`frostWall:${w.id} x ${t.kind}:${t.id} overlap ${pen.toFixed(2)} m at ${at(t)}`);
          break;
        }
      }
    }
  }
  // 3. Palisades/fences (solid, gaps cut out).
  for (const b of wallSolids(D.dressing)) {
    for (const t of all) {
      if (t.natural) continue;
      const dx = Math.max(Math.abs(t.x - b.x) - b.hw, 0);
      const dz = Math.max(Math.abs(t.z - b.z) - b.hd, 0);
      const pen = t.r - Math.hypot(dx, dz);
      if (pen > TOL + 0.1) bad.push(`palisade@(${b.x.toFixed(1)}, ${b.z.toFixed(1)}) x ${t.kind}:${t.id} overlap ${pen.toFixed(2)} m`);
    }
  }
  // 4. Conveyors (0.7 m wide) keep clear of everything but their own ends (and 1.5 m from buildings).
  for (const l of D.links) {
    const own = linkIds(l);
    for (const t of all) {
      if (t.natural || own.has(t.id) || (t.group === 'pad' && (padBuilds(t.id, l.id) || padBuilds(t.id, l.from) || padBuilds(t.id, l.to)))) continue;
      let d = Infinity;
      for (let k = 0; k + 1 < l.path.length; k++) d = Math.min(d, segDist(t.x, t.z, l.path[k], l.path[k + 1]));
      const pen = t.r + 0.35 + (TALL.has(t.kind) ? 1.5 : 0) - d;
      if (pen > TOL) bad.push(`conveyor:${l.id} x ${t.kind}:${t.id} overlap ${pen.toFixed(2)} m at ${at(t)}`);
    }
  }
  // 5. Pads stay off the walk lanes (dressing paths).
  for (const a of D.dressing) {
    for (const p of a.paths) {
      for (const t of all) {
        if (t.group !== 'pad') continue;
        for (let k = 0; k + 1 < p.points.length; k++) {
          const A: Vec2 = { x: p.points[k][0], z: p.points[k][1] };
          const B: Vec2 = { x: p.points[k + 1][0], z: p.points[k + 1][1] };
          const pen = t.r + p.width / 2 - segDist(t.x, t.z, A, B);
          if (pen > TOL) {
            bad.push(`path@${a.area} x pad:${t.id} overlap ${pen.toFixed(2)} m at ${at(t)}`);
            break;
          }
        }
      }
    }
  }
  // 6. Hidden from the camera (south, ~50°): no pad or station just north of a tall building.
  for (const b of all) {
    if (!TALL.has(b.kind)) continue;
    for (const t of all) {
      if (t === b || (t.group !== 'pad' && t.group !== 'station' && t.group !== 'counter')) continue;
      if (t.group === 'pad' && padBuilds(t.id, b.id)) continue;
      const behind = b.z - t.z;
      if (behind > 0 && behind < b.r + 3 && Math.abs(t.x - b.x) < b.r * 0.8) bad.push(`hidden: ${t.kind}:${t.id} behind ${b.kind}:${b.id} at ${at(t)}`);
    }
  }
  // 7. Readable fronts (notice boards, sign boards, market stalls) face the south camera (within 60°).
  const READABLE = new Set(['noticeBoard', 'signBoard', 'marketStall']);
  const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
  for (const s of D.stations) if (READABLE.has((s as { model: string }).model) && Math.abs(wrap(s.rot ?? 0)) > Math.PI / 3) bad.push(`edge-on: ${s.id} rot ${s.rot}`);
  for (const d of D.decor) if (READABLE.has(d.model) && Math.abs(wrap(d.rot ?? 0)) > Math.PI / 3) bad.push(`edge-on: ${d.id} rot ${d.rot}`);
  for (const a of D.dressing) for (const l of a.landmarks) if (READABLE.has(l.prop) && Math.abs(wrap(l.yaw ?? 0)) > Math.PI / 3) bad.push(`edge-on: ${l.prop}@${l.x},${l.z}`);
  // 7b. Counters serve towards their queue; cabin doors face the camera's half of the compass or the Hearth.
  // (Models face +z at rot 0; rot θ turns the front to (sin θ, cos θ).)
  const front = (rot: number) => ({ x: Math.sin(rot), z: Math.cos(rot) });
  for (const s of D.stations) {
    if (s.type !== 'counter') continue;
    const f = front(s.rot ?? 0);
    const q = (s as CounterDef).queueDir;
    if (f.x * q.x + f.z * q.z < Math.cos(Math.PI / 6)) bad.push(`counter back to front: ${s.id} rot ${s.rot} queue ${q.x},${q.z}`);
  }
  for (const d of D.decor) {
    if (d.model !== 'cabin') continue;
    const f = front(d.rot ?? 0);
    const hx = D.camp.hearth.x - d.x;
    const hz = D.camp.hearth.z - d.z;
    const toHearth = (f.x * hx + f.z * hz) / Math.hypot(hx, hz);
    if (f.z < 0 && toHearth < Math.cos(Math.PI / 3)) bad.push(`cabin door hidden: ${d.id} rot ${d.rot}`);
  }
  // 8. Pads that can show at the same time stand ≥ 3 m apart (their labels must not overlap).
  const req = new Map(D.pads.map((p) => [p.id, p.requires] as const));
  const after = (a: string, b: string, seen = new Set<string>()): boolean => {
    if (seen.has(a)) return false;
    seen.add(a);
    return (req.get(a) ?? []).some((r) => r === b || after(r, b, seen));
  };
  for (let i = 0; i < D.pads.length; i++) {
    for (let j = i + 1; j < D.pads.length; j++) {
      const a = D.pads[i];
      const b = D.pads[j];
      const d = Math.hypot(a.x - b.x, a.z - b.z);
      if (d < 0.05 || d >= 3.0 || after(a.id, b.id) || after(b.id, a.id)) continue;
      bad.push(`labels: ${a.id} x ${b.id} only ${d.toFixed(2)} m apart`);
    }
  }
  return bad;
}

/** Solid boxes of every drawn wall, fence and solid natural edge, tagged with the polyline they belong to. */
function drawnWallBoxes(): { x: number; z: number; hw: number; hd: number; owner: string }[] {
  const out: { x: number; z: number; hw: number; hd: number; owner: string }[] = [];
  D.dressing.forEach((a, ai) => {
    a.walls.forEach((w, wi) => {
      for (const b of wallSolids([{ ...a, walls: [w], edges: [] }])) out.push({ ...b, owner: `${a.area}:wall${ai}.${wi}` });
    });
    (a.edges ?? []).forEach((e, ei) => {
      for (const b of wallSolids([{ ...a, walls: [], edges: [e] }])) out.push({ ...b, owner: `${a.area}:edge${ai}.${ei}` });
    });
  });
  return out;
}
const boxDist = (x: number, z: number, b: { x: number; z: number; hw: number; hd: number }) =>
  Math.hypot(Math.max(Math.abs(x - b.x) - b.hw, 0), Math.max(Math.abs(z - b.z) - b.hd, 0));

/** Sample points inside an area's main rect (1.5 m in from its edges), skipping solids. */
function samples(sim: Sim, area: string): Vec2[] {
  const r = D.areas.find((a) => a.id === area)!.rects[0];
  const nav = sim.navGrid();
  const out: Vec2[] = [];
  for (let x = r.x0 + 1.5; x <= r.x1 - 1.5; x += 1.0) for (let z = r.z0 + 1.5; z <= r.z1 - 1.5; z += 1.0) if (nav.isFree(x, z)) out.push({ x, z });
  return out;
}

const CONFIGS: [string, GameData][] = [
  // Only the shipped configuration is audited: the yards are laid out for all five mechanics, and the
  // no-blank-screen rule relies on their props (the mechanics-off data is covered by mechflags.test.ts).
  ['shipped (all mechanics on)', GAME_DATA],
];
for (const [name, data] of CONFIGS) describe(`world layout: ${name}`, () => {
  beforeAll(() => {
    D = data;
  });
  it('walls are the only blockers: closed yards are sealed by their frost walls, the valley by its barrier', () => {
    const sim = new Sim(D, { seed: 1 });
    const start = D.playerStart;
    const levels = [...new Set(D.areas.map((a) => a.hearth))].sort((a, b) => a - b);
    for (const level of levels) {
      sim.setHearth(level);
      const reach = sim.navGrid().reach(start.x, start.z);
      expect(reach.escaped, `level ${level}: the world leaks past the outer barrier`).toBe(false);
      for (const a of D.areas) {
        const pts = samples(sim, a.id);
        const n = pts.filter((q) => reach.at(q.x, q.z)).length;
        if (a.hearth <= level) expect(n / Math.max(1, pts.length), `level ${level}: ${a.id} open and reachable`).toBeGreaterThan(0.85);
        else expect(n, `level ${level}: ${a.id} still sealed`).toBe(0);
      }
    }
  });

  it('every wall end meets another solid, a frost wall, a counter or a gateway post; no narrow openings', () => {
    const boxes = drawnWallBoxes();
    const counters = D.stations.filter((st) => st.type === 'counter') as CounterDef[];
    const posts = D.gates.flatMap((g) => [g.a, g.b]);
    const bad: string[] = [];
    const ends: { x: number; z: number; owner: string }[] = [];
    D.dressing.forEach((a, ai) => {
      a.walls.forEach((w, wi) => {
        for (const q of [w.points[0], w.points[w.points.length - 1]]) ends.push({ x: q[0], z: q[1], owner: `${a.area}:wall${ai}.${wi}` });
      });
      (a.edges ?? []).forEach((e, ei) => {
        const closed = e.points.length > 2 && e.points[0][0] === e.points[e.points.length - 1][0] && e.points[0][1] === e.points[e.points.length - 1][1];
        if (!closed) for (const q of [e.points[0], e.points[e.points.length - 1]]) ends.push({ x: q[0], z: q[1], owner: `${a.area}:edge${ai}.${ei}` });
      });
    });
    for (const e of ends) {
      const ok =
        boxes.some((b) => b.owner !== e.owner && boxDist(e.x, e.z, b) < 0.5) ||
        D.walls.some((w) => w.points.some((q, k) => k > 0 && segDist(e.x, e.z, w.points[k - 1], q) < 0.5)) ||
        counters.some((c) => Math.hypot(c.x - e.x, c.z - e.z) < 1.8) ||
        posts.some((q) => Math.hypot(q.x - e.x, q.z - e.z) < 0.5);
      if (!ok) bad.push(`dangling ${e.owner} end at (${e.x.toFixed(1)}, ${e.z.toFixed(1)})`);
    }
    // No opening between two different walls narrower than the player can pass (counter gaps are filled).
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i];
        const b = boxes[j];
        if (a.owner === b.owner) continue;
        const gx = Math.max(Math.abs(a.x - b.x) - a.hw - b.hw, 0);
        const gz = Math.max(Math.abs(a.z - b.z) - a.hd - b.hd, 0);
        const gap = Math.hypot(gx, gz);
        if (gap > 0.05 && gap < 1.2) {
          const mx = (a.x + b.x) / 2;
          const mz = (a.z + b.z) / 2;
          if (!counters.some((c) => Math.hypot(c.x - mx, c.z - mz) < 2.0)) bad.push(`narrow ${gap.toFixed(2)} m gap between ${a.owner} and ${b.owner} near (${mx.toFixed(1)}, ${mz.toFixed(1)})`);
        }
      }
    }
    // Drawn = solid: every natural edge blocks (no drawn-only boundaries); every frost wall spans a gateway.
    for (const a of D.dressing) for (const e of a.edges ?? []) if (!e.solid) bad.push(`${a.area} ${e.kind} edge is drawn but not solid`);
    for (const w of D.walls) {
      const g = D.gates.find((x) => x.area === w.area);
      if (!g || Math.hypot(g.a.x - w.points[0].x, g.a.z - w.points[0].z) > 0.01) bad.push(`frost wall ${w.id} does not plug its gateway`);
    }
    expect(bad).toEqual([]);
  });

  it('every station, pad and node can be reached on the nav map once its area is open', () => {
    const sim = new Sim(D, { seed: 1 });
    sim.setHearth(Math.max(...D.areas.map((a) => a.hearth)));
    for (const p of D.pads) if (!p.group) sim.completePad(p.id);
    const reach = sim.navGrid().reach(D.playerStart.x, D.playerStart.z);
    const bad: string[] = [];
    const ring = (x: number, z: number, r0: number, r1: number) => {
      for (let rr = r0; rr <= r1; rr += 0.25) {
        for (let k = 0; k < 24; k++) {
          const a = (k / 24) * Math.PI * 2;
          if (reach.at(x + Math.cos(a) * rr, z + Math.sin(a) * rr)) return true;
        }
      }
      return false;
    };
    for (const st of D.stations) if (!ring(st.x, st.z, 0.3, st.reach - 0.1)) bad.push(`station ${st.id} unreachable`);
    // Pads are stood on before their building exists.
    const bare = new Sim(D, { seed: 1 });
    bare.setHearth(Math.max(...D.areas.map((a) => a.hearth)));
    const r2 = bare.navGrid().reach(D.playerStart.x, D.playerStart.z);
    for (const p of D.pads) {
      let ok = false;
      for (let k = 0; k < 12 && !ok; k++) ok = r2.at(p.x + Math.cos(k) * 0.6, p.z + Math.sin(k) * 0.6) || r2.at(p.x, p.z);
      if (!ok) bad.push(`pad ${p.id} unreachable`);
    }
    expect(bad).toEqual([]);
  });

  it('no blank screen: every camera view (10 x 20 m) of reachable ground shows at least 5 drawn things', () => {
    // Weights: a station, prop, pad, tent plot or landmark = 1; each 2 m of wall = 1; a clutter patch = 2;
    // a waiting Icebound = 0.5; the tree line = 0.3 per trunk. Yards score 10-40; the open rink centre ~6.
    const MIN = 5;
    const sim = new Sim(D, { seed: 1 });
    sim.setHearth(Math.max(...D.areas.map((a) => a.hearth)));
    const reach = sim.navGrid().reach(D.playerStart.x, D.playerStart.z);
    const pts: { x: number; z: number; w: number }[] = [];
    for (const st of D.stations) pts.push({ x: st.x, z: st.z, w: 1 });
    for (const d of D.decor) if (!FLAT_DECOR.has(d.model)) pts.push({ x: d.x, z: d.z, w: 1 });
    for (const p of D.pads) pts.push({ x: p.x, z: p.z, w: 1 });
    for (const t of D.camp.tentSpots) pts.push({ x: t.x, z: t.z, w: 1 });
    for (const c of D.stations) {
      if (c.type !== 'counter') continue;
      for (let i = 0; i < (c as CounterDef).queueLen * 0.6; i++) pts.push({ ...queueSlotPos(c as CounterDef, i), w: 0.5 });
    }
    for (const a of D.dressing) {
      for (const l of a.landmarks) pts.push({ x: l.x, z: l.z, w: 1 });
      for (const c of a.clutterZones) pts.push({ x: c.x, z: c.z, w: 2 });
    }
    for (const b of wallSolids(D.dressing)) {
      const n = Math.max(1, Math.round(Math.max(b.hw, b.hd)));
      for (let k = 0; k < n; k++) pts.push(b.hw > b.hd ? { x: b.x - b.hw + (k + 0.5) * ((2 * b.hw) / n), z: b.z, w: 1 } : { x: b.x, z: b.z - b.hd + (k + 0.5) * ((2 * b.hd) / n), w: 1 });
    }
    for (const c of edgeCircles(D.dressing)) pts.push({ x: c.x, z: c.z, w: 0.3 });
    const blank: string[] = [];
    for (let x = D.bounds.x0; x <= D.bounds.x1; x += 3) for (let z = D.bounds.z0; z <= D.bounds.z1; z += 3) {
      if (!reach.at(x, z)) continue;
      let n = 0;
      for (const p of pts) if (Math.abs(p.x - x) <= 5 && Math.abs(p.z - z) <= 10) n += p.w;
      if (n < MIN) blank.push(`(${x.toFixed(0)}, ${z.toFixed(0)}) shows ${n.toFixed(1)}`);
    }
    expect(blank).toEqual([]);
  });

  it('the fringe: an organic tree line hugging the valley; obstacles solid where drawn, 2 m lanes, clear of walls', () => {
    const camp = D.dressing.find((a) => a.area === 'camp')!;
    const line = (camp.edges ?? []).filter((e) => e.kind === 'trees');
    expect(line.length).toBeGreaterThanOrEqual(1);
    expect(line[0].solid).toBe(true);
    expect(line[0].points.length, 'many short legs').toBeGreaterThan(60);
    // Hugs the valley: no reachable point is more than 14 m from something the yards, crowds or lanes need.
    const fr = D.decor.filter((d) => d.id.startsWith('fringe'));
    expect(fr.length).toBeGreaterThan(30);
    const walls = wallSolids(D.dressing.map((a) => ({ ...a, edges: [] })));
    for (const d of fr) {
      if (FLAT_DECOR.has(d.model)) continue;
      expect(d.solid, `${d.id} ${d.model} solid`).toBeDefined();
      const near = Math.min(...walls.map((b) => Math.hypot(Math.max(Math.abs(d.x - b.x) - b.hw, 0), Math.max(Math.abs(d.z - b.z) - b.hd, 0))));
      expect(near, `${d.id} keeps 1.5 m from walls`).toBeGreaterThanOrEqual(1.5);
    }
  });

  it('every gateway arch stands on its gate midpoint, facing along the path; lamp posts flank it symmetrically', () => {
    const arches = D.dressing.flatMap((a) => a.landmarks.filter((l) => l.prop === 'woodenArch'));
    const posts = D.dressing.flatMap((a) => a.landmarks.filter((l) => l.prop === 'lampPost'));
    for (const g of D.gates) {
      const mx = (g.a.x + g.b.x) / 2;
      const mz = (g.a.z + g.b.z) / 2;
      const arch = arches.find((l) => Math.hypot(l.x - mx, l.z - mz) < 3);
      if (g.area === 'beaconPeak') continue; // the peak's gateway is the open mountain pass (no arch)
      expect(arch, `${g.area} arch`).toBeDefined();
      expect(Math.hypot(arch!.x - mx, arch!.z - mz), `${g.area} arch off its gate`).toBeLessThanOrEqual(0.2);
      // A gate along x (path along z) has yaw 0; along z, yaw pi/2 (mod pi).
      const alongX = Math.abs(g.b.x - g.a.x) > Math.abs(g.b.z - g.a.z);
      const yaw = (((arch!.yaw ?? 0) % Math.PI) + Math.PI) % Math.PI;
      expect(Math.abs(yaw - (alongX ? 0 : Math.PI / 2)), `${g.area} arch yaw`).toBeLessThan(0.05);
      // Lamp posts within 4 m of the gate come in mirrored pairs about its centre line.
      for (const p of posts.filter((q) => Math.hypot(q.x - mx, q.z - mz) < 4)) {
        const mirror = alongX ? { x: 2 * mx - p.x, z: p.z } : { x: p.x, z: 2 * mz - p.z };
        expect(posts.some((q) => Math.hypot(q.x - mirror.x, q.z - mirror.z) < 0.2), `${g.area} lamp post at (${p.x}, ${p.z}) has no mirror`).toBe(true);
      }
    }
  });

  it('every gate has an arch and a path', () => {
    for (const a of D.areas) {
      if (a.id === 'camp' || a.id === 'beaconPeak' || a.id === 'kettleYard') continue;
      const gate = a.rects[1];
      expect(gate, a.id).toBeDefined();
      const d = D.dressing.find((x) => x.area === a.id)!;
      const inGate = (x: number, z: number) => x >= gate.x0 - 1 && x <= gate.x1 + 1 && z >= gate.z0 - 1 && z <= gate.z1 + 1;
      expect(d.landmarks.some((l) => l.prop === 'woodenArch' && inGate(l.x, l.z)), `${a.id} arch`).toBe(true);
      expect(d.paths.some((p) => p.points.some(([x, z]) => inGate(x, z))), `${a.id} path`).toBe(true);
    }
  });

  it('has no clipping, no wall/conveyor/lane intrusions and nothing hidden behind buildings', () => {
    const bad = findProblems();
    if (bad.length) (globalThis as any).process?.stdout?.write?.(`LAYOUT ${bad.length} problems\n${bad.join('\n')}\nEND\n`);
    expect(bad).toEqual([]);
  });
  it('the camp holds a village: every tent plot the housing needs (16) and 3 cabins', () => {
    expect(D.camp.tentSpots.length).toBe(D.camp.housing!.tentsPerLevel.at(-1));
    expect(D.decor.filter((d) => d.area === 'camp' && d.model === 'cabin').length).toBeGreaterThanOrEqual(3);
  });
  it('the Frozen Lake is a real rink: big open ice, holes on it, everything built on the shore', () => {
    const ice = D.mech.ice;
    if (!ice.length) return; // skating switched off in this configuration
    const onIce = (x: number, z: number) => ice.some((r) => x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1);
    const mats = D.mech.gripMats;
    const onMat = (x: number, z: number) => mats.some((g) => Math.hypot(g.x - x, g.z - z) < g.r);
    // 1. Every ice-fishing hole is on the ice, standing on a grip mat that covers where one fishes from.
    const holes = D.stations.filter((s) => s.type === 'node' && s.tag === 'iceHole');
    expect(holes.length).toBeGreaterThanOrEqual(9);
    for (const h of holes) {
      expect(onIce(h.x, h.z), `${h.id} on the ice`).toBe(true);
      const g = mats.find((m) => Math.hypot(m.x - h.x, m.z - h.z) < 0.3);
      expect(g && g.r >= (h.solid && 'r' in h.solid ? h.solid.r : 0.5) + 0.6, `${h.id} grip mat`).toBe(true);
    }
    // 2. Nothing else built on the ice (stations, pads, decor, landmarks, tents, clutter, conveyors).
    const bad: string[] = [];
    const overIce = (x: number, z: number, r: number) =>
      [[0, 0], [r, 0], [-r, 0], [0, r], [0, -r]].some(([dx, dz]) => onIce(x + dx * 0.8, z + dz * 0.8));
    for (const t of things()) {
      if (t.kind === 'iceHole' || FLAT_DECOR.has(t.kind)) continue;
      if (overIce(t.x, t.z, t.r)) bad.push(`${t.kind}:${t.id} on the rink`);
    }
    for (const a of D.dressing) for (const c of a.clutterZones) if (overIce(c.x, c.z, 0) || ice.some((r) => c.x - c.w / 2 < r.x1 && c.x + c.w / 2 > r.x0 && c.z - c.d / 2 < r.z1 && c.z + c.d / 2 > r.z0)) bad.push(`clutter ${c.theme} on the rink`);
    for (const l of D.links) for (const q of l.path) if (onIce(q.x, q.z)) bad.push(`conveyor ${l.id} on the rink`);
    for (const v of D.mech.villagers) if (onIce(v.x, v.z)) bad.push(`villager ${v.id} on the rink`);
    expect(bad).toEqual([]);
    // 3. At least ~14 x 12 m of connected, obstacle-free skating ice (no holes, grip mats or solids).
    const solids = [...D.stations.flatMap((s) => (s.solid ? [{ x: s.x, z: s.z, r: 'r' in s.solid ? s.solid.r : Math.hypot(s.solid.hw, s.solid.hd) }] : []))];
    const cell = 0.25;
    const x0 = Math.min(...ice.map((r) => r.x0));
    const z0 = Math.min(...ice.map((r) => r.z0));
    const nx = Math.ceil((Math.max(...ice.map((r) => r.x1)) - x0) / cell);
    const nz = Math.ceil((Math.max(...ice.map((r) => r.z1)) - z0) / cell);
    const free = (i: number, j: number) => {
      const x = x0 + (i + 0.5) * cell;
      const z = z0 + (j + 0.5) * cell;
      return onIce(x, z) && !onMat(x, z) && !solids.some((s) => Math.hypot(s.x - x, s.z - z) < s.r + 0.4);
    };
    const seen = new Uint8Array(nx * nz);
    let best = { n: 0, w: 0, d: 0 };
    for (let j0 = 0; j0 < nz; j0++) for (let i0 = 0; i0 < nx; i0++) {
      if (seen[j0 * nx + i0] || !free(i0, j0)) continue;
      const stack = [[i0, j0]];
      seen[j0 * nx + i0] = 1;
      let n = 0, mi = i0, Mi = i0, mj = j0, Mj = j0;
      while (stack.length) {
        const [i, j] = stack.pop()!;
        n++;
        mi = Math.min(mi, i); Mi = Math.max(Mi, i); mj = Math.min(mj, j); Mj = Math.max(Mj, j);
        for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const a = i + di, b = j + dj;
          if (a < 0 || b < 0 || a >= nx || b >= nz || seen[b * nx + a] || !free(a, b)) continue;
          seen[b * nx + a] = 1;
          stack.push([a, b]);
        }
      }
      if (n > best.n) best = { n, w: (Mi - mi + 1) * cell, d: (Mj - mj + 1) * cell };
    }
    const area = best.n * cell * cell;
    if ((globalThis as any).process?.env?.RINK) (globalThis as any).process.stdout.write(`RINK open ice ${best.w} x ${best.d} m, ${area} m2\n`);
    expect(Math.max(best.w, best.d), `open ice ${best.w} x ${best.d}`).toBeGreaterThanOrEqual(14);
    expect(Math.min(best.w, best.d), `open ice ${best.w} x ${best.d}`).toBeGreaterThanOrEqual(12);
    expect(area, 'open ice area').toBeGreaterThanOrEqual(150);
    // ...and it really is one open sheet: a 14 x 12 m window (either way round) with nothing in it.
    const ps = new Int32Array((nx + 1) * (nz + 1));
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      ps[(j + 1) * (nx + 1) + i + 1] = (free(i, j) ? 1 : 0) + ps[j * (nx + 1) + i + 1] + ps[(j + 1) * (nx + 1) + i] - ps[j * (nx + 1) + i];
    }
    const window = (w: number, d: number) => {
      for (let j = 0; j + d <= nz; j++) for (let i = 0; i + w <= nx; i++) {
        const n = ps[(j + d) * (nx + 1) + i + w] - ps[j * (nx + 1) + i + w] - ps[(j + d) * (nx + 1) + i] + ps[j * (nx + 1) + i];
        if (n === w * d) return true;
      }
      return false;
    };
    expect(window(14 / cell, 12 / cell) || window(12 / cell, 14 / cell), 'a clear 14 x 12 m window of ice').toBe(true);
    // 4. Every lake station can be used from the shore or a grip mat (never only from bare ice).
    for (const s of D.stations) {
      if (s.area !== 'frozenLake') continue;
      let ok = false;
      for (let k = 0; k < 24 && !ok; k++) {
        const a = (k / 24) * Math.PI * 2;
        for (const d of [s.reach - 0.4, s.reach - 0.8]) {
          const x = s.x + Math.cos(a) * d;
          const z = s.z + Math.sin(a) * d;
          if (!onIce(x, z) || onMat(x, z)) ok = true;
        }
      }
      expect(ok, `${s.id} usable off the ice`).toBe(true);
    }
  });
  it('clipping classes: clutter vs stations/pads, wall posts vs pads, station zones vs walls, orphan solids', () => {
    const bad: string[] = [];
    const walls = wallSolids(D.dressing.map((a) => ({ ...a, edges: [] })));
    const bd = (x: number, z: number, b: { x: number; z: number; hw: number; hd: number }) => Math.hypot(Math.max(Math.abs(x - b.x) - b.hw, 0), Math.max(Math.abs(z - b.z) - b.hd, 0));
    // 1. Clutter zones (view scatter: rock piles, barrels) never cover a station, node, pad or landmark.
    for (const a of D.dressing) {
      for (const c of a.clutterZones) {
        const inZone = (x: number, z: number, r: number) => Math.abs(x - c.x) < c.w / 2 + r && Math.abs(z - c.z) < c.d / 2 + r;
        for (const st of D.stations) if (inZone(st.x, st.z, R((st as { model?: string }).model ?? '', 0.8) * 0.8)) bad.push(`clutter ${a.area}/${c.theme} on ${st.id}`);
        for (const p of D.pads) if (inZone(p.x, p.z, FOOTPRINT.pad * 0.8)) bad.push(`clutter ${a.area}/${c.theme} on ${p.id}`);
      }
      // Landmarks never stand on a station's or pad's footprint either (lamp posts on a fishing hole).
      for (const l of a.landmarks) {
        for (const st of D.stations) if (Math.hypot(st.x - l.x, st.z - l.z) < R((st as { model?: string }).model ?? '', 0.8) + 0.3) bad.push(`landmark ${l.prop} on ${st.id}`);
      }
    }
    // 2. Wall posts (drawn at every wall vertex and end) never stand on a pad.
    for (const a of D.dressing) for (const w of a.walls) for (const [x, z] of w.points) {
      for (const p of D.pads) if (Math.hypot(p.x - x, p.z - z) < FOOTPRINT.pad + 0.4) bad.push(`wall post (${x}, ${z}) on ${p.id}`);
    }
    for (const p of D.pads) for (const b of walls) if (bd(p.x, p.z, b) < FOOTPRINT.pad) bad.push(`wall through ${p.id}`);
    // Decor never stands on any pad (including pads that only appear later), not even by a tolerance.
    for (const p of D.pads) {
      for (const d of D.decor) {
        if (FLAT_DECOR.has(d.model) || d.id.startsWith('tree') || padBuilds(p.id, d.id)) continue;
        const gap = Math.hypot(d.x - p.x, d.z - p.z) - FOOTPRINT.pad - R(d.model) * (d.scale ?? 1);
        if (gap < 0.2) bad.push(`decor ${d.id} (${d.model}) on ${p.id} (clear by ${gap.toFixed(2)} m)`);
      }
    }
    // 3. A station's zone (its reach) is never cut by a wall: the player can stand all round its front.
    for (const st of D.stations) {
      if (st.type === 'counter' || st.type === 'node') continue;
      let cut = 0;
      for (let k = 0; k < 16; k++) {
        const ang = (k / 16) * Math.PI * 2;
        const x = st.x + Math.cos(ang) * (st.reach - 0.3);
        const z = st.z + Math.sin(ang) * (st.reach - 0.3);
        if (walls.some((b) => bd(x, z, b) < 0.2)) cut++;
      }
      if (cut > (st.type === 'shelf' ? 0 : 6)) bad.push(`${st.id}'s zone cut by a wall (${cut}/16)`);
    }
    expect(bad).toEqual([]);
  });

  it('drawn = solid: every solid prop/station/building covers its walking-height footprint, and no more', () => {
    // TOL: the footprint shrunk by TOL must be inside the prop's solid(s), and the solid(s) must lie inside the
    // footprint grown by TOL. 0.35 m is under the walker's radius (0.4 m): a sliver that small never lets the
    // body pass into what is drawn. Circles fitted to square-ish props lose their corners, so circle solids
    // are held to the footprint's inscribed circle (shrunk by TOL) and its circumscribed circle (grown by TOL).
    const TOL = 0.35;
    // Exempt, with reasons:
    //  - pine / pineSnowy: the view fits each drawn tree to its solid (world.ts treeFit), not the reverse;
    //  - counters: authored boxes that exactly fill their gap in a yard wall (wall audits cover them);
    //  - nodes (ice holes, ore veins, choppable pines): worked from beside them; their solid is the core you
    //    cannot step into (an ice hole is a hole);
    //  - hearth, beacon, tents: round models with round solids checked by the circle rule below.
    const EXEMPT = new Set(['pine', 'pineSnowy', 'counter']);
    const bad: string[] = [];
    const checks: { id: string; model: string; x: number; z: number; rot: number; scale: number; solid: NonNullable<(typeof D.decor)[number]['solid']>; extra: (typeof D.decor)[number]['extraSolids'] }[] = [];
    for (const d of D.decor) if (d.solid) checks.push({ id: d.id, model: d.model, x: d.x, z: d.z, rot: d.rot ?? 0, scale: d.scale ?? 1, solid: d.solid, extra: d.extraSolids });
    for (const st of D.stations) {
      if (!st.solid || st.type === 'node') continue;
      const m = (st as { model?: string }).model ?? st.type;
      checks.push({ id: st.id, model: m, x: st.x, z: st.z, rot: st.rot ?? 0, scale: 1, solid: st.solid, extra: st.extraSolids });
    }
    // Raised tents and the Hearth at every level (round solids applied by the sim).
    D.camp.tentSpots.forEach((t, i) => checks.push({ id: `tent${i}`, model: 'tent', x: t.x, z: t.z, rot: 0, scale: 1, solid: { r: TENT_SOLID_R }, extra: undefined }));
    for (let lv = 1; lv <= HEARTH_SOLID_R.length; lv++) {
      const f = HEARTH_FOOTPRINT[lv - 1];
      const hx = (f.x1 - f.x0) / 2;
      const hz = (f.z1 - f.z0) / 2;
      const r = HEARTH_SOLID_R[lv - 1];
      if (r < Math.min(hx, hz) - TOL || r > Math.hypot(hx, hz) + TOL) bad.push(`hearth L${lv}: circle ${r} vs drawing ${hx.toFixed(2)} x ${hz.toFixed(2)}`);
    }
    for (const c of checks) {
      if (EXEMPT.has(c.model) || c.id === 'hearth') continue;
      const f = MODEL_FOOTPRINT[c.model];
      if (!f) {
        bad.push(`${c.id} (${c.model}) is solid but its walking-height footprint is not measured (footprint.ts)`);
        continue;
      }
      if ('r' in c.solid) {
        // Round solid: within the footprint's inscribed and circumscribed circles (TOL either way).
        const hx = ((f.x1 - f.x0) / 2) * c.scale;
        const hz = ((f.z1 - f.z0) / 2) * c.scale;
        const inner = Math.min(hx, hz);
        const outer = Math.hypot(hx, hz);
        if (c.solid.r < inner - TOL) bad.push(`${c.id} (${c.model}) circle ${c.solid.r.toFixed(2)} leaves ${(inner - c.solid.r).toFixed(2)} m of its drawing walkable`);
        if (c.solid.r > outer + TOL) bad.push(`${c.id} (${c.model}) circle ${c.solid.r.toFixed(2)} reaches past its drawing (${outer.toFixed(2)})`);
        continue;
      }
      const boxes = fitBoxes(c.model, c.rot, c.scale);
      if (!boxes) {
        bad.push(`${c.id} (${c.model}) box solid at a rotation that is not a quarter turn (${c.rot.toFixed(2)})`);
        continue;
      }
      const solids = [c.solid as { hw: number; hd: number; ox?: number; oz?: number }, ...(c.extra ?? [])].map((b) => ({ x: (b.ox ?? 0), z: (b.oz ?? 0), hw: b.hw, hd: b.hd }));
      const inAny = (x: number, z: number, grow: number, list: { x: number; z: number; hw: number; hd: number }[]) =>
        list.some((b) => Math.abs(x - b.x) <= b.hw + grow + 1e-6 && Math.abs(z - b.z) <= b.hd + grow + 1e-6);
      const fps = boxes.map((b) => ({ x: b.ox, z: b.oz, hw: b.hw, hd: b.hd }));
      // Every point of the drawing (shrunk by TOL) is solid; every point of the solid is drawn (grown by TOL).
      for (const [from, into, grow, msg] of [[fps, solids, 0, 'walkable inside its drawing'], [solids, fps, TOL, 'solid beyond its drawing']] as const) {
        for (const b of from) {
          const shrink = from === fps ? TOL : 0;
          for (let u = -1; u <= 1; u += 0.25) for (let v = -1; v <= 1; v += 0.25) {
            const x = b.x + u * Math.max(0, b.hw - shrink);
            const z = b.z + v * Math.max(0, b.hd - shrink);
            if (!inAny(x, z, grow, into as { x: number; z: number; hw: number; hd: number }[])) {
              bad.push(`${c.id} (${c.model}): ${msg} at (${(c.x + x).toFixed(1)}, ${(c.z + z).toFixed(1)})`);
              u = v = 2;
            }
          }
        }
      }
    }
    expect([...new Set(bad)]).toEqual([]);
  });

  it('the Open Season caravan parks on an authored spot clear of everything, solid once it arrives', () => {
    const c = D.endless.caravan;
    const [b] = fitBoxes('caravan', c.rot)!;
    const cx = c.x + b.ox;
    const cz = c.z + b.oz;
    const gap = (x: number, z: number) => Math.hypot(Math.max(Math.abs(x - cx) - b.hw, 0), Math.max(Math.abs(z - cz) - b.hd, 0));
    const bad: string[] = [];
    const sim = new Sim(D, { seed: 1 });
    sim.setHearth(5);
    for (const p of D.pads) if (!p.group) sim.completePad(p.id);
    const before = sim.allSolids().length;
    for (const s of sim.allSolids()) {
      const d = s.kind === 'circle' ? gap(s.x, s.z) - s.r : Math.max(Math.abs(s.x - cx) - s.hw - b.hw, Math.abs(s.z - cz) - s.hd - b.hd);
      if (d < 0.3) bad.push(`caravan touches a solid at (${s.x.toFixed(1)}, ${s.z.toFixed(1)})`);
    }
    for (const p of D.pads) if (gap(p.x, p.z) < FOOTPRINT.pad + 0.2) bad.push(`caravan on ${p.id}`);
    for (const st of D.stations) if (gap(st.x, st.z) < st.reach) bad.push(`caravan in ${st.id}'s zone`);
    for (const d of D.decor) if (!d.id.startsWith('tree') && gap(d.x, d.z) < R(d.model) * (d.scale ?? 1)) bad.push(`caravan on ${d.id}`);
    for (const a of D.dressing) for (const l of a.landmarks) if (gap(l.x, l.z) < R(l.prop, 0.6)) bad.push(`caravan on landmark ${l.prop}`);
    for (const st of D.stations) if (st.type === 'counter') for (let i = 0; i < (st as CounterDef).queueLen; i++) {
      const q = queueSlotPos(st as CounterDef, i);
      if (gap(q.x, q.z) < 0.6) bad.push(`caravan in ${st.id}'s crowd`);
    }
    const reach = sim.navGrid().reach(D.playerStart.x, D.playerStart.z);
    if (!reach.at(cx + b.hw + 0.8, cz) && !reach.at(cx - b.hw - 0.8, cz) && !reach.at(cx, cz + b.hd + 0.8) && !reach.at(cx, cz - b.hd - 0.8)) bad.push('caravan out of reach');
    // Solid from the moment Open Season starts.
    sim.state.finale = { phase: 'done', t: 0, progress: 1 };
    sim.invalidateSolids();
    expect(sim.allSolids().length).toBe(before + 1);
    expect(sim.navGrid().isFree(cx, cz)).toBe(false);
    expect([...new Set(bad)]).toEqual([]);
  });

  it('small props are never a surprise: every instance of a model is solid alike, or walk-through', () => {
    for (const d of D.decor) {
      const r = PROP_SOLID[d.model];
      if (r === undefined) continue;
      if (r === 0) expect(d.solid, `${d.id} (${d.model}) should be walk-through`).toBeUndefined();
      else expect(d.solid && 'r' in d.solid ? d.solid.r : -1, `${d.id} (${d.model})`).toBeCloseTo(r * (d.scale ?? 1), 1);
    }
    // Landmarks are dressing (never solid), so only thin or wall-mounted props may be landmarks.
    const THIN = new Set(['lampPost', 'flagPole', 'woodenArch', 'signBoard', 'bellows', 'toolRack', 'firewoodRack', 'dryingRack', 'marketStall', 'watchTower']);
    for (const a of D.dressing) for (const l of a.landmarks) expect(THIN.has(l.prop), `landmark ${l.prop}`).toBe(true);
  });
  it('gaps between solids are walkable (>= 1.2 m) or visibly closed (<= 0.25 m), at every Hearth level', () => {
    // Exempt (clearance.ts): two natural things (woods/rocks/tree line), and ice holes (not drawn solid).
    const bad = new Set<string>();
    const report = (sim: Sim, tag: string) => {
      const all: GapSolid[] = labelledSolids(sim).map((l) => ({ owner: l.id.replace(/#\d+$/, ''), model: l.kind === 'wall' || l.kind === 'edge' || l.kind === 'hearth' ? l.kind : l.model ?? l.kind, shape: l.shape, x: l.x, z: l.z, r: l.r, hw: l.hw, hd: l.hd }));
      for (let i = 0; i < all.length; i++) {
        for (let j = i + 1; j < all.length; j++) {
          const a = all[i];
          const b = all[j];
          if (Math.abs(a.x - b.x) > 12 || Math.abs(a.z - b.z) > 12) continue;
          const g = badGap(a, b, all);
          if (g !== null) bad.add(`${tag}: ${g.toFixed(2)} m between ${a.owner} (${a.x.toFixed(1)}, ${a.z.toFixed(1)}) and ${b.owner} (${b.x.toFixed(1)}, ${b.z.toFixed(1)})`);
        }
      }
    };
    expect(gapProblems(D).map(({ g, a, b }) => `${g.toFixed(2)} ${a.owner}/${b.owner}`)).toEqual([]);
    for (let level = 1; level <= 5; level++) {
      const sim = new Sim(D, { seed: 1 });
      for (const p of D.pads) {
        if (p.group || p.effects.some((e) => e.type === 'hearth' && e.level > level)) continue;
        if ((p.requiresHearth ?? 0) > level) continue;
        sim.completePad(p.id);
      }
      sim.setHearth(level);
      for (let i = 0; i < 300; i++) sim.welcome();
      sim.invalidateSolids();
      report(sim, `Hearth ${level}`);
      if (level === 5) {
        startFinale(sim);
        sim.advance(D.finale.lightingTime + D.finale.dawnTime + 0.5);
        for (const p of D.pads) if (p.group === 'decor') sim.completePad(p.id);
        report(sim, 'Open Season');
      }
    }
    expect([...bad]).toEqual([]);
  });

  it('the start spot is open ground in clear view: no roof over it, clear of every solid, the fish crate close', () => {
    const s = D.playerStart;
    const sim = new Sim(D, { seed: 1 });
    for (const o of sim.allSolids()) {
      const d = o.kind === 'circle' ? Math.hypot(o.x - s.x, o.z - s.z) - o.r : Math.hypot(Math.max(0, Math.abs(o.x - s.x) - o.hw), Math.max(0, Math.abs(o.z - s.z) - o.hd));
      expect(d, `solid at (${o.x}, ${o.z})`).toBeGreaterThan(1.0);
    }
    // Counters have roofs the camera dithers see-through when the player stands behind them.
    for (const c of D.stations) if (c.type === 'counter') expect(Math.hypot(c.x - s.x, c.z - s.z), c.id).toBeGreaterThan(3.5);
    const crate = D.stations.find((x) => x.id === 'crateA')!;
    expect(Math.hypot(crate.x - s.x, crate.z - s.z)).toBeLessThan(5);
  });

  it('the Hearth is a short walk from the Kettle Yard kettles (≤ 4 s)', () => {
    const k = D.stations.find((s) => s.id === 'kettleA')!;
    expect(Math.hypot(k.x - D.camp.hearth.x, k.z - D.camp.hearth.z) / D.balance.playerSpeed).toBeLessThan(4);
  });
});
