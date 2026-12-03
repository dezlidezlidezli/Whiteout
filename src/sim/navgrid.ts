// Grid navigation over the whole valley, derived from the solid set ONLY (walls, fences, frost walls, solid
// natural edges, buildings, tents, props): there are no walkable rects. A distance field is flood-filled
// from the target once (cached until the target or the world changes), then each query string-pulls along
// it to the farthest waypoint in clear line of sight. Used by Sim.navFromPlayer (arrow + autopilot), the
// layout audit's reachability checks, and the save loader's rescue of stuck players.

import type { Rect, Solid } from '../data/types';
import { pushOut } from './collision';

const CELL = 0.5;
const SEED_R = 1.6;

export class NavGrid {
  private x0 = 0;
  private z0 = 0;
  private nx = 0;
  private nz = 0;
  private free: Uint8Array = new Uint8Array(0);
  private dist: Int32Array = new Int32Array(0);
  private distKey = -1;
  private queue: Int32Array = new Int32Array(0);
  private radius: number;

  constructor(bounds: Rect, solids: readonly Solid[], radius: number) {
    this.radius = radius;
    const { x0, x1, z0, z1 } = bounds;
    this.x0 = x0;
    this.z0 = z0;
    this.nx = Math.ceil((x1 - x0) / CELL) + 1;
    this.nz = Math.ceil((z1 - z0) / CELL) + 1;
    const n = this.nx * this.nz;
    this.free = new Uint8Array(n).fill(1);
    this.dist = new Int32Array(n);
    this.queue = new Int32Array(n);
    const r = radius + 0.08;
    // Rasterise each solid (expanded by the walker's radius) into the grid.
    for (const s of solids) {
      const ext = (s.kind === 'circle' ? s.r : Math.max(s.hw, s.hd)) + r;
      const i0 = Math.max(0, Math.floor((s.x - ext - x0) / CELL));
      const i1 = Math.min(this.nx - 1, Math.ceil((s.x + ext - x0) / CELL));
      const j0 = Math.max(0, Math.floor((s.z - ext - z0) / CELL));
      const j1 = Math.min(this.nz - 1, Math.ceil((s.z + ext - z0) / CELL));
      for (let j = j0; j <= j1; j++) {
        const z = z0 + j * CELL;
        for (let i = i0; i <= i1; i++) {
          const c = j * this.nx + i;
          if (!this.free[c]) continue;
          const x = x0 + i * CELL;
          if (s.kind === 'circle') {
            const dx = x - s.x;
            const dz = z - s.z;
            if (dx * dx + dz * dz < (s.r + r) * (s.r + r)) this.free[c] = 0;
          } else if (Math.abs(x - s.x) < s.hw + r && Math.abs(z - s.z) < s.hd + r) {
            const q = { x, z };
            pushOut(q, r, [s]);
            if (Math.abs(q.x - x) + Math.abs(q.z - z) > 1e-6) this.free[c] = 0;
          }
        }
      }
    }
  }

  /** Is (x, z) a free cell of the map? */
  isFree(x: number, z: number): boolean {
    const c = this.cellOf(x, z);
    return c >= 0 && this.free[c] === 1;
  }

