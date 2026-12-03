// Gap audit helpers (layout.test.ts): every solid labelled with what it is, and the clear gap between two solids.
import { edgeCircles, wallSolids, type GameData } from '../src/data';
import { fitBoxes, TENT_SOLID_R } from '../src/data/footprint';
import type { Sim } from '../src/sim';

export interface LSolid {
  id: string;
  /** 'station' | 'decor' | 'wall' | 'edge' | 'tent' | 'node' | 'caravan' | 'hearth' */
  kind: string;
  model?: string;
  shape: 'circle' | 'box';
  x: number;
  z: number;
  r: number;
  hw: number;
  hd: number;
}

/** The sim's current solid set (same sources as Sim.solids + standing trees), each with a label. */
export function labelledSolids(sim: Sim): LSolid[] {
  const D: GameData = sim.data;
  const out: LSolid[] = [];
  const push = (id: string, kind: string, model: string | undefined, x: number, z: number, sol: unknown, extra?: { ox: number; oz: number; hw: number; hd: number }[]) => {
    const s = sol as { r?: number; hw?: number; hd?: number; ox?: number; oz?: number } | undefined;
    if (s) {
      if (s.r !== undefined) out.push({ id, kind, model, shape: 'circle', x, z, r: s.r, hw: 0, hd: 0 });
      else out.push({ id, kind, model, shape: 'box', x: x + (s.ox ?? 0), z: z + (s.oz ?? 0), r: 0, hw: s.hw!, hd: s.hd! });
    }
    (extra ?? []).forEach((b, i) => out.push({ id: `${id}#${i + 1}`, kind, model, shape: 'box', x: x + b.ox, z: z + b.oz, r: 0, hw: b.hw, hd: b.hd }));
  };
  for (const d of D.stations) {
    if (!sim.isActive(d.id) && d.type !== 'counter') continue;
    const model = (d as { model?: string }).model;
    if (d.type === 'node') {
      if (d.solid && 'r' in d.solid) push(d.id, 'node', model, d.x, d.z, d.solid);
      continue;
    }
    if (d.id === 'hearth') {
      out.push({ id: 'hearth', kind: 'hearth', model, shape: 'circle', x: d.x, z: d.z, r: sim.hearthRadius(), hw: 0, hd: 0 });
      continue;
    }
    push(d.id, 'station', model, d.x, d.z, d.solid, d.extraSolids);
  }
  for (const d of D.decor) {
    if (d.unlockedBy && !sim.state.unlocked[d.id]) continue;
    push(d.id, 'decor', d.model, d.x, d.z, d.solid, d.extraSolids);
  }
  if (sim.state.finale.phase === 'done') {
    const c = D.endless.caravan;
    (fitBoxes('caravan', c.rot) ?? []).forEach((b, i) => out.push({ id: `caravan#${i}`, kind: 'caravan', model: 'caravan', shape: 'box', x: c.x + b.ox, z: c.z + b.oz, r: 0, hw: b.hw, hd: b.hd }));
  }
  wallSolids(D.dressing ?? []).forEach((w, i) => out.push({ id: `wall${i}`, kind: 'wall', shape: 'box', x: w.x, z: w.z, r: 0, hw: w.hw, hd: w.hd }));
  edgeCircles(D.dressing ?? []).forEach((c, i) => out.push({ id: `edge${i}`, kind: 'edge', shape: 'circle', x: c.x, z: c.z, r: c.r, hw: 0, hd: 0 }));
  const tents = D.camp.tentSpots;
  for (let i = 0; i < Math.min(sim.state.tents, tents.length); i++) out.push({ id: `tent${i}`, kind: 'tent', model: 'tent', shape: 'circle', x: tents[i].x, z: tents[i].z, r: TENT_SOLID_R, hw: 0, hd: 0 });
  return out;
}

/** Clear distance between two solids (negative = overlapping). */
export function solidGap(a: LSolid, b: LSolid): number {
  if (a.shape === 'circle' && b.shape === 'circle') return Math.hypot(a.x - b.x, a.z - b.z) - a.r - b.r;
  if (a.shape === 'box' && b.shape === 'box') {
    const dx = Math.abs(a.x - b.x) - a.hw - b.hw;
    const dz = Math.abs(a.z - b.z) - a.hd - b.hd;
    if (dx > 0 && dz > 0) return Math.hypot(dx, dz);
    return Math.max(dx, dz);
  }
  const c = a.shape === 'circle' ? a : b;
  const bx = a.shape === 'circle' ? b : a;
  const dx = Math.abs(c.x - bx.x) - bx.hw;
  const dz = Math.abs(c.z - bx.z) - bx.hd;
  const out = dx > 0 && dz > 0 ? Math.hypot(dx, dz) : Math.max(dx, dz);
  return out - c.r;
}

/** Closest point of a solid to (x, z) (the point itself when inside). */
export function closestOn(s: LSolid, x: number, z: number): { x: number; z: number } {
  if (s.shape === 'circle') {
    const d = Math.hypot(x - s.x, z - s.z);
    if (d <= s.r || d < 1e-9) return { x, z };
    return { x: s.x + ((x - s.x) / d) * s.r, z: s.z + ((z - s.z) / d) * s.r };
  }
  return { x: Math.max(s.x - s.hw, Math.min(s.x + s.hw, x)), z: Math.max(s.z - s.hd, Math.min(s.z + s.hd, z)) };
}

/** Distance from (x, z) to a solid's surface (0 or negative inside). */
export function distTo(s: LSolid, x: number, z: number): number {
  if (s.shape === 'circle') return Math.hypot(x - s.x, z - s.z) - s.r;
  const q = closestOn(s, x, z);
  return Math.hypot(q.x - x, q.z - z);
}

/** The narrowest point between two solids: the closest points on each and their midpoint. */
export function gapMid(a: LSolid, b: LSolid): { pa: { x: number; z: number }; pb: { x: number; z: number }; mid: { x: number; z: number } } {
  let pa = closestOn(a, b.x, b.z);
  let pb = closestOn(b, pa.x, pa.z);
  for (let k = 0; k < 8; k++) {
    pa = closestOn(a, pb.x, pb.z);
    pb = closestOn(b, pa.x, pa.z);
  }
  return { pa, pb, mid: { x: (pa.x + pb.x) / 2, z: (pa.z + pb.z) / 2 } };
}
