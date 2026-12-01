// The valley around the yards: an organic outer barrier (a solid tree line) hugging everything that lives
// outside the yards, and the "storm fringe" of open snow inside it, filled with honest obstacles (pine
// clumps, boulders, fallen logs, a frozen pond, lookouts) that are solid exactly where they are drawn,
// with winding lanes at least 2 m wide between them. Pure, deterministic (seeded). World coordinates.

import type { AreaDressing, XZ } from './dressing';
import { segDist } from './declutter';
import type { CounterDef, DecorDef, GameData, Rect, Vec2 } from './types';

const CELL = 1.0;

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Counter queue slot (same packing as the sim's crowd: front row of one, rows of up to five). */
function crowdPoints(c: CounterDef): Vec2[] {
  const out: Vec2[] = [];
  const sp = c.queueSpacing;
  let row = 1;
  let first = 1;
  let cap = 3;
  out.push(c.queueStart);
  for (let slot = 1; slot < c.queueLen; slot++) {
    while (slot >= first + cap) {
      first += cap;
      row++;
      cap = Math.min(5, 1 + row * 2);
    }
    const col = slot - first - (cap - 1) / 2;
    const along = row * sp * 0.82 + Math.abs(col) * sp * 0.22;
    const side = col * sp * (1 + row * 0.03);
    out.push({ x: c.queueStart.x + c.queueDir.x * along - c.queueDir.z * side, z: c.queueStart.z + c.queueDir.z * along + c.queueDir.x * side });
  }
  return out;
}

type Shape = { kind: 'pt'; p: Vec2; m: number } | { kind: 'seg'; a: Vec2; b: Vec2; m: number } | { kind: 'box'; x0: number; x1: number; z0: number; z1: number; m: number };

/** Everything that must lie inside the valley, with the open snow it needs around it. */
function mustInclude(d: GameData, wallBoxes: { x: number; z: number; hw: number; hd: number; area: string }[]): Shape[] {
  const out: Shape[] = [];
  // Yards: 7 m of open snow beyond their walls; the camp: 5 m beyond its ground.
  for (const b of wallBoxes) out.push({ kind: 'box', x0: b.x - b.hw, x1: b.x + b.hw, z0: b.z - b.hd, z1: b.z + b.hd, m: 7 });
  const camp = d.areas.find((a) => a.id === 'camp')!.rects[0];
  out.push({ kind: 'box', ...camp, m: 5 });
  for (const a of d.areas) out.push({ kind: 'box', ...a.rects[0], m: 3 });
  // Crowds, their walk-in lanes and the walk home of the thawed.
  for (const s of d.stations) {
    if (s.type !== 'counter') continue;
    const c = s as CounterDef;
    for (const q of crowdPoints(c)) out.push({ kind: 'pt', p: q, m: 3.5 });
    out.push({ kind: 'seg', a: c.spawn, b: c.queueStart, m: 3 });
    let prev: Vec2 = c.queueStart;
    for (const q of c.exitPath) {
      out.push({ kind: 'seg', a: prev, b: q, m: 2.5 });
      prev = q;
    }
  }
  // Couriers' trails and helpers' homes.
  for (const h of d.helpers) {
    out.push({ kind: 'pt', p: h.home, m: 2.5 });
    if (h.route) for (let k = 1; k < h.route.length; k++) out.push({ kind: 'seg', a: h.route[k - 1], b: h.route[k], m: 3 });
  }
  // Gateways, the lost villagers and the plough lots.
  for (const g of d.gates) out.push({ kind: 'seg', a: g.a, b: g.b, m: 6 });
  for (const v of d.mech.villagers) out.push({ kind: 'pt', p: v, m: 3 });
  for (const z of d.mech.deepSnow) out.push({ kind: 'box', x0: z.x0, x1: z.x1, z0: z.z0, z1: z.z1, m: 3 });
  // Natural edges of the yards (Beacon Peak's rim, the lake's ice shelf).
  for (const a of d.dressing) for (const e of a.edges ?? []) for (let k = 1; k < e.points.length; k++) {
    out.push({ kind: 'seg', a: { x: e.points[k - 1][0], z: e.points[k - 1][1] }, b: { x: e.points[k][0], z: e.points[k][1] }, m: 6 });
  }
  return out;
}

function shapeDist(s: Shape, x: number, z: number): number {
  if (s.kind === 'pt') return Math.hypot(x - s.p.x, z - s.p.z);
  if (s.kind === 'seg') return segDist(x, z, s.a, s.b);
  return Math.hypot(Math.max(s.x0 - x, 0, x - s.x1), Math.max(s.z0 - z, 0, z - s.z1));
}

export interface Valley {
  /** Closed loops of the tree line (outer outline first, then any forest islands inside). */
  loops: XZ[][];
  bounds: Rect;
  /** Grid mask of the valley (1 = inside) and its geometry, for placement. */
  mask: Uint8Array;
  x0: number;
  z0: number;
  nx: number;
  nz: number;
  /** Distance (cells) from each inside cell to the barrier. */
  depth: Int32Array;
}

/** The valley: everything that must be inside, plus margins, outlined by an organic loop. */
export function buildValley(d: GameData, wallBoxes: { x: number; z: number; hw: number; hd: number; area: string }[]): Valley {
  const shapes = mustInclude(d, wallBoxes);
  let x0 = Infinity;
  let x1 = -Infinity;
  let z0 = Infinity;
  let z1 = -Infinity;
  const grow = (x: number, z: number, m: number) => {
    x0 = Math.min(x0, x - m);
    x1 = Math.max(x1, x + m);
    z0 = Math.min(z0, z - m);
    z1 = Math.max(z1, z + m);
  };
  for (const s of shapes) {
    if (s.kind === 'pt') grow(s.p.x, s.p.z, s.m);
    else if (s.kind === 'seg') (grow(s.a.x, s.a.z, s.m), grow(s.b.x, s.b.z, s.m));
    else (grow(s.x0, s.z0, s.m), grow(s.x1, s.z1, s.m));
  }
  x0 = Math.floor(x0) - 4;
  z0 = Math.floor(z0) - 4;
  const nx = Math.ceil(x1 + 4 - x0) + 1;
  const nz = Math.ceil(z1 + 4 - z0) + 1;
  let mask = new Uint8Array(nx * nz);
  for (const s of shapes) {
    let bx0: number, bx1: number, bz0: number, bz1: number;
    if (s.kind === 'pt') [bx0, bx1, bz0, bz1] = [s.p.x - s.m, s.p.x + s.m, s.p.z - s.m, s.p.z + s.m];
    else if (s.kind === 'seg') [bx0, bx1, bz0, bz1] = [Math.min(s.a.x, s.b.x) - s.m, Math.max(s.a.x, s.b.x) + s.m, Math.min(s.a.z, s.b.z) - s.m, Math.max(s.a.z, s.b.z) + s.m];
    else [bx0, bx1, bz0, bz1] = [s.x0 - s.m, s.x1 + s.m, s.z0 - s.m, s.z1 + s.m];
    const i0 = Math.max(0, Math.floor((bx0 - x0) / CELL));
    const i1 = Math.min(nx - 1, Math.ceil((bx1 - x0) / CELL));
    const j0 = Math.max(0, Math.floor((bz0 - z0) / CELL));
    const j1 = Math.min(nz - 1, Math.ceil((bz1 - z0) / CELL));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const c = j * nx + i;
      if (!mask[c] && shapeDist(s, x0 + (i + 0.5) * CELL, z0 + (j + 0.5) * CELL) <= s.m) mask[c] = 1;
    }
  }
  // Smooth the outline: close small notches (dilate 2, erode 2), then fill enclosed pockets under 80 m².
  const morph = (m: Uint8Array, grow: boolean) => {
    const out = new Uint8Array(m.length);
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      let any = false;
      let all = true;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        const a = i + di;
        const b = j + dj;
        const v = a >= 0 && b >= 0 && a < nx && b < nz ? m[b * nx + a] : 0;
        if (v) any = true;
        else all = false;
      }
      out[j * nx + i] = grow ? (any ? 1 : 0) : all ? 1 : 0;
    }
    return out;
  };
  mask = morph(morph(mask, true), true);
  mask = morph(morph(mask, false), false);
  const seen = new Uint8Array(nx * nz);
  for (let s = 0; s < nx * nz; s++) {
    if (mask[s] || seen[s]) continue;
    const comp: number[] = [];
    const st = [s];
    seen[s] = 1;
    let edge = false;
    while (st.length) {
      const c = st.pop()!;
      comp.push(c);
      const i = c % nx;
      const j = (c - i) / nx;
      if (i === 0 || j === 0 || i === nx - 1 || j === nz - 1) edge = true;
      for (const n of [i > 0 ? c - 1 : -1, i < nx - 1 ? c + 1 : -1, j > 0 ? c - nx : -1, j < nz - 1 ? c + nx : -1]) {
        if (n < 0 || seen[n] || mask[n]) continue;
        seen[n] = 1;
        st.push(n);
      }
    }
    if (!edge && comp.length < 80) for (const c of comp) mask[c] = 1;
  }
  // Depth: BFS distance from outside.
  const depth = new Int32Array(nx * nz).fill(-1);
  const q: number[] = [];
  for (let c = 0; c < nx * nz; c++) if (!mask[c]) (depth[c] = 0), q.push(c);
  for (let h = 0; h < q.length; h++) {
    const c = q[h];
    const i = c % nx;
    const j = (c - i) / nx;
    for (const n of [i > 0 ? c - 1 : -1, i < nx - 1 ? c + 1 : -1, j > 0 ? c - nx : -1, j < nz - 1 ? c + nx : -1]) {
      if (n < 0 || depth[n] >= 0) continue;
      depth[n] = depth[c] + 1;
      q.push(n);
    }
  }
  const loops = outline(mask, nx, nz, x0, z0);
  let bx0 = Infinity;
  let bx1 = -Infinity;
  let bz0 = Infinity;
  let bz1 = -Infinity;
  for (const l of loops) for (const [x, z] of l) {
    bx0 = Math.min(bx0, x);
    bx1 = Math.max(bx1, x);
    bz0 = Math.min(bz0, z);
    bz1 = Math.max(bz1, z);
  }
  return { loops, bounds: { x0: bx0 - 2, x1: bx1 + 2, z0: bz0 - 2, z1: bz1 + 2 }, mask, x0, z0, nx, nz, depth };
}

