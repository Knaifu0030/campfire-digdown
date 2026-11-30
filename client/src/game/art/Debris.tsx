import { useEffect, useMemo } from 'react';
import { sessionAsset } from './sessionAsset';
import { useFrame } from '../perf';
import * as THREE from 'three';
import { useGameStore } from '../useGameStore';
import { addSimEventListener } from '../session';
import type { SimEvent } from '../sim/events';
import { BlockType, getLaneX, getRowY } from '../constants';
import { createBiomeBlend, getBiomeBlend } from './biome';
import { OBJECT } from './palette';
import { finish, jitter, merge } from './geo';
import { makeArtMaterial } from './materials';
import { getTierParams } from './quality';
import { viewDt } from '../timeScale';
import { makeRng } from './rng';
import { uploadRange, writeEulerTRS } from './instancing';

const POOL = 200;

function chunkGeo(seed: number): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(0.5, 0);
  g.scale(1, 0.8 + (seed % 3) * 0.12, 0.7);
  jitter(g, 0.12, seed);
  return finish(g, { hi: 1.3, lo: 0.7, facet: 0.1, seed });
}

/** Pooled low-poly rubble: tumbling, shrinking chunks in the broken block's colour. */
export default function Debris() {
  const ctx = useMemo(() => sessionAsset('debris', () => {
    const geo = merge([chunkGeo(1)]);
    const mat = makeArtMaterial({ roughness: 0.9 });
    const mesh = new THREE.InstancedMesh(geo, mat, POOL);
    mesh.frustumCulled = false;
    mesh.count = 0;
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(POOL * 3), 3);
    const d = {
      x: new Float32Array(POOL), y: new Float32Array(POOL), z: new Float32Array(POOL),
      vx: new Float32Array(POOL), vy: new Float32Array(POOL), vz: new Float32Array(POOL),
      rx: new Float32Array(POOL), ry: new Float32Array(POOL), rz: new Float32Array(POOL),
      wx: new Float32Array(POOL), wy: new Float32Array(POOL), wz: new Float32Array(POOL),
      life: new Float32Array(POOL), maxLife: new Float32Array(POOL), size: new Float32Array(POOL),
      r: new Float32Array(POOL), g: new Float32Array(POOL), b: new Float32Array(POOL),
    };
    return {
      geo, mat, mesh, d,
      alive: 0,
      next: 0,
      rnd: makeRng(1234),
      tmp: {
        mat: new THREE.Matrix4(), pos: new THREE.Vector3(), quat: new THREE.Quaternion(),
        euler: new THREE.Euler(), scale: new THREE.Vector3(), color: new THREE.Color(),
        blend: createBiomeBlend(),
      },
    };
  }), []);

  useEffect(() => {
    const { d, rnd, tmp } = ctx;
    const spawn = (lane: number, row: number, c1: THREE.Color, c2: THREE.Color | null, n: number, power: number) => {
      const count = getTierParams().fxScale < 1 ? Math.max(2, n >> 1) : n;
      const x0 = getLaneX(lane);
      const y0 = getRowY(row);
      for (let i = 0; i < count; i++) {
        const k = ctx.next;
        ctx.next = (ctx.next + 1) % POOL;
        const a = rnd() * Math.PI * 2;
        const sp = (1.2 + rnd() * 2.6) * power;
        d.x[k] = x0 + (rnd() - 0.5) * 0.7;
        d.y[k] = y0 + (rnd() - 0.5) * 0.7;
        d.z[k] = (rnd() - 0.3) * 0.5;
        d.vx[k] = Math.cos(a) * sp;
        d.vy[k] = Math.abs(Math.sin(a)) * sp * 0.8 + 1.2;
        d.vz[k] = rnd() * sp * 0.9;
        d.rx[k] = rnd() * 6; d.ry[k] = rnd() * 6; d.rz[k] = rnd() * 6;
        d.wx[k] = (rnd() - 0.5) * 14; d.wy[k] = (rnd() - 0.5) * 14; d.wz[k] = (rnd() - 0.5) * 14;
        d.maxLife[k] = d.life[k] = 0.55 + rnd() * 0.55;
        d.size[k] = 0.1 + rnd() * 0.13;
        const c = c2 && rnd() < 0.4 ? c2 : c1;
        const br = 0.85 + rnd() * 0.3;
        d.r[k] = c.r * br; d.g[k] = c.g * br; d.b[k] = c.b * br;
      }
    };
    const crackedC = new THREE.Color(OBJECT.crackedBase);
    const crackedL = new THREE.Color(OBJECT.crackedLines);
    const tntC = new THREE.Color(OBJECT.tntBody);
    const tntB = new THREE.Color(OBJECT.tntBand);
    const onEvent = (e: SimEvent) => {
      switch (e.type) {
        case 'blockBroken': {
          const bl = getBiomeBlend(e.row, tmp.blend);
          if (e.blockType === BlockType.SOFT) spawn(e.lane, e.row, bl.soft, bl.softAlt, 7, 1);
          else if (e.blockType === BlockType.HARD) spawn(e.lane, e.row, bl.hard, bl.hardRim, 6, 1.2);
          break;
        }
        case 'crackedSmashed':
          spawn(e.lane, e.row, crackedC, crackedL, 8, 1.5);
          break;
        case 'tntExploded':
          spawn(e.lane, e.row, tntC, tntB, 8, 2);
          break;
      }
    };
    return addSimEventListener(onEvent);
  }, [ctx]);

  // session asset (reused by every run): clear the previous run's rubble instead of disposing
  useEffect(() => {
    ctx.d.life.fill(0);
    ctx.mesh.count = 0;
  }, [ctx]);

  useFrame((state, delta) => {
    const store = useGameStore.getState();
    if (store.phase !== 'playing' && store.phase !== 'gameover') return;
    const dt = viewDt(delta);
    const { d, mesh } = ctx;
    ctx.mat.art.uTime.value = state.clock.elapsedTime;
    const ma = mesh.instanceMatrix.array as Float32Array;
    const ca = mesh.instanceColor!.array as Float32Array;
    const prev = mesh.count;
    let n = 0;
    for (let k = 0; k < POOL; k++) {
      if (d.life[k] <= 0) continue;
      d.life[k] -= dt;
      if (d.life[k] <= 0) continue;
      d.vy[k] -= 14 * dt;
      d.x[k] += d.vx[k] * dt;
      d.y[k] += d.vy[k] * dt;
      d.z[k] += d.vz[k] * dt;
      d.rx[k] += d.wx[k] * dt; d.ry[k] += d.wy[k] * dt; d.rz[k] += d.wz[k] * dt;
      const lr = d.life[k] / d.maxLife[k];
      const s = d.size[k] * (lr < 0.35 ? lr / 0.35 : 1);
      writeEulerTRS(ma, n * 16, d.x[k], d.y[k], d.z[k], d.rx[k], d.ry[k], d.rz[k], s, s, s);
      ca[n * 3] = d.r[k];
      ca[n * 3 + 1] = d.g[k];
      ca[n * 3 + 2] = d.b[k];
      n++;
    }
    mesh.count = n;
    if (n === 0 && prev === 0) return;
    uploadRange(mesh.instanceMatrix, n);
    uploadRange(mesh.instanceColor!, n);
  });

  return <primitive object={ctx.mesh} />;
}
