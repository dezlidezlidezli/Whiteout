// World placement. Each area is authored in its own coordinates (world.ts/late.ts/dressing.ts) and
// placed here by a rigid per-area offset, so yards are never distorted when the camp grows. Then the
// camp's tent plots are packed into the free camp ground and the procedural forest is grown around
// the final shapes.

import type { AreaDressing, XZ } from './dressing';
import { applyPropSolids, FOOTPRINT, FROST_WALL_HALF, segDist } from './declutter';
import { badGap, everySolid, type GapSolid } from './clearance';
import { TENT_SOLID_R } from './footprint';
import { fitSolid } from './solids';
import type { AreaId, CounterDef, DecorDef, GameData, Rect, StationDef, Vec2 } from './types';

/** Current world-layout revision (see GameData.layoutRev). Bump it whenever placement changes, so saves reseat the player. */
export const LAYOUT_REV = 10;

/** World offset of each area's authored coordinates. */
export const AREA_OFFSET: Record<AreaId, Vec2> = {
  camp: { x: 0, z: 0 },
  kettleYard: { x: 0, z: 4.5 },
  pinewood: { x: -14, z: 0 },
  frozenLake: { x: 14, z: 0 },
  ironridge: { x: 0, z: -13 },
  beaconPeak: { x: 0, z: -21 },
};

/** Authored (pre-placement) rects, used to tell which area an authored cross-area point belongs to. */
const AUTHORED: [AreaId, Rect][] = [
  ['kettleYard', { x0: -6.5, x1: 6.5, z0: 5.5, z1: 16.2 }],
  ['pinewood', { x0: -27.6, x1: -4.6, z0: -10.4, z1: 10.8 }],
  ['frozenLake', { x0: 4.6, x1: 9.4, z0: -10.4, z1: 8.2 }],
  ['frozenLake', { x0: 9.4, x1: 35.6, z0: -17.2, z1: 8.2 }],
  ['ironridge', { x0: -16.4, x1: 9.4, z0: -34.4, z1: -4.2 }],
  ['beaconPeak', { x0: -8.4, x1: 8.4, z0: -61, z1: -34.4 }],
];

function areaOf(x: number, z: number, fallback: AreaId): AreaId {
  for (const [id, r] of AUTHORED) if (x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1) return id;
  return fallback;
}
const sh = (p: Vec2, a: AreaId): Vec2 => ({ x: p.x + AREA_OFFSET[a].x, z: p.z + AREA_OFFSET[a].z });
const shAuto = (p: Vec2, fallback: AreaId): Vec2 => sh(p, areaOf(p.x, p.z, fallback));
const shRect = <T extends Rect>(r: T, a: AreaId): T => ({ ...r, x0: r.x0 + AREA_OFFSET[a].x, x1: r.x1 + AREA_OFFSET[a].x, z0: r.z0 + AREA_OFFSET[a].z, z1: r.z1 + AREA_OFFSET[a].z });

