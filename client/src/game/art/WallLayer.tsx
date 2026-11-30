import { useEffect, useMemo } from 'react';
import { useFrame } from '../perf';
import * as THREE from 'three';
import { getCurrentRow } from '../sim/simulation';
import { useGameStore } from '../useGameStore';
import { fxGeneration } from '../fx';
import { ROW_SPACING, getRowY } from '../constants';
import type { ArtMaterial } from './materials';
import { BIOMES } from './palette';
import { BIOME_COLORS, createBiomeBlend, getBiomeBlend, pickBiome } from './biome';
import { buildProps, buildWallModels, WALL_INNER, WALL_OUTER, type PropKind } from './wallModels';
import { hash3, hashByte } from './rng';
import { getTierParams } from './quality';

const CAP = 300;
/** Wall inner face x. Lane blocks end at 4.45, so rock never intrudes into lane space. */
const WALL_X = 4.68;
const ROWS_BEHIND = 9;
const ROWS_AHEAD = 36;
const TAU = Math.PI * 2;

interface Slot {
  mesh: THREE.InstancedMesh;
  count: number;
}

function slot(geo: THREE.BufferGeometry, mat: THREE.Material): Slot {
  const mesh = new THREE.InstancedMesh(geo, mat, CAP);
  mesh.frustumCulled = false;
  mesh.count = 0;
  mesh.visible = false;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(CAP * 3), 3);
  mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
  return { mesh, count: 0 };
}

/** Per-biome weighted prop tables: [kind, cumulative weight]. */
const PROP_TABLE: Record<string, [PropKind, number][]> = {
  soil: [['root', 0.35], ['pebble', 0.7], ['moss', 1]],
  stone: [['spike', 0.4], ['moss', 0.75], ['pebble', 1]],
  magma: [['vent', 0.55], ['spike', 0.8], ['pebble', 1]],
  crystal: [['crystal', 0.72], ['pebble', 0.86], ['spike', 1]],
};

