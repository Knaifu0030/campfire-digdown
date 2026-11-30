/**
 * Pooled, allocation-free particle systems (structure-of-arrays) plus every
 * effect emitter. Rendering lives in Particles.tsx (one InstancedMesh per
 * pool). All shapes are low-poly (tetra shards, icosa puffs, hex plates, 12-gon
 * rings) and all colours come from the art palette.
 *
 *   shards  S  tetrahedra, HDR unlit (bloom picks up the bright ones)
 *   puffs   P  flat-shaded icosahedra, lit (dust, smoke)
 *   hexes   H  flat hexagon plates (shield shatter)
 *   rings   R  additive 12-gon rings (shockwaves, pulses)
 *   flashes F  additive soft sprites (fireball, bursts)
 */
import * as THREE from 'three';
import { getLaneX, getRowY } from './constants';
import { sim } from './sim/simulation';
import { BIOME_COLORS, createBiomeBlend, getBiomeBlend } from './art/biome';
import { OBJECT, UI } from './art/palette';
import { hash3, hashByte } from './art/rng';
import { getTierParams } from './art/quality';
import { isReducedMotion, isReduceFlashes } from './art/motionPrefs';
import type { PowerupKind } from './sim/events';

// ---------------------------------------------------------------- pool
export const M_SHARD = 0;
export const M_SPARK = 1;
export const M_PUFF = 2;
export const M_RING_V = 3;
export const M_RING_H = 4;
export const M_FLASH = 5;

const FIELDS = [
  'x', 'y', 'z', 'vx', 'vy', 'vz', 'life', 'max', 'size', 'r', 'g', 'b',
  'rx', 'ry', 'rz', 'wx', 'wy', 'wz', 'drag', 'grav', 'aux', 'home', 'hd',
] as const;

export class Pool {
  n = 0;
  readonly cap: number;
  x: Float32Array; y: Float32Array; z: Float32Array;
  vx: Float32Array; vy: Float32Array; vz: Float32Array;
  life: Float32Array; max: Float32Array; size: Float32Array;
  r: Float32Array; g: Float32Array; b: Float32Array;
  rx: Float32Array; ry: Float32Array; rz: Float32Array;
  wx: Float32Array; wy: Float32Array; wz: Float32Array;
  drag: Float32Array; grav: Float32Array; aux: Float32Array;
  /** 1 = flies towards the HUD gem counter once `hd` seconds have passed. */
  home: Float32Array; hd: Float32Array;
  mode: Uint8Array;
  private all: Float32Array[];

  constructor(cap: number) {
    this.cap = cap;
    const mk = () => new Float32Array(cap);
    this.x = mk(); this.y = mk(); this.z = mk();
    this.vx = mk(); this.vy = mk(); this.vz = mk();
    this.life = mk(); this.max = mk(); this.size = mk();
    this.r = mk(); this.g = mk(); this.b = mk();
    this.rx = mk(); this.ry = mk(); this.rz = mk();
    this.wx = mk(); this.wy = mk(); this.wz = mk();
    this.drag = mk(); this.grav = mk(); this.aux = mk();
    this.home = mk(); this.hd = mk();
    this.mode = new Uint8Array(cap);
    this.all = FIELDS.map((f) => this[f]);
  }

  clear() {
    this.n = 0;
  }

  /** Index of a fresh particle, or -1 when full. Resets rarely-used fields. */
  alloc(): number {
    if (this.n >= this.cap) return -1;
    const i = this.n++;
    this.aux[i] = 1;
    this.home[i] = 0;
    this.hd[i] = 0;
    this.wx[i] = this.wy[i] = this.wz[i] = 0;
    this.rx[i] = this.ry[i] = this.rz[i] = 0;
    this.drag[i] = 0;
    this.grav[i] = 0;
    return i;
  }

  free(i: number) {
    const l = --this.n;
    if (i !== l) {
      const a = this.all;
      for (let k = 0; k < a.length; k++) a[k][i] = a[k][l];
      this.mode[i] = this.mode[l];
    }
  }
}