/** Boundary loops of a cell mask, smoothed into organic curves (Chaikin), as closed XZ polylines. */
function outline(mask: Uint8Array, nx: number, nz: number, x0: number, z0: number): XZ[][] {
  const inside = (i: number, j: number) => i >= 0 && j >= 0 && i < nx && j < nz && mask[j * nx + i] === 1;
  // Directed unit edges with the inside on the left; vertices are grid corners (i, j).
  const next = new Map<number, number[]>();
  const key = (i: number, j: number) => (i + 1) * 100000 + (j + 1);
  const add = (ai: number, aj: number, bi: number, bj: number) => {
    const k = key(ai, aj);
    const l = next.get(k) ?? [];
    l.push(key(bi, bj));
    next.set(k, l);
  };
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    if (!inside(i, j)) continue;
    if (!inside(i, j - 1)) add(i, j, i + 1, j);
    if (!inside(i + 1, j)) add(i + 1, j, i + 1, j + 1);
    if (!inside(i, j + 1)) add(i + 1, j + 1, i, j + 1);
    if (!inside(i - 1, j)) add(i, j + 1, i, j);
  }
  const loops: XZ[][] = [];
  const unkey = (k: number): [number, number] => [Math.floor(k / 100000) - 1, (k % 100000) - 1];
  for (const start of [...next.keys()].sort((a, b) => a - b)) {
    while ((next.get(start) ?? []).length) {
      const pts: [number, number][] = [];
      let cur = start;
      for (let guard = 0; guard < 200000; guard++) {
        const l = next.get(cur)!;
        const nk = l.shift()!;
        pts.push(unkey(cur));
        cur = nk;
        if (cur === start) break;
      }
      // Drop collinear corners, then smooth twice.
      let poly: XZ[] = pts.map(([i, j]) => [x0 + i * CELL, z0 + j * CELL]);
      poly = poly.filter((p, k) => {
        const a = poly[(k - 1 + poly.length) % poly.length];
        const b = poly[(k + 1) % poly.length];
        return (p[0] - a[0]) * (b[1] - p[1]) - (p[1] - a[1]) * (b[0] - p[0]) !== 0;
      });
      for (let it = 0; it < 2; it++) {
        const sm: XZ[] = [];
        for (let k = 0; k < poly.length; k++) {
          const a = poly[k];
          const b = poly[(k + 1) % poly.length];
          sm.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25], [a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]);
        }
        poly = sm;
      }
      poly = poly.map(([x, z]) => [Math.round(x * 100) / 100, Math.round(z * 100) / 100]);
      poly.push([poly[0][0], poly[0][1]]);
      if (poly.length > 8) loops.push(poly);
    }
  }
  // Outer outline (the largest) first.
  const area = (l: XZ[]) => Math.abs(l.reduce((s, p, k) => (k ? s + (l[k - 1][0] * p[1] - p[0] * l[k - 1][1]) : s), 0)) / 2;
  return loops.sort((a, b) => area(b) - area(a));
}

