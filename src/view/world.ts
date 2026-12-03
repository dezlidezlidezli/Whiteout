// Builds and animates the static/dynamic world: stations, decor, trees, frost walls, tents,
// conveyors and the Hearth. Station props come from createProp; repeated props are instanced.

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { DecorDef, GameData, ItemKind, StationDef } from '../data/types';
import type { NodeState, Sim } from '../sim';
import { PropInstancer, trs } from './instancer';
import { createProp } from './models';
import { PROP_SOLID } from '../data';
import { makeSeeThrough } from './occlude';

export interface StationView {
  def: StationDef;
  obj: THREE.Object3D;
  ghost: THREE.Object3D | null;
  top: number;
  appear: number;
  shown: boolean;
  wobble: number;
  parts?: Parts;
}

interface Parts {
  lid?: THREE.Object3D;
  lidY: number;
  blade?: THREE.Object3D;
  flames: THREE.Object3D[];
  steam?: THREE.Object3D;
  smoke?: THREE.Object3D;
  chimney?: THREE.Object3D;
  light?: THREE.Vector3;
  lightColor: number;
  lightPower: number;
  emitT: number;
}

function findParts(o: THREE.Object3D): Parts {
  const lid = o.getObjectByName('lid');
  const flames: THREE.Object3D[] = [];
  o.traverse((c) => {
    if (c.name === 'flame') flames.push(c);
  });
  const ud = o.userData as { lightPos?: number[]; lightColor?: number; lightIntensity?: number };
  const lightM = o.getObjectByName('light');
  const light = lightM ? lightM.position.clone() : ud.lightPos ? new THREE.Vector3(ud.lightPos[0], ud.lightPos[1], ud.lightPos[2]) : undefined;
  return {
    lid, lidY: lid ? lid.position.y : 0, blade: o.getObjectByName('blade'), flames,
    steam: o.getObjectByName('steamPoint'), smoke: o.getObjectByName('smokePoint'), chimney: o.getObjectByName('chimneyTop'),
    light, lightColor: ud.lightColor ?? 0xffa860, lightPower: ud.lightIntensity ?? 1, emitT: Math.random(),
  };
}

interface NodeView {
  def: StationDef & { type: 'node' };
  alive: boolean;
  fall: number;
  fallDir: number;
  grow: number;
  shake: number;
  variant: number;
  index: number;
  key: string;
  occ: number;
}

interface WallView {
  id: string;
  area: string;
  inst: PropInstancer;
  pieces: { x: number; z: number; rot: number; s: number; w?: number }[];
  state: 'up' | 'shatter' | 'gone';
  t: number;
}

const _m = new THREE.Matrix4();
const _v = new THREE.Vector3();
const _m2 = new THREE.Matrix4();
/** Harvestable trees are drawn a little smaller than decor so the player stays readable. */
const NODE_SCALE = 0.82;
/** Boarded-up opening for a counter not built yet: planks across the gap, two cross braces, snow on top. */
function boardedHatch(w: number, d: number): THREE.Object3D {
  const g = new THREE.Group();
  g.name = 'counterHatch';
  // Built as three merged meshes (one per colour): it stands in every unbuilt counter gap.
  const parts: Record<string, THREE.BufferGeometry[]> = { wood: [], dark: [], snow: [] };
  const add = (key: string, geo: THREE.BufferGeometry, x: number, y: number, z: number, rz = 0) => {
    geo.applyMatrix4(new THREE.Matrix4().makeRotationZ(rz).setPosition(x, y, z));
    parts[key].push(geo);
  };
  const t = Math.min(0.24, d);
  for (let i = 0; i < 5; i++) add(i % 2 ? 'wood' : 'dark', new THREE.BoxGeometry(w, 0.2, t), 0, 0.12 + i * 0.22, ((i * 37) % 5) * 0.004);
  for (const s of [-1, 1]) {
    add('dark', new THREE.BoxGeometry(0.2, 1.4, t + 0.1), s * (w / 2 - 0.1), 0.7, 0);
    add('dark', new THREE.BoxGeometry(Math.hypot(w - 0.4, 0.8), 0.12, 0.08), 0, 0.6, s * (t / 2 + 0.04), s * Math.atan2(0.8, w - 0.4));
  }
  add('snow', new THREE.BoxGeometry(w + 0.1, 0.1, t + 0.12), 0, 1.2, 0);
  const cols: Record<string, number> = { wood: 0x8a5a34, dark: 0x5a3a22, snow: 0xeef4fb };
  for (const k of Object.keys(parts)) {
    const m = new THREE.Mesh(mergeGeometries(parts[k])!, new THREE.MeshLambertMaterial({ color: cols[k] }));
    m.castShadow = true;
    m.receiveShadow = true;
    g.add(m);
  }
  return g;
}

const _sx = new THREE.Matrix4();
/** Unlockable decor drawn through one instancer per model (no per-object animation or parts). */
const INSTANCED_DECOR = new Set(['lantern', 'signpost', 'snowman', 'bench', 'barrel', 'sled', 'crate']);

/** Local vertices of a prop variant (cached), for measuring how wide a tree's canopy is at a height. */
const vertCache = new Map<string, Float32Array>();
function propVerts(model: string, seed: number): Float32Array {
  const key = `${model}|${seed}`;
  let v = vertCache.get(key);
  if (!v) {
    const o = createProp(model, { seed });
    o.updateMatrixWorld(true);
    const out: number[] = [];
    const p = new THREE.Vector3();
    o.traverse((c) => {
      const m = c as THREE.Mesh;
      if (!m.isMesh) return;
      const pos = m.geometry.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        p.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld);
        out.push(p.x, p.y, p.z);
      }
    });
    v = new Float32Array(out);
    vertCache.set(key, v);
  }
  return v;
}
/** Widest horizontal reach of a prop's geometry between two local heights. */
function reachBetween(model: string, seed: number, y0: number, y1: number): number {
  const v = propVerts(model, seed);
  let r = 0;
  for (let i = 0; i < v.length; i += 3) if (v[i + 1] >= y0 && v[i + 1] <= y1) r = Math.max(r, Math.hypot(v[i], v[i + 2]));
  return r;
}
/**
 * Trees people walk past are drawn so the canopy at player height (0.3–1.7 m) is no wider than the trunk's
 * solid (+0.1 m): narrower and a little taller. Returns the xz and y factors (on top of the uniform scale)
 * and the drawn canopy radius at 1 m for the drawn-vs-solid check.
 */
