// Fits each solid prop's collision to what is drawn at walking height (footprint.ts), so the rule "walls
// (and whatever is drawn solid) are the only blockers" holds for buildings and props too. Pure data.

import { fitBoxes } from './footprint';
import type { DecorDef, StationDef } from './types';

/** Models whose collision is fitted from their measured footprint (boxes; rotations snapped to quarter turns). */
export const FITTED_MODELS = new Set([
  'cabin', 'greatKitchen', 'forge', 'sawmill', 'smokehouse', 'shaftPile', 'noticeBoard', 'monument', 'foundBoard',
  'windGap', 'sled', 'mineLift', 'fallenLog',
]);

type Def = { model: string; rot?: number; scale?: number; solid?: StationDef['solid']; extraSolids?: StationDef['extraSolids'] };

/** Snap a rotation to the nearest quarter turn (fitted props stand square to the world). */
export const quarter = (rot: number) => Math.round(rot / (Math.PI / 2)) * (Math.PI / 2);

export function fitSolid<T extends Def>(d: T): T {
  if (!FITTED_MODELS.has(d.model)) return d;
  const rot = quarter(d.rot ?? 0);
  const boxes = fitBoxes(d.model, rot, d.scale ?? 1);
  if (!boxes || !boxes.length) return d;
  const [first, ...rest] = boxes;
  const r2 = (v: number) => Math.round(v * 100) / 100;
  const out: T = { ...d, rot: d.rot === undefined && rot === 0 ? undefined : rot, solid: { hw: r2(first.hw), hd: r2(first.hd), ox: r2(first.ox), oz: r2(first.oz) } };
  if (rest.length) out.extraSolids = rest.map((b) => ({ ox: r2(b.ox), oz: r2(b.oz), hw: r2(b.hw), hd: r2(b.hd) }));
  else delete out.extraSolids;
  // A station is used from just outside its (now true) footprint.
  const st = out as unknown as StationDef;
  if ('reach' in st && typeof st.reach === 'number') {
    const ext = Math.max(...boxes.map((b) => Math.max(Math.abs(b.ox) + b.hw, Math.abs(b.oz) + b.hd)));
    st.reach = Math.max(st.reach, Math.round((ext + 0.95) * 100) / 100);
  }
  return out;
}

export function fitAll(decor: DecorDef[], stations: StationDef[]): { decor: DecorDef[]; stations: StationDef[] } {
  return { decor: decor.map((d) => fitSolid(d)), stations: stations.map((s) => ('model' in s ? fitSolid(s as StationDef & { model: string }) : s)) };
}
