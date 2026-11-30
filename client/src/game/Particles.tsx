import { useEffect, useMemo } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { BlockType } from './constants';
import type { SimEvent } from './sim/events';
import { addSimEventListener } from './session';
import { useGameStore } from './useGameStore';
import { sim } from './sim/simulation';
import { fxGeneration } from './fx';
import { viewDt } from './timeScale';
import {
  M_FLASH, M_PUFF, M_RING_H, M_RING_V, M_SPARK,
  clearVfx, emitCombo, emitCracked, emitDash, emitDeath, emitDigDust, emitGem, emitLava,
  emitNearMiss, emitPowerup, emitRevive, emitShieldBreak, emitTnt,
  flashes, hexes, homeTarget, puffs, rings, shards, updateVfx, type Pool,
} from './vfx';

/** Where the HUD gem counter sits on screen (CSS px from the top-left); gem shards fly there. */
const HUD_GEM_PX = { x: 150, y: 44 };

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

const UP = new THREE.Vector3(0, 1, 0);

/**
 * Renders every vfx pool as one InstancedMesh and turns sim events into
 * effects. Block chunks are drawn by art/Debris (not duplicated here); this
 * layer adds dust, shards, rings, flashes, smoke and embers.
 */
export default function Particles() {
  const camera = useThree((s) => s.camera);
  const ctx = useMemo(() => {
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
      ring: new THREE.MeshBasicMaterial({ toneMapped: false, fog: false, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }),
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
  }, []);

  useEffect(() => () => {
    Object.values(ctx.geos).forEach((g) => g.dispose());
    Object.values(ctx.mats).forEach((m) => m.dispose());
    Object.values(ctx.meshes).forEach((m) => m.dispose());
    ctx.tex.dispose();
  }, [ctx]);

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
    const nx = (HUD_GEM_PX.x / state.size.width) * 2 - 1;
    const ny = 1 - (HUD_GEM_PX.y / state.size.height) * 2;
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

function writePool(p: Pool, mesh: THREE.InstancedMesh, t: Tmp, camera: THREE.Camera) {
  const n = p.n;
  mesh.count = n;
  for (let i = 0; i < n; i++) {
    const mode = p.mode[i];
    const lr = Math.max(0, p.life[i] / p.max[i]);
    const age = 1 - lr;
    let s = p.size[i];
    let sx = 1, sy = 1, sz = 1;
    let br = 1;
    t.p.set(p.x[i], p.y[i], p.z[i]);
    switch (mode) {
      case M_SPARK: {
        const sp = Math.hypot(p.vx[i], p.vy[i], p.vz[i]);
        if (sp > 0.01) {
          t.n.set(p.vx[i] / sp, p.vy[i] / sp, p.vz[i] / sp);
          t.q.setFromUnitVectors(UP, t.n);
        } else t.q.identity();
        s *= (lr < 0.3 ? lr / 0.3 : 1) * 1.25;
        sx = 0.5; sz = 0.5; sy = 1 + Math.min(sp * 0.3, 3);
        break;
      }
      case M_PUFF:
        t.e.set(p.rx[i], p.ry[i], p.rz[i]);
        t.q.setFromEuler(t.e);
        s *= (0.5 + age * 1.0) * (1 - age * age * age);
        br = 1 - age * 0.3;
        break;
      case M_RING_H:
      case M_RING_V: {
        if (mode === M_RING_H) t.q.copy(t.qH);
        else t.q.copy(camera.quaternion);
        s *= 1 + (p.aux[i] - 1) * (1 - (1 - age) * (1 - age));
        br = Math.pow(lr, 1.4);
        sz = 0.01 / Math.max(s, 0.01);
        break;
      }
      case M_FLASH:
        t.q.copy(camera.quaternion);
        s *= 1 + (p.aux[i] - 1) * age;
        br = lr * lr;
        sz = 0.01 / Math.max(s, 0.01);
        break;
      default: // M_SHARD
        t.e.set(p.rx[i], p.ry[i], p.rz[i]);
        t.q.setFromEuler(t.e);
        s *= (lr < 0.3 ? lr / 0.3 : 1) * 1.3;
        br = 0.8 + 0.2 * lr;
    }
    t.s.set(s * sx, Math.max(0.0001, s * sy), Math.max(0.0001, s * sz));
    t.m.compose(t.p, t.q, t.s);
    mesh.setMatrixAt(i, t.m);
    t.c.setRGB(p.r[i] * br, p.g[i] * br, p.b[i] * br);
    mesh.setColorAt(i, t.c);
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
}
