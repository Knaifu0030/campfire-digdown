import * as THREE from 'three';
import { BIOMES, type BiomePalette } from './palette';

/** Rows over which one biome blends into the next (centred on the next startDepth). */
export const BIOME_BLEND_ROWS = 30;

export interface BiomeBlend {
  /** Biome blended from / towards, and the smoothed blend factor between them. */
  from: number;
  to: number;
  t: number;
  /** The dominant biome (nearest). */
  index: number;
  id: BiomePalette['id'];
  /** Linear-space colours. */
  soft: THREE.Color;
  softAlt: THREE.Color;
  hard: THREE.Color;
  hardRim: THREE.Color;
  wall: THREE.Color;
  wallAccent: THREE.Color;
  background: THREE.Color;
  fog: THREE.Color;
  ambient: THREE.Color;
  key: THREE.Color;
  accent: THREE.Color;
  fogNear: number;
  fogFar: number;
  ambientIntensity: number;
  keyIntensity: number;
}

type ColorKey = 'soft' | 'softAlt' | 'hard' | 'hardRim' | 'wall' | 'wallAccent' | 'background' | 'fog' | 'ambient' | 'key' | 'accent';
const COLOR_KEYS: ColorKey[] = ['soft', 'softAlt', 'hard', 'hardRim', 'wall', 'wallAccent', 'background', 'fog', 'ambient', 'key', 'accent'];

/** Linear-space colours of each biome, unblended. */
export const BIOME_COLORS = BIOMES.map((b) => {
  const o = {} as Record<ColorKey, THREE.Color>;
  for (const k of COLOR_KEYS) o[k] = new THREE.Color(b[k]);
  return o;
});

export function createBiomeBlend(): BiomeBlend {
  const o = { from: 0, to: 0, t: 0, index: 0, id: 'soil', fogNear: 0, fogFar: 0, ambientIntensity: 0, keyIntensity: 0 } as unknown as BiomeBlend;
  for (const k of COLOR_KEYS) o[k] = new THREE.Color();
  return o;
}

const shared = createBiomeBlend();

/**
 * Smoothly interpolated biome look at a depth (row index). Allocation-free:
 * writes into `out` (a shared scratch object by default; pass your own to keep
 * several blends alive at once). Biome i is fully in effect from
 * startDepth_i + 15 to startDepth_(i+1) - 15.
 */
export function getBiomeBlend(depth: number, out: BiomeBlend = shared): BiomeBlend {
  const n = BIOMES.length;
  let a = 0;
  for (let k = 1; k < n; k++) if (depth >= BIOMES[k].startDepth - BIOME_BLEND_ROWS / 2) a = k;
  let from = a;
  let t = 0;
  if (a > 0) {
    const x = Math.min(1, Math.max(0, (depth - (BIOMES[a].startDepth - BIOME_BLEND_ROWS / 2)) / BIOME_BLEND_ROWS));
    t = x * x * (3 - 2 * x);
    from = a - 1;
  }
  const to = a;
  out.from = from;
  out.to = to;
  out.t = t;
  out.index = t > 0.5 ? to : from;
  out.id = BIOMES[out.index].id;
  const A = BIOME_COLORS[from];
  const B = BIOME_COLORS[to];
  for (const k of COLOR_KEYS) out[k].lerpColors(A[k], B[k], t);
  const pa = BIOMES[from];
  const pb = BIOMES[to];
  out.fogNear = pa.fogNear + (pb.fogNear - pa.fogNear) * t;
  out.fogFar = pa.fogFar + (pb.fogFar - pa.fogFar) * t;
  out.ambientIntensity = pa.ambientIntensity + (pb.ambientIntensity - pa.ambientIntensity) * t;
  out.keyIntensity = pa.keyIntensity + (pb.keyIntensity - pa.keyIntensity) * t;
  return out;
}

/**
 * Pick one side of the blend per object (r in 0..1): during a transition each
 * block/prop takes the 'from' or 'to' biome colour with probability t, so the
 * seam is a speckled mix of pure palette colours rather than a muddy average.
 */
export function pickBiome(b: BiomeBlend, r: number): number {
  return r < b.t ? b.to : b.from;
}

export interface LayerColors {
  background: [number, number, number];
  fog: [number, number, number];
  fogNear: number;
  fogFar: number;
  ambient: [number, number, number];
  ambientIntensity: number;
  directional: [number, number, number];
  softBlock: [number, number, number];
  hardBlock: [number, number, number];
  wallColor: [number, number, number];
  emissive: [number, number, number];
  emissiveIntensity: number;
}

const rgb = (c: { r: number; g: number; b: number }): [number, number, number] => [c.r, c.g, c.b];

/**
 * Palette-driven layer colours (linear RGB) for a depth, derived from the biome
 * blend. Allocates; use getBiomeBlend() directly in per-frame code.
 * (Moved here from constants.ts so the pure sim never imports three.js.)
 */
export function getLayerColors(depth: number): LayerColors {
  const b = getBiomeBlend(depth);
  return {
    background: rgb(b.background),
    fog: rgb(b.fog),
    fogNear: b.fogNear,
    fogFar: b.fogFar,
    ambient: rgb(b.ambient),
    ambientIntensity: b.ambientIntensity,
    directional: rgb(b.key),
    softBlock: rgb(b.soft),
    hardBlock: rgb(b.hard),
    wallColor: rgb(b.wall),
    emissive: rgb(b.accent),
    emissiveIntensity: 0,
  };
}
