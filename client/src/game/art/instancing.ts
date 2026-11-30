/**
 * Allocation-free instance writers for the particle-style InstancedMeshes (vfx pools, debris, trails,
 * speed lines). They write a translate * rotate * scale matrix straight into the instance buffer,
 * replacing the Vector3 / Euler / Quaternion / Matrix4 scratch-object round trip
 * (pos.set, euler.set, quat.setFromEuler, mat.compose, setMatrixAt). Same maths as three's
 * Matrix4.compose / makeRotationFromEuler('XYZ'), but all intermediates stay in locals, so the hot
 * loops store no doubles into object fields (no HeapNumber garbage) and make no per-instance calls.
 */

/** Rotation from XYZ Euler angles, column scales, translation -> 4x4 at a[o..o+15] (column-major). */
export function writeEulerTRS(
  a: Float32Array, o: number,
  px: number, py: number, pz: number,
  rx: number, ry: number, rz: number,
  sx: number, sy: number, sz: number,
): void {
  const ca = Math.cos(rx), sa = Math.sin(rx);
  const cb = Math.cos(ry), sb = Math.sin(ry);
  const cc = Math.cos(rz), sc = Math.sin(rz);
  const ae = ca * cc, af = ca * sc, be = sa * cc, bf = sa * sc;
  a[o] = cb * cc * sx;
  a[o + 1] = (af + be * sb) * sx;
  a[o + 2] = (bf - ae * sb) * sx;
  a[o + 3] = 0;
  a[o + 4] = -cb * sc * sy;
  a[o + 5] = (ae - bf * sb) * sy;
  a[o + 6] = (be + af * sb) * sy;
  a[o + 7] = 0;
  a[o + 8] = sb * sz;
  a[o + 9] = -sa * cb * sz;
  a[o + 10] = ca * cb * sz;
  a[o + 11] = 0;
  a[o + 12] = px;
  a[o + 13] = py;
  a[o + 14] = pz;
  a[o + 15] = 1;
}

/** Rotation from a unit quaternion (x, y, z, w), column scales, translation -> 4x4 at a[o..o+15]. */
export function writeQuatTRS(
  a: Float32Array, o: number,
  px: number, py: number, pz: number,
  x: number, y: number, z: number, w: number,
  sx: number, sy: number, sz: number,
): void {
  const x2 = x + x, y2 = y + y, z2 = z + z;
  const xx = x * x2, xy = x * y2, xz = x * z2;
  const yy = y * y2, yz = y * z2, zz = z * z2;
  const wx = w * x2, wy = w * y2, wz = w * z2;
  a[o] = (1 - (yy + zz)) * sx;
  a[o + 1] = (xy + wz) * sx;
  a[o + 2] = (xz - wy) * sx;
  a[o + 3] = 0;
  a[o + 4] = (xy - wz) * sy;
  a[o + 5] = (1 - (xx + zz)) * sy;
  a[o + 6] = (yz + wx) * sy;
  a[o + 7] = 0;
  a[o + 8] = (xz + wy) * sz;
  a[o + 9] = (yz - wx) * sz;
  a[o + 10] = (1 - (xx + yy)) * sz;
  a[o + 11] = 0;
  a[o + 12] = px;
  a[o + 13] = py;
  a[o + 14] = pz;
  a[o + 15] = 1;
}

/**
 * Marks the first `count` instances of an attribute for upload (only that range is sent to the GPU,
 * not the whole pool capacity). Pass count 0 to skip the upload entirely.
 */
export function uploadRange(attr: { clearUpdateRanges(): void; addUpdateRange(start: number, count: number): void; needsUpdate: boolean; itemSize: number }, count: number): void {
  if (count <= 0) return;
  attr.clearUpdateRanges();
  attr.addUpdateRange(0, count * attr.itemSize);
  attr.needsUpdate = true;
}