export function treeFit(model: string, seed: number, scale: number, solidR: number): { xz: number; y: number; at1m: number } {
  let xz = 1;
  let y = 1;
  for (let k = 0; k < 3; k++) {
    const r = reachBetween(model, seed, 0.3 / (scale * y), 1.7 / (scale * y)) * scale;
    xz = Math.max(0.35, Math.min(1, (solidR + 0.1) / Math.max(0.01, r)));
    y = 1 + (1 - xz) * 0.6;
  }
  const at1m = reachBetween(model, seed, 0.8 / (scale * y), 1.2 / (scale * y)) * scale * xz;
  return { xz, y, at1m };
}

const ghostMat = new THREE.MeshStandardMaterial({ color: 0xbfe0ff, transparent: true, opacity: 0.28, emissive: 0x6aa8ff, emissiveIntensity: 0.25, depthWrite: false });

export class WorldView {
  readonly root = new THREE.Group();
  readonly stations = new Map<string, StationView>();
  private decor = new Map<string, { def: DecorDef; obj: THREE.Object3D; ghost: THREE.Object3D | null; appear: number; shown: boolean }>();
  private nodes: NodeView[] = [];
  private nodeInst = new Map<string, PropInstancer>();
  private nodeCount = new Map<string, number>();
  private stumpInst: PropInstancer;
  private tentInst: PropInstancer;
  private tentAppear: number[] = [];
  private tentDone: boolean[] = [];
  private shelfMats: { mesh: THREE.Mesh; x: number; z: number }[] = [];
  private walls: WallView[] = [];
  private hatches: { id: string; obj: THREE.Object3D; hw: number; hd: number }[] = [];
  private decorInst = new Map<string, { members: THREE.Object3D[]; inst: PropInstancer | null }>();
  /** Every drawn tree with its canopy radius at 1 m and its solid radius (drawn = solid e2e). */
  readonly treeChecks: { id: string; x: number; z: number; drawn: number; solid: number }[] = [];
  private nodeFit = new Map<string, { xz: number; y: number }>();
  private beltInst = new Map<string, PropInstancer>();
  private hearthObj: THREE.Object3D | null = null;
  private hearthLevel = 0;
  readonly hearthLight: THREE.PointLight;
  private pendingBuf = new Set<string>();
  private firePool: { light: THREE.PointLight; id: string; want: number }[] = [];
  /** Particle emitter callback (steam/smoke) wired by the view. */
  onEmit: (kind: 'steam' | 'smoke', x: number, y: number, z: number) => void = () => {};
  private hearthParts: Parts | null = null;
  /** 0 = out of fuel (dim), 1 = normal, 1.3 = Cosy. */
  hearthHeat = 1;
  private data: GameData;
  /** Callbacks for juice. */
  onAppear: (x: number, z: number, size: number) => void = () => {};

