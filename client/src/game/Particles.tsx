import { useEffect, useMemo } from 'react';
import { sessionAsset } from './art/sessionAsset';
import { useThree } from '@react-three/fiber';
import { useFrame } from './perf';
import * as THREE from 'three';
import { BlockType } from './constants';
import type { SimEvent } from './sim/events';
import { addSimEventListener } from './session';
import { useGameStore } from './useGameStore';
import { sim } from './sim/simulation';
import { fxGeneration } from './fx';
import { viewDt } from './timeScale';
import { getHudGemPx } from './ui/gemTarget';
import { uploadRange, writeEulerTRS, writeQuatTRS } from './art/instancing';
import {
  M_FLASH, M_PUFF, M_RING_H, M_RING_V, M_SPARK,
  clearVfx, emitCombo, emitCracked, emitDash, emitDeath, emitDigDust, emitGem, emitLava,
  emitNearMiss, emitPowerup, emitRevive, emitShieldBreak, emitTnt,
  flashes, hexes, homeTarget, puffs, rings, shards, updateVfx, type Pool,
} from './vfx';

function radialTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.3, 'rgba(255,255,255,0.55)');
  grad.addColorStop(0.65, 'rgba(255,255,255,0.12)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/**
 * Renders every vfx pool as one InstancedMesh and turns sim events into
 * effects. Block chunks are drawn by art/Debris (not duplicated here); this
 * layer adds dust, shards, rings, flashes, smoke and embers.
 */
export default function Particles() {
  const camera = useThree((s) => s.camera);
  const ctx = useMemo(() => sessionAsset('particles', () => {
    const mkMesh = (geo: THREE.BufferGeometry, mat: THREE.Material, pool: Pool, order: number) => {
      const m = new THREE.InstancedMesh(geo, mat, pool.cap);
      m.frustumCulled = false;
      m.count = 0;
      m.renderOrder = order;
      m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(pool.cap * 3), 3);
      return m;
    };
    const tex = radialTexture();
    const geos = {
      shard: new THREE.TetrahedronGeometry(1, 0),
      puff: new THREE.IcosahedronGeometry(1, 0),
      hex: new THREE.CylinderGeometry(1, 1, 0.12, 6),
      ring: new THREE.RingGeometry(0.9, 1, 12),
      flash: new THREE.PlaneGeometry(2, 2),
    };
    const mats = {
      shard: new THREE.MeshBasicMaterial({ toneMapped: false, fog: false }),
      puff: new THREE.MeshStandardMaterial({ flatShading: true, roughness: 1, metalness: 0, transparent: true, opacity: 0.62, depthWrite: false }),
      hex: new THREE.MeshBasicMaterial({ toneMapped: false, fog: false }),
      // forceSinglePass: three otherwise draws transparent double-sided materials twice (back, then front),
      // flipping material.side + needsUpdate each time (a program lookup per pass, every frame). Additive
      // blending is order-independent, so one pass gives the same image.
      ring: new THREE.MeshBasicMaterial({ toneMapped: false, fog: false, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, forceSinglePass: true }),
      flash: new THREE.MeshBasicMaterial({ map: tex, toneMapped: false, fog: false, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }),
    };
    const meshes = {
      shard: mkMesh(geos.shard, mats.shard, shards, 6),
      puff: mkMesh(geos.puff, mats.puff, puffs, 4),
      hex: mkMesh(geos.hex, mats.hex, hexes, 6),
      ring: mkMesh(geos.ring, mats.ring, rings, 8),
      flash: mkMesh(geos.flash, mats.flash, flashes, 9),
    };
    return {
      geos, mats, meshes, tex,
      t: {
        m: new THREE.Matrix4(), p: new THREE.Vector3(), q: new THREE.Quaternion(), s: new THREE.Vector3(),
        e: new THREE.Euler(), c: new THREE.Color(), d: new THREE.Vector3(), n: new THREE.Vector3(),
        qH: new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0)),
        gen: -1,
      },
    };
  }), []);

  // ctx is a session asset (art/sessionAsset): reused by every run, never disposed

  // Sim events -> effects.
  useEffect(() => {
    let lastWhole = 1;
    const onEvent = (e: SimEvent) => {
      switch (e.type) {
        case 'blockBroken':
          if (e.blockType === BlockType.SOFT) emitDigDust(e.lane, e.row);
          else if (e.blockType === BlockType.LAVA) {
            // dashed / drilled through lava: a small splash (a real touch gets the big one from lavaTouched)
            const p = sim.player;
            if (p.dashActive || sim.powerups.drill > 0 || p.invulnTimer > 0) emitLava(e.lane, e.row, false);
          }
          break;
        case 'gemCollected': emitGem(e.lane, e.row); break;
        case 'tntExploded': emitTnt(e.lane, e.row); break;
        case 'crackedSmashed': emitCracked(e.lane, e.row); break;
        case 'lavaTouched': emitLava(e.lane, e.row, true); break;
        case 'nearMiss': emitNearMiss(e.lane, e.row); break;
        case 'powerupCollected': emitPowerup(e.lane, e.row, e.powerup); break;
        case 'shieldBroken': emitShieldBreak(); break;
        case 'revived': emitRevive(); break;
        case 'dashStarted': emitDash(); break;
        case 'died': emitDeath(e.x, e.y); break;
        case 'comboChanged': {
          const whole = Math.floor(e.multiplier + 1e-6);
          if (e.combo === 0) lastWhole = 1;
          else if (whole > lastWhole && whole >= 2) {
            emitCombo(whole);
            lastWhole = whole;
          }
          break;
        }
      }
    };
    return addSimEventListener(onEvent);
  }, []);

  useFrame((state, delta) => {
    const store = useGameStore.getState();
    if ((store.phase !== 'playing' && store.phase !== 'gameover') || store.paused) return;
    const { t, meshes } = ctx;
    if (t.gen !== fxGeneration.n) {
      t.gen = fxGeneration.n;
      clearVfx();
    }

    // HUD gem counter in world space: ray through its NDC point, intersected with z = 0.45.
    camera.updateMatrixWorld();
    const gemPx = getHudGemPx();
    const nx = (gemPx.x / state.size.width) * 2 - 1;
    const ny = 1 - (gemPx.y / state.size.height) * 2;
    t.d.set(nx, ny, 0.5).unproject(camera).sub(camera.position);
    const k = (0.45 - camera.position.z) / (t.d.z || -1);
    homeTarget.x = camera.position.x + t.d.x * k;
    homeTarget.y = camera.position.y + t.d.y * k;
    homeTarget.z = 0.45;

    updateVfx(viewDt(delta));

    writePool(shards, meshes.shard, t, camera);
    writePool(puffs, meshes.puff, t, camera);
    writePool(hexes, meshes.hex, t, camera);
    writePool(rings, meshes.ring, t, camera);
    writePool(flashes, meshes.flash, t, camera);
  });

  return (
    <>
      <primitive object={ctx.meshes.puff} />
      <primitive object={ctx.meshes.shard} />
      <primitive object={ctx.meshes.hex} />
      <primitive object={ctx.meshes.ring} />
      <primitive object={ctx.meshes.flash} />
    </>
  );
}

