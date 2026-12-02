// Perf accounting: triangles of the path/floor dressing built from the real game data (per area and kind).
import * as THREE from 'three';
import { GAME_DATA } from '../data';
import { createFencePath, createFloor, createPathStrip, createWallPath } from '../view/models';
import { triCount } from '../view/models/geo';

export function dressCost(): Record<string, number> {
  const out: Record<string, number> = {};
  const add = (k: string, o: THREE.Object3D) => { out[k] = (out[k] ?? 0) + triCount(o); };
  for (const a of GAME_DATA.dressing) {
    for (const f of a.floors) if (f.type !== 'ice') add(`${a.area}:floor:${f.type}`, createFloor(f.type, f.w, f.d, { seed: 1 }));
    for (const p of a.paths) add(`${a.area}:path:${p.type}`, createPathStrip(p.points, { width: p.width, type: p.type }));
    for (const s of a.streams) add(`${a.area}:stream`, createPathStrip(s.points, { width: s.width, type: 'ice' }));
    for (const w of a.walls) add(`${a.area}:wall:${w.kind}`, w.kind === 'fence' ? createFencePath(w.points, { gaps: w.gaps, radius: 0.3 }) : createWallPath(w.points, { gaps: w.gaps, radius: 0.3 }));
  }
  return out;
}