export const shards = new Pool(520);
export const puffs = new Pool(150);
export const hexes = new Pool(60);
export const rings = new Pool(56);
export const flashes = new Pool(36);
const ALL_POOLS = [shards, puffs, hexes, rings, flashes];

export function clearVfx() {
  for (const p of ALL_POOLS) p.clear();
}

/** World-space point the gem shards fly to (screen-space HUD counter; set per frame). */
export const homeTarget = { x: 0, y: 0, z: 0.4 };

// ---------------------------------------------------------------- helpers
const rnd = Math.random;
const rr = (a: number, b: number) => a + Math.random() * (b - a);
const TAU = Math.PI * 2;

const scratchBlend = createBiomeBlend();
const _c = new THREE.Color();
const _c2 = new THREE.Color();

/** Count scale: lower quality tiers halve, reduced motion trims. */
function qf(): number {
  return getTierParams().fxScale * (isReducedMotion() ? 0.7 : 1);
}
const cnt = (n: number) => Math.max(1, Math.round(n * qf()));

const hex = (h: string, m = 1) => {
  const c = new THREE.Color(h);
  return [c.r * m, c.g * m, c.b * m] as const;
};
const PU: Record<PowerupKind, string> = {
  shield: OBJECT.shield,
  magnet: OBJECT.magnet,
  speedBurst: OBJECT.speed,
  drill: OBJECT.drill,
};
const ICE = hex(OBJECT.crackedLines, 1.5);
const ICE_DEEP = hex('#7fc4ff', 1.4);
const SHIELD_C = hex(OBJECT.shield, 1.6);
const SHIELD_PALE = hex('#bfe6ff', 1.5);
const GOLD = hex(UI.gold, 1.9);
const GOLD_PALE = hex('#fff1b0', 1.7);
const EMBER = hex(OBJECT.lavaCore, 1.6);
const EMBER_RED = hex('#ff5a1a', 1.8);
const FIRE_CORE = hex('#ffd9a0', 2.4);
const FIRE_MID = hex('#ff8a2a', 2.0);
const SMOKE = [hex('#6a5a4e'), hex('#7d6c5e'), hex('#58493f')];
const COMBO_COL = [hex(UI.cool, 1.8), hex(UI.good, 1.8), hex(UI.gold, 1.9), hex(UI.ember, 2.0), hex(UI.danger, 2.0)];
const GEM_COL = OBJECT.gem.map((h) => hex(h, 2.0));

function put(
  p: Pool, mode: number,
  x: number, y: number, z: number,
  vx: number, vy: number, vz: number,
  life: number, size: number,
  r: number, g: number, b: number,
  grav = 0, drag = 0, spin = 0,
): number {
  const i = p.alloc();
  if (i < 0) return -1;
  p.mode[i] = mode;
  p.x[i] = x; p.y[i] = y; p.z[i] = z;
  p.vx[i] = vx; p.vy[i] = vy; p.vz[i] = vz;
  p.life[i] = p.max[i] = life;
  p.size[i] = size;
  p.r[i] = r; p.g[i] = g; p.b[i] = b;
  p.grav[i] = grav; p.drag[i] = drag;
  if (spin) {
    p.rx[i] = rnd() * TAU; p.ry[i] = rnd() * TAU; p.rz[i] = rnd() * TAU;
    p.wx[i] = (rnd() - 0.5) * spin; p.wy[i] = (rnd() - 0.5) * spin; p.wz[i] = (rnd() - 0.5) * spin;
  }
  return i;
}

/** Additive ring. end = final scale multiplier. */
export function emitRing(x: number, y: number, z: number, size: number, end: number, c: readonly [number, number, number], life = 0.45, horizontal = false, rise = 0) {
  const i = put(rings, horizontal ? M_RING_H : M_RING_V, x, y, z, 0, rise, 0, life, size, c[0], c[1], c[2]);
  if (i >= 0) rings.aux[i] = end;
}

