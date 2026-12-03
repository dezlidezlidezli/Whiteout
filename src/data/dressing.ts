// Yard dressing for the view: floors, palisades/fences (solid for collision), solid natural edges, paths, frozen streams,
// clutter zones and hand-placed landmarks, per area. Every area's work loop is a compact walled yard that
// opens towards the camp; counters sit in gaps of the outer palisade with the Icebound crowd massed beyond.
// Clutter zones and landmarks are decorative only (no collision) and are kept out of walk lanes, stations,
// pads, conveyors, queues, helper homes and courier trails (checked by tests/layout.test.ts).

export type FloorType = 'planks' | 'cobble' | 'packedEarth' | 'ice' | 'stone';
export type XZ = [number, number];

export interface AreaDressing {
  /** Area id as used in world data. */
  area: string;
  /** Centre + size, axis-aligned. Later entries draw on top of earlier ones. */
  floors: { type: FloorType; x: number; z: number; w: number; d: number }[];
  /** Solid for collision (0.3 m thick); `at` = metres along the polyline where a gap is centred. */
  walls: { kind: 'palisade' | 'fence'; points: XZ[]; gaps?: { at: number; width: number }[] }[];
  paths: { type: 'trampled' | 'planks' | 'cobble' | 'ice'; points: XZ[]; width: number }[];
  /** Frozen streams/shorelines (decorative ice strips; fishing holes are ordinary Nodes placed on them). */
  streams: { points: XZ[]; width: number }[];
  clutterZones: {
    theme: 'kitchen' | 'lumber' | 'fishing' | 'mining' | 'camp' | 'beacon' | 'wild';
    x: number; z: number; w: number; d: number; density?: number;
  }[];
  /** Hand-placed decor (arches, watch towers, lamp posts, sign boards…). Decorative, no collision. */
  landmarks: { prop: string; x: number; z: number; yaw?: number; seed?: number }[];
  /** Natural boundaries where a built wall would look wrong (mountain rims, lake shelves, the valley's tree
   * line). With `solid: true` they block movement like a wall (EDGE_HALF thick, axis-aligned legs). Walls and
   * solid edges are the ONLY boundaries: there are no invisible walkable rects. */
  edges?: { kind: 'snowBank' | 'rocks' | 'trees' | 'iceShelf'; points: XZ[]; solid?: boolean }[];
}

/** Half-thickness of a solid natural edge (rocks, ice shelf, tree line). */
export const EDGE_HALF = 0.4;
/** Spacing of the circles that make a slanted solid edge leg (each EDGE_HALF + 0.1 in radius). */
export const EDGE_STEP = 0.6;

/** Rect (x0..x1, z0..z1) → centre + size. */
const box = (x0: number, x1: number, z0: number, z1: number) => ({ x: (x0 + x1) / 2, z: (z0 + z1) / 2, w: x1 - x0, d: z1 - z0 });

