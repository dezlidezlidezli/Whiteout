// Yard dressing from `data.dressing`: floors, palisades/fences, paths, frozen streams, landmarks and
// themed clutter, plus natural ground scatter over the open snow. Everything static is MERGED per
// area and material (a handful of draw calls per yard). Areas behind frost walls stay hidden until
// they open. Walls, landmarks and clutter use see-through materials (occlude.ts).

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { GameData } from '../data';
import type { Sim } from '../sim';
import type { GroundUniforms } from './ground';
import { SnowMask, type MaskShape } from './snowmask';
import {
  createFencePath, createFloor, createIceSheet, createPathStrip, createProp, createWallPath, getScatterMesh, type ScatterKind, type XZ,
} from './models';
import { seeThrough } from './occlude';
import { FLOOR_BASE, FLOOR_STEP, PATH_Y, type SurfaceMap } from './surface';

/** The camp is a green meadow around the Hearth: no big earth slab or snowy trampled strips there. */
export function skipCampFloor(area: string, type: string): boolean {
  return area === 'camp' && type === 'packedEarth';
}

type AreaD = GameData['dressing'][number];
type Theme = AreaD['clutterZones'][number]['theme'];

const CLUTTER: Record<Theme, string[]> = {
  kitchen: ['crateStack', 'barrelCluster', 'sackPile', 'potShelf', 'basketPile', 'washTub', 'crateStack'],
  lumber: ['firewoodRack', 'fallenLog', 'toolRack', 'crateStack', 'sackPile', 'firewoodRack'],
  fishing: ['dryingRack', 'basketPile', 'barrelCluster', 'supplySled', 'washTub'],
  mining: ['toolRack', 'crateStack', 'barrelCluster', 'supplySled', 'snowyBoulderCluster'],
  camp: ['firewoodRack', 'basketPile', 'crateStack', 'barrelCluster', 'bench'],
  beacon: ['crateStack', 'toolRack', 'sackPile', 'snowyBoulderCluster'],
  // Out in the open snow nothing un-solid may look like an obstacle: only walk-through greenery and drifts.
  wild: ['bush', 'sapling', 'snowBank', 'bush', 'sapling'],
};

function rng(seed: number): () => number {
  let s = (seed * 2654435761) >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 4294967296;
  };
}

interface Bucket {
  mat: THREE.Material;
  geos: THREE.BufferGeometry[];
  cast: boolean;
}

/** Bake every visible mesh under `roots` into one merged mesh per (material, attributes, shadow). */
function mergeStatic(roots: THREE.Object3D[], see: boolean, castWalls: boolean): THREE.Mesh[] {
  const buckets = new Map<string, Bucket>();
  for (const root of roots) {
    root.updateMatrixWorld(true);
    root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || Array.isArray(m.material)) return;
      for (let p: THREE.Object3D | null = m; p; p = p.parent) if (!p.visible) return;
      let g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
      g.applyMatrix4(m.matrixWorld);
      // Keep only the attributes every art mesh shares.
      for (const name of Object.keys(g.attributes)) if (!['position', 'normal', 'color', 'uv'].includes(name)) g.deleteAttribute(name);
      if (!g.attributes.normal) g.computeVertexNormals();
      const attrs = Object.keys(g.attributes).sort().join(',');
      const cast = castWalls && m.castShadow;
      const key = `${m.material.uuid}|${attrs}|${cast}`;
      let b = buckets.get(key);
      if (!b) {
        b = { mat: m.material, geos: [], cast };
        buckets.set(key, b);
      }
      b.geos.push(g);
      g = null as unknown as THREE.BufferGeometry;
    });
  }
  const out: THREE.Mesh[] = [];
  for (const b of buckets.values()) {
    const merged = mergeGeometries(b.geos, false);
    for (const g of b.geos) g.dispose();
    if (!merged) continue;
    merged.computeBoundingSphere();
    const solid = !b.mat.transparent && b.mat.blending === THREE.NormalBlending;
    const mesh = new THREE.Mesh(merged, see && solid ? seeThrough(b.mat) : b.mat);
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    out.push(mesh);
    if (b.cast) {
      // A whole yard merged into one mesh always overlaps the shadow camera, so its every triangle went
      // through the shadow pass. Casting is done instead by 36 m tiles of the same triangles that only the
      // shadow camera sees (layer SHADOW_LAYER): the shadow pass culls the tiles it cannot see.
      mesh.castShadow = false;
      for (const t of shadowTiles(merged, b.mat)) out.push(t);
    }
  }
  return out;
}

/** Layer used only by the sun's shadow camera (shadow-only proxy meshes). */
export const SHADOW_LAYER = 1;

