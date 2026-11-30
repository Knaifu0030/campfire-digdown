/**
 * Tiny procedural mesh builder for the chunky low-poly tools and props.
 * Everything is non-indexed, flat shaded, with baked per-face vertex colour:
 * each face colour is `base * shade(normal)` which gives the palette's
 * "shade / base / highlight" value ramp without textures.
 */
import * as THREE from 'three';

export type V3 = [number, number, number];
export type ColorIn = THREE.Color | string | number;

const LIGHT = new THREE.Vector3(-0.45, 0.6, 0.65).normalize();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _n = new THREE.Vector3();
const _c = new THREE.Color();

export function toColor(c: ColorIn): THREE.Color {
  return c instanceof THREE.Color ? c : new THREE.Color(c as string);
}

export class MeshBuilder {
  pos: number[] = [];
  col: number[] = [];
  /** Bake-light strength: 0 = flat colour, 1 = default ramp. */
  constructor(public lightAmount = 1) {}

  get triangles(): number {
    return this.pos.length / 9;
  }

  /** Add a triangle, flipping its winding so the normal faces away from `outFrom`. */
  tri(a: V3, b: V3, c: V3, color: ColorIn, outFrom: V3 | null, boost = 1): this {
    _a.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    _b.set(c[0] - a[0], c[1] - a[1], c[2] - a[2]);
    _n.crossVectors(_a, _b);
    if (_n.lengthSq() < 1e-12) return this;
    _n.normalize();
    if (outFrom) {
      const cx = (a[0] + b[0] + c[0]) / 3 - outFrom[0];
      const cy = (a[1] + b[1] + c[1]) / 3 - outFrom[1];
      const cz = (a[2] + b[2] + c[2]) / 3 - outFrom[2];
      if (_n.x * cx + _n.y * cy + _n.z * cz < 0) {
        const t = b;
        b = c;
        c = t;
        _n.negate();
      }
    }
    const f = 1 + (0.72 + 0.46 * (0.5 + 0.5 * _n.dot(LIGHT)) - 1) * this.lightAmount;
    _c.copy(toColor(color)).multiplyScalar(f * boost);
    this.pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    for (let i = 0; i < 3; i++) this.col.push(_c.r, _c.g, _c.b);
    return this;
  }

  quad(a: V3, b: V3, c: V3, d: V3, color: ColorIn, outFrom: V3 | null, boost = 1): this {
    this.tri(a, b, c, color, outFrom, boost);
    return this.tri(a, c, d, color, outFrom, boost);
  }

  /** Axis-aligned box, optionally rotated about Z (radians) around its centre. */
  box(cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, color: ColorIn, rotZ = 0, rotX = 0): this {
    const hx = sx / 2, hy = sy / 2, hz = sz / 2;
    const cs = Math.cos(rotZ), sn = Math.sin(rotZ);
    const cX = Math.cos(rotX), sX = Math.sin(rotX);
    const p = (x: number, y: number, z: number): V3 => {
      const y1 = y * cX - z * sX;
      const z1 = y * sX + z * cX;
      return [cx + x * cs - y1 * sn, cy + x * sn + y1 * cs, cz + z1];
    };
    const c: V3 = [cx, cy, cz];
    const v = [
      p(-hx, -hy, -hz), p(hx, -hy, -hz), p(hx, hy, -hz), p(-hx, hy, -hz),
      p(-hx, -hy, hz), p(hx, -hy, hz), p(hx, hy, hz), p(-hx, hy, hz),
    ];
    const faces = [[0, 1, 2, 3], [4, 5, 6, 7], [0, 1, 5, 4], [3, 2, 6, 7], [0, 3, 7, 4], [1, 2, 6, 5]];
    for (const f of faces) this.quad(v[f[0]], v[f[1]], v[f[2]], v[f[3]], color, c);
    return this;
  }

  /**
   * Loft closed rings (all with the same point count) into a solid. `colorOf`
   * picks a colour per (segment, band). Caps close the first/last ring.
   */
  loft(
    rings: V3[][],
    colorOf: (seg: number, band: number) => ColorIn,
    capStart: ColorIn | null = null,
    capEnd: ColorIn | null = null,
  ): this {
    const n = rings[0].length;
    const centers = rings.map((r) => {
      const c: V3 = [0, 0, 0];
      for (const p of r) {
        c[0] += p[0] / n;
        c[1] += p[1] / n;
        c[2] += p[2] / n;
      }
      return c;
    });
    for (let i = 0; i < rings.length - 1; i++) {
      const c: V3 = [
        (centers[i][0] + centers[i + 1][0]) / 2,
        (centers[i][1] + centers[i + 1][1]) / 2,
        (centers[i][2] + centers[i + 1][2]) / 2,
      ];
      for (let j = 0; j < n; j++) {
        const j2 = (j + 1) % n;
        this.quad(rings[i][j], rings[i][j2], rings[i + 1][j2], rings[i + 1][j], colorOf(j, i), c);
      }
    }
    const cap = (ring: V3[], center: V3, color: ColorIn, away: V3) => {
      for (let j = 0; j < n; j++) this.tri(center, ring[j], ring[(j + 1) % n], color, away);
    };
    const last = rings.length - 1;
    if (capStart !== null) {
      const away: V3 = [centers[0][0] * 2 - centers[1][0], centers[0][1] * 2 - centers[1][1], centers[0][2] * 2 - centers[1][2]];
      // outFrom must be "behind" the cap so the normal faces outward.
      cap(rings[0], centers[0], capStart, [centers[1][0], centers[1][1], centers[1][2]]);
      void away;
    }
    if (capEnd !== null) {
      cap(rings[last], centers[last], capEnd, [centers[last - 1][0], centers[last - 1][1], centers[last - 1][2]]);
    }
    return this;
  }

