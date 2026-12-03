// Clearance between solids (pure data). Rule: between any two solids the gap is either walkable with margin
// (>= GAP_OPEN, the player's 0.8 m diameter + 0.4 m) or visibly closed (<= GAP_CLOSED). Anything in between
// looks like a way through but is not. Exempt: two natural things (a thicket of pines/rocks/the tree line
// reads as closed woods), and ice holes (a hole in the ice, not drawn solid at walking height).
//
// `openGaps` enforces the rule for movable set-dressing (small props, benches, the storm fringe, the camp's
// tent plots, the Open Season caravan) by nudging each offender straight away from what it crowds; natural
// fringe/forest scatter that still crowds something afterwards is removed. Built things (stations, cabins,
// walls) are placed by hand to satisfy it. tests/layout.test.ts audits the result in every Hearth level.

import { wallSolids, edgeCircles } from './dressing';
import { fitBoxes, HEARTH_SOLID_R, TENT_SOLID_R } from './footprint';
import type { DecorDef, GameData, StationDef } from './types';

export const GAP_OPEN = 1.2;
export const GAP_CLOSED = 0.25;

/** Natural scenery (and the solid tree line): two of these may stand at any distance from each other. */
export const NATURAL_SOLID = new Set(['pineSnowy', 'rock', 'stump', 'fallenLog', 'snowyBoulderCluster', 'iceShards', 'pine', 'oreVein', 'edge']);
/** Not drawn solid at walking height: exempt from the gap rule. */
export const GAP_EXEMPT = new Set(['iceHole']);
/** Set-dressing the pass may move. */
const MOVABLE = new Set(['barrel', 'crate', 'snowman', 'rock', 'pineSnowy', 'snowyBoulderCluster', 'fallenLog', 'stump', 'statue', 'iceSculpture', 'caravan']);

export interface GapSolid {
  owner: string;
  model: string;
  shape: 'circle' | 'box';
  x: number;
  z: number;
  r: number;
  hw: number;
  hd: number;
}

export function gapBetween(a: GapSolid, b: GapSolid): number {
  if (a.shape === 'circle' && b.shape === 'circle') return Math.hypot(a.x - b.x, a.z - b.z) - a.r - b.r;
  if (a.shape === 'box' && b.shape === 'box') {
    const dx = Math.abs(a.x - b.x) - a.hw - b.hw;
    const dz = Math.abs(a.z - b.z) - a.hd - b.hd;
    return dx > 0 && dz > 0 ? Math.hypot(dx, dz) : Math.max(dx, dz);
  }
  const c = a.shape === 'circle' ? a : b;
  const bx = a.shape === 'circle' ? b : a;
  const dx = Math.abs(c.x - bx.x) - bx.hw;
  const dz = Math.abs(c.z - bx.z) - bx.hd;
  return (dx > 0 && dz > 0 ? Math.hypot(dx, dz) : Math.max(dx, dz)) - c.r;
}

function closestOn(s: GapSolid, x: number, z: number): { x: number; z: number } {
  if (s.shape === 'circle') {
    const d = Math.hypot(x - s.x, z - s.z);
    if (d <= s.r || d < 1e-9) return { x, z };
    return { x: s.x + ((x - s.x) / d) * s.r, z: s.z + ((z - s.z) / d) * s.r };
  }
  return { x: Math.max(s.x - s.hw, Math.min(s.x + s.hw, x)), z: Math.max(s.z - s.hd, Math.min(s.z + s.hd, z)) };
}

/** Distance from a point to a solid's surface (<= 0 inside). */
export function distToSolid(s: GapSolid, x: number, z: number): number {
  if (s.shape === 'circle') return Math.hypot(x - s.x, z - s.z) - s.r;
  const q = closestOn(s, x, z);
  return Math.hypot(q.x - x, q.z - z);
}

/** The narrowest point between two solids: the closest points on each. */
export function gapPoints(a: GapSolid, b: GapSolid): { pa: { x: number; z: number }; pb: { x: number; z: number } } {
  let pa = closestOn(a, b.x, b.z);
  let pb = closestOn(b, pa.x, pa.z);
  for (let k = 0; k < 8; k++) {
    pa = closestOn(a, pb.x, pb.z);
    pb = closestOn(b, pa.x, pa.z);
  }
  return { pa, pb };
}

