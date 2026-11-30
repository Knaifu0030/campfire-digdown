import * as THREE from 'three';
import { OBJECT } from './palette';
import { finish, fixWinding, jitter, merge, mirrorX, place } from './geo';
import { makeRng } from './rng';
import { makeArtMaterial, type ArtMaterial } from './materials';

/**
 * Wall rock pieces and decorative props. Wall pieces are authored for the LEFT
 * wall with the inner (shaft-facing) face at local x = +w/2; the right wall uses
 * the same pieces rotated pi about Y. Vertices are never allowed to move past
 * the inner face, so nothing leans into the playable lanes.
 */

export const WALL_INNER = {
  w: 3.6,
  h: 2.6,
  d: 2.6,
  /** Local z of piece centre; front face lands around z = 0.35..0.75. */
  zc: -0.65,
};
export const WALL_OUTER = { w: 5.2, h: 3.4, d: 3.2, zc: -2.6 };

function rockPiece(w: number, h: number, d: number, variant: number, amp: number): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d, 3, 3, 2);
  jitter(g, new THREE.Vector3(amp * 0.6, amp * 0.5, amp * 0.5), 300 + variant * 11);
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    // inner face stays put or recedes; front face only recedes
    if (pos.getX(i) > w / 2) pos.setX(i, w / 2);
    if (pos.getZ(i) > d / 2) pos.setZ(i, d / 2);
  }
  // ledges: shove a few front-face vertices back for a stepped, irregular front
  const rnd = makeRng(55 + variant);
  for (let i = 0; i < pos.count; i++) {
    if (pos.getZ(i) > d / 2 - 0.01 && rnd() < 0.25) pos.setZ(i, pos.getZ(i) - 0.15 - rnd() * 0.25);
  }
  return finish(g, { hi: 1.3, lo: 0.6, facet: 0.1, backShade: 0.2, seed: variant });
}

export interface WallModels {
  /** [side][variant]: side 0 = left wall, 1 = right wall (mirrored). */
  inner: THREE.BufferGeometry[][];
  outer: THREE.BufferGeometry[][];
  material: ArtMaterial;
}

export function buildWallModels(): WallModels {
  const inL = [0, 1, 2, 3].map((v) => rockPiece(WALL_INNER.w, WALL_INNER.h, WALL_INNER.d, v, 0.34));
  const outL = [0, 1].map((v) => rockPiece(WALL_OUTER.w, WALL_OUTER.h, WALL_OUTER.d, 10 + v, 0.5));
  return {
    inner: [inL, inL.map(mirrorX)],
    outer: [outL, outL.map(mirrorX)],
    material: makeArtMaterial({ roughness: 0.95, metalness: 0 }),
  };
}

// ------------------------------------------------------------------ props
export type PropKind = 'root' | 'pebble' | 'moss' | 'spike' | 'vent' | 'crystal';

export interface PropModel {
  geo: THREE.BufferGeometry;
  material: ArtMaterial | THREE.MeshBasicMaterial;
}

function root(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  let y = 0;
  let ang = 0;
  for (let i = 0; i < 4; i++) {
    const r0 = 0.07 * (1 - i * 0.22);
    const r1 = 0.07 * (1 - (i + 1) * 0.22);
    const seg = new THREE.CylinderGeometry(r1, r0, 0.3, 5, 1);
    // hangs downward (-y) in z-curved arc: pivot each segment
    seg.translate(0, -0.15, 0);
    place(seg, Math.sin(ang) * 0.12 * i, y, Math.cos(ang) * 0.05 * i, 0.25 * i, 0, 0.18 * (i % 2 ? 1 : -1));
    y -= 0.28;
    ang += 0.7;
    parts.push(finish(seg, { color: OBJECT.shovelWood, hi: 1.25, lo: 0.7, facet: 0.1 }));
  }
  return merge(parts);
}

function pebble(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const spec: [number, number, number, number][] = [[0, 0, 0.14, 0.7], [0.18, -0.03, 0.09, 0.8], [-0.13, 0.05, 0.08, 0.9]];
  spec.forEach(([x, y, r, sq], i) => {
    const p = new THREE.IcosahedronGeometry(r, 0);
    place(p, x, y, 0.02, i, i * 2, 0, 1, 1, sq);
    parts.push(finish(p, { hi: 1.3, lo: 0.7, facet: 0.1, seed: i }));
  });
  return merge(parts);
}