/** Soft additive flash sprite (skipped under reduced motion or reduce flashes). */
export function emitFlash(x: number, y: number, z: number, size: number, grow: number, c: readonly [number, number, number], life = 0.3) {
  if (isReducedMotion() || isReduceFlashes()) return;
  const i = put(flashes, M_FLASH, x, y, z, 0, 0, 0, life, size, c[0], c[1], c[2]);
  if (i >= 0) flashes.aux[i] = grow;
}

function burst(
  p: Pool, mode: number, n: number, x: number, y: number, z: number, spread: number,
  speed: [number, number], up: number, life: [number, number], size: [number, number],
  pick: (k: number) => readonly [number, number, number], grav: number, drag: number, spin: number, zSpeed = 0.6,
): void {
  for (let k = 0; k < n; k++) {
    const a = rnd() * TAU;
    const sp = rr(speed[0], speed[1]);
    const c = pick(k);
    const sh = rr(0.85, 1.15);
    put(
      p, mode,
      x + (rnd() - 0.5) * spread, y + (rnd() - 0.5) * spread, z + (rnd() - 0.2) * spread * 0.5,
      Math.cos(a) * sp, Math.sin(a) * sp * 0.85 + up, (rnd() - 0.1) * sp * zSpeed,
      rr(life[0], life[1]), rr(size[0], size[1]),
      c[0] * sh, c[1] * sh, c[2] * sh, grav, drag, spin,
    );
  }
}

// ---------------------------------------------------------------- emitters
/** Dig dust in the biome's soft colour: a couple of soft puffs plus fine specks. */
export function emitDigDust(lane: number, row: number) {
  const bl = getBiomeBlend(row, scratchBlend);
  const x = getLaneX(lane);
  const y = getRowY(row);
  _c.copy(bl.soft).lerp(_c2.set(1, 0.92, 0.8), 0.22);
  const c: [number, number, number] = [_c.r, _c.g, _c.b];
  for (let k = 0, n = cnt(3); k < n; k++) {
    put(puffs, M_PUFF, x + (rnd() - 0.5) * 0.7, y + (rnd() - 0.5) * 0.5, 0.55 + rnd() * 0.2,
      (rnd() - 0.5) * 1.8, rr(0.4, 1.5), rnd() * 0.5, rr(0.35, 0.6), rr(0.16, 0.24), c[0], c[1], c[2], 0.5, 2.0, 2);
  }
  _c.copy(bl.softAlt).multiplyScalar(1.25);
  const s: [number, number, number] = [_c.r, _c.g, _c.b];
  burst(shards, M_SHARD, cnt(5), x, y, 0.5, 0.7, [1.2, 3.2], 1.2, [0.3, 0.5], [0.035, 0.07], () => s, -11, 1.2, 14);
}

export function gemTint(lane: number, row: number): number {
  const w = hashByte(hash3(lane, row, 7), 2);
  return w < 0.45 ? 0 : w < 0.75 ? 1 : w < 0.92 ? 2 : 3;
}

/** Bright shards that burst, then fly toward the HUD gem counter, plus a ring pulse. */
export function emitGem(lane: number, row: number) {
  const x = getLaneX(lane);
  const y = getRowY(row);
  const gc = GEM_COL[gemTint(lane, row)];
  const white = [2.2, 2.2, 2.2] as const;
  for (let k = 0, n = cnt(7); k < n; k++) {
    const a = rnd() * TAU;
    const sp = rr(2, 4.5);
    const hot = k % 3 === 0 ? white : gc;
    const i = put(shards, M_SPARK, x, y, 0.5, Math.cos(a) * sp, Math.sin(a) * sp + 1, rnd(), rr(0.7, 0.95), rr(0.06, 0.1), hot[0], hot[1], hot[2], 0, 2.6, 0);
    if (i >= 0) {
      shards.home[i] = 1;
      shards.hd[i] = rr(0.1, 0.22);
    }
  }
  burst(shards, M_SHARD, cnt(5), x, y, 0.5, 0.3, [1.5, 3.2], 0.8, [0.25, 0.4], [0.05, 0.09], () => gc, -6, 1.6, 12);
  emitRing(x, y, 0.45, 0.35, 2.6, gc, 0.35);
  emitFlash(x, y, 0.5, 1.2, 1.4, [gc[0] * 0.6, gc[1] * 0.6, gc[2] * 0.6], 0.22);
}

