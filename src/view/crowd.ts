// The crowd: frozen Icebound in queues, thawing/leaving customers, and the camp's villagers.
// All drawn with two InstancedMeshes (frozen + thawed) and per-instance transforms/colours.

import * as THREE from 'three';
import type { GameData } from '../data/types';
import type { CustomerState, Sim } from '../sim';
import { FROZEN_TINTS, getCrowdMesh, PALETTE } from './models';

// Warm, saturated coats only: a thawed villager must never read as still icy.
const COATS = [0xd9534f, 0xe8a33d, 0x4f9d4a, 0xc9502e, 0x9a5fb5, 0xe0784e, 0xd4b13a, 0xc94f7c, 0x7a8f3a, 0xb8643a];
const ICE = new THREE.Color(PALETTE.ice);

interface Villager {
  x: number;
  z: number;
  tx: number;
  tz: number;
  wait: number;
  yaw: number;
  color: THREE.Color;
  hop: number;
  speed: number;
  phase: number;
  sit: boolean;
  /** 'resident' wanders/sits; 'home' walks to a tent door then goes inside. */
  role: 'resident' | 'home';
  /** Fireside seat index (-1 = strolling). */
  seat: number;
  wave: number;
}

/** Personal radius of a frozen body (crowd mesh footprint ~0.5 m wide at scale 1). */
const BODY_R = 0.28;
const FROZEN_CAP = 560;
/** After the Long Night the queues are ordinary cold travellers: coats muted towards winter grey-blue. */
const WINTER = new THREE.Color(0x8a96aa);
interface CustView { yaw: number; seen: number; ox?: number; oz?: number }
interface Body { st: CustView; x: number; z: number; bx: number; bz: number; y: number; yaw: number; tilt: number; sc: number; sy: number; tint: number; r: number; shx?: number }

const _m = new THREE.Matrix4();
const _sph = new THREE.Sphere();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _v = new THREE.Vector3();
const _s = new THREE.Vector3();
const _c = new THREE.Color();
const _coat = new THREE.Color();

export class Crowd {
  private frozen: THREE.InstancedMesh;
  /** One instanced soft disc under every crowd member. */
  private blobs: THREE.InstancedMesh;
  private nb = 0;
  /** Surface height (floors) so blob shadows sit on yard floors too. */
  groundAt: (x: number, z: number) => number = () => 0;
  private thawed: THREE.InstancedMesh;
  private villagers: Villager[] = [];
  private cheerT = 0;
  readonly maxVillagers: number;
  /** Per-customer view state (thaw start time, last pos for facing). */
  private cust = new Map<number, CustView>();
  private huddle: Body[] = [];
  /** Queue bodies actually drawn last frame (e2e: drawn + culled equals the queued customers). */
  queueDrawn = 0;
  /** Queue bodies skipped because they were outside the camera's view. */
  queueCulled = 0;
  private huddleN = 0;
  /** Bodies outside this view (last frame's camera, set by the view) are not drawn: no change on screen. */
  frustum: THREE.Frustum | null = null;
  culled = 0;
  private grid = new Map<number, number[]>();
  private data: GameData;

  constructor(parent: THREE.Object3D, data: GameData, maxVillagers = 400) {
    this.data = data;
    this.maxVillagers = maxVillagers;
    const f = getCrowdMesh('frozen');
    const t = getCrowdMesh('thawed');
    // Generous caps: every queue in the valley can be full at once (Open Season), and nothing past a cap
    // is ever counted as drawn (a count beyond the buffer would make the whole mesh fail to draw).
    this.frozen = new THREE.InstancedMesh(f.geometry, f.material, FROZEN_CAP);
    this.thawed = new THREE.InstancedMesh(t.geometry, t.material, maxVillagers + FROZEN_CAP);
    for (const im of [this.frozen, this.thawed]) {
      im.count = 0;
      im.castShadow = false; // cheap blob shadows instead (see `blobs`)
      im.receiveShadow = true;
      im.frustumCulled = false;
      parent.add(im);
    }
    this.blobs = new THREE.InstancedMesh(blobGeometry(), blobMaterial(), FROZEN_CAP * 2 + maxVillagers);
    this.blobs.count = 0;
    this.blobs.frustumCulled = false;
    this.blobs.renderOrder = 1;
    parent.add(this.blobs);
    this.frozen.setColorAt(0, new THREE.Color(1, 1, 1));
    this.thawed.setColorAt(0, new THREE.Color(1, 1, 1));
  }