  /**
   * Flood-fill from (x, z) over free cells: a reachability mask (1 = reachable). `escaped` is true when the
   * fill touched the edge of the map (the world would leak to infinity there).
   */
  reach(x: number, z: number): { mask: Uint8Array; escaped: boolean; at: (x: number, z: number) => boolean; nearest: (x: number, z: number) => { x: number; z: number } | null } {
    const { nx, nz, free } = this;
    const mask = new Uint8Array(nx * nz);
    const q = new Int32Array(nx * nz);
    let head = 0;
    let tail = 0;
    let escaped = false;
    const s0 = this.cellOf(x, z);
    if (s0 >= 0 && free[s0]) {
      mask[s0] = 1;
      q[tail++] = s0;
    }
    while (head < tail) {
      const c = q[head++];
      const i = c % nx;
      const j = (c - i) / nx;
      if (i === 0 || j === 0 || i === nx - 1 || j === nz - 1) escaped = true;
      const nb = [i > 0 ? c - 1 : -1, i < nx - 1 ? c + 1 : -1, j > 0 ? c - nx : -1, j < nz - 1 ? c + nx : -1];
      for (const d of nb) {
        if (d < 0 || mask[d] || !free[d]) continue;
        mask[d] = 1;
        q[tail++] = d;
      }
    }
    const at = (px: number, pz: number) => {
      const c = this.cellOf(px, pz);
      return c >= 0 && mask[c] === 1;
    };
    const nearest = (px: number, pz: number) => {
      const ci = Math.round((px - this.x0) / CELL);
      const cj = Math.round((pz - this.z0) / CELL);
      for (let k = 0; k < 80; k++) {
        let best: { x: number; z: number } | null = null;
        let bd = Infinity;
        for (let j = cj - k; j <= cj + k; j++) {
          for (let i = ci - k; i <= ci + k; i++) {
            if (Math.max(Math.abs(i - ci), Math.abs(j - cj)) !== k || i < 0 || j < 0 || i >= nx || j >= nz) continue;
            if (!mask[j * nx + i]) continue;
            const wx = this.x0 + i * CELL;
            const wz = this.z0 + j * CELL;
            const d = Math.hypot(wx - px, wz - pz);
            if (d < bd) {
              bd = d;
              best = { x: wx, z: wz };
            }
          }
        }
        if (best) return best;
      }
      return null;
    };
    return { mask, escaped, at, nearest };
  }

  private cellOf(x: number, z: number): number {
    const i = Math.round((x - this.x0) / CELL);
    const j = Math.round((z - this.z0) / CELL);
    if (i < 0 || j < 0 || i >= this.nx || j >= this.nz) return -1;
    return j * this.nx + i;
  }

  private ensureField(tx: number, tz: number): void {
    const key = (Math.round(tx / CELL) + 10000) * 100000 + (Math.round(tz / CELL) + 10000);
    if (key === this.distKey) return;
    this.distKey = key;
    const { nx, nz, free, dist, queue } = this;
    dist.fill(-1);
    let head = 0;
    let tail = 0;
    const ci = Math.round((tx - this.x0) / CELL);
    const cj = Math.round((tz - this.z0) / CELL);
    // Seed the free cells around the target; a target inside a big solid (the Hearth) seeds its rim instead.
    for (const seedR of [SEED_R, 2.6, 4.0]) {
      const k = Math.ceil(seedR / CELL);
      for (let j = cj - k; j <= cj + k; j++) {
        for (let i = ci - k; i <= ci + k; i++) {
          if (i < 0 || j < 0 || i >= nx || j >= nz) continue;
          const c = j * nx + i;
          if (!free[c] || dist[c] === 0) continue;
          const dx = (i - ci) * CELL;
          const dz = (j - cj) * CELL;
          if (dx * dx + dz * dz > seedR * seedR) continue;
          dist[c] = 0;
          queue[tail++] = c;
        }
      }
      if (tail > 0) break;
    }
    while (head < tail) {
      const c = queue[head++];
      const i = c % nx;
      const j = (c - i) / nx;
      const d = dist[c] + 1;
      if (i > 0 && free[c - 1] && dist[c - 1] < 0) (dist[c - 1] = d), (queue[tail++] = c - 1);
      if (i < nx - 1 && free[c + 1] && dist[c + 1] < 0) (dist[c + 1] = d), (queue[tail++] = c + 1);
      if (j > 0 && free[c - nx] && dist[c - nx] < 0) (dist[c - nx] = d), (queue[tail++] = c - nx);
      if (j < nz - 1 && free[c + nx] && dist[c + nx] < 0) (dist[c + nx] = d), (queue[tail++] = c + nx);
    }
  }

