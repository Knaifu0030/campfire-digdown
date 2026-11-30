import { useEffect, useMemo } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { sim, getCurrentRow } from '../sim/simulation';
import { useGameStore } from '../useGameStore';
import { LANE_COUNT, BlockType, getLaneX, getRowY, ROW_SPACING } from '../constants';
import { OBJECT } from './palette';
import { BIOME_COLORS, createBiomeBlend, getBiomeBlend, pickBiome } from './biome';
import { buildBlockModels, type KindModel } from './blockModels';
import { buildPowerModels } from './powerModels';
import { hash3, hashByte } from './rng';
import { getQuality } from './quality';
import type { ArtMaterial } from './materials';
import { makeHullGeometry } from './outline';

const CAP = 260;
const VIS_BEHIND = 5;
const VIS_AHEAD = 31;

interface Slot {
  mesh: THREE.InstancedMesh;
  count: number;
}

function makeInstanced(geo: THREE.BufferGeometry, mat: THREE.Material, colors: boolean): Slot {
  const mesh = new THREE.InstancedMesh(geo, mat, CAP);
  mesh.frustumCulled = false;
  mesh.count = 0;
  if (colors) mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(CAP * 3), 3);
  return { mesh, count: 0 };
}

/** Instanced, flat-shaded block models + pickups. One InstancedMesh per kind/variant. */
export default function BlockLayer() {
  const ctx = useMemo(() => {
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
  }, []);

  useEffect(() => {
    const q = getQuality() === 'high';
    for (const key of ['soft', 'hard', 'cracked']) {
      const n = key === 'soft' || key === 'hard' || key === 'cracked' ? 4 : 0;
      for (let i = 0; i < n; i++) {
        const s = ctx.slots[ctx.base[key] + i];
        if (s) {
          s.mesh.castShadow = q;
          s.mesh.receiveShadow = q;
        }
      }
    }
    return ctx.dispose;
  }, [ctx]);

  useFrame((state) => {
    const store = useGameStore.getState();
    if (store.phase !== 'playing' || store.paused) return;
    const t = state.clock.elapsedTime;
    const { slots, base, tmp, gemColors, puColors, models, materials } = ctx;
    const grid = sim.grid;
    const currentRow = getCurrentRow();
    for (let i = 0; i < slots.length; i++) slots[i].count = 0;

    // Per-frame material state (shared by every instance of a kind)
    const pb = getBiomeBlend(-sim.player.y / ROW_SPACING, tmp.pBlend);
    for (let i = 0; i < materials.length; i++) {
      materials[i].art.uTime.value = t;
      materials[i].art.uRim.value.copy(pb.hardRim);
    }
    models.tnt.material.art.uEmit.value = 0.2 + 0.14 * Math.sin(t * 8);
    models.tnt.material.art.uGlow.value = 1.5 + 0.7 * Math.sin(t * 8);

    const push = (slot: Slot, x: number, y: number, z: number, rx: number, ry: number, rz: number, sx: number, sy: number, sz: number, c: THREE.Color | null) => {
      if (slot.count >= CAP) return;
      tmp.pos.set(x, y, z);
      tmp.euler.set(rx, ry, rz);
      tmp.quat.setFromEuler(tmp.euler);
      tmp.scale.set(sx, sy, sz);
      tmp.mat.compose(tmp.pos, tmp.quat, tmp.scale);
      slot.mesh.setMatrixAt(slot.count, tmp.mat);
      if (c) slot.mesh.setColorAt(slot.count, c);
      slot.count++;
    };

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
        const pal = BIOME_COLORS[pickBiome(bl, hashByte(hash3(lane, row, 13), 0))];
        switch (block.type) {
          case BlockType.SOFT: {
            tmp.color.copy(pal.soft).lerp(pal.softAlt, j2).multiplyScalar(0.92 + j3 * 0.16);
            push(slots[base.soft + v4], x, y, 0, j1 * 0.08, j0 * 0.1, j0 * 0.1, 1 + j1 * 0.06, 1 + j0 * 0.06, 1 + j1 * 0.1, tmp.color);
            break;
          }
          case BlockType.HARD: {
            // darkest thing on screen in every biome: body well below the biome's own hard colour, cold rim stays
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
            tmp.color.copy(gemColors[tint]);
            const bob = Math.sin(t * 2.2 + row * 0.7 + lane) * 0.07;
            push(slots[base.gem + ((h >>> 8) & 3)], x, y + bob, 0.05, 0, t * 1.3 + j3 * 6.28, Math.sin(t * 1.7 + row) * 0.08, 1, 1, 1, tmp.color);
            break;
          }
          case BlockType.TNT: {
            const pulse = 1 + Math.sin(t * 8 + row * 1.3) * 0.025;
            tmp.color.setRGB(1, 1, 1);
            push(slots[base.tnt + (h & 1)], x, y, 0, 0, j0 * 0.2, j0 * 0.08, pulse, pulse, pulse, tmp.color);
            break;
          }
          case BlockType.LAVA: {
            const k = 0.82 + 0.22 * Math.sin(t * 2.4 + row * 0.9 + lane * 1.7);
            tmp.color.setRGB(k, k, k);
            push(slots[base.lava + (h & 1)], x, y, 0, 0, 0, 0, 1, 1, 1, tmp.color);
            break;
          }
          case BlockType.POWERUP_SHIELD:
          case BlockType.POWERUP_MAGNET:
          case BlockType.POWERUP_SPEED:
          case BlockType.POWERUP_DRILL: {
            const key =
              block.type === BlockType.POWERUP_SHIELD ? 'shield'
              : block.type === BlockType.POWERUP_MAGNET ? 'magnet'
              : block.type === BlockType.POWERUP_SPEED ? 'speed'
              : 'drill';
            const bob = Math.sin(t * 2.5 + row) * 0.08;
            const yaw = key === 'drill' ? t * 5 + row : Math.sin(t * 1.8 + row) * 0.45;
            const s = 1.65;
            // tilt towards the (high) camera so the icon face is readable from above
            push(slots[base[key]], x, y + bob, 0.15, -0.6, yaw, key === 'speed' ? -0.12 : 0, s, s, s, null);
            const rp = 1 + Math.sin(t * 3 + row) * 0.05;
            tmp.color.copy(puColors[key]);
            push(slots[base.ring], x, y + bob * 0.5, -0.12, 0, 0, 0, rp * 1.15, rp * 1.15, 1, tmp.color);
            break;
          }
        }
      }
    }

    for (let i = 0; i < slots.length; i++) {
      const s = slots[i];
      s.mesh.count = s.count;
      s.mesh.instanceMatrix.needsUpdate = true;
      if (s.mesh.instanceColor) s.mesh.instanceColor.needsUpdate = true;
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
