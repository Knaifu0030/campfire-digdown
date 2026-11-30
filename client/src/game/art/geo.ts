import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { hash3, hashByte } from './rng';

/**
 * Geometry kit for the low-poly look. Every finished piece is non-indexed
 * (flat facets) and carries the same attributes so pieces can be merged:
 *   position, normal, color (vertex colour: baked shade/highlight),
 *   aRim (0..1, how much the cold rim colour replaces the base on this facet),
 *   aGlow (0..1, how much this facet is self-lit).
 */

export interface PieceOpts {
  /** Base colour (sRGB hex or Color). Default white. */
  color?: THREE.ColorRepresentation;
  /** Brightness on up-facing facets (rule 3: highlight = 1.25). */
  hi?: number;
  /** Brightness on down-facing facets (rule 3: shade = 0.7). */
  lo?: number;
  /** Random per-facet brightness wobble (+-). */
  facet?: number;
  /** Rim weight for up-facing / edge facets. */
  rim?: number;
  /** Constant glow weight. */
  glow?: number;
  /** Extra darkening of facets facing away from the camera (+z). */
  backShade?: number;
  seed?: number;
}

const _c = new THREE.Color();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _n = new THREE.Vector3();

/** Deterministic position-keyed jitter so duplicated vertices move together. */
export function jitter(geo: THREE.BufferGeometry, amp: THREE.Vector3 | number, seed: number): THREE.BufferGeometry {
  const ax = typeof amp === 'number' ? amp : amp.x;
  const ay = typeof amp === 'number' ? amp : amp.y;
  const az = typeof amp === 'number' ? amp : amp.z;
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const h = hash3(Math.round(x * 997), Math.round(y * 991) + seed * 7919, Math.round(z * 983));
    pos.setXYZ(i, x + (hashByte(h, 0) - 0.5) * 2 * ax, y + (hashByte(h, 1) - 0.5) * 2 * ay, z + (hashByte(h, 2) - 0.5) * 2 * az);
  }
  pos.needsUpdate = true;
  return geo;
}

/** Pull cube corners/edges in towards a sphere: a bevelled clod. r in 0..1. */
export function roundify(geo: THREE.BufferGeometry, r: number): THREE.BufferGeometry {
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i) * 2;
    const y = pos.getY(i) * 2;
    const z = pos.getZ(i) * 2;
    const l2 = Math.hypot(x, y, z) || 1;
    const li = Math.max(Math.abs(x), Math.abs(y), Math.abs(z));
    const k = li / l2;
    pos.setXYZ(i, (x + (x * k - x) * r) / 2, (y + (y * k - y) * r) / 2, (z + (z * k - z) * r) / 2);
  }
  return geo;
}

/** Box with beveled corners (unit cube scaled to w,h,d), 3x3 verts per edge. */
export function bevelBox(w: number, h: number, d: number, round: number, seg = 2): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(1, 1, 1, seg, seg, seg);
  roundify(g, round);
  g.scale(w, h, d);
  return g;
}