export const pairExempt = (a: GapSolid, b: GapSolid) =>
  a.owner === b.owner || GAP_EXEMPT.has(a.model) || GAP_EXEMPT.has(b.model) || (NATURAL_SOLID.has(a.model) && NATURAL_SOLID.has(b.model));

/** A gap in the forbidden band, not filled in by a third solid standing in it. */
export function badGap(a: GapSolid, b: GapSolid, all: readonly GapSolid[]): number | null {
  if (pairExempt(a, b)) return null;
  const g = gapBetween(a, b);
  if (!(g > GAP_CLOSED && g < GAP_OPEN)) return null;
  const { pa, pb } = gapPoints(a, b);
  const mx = (pa.x + pb.x) / 2;
  const mz = (pa.z + pb.z) / 2;
  for (const c of all) if (c !== a && c !== b && c.owner !== a.owner && c.owner !== b.owner && distToSolid(c, mx, mz) < g / 2 - 0.05) return null;
  return g;
}

type Sol = StationDef['solid'];
function partsOf(owner: string, model: string, x: number, z: number, sol: Sol, extra?: StationDef['extraSolids']): GapSolid[] {
  const out: GapSolid[] = [];
  if (sol) {
    if ('r' in sol) out.push({ owner, model, shape: 'circle', x, z, r: sol.r, hw: 0, hd: 0 });
    else out.push({ owner, model, shape: 'box', x: x + (sol.ox ?? 0), z: z + (sol.oz ?? 0), r: 0, hw: sol.hw, hd: sol.hd });
  }
  for (const b of extra ?? []) out.push({ owner, model, shape: 'box', x: x + b.ox, z: z + b.oz, r: 0, hw: b.hw, hd: b.hd });
  return out;
}

/** Every solid the world can ever have (all stations and decor built, every tent, the caravan, the Hearth at
 * every size, frost walls excepted: they melt), labelled by owner. */
export function everySolid(d: GameData): GapSolid[] {
  const out: GapSolid[] = [];
  for (const s of d.stations) {
    const model = (s as { model?: string }).model ?? s.type;
    if (s.id === 'hearth') {
      for (const r of new Set(HEARTH_SOLID_R)) out.push({ owner: `hearth@${r}`, model: 'hearth', shape: 'circle', x: s.x, z: s.z, r, hw: 0, hd: 0 });
      continue;
    }
    out.push(...partsOf(s.id, model, s.x, s.z, s.solid, s.extraSolids));
  }
  for (const o of d.decor) out.push(...partsOf(o.id, o.model, o.x, o.z, o.solid, o.extraSolids));
  d.camp.tentSpots.forEach((t, i) => out.push({ owner: `tent${i}`, model: 'tent', shape: 'circle', x: t.x, z: t.z, r: TENT_SOLID_R, hw: 0, hd: 0 }));
  const c = d.endless.caravan;
  for (const b of fitBoxes('caravan', c.rot) ?? []) out.push({ owner: 'caravan', model: 'caravan', shape: 'box', x: c.x + b.ox, z: c.z + b.oz, r: 0, hw: b.hw, hd: b.hd });
  wallSolids(d.dressing ?? []).forEach((w, i) => out.push({ owner: `wall${i}`, model: 'wall', shape: 'box', x: w.x, z: w.z, r: 0, hw: w.hw, hd: w.hd }));
  edgeCircles(d.dressing ?? []).forEach((e, i) => out.push({ owner: `edge${i}`, model: 'edge', shape: 'circle', x: e.x, z: e.z, r: e.r, hw: 0, hd: 0 }));
  return out;
}

