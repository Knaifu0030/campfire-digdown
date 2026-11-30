import * as THREE from 'three';
import { OBJECT } from './palette';
import { bevelBox, finish, fixWinding, jitter, merge, place } from './geo';
import { makeRng } from './rng';
import { makeArtMaterial, type ArtMaterial } from './materials';

/**
 * Procedural block models. Cell is ~1.1 x 1.1; lanes are 1.3 apart so models
 * stay within ~1.14 wide. All geometry is built from primitives; <= ~150 tris.
 */

export interface KindModel {
  geos: THREE.BufferGeometry[];
  material: ArtMaterial;
}

const ico = (r: number) => new THREE.IcosahedronGeometry(r, 0);

// ---------------------------------------------------------------- SOFT
function softClod(variant: number): THREE.BufferGeometry {
  const rnd = makeRng(100 + variant * 31);
  const dims: [number, number, number][] = [
    [1.08, 1.04, 0.8],
    [1.1, 1.0, 0.74],
    [1.04, 1.08, 0.82],
    [1.09, 1.02, 0.78],
  ];
  const [w, h, d] = dims[variant % 4];
  const body = bevelBox(w, h, d, 0.5, 2);
  jitter(body, new THREE.Vector3(0.05, 0.045, 0.05), variant + 1);
  const parts = [finish(body, { hi: 1.18, lo: 0.78, facet: 0.05, seed: variant })];
  // inset pebble facets pressed into the front face
  const n = 2 + (variant % 3);
  for (let i = 0; i < n; i++) {
    const r = 0.1 + rnd() * 0.07;
    const px = (rnd() - 0.5) * 0.62;
    const py = (rnd() - 0.5) * 0.6;
    const p = ico(r);
    place(p, px, py, d / 2 - 0.02, rnd() * 3, rnd() * 3, rnd() * 3, 1, 1, 0.55);
    jitter(p, 0.015, 9 + i);
    parts.push(finish(p, { color: '#d8c0a0', hi: 1.2, lo: 0.8, facet: 0.12, seed: i }));
  }
  // a tiny top bump so rows read as a bumpy clod, not a slab
  const bump = ico(0.17);
  place(bump, (rnd() - 0.5) * 0.5, h / 2 - 0.06, (rnd() - 0.5) * 0.2, 0, rnd() * 3, 0, 1.2, 0.6, 1);
  parts.push(finish(bump, { hi: 1.25, lo: 0.8 }));
  return merge(parts);
}

// ---------------------------------------------------------------- HARD / CRACKED silhouette
function boulder(variant: number, opts: { color: string; rim: number; round: number; jit: number; spikes: boolean; glowKey?: number }): THREE.BufferGeometry {
  const rnd = makeRng(500 + variant * 17);
  const dims: [number, number, number][] = [
    [1.12, 1.1, 0.92],
    [1.1, 1.12, 0.96],
    [1.14, 1.08, 0.9],
    [1.1, 1.1, 1.0],
  ];
  const [w, h, d] = dims[variant % 4];
  const body = bevelBox(w, h, d, opts.round, 2);
  jitter(body, new THREE.Vector3(opts.jit, opts.jit, opts.jit * 0.9), 40 + variant);
  const parts = [finish(body, { color: opts.color, hi: 1.3, lo: 0.62, facet: 0.1, rim: opts.rim, seed: variant })];
  if (opts.spikes) {
    // angular shards jutting from the top and sides: reads "do not touch"
    const count = 2 + (variant % 2);
    for (let i = 0; i < count; i++) {
      const s = new THREE.TetrahedronGeometry(0.2 + rnd() * 0.1, 0);
      const sx = (rnd() - 0.5) * 0.7;
      place(s, sx, h / 2 - 0.04, (rnd() - 0.5) * 0.3, rnd() * 0.8, rnd() * 3, rnd() * 0.8, 0.8, 1.5, 0.8);
      parts.push(finish(s, { color: opts.color, hi: 1.4, lo: 0.6, rim: opts.rim, facet: 0.08 }));
    }
    const s2 = new THREE.TetrahedronGeometry(0.22, 0);
    place(s2, (variant % 2 ? -1 : 1) * (w / 2 - 0.06), (rnd() - 0.5) * 0.5, d / 2 - 0.12, 0.3, 0.5, 1.2, 1, 1.3, 1);
    parts.push(finish(s2, { color: opts.color, hi: 1.3, lo: 0.6, rim: opts.rim }));
  }
  return merge(parts);
}