  /** Visible residents (the population itself is just a number). */
  residentCap = 48;
  /** Called when a villager steps into a tent/cabin. */
  onEnterHome: (x: number, z: number) => void = () => {};
  private homes: { x: number; z: number }[] = [];

  /** Rebuild residents for a loaded population (scattered around the camp). */
  populate(n: number, warm: number): void {
    this.villagers = [];
    for (let i = 0; i < Math.min(n, this.residentCap); i++) {
      const a = Math.random() * Math.PI * 2;
      const r = 2.4 + Math.random() * Math.max(1, Math.min(warm, 8) - 3);
      this.addVillager(Math.cos(a) * r, Math.sin(a) * r, i);
    }
  }

  private residents(): number {
    let n = 0;
    for (const v of this.villagers) if (v.role === 'resident') n++;
    return n;
  }

  /** A thawed villager arrives in camp: join the visible residents, or head home to a tent. */
  arrive(x: number, z: number, seed: number): void {
    if (this.residents() < this.residentCap || this.homes.length === 0) {
      if (this.residents() >= this.residentCap) this.dropOldestResident();
      this.addVillager(x, z, seed);
      return;
    }
    const v = this.addVillager(x, z, seed, true);
    let best = this.homes[0];
    let bd = Infinity;
    for (const h of this.homes) {
      const d = Math.hypot(h.x - x, h.z - z) + Math.random() * 3;
      if (d < bd) {
        bd = d;
        best = h;
      }
    }
    // Door: the side of the tent facing the fire.
    const l = Math.hypot(best.x, best.z) || 1;
    v.tx = best.x - (best.x / l) * 0.9;
    v.tz = best.z - (best.z / l) * 0.9;
  }

  private dropOldestResident(): void {
    const i = this.villagers.findIndex((v) => v.role === 'resident');
    if (i >= 0) this.villagers.splice(i, 1);
  }

  addVillager(x: number, z: number, seed = Math.random() * 1000, home = false): Villager {
    if (this.villagers.length >= this.maxVillagers) this.villagers.shift();
    const col = new THREE.Color(COATS[Math.floor(Math.abs(seed * 7.13)) % COATS.length]);
    const v: Villager = {
      x, z, tx: x, tz: z, wait: Math.random() * 2, yaw: Math.random() * 6, color: col, hop: 0.5,
      speed: home ? 1.8 : 0.9 + Math.random() * 0.7, phase: Math.random() * 10, sit: false,
      role: home ? 'home' : 'resident', seat: -1, wave: 0,
    };
    this.villagers.push(v);
    return v;
  }

