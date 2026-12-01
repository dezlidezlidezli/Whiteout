// Collision debug overlay (?debug=collision, or the button in the debug overlay): draws every sim
// solid (circles + boxes, including wall/edge/frost-wall solids) in red, and the outline of the nav map's region
// reachable from the player (walls are the only blockers) in green.

import * as THREE from 'three';
import type { Sim } from '../sim';

export class CollisionDebug {
  private lines: THREE.LineSegments;
  private rects: THREE.LineSegments;
  private t = 1;

  constructor(parent: THREE.Object3D) {
    const mk = (color: number) => {
      const l = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color, depthTest: false, transparent: true, opacity: 0.9 }));
      l.renderOrder = 80;
      l.frustumCulled = false;
      parent.add(l);
      return l;
    };
    this.lines = mk(0xff3355);
    this.rects = mk(0x44ff88);
  }

  update(sim: Sim, dt: number): void {
    this.t += dt;
    if (this.t < 0.5) return;
    this.t = 0;
    const seg: number[] = [];
    const y = 0.25;
    for (const s of sim.allSolids()) {
      if (s.kind === 'circle') {
        for (let i = 0; i < 16; i++) {
          const a0 = (i / 16) * Math.PI * 2;
          const a1 = ((i + 1) / 16) * Math.PI * 2;
          seg.push(s.x + Math.cos(a0) * s.r, y, s.z + Math.sin(a0) * s.r, s.x + Math.cos(a1) * s.r, y, s.z + Math.sin(a1) * s.r);
        }
      } else {
        const x0 = s.x - s.hw, x1 = s.x + s.hw, z0 = s.z - s.hd, z1 = s.z + s.hd;
        seg.push(x0, y, z0, x1, y, z0, x1, y, z0, x1, y, z1, x1, y, z1, x0, y, z1, x0, y, z1, x0, y, z0);
      }
    }
    this.lines.geometry.dispose();
    this.lines.geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(seg, 3));
    // Outline of the reachable region: edges between reachable and unreachable 0.5 m cells.
    const rs: number[] = [];
    const ry = 0.12;
    const p = sim.state.player;
    const reach = sim.navGrid().reach(p.x, p.z);
    const C = 0.5;
    const x0 = Math.floor((p.x - 40) / C) * C;
    const z0 = Math.floor((p.z - 40) / C) * C;
    for (let i = 0; i < 160; i++) {
      for (let j = 0; j < 160; j++) {
        const x = x0 + i * C;
        const z = z0 + j * C;
        const r = reach.at(x, z);
        if (r !== reach.at(x + C, z)) rs.push(x + C / 2, ry, z - C / 2, x + C / 2, ry, z + C / 2);
        if (r !== reach.at(x, z + C)) rs.push(x - C / 2, ry, z + C / 2, x + C / 2, ry, z + C / 2);
      }
    }
    this.rects.geometry.dispose();
    this.rects.geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(rs, 3));
  }

  dispose(): void {
    this.lines.removeFromParent();
    this.rects.removeFromParent();
  }
}