// crack polylines in 0..1 space, per variant (flipped/rotated copies)
const CRACKS: ReadonlyArray<ReadonlyArray<readonly [number, number]>> = [
  [[0.5, 0.02], [0.42, 0.2], [0.56, 0.34], [0.38, 0.52], [0.54, 0.7], [0.44, 0.86], [0.5, 0.98]],
  [[0.56, 0.34], [0.78, 0.42], [0.92, 0.58]],
  [[0.38, 0.52], [0.2, 0.46], [0.08, 0.62]],
  [[0.54, 0.7], [0.7, 0.8], [0.78, 0.94]],
  [[0.42, 0.2], [0.26, 0.12], [0.16, 0.02]],
];

function crackedRock(variant: number): THREE.BufferGeometry {
  const w = 1.1, h = 1.1, d = 0.92;
  const body = bevelBox(w, h, d, 0.16, 2);
  // keep the front face flat so the glowing fracture lines sit cleanly on it
  const pos = body.getAttribute('position') as THREE.BufferAttribute;
  const j = 0.035;
  for (let i = 0; i < pos.count; i++) {
    if (pos.getZ(i) > d / 2 - 0.05) continue;
    pos.setXYZ(i, pos.getX(i) + Math.sin(i * 12.9898 + variant) * j, pos.getY(i) + Math.sin(i * 78.233 + variant) * j, pos.getZ(i));
  }
  const parts = [finish(body, { color: OBJECT.crackedBase, hi: 1.25, lo: 0.65, facet: 0.06, rim: 0.0 })];
  const flipX = variant & 1 ? -1 : 1;
  const flipY = variant & 2 ? -1 : 1;
  const zf = d / 2 + 0.012;
  const sx = 0.8, sy = 0.82;
  for (const line of CRACKS) {
    for (let i = 0; i < line.length - 1; i++) {
      const [x0, y0] = line[i];
      const [x1, y1] = line[i + 1];
      const ax = (x0 - 0.5) * sx * flipX, ay = (y0 - 0.5) * sy * flipY;
      const bx = (x1 - 0.5) * sx * flipX, by = (y1 - 0.5) * sy * flipY;
      const len = Math.hypot(bx - ax, by - ay);
      const wid = 0.055 * (1 - (i / line.length) * 0.35);
      const q = new THREE.PlaneGeometry(len + wid * 0.8, wid);
      place(q, (ax + bx) / 2, (ay + by) / 2, zf, 0, 0, Math.atan2(by - ay, bx - ax));
      parts.push(finish(q, { color: OBJECT.crackedLines, hi: 1, lo: 1, glow: 1 }));
    }
  }
  // glowing seam running up the top bevel too
  const top = new THREE.PlaneGeometry(0.06, 0.3);
  place(top, (variant & 1 ? -0.1 : 0.12), h / 2 - 0.02, d / 2 - 0.1, -1.0, 0, 0.1);
  parts.push(finish(top, { color: OBJECT.crackedLines, hi: 1, lo: 1, glow: 1 }));
  return merge(parts);
}

// ---------------------------------------------------------------- GEM
function gem(variant: number): THREE.BufferGeometry {
  const L = (pts: [number, number][], seg: number) =>
    new THREE.LatheGeometry(pts.map(([x, y]) => new THREE.Vector2(x, y)), seg);
  let g: THREE.BufferGeometry;
  switch (variant) {
    case 0:
      g = new THREE.OctahedronGeometry(1, 0);
      g.scale(0.34, 0.44, 0.34);
      break;
    case 1:
      g = L([[0, -0.4], [0.34, 0.0], [0.38, 0.06], [0.24, 0.2], [0, 0.2]], 8);
      break;
    case 2:
      g = L([[0, -0.46], [0.24, -0.2], [0.24, 0.2], [0, 0.46]], 6);
      break;
    default:
      g = L([[0, -0.38], [0.36, 0.02], [0.22, 0.24], [0, 0.24]], 5);
      break;
  }
  const f = finish(g, { hi: 1.45, lo: 0.7, facet: 0.12, seed: variant });
  return fixWinding(f);
}