export const DRESSING: AreaDressing[] = [
  {
    area: 'camp',
    floors: [
      { type: 'packedEarth', ...box(-19.4, 19.4, -18, 12) },
      { type: 'cobble', ...box(-2.6, 2.6, -2.6, 2.6) },
    ],
    walls: [],
    // The valley's outer barrier (a solid tree line hugging everything) and the storm fringe's dressing are
    // generated when the world is placed (fringe.ts).
    paths: [
      { type: 'planks', width: 2.0, points: [[0, 2.8], [0, 12.0]] },
      { type: 'trampled', width: 2.2, points: [[-2.8, 0], [-19.4, 0]] },
      { type: 'trampled', width: 2.2, points: [[2.8, 0], [19.4, 0]] },
      { type: 'trampled', width: 2.2, points: [[0, -2.8], [0, -18.0]] },
    ],
    streams: [],
    clutterZones: [],
    landmarks: [
      { prop: 'lampPost', x: -1.6, z: 8.4 },
      { prop: 'lampPost', x: 1.6, z: 8.4 },
      { prop: 'lampPost', x: -14.0, z: -1.6 },
      { prop: 'lampPost', x: 14.0, z: 1.6 },
      { prop: 'lampPost', x: -1.6, z: -13.4 },
      { prop: 'lampPost', x: 1.6, z: -13.4 },
      // The camp's back corners, towards Ironridge: a woodpile and a sign so the edge of camp reads.
      { prop: 'firewoodRack', x: 16.8, z: -16.4, yaw: 0 },
      { prop: 'signBoard', x: -16.8, z: -16.4, yaw: 0 },
    ],
  },
  {
    area: 'kettleYard',
    floors: [
      { type: 'packedEarth', ...box(-6.5, 6.5, 7.5, 16.2) },
      { type: 'planks', ...box(-4.6, 6.5, 13.9, 16.2) },
    ],
    walls: [
      // Open to the camp (north); the two counters fill gaps in the south palisade.
      { kind: 'palisade', points: [[-6.8, 7.4], [-6.8, 16.2]] },
      { kind: 'fence', points: [[-6.8, 16.2], [6.8, 16.2]], gaps: [{ at: 4.6, width: 2.3 }, { at: 9.8, width: 2.3 }] },
      { kind: 'palisade', points: [[6.8, 16.2], [6.8, 7.4]] },
    ],
    paths: [{ type: 'planks', width: 1.6, points: [[-2.2, 7.6], [-2.2, 9.0]] }],
    streams: [{ points: [[-5.9, 5.6], [-5.9, 16.2]], width: 1.4 }],
    clutterZones: [
      { theme: 'kitchen', ...box(5.7, 6.5, 7.6, 9.4), density: 0.8 },
    ],
    // The Kettle Yard opens its whole north side (13.6 m) to the camp: a centred arch over the plank walk,
    // and lamp posts at the two wall ends mark the opening.
    landmarks: [{ prop: 'woodenArch', x: 0, z: 7.4, yaw: 0 }, { prop: 'lampPost', x: -6.8, z: 6.6 }, { prop: 'lampPost', x: 6.8, z: 6.6 }],
  },
  {
    area: 'pinewood',
    floors: [
      { type: 'packedEarth', ...box(-13.4, -7.6, -6.0, 8.0) },
      { type: 'planks', ...box(-12.8, -10.0, 2.0, 5.4) },
    ],
    walls: [
      // Gateway (east, z -3.2..3.2) plugged by the Pinewood frost wall until the Hearth opens it.
      { kind: 'palisade', points: [[-7.8, -3.2], [-7.8, -10.2], [-27.8, -10.2], [-27.8, 10.6]] },
      { kind: 'fence', points: [[-27.8, 10.6], [-7.8, 10.6]] },
      { kind: 'palisade', points: [[-7.8, 10.6], [-7.8, 3.2]] },
    ],
    paths: [{ type: 'trampled', width: 2.0, points: [[-4.6, 0], [-9.6, 0]] }],
    streams: [],
    clutterZones: [
    ],
    landmarks: [{ prop: 'woodenArch', x: -7.8, z: 0, yaw: Math.PI / 2 }, { prop: 'firewoodRack', x: -9.6, z: -8.4, yaw: Math.PI / 2 }, { prop: 'watchTower', x: -21.0, z: 9.8 }],
  },
  {
    area: 'frozenLake',
    floors: [
      // West strip by the gate, the south-shore boardwalk, the east-shore market.
      { type: 'packedEarth', ...box(7.6, 9.6, -16.4, -0.4) },
      { type: 'planks', ...box(7.6, 27.6, -0.4, 3.0) },
      { type: 'planks', ...box(11.6, 23.8, 5.2, 7.8) },
      { type: 'packedEarth', ...box(27.6, 35, -8.2, 7.8) },
      // The rink (= mech.ice): a rounded sheet made of three boxes.
      { type: 'ice', ...box(10.4, 26.4, -14.4, -1.2) },
      { type: 'ice', ...box(9.6, 27.2, -13.2, -2.4) },
      { type: 'ice', ...box(11.6, 25.2, -15.4, -0.6) },
    ],
    walls: [
      // Counters fill the two gaps in the south palisade; open to the camp (west).
      // The far (north) side of the rink is open lake: an ice shelf, not a wall.
      { kind: 'palisade', points: [[7.4, -3.2], [7.4, -16.6], [10.0, -16.6]] },
      { kind: 'palisade', points: [[27.6, -16.6], [35.2, -16.6], [35.2, 8.0]] },
      { kind: 'fence', points: [[35.2, 8.0], [7.4, 8.0]], gaps: [{ at: 13.6, width: 2.3 }, { at: 21.6, width: 2.3 }] },
      { kind: 'palisade', points: [[7.4, 8.0], [7.4, 3.2]] },
    ],
    paths: [{ type: 'trampled', width: 2.0, points: [[4.6, 0], [8.6, 0]] }],
    streams: [],
    edges: [{ kind: 'iceShelf', solid: true, points: [[10.0, -16.6], [27.6, -16.6]] }],
    // Shore only (never on the rink): nets and barrels in the west strip and the east shore.
    clutterZones: [{ theme: 'fishing', ...box(8.0, 9.2, -16.0, -14.4) }, { theme: 'fishing', ...box(33.8, 34.8, -7.6, -6.6) }],
    landmarks: [{ prop: 'dryingRack', x: 34.0, z: -1.8, yaw: Math.PI / 2 }, { prop: 'woodenArch', x: 7.4, z: 0, yaw: Math.PI / 2 },
      // The market lot stands ready (its pads appear at dawn): a closed stall marks it from the start.
      { prop: 'marketStall', x: 31.0, z: -7.6, yaw: 0 }],
  },
  {
    area: 'ironridge',
    floors: [
      { type: 'stone', ...box(-10, -0.8, -27, -17.4) },
      { type: 'cobble', ...box(-10, 8.8, -14.6, -8.8) },
      { type: 'planks', ...box(5.6, 8.8, -23.6, -15.4) },
    ],
    walls: [
      { kind: 'fence', points: [[-16.6, -7.4], [-3.2, -7.4]] },
      { kind: 'fence', points: [[3.2, -7.4], [9.0, -7.4]] },
      { kind: 'palisade', points: [[9.0, -7.4], [9.0, -34.2], [8.3, -34.2]], gaps: [{ at: 9.6, width: 2.3 }, { at: 14.6, width: 2.3 }] },
      { kind: 'palisade', points: [[-8.3, -34.2], [-16.6, -34.2], [-16.6, -7.4]] },
    ],
    paths: [{ type: 'trampled', width: 2.0, points: [[0, -4.2], [0, -7.8]] }],
    streams: [],
    clutterZones: [
      { theme: 'mining', ...box(-10, -8.6, -34, -32.6) },
      { theme: 'mining', ...box(-10, -8.8, -11.2, -10.4) },
      { theme: 'kitchen', ...box(6.6, 8.8, -34, -30.0) },
    ],
    landmarks: [{ prop: 'toolRack', x: -9.6, z: -23.2, yaw: Math.PI / 2 }, { prop: 'bellows', x: -1.0, z: -10.4 },
      { prop: 'woodenArch', x: 0, z: -7.4, yaw: 0 }],
  },
  {
    area: 'beaconPeak',
    floors: [{ type: 'stone', ...box(-8, 8, -60, -25) }],
    walls: [],
    edges: [{ kind: 'rocks', solid: true, points: [[-8.65, -25.9], [-8.65, -59.85], [8.65, -59.85], [8.65, -25.9]] }],
    paths: [],
    streams: [],
    clutterZones: [],
    landmarks: [{ prop: 'flagPole', x: -7.0, z: -30.2 }, { prop: 'flagPole', x: 7.0, z: -30.6 }],
  },
];