  /** Round (n-sided) tapered cylinder along Y: top at cy+h/2. */
  cyl(cx: number, cy: number, cz: number, rTop: number, rBot: number, h: number, segs: number, color: ColorIn, colorAlt?: ColorIn, caps = true): this {
    const ring = (r: number, y: number): V3[] => {
      const out: V3[] = [];
      for (let i = 0; i < segs; i++) {
        const a = (i / segs) * Math.PI * 2 + Math.PI / segs;
        out.push([cx + Math.cos(a) * r, y, cz + Math.sin(a) * r]);
      }
      return out;
    };
    return this.loft(
      [ring(rTop, cy + h / 2), ring(rBot, cy - h / 2)],
      (s) => (colorAlt && s % 2 ? colorAlt : color),
      caps && rTop > 0 ? color : null,
      caps && rBot > 0 ? color : null,
    );
  }

  /** Cone/point: apex at (cx, cyApex, cz), base ring at cyBase. */
  cone(cx: number, cyBase: number, cyApex: number, cz: number, r: number, segs: number, color: ColorIn, colorAlt?: ColorIn): this {
    const base: V3[] = [];
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      base.push([cx + Math.cos(a) * r, cyBase, cz + Math.sin(a) * r]);
    }
    const apex: V3 = [cx, cyApex, cz];
    const mid: V3 = [cx, (cyBase + cyApex) / 2, cz];
    for (let i = 0; i < segs; i++) {
      this.tri(base[i], base[(i + 1) % segs], apex, colorAlt && i % 2 ? colorAlt : color, mid);
      this.tri(base[i], base[(i + 1) % segs], [cx, cyBase, cz], color, apex);
    }
    return this;
  }

  /**
   * Bevelled plate from a star-shaped XY outline: raised inset plateau, bevel
   * ring and a thin wall, mirrored on the back. Gives a readable bevel highlight.
   */
  plate(
    outline: [number, number][],
    z: number,
    thick: number,
    inset: number,
    plateau: ColorIn,
    bevel: ColorIn,
    wall: ColorIn = bevel,
    bevelBoost = 1.12,
  ): this {
    const n = outline.length;
    let cx = 0, cy = 0;
    for (const p of outline) {
      cx += p[0] / n;
      cy += p[1] / n;
    }
    const c0: V3 = [cx, cy, z];
    const wallT = thick * 0.3;
    const mk = (p: [number, number], k: number, zz: number): V3 => [cx + (p[0] - cx) * k, cy + (p[1] - cy) * k, zz];
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const oF0 = mk(outline[i], 1, z + wallT), oF1 = mk(outline[j], 1, z + wallT);
      const oB0 = mk(outline[i], 1, z - wallT), oB1 = mk(outline[j], 1, z - wallT);
      const iF0 = mk(outline[i], 1 - inset, z + thick), iF1 = mk(outline[j], 1 - inset, z + thick);
      const iB0 = mk(outline[i], 1 - inset, z - thick), iB1 = mk(outline[j], 1 - inset, z - thick);
      this.quad(oF0, oF1, oB1, oB0, wall, c0);
      this.quad(oF0, oF1, iF1, iF0, bevel, c0, bevelBoost);
      this.quad(oB0, oB1, iB1, iB0, bevel, c0, bevelBoost);
      this.tri([cx, cy, z + thick], iF0, iF1, plateau, c0);
      this.tri([cx, cy, z - thick], iB0, iB1, plateau, c0);
    }
    return this;
  }

  /** Merge a three.js geometry (e.g. Icosahedron/Octahedron) with a transform and colour. */
  geo(g: THREE.BufferGeometry, m: THREE.Matrix4, color: ColorIn, boost = 1): this {
    const src = g.index ? g.toNonIndexed() : g;
    const p = src.getAttribute('position');
    const v = new THREE.Vector3();
    const center = new THREE.Vector3().setFromMatrixPosition(m);
    const tri: V3[] = [];
    for (let i = 0; i < p.count; i += 3) {
      tri.length = 0;
      for (let k = 0; k < 3; k++) {
        v.fromBufferAttribute(p, i + k).applyMatrix4(m);
        tri.push([v.x, v.y, v.z]);
      }
      this.tri(tri[0], tri[1], tri[2], color, [center.x, center.y, center.z], boost);
    }
    if (src !== g) src.dispose();
    return this;
  }

  blob(cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, color: ColorIn, detail = 0, rot = 0, boost = 1): this {
    const g = new THREE.IcosahedronGeometry(1, detail);
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(cx, cy, cz),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(rot * 0.7, rot, rot * 0.4)),
      new THREE.Vector3(sx, sy, sz),
    );
    this.geo(g, m, color, boost);
    g.dispose();
    return this;
  }

  gem(cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, color: ColorIn, rotZ = 0): this {
    const g = new THREE.OctahedronGeometry(1, 0);
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(cx, cy, cz),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, rotZ)),
      new THREE.Vector3(sx, sy, sz),
    );
    this.geo(g, m, color);
    g.dispose();
    return this;
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.computeVertexNormals(); // non-indexed => flat normals
    g.computeBoundingSphere();
    return g;
  }
}

/** Ring of `n` points on an ellipse in the XZ plane at height y (optionally twisted). */
export function ringXZ(n: number, rx: number, rz: number, y: number, cx = 0, cz = 0, rot = 0): V3[] {
  const out: V3[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + rot;
    out.push([cx + Math.cos(a) * rx, y, cz + Math.sin(a) * rz]);
  }
  return out;
}