// ---------------------------------------------------------------- TNT
function tnt(variant: number): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  if (variant === 0) {
    // crate with cream strap + corner studs
    parts.push(finish(bevelBox(0.94, 0.94, 0.8, 0.12, 1), { color: OBJECT.tntBody, hi: 1.2, lo: 0.7 }));
    parts.push(finish(bevelBox(0.99, 0.3, 0.85, 0.05, 1), { color: OBJECT.tntBand, hi: 1.2, lo: 0.8 }));
    for (const sx of [-1, 1]) {
      const stud = new THREE.BoxGeometry(0.16, 0.96, 0.16);
      place(stud, sx * 0.4, 0, 0.36);
      parts.push(finish(stud, { color: '#8f1f19', hi: 1.15, lo: 0.7 }));
    }
  } else {
    // barrel: lathe body, two cream hoops
    const body = new THREE.LatheGeometry(
      [[0, -0.46], [0.36, -0.46], [0.46, -0.28], [0.5, 0], [0.46, 0.28], [0.36, 0.46], [0, 0.46]].map(([x, y]) => new THREE.Vector2(x, y)),
      8,
    );
    body.scale(1, 1, 0.82);
    parts.push(fixWinding(finish(body, { color: OBJECT.tntBody, hi: 1.2, lo: 0.7 })));
    for (const y of [-0.2, 0.2]) {
      const hoop = new THREE.LatheGeometry(
        [[0.4, -0.07], [0.52, -0.07], [0.52, 0.07], [0.4, 0.07]].map(([x, yy]) => new THREE.Vector2(x, yy)),
        8,
      );
      hoop.scale(1, 1, 0.82);
      place(hoop, 0, y, 0);
      parts.push(fixWinding(finish(hoop, { color: OBJECT.tntBand, hi: 1.2, lo: 0.8 })));
    }
  }
  // fuse stub + hot tip
  const fuse = new THREE.CylinderGeometry(0.045, 0.06, 0.24, 5);
  place(fuse, 0.05, 0.56, 0.05, 0, 0, -0.35);
  parts.push(finish(fuse, { color: '#5a3d22', hi: 1.2, lo: 0.7 }));
  const tip = ico(0.09);
  place(tip, 0.12, 0.7, 0.05);
  parts.push(finish(tip, { color: OBJECT.tntFuse, hi: 1, lo: 1, glow: 1 }));
  return merge(parts);
}

// ---------------------------------------------------------------- LAVA
function lava(variant: number): THREE.BufferGeometry {
  const rnd = makeRng(900 + variant * 13);
  const parts: THREE.BufferGeometry[] = [];
  // glowing core seen through the seams
  const core = new THREE.BoxGeometry(1.08, 1.08, 0.5);
  parts.push(finish(core, { color: OBJECT.lavaCore, hi: 1.0, lo: 1.0, glow: 1 }));
  // dark crust plates (frustums) with gaps
  const cells: [number, number, number, number][] = [
    [-0.28, 0.28, 0.46, 0.46],
    [0.29, 0.26, 0.4, 0.44],
    [-0.3, -0.27, 0.4, 0.42],
    [0.27, -0.28, 0.46, 0.4],
    [0.0, 0.0, 0.34, 0.34],
  ];
  cells.forEach(([cx, cy, sw, sh], i) => {
    const jx = (rnd() - 0.5) * 0.1;
    const jy = (rnd() - 0.5) * 0.1;
    const p = new THREE.CylinderGeometry(0.62, 0.78, 0.26, 4, 1);
    p.rotateY(Math.PI / 4);
    p.rotateX(Math.PI / 2);
    // frustum: top (+z) smaller
    p.scale(sw * 0.92, sh * 0.92, 1);
    jitter(p, new THREE.Vector3(0.025, 0.025, 0.02), 70 + variant * 5 + i);
    place(p, cx + jx, cy + jy, 0.26, 0, 0, 0);
    parts.push(finish(p, { color: OBJECT.lavaCrust, hi: 1.7, lo: 0.8, facet: 0.15, seed: i }));
  });
  return merge(parts);
}

export interface BlockModels {
  soft: KindModel;
  hard: KindModel;
  cracked: KindModel;
  gem: KindModel;
  tnt: KindModel;
  lava: KindModel;
}

export function buildBlockModels(): BlockModels {
  const range = (n: number, f: (i: number) => THREE.BufferGeometry) => Array.from({ length: n }, (_, i) => f(i));
  return {
    soft: {
      geos: range(4, softClod),
      material: makeArtMaterial({ roughness: 0.95, metalness: 0 }),
    },
    hard: {
      geos: range(4, (v) => boulder(v, { color: '#ffffff', rim: 1, round: 0.1, jit: 0.09, spikes: true })),
      material: (() => { const m = makeArtMaterial({ roughness: 0.55, metalness: 0.15, rim: true }); m.art.uRimK.value = 0.33; return m; })(),
    },
    cracked: {
      geos: range(4, crackedRock),
      material: makeArtMaterial({ roughness: 0.6, metalness: 0.1, glow: 2.0 }),
    },
    gem: {
      geos: range(4, gem),
      material: makeArtMaterial({ roughness: 0.2, metalness: 0.25, emit: 0.9 }),
    },
    tnt: {
      geos: range(2, tnt),
      material: makeArtMaterial({ roughness: 0.7, metalness: 0, emit: 0.22, glow: 1.6 }),
    },
    lava: {
      geos: range(2, lava),
      material: makeArtMaterial({ roughness: 0.9, metalness: 0, emit: 0.03, glow: 1.35 }),
    },
  };
}