/** Is a cell of the valley free to hold fringe dressing (not a yard, crowd, lane, gate or the camp)? */
function reserved(d: GameData, wallBoxes: { x: number; z: number; hw: number; hd: number }[], lowOnly = false): (x: number, z: number, r: number) => boolean {
  const camp = d.areas.find((a) => a.id === 'camp')!.rects[0];
  const yards = d.areas.filter((a) => a.id !== 'camp').map((a) => a.rects[0]);
  const lanes: { a: Vec2; b: Vec2; m: number }[] = [];
  const pts: { p: Vec2; m: number }[] = [];
  for (const s of d.stations) {
    if (s.type !== 'counter') continue;
    const c = s as CounterDef;
    for (const q of crowdPoints(c)) pts.push({ p: q, m: 2.6 });
    lanes.push({ a: c.spawn, b: c.queueStart, m: 3.0 });
    // Keep the camera's view of each counter clear (the camera looks north from the south).
    lanes.push({ a: { x: c.x, z: c.z }, b: { x: c.x, z: c.z + 12 }, m: 4.0 });
    let prev: Vec2 = c.queueStart;
    for (const q of c.exitPath) {
      lanes.push({ a: prev, b: q, m: 2.2 });
      prev = q;
    }
  }
  for (const h of d.helpers) if (h.route) for (let k = 1; k < h.route.length; k++) lanes.push({ a: h.route[k - 1], b: h.route[k], m: 2.5 });
  // Low, walk-through scatter may lie along the walk-in lanes; nothing may stand in a crowd, a gateway or
  // a counter's camera view.
  if (lowOnly) {
    lanes.length = 0;
    for (const s of d.stations) if (s.type === 'counter') lanes.push({ a: { x: s.x, z: s.z }, b: { x: s.x, z: s.z + 12 }, m: 4.0 });
  }
  for (const g of d.gates) lanes.push({ a: g.a, b: g.b, m: 6.0 });
  for (const v of d.mech.villagers) pts.push({ p: v, m: 2.5 });
  return (x, z, r) => {
    if (x > camp.x0 - 1.5 - r && x < camp.x1 + 1.5 + r && z > camp.z0 - 1.5 - r && z < camp.z1 + 1.5 + r) return true;
    if (yards.some((y) => x > y.x0 - 1.5 - r && x < y.x1 + 1.5 + r && z > y.z0 - 1.5 - r && z < y.z1 + 1.5 + r)) return true;
    // Never within 1.5 m of a wall, so walls read cleanly from outside.
    if (wallBoxes.some((b) => Math.hypot(Math.max(Math.abs(x - b.x) - b.hw, 0), Math.max(Math.abs(z - b.z) - b.hd, 0)) < 1.5 + r)) return true;
    if (d.mech.deepSnow.some((z0) => x > z0.x0 - 1 - r && x < z0.x1 + 1 + r && z > z0.z0 - 1 - r && z < z0.z1 + 1 + r)) return true;
    if (pts.some((q) => Math.hypot(q.p.x - x, q.p.z - z) < q.m + r)) return true;
    return lanes.some((l) => segDist(x, z, l.a, l.b) < l.m + r);
  };
}