/** Places every area at its offset. Camp content and the frost walls are authored in world space. */
export function placeAreas(d: GameData, lanes: Rect[]): { data: GameData; lanes: Rect[] } {
  const stations = d.stations.map((s): StationDef => {
    const a = s.area;
    const p = sh(s, a);
    if (s.type !== 'counter') return { ...s, x: p.x, z: p.z };
    const c = s as CounterDef;
    return {
      ...c, x: p.x, z: p.z,
      queueStart: sh(c.queueStart, a),
      queuePath: c.queuePath?.map((q) => sh(q, a)),
      emberSpot: sh(c.emberSpot, a),
      spawn: sh(c.spawn, a),
      // Kettle Yard exits run into the camp (world coordinates); every other counter's exit is its own area's.
      exitPath: c.exitPath.map((q) => (a === 'kettleYard' ? shAuto(q, a) : sh(q, a))),
    };
  });
  const decor = d.decor.map((o): DecorDef => ({ ...o, ...sh(o, o.area) }));
  const pads = d.pads.map((p) => ({ ...p, ...sh(p, p.area) }));
  const links = d.links.map((l) => ({ ...l, path: l.path.map((q) => sh(q, l.area)) }));
  const helpers = d.helpers.map((h) => {
    const a = areaOf(h.home.x, h.home.z, 'camp');
    return { ...h, home: sh(h.home, a), route: h.route?.map((q) => shAuto(q, a)) };
  });
  const areas = d.areas.map((a) => ({ ...a, rects: a.rects.map((r) => shRect(r, a.id)), focus: sh(a.focus, a.id) }));
  const dressing = d.dressing.map((a): AreaDressing => {
    const o = AREA_OFFSET[a.area as AreaId] ?? { x: 0, z: 0 };
    const xz = ([x, z]: [number, number]): [number, number] => [x + o.x, z + o.z];
    return {
      ...a,
      floors: a.floors.map((f) => ({ ...f, x: f.x + o.x, z: f.z + o.z })),
      walls: a.walls.map((w) => ({ ...w, points: w.points.map(xz) })),
      paths: a.paths.map((p) => ({ ...p, points: p.points.map(xz) })),
      streams: a.streams.map((s) => ({ ...s, points: s.points.map(xz) })),
      edges: a.edges?.map((e) => ({ ...e, points: e.points.map(xz) })),
      clutterZones: a.clutterZones.map((c) => ({ ...c, x: c.x + o.x, z: c.z + o.z })),
      landmarks: a.landmarks.map((l) => ({ ...l, x: l.x + o.x, z: l.z + o.z })),
    };
  });
  const finale = { ...d.finale, rewardSpot: sh(d.finale.rewardSpot, 'beaconPeak') };
  const m = d.mech;
  const zoneArea = new Map(m.deepSnow.map((z) => [z.id, z.area] as const));
  const mech = {
    ...m,
    deepSnow: m.deepSnow.map((z) => shRect(z, z.area)),
    finds: m.finds.map((f) => ({ ...f, ...sh(f, zoneArea.get(f.zone) ?? 'camp') })),
    villagers: m.villagers.map((v) => ({ ...v, ...sh(v, v.area) })),
    ice: m.ice.map((r) => shRect(r, 'frozenLake')),
    gripMats: m.gripMats.map((g) => ({ ...g, ...sh(g, 'frozenLake') })),
    skateLane: m.skateLane.map((q) => sh(q, 'frozenLake')),
    cranks: m.cranks.map((c) => ({ ...c, ...sh(c, c.area) })),
    braziers: m.braziers.map((b) => ({ ...b, ...sh(b, b.area) })),
    windGaps: m.windGaps.map((r) => shRect(r, 'beaconPeak')),
    beacon: { ...m.beacon, ...sh(m.beacon, 'beaconPeak') },
  };
  const outLanes = [shRect(lanes[0], 'frozenLake'), shRect(lanes[1], 'ironridge')];
  return {
    data: { ...d, stations, decor, pads, links, helpers, areas, dressing, finale, mech, playerStart: sh(d.playerStart, 'kettleYard') },
    lanes: outLanes,
  };
}

// ------------------------------------------------------------------ camp tents

/** The Hearth level at which tent plot i is first needed (housing allows tentsPerLevel[level-1] tents). */
export function tentLevel(d: GameData, i: number): number {
  const per = d.camp.housing?.tentsPerLevel;
  if (!per) return 1;
  const k = per.findIndex((n) => n > i);
  return k < 0 ? per.length + 1 : k + 1;
}

/** Has the frost wall of this area melted by the time the Hearth reaches `level`? */
export function wallGoneBy(d: GameData, area: string, level: number): boolean {
  const a = d.areas.find((x) => x.id === area);
  return !!a && level > 0 && a.hearth <= level;
}

interface Disc { x: number; z: number; r: number }

/** Greedy tent plots in the free camp ground: nearest the fire first, clear of everything built,
 * the four paths, the yard mouth and ≥ 2 m clear of the frost walls. */