function shadowTiles(g: THREE.BufferGeometry, mat: THREE.Material): THREE.Mesh[] {
  const pos = g.attributes.position as THREE.BufferAttribute;
  const T = 36;
  const tiles = new Map<string, number[]>();
  for (let i = 0; i < pos.count; i += 3) {
    const cx = (pos.getX(i) + pos.getX(i + 1) + pos.getX(i + 2)) / 3;
    const cz = (pos.getZ(i) + pos.getZ(i + 1) + pos.getZ(i + 2)) / 3;
    const k = `${Math.floor(cx / T)},${Math.floor(cz / T)}`;
    let l = tiles.get(k);
    if (!l) tiles.set(k, (l = []));
    for (let j = 0; j < 3; j++) l.push(pos.getX(i + j), pos.getY(i + j), pos.getZ(i + j));
  }
  const out: THREE.Mesh[] = [];
  for (const arr of tiles.values()) {
    const tg = new THREE.BufferGeometry();
    tg.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3));
    tg.computeBoundingSphere();
    const m = new THREE.Mesh(tg, mat);
    m.castShadow = true;
    m.receiveShadow = false;
    m.matrixAutoUpdate = false;
    m.layers.set(SHADOW_LAYER);
    out.push(m);
  }
  return out;
}

interface Rect { x0: number; z0: number; x1: number; z1: number }

/** Axis-aligned bounds of a polyline strip of width w (per segment, so L-shaped paths stay tight). */
function stripRects(points: XZ[], w: number): Rect[] {
  const out: Rect[] = [];
  for (let i = 1; i < points.length; i++) {
    const [ax, az] = points[i - 1];
    const [bx, bz] = points[i];
    out.push({ x0: Math.min(ax, bx) - w / 2, z0: Math.min(az, bz) - w / 2, x1: Math.max(ax, bx) + w / 2, z1: Math.max(az, bz) + w / 2 });
  }
  return out;
}

const DEBUG = typeof location !== 'undefined' && new URLSearchParams(location.search).has('debug');

/** Props for a data-authored edge run, spaced along the polyline with natural jitter. */
const EDGE_KIT: Record<string, { props: string[]; step: number; jitter: number; along: boolean }> = {
  snowBank: { props: ['snowBank', 'snowBank', 'snowyBoulderCluster'], step: 3.4, jitter: 0.35, along: true },
  rocks: { props: ['snowyBoulderCluster', 'rock', 'snowyBoulderCluster', 'snowBank'], step: 2.0, jitter: 0.5, along: false },
  trees: { props: ['pineSnowy', 'pineSnowy', 'bush', 'pineSnowy'], step: 2.3, jitter: 0.6, along: false },
  iceShelf: { props: ['iceShards', 'snowBank', 'iceShards'], step: 2.2, jitter: 0.3, along: true },
};

/** Is (x, z) inside a closed loop (and at least 1.5 m from it)? */
function inLoop(loop: XZ[], x: number, z: number): boolean {
  let inside = false;
  for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
    if ((loop[i][1] > z) !== (loop[j][1] > z) && x < ((loop[j][0] - loop[i][0]) * (z - loop[i][1])) / (loop[j][1] - loop[i][1]) + loop[i][0]) inside = !inside;
  }
  if (!inside) return false;
  for (let i = 1; i < loop.length; i++) if (segDist(x, z, loop[i - 1], loop[i]) < 1.5) return false;
  return true;
}

/** Solid edges are dense and stay inside their solid band (EDGE_HALF either side of the line). */
const SOLID_KIT: Record<string, { props: string[]; step: number; jitter: number; along: boolean }> = {
  snowBank: { props: ['snowBank', 'snowyBoulderCluster', 'snowBank'], step: 1.6, jitter: 0.2, along: true },
  rocks: { props: ['snowyBoulderCluster', 'rock', 'snowyBoulderCluster'], step: 1.25, jitter: 0.22, along: false },
  trees: { props: ['pineSnowy', 'pineSnowy', 'pineSnowy', 'bush'], step: 1.0, jitter: 0.3, along: false },
  iceShelf: { props: ['iceShards', 'snowBank', 'iceShards'], step: 1.4, jitter: 0.2, along: true },
};

/** Props for one edge, chunked (~12 m) so each chunk is merged and frustum-culled on its own. Solid edges
 *  also get a second, staggered row just outside the band (unreachable) so the line reads impassable. */