  private clear(ax: number, az: number, bx: number, bz: number): boolean {
    const n = Math.ceil(Math.hypot(bx - ax, bz - az) / (CELL * 0.5));
    for (let s = 1; s <= n; s++) {
      const x = ax + ((bx - ax) * s) / n;
      const z = az + ((bz - az) * s) / n;
      const c = this.cellOf(x, z);
      if (c < 0 || !this.free[c]) return false;
    }
    return true;
  }

  private memoFrom = -1;
  private memoTo = -1;
  private memo: { x: number; z: number } | null = null;

  /** Next waypoint from (fx,fz) towards (tx,tz), or null if the grid can't help (caller falls back). */
  next(fx: number, fz: number, tx: number, tz: number): { x: number; z: number } | null {
    if (this.nx === 0) return null;
    // Same player cell (quantised finer than the grid) and same target: same answer.
    const from = Math.round(fx * 8) * 100003 + Math.round(fz * 8);
    const to = Math.round(tx * 8) * 100003 + Math.round(tz * 8);
    if (from === this.memoFrom && to === this.memoTo) return this.memo;
    this.memoFrom = from;
    this.memoTo = to;
    this.memo = this.nextRaw(fx, fz, tx, tz);
    return this.memo;
  }

  private nextRaw(fx: number, fz: number, tx: number, tz: number): { x: number; z: number } | null {
    if (Math.hypot(tx - fx, tz - fz) <= SEED_R + 0.3) return null;
    this.ensureField(tx, tz);
    const { nx, dist } = this;
    // Start from the player's cell (or the best free neighbour if pressed against a solid).
    let c = this.cellOf(fx, fz);
    if (c < 0) return null;
    if (dist[c] < 0) {
      // Pressed against a solid (the player's own cell is blocked): step to the nearest routable cell, never the
      // one with the lowest distance, which can lie on the far side of a thin wall the player cannot cross.
      const ci = c % nx;
      let best = -1;
      let bd = Infinity;
      for (let dj = -2; dj <= 2; dj++) {
        for (let di = -2; di <= 2; di++) {
          if (ci + di < 0 || ci + di >= nx) continue;
          const cc = c + dj * nx + di;
          if (cc < 0 || cc >= dist.length || dist[cc] < 0) continue;
          const e = Math.hypot(this.x0 + (cc % nx) * CELL - fx, this.z0 + Math.floor(cc / nx) * CELL - fz) + dist[cc] * 1e-4;
          if (e < bd) {
            bd = e;
            best = cc;
          }
        }
      }
      if (best < 0) return null;
      c = best;
    }
    if (dist[c] === 0) return null;
    // Follow the gradient; keep the farthest cell still in clear line of sight.
    let wp = c;
    let first = -1;
    let cur = c;
    for (let step = 0; step < 40 && dist[cur] > 0; step++) {
      const i = cur % nx;
      let nb = -1;
      for (const o of [-1, 1, -nx, nx]) {
        const cc = cur + o;
        if (cc < 0 || cc >= dist.length) continue;
        if ((o === -1 && i === 0) || (o === 1 && i === nx - 1)) continue;
        if (dist[cc] >= 0 && dist[cc] < dist[cur]) {
          nb = cc;
          break;
        }
      }
      if (nb < 0) break;
      cur = nb;
      if (first < 0) first = cur;
      const px = this.x0 + (cur % nx) * CELL;
      const pz = this.z0 + Math.floor(cur / nx) * CELL;
      if (this.clear(fx, fz, px, pz)) wp = cur;
      else if (step > 3) break;
    }
    if (dist[cur] === 0 && wp === cur && this.clear(fx, fz, tx, tz)) return { x: tx, z: tz };
    if (wp === c && first >= 0) wp = first;
    return { x: this.x0 + (wp % nx) * CELL, z: this.z0 + Math.floor(wp / nx) * CELL };
  }
}