  /** Push overlapping bodies apart (symmetric, 3 passes, 0.6 m hash cells); offsets are kept per person. */
  private relax(n: number): void {
    const CELL = 0.6;
    const key = (x: number, z: number) => (Math.floor(x / CELL) + 4096) * 8192 + (Math.floor(z / CELL) + 4096);
    for (let pass = 0; pass < 3; pass++) {
      this.grid.clear();
      for (let i = 0; i < n; i++) {
        const q = this.huddle[i];
        const k = key(q.x, q.z);
        const l = this.grid.get(k);
        if (l) l.push(i);
        else this.grid.set(k, [i]);
      }
      for (let i = 0; i < n; i++) {
        const a = this.huddle[i];
        const cx = Math.floor(a.x / CELL);
        const cz = Math.floor(a.z / CELL);
        for (let gx = cx - 1; gx <= cx + 1; gx++) for (let gz = cz - 1; gz <= cz + 1; gz++) {
          const l = this.grid.get((gx + 4096) * 8192 + (gz + 4096));
          if (!l) continue;
          for (const j of l) {
            if (j <= i) continue;
            const b = this.huddle[j];
            let dx = b.x - a.x;
            let dz = b.z - a.z;
            const min = a.r + b.r;
            let d2 = dx * dx + dz * dz;
            if (d2 >= min * min) continue;
            let d = Math.sqrt(d2);
            if (d < 1e-4) {
              // Exactly on top of each other: split along a per-pair direction.
              dx = Math.cos(i * 2.4 + j);
              dz = Math.sin(i * 2.4 + j);
              d = 1;
              d2 = 0;
            }
            const push = (min - Math.sqrt(d2)) / 2 / d;
            a.x -= dx * push;
            a.z -= dz * push;
            b.x += dx * push;
            b.z += dz * push;
          }
        }
      }
    }
    for (let i = 0; i < n; i++) {
      const q = this.huddle[i];
      // Keep the offset bounded (bodies drift back towards their sim spot when room opens up).
      const ox = Math.max(-1.5, Math.min(1.5, q.x - q.bx)) * 0.985;
      const oz = Math.max(-1.5, Math.min(1.5, q.z - q.bz)) * 0.985;
      q.st.ox = ox;
      q.st.oz = oz;
    }
  }

  /** Debug/e2e: frozen bodies drawn this frame and pairs that visibly intersect (closer than 85 % of the sum of radii). */
  debugOverlap(): { bodies: number; overlaps: number } {
    const n = this.huddleN;
    let overlaps = 0;
    for (let i = 0; i < n; i++) {
      const a = this.huddle[i];
      for (let j = i + 1; j < n; j++) {
        const b = this.huddle[j];
        if (Math.hypot(a.x - b.x, a.z - b.z) < (a.r + b.r) * 0.85) overlaps++;
      }
    }
    return { bodies: n, overlaps };
  }

  cheer(intensity = 1): void {
    this.cheerT = Math.max(this.cheerT, 1.6 * intensity);
  }

  /** Make villagers near a point hop (e.g. when someone new arrives). */
  hopNear(x: number, z: number, r: number): void {
    for (const v of this.villagers) if (Math.hypot(v.x - x, v.z - z) < r) v.hop = Math.max(v.hop, 0.5 + Math.random() * 0.3);
  }