export function packTents(d: GameData, count: number): { x: number; z: number; rot: number }[] {
  const camp = d.areas.find((a) => a.id === 'camp')!.rects[0];
  const tent = FOOTPRINT.tent;
  const block: Disc[] = [{ x: d.camp.hearth.x, z: d.camp.hearth.z, r: 2.95 + 1.2 }];
  const fp = (m: string) => FOOTPRINT[m] ?? 0.8;
  for (const s of d.stations) if (s.area === 'camp') block.push({ x: s.x, z: s.z, r: fp((s as { model: string }).model) });
  for (const o of d.decor) if (o.area === 'camp' && !o.id.startsWith('tree')) block.push({ x: o.x, z: o.z, r: fp(o.model) * (o.scale ?? 1) });
  for (const p of d.pads) if (p.area === 'camp') block.push({ x: p.x, z: p.z, r: FOOTPRINT.pad });
  for (const a of d.dressing) if (a.area === 'camp') for (const l of a.landmarks) block.push({ x: l.x, z: l.z, r: fp(l.prop) });
  // Solids as they will stand once fitted (solids.ts): every station and built prop, the walls, the Hearth.
  const campSolids = everySolid({
    ...d,
    stations: d.stations.map((st) => ('model' in st ? fitSolid(st as typeof st & { model: string }) : st)),
    decor: d.decor.filter((o) => !o.id.startsWith('tree')).map((o) => fitSolid(applyPropSolids([o])[0])),
    camp: { ...d.camp, tentSpots: [] },
    endless: { ...d.endless, caravan: { x: 1e6, z: 1e6, rot: 0 } },
  }).filter((s) => s.model !== 'edge');
  const cand: Vec2[] = [];
  for (let x = camp.x0 + 1; x <= camp.x1 - 1; x += 0.5) for (let z = camp.z0 + 1; z <= camp.z1 - 1; z += 0.5) cand.push({ x, z });
  const hd = (c: Vec2) => Math.hypot(c.x - d.camp.hearth.x, c.z - d.camp.hearth.z);
  // Ground a tent may stand on at all. `level`: the Hearth level the plot is first needed at; frost walls
  // of areas open by then have melted, so late plots only keep clear of the wall's ice itself.
  const allowed = (c: Vec2, level: number) => {
    // The four paths radiating from the fire (2.2 m wide) and the mouth of the Kettle Yard.
    if (Math.abs(c.x) < 1.1 + tent + 0.3 || Math.abs(c.z) < 1.1 + tent + 0.3) return false;
    if (c.z > 7.0 && Math.abs(c.x) < 8.0) return false;
    if (c.z > camp.z1 - tent - 0.6) return false;
    for (const w of d.walls) {
      const margin = wallGoneBy(d, w.area, level) ? 0.3 : 2.0;
      for (let k = 0; k + 1 < w.points.length; k++) if (segDist(c.x, c.z, w.points[k], w.points[k + 1]) < tent + FROST_WALL_HALF + margin) return false;
    }
    if (block.some((b) => Math.hypot(b.x - c.x, b.z - c.z) < b.r + tent + 0.35)) return false;
    // Gaps to solids (built things, walls, the Hearth at every size): walkable or visibly closed (clearance.ts).
    const me: GapSolid = { owner: 'tent', model: 'tent', shape: 'circle', x: c.x, z: c.z, r: TENT_SOLID_R, hw: 0, hd: 0 };
    return !campSolids.some((s) => Math.abs(s.x - c.x) < 12 && Math.abs(s.z - c.z) < 12 && badGap(me, s, campSolids) !== null);
  };
  const free = cand.filter((c) => allowed(c, 0));
  // Greedy packing, nearest the fire first; a few deterministic tie-break variations are tried and the
  // one that fits the most plots wins (then the one closest to the fire overall).
  const pack = (key: (c: Vec2) => number): Vec2[] => {
    const order = [...free].sort((a, b) => key(a) - key(b) || a.x - b.x || a.z - b.z);
    const got: Vec2[] = [];
    for (const c of order) {
      if (got.length >= count) break;
      if (got.some((t) => Math.hypot(t.x - c.x, t.z - c.z) < 2 * tent + 0.35)) continue;
      got.push(c);
    }
    return got;
  };
  let best: Vec2[] = [];
  let bestSum = Infinity;
  for (let trial = 0; trial < 24; trial++) {
    const r = lrng(1000 + trial);
    const jit = new Map(free.map((c) => [c, r()] as const));
    const got = pack(trial === 0 ? hd : (c) => hd(c) + jit.get(c)! * (0.5 + trial * 0.25));
    const sum = got.reduce((a, c) => a + hd(c), 0);
    if (got.length > best.length || (got.length === best.length && sum < bestSum - 1e-9)) {
      best = got;
      bestSum = sum;
    }
  }
  // Late plots (needed only once the frost walls nearby have melted) fill up the rest.
  best.sort((a, b) => hd(a) - hd(b) || a.x - b.x || a.z - b.z);
  const order = [...cand].sort((a, b) => hd(a) - hd(b) || a.x - b.x || a.z - b.z);
  for (let i = best.length; i < count; i++) {
    const lv = tentLevel(d, i);
    const c = order.find((c) => allowed(c, lv) && !best.some((t) => Math.hypot(t.x - c.x, t.z - c.z) < 2 * tent + 0.35));
    if (!c) break;
    best.push(c);
  }
  const out = best.sort((a, b) => hd(a) - hd(b) || a.x - b.x || a.z - b.z).map((c) => ({ x: c.x, z: c.z, rot: Math.atan2(-c.x, -c.z) }));
  return out;
}