/** Solid boxes for every wall leg piece outside its gaps (axis-aligned legs, 0.3 m thick). */
export function wallSolids(d: AreaDressing[]): { x: number; z: number; hw: number; hd: number }[] {
  const out: { x: number; z: number; hw: number; hd: number }[] = [];
  for (const a of d) {
    for (const w of a.walls) {
      let along = 0;
      for (let i = 1; i < w.points.length; i++) {
        const [ax, az] = w.points[i - 1];
        const [bx, bz] = w.points[i];
        const len = Math.hypot(bx - ax, bz - az);
        // Cut this leg into pieces around the gaps that fall on it.
        const cuts: [number, number][] = [];
        for (const g of w.gaps ?? []) {
          const s0 = g.at - g.width / 2 - along;
          const s1 = g.at + g.width / 2 - along;
          if (s1 > 0 && s0 < len) cuts.push([Math.max(0, s0), Math.min(len, s1)]);
        }
        cuts.sort((p, q) => p[0] - q[0]);
        let t = 0;
        const piece = (t0: number, t1: number) => {
          if (t1 - t0 < 0.05) return;
          const x0 = ax + ((bx - ax) * t0) / len;
          const z0 = az + ((bz - az) * t0) / len;
          const x1 = ax + ((bx - ax) * t1) / len;
          const z1 = az + ((bz - az) * t1) / len;
          out.push({ x: (x0 + x1) / 2, z: (z0 + z1) / 2, hw: Math.abs(x1 - x0) / 2 + 0.15, hd: Math.abs(z1 - z0) / 2 + 0.15 });
        };
        for (const [c0, c1] of cuts) {
          piece(t, c0);
          t = Math.max(t, c1);
        }
        piece(t, len);
        along += len;
      }
    }
    // Solid natural edges: axis-aligned legs as boxes, a little thicker than a palisade (slanted legs: edgeCircles).
    for (const e of a.edges ?? []) {
      if (!e.solid) continue;
      for (let i = 1; i < e.points.length; i++) {
        const [ax, az] = e.points[i - 1];
        const [bx, bz] = e.points[i];
        if (ax !== bx && az !== bz) continue;
        out.push({ x: (ax + bx) / 2, z: (az + bz) / 2, hw: Math.abs(bx - ax) / 2 + EDGE_HALF, hd: Math.abs(bz - az) / 2 + EDGE_HALF });
      }
    }
  }
  return out;
}

/** Slanted legs of solid natural edges (the organic tree line): a chain of overlapping circles on the line. */
export function edgeCircles(d: AreaDressing[]): { x: number; z: number; r: number }[] {
  const out: { x: number; z: number; r: number }[] = [];
  for (const a of d) {
    for (const e of a.edges ?? []) {
      if (!e.solid) continue;
      for (let i = 1; i < e.points.length; i++) {
        const [ax, az] = e.points[i - 1];
        const [bx, bz] = e.points[i];
        if (ax === bx || az === bz) continue;
        const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / EDGE_STEP));
        for (let s = 0; s <= n; s++) out.push({ x: ax + ((bx - ax) * s) / n, z: az + ((bz - az) * s) / n, r: EDGE_HALF + 0.1 });
      }
    }
  }
  return out;
}