  update(sim: Sim, alpha: number, time: number, dt: number, px = 0, pz = 0): void {
    const s = sim.state;
    const b = this.data.balance;
    let nf = 0;
    let nt = 0;
    let nh = 0;
    this.cheerT = Math.max(0, this.cheerT - dt);
    const seen = s.tick;
    for (const c of s.customers) {
      const x = c.px + (c.x - c.px) * alpha;
      const z = c.pz + (c.z - c.pz) * alpha;
      let st = this.cust.get(c.id);
      if (!st) {
        st = { yaw: Math.PI, seen };
        this.cust.set(c.id, st);
      }
      st.seen = seen;
      const dx = c.x - c.px;
      const dz = c.z - c.pz;
      if (dx * dx + dz * dz > 1e-6) st.yaw = lerpAngle(st.yaw, Math.atan2(dx, dz), Math.min(1, dt * 10));
      const coat = _coat.setHex(COATS[Math.floor(c.look * COATS.length) % COATS.length]);
      if (c.phase === 'queue') {
        const moving = dx * dx + dz * dz > 1e-6;
        // Per-person deterministic quirks so the huddle never looks like neat rows.
        const h1 = hash01(c.id * 3 + 1);
        const h2 = hash01(c.id * 7 + 2);
        const h3 = hash01(c.id * 11 + 3);
        const front = (s.stations[c.counter] as { queue?: number[] } | undefined)?.queue?.[0] === c.id;
        const jitter = front ? 0.05 : 0.32;
        const jx = (h1 - 0.5) * jitter + Math.sin(time * (0.5 + h2) + h3 * 9) * 0.06;
        const jz = (h2 - 0.5) * jitter + Math.cos(time * (0.4 + h1) + h1 * 7) * 0.05;
        const shiverX = moving ? 0 : Math.sin(time * (34 + h3 * 10) + c.id) * 0.018;
        const shiver = Math.sin(time * (40 + h1 * 12) + c.id) * 0.035;
        const waddle = moving ? Math.sin(time * 9 + c.id) * 0.12 : 0;
        // Mostly facing the counter, each with their own lean and glance.
        const yaw = moving ? st.yaw : Math.PI + (h3 - 0.5) * 0.9 + Math.sin(time * 0.3 + h2 * 6) * 0.15;
        const sc = 0.9 + h1 * 0.18;
        const y = moving ? Math.abs(Math.sin(time * 9 + c.id)) * 0.05 : 0;
        // Placed after the loop, once the huddle has been relaxed so no two bodies intersect.
        const q = this.huddle[nh++] ??= { st, x: 0, z: 0, bx: 0, bz: 0, y: 0, yaw: 0, tilt: 0, sc: 1, sy: 1, tint: 0, r: 0 };
        q.st = st;
        q.bx = x + jx;
        q.bz = z + jz;
        q.x = q.bx + (st.ox ?? 0);
        q.z = q.bz + (st.oz ?? 0);
        q.y = y;
        q.yaw = yaw;
        q.tilt = waddle + shiver;
        q.sc = sc;
        q.sy = 1 - h2 * 0.06;
        q.tint = FROZEN_TINTS[Math.floor(h2 * FROZEN_TINTS.length) % FROZEN_TINTS.length];
        q.r = BODY_R * sc;
        q.shx = shiverX;
      } else {
        // Thaw: colour floods in, a little hop, then a happy trot to camp.
        const t = c.phase === 'thaw' ? Math.min(1, c.t / b.thawTime) : 1;
        const hop = c.phase === 'thaw' ? Math.max(0, Math.sin(Math.min(1, c.t / 0.55) * Math.PI)) * 0.55 : Math.abs(Math.sin(time * 11 + c.id)) * 0.12;
        const spin = c.phase === 'thaw' ? smooth(t) * Math.PI * 2 : 0;
        const yaw = c.phase === 'thaw' ? Math.PI + spin : st.yaw;
        const waddle = c.phase === 'leave' ? Math.sin(time * 11 + c.id) * 0.1 : 0;
        const sc = c.phase === 'thaw' ? 1 + Math.sin(t * Math.PI) * 0.12 : 1;
        if (!this.offView(x, z) && this.put(this.thawed, nt, x, hop, z, yaw, waddle, sc)) {
          this.thawed.setColorAt(nt, _c.copy(ICE).lerp(coat, smooth(t)));
          nt++;
        }
      }
    }
    // Relax the huddle: personal radius per body, a few cheap separation passes over a spatial hash; the
    // offsets persist per person (st.ox/oz) so the crowd settles instead of jittering. Shiver stays inside it.
    this.relax(nh);
    this.huddleN = nh;
    // Dawn (after the finale): nobody is frozen any more. The queue is drawn with the thawed mesh, in muted
    // winter coats, swaying gently instead of shivering.
    const dawn = (s as { finale?: { phase?: string } }).finale?.phase === 'done';
    this.queueDrawn = 0;
    this.queueCulled = 0;
    for (let i = 0; i < nh; i++) {
      const q = this.huddle[i];
      if (this.offView(q.x, q.z)) {
        this.queueCulled++;
        continue;
      }
      if (dawn) {
        const look = hash01(i * 13 + 5);
        if (this.put(this.thawed, nt, q.x, q.y, q.z, q.yaw, q.tilt * 0.3, q.sc, 1)) {
          this.thawed.setColorAt(nt, _c.setHex(COATS[Math.floor(look * COATS.length) % COATS.length]).lerp(WINTER, 0.45));
          nt++;
          this.queueDrawn++;
        }
      } else if (this.put(this.frozen, nf, q.x + (q.shx ?? 0), q.y, q.z, q.yaw, q.tilt, q.sc, q.sy)) {
        this.frozen.setColorAt(nf, _c.setHex(q.tint));
        nf++;
        this.queueDrawn++;
      }
    }
    if (s.tick % 120 === 0) for (const [id, st] of this.cust) if (st.seen !== seen) this.cust.delete(id);

    // Homes: raised tents plus any built cabins.
    const spots = this.data.camp.tentSpots;
    const tents = spots.slice(0, Math.min(s.tents, spots.length));
    this.homes = tents.slice();
    for (const d of this.data.decor) if (d.model === 'cabin' && s.unlocked[d.id]) this.homes.push({ x: d.x, z: d.z });
    const obstacles = this.homes;
    const warm = sim.warmRadius();
    const minR = 3.0;
    const maxR = Math.max(minR + 1, Math.min(warm - 0.6, 8));
    // Fireside ring: up to 12 seats.
    const SEATS = 12;
    const seatTaken: boolean[] = [];
    for (const v of this.villagers) if (v.seat >= 0) seatTaken[v.seat] = true;
    const playerInCamp = Math.hypot(px, pz) < warm + 1;
    for (let vi = this.villagers.length - 1; vi >= 0; vi--) {
      const v = this.villagers[vi];
      const dx = v.tx - v.x;
      const dz = v.tz - v.z;
      const d = Math.hypot(dx, dz);
      let moving = false;
      if (d > 0.05) {
        const st = Math.min(d, v.speed * dt);
        v.x += (dx / d) * st;
        v.z += (dz / d) * st;
        if (v.role === 'resident') {
          for (const t of obstacles) {
            const ex = v.x - t.x;
            const ez = v.z - t.z;
            const el = Math.hypot(ex, ez);
            if (el < 1.2 && el > 1e-4) {
              v.x = t.x + (ex / el) * 1.2;
              v.z = t.z + (ez / el) * 1.2;
            }
          }
        }
        v.yaw = lerpAngle(v.yaw, Math.atan2(dx, dz), Math.min(1, dt * 6));
        moving = true;
      } else if (v.role === 'home') {
        // Pop inside with a puff and a warm window glow.
        this.onEnterHome(v.x, v.z);
        this.villagers.splice(vi, 1);
        continue;
      } else {
        v.wait -= dt;
        if (v.wait <= 0) {
          if (v.seat >= 0) {
            seatTaken[v.seat] = false;
            v.seat = -1;
          }
          // Half the time, take a free seat by the fire.
          let seat = -1;
          if (Math.random() < 0.5) for (let k = 0; k < SEATS; k++) if (!seatTaken[(k + vi) % SEATS]) { seat = (k + vi) % SEATS; break; }
          if (seat >= 0) {
            seatTaken[seat] = true;
            v.seat = seat;
            const a = (seat / SEATS) * Math.PI * 2 + 0.13;
            v.tx = Math.cos(a) * 2.25;
            v.tz = Math.sin(a) * 2.25;
            v.wait = 8 + Math.random() * 10;
          } else {
            for (let k = 0; k < 5; k++) {
              const a = Math.random() * Math.PI * 2;
              const r = minR + Math.random() * (maxR - minR);
              v.tx = Math.max(-8.2, Math.min(8.2, Math.cos(a) * r));
              v.tz = Math.max(-8.2, Math.min(5.4, Math.sin(a) * r));
              if (!blocked(v.tx, v.tz, obstacles)) break;
            }
            v.wait = 1.5 + Math.random() * 4;
          }
        } else {
          // Seated folk face the fire; others face the player now and then to wave.
          const near = playerInCamp && Math.hypot(px - v.x, pz - v.z) < 4.5;
          if (near && v.seat < 0) {
            v.wave = Math.min(1, v.wave + dt * 3);
            v.yaw = lerpAngle(v.yaw, Math.atan2(px - v.x, pz - v.z), Math.min(1, dt * 5));
          } else {
            v.wave = Math.max(0, v.wave - dt * 2);
            v.yaw = lerpAngle(v.yaw, Math.atan2(-v.x, -v.z), Math.min(1, dt * 3));
          }
        }
      }
      v.hop = Math.max(0, v.hop - dt);
      const cheer = this.cheerT > 0 ? Math.abs(Math.sin(time * 9 + v.phase)) * 0.35 * Math.min(1, this.cheerT) : 0;
      const hop = v.hop > 0 ? Math.abs(Math.sin(v.hop * 12)) * 0.3 : 0;
      const waveHop = v.wave > 0 ? Math.abs(Math.sin(time * 7 + v.phase)) * 0.12 * v.wave : 0;
      const bob = moving ? Math.abs(Math.sin(time * 9 * v.speed + v.phase)) * 0.06 : 0;
      const waddle = moving
        ? Math.sin(time * 9 * v.speed + v.phase) * 0.09
        : v.wave > 0
          ? Math.sin(time * 10 + v.phase) * 0.22 * v.wave
          : Math.sin(time * 1.3 + v.phase) * 0.03;
      const sitting = !moving && v.seat >= 0;
      if (!this.offView(v.x, v.z) && this.put(this.thawed, nt, v.x, bob + hop + cheer + waveHop - (sitting ? 0.12 : 0), v.z, v.yaw, waddle, 1, sitting ? 0.8 : 1)) {
        this.thawed.setColorAt(nt, v.color);
        nt++;
      }
    }
    this.frozen.count = Math.min(nf, this.frozen.instanceMatrix.count);
    this.thawed.count = Math.min(nt, this.thawed.instanceMatrix.count);
    this.blobs.count = this.nb;
    this.blobs.instanceMatrix.needsUpdate = true;
    this.nb = 0;
    this.frozen.instanceMatrix.needsUpdate = true;
    this.thawed.instanceMatrix.needsUpdate = true;
    if (this.frozen.instanceColor) this.frozen.instanceColor.needsUpdate = true;
    if (this.thawed.instanceColor) this.thawed.instanceColor.needsUpdate = true;
  }