export interface Fringe {
  decor: DecorDef[];
  dressing: Pick<AreaDressing, 'floors' | 'clutterZones' | 'landmarks'>;
}

/**
 * The storm fringe's dressing: pine clumps, boulders and fallen logs (solid where drawn), a frozen pond,
 * lookouts and a campfire ring, with lanes ≥ 2 m between clusters; denser towards the tree line.
 * `solidR` gives each model's collision radius (PROP_SOLID).
 */
export function growFringe(d: GameData, v: Valley, wallBoxes: { x: number; z: number; hw: number; hd: number }[], solidR: (model: string) => number): Fringe {
  const r = rng(4242);
  const isReserved = reserved(d, wallBoxes);
  const inValley = (x: number, z: number) => {
    const i = Math.floor((x - v.x0) / CELL);
    const j = Math.floor((z - v.z0) / CELL);
    return i >= 0 && j >= 0 && i < v.nx && j < v.nz && v.mask[j * v.nx + i] === 1;
  };
  const depthAt = (x: number, z: number) => {
    const i = Math.floor((x - v.x0) / CELL);
    const j = Math.floor((z - v.z0) / CELL);
    return i >= 0 && j >= 0 && i < v.nx && j < v.nz ? v.depth[j * v.nx + i] : 0;
  };
  // Everything solid already standing (stations, decor), to keep 2 m lanes from.
  const placed: { x: number; z: number; r: number; cluster: number }[] = [];
  for (const s of d.stations) if (s.solid) placed.push({ x: s.x, z: s.z, r: 'r' in s.solid ? s.solid.r : Math.hypot(s.solid.hw, s.solid.hd), cluster: -1 });
  for (const o of d.decor) if (o.solid) placed.push({ x: o.x, z: o.z, r: 'r' in o.solid ? o.solid.r : Math.hypot(o.solid.hw, o.solid.hd), cluster: -1 });
  const decor: DecorDef[] = [];
  const free = (x: number, z: number, rr: number, cluster: number) => {
    if (!inValley(x, z) || depthAt(x, z) < 2 + rr) return false; // clear of the tree line itself
    if (isReserved(x, z, rr)) return false;
    // Lanes of at least 2 m between different clusters; members of one clump stand tight together.
    return placed.every((p) => Math.hypot(p.x - x, p.z - z) >= p.r + rr + (p.cluster === cluster ? 0.1 : 2.2));
  };
  let n = 0;
  const put = (model: string, x: number, z: number, cluster: number, extra: Partial<DecorDef> = {}) => {
    const sr = solidR(model) * (extra.scale ?? 1);
    if (!free(x, z, sr, cluster)) return false;
    placed.push({ x, z, r: sr, cluster });
    decor.push({ id: `fringe${n++}`, area: 'camp', model, x: Math.round(x * 100) / 100, z: Math.round(z * 100) / 100, rot: r() * 6.28, seed: n, ...extra });
    return true;
  };
  // Landmarks first, where there is the most room: a frozen pond, two lookouts, a campfire ring and a well.
  const spots: { x: number; z: number; depth: number }[] = [];
  for (let j = 0; j < v.nz; j += 3) for (let i = 0; i < v.nx; i += 3) {
    const x = v.x0 + (i + 0.5) * CELL;
    const z = v.z0 + (j + 0.5) * CELL;
    if (!inValley(x, z) || isReserved(x, z, 3.5)) continue;
    spots.push({ x, z, depth: depthAt(x, z) });
  }
  spots.sort((a, b) => b.depth - a.depth || a.x - b.x || a.z - b.z);
  const floors: AreaDressing['floors'] = [];
  const landmarks: AreaDressing['landmarks'] = [];
  const used: Vec2[] = [];
  const far = (s: Vec2, m: number) => used.every((u) => Math.hypot(u.x - s.x, u.z - s.z) > m);
  const features = ['pond', 'watchTower', 'campfireRing', 'watchTower', 'well'];
  let fi = 0;
  for (const s of spots) {
    if (fi >= features.length) break;
    if (!far(s, 18)) continue;
    const f = features[fi];
    if (f === 'pond') {
      if (isReserved(s.x, s.z, 4.5)) continue;
      floors.push({ type: 'ice', x: s.x, z: s.z, w: 6, d: 4 });
      for (let k = 0; k < 5; k++) {
        const a = (k / 5) * Math.PI * 2 + r();
        put('iceShards', s.x + Math.cos(a) * 3.8, s.z + Math.sin(a) * 2.9, 1000 + fi);
      }
    } else if (!put(f, s.x, s.z, 1000 + fi)) continue;
    used.push(s);
    fi++;
  }
  // Clusters on a jittered grid: denser towards the tree line.
  let cluster = 0;
  for (let j = 0; j < v.nz; j += 4) for (let i = 0; i < v.nx; i += 4) {
    const cx = v.x0 + (i + r() * 4) * CELL;
    const cz = v.z0 + (j + r() * 4) * CELL;
    if (!inValley(cx, cz)) continue;
    const dep = depthAt(cx, cz);
    const p = Math.max(0.12, Math.min(0.85, 1 - (dep - 3) / 9));
    if (r() > p) continue;
    cluster++;
    const roll = r();
    if (roll < 0.5) {
      // A clump of 2–5 snowy pines.
      const k = 2 + Math.floor(r() * 4);
      for (let m = 0; m < k; m++) {
        const a = r() * 6.28;
        const dd = m === 0 ? 0 : 0.9 + r() * 0.5;
        put('pineSnowy', cx + Math.cos(a) * dd, cz + Math.sin(a) * dd, cluster, { scale: 0.85 + r() * 0.5 });
      }
    } else if (roll < 0.78) {
      // Boulders.
      if (r() < 0.5) put('snowyBoulderCluster', cx, cz, cluster);
      else for (let m = 0; m < 2 + Math.floor(r() * 2); m++) put('rock', cx + (r() - 0.5) * 1.4, cz + (r() - 0.5) * 1.4, cluster, { scale: 0.8 + r() * 0.5 });
    } else if (roll < 0.92) {
      // A fallen log with a stump: solid along its length (two circles under the drawn log).
      const rot = r() < 0.5 ? 0 : Math.PI / 2;
      const solid = rot === 0 ? { hw: 1.0, hd: 0.35 } : { hw: 0.35, hd: 1.0 };
      if (put('fallenLog', cx, cz, cluster, { rot, solid })) put('stump', cx + (rot === 0 ? 1.8 : 0), cz + (rot === 0 ? 0 : 1.8), cluster);
    } else {
      put('stump', cx, cz, cluster);
      put('pineSnowy', cx + 1.0, cz + 0.3, cluster, { scale: 0.9 });
    }
  }
  // Non-solid low scatter over the remaining open snow (wild clutter zones), off every lane.
  const clutterZones: AreaDressing['clutterZones'] = [];
  const lowReserved = reserved(d, wallBoxes, true);
  for (let j = 0; j < v.nz; j += 4) for (let i = 0; i < v.nx; i += 4) {
    const x = v.x0 + (i + 2) * CELL;
    const z = v.z0 + (j + 2) * CELL;
    if (!inValley(x, z) || lowReserved(x, z, 1.0) || depthAt(x, z) < 1.5) continue;
    if (decor.some((o) => Math.hypot(o.x - x, o.z - z) < 2.0)) continue;
    clutterZones.push({ theme: 'wild', x, z, w: 3, d: 3, density: 0.6 });
  }
  return { decor, dressing: { floors, clutterZones, landmarks } };
}

/** Tree-line solids: a chain of circles along every loop (any orientation), drawn as the tree line. */
export function loopCircles(loops: XZ[][], r: number, spacing: number): { x: number; z: number; r: number }[] {
  const out: { x: number; z: number; r: number }[] = [];
  for (const l of loops) {
    for (let k = 1; k < l.length; k++) {
      const [ax, az] = l[k - 1];
      const [bx, bz] = l[k];
      const len = Math.hypot(bx - ax, bz - az);
      const n = Math.max(1, Math.ceil(len / spacing));
      for (let s = 0; s < n; s++) out.push({ x: ax + ((bx - ax) * s) / n, z: az + ((bz - az) * s) / n, r });
    }
  }
  return out;
}