type Tmp = {
  m: THREE.Matrix4; p: THREE.Vector3; q: THREE.Quaternion; s: THREE.Vector3; e: THREE.Euler; c: THREE.Color;
  d: THREE.Vector3; n: THREE.Vector3; qH: THREE.Quaternion;
};

const QH_X = Math.sin(-Math.PI / 4);
const QH_W = Math.cos(-Math.PI / 4);

/**
 * Pool -> instance buffers. Writes matrices/colours straight into the attribute arrays (art/instancing)
 * and uploads only the live range: no per-particle scratch-object writes or calls.
 */
function writePool(p: Pool, mesh: THREE.InstancedMesh, _t: Tmp, camera: THREE.Camera) {
  const n = p.n;
  const prev = mesh.count;
  mesh.count = n;
  if (n === 0 && prev === 0) return;
  const ma = mesh.instanceMatrix.array as Float32Array;
  const ca = mesh.instanceColor!.array as Float32Array;
  const cq = camera.quaternion;
  const cqx = cq.x, cqy = cq.y, cqz = cq.z, cqw = cq.w;
  for (let i = 0; i < n; i++) {
    const mode = p.mode[i];
    const lr = Math.max(0, p.life[i] / p.max[i]);
    const age = 1 - lr;
    let s = p.size[i];
    let sx = 1, sy = 1, sz = 1;
    let br = 1;
    const px = p.x[i], py = p.y[i], pz = p.z[i];
    const o = i * 16;
    switch (mode) {
      case M_SPARK: {
        // oriented along the velocity: quaternion rotating +Y onto v/|v| (three's setFromUnitVectors)
        const vx = p.vx[i], vy = p.vy[i], vz = p.vz[i];
        const sp = Math.sqrt(vx * vx + vy * vy + vz * vz);
        s *= (lr < 0.3 ? lr / 0.3 : 1) * 1.25;
        sx = 0.5; sz = 0.5; sy = 1 + Math.min(sp * 0.3, 3);
        let qx = 0, qz = 0, qw = 1;
        if (sp > 0.01) {
          const nx = vx / sp, ny = vy / sp, nz = vz / sp;
          const r = ny + 1;
          if (r < Number.EPSILON) { qx = 0; qz = 1; qw = 0; }
          else {
            qx = nz; qz = -nx; qw = r;
            const l = Math.sqrt(qx * qx + qz * qz + qw * qw);
            qx /= l; qz /= l; qw /= l;
          }
        }
        writeQuatTRS(ma, o, px, py, pz, qx, 0, qz, qw, s * sx, Math.max(0.0001, s * sy), Math.max(0.0001, s * sz));
        break;
      }
      case M_PUFF:
        s *= (0.5 + age * 1.0) * (1 - age * age * age);
        br = 1 - age * 0.3;
        writeEulerTRS(ma, o, px, py, pz, p.rx[i], p.ry[i], p.rz[i], s, Math.max(0.0001, s), Math.max(0.0001, s));
        break;
      case M_RING_H:
      case M_RING_V: {
        s *= 1 + (p.aux[i] - 1) * (1 - (1 - age) * (1 - age));
        br = Math.pow(lr, 1.4);
        sz = 0.01 / Math.max(s, 0.01);
        if (mode === M_RING_H) writeQuatTRS(ma, o, px, py, pz, QH_X, 0, 0, QH_W, s, Math.max(0.0001, s), Math.max(0.0001, s * sz));
        else writeQuatTRS(ma, o, px, py, pz, cqx, cqy, cqz, cqw, s, Math.max(0.0001, s), Math.max(0.0001, s * sz));
        break;
      }
      case M_FLASH:
        s *= 1 + (p.aux[i] - 1) * age;
        br = lr * lr;
        sz = 0.01 / Math.max(s, 0.01);
        writeQuatTRS(ma, o, px, py, pz, cqx, cqy, cqz, cqw, s, Math.max(0.0001, s), Math.max(0.0001, s * sz));
        break;
      default: // M_SHARD
        s *= (lr < 0.3 ? lr / 0.3 : 1) * 1.3;
        br = 0.8 + 0.2 * lr;
        writeEulerTRS(ma, o, px, py, pz, p.rx[i], p.ry[i], p.rz[i], s, Math.max(0.0001, s), Math.max(0.0001, s));
    }
    const c = i * 3;
    ca[c] = p.r[i] * br;
    ca[c + 1] = p.g[i] * br;
    ca[c + 2] = p.b[i] * br;
  }
  uploadRange(mesh.instanceMatrix, n);
  uploadRange(mesh.instanceColor!, n);
}