  constructor(parent: THREE.Object3D, data: GameData, quality: number) {
    this.data = data;
    parent.add(this.root);
    // ---- stations
    for (const d of data.stations) {
      if (d.type === 'node') continue;
      if (d.id === 'hearth') continue;
      const obj = createProp(d.model, { seed: hashId(d.id) });
      obj.position.set(d.x, 0, d.z);
      obj.rotation.y = d.rot ?? 0;
      // Only a station's main body casts: its small separate parts (board slots, lids, coals) would each
      // be another shadow-pass draw.
      obj.traverse((o) => { if ((o as THREE.Mesh).isMesh && o.name !== 'body') o.castShadow = false; });
      this.root.add(obj);
      const top = new THREE.Box3().setFromObject(obj).max.y;
      const ghost = d.unlockedBy ? makeGhost(d.model, d.x, d.z, d.rot ?? 0) : null;
      if (ghost) this.root.add(ghost);
      this.stations.set(d.id, { def: d, obj, ghost, top: Math.max(0.5, top), appear: 1, shown: !d.unlockedBy, wobble: 0 });
      obj.visible = !d.unlockedBy;
    }
    // Hearth + its light.
    const hd = data.stations.find((s) => s.id === 'hearth')!;
    this.hearthLight = new THREE.PointLight(0xff9a4a, 30, 16, 1.6);
    this.hearthLight.position.set(hd.x, 1.6, hd.z);
    this.hearthLight.castShadow = false;
    this.root.add(this.hearthLight);
    this.stations.set('hearth', { def: hd, obj: new THREE.Group(), ghost: null, top: 1, appear: 1, shown: true, wobble: 0 });
    // A fixed pool of warm point lights that follows the nearest working fires (constant light
    // count = no shader recompiles; cheap on mobile).
    const poolN = 1; // one warm light + the hearth: every lit fragment pays per light
    for (let i = 0; i < poolN; i++) {
      const l = new THREE.PointLight(0xffa860, 0, 6, 1.8);
      l.castShadow = false;
      this.root.add(l);
      this.firePool.push({ light: l, id: '', want: 0 });
    }

    // ---- decor: unlockables as objects, static ones instanced in chunks
    const groups = new Map<string, DecorDef[]>();
    for (const d of data.decor) {
      if (d.unlockedBy && INSTANCED_DECOR.has(d.model)) {
        // Small unlockable street furniture shares one instanced draw per model (an empty proxy object
        // carries its position/scale/visibility; the instancer copies them each frame).
        const obj = new THREE.Group();
        obj.position.set(d.x, 0, d.z);
        obj.rotation.y = d.rot ?? 0;
        obj.scale.setScalar(d.scale ?? 1);
        obj.visible = false;
        this.root.add(obj);
        const ghost = makeGhost(d.model, d.x, d.z, d.rot ?? 0);
        ghost.scale.setScalar(d.scale ?? 1);
        this.root.add(ghost);
        const entry = { def: d, obj, ghost, appear: 1, shown: false };
        this.decor.set(d.id, entry);
        let g = this.decorInst.get(d.model);
        if (!g) this.decorInst.set(d.model, (g = { members: [], inst: null }));
        g.members.push(obj);
        continue;
      }
      if (d.unlockedBy) {
        const obj = createProp(d.model, { seed: d.seed ?? hashId(d.id), level: d.level });
        obj.position.set(d.x, 0, d.z);
        obj.rotation.y = d.rot ?? 0;
        obj.scale.setScalar(d.scale ?? 1);
        obj.visible = false;
        // Small street furniture (lamps, signposts, benches, barrels, sleds, snowmen…) does not cast a real
        // shadow: each would be one more draw in the shadow pass, and Open Season has dozens of them.
        const bb = new THREE.Box3().setFromObject(obj);
        const foot = Math.max(bb.max.x - bb.min.x, bb.max.z - bb.min.z);
        if (foot < 2.4 && bb.max.y < 2.2) obj.traverse((m) => { if ((m as THREE.Mesh).isMesh) m.castShadow = false; });
        this.root.add(obj);
        const ghost = makeGhost(d.model, d.x, d.z, d.rot ?? 0);
        ghost.scale.setScalar(d.scale ?? 1); // DecorDef.scale everywhere (cabins are 0.72)
        this.root.add(ghost);
        this.decor.set(d.id, { def: d, obj, ghost, appear: 1, shown: false });
        continue;
      }
      // Deep forest far from any walkable area sits in fog: skip it (triangle budget).
      if (d.id.startsWith('tree') && distToPlay(data, d.x, d.z) > 13) continue;
      // Few variants and coarse chunks: each (model, variant, chunk) is one instanced draw.
      // One pine variant (rotation, scale and the canopy fit already vary every tree): half the draws.
      const variant = 0;
      const forest = d.model === 'pineSnowy' || d.model === 'rock' || d.model === 'snowDrift';
      const cx = forest ? Math.floor(d.x / 64) : 0;
      const cz = forest ? Math.floor(d.z / 64) : 0;
      const key = `${d.model}|${variant}|${cx}|${cz}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(d);
    }
    for (const [key, list] of groups) {
      const [model, variant] = key.split('|');
      const far = list.every((d) => d.id.startsWith('tree'));
      // Decor never casts real shadows (draw-call budget); stations, trees, tents and characters do.
      const inst = new PropInstancer(this.root, model, { seed: Number(variant) + 1 }, list.length, { cast: false, receive: !far || model !== 'pineSnowy' });
      void far;
      list.forEach((d, i) => {
        trs(_m, d.x, 0, d.z, d.rot ?? 0, d.scale ?? 1);
        // Pines where people walk: taller and narrower, so the canopy at player height is no wider than the
        // trunk's solid (+ a hand) and nobody seems to walk through branches. The far forest keeps its shape.
        if (model === 'pineSnowy') {
          const sc = d.scale ?? 1;
          const solidR = d.solid && 'r' in d.solid ? d.solid.r : (PROP_SOLID.pineSnowy ?? 0.85) * sc;
          const f = treeFit(model, Number(variant) + 1, sc, solidR);
          _m.multiply(_sx.makeScale(f.xz, f.y, f.xz));
          this.treeChecks.push({ id: d.id, x: d.x, z: d.z, drawn: f.at1m, solid: solidR });
        }
        inst.set(i, _m);
      });
      inst.commit();
    }

    // ---- harvest nodes (trees) – instanced with per-tree animation
    const nodeDefs = data.stations.filter((s): s is StationDef & { type: 'node' } => s.type === 'node');
    const variants = 2; // per-node rotation/scale gives the variety; each variant is another draw
    const perKey = new Map<string, number>();
    nodeDefs.forEach((d, i) => {
      const key = `${d.model}|${i % variants}`;
      const idx = perKey.get(key) ?? 0;
      perKey.set(key, idx + 1);
      this.nodes.push({ def: d, alive: true, fall: 0, fallDir: (hashId(d.id) % 628) / 100, grow: 1, shake: 0, variant: -1, index: idx, key, occ: 0 } as NodeView);
    });
    for (const [key, n] of perKey) {
      const [model, v] = key.split('|');
      // Holes in the ice and the stream lie flat: they cast no shadow worth a shadow-pass draw.
      const flat = /ice|hole|water/i.test(model);
      this.nodeInst.set(key, new PropInstancer(this.root, model, { seed: Number(v) + 11 }, n, flat ? { cast: false, receive: true } : null));
    }
    // Choppable trees: canopy no wider than the solid at player height, like the fringe pines.
    for (const n of this.nodes) {
      if (!/pine|tree/i.test(n.def.model) || !n.def.solid || !('r' in n.def.solid)) continue;
      const v = Number(n.key.split('|')[1]) + 11;
      const f = treeFit(n.def.model, v, NODE_SCALE, n.def.solid.r);
      this.nodeFit.set(n.def.id, f);
      this.treeChecks.push({ id: n.def.id, x: n.def.x, z: n.def.z, drawn: f.at1m, solid: n.def.solid.r });
    }
    this.stumpInst = new PropInstancer(this.root, 'stump', { seed: 1 }, Math.max(1, nodeDefs.length));

    // ---- tents
    this.tentInst = new PropInstancer(this.root, 'tent', { seed: 3 }, data.camp.tentSpots.length);

    // ---- frost walls
    // Each plug fills its gateway exactly: tiles laid end to end from 0.2 m before a to 0.2 m past b (the
    // sim's solid), scaled so the 4 m x 1.8 m tile depth matches the solid's 1.6 m.
    for (const w of data.walls) {
      const pieces: WallView['pieces'] = [];
      for (let i = 0; i < w.points.length - 1; i++) {
        const a = w.points[i];
        const b = w.points[i + 1];
        const len = Math.hypot(b.x - a.x, b.z - a.z) + 0.4;
        const ux = (b.x - a.x) / (len - 0.4 || 1);
        const uz = (b.z - a.z) / (len - 0.4 || 1);
        const n = Math.max(1, Math.round(len / 3.6));
        const tile = len / n;
        const sc = Math.min(1.05, Math.max(0.85, (tile * 1.06) / 4));
        const rot = Math.atan2(b.x - a.x, b.z - a.z) + Math.PI / 2;
        for (let k = 0; k < n; k++) {
          const d = -0.2 + (k + 0.5) * tile;
          pieces.push({ x: a.x + ux * d, z: a.z + uz * d, rot: rot + (((k * 1.7) % 0.1) - 0.05), s: sc, w: tile });
        }
      }
      const inst = new PropInstancer(this.root, 'frostWall', { seed: hashId(w.id) % 5 }, pieces.length, { cast: false, receive: true });
      pieces.forEach((p, i) => inst.set(i, trs(_m, p.x, 0, p.z, p.rot, p.s)));
      inst.commit();
      this.walls.push({ id: w.id, area: w.area, inst, pieces, state: 'up', t: 0 });
    }

    // Counters are always solid (they are part of the yard wall): before one is built its gap is boarded up.
    for (const d of data.stations) {
      if (d.type !== 'counter' || !d.unlockedBy || !d.solid || 'r' in d.solid) continue;
      // The solid box is axis-aligned (world dims): board across its long side.
      const alongX = d.solid.hw >= d.solid.hd;
      const hw = alongX ? d.solid.hw : d.solid.hd;
      const hd = alongX ? d.solid.hd : d.solid.hw;
      const h = boardedHatch(hw * 2, hd * 2);
      h.position.set(d.x, 0, d.z);
      h.rotation.y = alongX ? 0 : Math.PI / 2;
      this.root.add(h);
      this.hatches.push({ id: d.id, obj: h, hw, hd });
    }

    for (const [model, g] of this.decorInst) g.inst = new PropInstancer(this.root, model, { seed: 1 }, g.members.length, { cast: false, receive: true });

    // Conveyors are drawn by ConveyorView (one continuous curved belt per link).
    // Spare shelves: a teal "put things here" mat, distinct from the warm pads.
    for (const d of data.stations) {
      if (d.type !== 'shelf') continue;
      const mat = makeShelfMat();
      mat.position.set(d.x, 0.035, d.z);
      mat.rotation.y = d.rot ?? 0;
      this.root.add(mat);
      this.shelfMats.push({ mesh: mat, x: d.x, z: d.z });
    }

    // Everything that can stand between the camera and the player dissolves around them.
    makeSeeThrough(this.root);
  }

  /** Apply the current sim state instantly (on load). */
  sync(sim: Sim): void {
    for (const v of this.stations.values()) {
      const on = sim.isActive(v.def.id);
      v.shown = on;
      v.obj.visible = on;
      v.appear = 1;
      if (v.ghost) v.ghost.visible = false;
    }
    for (const v of this.decor.values()) {
      const on = !!sim.state.unlocked[v.def.id];
      v.shown = on;
      v.obj.visible = on;
      v.appear = 1;
    }
    for (const w of this.walls) {
      const open = !!sim.state.areasOpen[w.area];
      w.state = open ? 'gone' : 'up';
      w.inst.setVisible(!open);
    }
    for (const [id, inst] of this.beltInst) inst.setVisible(sim.isActive(id));
    this.tentAppear = [];
    this.tentDone = [];
    for (let i = 0; i < sim.state.tents; i++) this.tentAppear[i] = 1;
    this.setHearthLevel(sim.state.hearth.level);
  }

  setHearthLevel(level: number): void {
    if (level === this.hearthLevel) return;
    this.hearthLevel = level;
    const hd = this.stations.get('hearth')!;
    if (this.hearthObj) this.hearthObj.removeFromParent();
    this.hearthObj = createProp('hearth', { level });
    this.hearthObj.position.set(hd.def.x, 0, hd.def.z);
    this.root.add(this.hearthObj);
    makeSeeThrough(this.hearthObj);
    hd.obj = this.hearthObj;
    this.hearthParts = findParts(this.hearthObj);
    hd.top = Math.max(0.8, new THREE.Box3().setFromObject(this.hearthObj).max.y);
    hd.appear = 0;
  }

  unlock(id: string): void {
    const s = this.stations.get(id);
    if (s && !s.shown) {
      s.shown = true;
      s.obj.visible = true;
      s.appear = 0;
      if (s.ghost) s.ghost.visible = false;
      this.onAppear(s.def.x, s.def.z, 1.4);
    }
    const d = this.decor.get(id);
    if (d && !d.shown) {
      d.shown = true;
      d.obj.visible = true;
      d.appear = 0;
      if (d.ghost) d.ghost.visible = false;
      this.onAppear(d.def.x, d.def.z, 2);
    }
    const belt = this.beltInst.get(id);
    if (belt) {
      belt.setVisible(true);
      const segs = (belt as unknown as { segs: { x: number; z: number }[] }).segs;
      for (const sg of segs) this.onAppear(sg.x, sg.z, 0.5);
    }
  }

  shatterWall(area: string): { x: number; z: number }[] {
    const out: { x: number; z: number }[] = [];
    for (const w of this.walls) {
      if (w.area !== area || w.state !== 'up') continue;
      w.state = 'shatter';
      w.t = 0;
      for (const p of w.pieces) out.push({ x: p.x, z: p.z });
    }
    return out;
  }

  /** Ghost previews for buildings whose pad is visible. */
  private updateGhosts(sim: Sim, time: number): void {
    const pending = this.pendingBuf;
    pending.clear();
    // Preview a pad's building only while the player is close to that pad, so the translucent
    // ghost never sits over neighbours the rest of the time.
    const pl = sim.state.player;
    for (const p of this.data.pads) {
      const ps = sim.state.pads[p.id];
      if (!ps.visible || ps.done) continue;
      if (Math.hypot(p.x - pl.x, p.z - pl.z) > 4.5) continue;
      for (const e of p.effects) if (e.type === 'unlock') pending.add(e.id);
    }
    for (const v of this.stations.values()) {
      if (!v.ghost) continue;
      v.ghost.visible = !v.shown && pending.has(v.def.id);
      if (v.ghost.visible) v.ghost.position.y = 0.05 + Math.sin(time * 2) * 0.05;
    }
    for (const v of this.decor.values()) {
      if (!v.ghost) continue;
      v.ghost.visible = !v.shown && pending.has(v.def.id);
    }
  }

  update(sim: Sim, time: number, dt: number): void {
    for (const h of this.hatches) {
      const v = this.stations.get(h.id);
      h.obj.visible = !v || !v.shown || v.appear < 0.35;
    }
    this.updateGhosts(sim, time);
    this.syncStages(sim);
    // Scale-in with overshoot for anything newly built.
    for (const v of this.stations.values()) {
      if (v.appear < 1) {
        v.appear = Math.min(1, v.appear + dt / 0.65);
        const s = backOut(v.appear);
        v.obj.scale.set(s, s * (0.7 + 0.3 * Math.min(1, v.appear * 2)), s);
      }
      if (v.wobble > 0) {
        v.wobble = Math.max(0, v.wobble - dt * 4);
        const w = Math.sin(time * 40) * v.wobble * 0.06;
        v.obj.scale.set(1 + w, 1 - w, 1 + w);
      }
    }
    for (const v of this.decor.values()) {
      if (v.appear < 1) {
        v.appear = Math.min(1, v.appear + dt / 0.7);
        v.obj.scale.setScalar(backOut(v.appear) * (v.def.scale ?? 1));
      }
    }
    for (const g of this.decorInst.values()) {
      if (!g.inst) continue;
      g.members.forEach((o, i) => {
        if (o.visible) {
          o.updateMatrix();
          g.inst!.set(i, o.matrix);
        } else g.inst!.set(i, _m.makeScale(0, 0, 0));
      });
      g.inst.commit(false);
    }
    // Harvest nodes (trees fall and leave a stump; other nodes sink and regrow).
    this.nodeCount.clear();
    let stumps = 0;
    for (const n of this.nodes) {
      const st = sim.state.stations[n.def.id] as NodeState;
      const inst = this.nodeInst.get(n.key)!;
      const tree = /pine|tree/i.test(n.def.model);
      if (st.alive && !n.alive) {
        n.alive = true;
        n.grow = 0;
        n.fall = 0;
      } else if (!st.alive && n.alive) {
        n.alive = false;
        n.fall = 0.0001;
        n.fallDir = Math.atan2(n.def.x - sim.state.player.x, n.def.z - sim.state.player.z);
      }
      n.shake = Math.max(0, n.shake - dt * 3);
      const rot = n.def.rot ?? 0;
      // Duck trees that stand between the camera and the player so nobody gets lost in the grove.
      const p = sim.state.player;
      const ahead = n.def.z - p.z;
      const occluding = ahead > -0.2 && ahead < 7.5 && Math.abs(n.def.x - p.x) < 1.3 + ahead * 0.12;
      n.occ += ((occluding ? 1 : 0) - n.occ) * Math.min(1, dt * 7);
      if (n.alive) {
        n.grow = Math.min(1, n.grow + dt / 0.8);
        const s = backOut(n.grow) * NODE_SCALE;
        const sh = Math.sin(time * 45) * n.shake * 0.08;
        const o = n.occ;
        const nf = this.nodeFit.get(n.def.id);
        _m2.makeScale((1 + o * 0.1) * (nf?.xz ?? 1), (1 - o * 0.55) * (nf?.y ?? 1), (1 + o * 0.1) * (nf?.xz ?? 1));
        trs(_m, n.def.x, this.groundY(n.def.x, n.def.z), n.def.z, rot, Math.max(0.001, s), sh, sh * 0.6);
        inst.set(n.index, _m.multiply(_m2));
      } else if (tree) {
        n.fall = Math.min(1.6, n.fall + dt);
        const f = Math.min(1, n.fall / 0.75);
        const ang = f * f * (Math.PI / 2) * 0.96;
        const sink = n.fall > 1 ? (n.fall - 1) / 0.6 : 0;
        const ax = Math.cos(n.fallDir) * ang;
        const az = -Math.sin(n.fallDir) * ang;
        inst.set(n.index, trs(_m, n.def.x, -sink * 0.4, n.def.z, rot, Math.max(0.001, (1 - sink) * NODE_SCALE), ax, az));
        this.stumpInst.set(stumps++, trs(_m, n.def.x, 0, n.def.z, rot, 1));
      } else {
        n.fall = Math.min(1, n.fall + dt * 2);
        inst.set(n.index, trs(_m, n.def.x, this.groundY(n.def.x, n.def.z) - n.fall * 0.3, n.def.z, rot, Math.max(0.001, 1 - n.fall * 0.7)));
      }
      this.nodeCount.set(n.key, Math.max(this.nodeCount.get(n.key) ?? 0, n.index + 1));
    }
    for (const [key, inst] of this.nodeInst) {
      inst.setCount(this.nodeCount.get(key) ?? 0);
      inst.commit();
    }
    this.stumpInst.setCount(stumps);
    this.stumpInst.commit();
    this.updateRipples(sim, time);

    // Tents pop in as the population grows.
    const spots = this.data.camp.tentSpots;
    const nt = Math.min(sim.state.tents, spots.length);
    for (let i = 0; i < nt; i++) {
      if (this.tentAppear[i] === undefined) {
        this.tentAppear[i] = 0;
        this.onAppear(spots[i].x, spots[i].z, 1.3);
      }
      if (this.tentAppear[i] >= 1 && this.tentDone[i]) continue;
      this.tentAppear[i] = Math.min(1, this.tentAppear[i] + dt / 0.7);
      this.tentInst.set(i, trs(_m, spots[i].x, 0, spots[i].z, spots[i].rot, backOut(this.tentAppear[i])));
      this.tentDone[i] = this.tentAppear[i] >= 1;
    }
    this.tentInst.setCount(nt);
    this.tentInst.commit(nt > 0);

    // Frost wall shatter: pieces burst up and shrink away.
    for (const w of this.walls) {
      if (w.state !== 'shatter') continue;
      w.t += dt;
      const t = Math.min(1, w.t / 0.9);
      // Breaks the instant the solid goes: every slab lurches, tilts and sinks from the first frame (no
      // slab ever stands intact while the gateway is already passable).
      w.pieces.forEach((p, i) => {
        const delay = (i % 3) * 0.02;
        const k = Math.max(0.12, Math.min(1, (w.t - delay) / 0.55));
        const s = p.s * (1 + k * 0.2) * (1 - k * k);
        w.inst.set(i, trs(_m, p.x, k * 1.2, p.z, p.rot + k * 2, Math.max(0.001, s), k * 0.6, -k * 0.4));
      });
      w.inst.commit(false);
      if (t >= 1 && w.t > 0.8) {
        w.state = 'gone';
        w.inst.setVisible(false);
      }
    }

    // Hearth glow: bigger with level, livelier when Cosy.
    const hd = this.stations.get('hearth')!;
    if (hd.appear < 1) {
      hd.appear = Math.min(1, hd.appear + dt / 0.7);
      const s = backOut(hd.appear);
      hd.obj.scale.set(s, s, s);
    }
    const lvl = sim.state.hearth.level;
    const flick = 0.85 + Math.sin(time * 13) * 0.06 + Math.sin(time * 7.3) * 0.08 + Math.sin(time * 23) * 0.04;
    this.hearthLight.intensity = (24 + lvl * 10) * flick * (sim.cosy ? 1.35 : 1);
    this.hearthLight.distance = 10 + lvl * 4;
    // Hearth flame breathes with its fuel.
    if (this.hearthParts) {
      const hp = this.hearthParts;
      for (const f of hp.flames) {
        const fl = 1 + Math.sin(time * 11) * 0.08 + Math.sin(time * 17.3) * 0.05;
        const k = 0.45 + this.hearthHeat * 0.55;
        f.scale.set(k * (1 + Math.sin(time * 9) * 0.04), k * fl, k * (1 + Math.cos(time * 8) * 0.04));
      }
    }
    this.hearthLight.intensity *= 0.55 + this.hearthHeat * 0.45;
    this.animateStations(sim, time, dt);
  }

  private animateStations(sim: Sim, time: number, dt: number): void {
    const p = sim.state.player;
    // Candidates for the warm light pool.
    let best1: StationView | null = null;
    let best2: StationView | null = null;
    let d1 = Infinity;
    let d2 = Infinity;
    for (const v of this.stations.values()) {
      if (!v.shown || v.def.id === 'hearth') continue;
      const parts = (v.parts ??= findParts(v.obj));
      const st = sim.state.stations[v.def.id];
      const working = !!st && st.kind === 'processor' && st.active;
      if (parts.lid) parts.lid.position.y = parts.lidY + (working ? Math.abs(Math.sin(time * 13 + v.def.x)) * 0.05 : 0);
      if (parts.blade) parts.blade.rotation.x += dt * (working ? 22 : 1.5);
      for (const f of parts.flames) {
        const fl = (working ? 1.15 : 0.9) + Math.sin(time * 12 + v.def.z) * 0.08;
        f.scale.set(1, fl, 1);
      }
      parts.emitT -= dt;
      if (parts.emitT <= 0) {
        parts.emitT = working ? 0.28 : 1.1;
        const m = parts.steam ?? parts.smoke;
        // Idle processors look idle: no steam or smoke until they are cooking again.
        const proc = v.def.type === 'processor';
        if (m && (working || !proc) && Math.hypot(v.def.x - p.x, v.def.z - p.z) < 22) {
          m.getWorldPosition(_v);
          this.onEmit(parts.steam ? 'steam' : 'smoke', _v.x, _v.y, _v.z);
        }
      }
      if (parts.light) {
        const d = Math.hypot(v.def.x - p.x, v.def.z - p.z);
        if (d < d1) {
          d2 = d1;
          best2 = best1;
          d1 = d;
          best1 = v;
        } else if (d < d2) {
          d2 = d;
          best2 = v;
        }
      }
    }
    // Cabin chimneys.
    for (const v of this.decor.values()) {
      if (!v.shown) continue;
      const parts = ((v as { parts?: Parts }).parts ??= findParts(v.obj));
      if (!parts.chimney) continue;
      parts.emitT -= dt;
      if (parts.emitT <= 0) {
        parts.emitT = 0.7 + Math.random() * 0.4;
        if (Math.hypot(v.def.x - p.x, v.def.z - p.z) < 22) {
          parts.chimney.getWorldPosition(_v);
          this.onEmit('smoke', _v.x, _v.y, _v.z);
        }
      }
    }
    const picks = [best1, best2];
    this.firePool.forEach((f, i) => {
      const v = picks[i];
      if (!v || !v.parts?.light) {
        f.light.intensity += (0 - f.light.intensity) * Math.min(1, dt * 6);
        return;
      }
      if (f.id !== v.def.id) {
        f.id = v.def.id;
        f.light.intensity = 0;
        f.light.color.setHex(v.parts.lightColor);
        _v.copy(v.parts.light);
        v.obj.localToWorld(_v);
        f.light.position.copy(_v);
        f.light.position.y += 0.4;
      }
      const st = sim.state.stations[v.def.id];
      const working = !!st && st.kind === 'processor' && st.active;
      const want = 4 * v.parts.lightPower * (working ? 1.35 : 0.85) * (0.9 + Math.sin(time * 17 + i) * 0.1);
      f.light.intensity += (want - f.light.intensity) * Math.min(1, dt * 6);
    });
  }

  /** Multi-stage stations (e.g. the Beacon): rebuild the prop with its current stage as `level`. */
  private syncStages(sim: Sim): void {
    for (const v of this.stations.values()) {
      if (v.def.id === 'hearth') continue;
      const st = sim.state.stations[v.def.id] as unknown as { stage?: number; level?: number } | undefined;
      const lvl = st ? (typeof st.stage === 'number' ? st.stage : typeof st.level === 'number' ? st.level : undefined) : undefined;
      if (lvl === undefined) continue;
      const cur = (v.obj.userData.fkLevel as number | undefined) ?? -1;
      if (cur === lvl) continue;
      const next = createProp(v.def.model, { seed: hashId(v.def.id), level: lvl });
      makeSeeThrough(next);
      next.position.copy(v.obj.position);
      next.rotation.copy(v.obj.rotation);
      next.visible = v.obj.visible;
      next.userData.fkLevel = lvl;
      v.obj.removeFromParent();
      this.root.add(next);
      v.obj = next;
      v.parts = undefined;
      v.top = Math.max(0.5, new THREE.Box3().setFromObject(next).max.y);
      if (cur >= 0 && v.shown) {
        v.appear = 0.35; // build-up: grows from the old size with overshoot
        this.onAppear(v.def.x, v.def.z, 2.5);
      }
    }
  }

  private ripples: THREE.InstancedMesh | null = null;

  /** Gentle expanding ripples in every open fishing hole so the water reads as alive. */
  private updateRipples(sim: Sim, time: number): void {
    const holes = this.nodes.filter((n) => /ice|hole|water/i.test(n.def.model));
    if (!holes.length) return;
    if (!this.ripples) {
      const geo = new THREE.RingGeometry(0.28, 0.33, 28).rotateX(-Math.PI / 2);
      const mat = new THREE.MeshBasicMaterial({ color: 0xcfefff, transparent: true, opacity: 0.55, depthWrite: false, toneMapped: false });
      this.ripples = new THREE.InstancedMesh(geo, mat, holes.length * 2);
      this.ripples.frustumCulled = false;
      this.ripples.renderOrder = 3;
      this.root.add(this.ripples);
    }
    let k = 0;
    for (const n of holes) {
      if (!n.alive || !sim.isUsable(n.def.id)) continue;
      const y = this.groundY(n.def.x, n.def.z) + 0.1;
      for (let j = 0; j < 2; j++) {
        const t = (time * 0.45 + j * 0.5 + (n.index % 7) * 0.13) % 1;
        const sc = 0.6 + t * 1.6;
        _m.makeScale(sc * (1 - t * 0.2), 1, sc * (1 - t * 0.2)).setPosition(n.def.x, y, n.def.z);
        this.ripples.setMatrixAt(k++, _m);
      }
    }
    this.ripples.count = k;
    this.ripples.instanceMatrix.needsUpdate = true;
  }

  private surface: { heightAt(x: number, z: number): number } | null = null;
  /** Ground surface (floors/streams) so nodes and mats sit on top of dressing. */
  setSurface(s: { heightAt(x: number, z: number): number }): void {
    this.surface = s;
    for (const m of this.shelfMats) m.mesh.position.y = s.heightAt(m.x, m.z) + 0.02;
  }

  private groundY(x: number, z: number): number {
    return this.surface ? this.surface.heightAt(x, z) : 0;
  }

  /** Debug: hide every ghost preview via the given hide function (restored by the caller). */
  /** Debug/e2e: footprints of everything drawn as a gateway/wall plug right now (frost walls standing, hatches showing). */
  debugPlugs(): { kind: 'frost' | 'hatch'; id: string; x: number; z: number; rot: number; hw: number; hd: number }[] {
    const out: { kind: 'frost' | 'hatch'; id: string; x: number; z: number; rot: number; hw: number; hd: number }[] = [];
    for (const w of this.walls) {
      if (w.state !== 'up') continue;
      for (const p of w.pieces) out.push({ kind: 'frost', id: w.id, x: p.x, z: p.z, rot: p.rot, hw: (4 * p.s) / 2, hd: (1.8 * p.s) / 2 });
    }
    for (const h of this.hatches) {
      if (!h.obj.visible) continue;
      out.push({ kind: 'hatch', id: h.id, x: h.obj.position.x, z: h.obj.position.z, rot: h.obj.rotation.y, hw: h.hw, hd: h.hd });
    }
    return out;
  }

  hideGhosts(hide: (o: THREE.Object3D) => void): void {
    for (const v of this.stations.values()) if (v.ghost) hide(v.ghost);
    for (const v of this.decor.values()) if (v.ghost) hide(v.ghost);
  }

  bump(id: string): void {
    const s = this.stations.get(id);
    if (s && s.appear >= 1) s.wobble = 1;
  }

  shakeNode(id: string): void {
    const n = this.nodes.find((x) => x.def.id === id);
    if (n) n.shake = 1;
  }

  /** World-space spot where a station shows (and receives) items of `item`. */
  itemSpot(id: string, item: ItemKind | null, out: THREE.Vector3, role: 'in' | 'out' = 'in'): THREE.Vector3 {
    const v = this.stations.get(id);
    if (!v) {
      const n = this.nodes.find((x) => x.def.id === id);
      if (n) return out.set(n.def.x, 1.4, n.def.z);
      return out.set(0, 1, 0);
    }
    const d = v.def;
    // Prefer the model's own markers when the art provides them.
    const mk = d.type === 'processor' ? (role === 'out' ? 'outputPoint' : 'inputPoint') : d.type === 'counter' ? 'itemAnchor' : d.type === 'deposit' ? 'fuelPoint' : '';
    const marker = mk && d.type !== 'deposit' ? v.obj.getObjectByName(mk) : undefined;
    const own = VIEW_SPOTS[d.model]?.[role];
    if (own) {
      // The view's own spot wins over the model's marker (keeps a working mouth in sight).
      const rot = d.rot ?? 0;
      const c = Math.cos(rot);
      const s = Math.sin(rot);
      return out.set(d.x + own[0] * c + own[2] * s, own[1], d.z - own[0] * s + own[2] * c);
    }
    if (marker) {
      marker.getWorldPosition(out);
      if (d.type === 'processor') out.y = 0;
      if (d.type === 'counter') {
        // Front lip of the counter (queue side), clear of the awning behind it.
        const r = d.rot ?? 0;
        out.x += Math.sin(r) * 0.28;
        out.z += Math.cos(r) * 0.28;
      }
      return out;
    }
    const l = localSpot(d, item, role, v.top);
    const rot = d.rot ?? 0;
    const c = Math.cos(rot);
    const s = Math.sin(rot);
    return out.set(d.x + l.x * c + l.z * s, l.y, d.z - l.x * s + l.z * c);
  }

  stationTop(id: string): number {
    return this.stations.get(id)?.top ?? 1;
  }
}

/** Buffer spots the view places itself (model space), overriding the model's markers. The forge's inputs
 *  stood right in front of its glowing mouth, hiding the ore being smelted: they move to the bellows side. */
const VIEW_SPOTS: Record<string, Partial<Record<'in' | 'out', [number, number, number]>>> = {
  forge: { in: [-1.2, 0, 1.0] },
};

/** Local offsets for station buffers (before rotation). */
export function localSpot(d: StationDef, item: ItemKind | null, role: 'in' | 'out', top: number): THREE.Vector3 {
  switch (d.type) {
    case 'pile':
      return _v.set(0, 0, 1.05);
    case 'processor':
      return role === 'out' ? _v.set(1.15, 0, 0.55) : _v.set(-1.15, 0, 0.55);
    case 'counter':
      return _v.set(0, top, 0);
    case 'deposit':
      return _v.set(1.55, 0, 1.0);
    case 'shelf':
      return _v.set(0, top, 0); // items arc into the top of the bin
    default:
      void item;
      return _v.set(0, 0, 0);
  }
}

function makeGhost(model: string, x: number, z: number, rot: number): THREE.Object3D {
  const g = createProp(model, { seed: 1 });
  g.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) {
      m.material = ghostMat;
      m.castShadow = false;
      m.receiveShadow = false;
    }
  });
  g.position.set(x, 0, z);
  g.rotation.y = rot;
  g.visible = false;
  return g;
}

function distToPlay(data: GameData, x: number, z: number): number {
  let best = Infinity;
  for (const a of data.areas) {
    for (const r of a.rects) {
      const dx = Math.max(r.x0 - x, 0, x - r.x1);
      const dz = Math.max(r.z0 - z, 0, z - r.z1);
      best = Math.min(best, Math.hypot(dx, dz));
    }
  }
  return best;
}

let shelfTex: THREE.CanvasTexture | null = null;
function makeShelfMat(): THREE.Mesh {
  // The bin's mat: muted brick red with a "toss it" icon and label, clearly not a build pad.
  if (!shelfTex) {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 192;
    const g = c.getContext('2d')!;
    g.fillStyle = 'rgba(120,50,40,0.30)';
    g.beginPath();
    g.roundRect(8, 8, 240, 176, 34);
    g.fill();
    g.setLineDash([20, 12]);
    g.lineWidth = 8;
    g.strokeStyle = 'rgba(255,150,120,0.85)';
    g.stroke();
    g.setLineDash([]);
    // Icon: an item arcing into a bin.
    g.strokeStyle = 'rgba(255,220,200,0.95)';
    g.fillStyle = 'rgba(255,220,200,0.95)';
    g.lineWidth = 6;
    g.beginPath();
    g.moveTo(26, 150);
    g.lineTo(32, 108);
    g.lineTo(68, 108);
    g.lineTo(74, 150);
    g.closePath();
    g.stroke();
    g.beginPath();
    g.moveTo(20, 104);
    g.lineTo(80, 104);
    g.stroke();
    g.beginPath();
    g.setLineDash([8, 8]);
    g.moveTo(96, 52);
    g.quadraticCurveTo(70, 40, 52, 92);
    g.stroke();
    g.setLineDash([]);
    g.fillRect(92, 42, 20, 20);
    g.font = '900 34px system-ui, -apple-system, sans-serif';
    g.textAlign = 'center';
    g.fillText('BIN', 176, 160);
    shelfTex = new THREE.CanvasTexture(c);
    shelfTex.colorSpace = THREE.SRGBColorSpace;
  }
  const m = new THREE.Mesh(
    new THREE.PlaneGeometry(2.5, 1.85).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ map: shelfTex, transparent: true, depthWrite: false, toneMapped: false }),
  );
  m.renderOrder = 2;
  return m;
}

export function backOut(t: number): number {
  const c1 = 2.2;
  const c3 = c1 + 1;
  const x = t - 1;
  return 1 + c3 * x * x * x + c1 * x * x;
}

export function hashId(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h;
}
