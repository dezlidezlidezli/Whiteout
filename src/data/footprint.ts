// Walking-height footprints of the solid models, so that what is drawn solid IS solid (and nothing else).
//
// How this table was measured: every model was built with the view's createProp(name, { seed: 1 }) (beacon
// at level 4, hearth at 5) in a node/vitest scratch script; each triangle of every visible mesh (instances
// included) was clipped to the slab 0.15 m <= y <= 1.2 m (where a walker's body is), and the clipped
// polygons' x/z extents were collected in the model's own frame (unscaled, unrotated, +z = front).
// Values are metres, rounded to 0.05. Re-measure when a model changes shape.
//
// Pure data (no three.js). Used by solids.ts to fit each prop's collision box, and by the layout audit.

/** Local walking-height footprint (x0..x1, z0..z1) of a model at scale 1, rotation 0. */
export interface ModelFootprint {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  /** Separate solid parts (e.g. the two stone fins of a wind gap), when one box would fill a walkable gap. */
  parts?: { x0: number; x1: number; z0: number; z1: number }[];
}

/** The Hearth grows with its level: its round solid per level (covers the measured walking-height drawing). */
export const HEARTH_SOLID_R = [1.25, 1.25, 1.25, 1.7, 2.55];
/** Walking-height footprint of the Hearth per level (measured as above, levels 1..5). */
export const HEARTH_FOOTPRINT: ModelFootprint[] = [
  { x0: -1.7, x1: 0.8, z0: -0.85, z1: 1.4 },
  { x0: -2.15, x1: 2.05, z0: -1.1, z1: 1.15 },
  { x0: -1.25, x1: 1.25, z0: -1.25, z1: 1.25 },
  { x0: -2.05, x1: 2.05, z0: -2.05, z1: 2.05 },
  { x0: -2.85, x1: 2.85, z0: -2.85, z1: 2.85 },
];
/** A raised tent's round solid (camp.tentSpots): covers the tent's walking-height drawing. */
export const TENT_SOLID_R = 1.15;