/** Fireball flash + smoke puffs + shockwave ring + embers. */
export function emitTnt(lane: number, row: number) {
  const x = getLaneX(lane);
  const y = getRowY(row);
  emitFlash(x, y, 0.7, 3.4, 1.5, FIRE_MID, 0.38);
  emitFlash(x, y, 0.8, 1.9, 1.2, FIRE_CORE, 0.16);
  emitRing(x, y, 0.6, 0.6, 4.6, FIRE_MID, 0.42);
  emitRing(x, y, 0.6, 0.4, 3.0, FIRE_CORE, 0.28);
  for (let k = 0, n = cnt(7); k < n; k++) {
    const a = rnd() * TAU;
    const sp = rr(1, 3.2);
    const c = SMOKE[k % 3];
    put(puffs, M_PUFF, x + Math.cos(a) * 0.3, y + Math.sin(a) * 0.3, 0.5 + rnd() * 0.4,
      Math.cos(a) * sp, Math.sin(a) * sp + 1.2, rnd() * 0.6, rr(0.7, 1.1), rr(0.28, 0.45), c[0], c[1], c[2], 0.9, 2.2, 1.5);
  }
  burst(shards, M_SPARK, cnt(16), x, y, 0.5, 0.5, [4, 10], 1.5, [0.45, 0.9], [0.05, 0.1], (k) => (k % 3 === 0 ? FIRE_CORE : k % 3 === 1 ? FIRE_MID : EMBER_RED), -9, 0.7, 0);
}

/** Ice-blue shards for smashed cracked rock. */
export function emitCracked(lane: number, row: number) {
  const x = getLaneX(lane);
  const y = getRowY(row);
  burst(shards, M_SHARD, cnt(14), x, y, 0.5, 0.7, [3, 8], 1.8, [0.4, 0.75], [0.08, 0.16], (k) => (k % 3 === 0 ? ICE : ICE_DEEP), -12, 0.9, 18);
  burst(shards, M_SPARK, cnt(6), x, y, 0.5, 0.4, [4, 9], 1.2, [0.2, 0.35], [0.04, 0.07], () => [2.4, 2.6, 2.8] as const, 0, 1.8, 0);
  emitRing(x, y, 0.5, 0.45, 3.4, ICE, 0.3);
  emitFlash(x, y, 0.6, 1.8, 1.3, [ICE[0] * 0.5, ICE[1] * 0.5, ICE[2] * 0.5], 0.18);
}

/** Orange embers (lava touched or dashed through). */
export function emitLava(lane: number, row: number, big: boolean) {
  const x = getLaneX(lane);
  const y = getRowY(row);
  burst(shards, M_SPARK, cnt(big ? 18 : 8), x, y, 0.5, 0.6, [2, 6], 2.5, [0.5, 1.0], [0.045, 0.1], (k) => (k % 3 === 0 ? EMBER : EMBER_RED), -8, 0.5, 0);
  if (big) {
    emitRing(x, y, 0.5, 0.5, 3.2, EMBER_RED, 0.35);
    emitFlash(x, y, 0.6, 2.2, 1.3, [EMBER_RED[0] * 0.6, EMBER_RED[1] * 0.6, EMBER_RED[2] * 0.6], 0.25);
  }
}

/** Sparks scraping along the rock face the player just slipped past. */
export function emitNearMiss(lane: number, row: number) {
  const g = sim.grid;
  const isRock = (l: number) => {
    const c = g.get(l, row);
    return !!c && !c.broken && (c.type === 2 || c.type === 7);
  };
  const side = isRock(lane + 1) ? 1 : isRock(lane - 1) ? -1 : 0;
  const bl = getBiomeBlend(row, scratchBlend);
  const rim = bl.hardRim;
  const x = getLaneX(lane) + side * 0.62;
  const y = sim.player.y;
  for (let k = 0, n = cnt(11); k < n; k++) {
    const hot = k % 3 === 0;
    put(shards, M_SPARK, x - side * rnd() * 0.12, y + rr(-0.6, 1.0), 0.55 + rnd() * 0.15,
      -side * rr(0.4, 1.6), rr(2.5, 5.5), rnd() * 0.5, rr(0.18, 0.34), rr(0.035, 0.07),
      hot ? 2.4 : 1 + rim.r * 2.2, hot ? 2.4 : 1 + rim.g * 2.0, hot ? 2.5 : 1 + rim.b * 2.4, -6, 1.4, 0);
  }
}