function edgeChunks(kind: string, points: XZ[], solid: boolean, seed: number): { roots: THREE.Object3D[]; onLine: { x: number; z: number }[] }[] {
  const kit = (solid ? SOLID_KIT : EDGE_KIT)[kind] ?? EDGE_KIT.snowBank;
  const rand = rng(seed);
  let cx = 0;
  let cz = 0;
  for (const p of points) {
    cx += p[0];
    cz += p[1];
  }
  cx /= points.length;
  cz /= points.length;
  const chunks: { roots: THREE.Object3D[]; onLine: { x: number; z: number }[] }[] = [];
  let cur = { roots: [] as THREE.Object3D[], onLine: [] as { x: number; z: number }[] };
  const place = (name: string, x: number, z: number, yaw: number, sc: number) => {
    const o = createProp(name, { seed: Math.floor(rand() * 999) });
    o.position.set(x, 0, z);
    o.rotation.y = yaw;
    o.scale.setScalar(sc);
    cur.roots.push(o);
  };
  // Walk the polyline by arc length (legs may be much shorter than the spacing).
  const cum: number[] = [0];
  for (let i = 1; i < points.length; i++) cum.push(cum[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
  const total = cum[cum.length - 1];
  const closed = points.length > 2 && Math.hypot(points[0][0] - points[points.length - 1][0], points[0][1] - points[points.length - 1][1]) < 0.01;
  const n = Math.max(1, Math.round(total / kit.step));
  let leg = 1;
  const at = (d: number) => {
    while (leg < points.length - 1 && cum[leg] < d) leg++;
    while (leg > 1 && cum[leg - 1] > d) leg--;
    const [ax, az] = points[leg - 1];
    const [bx, bz] = points[leg];
    const l = cum[leg] - cum[leg - 1] || 1;
    const t = Math.max(0, Math.min(1, (d - cum[leg - 1]) / l));
    const yaw = Math.atan2(bx - ax, bz - az);
    let nx = Math.cos(yaw);
    let nz = -Math.sin(yaw);
    // Outward = away from the run's centre (for a closed loop: out of the valley).
    if (nx * ((ax + bx) / 2 - cx) + nz * ((az + bz) / 2 - cz) < 0) {
      nx = -nx;
      nz = -nz;
    }
    return { x: ax + (bx - ax) * t, z: az + (bz - az) * t, yaw, nx, nz };
  };
  for (let k = 0; k <= n; k++) {
    if (k === n && closed) break; // the loop's end is its start
    const q = at((k / n) * total);
    // Solid tree lines lean outward (canopies must not overhang the walkable side by more than a hand).
    const j = solid && kind === 'trees' ? rand() * kit.jitter : (rand() - 0.5) * 2 * kit.jitter;
    const x = q.x + q.nx * j;
    const z = q.z + q.nz * j;
    const sc = solid && kind === 'trees' ? 0.62 + rand() * 0.16 : 0.85 + rand() * 0.35;
    place(kit.props[Math.floor(rand() * kit.props.length)], x, z, (kit.along ? q.yaw + Math.PI / 2 : rand() * Math.PI * 2) + (rand() - 0.5) * 0.3, sc);
    cur.onLine.push({ x, z });
    if (solid && kind === 'trees' && k < n && k % 2 === 0) {
      // The forest continues outside the barrier: a staggered back row (never reachable).
      const b = at(((k + 0.5) / n) * total);
      // (every other step: the canopies of the front row already close the gaps)
      const o = 1.3 + rand() * 0.5;
      place(rand() < 0.8 ? 'pineSnowy' : 'bush', b.x + b.nx * o, b.z + b.nz * o, rand() * 6.28, 0.95 + rand() * 0.4);
    }
    if (cur.roots.length >= 18) {
      chunks.push(cur);
      cur = { roots: [], onLine: [] };
    }
  }
  if (cur.roots.length) chunks.push(cur);
  return chunks;
}

/** A post where a fence run meets a palisade run, so the junction reads tidy and solid. */
function junctionPosts(a: AreaD): THREE.Object3D[] {
  const out: THREE.Object3D[] = [];
  const pal = a.walls.filter((w) => w.kind === 'palisade');
  for (const f of a.walls) {
    if (f.kind !== 'fence') continue;
    for (const end of [f.points[0], f.points[f.points.length - 1]]) {
      const near = pal.some((w) => w.points.some((_, i) => i > 0 && segDist(end[0], end[1], w.points[i - 1], w.points[i]) < 0.8));
      if (!near) continue;
      const o = createProp('lampPost', { seed: 5 });
      o.position.set(end[0], 0, end[1]);
      out.push(o);
    }
  }
  return out;
}


/** A soft, irregular octagon (local XZ) for organic patches like the camp's hearth stones. */
function irregular(w: number, d: number, rand: () => number): XZ[] {
  const out: XZ[] = [];
  for (let k = 0; k < 10; k++) {
    const a = (k / 10) * Math.PI * 2;
    const r = 0.86 + rand() * 0.14;
    out.push([(Math.cos(a) * w * r) / 2, (Math.sin(a) * d * r) / 2]);
  }
  return out;
}

/** Rinks: clusters of touching 'ice' floor boxes, each outlined as one smooth loop (radial sample of the
 *  union from its centre, then smoothed so steps between boxes become rounded corners). */
function rinks(floors: { x: number; z: number; w: number; d: number }[]): { cx: number; cz: number; w: number; d: number; poly: [number, number][] }[] {
  const boxes = floors.map((f) => ({ x0: f.x - f.w / 2, x1: f.x + f.w / 2, z0: f.z - f.d / 2, z1: f.z + f.d / 2 }));
  const groups: (typeof boxes)[] = [];
  for (const b of boxes) {
    const hit = groups.filter((g) => g.some((o) => b.x0 <= o.x1 + 0.1 && b.x1 >= o.x0 - 0.1 && b.z0 <= o.z1 + 0.1 && b.z1 >= o.z0 - 0.1));
    const merged = [b, ...hit.flat()];
    for (const g of hit) groups.splice(groups.indexOf(g), 1);
    groups.push(merged);
  }
  return groups.map((g) => {
    const x0 = Math.min(...g.map((b) => b.x0));
    const x1 = Math.max(...g.map((b) => b.x1));
    const z0 = Math.min(...g.map((b) => b.z0));
    const z1 = Math.max(...g.map((b) => b.z1));
    const cx = (x0 + x1) / 2;
    const cz = (z0 + z1) / 2;
    const inside = (x: number, z: number) => g.some((b) => x >= b.x0 && x <= b.x1 && z >= b.z0 && z <= b.z1);
    const N = 120;
    const rad: number[] = [];
    const maxR = Math.hypot(x1 - x0, z1 - z0);
    for (let k = 0; k < N; k++) {
      const a = (k / N) * Math.PI * 2;
      let r = 0;
      for (let t = 0; t < maxR; t += 0.05) if (inside(cx + Math.cos(a) * t, cz + Math.sin(a) * t)) r = t;
      rad.push(r);
    }
    // Smooth: rounds the corners and the steps between boxes (a few passes of a 5-tap average).
    let cur = rad;
    for (let pass = 0; pass < 4; pass++) cur = cur.map((_, k) => (cur[(k - 2 + N) % N] + cur[(k - 1 + N) % N] * 2 + cur[k] * 3 + cur[(k + 1) % N] * 2 + cur[(k + 2) % N]) / 9);
    const poly = cur.map((r, k) => [Math.cos((k / N) * Math.PI * 2) * r, Math.sin((k / N) * Math.PI * 2) * r] as [number, number]);
    return { cx, cz, w: x1 - x0 + 0.2, d: z1 - z0 + 0.2, poly };
  });
}

/** Point at arc length s along a closed loop, with the outward normal (for a loop around its centroid). */
function alongLoop(pts: XZ[], s: number): { x: number; z: number; nx: number; nz: number } {
  let cx = 0;
  let cz = 0;
  for (const p of pts) {
    cx += p[0];
    cz += p[1];
  }
  cx /= pts.length;
  cz /= pts.length;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (s <= l || i === pts.length - 1) {
      const t = l > 0 ? Math.min(1, s / l) : 0;
      const x = a[0] + (b[0] - a[0]) * t;
      const z = a[1] + (b[1] - a[1]) * t;
      let nx = (b[1] - a[1]) / (l || 1);
      let nz = -(b[0] - a[0]) / (l || 1);
      if (nx * (x - cx) + nz * (z - cz) < 0) {
        nx = -nx;
        nz = -nz;
      }
      return { x, z, nx, nz };
    }
    s -= l;
  }
  return { x: pts[0][0], z: pts[0][1], nx: 0, nz: 1 };
}

/** Palisade sides: the banked snow faces away from the Hearth (out into the cold), the rails face in. */
function wallSides(points: XZ[], hearth: { x: number; z: number }): { snowSide: 1 | -1; railSide: 1 | -1 } {
  const [a, b] = [points[0], points[1] ?? points[0]];
  const lx = b[1] - a[1];
  const lz = -(b[0] - a[0]);
  const mx = (a[0] + b[0]) / 2 - hearth.x;
  const mz = (a[1] + b[1]) / 2 - hearth.z;
  const s: 1 | -1 = lx * mx + lz * mz >= 0 ? 1 : -1;
  return { snowSide: s, railSide: s === 1 ? -1 : 1 };
}

/** The gateway whose midpoint is nearest (x, z), within 7 m. */
function nearestGate(data: GameData, x: number, z: number): { a: { x: number; z: number }; b: { x: number; z: number } } | null {
  let best: { a: { x: number; z: number }; b: { x: number; z: number } } | null = null;
  let bd = 7;
  for (const g of (data as { gates?: { a: { x: number; z: number }; b: { x: number; z: number } }[] }).gates ?? []) {
    const d = Math.hypot((g.a.x + g.b.x) / 2 - x, (g.a.z + g.b.z) / 2 - z);
    if (d < bd) {
      bd = d;
      best = g;
    }
  }
  return best;
}

function segDist(px: number, pz: number, a: XZ, b: XZ): number {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const l2 = dx * dx + dz * dz || 1;
  const t = Math.max(0, Math.min(1, ((px - a[0]) * dx + (pz - a[1]) * dz) / l2));
  return Math.hypot(px - (a[0] + dx * t), pz - (a[1] + dz * t));
}

interface AreaView {
  area: string;
  group: THREE.Group;
  flats: Rect[];
}

const SCATTER: { kind: ScatterKind; n: number; near: 'trees' | 'paths' | 'any'; scale: [number, number] }[] = [
  { kind: 'tuft', n: 260, near: 'any', scale: [0.7, 1.4] },
  { kind: 'pebble', n: 160, near: 'paths', scale: [0.6, 1.3] },
  { kind: 'snowClump', n: 200, near: 'any', scale: [0.7, 1.6] },
  { kind: 'twig', n: 140, near: 'trees', scale: [0.8, 1.4] },
  { kind: 'woodChip', n: 90, near: 'trees', scale: [0.8, 1.3] },
];

export class DressingView {
  private areas: AreaView[] = [];
  private openKey = '';
  private scatter: THREE.InstancedMesh[] = [];
  /** Merged walls/landmarks/clutter/barriers (for debug coverage checks). */
  readonly solidMeshes: THREE.Mesh[] = [];
  /** How every wall/fence was drawn (rebuilt on demand by the drawn = solid e2e check). */
  readonly wallDraws: { kind: 'fence' | 'palisade'; make: () => THREE.Object3D }[] = [];
  /** Where every edge prop stands on its line (for the drawn = solid check). */
  readonly edgeDraws: { x: number; z: number; solid: boolean }[] = [];
  /** Every free-standing dressing prop (landmarks, clutter, posts, rink lanterns) with its footprint radius. */
  readonly propDraws: { name: string; x: number; z: number; r: number }[] = [];
  /** Where every gate arch was drawn (centre and yaw; its span runs along local x). */
  readonly archDraws: { x: number; z: number; yaw: number }[] = [];
  /** Lantern strings that widen a gate arch to its whole gateway (centre, length). */
  readonly gateStrings: { x: number; z: number; len: number }[] = [];
  readonly mask: SnowMask;
  private data: GameData;

  constructor(parent: THREE.Object3D, data: GameData, private ground: GroundUniforms, quality: number, surface: SurfaceMap) {
    this.data = data;
    this.mask = new SnowMask(data);
    // Things clutter must keep clear of: stations (reach), pads, belts, counter queues.
    const keepOut: { x: number; z: number; r: number }[] = [];
    for (const s of data.stations) keepOut.push({ x: s.x, z: s.z, r: Math.max(1.3, (s.reach ?? 1.5) * 0.85) });
    for (const p of data.pads) keepOut.push({ x: p.x, z: p.z, r: 1.5 });
    for (const s of data.stations) {
      if (s.type === 'counter') {
        for (let k = 0; k < 8; k++) keepOut.push({ x: s.queueStart.x + s.queueDir.x * k, z: s.queueStart.z + s.queueDir.z * k, r: 2.2 });
      }
    }
    const belts: XZ[][] = data.links.map((l) => (l.path ?? []).map((p) => [p.x, p.z] as XZ));
    // Nothing dressing places may sit on a pad, a harvest node or a station's footprint.
    const onGameplay = (x: number, z: number, r: number) =>
      data.pads.some((p) => Math.abs(x - p.x) < 1.0 + r && Math.abs(z - p.z) < 1.0 + r) ||
      data.stations.some((s) => {
        const sr = s.type === 'node' ? 0.9 : s.solid ? ('r' in s.solid ? s.solid.r : Math.max(s.solid.hw, s.solid.hd)) : 0.6;
        return Math.hypot(x - s.x, z - s.z) < sr + r;
      });
    const footprint = (o: THREE.Object3D) => {
      const bb = new THREE.Box3().setFromObject(o);
      return Math.max(0.1, Math.min(bb.max.x - bb.min.x, bb.max.z - bb.min.z) / 2);
    };
    /** Keep a dressing prop off the gameplay: record it, or drop it (returns false) when it would overlap. */
    const placeOk = (o: THREE.Object3D, name: string): boolean => {
      const r = footprint(o);
      if (onGameplay(o.position.x, o.position.z, r * 0.8)) return false;
      // Long props (arches, racks): their whole footprint keeps 0.4 m clear of every pad.
      const bb = new THREE.Box3().setFromObject(o);
      if (data.pads.some((p) => bb.min.x < p.x + 1.4 && bb.max.x > p.x - 1.4 && bb.min.z < p.z + 1.4 && bb.max.z > p.z - 1.4)) return false;
      // Tall props just camera-side (+z) of a pad would stand in front of it on screen: keep them out of that shadow.
      const h = bb.max.y;
      if (h > 1.6 && data.pads.some((p) => bb.min.x < p.x + 1.1 && bb.max.x > p.x - 1.1 && bb.min.z > p.z && bb.min.z < p.z + 1.0 + h * 0.8)) {
        if (DEBUG) console.info(`[dressing] skip ${name} at ${o.position.x.toFixed(1)},${o.position.z.toFixed(1)}: stands in front of a pad`);
        return false;
      }
      this.propDraws.push({ name, x: o.position.x, z: o.position.z, r });
      return true;
    };
    const blocked = (x: number, z: number, r: number) =>
      keepOut.some((k) => Math.hypot(x - k.x, z - k.z) < k.r + r) ||
      belts.some((pts) => pts.some((_, i) => i > 0 && segDist(x, z, pts[i - 1], pts[i]) < 1.0 + r));

    const campRects = data.areas.find((ar) => ar.id === 'camp')?.rects ?? [];
    data.dressing.forEach((a, ai) => {
      const rand = rng(ai * 131 + 17);
      const flatRoots: THREE.Object3D[] = [];
      const solidRoots: THREE.Object3D[] = [];
      const flats: Rect[] = [];

      a.floors.forEach((f, i) => {
        if (skipCampFloor(a.area, f.type)) return;
        if (f.type === 'ice') {
          // Lake ice is drawn below as one organic sheet per rink (no tile seams); still pressed flat.
          flats.push({ x0: f.x - f.w / 2, z0: f.z - f.d / 2, x1: f.x + f.w / 2, z1: f.z + f.d / 2 });
          return;
        }
        // In the camp meadow the hearth square is a smaller, irregular patch of warm stones.
        const soft = a.area === 'camp';
        const w = soft ? f.w * 0.82 : f.w;
        const d = soft ? f.d * 0.82 : f.d;
        const polygon = soft ? irregular(w, d, rand) : undefined;
        const o = createFloor(f.type, w, d, { seed: ai * 10 + i, polygon, kerb: !soft });
        o.position.set(f.x, FLOOR_BASE + i * FLOOR_STEP, f.z);
        flatRoots.push(o);
        flats.push({ x0: f.x - f.w / 2, z0: f.z - f.d / 2, x1: f.x + f.w / 2, z1: f.z + f.d / 2 });
      });
      for (const rk of rinks(a.floors.filter((f) => f.type === 'ice'))) {
        const sheet = createIceSheet(rk.w, rk.d, { polygon: rk.poly, seed: ai * 7 + 3, edge: true });
        sheet.position.set(rk.cx, FLOOR_BASE + 0.03, rk.cz);
        flatRoots.push(sheet);
        // Warm post lanterns along the shore sides (not the open ice-shelf side, not on stations/pads).
        const shelf = (a.edges ?? []).filter((e) => e.kind === 'iceShelf').map((e) => e.points);
        const rects = data.areas.find((ar) => ar.id === a.area)?.rects ?? [];
        const inArea = (x: number, z: number) => rects.some((r) => x > r.x0 + 0.6 && x < r.x1 - 0.6 && z > r.z0 + 0.6 && z < r.z1 - 0.6);
        const nearShelf = (x: number, z: number) => shelf.some((pts) => pts.some((_, i) => i > 0 && segDist(x, z, pts[i - 1], pts[i]) < 2.6));
        const outline = rk.poly.map(([x, z]) => [x + rk.cx, z + rk.cz] as XZ);
        let per = 0;
        for (let i = 0; i < outline.length; i++) per += Math.hypot(outline[(i + 1) % outline.length][0] - outline[i][0], outline[(i + 1) % outline.length][1] - outline[i][1]);
        const n = Math.max(4, Math.round(per / 3.0));
        let lastX = Infinity;
        let lastZ = Infinity;
        for (let k = 0; k < n; k++) {
          const q = alongLoop(outline, (k / n) * per);
          // Step 1.1 m out from the ice onto the snowy shore.
          const x = q.x + q.nx * 1.1;
          const z = q.z + q.nz * 1.1;
          if (!inArea(x, z) || nearShelf(x, z) || blocked(x, z, 0.35) || Math.hypot(x - lastX, z - lastZ) < 2.2) continue;
          const o = createProp('rinkLantern', { seed: k });
          o.position.set(x, 0, z);
          o.rotation.y = Math.atan2(-q.nx, -q.nz);
          if (!placeOk(o, 'rinkLantern')) continue;
          solidRoots.push(o);
          lastX = x;
          lastZ = z;
        }
      }
      a.paths.forEach((p, i) => {
        // Inside the warm camp meadow the ground itself shows the worn earth: no snowy strips.
        if (a.area === 'camp' && p.type === 'trampled') return;
        // Trodden-snow strips never cross the camp meadow (they read as pale slabs on the grass).
        if (p.type === 'trampled' && p.points.some(([x, z]) => campRects.some((r) => x > r.x0 - 0.5 && x < r.x1 + 0.5 && z > r.z0 - 0.5 && z < r.z1 + 0.5))) return;
        const o = createPathStrip(p.points, { width: p.width, type: p.type, seed: ai * 10 + i });
        o.position.y = PATH_Y;
        flatRoots.push(o);
        flats.push(...stripRects(p.points, p.width));
      });
      a.streams.forEach((s, i) => {
        // Frozen water must read as ice whatever the Hearth's warmth: sit it above the melt ground.
        const o = createPathStrip(s.points, { width: s.width, type: 'ice', seed: ai * 10 + i + 5 });
        o.position.y = surface.streamBase(s.points);
        flatRoots.push(o);
        flats.push(...stripRects(s.points, s.width + 0.4));
      });
      a.walls.forEach((w, i) => {
        // Tight corners (radius 0.3 m: < 0.15 m off the solid's polyline), so drawn = solid.
        const make = () => w.kind === 'fence'
          ? createFencePath(w.points, { seed: ai * 10 + i, gaps: w.gaps, radius: 0.3 })
          : createWallPath(w.points, { seed: ai * 10 + i, gaps: w.gaps, radius: 0.3, ...wallSides(w.points, data.camp.hearth) });
        const o = make();
        this.wallDraws.push({ kind: w.kind === 'fence' ? 'fence' : 'palisade', make });
        solidRoots.push(o);
      });
      for (const l of a.landmarks) {
        const o = createProp(l.prop, { seed: l.seed ?? 0 });
        o.position.set(l.x, 0, l.z);
        o.rotation.y = l.yaw ?? 0;
        if (l.prop === 'woodenArch') {
          // A gate arch stands exactly on its gateway: centred on the gate's midpoint, spanning a→b (posts at
          // the wall ends where the opening allows), whatever the landmark's authored position.
          const g = nearestGate(data, l.x, l.z);
          if (g) {
            const mx = (g.a.x + g.b.x) / 2;
            const mz = (g.a.z + g.b.z) / 2;
            const span = Math.hypot(g.b.x - g.a.x, g.b.z - g.a.z);
            o.position.set(mx, 0, mz);
            o.rotation.y = -Math.atan2(g.b.z - g.a.z, g.b.x - g.a.x);
            const w = (o.userData.width as number | undefined) ?? 4.4;
            const sx = Math.max(0.8, Math.min(1.6, span / w));
            o.scale.set(sx, 1, 1);
            // A gateway much wider than the arch (the Kettle Yard's whole 13.6 m north side): strings of
            // lanterns run from each arch post to the wall end, so the full width reads as one entrance.
            // Overhead only; their thin poles stand inside the arch post and the wall end (no new blockers).
            const post = (w / 2) * sx;
            const gap = span / 2 - post;
            if (gap > 1.5) {
              const ux = (g.b.x - g.a.x) / span;
              const uz = (g.b.z - g.a.z) / span;
              for (const side of [-1, 1]) {
                const n = Math.max(1, Math.round(gap / 4));
                const seg = gap / n;
                for (let k = 0; k < n; k++) {
                  const d = side * (post + seg * (k + 0.5));
                  const ls = createProp('lanternString', { seed: k });
                  ls.position.set(mx + ux * d, 0, mz + uz * d);
                  ls.rotation.y = o.rotation.y;
                  ls.scale.set(seg / 4, 1, 1);
                  solidRoots.push(ls);
                  this.gateStrings.push({ x: ls.position.x, z: ls.position.z, len: seg });
                }
              }
            }
          }
          this.archDraws.push({ x: o.position.x, z: o.position.z, yaw: o.rotation.y });
          solidRoots.push(o);
          continue;
        }
        if (placeOk(o, l.prop)) solidRoots.push(o);
      }
      // Themed clutter: props hug the zone's wall-side edge, facing into the yard.
      for (const z of a.clutterZones) {
        const list = CLUTTER[z.theme] ?? CLUTTER.wild;
        const long = z.w >= z.d;
        const len = long ? z.w : z.d;
        const step = 1.45 / Math.max(0.4, z.density ?? 1);
        const n = Math.max(1, Math.floor(len / step));
        // Which side of the zone faces the nearest wall?
        let wallSide = 0;
        let best = Infinity;
        for (const w of a.walls) {
          for (let k = 1; k < w.points.length; k++) {
            const d = segDist(z.x, z.z, w.points[k - 1], w.points[k]);
            if (d < best) {
              best = d;
              const mx = (w.points[k - 1][0] + w.points[k][0]) / 2;
              const mz = (w.points[k - 1][1] + w.points[k][1]) / 2;
              wallSide = long ? Math.sign(mz - z.z) : Math.sign(mx - z.x);
            }
          }
        }
        for (let k = 0; k < n; k++) {
          const t = (k + 0.5) / n - 0.5;
          const across = (long ? z.d : z.w) / 2 - 0.45;
          const x = long ? z.x + t * (z.w - 0.6) : z.x + wallSide * across * 0.6;
          const zz = long ? z.z + wallSide * across * 0.6 : z.z + t * (z.d - 0.6);
          if (blocked(x, zz, 0.5)) continue;
          const o = createProp(list[Math.floor(rand() * list.length)], { seed: Math.floor(rand() * 1000) });
          o.position.set(x + (rand() - 0.5) * 0.2, 0, zz + (rand() - 0.5) * 0.2);
          // Back to the wall, small jitter.
          const face = long ? (wallSide > 0 ? Math.PI : 0) : wallSide > 0 ? -Math.PI / 2 : Math.PI / 2;
          o.rotation.y = face + (rand() - 0.5) * 0.25;
          if (placeOk(o, 'clutter')) solidRoots.push(o);
        }
      }

      // Data-authored edges (snow banks, rocks, trees, ice shelf) as natural continuous runs.
      const edgeGroups: THREE.Object3D[][] = [];
      (a.edges ?? []).forEach((e, ei) => {
        for (const c of edgeChunks(e.kind, e.points, !!e.solid, ai * 97 + ei * 13 + 5)) {
          edgeGroups.push(c.roots);
          for (const q of c.onLine) this.edgeDraws.push({ ...q, solid: !!e.solid });
        }
      });
      // Fence <-> palisade junctions get a sturdy post so the two read as one tidy enclosure.
      for (const o of junctionPosts(a)) if (placeOk(o, 'junctionPost')) solidRoots.push(o);
      // No computed fallback barriers: only drawn, data-authored solids block.

      const group = new THREE.Group();
      group.name = `dressing:${a.area}`;
      for (const m of mergeStatic(flatRoots, false, false)) {
        m.renderOrder = -1;
        group.add(m);
      }
      for (const m of mergeStatic(solidRoots, true, quality >= 1)) {
        group.add(m);
        this.solidMeshes.push(m);
      }
      for (const roots of edgeGroups) {
        // Edge runs never cast real shadows: they stand at the yard and valley rims, mostly in the fog, and
        // casting them doubled their cost through the shadow pass.
        for (const m of mergeStatic(roots, true, false)) {
          group.add(m);
          this.solidMeshes.push(m);
        }
      }
      group.visible = false;
      parent.add(group);
      this.areas.push({ area: a.area, group, flats });
    });

    this.buildScatter(parent, data, blocked);
  }

  /** Natural detail over the open snow: tufts, pebbles, snow clumps, twigs, wood chips (instanced). */
  private buildScatter(parent: THREE.Object3D, data: GameData, blocked: (x: number, z: number, r: number) => boolean): void {
    const rand = rng(4242);
    const floors: Rect[] = this.areas.flatMap((a) => a.flats);
    const trees = data.decor.filter((d) => /pine|tree/i.test(d.model)).concat(data.stations.filter((s) => s.type === 'node') as never[]);
    const pathPts: XZ[][] = data.dressing.flatMap((a) => a.paths.map((p) => p.points));
    const nearTree = (x: number, z: number) => trees.some((t: { x: number; z: number }) => Math.abs(t.x - x) < 3 && Math.abs(t.z - z) < 3);
    const nearPath = (x: number, z: number) => pathPts.some((pts) => pts.some((_, i) => i > 0 && segDist(x, z, pts[i - 1], pts[i]) < 2.2));
    const inFloor = (x: number, z: number) => floors.some((f) => x > f.x0 - 0.3 && x < f.x1 + 0.3 && z > f.z0 - 0.3 && z < f.z1 + 0.3);
    // Sample around the playable rects (plus a margin), where the camera actually looks.
    const rects = data.areas.flatMap((a) => a.rects);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    const v = new THREE.Vector3();
    const sc = new THREE.Vector3();
    // The valley's outer tree line (the longest solid trees edge) bounds the open snow.
    const loops = data.dressing.flatMap((a) => (a.edges ?? []).filter((e) => e.solid && e.kind === 'trees').map((e) => e.points));
    const loop = loops.sort((p, q) => q.length - p.length)[0] ?? null;
    const OB = loop
      ? loop.reduce((m, [x, z]) => ({ x0: Math.min(m.x0, x), x1: Math.max(m.x1, x), z0: Math.min(m.z0, z), z1: Math.max(m.z1, z) }), { x0: Infinity, x1: -Infinity, z0: Infinity, z1: -Infinity })
      : { x0: 0, x1: 0, z0: 0, z1: 0 };
    for (const s of SCATTER) {
      const def = getScatterMesh(s.kind);
      const im = new THREE.InstancedMesh(def.geometry, def.material, s.n);
      im.castShadow = false;
      im.receiveShadow = true;
      let n = 0;
      const total = Math.round(s.n * 1.6);
      im.dispose();
      const imx = new THREE.InstancedMesh(def.geometry, def.material, total);
      imx.castShadow = false;
      imx.receiveShadow = true;
      for (let tries = 0; n < total && tries < total * 12; tries++) {
        let x: number;
        let z: number;
        if (loop && tries % 5 < 2) {
          // The open snow between the yards, out to the valley's tree line.
          x = OB.x0 + rand() * (OB.x1 - OB.x0);
          z = OB.z0 + rand() * (OB.z1 - OB.z0);
          if (!inLoop(loop, x, z)) continue;
        } else {
          const r = rects[Math.floor(rand() * rects.length)];
          x = r.x0 - 4 + rand() * (r.x1 - r.x0 + 8);
          z = r.z0 - 4 + rand() * (r.z1 - r.z0 + 8);
        }
        if (inFloor(x, z) || blocked(x, z, 0)) continue;
        const want = s.near === 'trees' ? nearTree(x, z) : s.near === 'paths' ? nearPath(x, z) : true;
        if (!want && rand() > 0.25) continue;
        const k = s.scale[0] + rand() * (s.scale[1] - s.scale[0]);
        e.set(0, rand() * Math.PI * 2, 0);
        q.setFromEuler(e);
        v.set(x, 0.02, z);
        sc.set(k, k, k);
        imx.setMatrixAt(n++, m.compose(v, q, sc));
      }
      imx.count = n;
      imx.instanceMatrix.needsUpdate = true;
      imx.computeBoundingSphere();
      parent.add(imx);
      imx.userData.kind = s.kind;
      this.scatter.push(imx);
    }
  }

  update(sim: Sim): void {
    let key = '';
    for (const a of this.areas) key += sim.state.areasOpen[a.area as keyof typeof sim.state.areasOpen] ? '1' : '0';
    if (key === this.openKey) return;
    this.openKey = key;
    // Every yard is built (its walls are solid whether or not its frost wall still plugs the gateway), so
    // every yard's dressing is always shown and its floors always pressed flat; pads and stations only once open.
    const shapes: MaskShape[] = [];
    this.areas.forEach((a) => {
      a.group.visible = true;
      for (const f of a.flats) shapes.push({ ...f, area: a.area });
    });
    for (const p of this.data.pads) if (sim.state.areasOpen[p.area as keyof typeof sim.state.areasOpen]) shapes.push({ x0: p.x - 1, z0: p.z - 1, x1: p.x + 1, z1: p.z + 1, area: p.area });
    for (const st of this.data.stations) {
      if (!sim.state.areasOpen[st.area as keyof typeof sim.state.areasOpen]) continue;
      const r = st.type === 'node' ? 0.9 : 1.1;
      shapes.push({ x0: st.x - r, z0: st.z - r, x1: st.x + r, z1: st.z + r, area: st.area });
    }
    this.mask.build(shapes);
    this.ground.uMask.value = this.mask.tex;
    this.ground.uMaskRect.value.copy(this.mask.rect);
  }

  /** Smooth quality keeps only the larger ground scatter (tufts, snow clumps): three fewer draws. */
  setQuality(q: number): void {
    for (const im of this.scatter) im.visible = q >= 1 || im.userData.kind === 'tuft' || im.userData.kind === 'snowClump';
  }

  /** Debug/e2e: yards whose walls are not currently shown (must be none: every wall is solid). */
  hiddenYards(): string[] {
    return this.areas.filter((a) => !a.group.visible).map((a) => a.area);
  }

  dispose(): void {
    for (const a of this.areas) {
      a.group.removeFromParent();
      a.group.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
    }
    for (const s of this.scatter) s.removeFromParent();
    this.areas = [];
    this.scatter = [];
  }
}