export const MODEL_FOOTPRINT: Record<string, ModelFootprint> = {
  cabin: { x0: -2.15, x1: 2.75, z0: -1.85, z1: 1.95 },
  greatKitchen: { x0: -3.2, x1: 3.2, z0: -2.4, z1: 2.8 },
  forge: { x0: -1.45, x1: 1.75, z0: -1.05, z1: 0.95 },
  sawmill: { x0: -1.85, x1: 1.75, z0: -1.1, z1: 1.2 },
  smokehouse: { x0: -1.4, x1: 1.65, z0: -1.0, z1: 1.05 },
  shaftPile: { x0: -1.6, x1: 1.6, z0: -1.55, z1: 1.55 },
  noticeBoard: { x0: -1.05, x1: 1.05, z0: -0.1, z1: 0.1 },
  monument: { x0: -2.45, x1: 2.45, z0: -2.45, z1: 2.45 },
  foundBoard: { x0: -2.4, x1: 2.4, z0: -0.2, z1: 0.2 },
  windGap: { x0: -2.35, x1: 2.4, z0: -0.65, z1: 1.05, parts: [{ x0: -2.35, x1: -1.0, z0: -0.65, z1: 1.05 }, { x0: 1.0, x1: 2.4, z0: -0.65, z1: 1.05 }] },
  caravan: { x0: -0.9, x1: 0.9, z0: -2.05, z1: 2.8 },
  sled: { x0: -0.5, x1: 0.5, z0: -0.85, z1: 1.4 },
  kettle: { x0: -0.95, x1: 1.1, z0: -0.85, z1: 1.2 },
  mineLift: { x0: -1.15, x1: 1.15, z0: -1.05, z1: 1.05 },
  capstan: { x0: -0.45, x1: 0.45, z0: -0.45, z1: 0.45 },
  marketStall: { x0: -1.35, x1: 1.15, z0: -0.45, z1: 1.1 },
  well: { x0: -1.15, x1: 1.0, z0: -0.9, z1: 0.9 },
  campfireRing: { x0: -1.45, x1: 1.45, z0: -1.45, z1: 1.45 },
  watchTower: { x0: -1.05, x1: 1.05, z0: -1.05, z1: 1.35 },
  fallenLog: { x0: -1.6, x1: 1.55, z0: -1.0, z1: 1.1 },
  statue: { x0: -0.65, x1: 0.65, z0: -0.65, z1: 0.65 },
  iceSculpture: { x0: -0.75, x1: 0.65, z0: -0.5, z1: 0.5 },
  trailBrazier: { x0: -0.8, x1: 0.8, z0: -0.85, z1: 0.85 },
  brazier: { x0: -0.55, x1: 0.55, z0: -0.55, z1: 0.55 },
  barrel: { x0: -0.35, x1: 0.35, z0: -0.4, z1: 0.4 },
  crate: { x0: -0.6, x1: 0.6, z0: -0.6, z1: 0.6 },
  snowman: { x0: -0.5, x1: 0.5, z0: -0.5, z1: 0.5 },
  bench: { x0: -0.9, x1: 0.9, z0: -0.3, z1: 0.2 },
  hearth: { x0: -2.85, x1: 2.85, z0: -2.85, z1: 2.85 },
  beacon: { x0: -2.15, x1: 2.15, z0: -2.15, z1: 2.15 },
  tent: { x0: -1.55, x1: 1.3, z0: -1.3, z1: 1.65 },
  fishCrate: { x0: -0.65, x1: 0.65, z0: -0.4, z1: 0.4 },
  woodPile: { x0: -0.7, x1: 1.35, z0: -0.55, z1: 0.55 },
  storageTable: { x0: -0.85, x1: 0.85, z0: -0.45, z1: 0.45 },
  buriedCrate: { x0: -0.8, x1: 0.8, z0: -0.75, z1: 0.75 },
  rock: { x0: -0.75, x1: 0.75, z0: -0.6, z1: 0.65 },
  snowyBoulderCluster: { x0: -1.2, x1: 0.85, z0: -1.35, z1: 1.1 },
  stump: { x0: -0.35, x1: 0.35, z0: -0.35, z1: 0.35 },
  iceShards: { x0: -0.25, x1: 0.3, z0: -0.45, z1: 0.25 },
  oreVein: { x0: -1.45, x1: 1.3, z0: -1.0, z1: 1.5 },
  iceHole: { x0: -0.85, x1: 0.95, z0: -0.85, z1: 0.95 },
  counter: { x0: -1.05, x1: 1.05, z0: -0.45, z1: 0.4 },
};

/**
 * Collision boxes (offsets from the prop's position, axis-aligned in the world) covering a model's
 * walking-height footprint at the given rotation (a multiple of a quarter turn) and scale; null when the
 * rotation is not a quarter turn (the caller must snap it) or the model is not in the table.
 */
export function fitBoxes(model: string, rot = 0, scale = 1): { ox: number; oz: number; hw: number; hd: number }[] | null {
  const f = MODEL_FOOTPRINT[model];
  if (!f) return null;
  const q = Math.round(rot / (Math.PI / 2));
  if (Math.abs(rot - q * (Math.PI / 2)) > 1e-3) return null;
  const turn = ((q % 4) + 4) % 4;
  return (f.parts ?? [f]).map((r) => {
    // Rotate the rect's corners by rot (view: rotation.y = rot maps local (x, z) to (x cos + z sin, -x sin + z cos)).
    const pts = [[r.x0, r.z0], [r.x1, r.z0], [r.x1, r.z1], [r.x0, r.z1]].map(([x, z]) => {
      const c = [1, 0, -1, 0][turn];
      const s = [0, 1, 0, -1][turn];
      return [(x * c + z * s) * scale, (-x * s + z * c) * scale];
    });
    const xs = pts.map((p) => p[0]);
    const zs = pts.map((p) => p[1]);
    const x0 = Math.min(...xs);
    const x1 = Math.max(...xs);
    const z0 = Math.min(...zs);
    const z1 = Math.max(...zs);
    return { ox: (x0 + x1) / 2, oz: (z0 + z1) / 2, hw: (x1 - x0) / 2, hd: (z1 - z0) / 2 };
  });
}
