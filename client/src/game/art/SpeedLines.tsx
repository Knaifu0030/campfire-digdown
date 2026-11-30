import { useEffect, useMemo } from 'react';
import { sessionAsset } from './sessionAsset';
import { useFrame } from '../perf';
import * as THREE from 'three';
import { sim } from '../sim/simulation';
import { useGameStore } from '../useGameStore';
import { MAX_SPEED } from '../constants';
import { createBiomeBlend, getBiomeBlend } from './biome';
import { getTierParams } from './quality';
import { isReducedMotion } from './motionPrefs';
import { viewDt } from '../timeScale';
import { uploadRange, writeQuatTRS } from './instancing';

const N = 48;

/**
 * In-scene speed streaks hugging the screen edges. Each streak lives in camera
 * space (so it stays glued to the screen edge regardless of camera pitch/shake)
 * and scrolls upward faster the faster the player falls. Fades in above ~35 %
 * of max speed, full on dash. Hidden under reduced motion.
 */
export default function SpeedLines() {
  const ctx = useMemo(() => sessionAsset('speedlines', () => {
    const geo = new THREE.PlaneGeometry(1, 1);
    const mat = new THREE.MeshBasicMaterial({ toneMapped: false, fog: false, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    const mesh = new THREE.InstancedMesh(geo, mat, N);
    mesh.frustumCulled = false;
    mesh.count = 0;
    mesh.renderOrder = 7;
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(N * 3), 3);
    const nx = new Float32Array(N);
    const ny = new Float32Array(N);
    const dep = new Float32Array(N);
    const spd = new Float32Array(N);
    const len = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      nx[i] = 0;
      ny[i] = -9;
    }
    return {
      geo, mat, mesh, nx, ny, dep, spd, len,
      blend: createBiomeBlend(),
      t: { m: new THREE.Matrix4(), p: new THREE.Vector3(), s: new THREE.Vector3(), c: new THREE.Color(), q: new THREE.Quaternion() },
      intensity: 0,
    };
  }), []);
  // session asset (reused by every run): reset the fade instead of disposing
  useEffect(() => {
    ctx.intensity = 0;
    ctx.mesh.count = 0;
  }, [ctx]);

  useFrame((state, delta) => {
    const store = useGameStore.getState();
    const { mesh, nx, ny, dep, spd, len, t } = ctx;
    if (store.phase !== 'playing' || store.paused) {
      if (store.phase !== 'gameover') mesh.count = 0;
      return;
    }
    const dt = viewDt(delta);
    const p = sim.player;
    const cam = state.camera as THREE.PerspectiveCamera;
    const sp = p.alive ? Math.min(1.3, p.speed / MAX_SPEED + (p.dashActive ? 0.3 : 0)) : 0;
    const target = isReducedMotion() ? 0 : Math.max(0, (sp - 0.35) / 0.65);
    ctx.intensity += (target - ctx.intensity) * Math.min(1, 6 * (delta > 0 ? Math.min(delta, 0.05) : 0.016));
    const I = ctx.intensity;
    const maxN = getTierParams().fxScale < 1 ? N >> 1 : N;
    const active = I < 0.02 ? 0 : Math.max(4, Math.round(maxN * Math.min(1, I)));
    mesh.count = active;
    if (active === 0) return;

    cam.updateMatrixWorld();
    const tanH = Math.tan((cam.fov * Math.PI) / 360);
    const aspect = cam.aspect;
    const accent = getBiomeBlend(-p.y / 1.1, ctx.blend).accent;
    const rate = 1.1 + 2.6 * Math.min(sp, 1.3);
    const me = cam.matrixWorld.elements;
    const cq = cam.quaternion;
    const qx = cq.x, qy = cq.y, qz = cq.z, qw = cq.w;
    const ar = 0.55 + accent.r * 0.9, ag = 0.55 + accent.g * 0.9, ab = 0.55 + accent.b * 0.9;
    const ma = mesh.instanceMatrix.array as Float32Array;
    const ca = mesh.instanceColor!.array as Float32Array;
    for (let i = 0; i < active; i++) {
      if (ny[i] > 1.3 || ny[i] < -1.4) {
        const side = Math.random() < 0.5 ? -1 : 1;
        nx[i] = side * (0.7 + Math.random() * 0.3);
        ny[i] = -1.3 - Math.random() * 0.4 + (ny[i] < -1.4 ? Math.random() * 2.2 : 0);
        dep[i] = 5 + Math.random() * 7;
        spd[i] = 0.7 + Math.random() * 0.6;
        len[i] = 0.12 + Math.random() * 0.16;
      }
      ny[i] += rate * spd[i] * dt;
      const d = dep[i];
      const halfH = d * tanH;
      const halfW = halfH * aspect;
      const L = len[i] * halfH * (0.6 + sp * 1.1);
      const fade = Math.max(0, 1 - Math.pow(Math.abs(ny[i]) / 1.3, 3));
      // camera-space point -> world (cam.matrixWorld is affine)
      const lx = nx[i] * halfW, ly = ny[i] * halfH, lz = -d;
      const wx = me[0] * lx + me[4] * ly + me[8] * lz + me[12];
      const wy = me[1] * lx + me[5] * ly + me[9] * lz + me[13];
      const wz = me[2] * lx + me[6] * ly + me[10] * lz + me[14];
      writeQuatTRS(ma, i * 16, wx, wy, wz, qx, qy, qz, qw, 0.012 * d + 0.012, L, 1);
      const b = fade * Math.min(1, I) * 0.55;
      ca[i * 3] = ar * b;
      ca[i * 3 + 1] = ag * b;
      ca[i * 3 + 2] = ab * b;
    }
    uploadRange(mesh.instanceMatrix, active);
    uploadRange(mesh.instanceColor!, active);
  }, 1);

  return <primitive object={ctx.mesh} />;
}
