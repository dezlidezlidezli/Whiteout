// The world beyond the valley: a wide snowfield skirt past the ground plane, a ring of dark forest
// silhouettes and, behind it, snow-capped ridgelines. Everything is fogged, so in play it melts into the
// fog; from the wide cameras (title, reveal pans, finale fly-over) the sky meets mountains, not an edge.
// Three draw calls, ~6k triangles, built once.

import * as THREE from 'three';

function noise(a: number, seed: number): number {
  // Smooth periodic noise on the circle (sum of a few sines with seeded phases).
  let v = 0;
  let amp = 1;
  let tot = 0;
  for (let k = 0; k < 5; k++) {
    const f = [3, 5, 9, 14, 23][k];
    v += Math.sin(a * f + seed * (k + 1) * 1.7) * amp;
    tot += amp;
    amp *= 0.6;
  }
  return v / tot;
}

/** A closed band of triangles from y=base up to a jagged top, vertex-coloured bottom→top. */
function band(cx: number, cz: number, r: number, seg: number, base: number, top: (a: number, i: number) => number, bottom: THREE.Color, mid: THREE.Color, cap: THREE.Color, capFrom: number): THREE.BufferGeometry {
  const pos: number[] = [];
  const col: number[] = [];
  const c = new THREE.Color();
  const push = (a: number, y: number, h: number) => {
    pos.push(cx + Math.cos(a) * r, y, cz + Math.sin(a) * r);
    const t = Math.max(0, Math.min(1, (y - base) / Math.max(1, h - base)));
    if (y >= capFrom) c.copy(cap);
    else c.copy(bottom).lerp(mid, t);
    col.push(c.r, c.g, c.b);
  };
  for (let i = 0; i < seg; i++) {
    const a0 = (i / seg) * Math.PI * 2;
    const a1 = ((i + 1) / seg) * Math.PI * 2;
    const am = (a0 + a1) / 2;
    const h0 = top(a0, i);
    const h1 = top(a1, i + 1);
    const hm = top(am, i + 0.5);
    // Two quads per segment with a peak in the middle (faces inward: wound for viewing from the centre).
    for (const [aa, ab, ha, hb] of [[a0, am, h0, hm], [am, a1, hm, h1]] as const) {
      push(aa, base, ha); push(ab, base, hb); push(aa, ha, ha);
      push(ab, base, hb); push(ab, hb, hb); push(aa, ha, ha);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

export class Horizon {
  readonly root = new THREE.Group();

  constructor(parent: THREE.Object3D, bounds: { x0: number; x1: number; z0: number; z1: number }) {
    const cx = (bounds.x0 + bounds.x1) / 2;
    const cz = (bounds.z0 + bounds.z1) / 2;
    const reach = Math.hypot(bounds.x1 - bounds.x0, bounds.z1 - bounds.z0) / 2;
    this.root.name = 'horizon';
    // Snowfield skirt: from inside the ground plane's edge out to far beyond the fog.
    const skirt = new THREE.Mesh(
      new THREE.RingGeometry(reach * 0.75, reach * 6, 64, 1).rotateX(-Math.PI / 2),
      new THREE.MeshLambertMaterial({ color: 0xdde6f2 }),
    );
    skirt.position.set(cx, -0.06, cz);
    skirt.receiveShadow = false;
    skirt.renderOrder = -3;
    this.root.add(skirt);
    // Dark forest silhouettes (pine-top teeth) just beyond the valley's tree line.
    const fr = reach + 14;
    const forest = band(cx, cz, fr, 220, -1, (a, i) => 7 + (i % 1 === 0.5 ? 3.2 : 0) + noise(a, 3) * 2.2 + (Math.floor(i * 2) % 2 ? 2.4 : 0),
      new THREE.Color(0x1f3a40), new THREE.Color(0x2c5257), new THREE.Color(0xe8f0f6), 11.5);
    this.root.add(new THREE.Mesh(forest, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide })));
    // Snow-capped ridgelines behind, taller on the north (the Beacon's side).
    const rr = reach + 60;
    const ridge = band(cx, cz, rr, 140, -2, (a) => {
      const north = Math.max(0, -Math.sin(a)); // -z is north
      return 16 + north * 18 + noise(a, 11) * 9 + Math.abs(noise(a * 2, 5)) * 6;
    }, new THREE.Color(0x56687e), new THREE.Color(0x8193a8), new THREE.Color(0xf2f6fb), 24);
    this.root.add(new THREE.Mesh(ridge, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, flatShading: true })));
    parent.add(this.root);
  }
}