  get count(): number {
    return this.frozen.count + this.thawed.count;
  }

  /** Is a body at (x, z) off-screen? (A generous sphere so nothing pops at the edges.) */
  private offView(x: number, z: number): boolean {
    return !!this.frustum && !this.frustum.intersectsSphere(_sph.set(_v.set(x, 0.7, z), 1.2));
  }

  private put(im: THREE.InstancedMesh, i: number, x: number, y: number, z: number, yaw: number, roll: number, scale: number, squash = 1): boolean {
    if (i >= im.instanceMatrix.count) return false;
    if (this.nb < this.blobs.instanceMatrix.count) {
      const bs = scale * (1 - Math.min(0.5, y * 0.8));
      _m.makeScale(bs, 1, bs).setPosition(x, this.groundAt(x, z) + 0.03, z);
      this.blobs.setMatrixAt(this.nb++, _m);
    }
    _e.set(0, yaw, roll, 'YXZ');
    _q.setFromEuler(_e);
    _v.set(x, y, z);
    _s.set(scale, scale * squash, scale);
    _m.compose(_v, _q, _s);
    im.setMatrixAt(i, _m);
    return true;
  }
}

function blobGeometry(): THREE.BufferGeometry {
  return new THREE.CircleGeometry(0.34, 14).rotateX(-Math.PI / 2);
}

function blobMaterial(): THREE.Material {
  // Radial falloff via vertex-free trick: a soft dark disc with low opacity.
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grd = g.createRadialGradient(32, 32, 4, 32, 32, 32);
  grd.addColorStop(0, 'rgba(10,18,40,0.55)');
  grd.addColorStop(1, 'rgba(10,18,40,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  return new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, fog: true });
}

function hash01(n: number): number {
  let x = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b);
  x ^= x >>> 13;
  x = Math.imul(x, 0xc2b2ae35);
  x ^= x >>> 16;
  return (x >>> 0) / 4294967296;
}

function blocked(x: number, z: number, tents: { x: number; z: number }[]): boolean {
  for (const t of tents) if (Math.hypot(x - t.x, z - t.z) < 1.3) return true;
  return false;
}

export function lerpAngle(a: number, b: number, t: number): number {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

function smooth(t: number): number {
  const x = Math.max(0, Math.min(1, t));
  return x * x * (3 - 2 * x);
}

export type { CustomerState };
