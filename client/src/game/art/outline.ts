import * as THREE from 'three';

/**
 * Inverted-hull outline geometry: a copy of `src` (positions only) pushed out
 * along smoothed vertex normals (vertices sharing a position share one normal,
 * so flat-shaded, non-indexed meshes do not crack). Render it with a dark
 * BackSide material next to the original.
 */
export function makeHullGeometry(src: THREE.BufferGeometry, thickness: number): THREE.BufferGeometry {
  const g = src.index ? src.toNonIndexed() : src.clone();
  for (const k of Object.keys(g.attributes)) if (k !== 'position') g.deleteAttribute(k);
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  const n = pos.count;
  const acc = new Map<string, [number, number, number]>();
  const key = (i: number) => `${Math.round(pos.getX(i) * 2000)},${Math.round(pos.getY(i) * 2000)},${Math.round(pos.getZ(i) * 2000)}`;
  for (let i = 0; i + 2 < n; i += 3) {
    const ax = pos.getX(i), ay = pos.getY(i), az = pos.getZ(i);
    const e1x = pos.getX(i + 1) - ax, e1y = pos.getY(i + 1) - ay, e1z = pos.getZ(i + 1) - az;
    const e2x = pos.getX(i + 2) - ax, e2y = pos.getY(i + 2) - ay, e2z = pos.getZ(i + 2) - az;
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    for (let j = 0; j < 3; j++) {
      const k = key(i + j);
      const a = acc.get(k);
      if (a) { a[0] += nx; a[1] += ny; a[2] += nz; } else acc.set(k, [nx, ny, nz]);
    }
  }
  for (let i = 0; i < n; i++) {
    const a = acc.get(key(i))!;
    const l = Math.hypot(a[0], a[1], a[2]) || 1;
    pos.setXYZ(i, pos.getX(i) + (a[0] / l) * thickness, pos.getY(i) + (a[1] / l) * thickness, pos.getZ(i) + (a[2] / l) * thickness);
  }
  pos.needsUpdate = true;
  return g;
}