/** Wall/prop models and instanced meshes, built once per session and reused by every run (see BlockLayer). */
function buildWallArt() {
  const walls = buildWallModels();
  const props = buildProps();
  const inner = walls.inner.map((side) => side.map((g) => slot(g, walls.material)));
  const outer = walls.outer.map((side) => side.map((g) => slot(g, walls.material)));
  const propSlots = {} as Record<PropKind, Slot>;
  (Object.keys(props) as PropKind[]).forEach((k) => {
    propSlots[k] = slot(props[k].geo, props[k].material);
  });
  const all = [...inner.flat(), ...outer.flat(), ...Object.values(propSlots)];
  const mats = [walls.material, ...Object.values(props).map((p) => p.material)] as (ArtMaterial | THREE.MeshBasicMaterial)[];
  return {
    walls,
    props,
    inner,
    outer,
    propSlots,
    all,
    mats,
    dispose: () => {
      all.forEach((s) => {
        s.mesh.geometry.dispose();
        s.mesh.dispose();
      });
      mats.forEach((m) => m.dispose());
    },
    row: -1e9,
    lowQ: false,
    gen: -1,
    vents: { n: 0, idx: new Uint16Array(CAP), pal: new Uint8Array(CAP), r0: new Float32Array(CAP) },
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
let cachedWallArt: ReturnType<typeof buildWallArt> | null = null;
/** The WallArt art (built once per session, kept across runs). */
export function getWallArt() {
  return (cachedWallArt ??= buildWallArt());
}

/** Irregular rock wall pieces on both sides of the shaft plus biome props. */
export default function WallLayer() {
  const ctx = useMemo(getWallArt, []);

  // cached across runs (getWallArt): not disposed on unmount; a fresh mount rebuilds on its first frame
  useEffect(() => {
    ctx.row = -1e9;
  }, [ctx]);

  useFrame((state) => {
    const store = useGameStore.getState();
    if (store.phase !== 'playing' || store.paused) return;
    const t = state.clock.elapsedTime;
    const { tmp, all, inner, outer, propSlots, vents } = ctx;
    const lowQ = !getTierParams().denseProps;

    const row0 = getCurrentRow();
    const pb = getBiomeBlend(row0, tmp.pBlend);
    (ctx.props.moss.material as ArtMaterial).art.uEmit.value = pb.id === 'stone' ? 0.7 : pb.id === 'soil' ? 0.04 : 0.2;
    // clamped: bright enough to read as crystal, never enough to blow out to white under bloom
    (ctx.props.crystal.material as ArtMaterial).art.uEmit.value = 0.3 + Math.sin(t * 1.6) * 0.05;
    for (let i = 0; i < ctx.mats.length; i++) {
      const m = ctx.mats[i];
      if ('art' in m) m.art.uTime.value = t;
    }

    // The walls only depend on the row window: rebuild the instance buffers when it moves (or the prop
    // density / run changes); otherwise only the magma vents' pulsing colours are rewritten.
    const rebuild = row0 !== ctx.row || lowQ !== ctx.lowQ || ctx.gen !== fxGeneration.n;
    if (rebuild) {
      ctx.row = row0;
      ctx.lowQ = lowQ;
      ctx.gen = fxGeneration.n;
      for (let i = 0; i < all.length; i++) all[i].count = 0;
      vents.n = 0;

      const push = (s: Slot, x: number, y: number, z: number, rx: number, ry: number, rz: number, sx: number, sy: number, sz: number) => {
        if (s.count >= CAP) return;
        tmp.pos.set(x, y, z);
        tmp.euler.set(rx, ry, rz);
        tmp.quat.setFromEuler(tmp.euler);
        tmp.scale.set(sx, sy, sz);
        tmp.mat.compose(tmp.pos, tmp.quat, tmp.scale);
        s.mesh.setMatrixAt(s.count, tmp.mat);
        s.mesh.setColorAt(s.count, tmp.color);
        s.count++;
      };

      // ---- inner wall pieces (one per 2 rows per side) + props
      const kMin = Math.floor((row0 - ROWS_BEHIND) / 2);
      const kMax = Math.ceil((row0 + ROWS_AHEAD) / 2);
      for (let k = kMin; k <= kMax; k++) {
        const bl = getBiomeBlend(k * 2, tmp.blend);
        for (let side = -1; side <= 1; side += 2) {
          const h = hash3(k, side, 11);
          const j = hashByte(h, 0) - 0.5;
          const j1 = hashByte(h, 1);
          const yc = getRowY(k * 2 + 1) + j * 0.3;
          const v = h % 4;
          const shade = 0.82 + hashByte(h, 2) * 0.36;
          tmp.color.copy(bl.wall).multiplyScalar(shade * 0.72);
          push(
            inner[side > 0 ? 1 : 0][v], side * (WALL_X + WALL_INNER.w / 2), yc, WALL_INNER.zc + (j1 - 0.5) * 0.2,
            0, 0, (hashByte(h, 3) - 0.5) * 0.05,
            1, 0.97 + j1 * 0.15, 1,
          );

          // props sit on the rock face, never closer to the lanes than the wall face
          const n = (lowQ ? 1 : 2) + ((h >>> 5) % (lowQ ? 2 : 3));
          for (let p = 0; p < n; p++) {
            const hp = hash3(k, side * (p + 1), 29);
            const r0 = hashByte(hp, 0);
            const r1 = hashByte(hp, 1);
            const r2 = hashByte(hp, 2);
            const r3 = hashByte(hp, 3);
            const pidx = pickBiome(bl, r3 * 0.99 + 0.005);
            const pal = BIOME_COLORS[pidx];
            const table = PROP_TABLE[BIOMES[pidx].id];
            let kind: PropKind = table[table.length - 1][0];
            for (let q = 0; q < table.length; q++) {
              if (r2 <= table[q][1]) {
                kind = table[q][0];
                break;
              }
            }
            const ox = WALL_X + 0.18 + r0 * r0 * 3.0;
            const py = yc + (r1 - 0.5) * 2.2;
            const pz = 0.58 + r3 * 0.12;
            const s = 0.8 + r3 * 0.6;
            switch (kind) {
              case 'root':
                tmp.color.setRGB(0.8 + r0 * 0.4, 0.8 + r0 * 0.4, 0.8 + r0 * 0.4);
                push(propSlots.root, side * ox, py + 0.5, pz, 0.1, (r3 - 0.5) * 0.8, 0, s, s, s);
                break;
              case 'pebble':
                tmp.color.copy(bl.wall).multiplyScalar(1.7 + r1 * 0.5);
                push(propSlots.pebble, side * ox, py, pz - 0.02, 0, r3 * TAU, r0 * TAU, s, s, s);
                break;
              case 'moss':
                tmp.color.copy(pal.wallAccent).multiplyScalar(0.9 + r1 * 0.3);
                push(propSlots.moss, side * ox, py, pz - 0.05, 0, r3 * TAU, 0, s, s, s);
                break;
              case 'spike':
                tmp.color.copy(bl.wall).multiplyScalar(1.5 + r1 * 0.4);
                push(propSlots.spike, side * ox, py, pz - 0.05, 0, side * (0.35 + r3 * 0.3), (r0 - 0.5) * 0.5, s, s * 1.2, s);
                break;
              case 'vent':
                tmp.color.copy(pal.accent).multiplyScalar(1.35 + 0.15 * Math.sin(t * 2 + r0 * 20));
                if (vents.n < CAP && propSlots.vent.count < CAP) {
                  vents.idx[vents.n] = propSlots.vent.count;
                  vents.pal[vents.n] = pidx;
                  vents.r0[vents.n] = r0;
                  vents.n++;
                }
                push(propSlots.vent, side * ox, py, pz + 0.02, 0, 0, (r0 - 0.5) * 1.0, s * 0.6, s * 1.0, 1);
                break;
              case 'crystal':
                tmp.color.copy(pal.wallAccent).multiplyScalar(0.4 + r1 * 0.22);
                push(propSlots.crystal, side * ox, py, pz - 0.05, (r3 - 0.5) * 0.6, side * (0.3 + r0 * 0.3), (r1 - 0.5) * 0.6, s * 1.1, s * 1.1, s * 1.1);
                break;
            }
          }
        }
      }

      // ---- outer, further back layer that fills wide screens
      const OSP = 3.0;
      const yTop = getRowY(row0 - ROWS_BEHIND);
      const yBot = getRowY(row0 + ROWS_AHEAD);
      const mA = Math.floor(-yTop / OSP);
      const mB = Math.ceil(-yBot / OSP);
      for (let m = mA; m <= mB; m++) {
        const bl = getBiomeBlend((m * OSP) / ROW_SPACING, tmp.blend);
        for (let side = -1; side <= 1; side += 2) {
          const h = hash3(m, side, 41);
          const v = h % 2;
          tmp.color.copy(bl.wall).multiplyScalar(0.42 + hashByte(h, 1) * 0.15);
          push(
            outer[side > 0 ? 1 : 0][v], side * (8.2 + WALL_OUTER.w / 2), -m * OSP + (hashByte(h, 0) - 0.5) * 0.6, WALL_OUTER.zc + (hashByte(h, 2) - 0.5) * 0.4,
            0, 0, 0, 1, 1, 1,
          );
        }
      }
    }

    // magma vents pulse
    const vs = propSlots.vent;
    for (let i = 0; i < vents.n; i++) {
      tmp.color.copy(BIOME_COLORS[vents.pal[i]].accent).multiplyScalar(1.35 + 0.15 * Math.sin(t * 2 + vents.r0[i] * 20));
      vs.mesh.setColorAt(vents.idx[i], tmp.color);
    }

    for (let i = 0; i < all.length; i++) {
      const s = all[i];
      const m = s.mesh;
      if (rebuild) {
        m.count = s.count;
        m.visible = s.count > 0;
        m.instanceMatrix.clearUpdateRanges();
        m.instanceMatrix.addUpdateRange(0, s.count * 16);
        m.instanceMatrix.needsUpdate = true;
      }
      if (m.instanceColor && (rebuild || (s === vs && vents.n > 0))) {
        m.instanceColor.clearUpdateRanges();
        m.instanceColor.addUpdateRange(0, s.count * 3);
        m.instanceColor.needsUpdate = true;
      }
    }
  });

  return (
    <group>
      {ctx.all.map((s, i) => (
        <primitive key={i} object={s.mesh} />
      ))}
    </group>
  );
}
