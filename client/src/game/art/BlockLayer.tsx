import { useEffect, useMemo } from 'react';
import { useFrame } from '../perf';
import * as THREE from 'three';
import { sim, getCurrentRow } from '../sim/simulation';
import { useGameStore } from '../useGameStore';
import { addSimEventListener } from '../session';
import { fxGeneration } from '../fx';
import { LANE_COUNT, BlockType, getLaneX, getRowY, ROW_SPACING } from '../constants';
import { OBJECT } from './palette';
import { BIOME_COLORS, createBiomeBlend, getBiomeBlend, pickBiome } from './biome';
import { buildBlockModels, type KindModel } from './blockModels';
import { buildPowerModels } from './powerModels';
import { hash3, hashByte } from './rng';
import { getTierParams, onTierChange } from './quality';
import type { ArtMaterial } from './materials';
import { makeHullGeometry } from './outline';

const CAP = 260;
const VIS_BEHIND = 5;
const VIS_AHEAD = 31;

interface Slot {
  mesh: THREE.InstancedMesh;
  count: number;
  /** instance ranges written this frame (matrix / colour), uploaded via updateRanges */
  mLo: number;
  mHi: number;
  cLo: number;
  cHi: number;
}

/** Animated pickup kinds (per-frame rewrite); power-ups are A_PU + 0..3 (shield, magnet, speed, drill). */
const A_GEM = 0;
const A_TNT = 1;
const A_LAVA = 2;
const A_PU = 3;
const PU_KEYS = ['shield', 'magnet', 'speed', 'drill'] as const;
const ANIM_CAP = 256;

function makeInstanced(geo: THREE.BufferGeometry, mat: THREE.Material, colors: boolean): Slot {
  const mesh = new THREE.InstancedMesh(geo, mat, CAP);
  mesh.frustumCulled = false;
  mesh.count = 0;
  mesh.visible = false;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  if (colors) {
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(CAP * 3), 3);
    mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
  }
  return { mesh, count: 0, mLo: CAP, mHi: 0, cLo: CAP, cHi: 0 };
}

/**
 * Models, materials and instanced meshes of the block layer. Built once and reused by every run:
 * rebuilding them per run cost ~90 ms (4x CPU throttle) at the cut into the game and re-uploaded
 * every geometry. (The meshes are <primitive>s, which R3F never disposes.)
 */
function buildBlockArt() {
  const models = buildBlockModels();
  const power = buildPowerModels();
  const slots: Slot[] = [];
  const base: Record<string, number> = {};
  // thin near-black outline hulls behind every HARD rock: keeps it the darkest, most separated shape in every biome
  const hullMat = new THREE.MeshBasicMaterial({ color: '#06070b', side: THREE.BackSide });
  const hullSlots = models.hard.geos.map((g) => makeInstanced(makeHullGeometry(g, 0.05), hullMat, false));
  const add = (key: string, m: KindModel) => {
    base[key] = slots.length;
    for (const g of m.geos) slots.push(makeInstanced(g, m.material, true));
  };
  add('soft', models.soft);
  add('hard', models.hard);
  add('cracked', models.cracked);
  add('gem', models.gem);
  add('tnt', models.tnt);
  add('lava', models.lava);
  const puKeys = ['shield', 'magnet', 'speed', 'drill'] as const;
  for (const k of puKeys) {
    base[k] = slots.length;
    slots.push(makeInstanced(power[k], power.material, false));
  }
  base.hull = slots.length;
  for (const h of hullSlots) slots.push(h);
  base.ring = slots.length;
  const ringMat = new THREE.MeshBasicMaterial({
    map: power.ringTexture,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
    fog: false,
  });
  const ringGeo = new THREE.PlaneGeometry(1.5, 1.5);
  const ring = makeInstanced(ringGeo, ringMat, true);
  ring.mesh.renderOrder = 5;
  slots.push(ring);
  // Shadow casters get their own depth material: three's shared default depth material would otherwise
  // flip between the instanced blocks and the (non-instanced) player tool every shadow pass, forcing a
  // program lookup (getParameters + cache-key build, ~1 KB garbage) per caster draw per frame.
  const instDepth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  for (const key of ['soft', 'hard', 'cracked']) for (let i = 0; i < 4; i++) slots[base[key] + i].mesh.customDepthMaterial = instDepth;
  const materials: ArtMaterial[] = [models.soft.material, models.hard.material, models.cracked.material, models.gem.material, models.tnt.material, models.lava.material, power.material];
  const gemColors = OBJECT.gem.map((h) => new THREE.Color(h));
  const puColors = {
    shield: new THREE.Color(OBJECT.shield).multiplyScalar(1.5),
    magnet: new THREE.Color(OBJECT.magnet).multiplyScalar(1.5),
    speed: new THREE.Color(OBJECT.speed).multiplyScalar(1.5),
    drill: new THREE.Color(OBJECT.drill).multiplyScalar(1.5),
  };
  const dispose = () => {
    for (const s of slots) {
      s.mesh.geometry.dispose();
      s.mesh.dispose();
    }
    materials.forEach((m) => m.dispose());
    ringMat.dispose();
    hullMat.dispose();
    instDepth.dispose();
    power.ringTexture.dispose();
  };
  return {
    models,
    slots,
    base,
    materials,
    gemColors,
    puColors,
    dispose,
    dirty: true,
    row: -1e9,
    gen: -1,
    anim: {
      n: 0,
      kind: new Uint8Array(ANIM_CAP),
      slot: new Uint16Array(ANIM_CAP),
      idx: new Uint16Array(ANIM_CAP),
      ring: new Int16Array(ANIM_CAP),
      x: new Float32Array(ANIM_CAP),
      y: new Float32Array(ANIM_CAP),
      row: new Int32Array(ANIM_CAP),
      lane: new Uint8Array(ANIM_CAP),
      a: new Float32Array(ANIM_CAP),
    },
    tmp: {
      mat: new THREE.Matrix4(),
      pos: new THREE.Vector3(),
      quat: new THREE.Quaternion(),
      euler: new THREE.Euler(),
      scale: new THREE.Vector3(),
      color: new THREE.Color(),
      blend: createBiomeBlend(),
      pBlend: createBiomeBlend(),
    },
  };
}
let cachedBlockArt: ReturnType<typeof buildBlockArt> | null = null;
/** The BlockArt art (built once per session, kept across runs). */
export function getBlockArt() {
  return (cachedBlockArt ??= buildBlockArt());
}