function moss(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const n = 5;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const c = new THREE.ConeGeometry(0.07, 0.3 + (i % 2) * 0.1, 4, 1);
    place(c, Math.cos(a) * 0.1, 0.12, Math.sin(a) * 0.07 + 0.08, Math.sin(a) * 0.5, 0, -Math.cos(a) * 0.5);
    parts.push(finish(c, { hi: 1.35, lo: 0.8, facet: 0.1, seed: i }));
  }
  return merge(parts);
}

function spike(): THREE.BufferGeometry {
  const c = new THREE.ConeGeometry(0.16, 0.85, 5, 1);
  c.translate(0, 0.42, 0);
  const c2 = new THREE.ConeGeometry(0.09, 0.5, 4, 1);
  c2.translate(0.2, 0.25, 0.05);
  const g = merge([finish(c, { hi: 1.3, lo: 0.65, facet: 0.1 }), finish(c2, { hi: 1.3, lo: 0.65, facet: 0.1, seed: 4 })]);
  // grow out of the wall (+z) and droop down
  g.rotateX(Math.PI / 2 + 0.45);
  return g;
}

function vent(): THREE.BufferGeometry {
  // flat jagged crack with a hot blob; glows via aGlow
  const s = new THREE.Shape();
  const pts: [number, number][] = [[0, 0.55], [0.07, 0.3], [0.16, 0.18], [0.06, 0.02], [0.14, -0.2], [0.03, -0.55], [-0.05, -0.22], [-0.15, -0.1], [-0.06, 0.12], [-0.12, 0.3]];
  s.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) s.lineTo(pts[i][0], pts[i][1]);
  s.closePath();
  const e = new THREE.ExtrudeGeometry(s, { depth: 0.06, bevelEnabled: false });
  e.translate(0, 0, 0);
  const side = new THREE.ExtrudeGeometry(
    (() => {
      const t = new THREE.Shape();
      t.moveTo(0.1, 0.05); t.lineTo(0.42, 0.18); t.lineTo(0.14, -0.04); t.lineTo(0.38, -0.2); t.lineTo(0.05, -0.1);
      t.closePath();
      return t;
    })(),
    { depth: 0.05, bevelEnabled: false },
  );
  return merge([finish(e, { color: '#ffffff', hi: 1, lo: 1, glow: 1 }), finish(side, { color: '#ffffff', hi: 1, lo: 1, glow: 1, seed: 3 })]);
}

function crystal(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const spec: [number, number, number, number, number][] = [
    [0, 0, 1.0, 0.0, 0.0],
    [0.17, 0.03, 0.7, 0.4, 0.2],
    [-0.16, -0.02, 0.78, -0.45, 0.1],
    [0.04, -0.15, 0.5, 0.1, -0.5],
  ];
  for (const [x, y, len, tx, ty] of spec) {
    const l = new THREE.LatheGeometry([[0, 0], [0.11, 0.02], [0.11, 0.4 * len], [0, 0.66 * len]].map(([a, b]) => new THREE.Vector2(a, b)), 6);
    // axis +y -> +z (grow out of the wall), tilted
    l.rotateX(Math.PI / 2);
    place(l, x, y, 0, tx, ty, 0);
    parts.push(fixWinding(finish(l, { hi: 1.2, lo: 0.7, facet: 0.1, seed: parts.length }), x, y, 0.2));
  }
  return merge(parts);
}

export function buildProps(): Record<PropKind, PropModel> {
  return {
    root: { geo: root(), material: makeArtMaterial({ roughness: 1 }) },
    pebble: { geo: pebble(), material: makeArtMaterial({ roughness: 1 }) },
    moss: { geo: moss(), material: makeArtMaterial({ roughness: 1, emit: 0.05 }) },
    spike: { geo: spike(), material: makeArtMaterial({ roughness: 0.9 }) },
    // unlit: pure emissive colour so lighting/specular can not wash it towards white
    vent: { geo: vent(), material: new THREE.MeshBasicMaterial({ vertexColors: true }) },
    crystal: { geo: crystal(), material: makeArtMaterial({ roughness: 0.5, metalness: 0.05, emit: 0.3 }) },
  };
}
