// Measures every model's walking-height footprint for src/data/footprint.ts (skipped unless MEASURE=1):
//   MEASURE=1 npx vitest run tests/measure-footprints.test.ts      (MODELS=a,b to pick models; 'hearth:3' = level)
// Each visible mesh triangle (instances included) is clipped to 0.15 <= y <= 1.2 m; the clipped polygons'
// x/z extents are printed in the model's own frame (scale 1, rotation 0), plus left/right halves.
import { it } from 'vitest';
import * as THREE from 'three';
import { createProp } from '../src/view/models';

const env = ((globalThis as any).process?.env ?? {}) as Record<string, string | undefined>;
const MODELS = (env.MODELS ?? 'tent,foundBoard,windGap,greatKitchen,cabin,forge,shaftPile,sled,smokehouse,sawmill,noticeBoard,monument,caravan,kettle,counter,fishCrate,woodPile,hearth,beacon,barrel,crate,snowman,brazier,trailBrazier,capstan,mineLift,statue,iceSculpture,bench,pineSnowy,pine,rock,snowyBoulderCluster,stump,fallenLog,watchTower,well,campfireRing,iceShards,oreVein,iceHole,buriedCrate,tent,storageTable,marketStall,lantern,festivalLamp,signpost').split(',');

it.skipIf(!env.MEASURE)('measure model footprints', () => {
  const w = (s: string) => (globalThis as any).process.stdout.write(s + '\n');
  for (const m of MODELS) {
    let o: THREE.Object3D;
    try {
      const [nm, lv] = m.split(':');
      o = createProp(nm, { seed: 1, level: lv ? Number(lv) : nm === 'beacon' ? 4 : nm === 'hearth' ? 5 : undefined });
    } catch (e) {
      w(`M ${m} ERR`);
      continue;
    }
    o.updateMatrixWorld(true);
    let b = [1e9, -1e9, 1e9, -1e9];
    let n = 0;
    let rmax = 0;
    let L = [1e9, -1e9, 1e9, -1e9];
    let Rr = [1e9, -1e9, 1e9, -1e9];
    const A = new THREE.Vector3();
    const B = new THREE.Vector3();
    const C = new THREE.Vector3();
    o.traverse((c) => {
      const mesh = c as THREE.Mesh;
      if (!mesh.isMesh || !mesh.visible) return;
      const g = mesh.geometry as THREE.BufferGeometry;
      const p = g.attributes.position;
      const idx = g.index;
      const tri = idx ? idx.count / 3 : p.count / 3;
      // Instanced meshes: use each instance matrix.
      const im = (mesh as unknown as THREE.InstancedMesh).isInstancedMesh ? (mesh as unknown as THREE.InstancedMesh) : null;
      const count = im ? im.count : 1;
      const M = new THREE.Matrix4();
      for (let k = 0; k < count; k++) {
        if (im) {
          im.getMatrixAt(k, M);
          M.premultiply(mesh.matrixWorld);
        } else M.copy(mesh.matrixWorld);
        for (let t = 0; t < tri; t++) {
          const i0 = idx ? idx.getX(t * 3) : t * 3;
          const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
          const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
          A.fromBufferAttribute(p, i0).applyMatrix4(M);
          B.fromBufferAttribute(p, i1).applyMatrix4(M);
          C.fromBufferAttribute(p, i2).applyMatrix4(M);
          const y0 = Math.min(A.y, B.y, C.y);
          const y1 = Math.max(A.y, B.y, C.y);
          if (y1 < 0.15 || y0 > 1.2) continue;
          // Clip the triangle to the walking-height slab and take the clipped polygon's xz extent.
          let poly = [A.clone(), B.clone(), C.clone()];
          for (const [lim, keepAbove] of [[0.15, true], [1.2, false]] as const) {
            const out: THREE.Vector3[] = [];
            for (let q = 0; q < poly.length; q++) {
              const P = poly[q];
              const Q = poly[(q + 1) % poly.length];
              const pin = keepAbove ? P.y >= lim : P.y <= lim;
              const qin = keepAbove ? Q.y >= lim : Q.y <= lim;
              if (pin) out.push(P);
              if (pin !== qin) {
                const k = (lim - P.y) / (Q.y - P.y);
                out.push(new THREE.Vector3(P.x + (Q.x - P.x) * k, lim, P.z + (Q.z - P.z) * k));
              }
            }
            poly = out;
            if (!poly.length) break;
          }
          for (const V of poly) {
            b = [Math.min(b[0], V.x), Math.max(b[1], V.x), Math.min(b[2], V.z), Math.max(b[3], V.z)];
            rmax = Math.max(rmax, Math.hypot(V.x, V.z));
            const H = V.x < 0 ? L : Rr;
            H[0] = Math.min(H[0], V.x); H[1] = Math.max(H[1], V.x); H[2] = Math.min(H[2], V.z); H[3] = Math.max(H[3], V.z);
          }
          if (poly.length) n++;
        }
      }
    });
    w(`M ${m} x ${b[0].toFixed(2)}..${b[1].toFixed(2)} z ${b[2].toFixed(2)}..${b[3].toFixed(2)} r ${rmax.toFixed(2)} tris ${n} | L ${L.map((v) => v.toFixed(2)).join(',')} R ${Rr.map((v) => v.toFixed(2)).join(',')}`);
  }
});