/** Coloured burst + a rising ring in the pickup's colour. */
export function emitPowerup(lane: number, row: number, kind: PowerupKind) {
  const x = getLaneX(lane);
  const y = getRowY(row);
  const c = hex(PU[kind], 1.9);
  const pale = [c[0] * 0.5 + 0.8, c[1] * 0.5 + 0.8, c[2] * 0.5 + 0.8] as const;
  burst(shards, M_SHARD, cnt(14), x, y, 0.5, 0.4, [2.5, 6], 1.5, [0.45, 0.8], [0.06, 0.13], (k) => (k % 4 === 0 ? pale : c), -3, 1.6, 12);
  emitRing(x, y - 0.1, 0.5, 0.5, 3.6, c, 0.5, true, 2.4);
  emitRing(x, y + 0.3, 0.5, 0.4, 2.8, c, 0.4, true, 3.4);
  emitRing(x, y, 0.5, 0.4, 4.2, c, 0.35);
  emitFlash(x, y, 0.6, 2.0, 1.3, [c[0] * 0.55, c[1] * 0.55, c[2] * 0.55], 0.25);
}

/** The shield bubble shatters into hexagonal shards. */
export function emitShieldBreak() {
  const p = sim.player;
  const x = p.visualX;
  const y = p.y;
  for (let k = 0, n = cnt(16); k < n; k++) {
    const a = rnd() * TAU;
    const el = rr(-0.6, 0.9);
    const sp = rr(3, 7);
    const c = k % 3 === 0 ? SHIELD_PALE : SHIELD_C;
    put(hexes, M_SHARD, x + Math.cos(a) * 0.7, y + Math.sin(a) * 0.7 * 0.9, 0.3 + rnd() * 0.4,
      Math.cos(a) * sp, Math.sin(a) * sp * 0.85 + el * 2, rr(0.3, 1.4) * sp * 0.3, rr(0.5, 0.85), rr(0.13, 0.26), c[0], c[1], c[2], -8, 1.3, 14);
  }
  emitRing(x, y, 0.6, 0.8, 3.2, SHIELD_C, 0.4);
  emitRing(x, y, 0.6, 0.6, 2.2, SHIELD_PALE, 0.28);
  emitFlash(x, y, 0.7, 2.6, 1.3, [SHIELD_C[0] * 0.5, SHIELD_C[1] * 0.5, SHIELD_C[2] * 0.5], 0.22);
}

/** Golden burst when a revive saves the run. */
export function emitRevive() {
  const p = sim.player;
  const x = p.visualX;
  const y = p.y;
  burst(shards, M_SHARD, cnt(24), x, y, 0.5, 0.5, [3, 9], 2, [0.6, 1.1], [0.07, 0.15], (k) => (k % 3 === 0 ? GOLD_PALE : GOLD), -2.5, 1.4, 12);
  for (let k = 0, n = cnt(8); k < n; k++) {
    put(shards, M_SPARK, x + (rnd() - 0.5) * 1.4, y - rnd() * 0.5, 0.6, 0, rr(2, 4.5), 0, rr(0.7, 1.1), rr(0.05, 0.09), GOLD[0], GOLD[1], GOLD[2], 0, 0.6, 0);
  }
  emitRing(x, y, 0.5, 0.6, 5.2, GOLD, 0.6);
  emitRing(x, y - 0.4, 0.5, 0.5, 3.8, GOLD_PALE, 0.7, true, 2.2);
  emitRing(x, y, 0.5, 0.4, 3.0, GOLD, 0.45, true, 1.2);
  emitFlash(x, y, 0.8, 4.4, 1.3, [GOLD[0] * 0.55, GOLD[1] * 0.5, GOLD[2] * 0.4], 0.45);
}