/** Make a geometry facet-shaded and attribute-complete. */
export function finish(src: THREE.BufferGeometry, o: PieceOpts = {}): THREE.BufferGeometry {
  const g = src.index ? src.toNonIndexed() : src.clone();
  for (const k of Object.keys(g.attributes)) if (k !== 'position') g.deleteAttribute(k);
  g.computeVertexNormals();
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  const nrm = g.getAttribute('normal') as THREE.BufferAttribute;
  const n = pos.count;
  const color = new Float32Array(n * 3);
  const rim = new Float32Array(n);
  const glow = new Float32Array(n);
  _c.set(o.color ?? '#ffffff');
  const hi = o.hi ?? 1.25;
  const lo = o.lo ?? 0.7;
  const seed = o.seed ?? 1;
  for (let i = 0; i < n; i += 3) {
    _a.set(nrm.getX(i), nrm.getY(i), nrm.getZ(i));
    const ny = _a.y;
    let b = ny >= 0 ? 1 + (hi - 1) * ny : 1 + (1 - lo) * ny;
    if (o.backShade) b *= 1 - o.backShade * Math.max(0, -_a.z);
    if (o.facet) {
      const h = hash3(Math.round(_a.x * 100), Math.round(_a.y * 100) + seed, Math.round(_a.z * 100) + i);
      b *= 1 + (hashByte(h, 0) - 0.5) * 2 * o.facet;
    }
    const rr = o.rim ? o.rim * Math.max(0, Math.min(1, ny * 1.1 + Math.abs(_a.x) * 0.25 - 0.1)) : 0;
    for (let j = 0; j < 3; j++) {
      color[(i + j) * 3] = _c.r * b;
      color[(i + j) * 3 + 1] = _c.g * b;
      color[(i + j) * 3 + 2] = _c.b * b;
      rim[i + j] = rr;
      glow[i + j] = o.glow ?? 0;
    }
  }
  g.setAttribute('color', new THREE.BufferAttribute(color, 3));
  g.setAttribute('aRim', new THREE.BufferAttribute(rim, 1));
  g.setAttribute('aGlow', new THREE.BufferAttribute(glow, 1));
  return g;
}

/** Flip triangles that face inward (for origin-centred convex shapes like lathes). */
export function fixWinding(g: THREE.BufferGeometry, cx = 0, cy = 0, cz = 0): THREE.BufferGeometry {
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i += 3) {
    _a.fromBufferAttribute(pos, i);
    _b.fromBufferAttribute(pos, i + 1);
    _n.fromBufferAttribute(pos, i + 2);
    const mx = (_a.x + _b.x + _n.x) / 3 - cx;
    const my = (_a.y + _b.y + _n.y) / 3 - cy;
    const mz = (_a.z + _b.z + _n.z) / 3 - cz;
    const e1x = _b.x - _a.x, e1y = _b.y - _a.y, e1z = _b.z - _a.z;
    const e2x = _n.x - _a.x, e2y = _n.y - _a.y, e2z = _n.z - _a.z;
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    if (nx * mx + ny * my + nz * mz < 0) {
      pos.setXYZ(i + 1, _n.x, _n.y, _n.z);
      pos.setXYZ(i + 2, _b.x, _b.y, _b.z);
    }
  }
  pos.needsUpdate = true;
  return g;
}

export function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const m = mergeGeometries(parts, false);
  if (!m) throw new Error('merge failed');
  parts.forEach((p) => p.dispose());
  return m;
}

export function triCount(g: THREE.BufferGeometry): number {
  return g.index ? g.index.count / 3 : (g.getAttribute('position') as THREE.BufferAttribute).count / 3;
}

/** Translate/rotate/scale a piece in place and return it. */
export function place(
  g: THREE.BufferGeometry,
  x = 0, y = 0, z = 0,
  rx = 0, ry = 0, rz = 0,
  sx = 1, sy = sx, sz = sx,
): THREE.BufferGeometry {
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)),
    new THREE.Vector3(sx, sy, sz),
  );
  g.applyMatrix4(m);
  return g;
}

/** Mirror a finished (non-indexed) piece across x=0, keeping winding outward. */
export function mirrorX(src: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = src.clone();
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) pos.setX(i, -pos.getX(i));
  const nrm = g.getAttribute('normal') as THREE.BufferAttribute;
  for (let i = 0; i < nrm.count; i++) nrm.setX(i, -nrm.getX(i));
  for (const name of Object.keys(g.attributes)) {
    const a = g.getAttribute(name) as THREE.BufferAttribute;
    const sz = a.itemSize;
    for (let i = 0; i < a.count; i += 3) {
      for (let c = 0; c < sz; c++) {
        const t = a.array[(i + 1) * sz + c];
        a.array[(i + 1) * sz + c] = a.array[(i + 2) * sz + c];
        a.array[(i + 2) * sz + c] = t;
      }
    }
    a.needsUpdate = true;
  }
  return g;
}