// ------------------------------------------------------------------ forest

function lrng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The procedural forest around the final play space (never on it, its walls, queues or walk-in lanes). */
/** Point in a closed polygon, or within `margin` of its outline. */
export function insidePoly(x: number, z: number, poly: readonly XZ[], margin = 0): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i];
    const [xj, zj] = poly[j];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
    if (margin > 0 && segDist(x, z, { x: xi, z: zi }, { x: xj, z: zj }) < margin) return true;
  }
  return inside;
}

export function growForest(d: GameData, lanes: Rect[], valley: XZ[][]): DecorDef[] {
  const yard = d.areas.find((a) => a.id === 'kettleYard')!.rects[0];
  const near = (x: number, z: number, m: number): boolean => {
    for (const a of d.areas) for (const rc of a.rects) if (x > rc.x0 - m && x < rc.x1 + m && z > rc.z0 - m && z < rc.z1 + m) return true;
    // Icebound crowds and walk-in lanes south of the Kettle Yard.
    if (z > yard.z1 - 1 && z < yard.z1 + 28 && Math.abs(x) < 9) return true;
    for (const rc of lanes) if (x > rc.x0 - m && x < rc.x1 + m && z > rc.z0 - m && z < rc.z1 + m) return true;
    return false;
  };
  const out: DecorDef[] = [];
  const r = lrng(99);
  let i = 0;
  for (let z = -98; z <= 54; z += 2.6) {
    for (let x = -60; x <= 68; x += 2.6) {
      const px = x + (r() - 0.5) * 2;
      const pz = z + (r() - 0.5) * 2;
      if (near(px, pz, 1.6)) continue;
      // Inside the valley's outer barrier the ground is open snow (only flat drifts); the forest stands beyond it.
      const inside = valley.reduce((n, l) => n + (insidePoly(px, pz, l) ? 1 : 0), 0) % 2 === 1 || valley.some((l) => insidePoly(px, pz, l, 1.6) && !insidePoly(px, pz, l));
      if (inside) {
        if (r() < 0.12) out.push({ id: `tree${i++}`, area: 'camp', model: 'snowDrift', x: px, z: pz, rot: r() * 6.28, scale: 0.8 + r() * 0.6, seed: i });
        continue;
      }
      if (d.walls.some((w) => w.points.some((_, k) => k + 1 < w.points.length && segDist(px, pz, w.points[k], w.points[k + 1]) < FROST_WALL_HALF + 1.6))) continue;
      // Keep the camera side (south of the play space) clear so trees never hide the action.
      if ((near(px, pz - 9, 0) || near(px, pz - 15, 0)) && pz > -14) continue;
      const close = near(px, pz, 7);
      if (!close && r() < 0.55) continue;
      const roll = r();
      const model = roll < 0.12 ? 'rock' : roll < 0.2 ? 'snowDrift' : 'pineSnowy';
      out.push({ id: `tree${i++}`, area: 'camp', model, x: px, z: pz, rot: r() * 6.28, scale: 0.8 + r() * 0.6, seed: i });
    }
  }
  return out;
}
