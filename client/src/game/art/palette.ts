/**
 * DIG DOWN art direction — the single source of truth for colour.
 *
 * Style: chunky low-poly, flat-shaded, saturated. Think carved toy blocks lit
 * by a lantern. Rules every asset follows:
 *
 *  1. READABILITY FIRST. At full speed a player must tell block kinds apart by
 *     silhouette AND value, not hue alone:
 *       soft   = mid value, rounded/bevelled, matte, biome coloured
 *       hard   = DARKEST thing on screen, angular/faceted, with a cold rim
 *       cracked= hard silhouette + bright glowing fracture lines
 *       gem    = brightest saturated thing, faceted, always emissive
 *       danger = warm emissive (lava, TNT); pickups = cool/green emissive
 *  2. Flat shading (flatShading: true), no photo textures. Detail comes from
 *     geometry bevels, vertex colour and small canvas-drawn maps.
 *  3. Three values per material: base, shade (base * 0.7), highlight
 *     (base * 1.25). Nothing is pure black or pure white.
 *  4. Fog is a mood tint, never a wall: blocks 12 rows ahead stay readable.
 *  5. Emissive is reserved for things the player should react to.
 *  6. Budget: every repeated object is instanced; <= ~150 triangles per block.
 *
 * Colours are sRGB hex strings. UI uses the same accents.
 */

export interface BiomePalette {
  id: 'soil' | 'stone' | 'magma' | 'crystal';
  name: string;
  /** Depth (rows) at which this biome is fully in effect. */
  startDepth: number;
  soft: string;
  softAlt: string;
  hard: string;
  hardRim: string;
  wall: string;
  wallAccent: string;
  background: string;
  fog: string;
  fogNear: number;
  fogFar: number;
  ambient: string;
  ambientIntensity: number;
  key: string;
  keyIntensity: number;
  /** Decorative glow used for wall props and particles in this biome. */
  accent: string;
}

export const BIOMES: BiomePalette[] = [
  {
    id: 'soil',
    name: 'Surface Soil',
    startDepth: 0,
    soft: '#b9773c',
    softAlt: '#a3632f',
    hard: '#3d3530',
    hardRim: '#7d8a99',
    wall: '#5a3a22',
    wallAccent: '#7fa650', // roots and moss
    background: '#2a1a10',
    fog: '#3a2416',
    fogNear: 14,
    fogFar: 46,
    ambient: '#ffe2b8',
    ambientIntensity: 0.75,
    key: '#fff1d6',
    keyIntensity: 1.25,
    accent: '#ffb347',
  },
  {
    id: 'stone',
    name: 'Stone Caverns',
    startDepth: 100,
    soft: '#7f8fa8',
    softAlt: '#6b7b94',
    hard: '#232836',
    hardRim: '#9fb4d6',
    wall: '#343c52',
    wallAccent: '#58d6c9', // glow-moss
    background: '#10141f',
    fog: '#182030',
    fogNear: 13,
    fogFar: 42,
    ambient: '#b9cdf5',
    ambientIntensity: 0.65,
    key: '#d6e4ff',
    keyIntensity: 1.1,
    accent: '#58d6c9',
  },
  {
    id: 'magma',
    name: 'Molten Depths',
    startDepth: 300,
    soft: '#a8503a',
    softAlt: '#8f3f2e',
    hard: '#24120f',
    hardRim: '#ff8a4a',
    wall: '#3d1812',
    wallAccent: '#ff6a1f', // lava cracks
    background: '#170705',
    fog: '#2b0d08',
    fogNear: 12,
    fogFar: 40,
    ambient: '#ffb08a',
    ambientIntensity: 0.6,
    key: '#ffc79a',
    keyIntensity: 1.1,
    accent: '#ff6a1f',
  },
  {
    id: 'crystal',
    name: 'Crystal Abyss',
    startDepth: 600,
    soft: '#5a5fc4',
    softAlt: '#4a4eae',
    hard: '#14122e',
    hardRim: '#b48cff',
    wall: '#1f1c4a',
    wallAccent: '#7df2ff', // crystal clusters
    background: '#07061a',
    fog: '#100e30',
    fogNear: 12,
    fogFar: 40,
    ambient: '#a8a6ff',
    ambientIntensity: 0.6,
    key: '#cfd0ff',
    keyIntensity: 1.05,
    accent: '#7df2ff',
  },
];

/** Colours that mean the same thing in every biome. */
export const OBJECT = {
  gem: ['#3ee6ff', '#ffd23e', '#ff5fa8', '#6dff8a'], // common → rare tints
  gemGlow: '#ffffff',
  crackedBase: '#4a5670',
  crackedLines: '#bff3ff',
  tntBody: '#d8352b',
  tntBand: '#f6e7c1',
  tntFuse: '#ffcf4a',
  lavaCore: '#ffb21a',
  /** Lava core as rendered: orange, not yellow (read-through-the-crust colour). */
  lavaGlow: '#ff6a14',
  lavaCrust: '#7a1c08',
  shield: '#4aa8ff',
  magnet: '#c45cff',
  speed: '#5cff7a',
  drill: '#ff9a2e',
  shovelMetal: '#aeb7c2',
  shovelWood: '#8a5a2b',
  dashTrail: '#7fd8ff',
  heat: '#ff4a2a',
} as const;

/** UI palette (DOM). Pirata One for display text, Inter for small labels. */
export const UI = {
  ink: '#fff4dc',
  inkDim: '#c9b48f',
  panel: 'rgba(24, 16, 10, 0.72)',
  panelBorder: 'rgba(255, 214, 150, 0.22)',
  gold: '#ffd23e',
  ember: '#ff8a3c',
  danger: '#ff4a2a',
  good: '#6dff8a',
  cool: '#7fd8ff',
} as const;