/** Ring pulse around the player when the combo multiplier reaches x2..x5. */
export function emitCombo(whole: number) {
  const p = sim.player;
  const c = COMBO_COL[Math.min(COMBO_COL.length - 1, Math.max(0, whole - 2))];
  emitRing(p.visualX, p.y, 0.55, 0.55, 3.4 + whole * 0.2, c, 0.55);
  emitRing(p.visualX, p.y, 0.55, 0.4, 2.2 + whole * 0.15, c, 0.4);
  emitRing(p.visualX, p.y - 0.2, 0.5, 0.6, 3.0, c, 0.5, true, 1.0);
  burst(shards, M_SPARK, cnt(6 + whole * 2), p.visualX, p.y, 0.6, 0.4, [2.5, 5], 0.5, [0.35, 0.6], [0.04, 0.07], () => c, 0, 1.4, 0);
}

export function emitDeath(x: number, y: number) {
  burst(shards, M_SHARD, cnt(20), x, y, 0.5, 0.6, [3, 9], 1.5, [0.5, 1.0], [0.08, 0.17], (k) => (k % 2 ? EMBER_RED : FIRE_MID), -8, 0.8, 16);
  emitRing(x, y, 0.6, 0.6, 6, [2.2, 2.0, 1.8], 0.4);
  emitFlash(x, y, 0.8, 4, 1.4, FIRE_CORE, 0.3);
}

export function emitDash() {
  const p = sim.player;
  emitRing(p.visualX, p.y + 0.2, 0.5, 0.45, 3.0, hex(OBJECT.dashTrail, 1.7), 0.3);
}

/** Accent-coloured motes drifting up through the shaft on biome arrival. */
export function emitBiomeMotes(c: readonly [number, number, number]) {
  const p = sim.player;
  for (let k = 0, n = cnt(46); k < n; k++) {
    put(shards, M_SPARK, rr(-4.8, 4.8), p.y + rr(-9, 3), rr(0.1, 0.8), rr(-0.2, 0.2), rr(1.5, 4.5), 0, rr(1.0, 1.6), rr(0.03, 0.07), c[0], c[1], c[2], 0, 0.3, 0);
  }
}

// ---------------------------------------------------------------- update

function updatePool(p: Pool, dt: number) {
  for (let i = p.n - 1; i >= 0; i--) {
    p.life[i] -= dt;
    if (p.life[i] <= 0) {
      p.free(i);
      continue;
    }
    if (p.home[i] > 0) {
      p.hd[i] -= dt;
      if (p.hd[i] <= 0) {
        // locals + sqrt (not a scratch object + Math.hypot): no garbage in the per-particle loop
        const dx = homeTarget.x - p.x[i];
        const dy = homeTarget.y - p.y[i];
        const dz = homeTarget.z - p.z[i];
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz) + 1e-4;
        if (d < 0.5) {
          p.free(i);
          continue;
        }
        const a = (48 + (0.7 - Math.min(0.7, p.life[i])) * 90) * dt;
        p.vx[i] += (dx / d) * a;
        p.vy[i] += (dy / d) * a;
        p.vz[i] += (dz / d) * a;
      }
    }
    p.vy[i] += p.grav[i] * dt;
    const k = Math.max(0, 1 - p.drag[i] * dt);
    p.vx[i] *= k; p.vy[i] *= k; p.vz[i] *= k;
    p.x[i] += p.vx[i] * dt; p.y[i] += p.vy[i] * dt; p.z[i] += p.vz[i] * dt;
    p.rx[i] += p.wx[i] * dt; p.ry[i] += p.wy[i] * dt; p.rz[i] += p.wz[i] * dt;
  }
}

export function updateVfx(dt: number) {
  for (let i = 0; i < ALL_POOLS.length; i++) updatePool(ALL_POOLS[i], dt);
}