/** Every bad gap in the world: [gap, owner a, owner b]. */
export function gapProblems(d: GameData): { g: number; a: GapSolid; b: GapSolid }[] {
  const all = everySolid(d);
  const out: { g: number; a: GapSolid; b: GapSolid }[] = [];
  const CELL = 6;
  const grid = new Map<string, number[]>();
  all.forEach((s, i) => {
    const ext = Math.max(s.r, s.hw, s.hd) + GAP_OPEN;
    for (let gx = Math.floor((s.x - ext) / CELL); gx <= Math.floor((s.x + ext) / CELL); gx++)
      for (let gz = Math.floor((s.z - ext) / CELL); gz <= Math.floor((s.z + ext) / CELL); gz++) {
        const k = `${gx},${gz}`;
        if (!grid.has(k)) grid.set(k, []);
        grid.get(k)!.push(i);
      }
  });
  const seen = new Set<number>();
  for (const list of grid.values()) {
    for (let p = 0; p < list.length; p++) {
      for (let q = p + 1; q < list.length; q++) {
        const i = Math.min(list[p], list[q]);
        const j = Math.max(list[p], list[q]);
        const key = i * 100000 + j;
        if (seen.has(key)) continue;
        seen.add(key);
        const near = all.filter((c) => Math.abs(c.x - all[i].x) < 12 && Math.abs(c.z - all[i].z) < 12);
        const g = badGap(all[i], all[j], near);
        if (g !== null) out.push({ g, a: all[i], b: all[j] });
      }
    }
  }
  return out;
}

/** Nudge movable set-dressing out of bad gaps (see the header). */
export function openGaps(d: GameData): GameData {
  const decor: DecorDef[] = d.decor.map((o) => ({ ...o }));
  const tents = d.camp.tentSpots.map((t) => ({ ...t }));
  const caravan = { ...d.endless.caravan };
  const cur = (): GameData => ({ ...d, decor, camp: { ...d.camp, tentSpots: tents }, endless: { ...d.endless, caravan } });
  const decorById = new Map(decor.map((o) => [o.id, o] as const));
  const tied = new Set<string>([...d.mech.braziers.map((b) => b.id), ...d.mech.finds.map((f) => f.id), ...d.stations.map((st) => st.id)]);
  const mover = (owner: string): { x: number; z: number } | null => {
    if (owner === 'caravan') return caravan;
    const t = /^tent(\d+)$/.exec(owner);
    if (t) return tents[Number(t[1])];
    const o = decorById.get(owner);
    // Props that stand for something the sim places (a brazier's flame spot, a find, a station) stay put.
    return o && MOVABLE.has(o.model) && !tied.has(o.id) ? o : null;
  };
  for (let round = 0; round < 12; round++) {
    const probs = gapProblems(cur());
    if (probs.length === 0) break;
    const moved = new Set<string>();
    for (const { g, a, b } of probs) {
      // Move the movable one (the smaller if both are).
      let m = mover(a.owner) ? a : mover(b.owner) ? b : null;
      if (mover(a.owner) && mover(b.owner)) m = Math.max(a.r, a.hw, a.hd) <= Math.max(b.r, b.hw, b.hd) ? a : b;
      if (!m || moved.has(m.owner)) continue;
      const other = m === a ? b : a;
      const { pa, pb } = gapPoints(m, other);
      let dx = pa.x - pb.x;
      let dz = pa.z - pb.z;
      const l = Math.hypot(dx, dz) || 1;
      dx /= l;
      dz /= l;
      const step = GAP_OPEN - g + 0.08;
      const p = mover(m.owner)!;
      p.x = Math.round((p.x + dx * step) * 100) / 100;
      p.z = Math.round((p.z + dz * step) * 100) / 100;
      moved.add(m.owner);
    }
  }
  // Natural scatter that still crowds something: gone.
  const left = gapProblems(cur());
  const drop = new Set<string>();
  for (const { a, b } of left) {
    for (const s of [a, b]) {
      const o = decorById.get(s.owner);
      if (o && NATURAL_SOLID.has(o.model) && (o.id.startsWith('fringe') || o.id.startsWith('tree'))) {
        drop.add(o.id);
        break;
      }
    }
  }
  return { ...cur(), decor: decor.filter((o) => !drop.has(o.id)) };
}