/** Instanced, flat-shaded block models + pickups. One InstancedMesh per kind/variant. */
export default function BlockLayer() {
  const ctx = useMemo(getBlockArt, []);

  useEffect(() => {
    const applyShadows = () => {
      const q = getTierParams().shadows;
      for (const key of ['soft', 'hard', 'cracked']) {
        for (let i = 0; i < 4; i++) {
          const s = ctx.slots[ctx.base[key] + i];
          if (s) {
            s.mesh.castShadow = q;
            s.mesh.receiveShadow = q;
          }
        }
      }
    };
    applyShadows();
    const off = onTierChange(applyShadows);
    // a fresh mount (new run) rebuilds the instance buffers on its first frame
    ctx.dirty = true;
    ctx.row = -1e9;
    // cached across runs (getBlockArt): not disposed on unmount
    return off;
  }, [ctx]);

  // Blocks are static in world space: the instance buffers are rebuilt only when the visible row window
  // moves, a block breaks (sim event) or a new run starts. In between, only the few animated pickups
  // (gems, TNT, lava, power-ups + rings) are rewritten, and only their instance ranges are uploaded.
  useEffect(
    () =>
      addSimEventListener((e) => {
        if (e.type === 'blockBroken' || e.type === 'revived') ctx.dirty = true;
      }),
    [ctx],
  );

  useFrame((state) => {
    const store = useGameStore.getState();
    if (store.phase !== 'playing' || store.paused) return;
    const t = state.clock.elapsedTime;
    const { slots, base, tmp, gemColors, puColors, models, materials, anim } = ctx;
    const grid = sim.grid;
    const currentRow = getCurrentRow();

    // Per-frame material state (shared by every instance of a kind)
    const pb = getBiomeBlend(-sim.player.y / ROW_SPACING, tmp.pBlend);
    for (let i = 0; i < materials.length; i++) {
      materials[i].art.uTime.value = t;
      materials[i].art.uRim.value.copy(pb.hardRim);
    }
    models.tnt.material.art.uEmit.value = 0.2 + 0.14 * Math.sin(t * 8);
    models.tnt.material.art.uGlow.value = 1.5 + 0.7 * Math.sin(t * 8);

    const rebuild = ctx.dirty || currentRow !== ctx.row || ctx.gen !== fxGeneration.n;
    if (rebuild) {
      ctx.dirty = false;
      ctx.row = currentRow;
      ctx.gen = fxGeneration.n;
      for (let i = 0; i < slots.length; i++) slots[i].count = 0;
      anim.n = 0;
      for (let row = currentRow - VIS_BEHIND; row <= currentRow + VIS_AHEAD; row++) {
        if (!grid.hasRow(row)) continue;
        const y = getRowY(row);
        const bl = getBiomeBlend(row, tmp.blend);
        for (let lane = 0; lane < LANE_COUNT; lane++) {
          const block = grid.get(lane, row);
          if (!block || block.broken) continue;
          const x = getLaneX(lane);
          const h = hash3(lane, row, 7);
          const j0 = hashByte(h, 0) - 0.5;
          const j1 = hashByte(h, 1) - 0.5;
          const j2 = hashByte(h, 2);
          const j3 = hashByte(h, 3);
          const v4 = h % 4;
          switch (block.type) {
            case BlockType.SOFT: {
              const pal = BIOME_COLORS[pickBiome(bl, hashByte(hash3(lane, row, 13), 0))];
              tmp.color.copy(pal.soft).lerp(pal.softAlt, j2).multiplyScalar(0.92 + j3 * 0.16);
              push(slots[base.soft + v4], x, y, 0, j1 * 0.08, j0 * 0.1, j0 * 0.1, 1 + j1 * 0.06, 1 + j0 * 0.06, 1 + j1 * 0.1, tmp.color);
              break;
            }
            case BlockType.HARD: {
              // darkest thing on screen in every biome: body well below the biome's own hard colour, cold rim stays
              const pal = BIOME_COLORS[pickBiome(bl, hashByte(hash3(lane, row, 13), 0))];
              tmp.color.copy(pal.hard).multiplyScalar((0.9 + j3 * 0.2) * 0.55);
              push(slots[base.hard + v4], x, y, 0, j1 * 0.1, j0 * 0.14, j0 * 0.12, 1 + j1 * 0.05, 1 + j0 * 0.05, 1, tmp.color);
              push(slots[base.hull + v4], x, y, 0, j1 * 0.1, j0 * 0.14, j0 * 0.12, 1 + j1 * 0.05, 1 + j0 * 0.05, 1, null);
              break;
            }
            case BlockType.CRACKED: {
              tmp.color.setRGB(1, 1, 1).multiplyScalar((0.92 + j3 * 0.12) * 0.62);
              push(slots[base.cracked + v4], x, y, 0, 0, j0 * 0.06, j0 * 0.06, 1, 1, 1, tmp.color);
              break;
            }
            case BlockType.GEM: {
              const w = hashByte(h, 2);
              const tint = w < 0.45 ? 0 : w < 0.75 ? 1 : w < 0.92 ? 2 : 3;
              const sl = base.gem + ((h >>> 8) & 3);
              addAnim(A_GEM, sl, slots[sl].count, -1, x, y, row, lane, j3);
              tmp.color.copy(gemColors[tint]);
              push(slots[sl], x, y, 0.05, 0, 0, 0, 1, 1, 1, tmp.color);
              break;
            }
            case BlockType.TNT: {
              const sl = base.tnt + (h & 1);
              addAnim(A_TNT, sl, slots[sl].count, -1, x, y, row, lane, j0);
              tmp.color.setRGB(1, 1, 1);
              push(slots[sl], x, y, 0, 0, j0 * 0.2, j0 * 0.08, 1, 1, 1, tmp.color);
              break;
            }
            case BlockType.LAVA: {
              const sl = base.lava + (h & 1);
              addAnim(A_LAVA, sl, slots[sl].count, -1, x, y, row, lane, 0);
              tmp.color.setRGB(1, 1, 1);
              push(slots[sl], x, y, 0, 0, 0, 0, 1, 1, 1, tmp.color);
              break;
            }
            case BlockType.POWERUP_SHIELD:
            case BlockType.POWERUP_MAGNET:
            case BlockType.POWERUP_SPEED:
            case BlockType.POWERUP_DRILL: {
              const k = block.type === BlockType.POWERUP_SHIELD ? 0 : block.type === BlockType.POWERUP_MAGNET ? 1 : block.type === BlockType.POWERUP_SPEED ? 2 : 3;
              const sl = base[PU_KEYS[k]];
              const ring = slots[base.ring];
              if (slots[sl].count >= CAP || ring.count >= CAP) break;
              addAnim(A_PU + k, sl, slots[sl].count, ring.count, x, y, row, lane, 0);
              push(slots[sl], x, y, 0, 0, 0, 0, 1, 1, 1, null);
              push(ring, x, y, 0, 0, 0, 0, 1, 1, 1, puColors[PU_KEYS[k]]);
              break;
            }
          }
        }
      }
    }

    // Animated pickups: rewrite their matrices / colours every frame.
    for (let i = 0; i < anim.n; i++) {
      const slot = slots[anim.slot[i]];
      const idx = anim.idx[i];
      const x = anim.x[i];
      const y = anim.y[i];
      const row = anim.row[i];
      const lane = anim.lane[i];
      const a = anim.a[i];
      switch (anim.kind[i]) {
        case A_GEM: {
          const bob = Math.sin(t * 2.2 + row * 0.7 + lane) * 0.07;
          put(slot, idx, x, y + bob, 0.05, 0, t * 1.3 + a * 6.28, Math.sin(t * 1.7 + row) * 0.08, 1, 1, 1);
          break;
        }
        case A_TNT: {
          const pulse = 1 + Math.sin(t * 8 + row * 1.3) * 0.025;
          put(slot, idx, x, y, 0, 0, a * 0.2, a * 0.08, pulse, pulse, pulse);
          break;
        }
        case A_LAVA: {
          const k = 0.82 + 0.22 * Math.sin(t * 2.4 + row * 0.9 + lane * 1.7);
          tmp.color.setRGB(k, k, k);
          slot.mesh.setColorAt(idx, tmp.color);
          markColor(slot, idx);
          break;
        }
        default: {
          const key = anim.kind[i] - A_PU;
          const bob = Math.sin(t * 2.5 + row) * 0.08;
          const yaw = key === 3 ? t * 5 + row : Math.sin(t * 1.8 + row) * 0.45;
          const s = 1.65;
          // tilt towards the (high) camera so the icon face is readable from above
          put(slot, idx, x, y + bob, 0.15, -0.6, yaw, key === 2 ? -0.12 : 0, s, s, s);
          const rp = 1 + Math.sin(t * 3 + row) * 0.05;
          put(slots[base.ring], anim.ring[i], x, y + bob * 0.5, -0.12, 0, 0, 0, rp * 1.15, rp * 1.15, 1);
        }
      }
    }

    for (let i = 0; i < slots.length; i++) {
      const s = slots[i];
      const m = s.mesh;
      if (rebuild) {
        m.count = s.count;
        m.visible = s.count > 0;
        s.mLo = 0;
        s.mHi = s.count;
        s.cLo = 0;
        s.cHi = m.instanceColor ? s.count : 0;
      }
      if (s.mHi > s.mLo) {
        m.instanceMatrix.clearUpdateRanges();
        m.instanceMatrix.addUpdateRange(s.mLo * 16, (s.mHi - s.mLo) * 16);
        m.instanceMatrix.needsUpdate = true;
      }
      if (m.instanceColor && s.cHi > s.cLo) {
        m.instanceColor.clearUpdateRanges();
        m.instanceColor.addUpdateRange(s.cLo * 3, (s.cHi - s.cLo) * 3);
        m.instanceColor.needsUpdate = true;
      }
      s.mLo = s.cLo = CAP;
      s.mHi = s.cHi = 0;
    }

    function push(slot: Slot, x: number, y: number, z: number, rx: number, ry: number, rz: number, sx: number, sy: number, sz: number, c: THREE.Color | null) {
      if (slot.count >= CAP) return;
      compose(x, y, z, rx, ry, rz, sx, sy, sz);
      slot.mesh.setMatrixAt(slot.count, tmp.mat);
      if (c) slot.mesh.setColorAt(slot.count, c);
      slot.count++;
    }
    function put(slot: Slot, idx: number, x: number, y: number, z: number, rx: number, ry: number, rz: number, sx: number, sy: number, sz: number) {
      compose(x, y, z, rx, ry, rz, sx, sy, sz);
      slot.mesh.setMatrixAt(idx, tmp.mat);
      if (idx < slot.mLo) slot.mLo = idx;
      if (idx + 1 > slot.mHi) slot.mHi = idx + 1;
    }
    function markColor(slot: Slot, idx: number) {
      if (idx < slot.cLo) slot.cLo = idx;
      if (idx + 1 > slot.cHi) slot.cHi = idx + 1;
    }
    function compose(x: number, y: number, z: number, rx: number, ry: number, rz: number, sx: number, sy: number, sz: number) {
      tmp.pos.set(x, y, z);
      tmp.euler.set(rx, ry, rz);
      tmp.quat.setFromEuler(tmp.euler);
      tmp.scale.set(sx, sy, sz);
      tmp.mat.compose(tmp.pos, tmp.quat, tmp.scale);
    }
    function addAnim(kind: number, slot: number, idx: number, ring: number, x: number, y: number, row: number, lane: number, a: number) {
      if (anim.n >= ANIM_CAP || idx >= CAP) return;
      const i = anim.n++;
      anim.kind[i] = kind;
      anim.slot[i] = slot;
      anim.idx[i] = idx;
      anim.ring[i] = ring;
      anim.x[i] = x;
      anim.y[i] = y;
      anim.row[i] = row;
      anim.lane[i] = lane;
      anim.a[i] = a;
    }
  });

  return (
    <group>
      {ctx.slots.map((s, i) => (
        <primitive key={i} object={s.mesh} />
      ))}
    </group>
  );
}
