import { useRef, useMemo, useEffect } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import {
  particles,
  spawnBlockParticles,
  spawnGemSparkles,
  spawnDeathParticles,
  spawnExplosion,
  spawnCrackedSmash,
  spawnLavaSplash,
  spawnNearMissSpark,
} from './fx';
import type { SimEvent } from './sim/events';
import { addSimEventListener } from './session';
import { useGameStore } from './useGameStore';
import { sim } from './sim/simulation';
import { BlockType, getLayerColors } from './constants';

const POWERUP_PARTICLE_COLORS = {
  shield: [0.2, 0.5, 1.0],
  magnet: [0.8, 0.2, 1.0],
  speedBurst: [0.2, 1.0, 0.3],
  drill: [1.0, 0.55, 0.1],
} as const;

const MAX_PARTICLES = 600;

export default function Particles() {
  const meshRef = useRef<THREE.InstancedMesh>(null);

  const tmp = useMemo(() => ({
    mat: new THREE.Matrix4(),
    pos: new THREE.Vector3(),
    quat: new THREE.Quaternion(),
    scl: new THREE.Vector3(),
    col: new THREE.Color(),
  }), []);

  // Spawn particles in response to simulation events.
  useEffect(() => {
    const onEvent = (e: SimEvent) => {
      switch (e.type) {
        case 'blockBroken':
          if (e.blockType === BlockType.SOFT) {
            spawnBlockParticles(e.lane, e.row, getLayerColors(e.row).softBlock, 10, 3);
          } else if (e.blockType === BlockType.LAVA) {
            spawnLavaSplash(e.lane, e.row);
          } else if (e.blockType === BlockType.HARD) {
            // Hard rock broken by shield (extra burst follows) or drill.
            spawnBlockParticles(e.lane, e.row, getLayerColors(e.row).hardBlock, 10, 3.5);
          }
          break;
        case 'crackedSmashed':
          spawnCrackedSmash(e.lane, e.row);
          break;
        case 'tntExploded':
          spawnExplosion(e.lane, e.row);
          break;
        case 'nearMiss':
          spawnNearMissSpark(sim.player.visualX + (e.lane > 3 ? -0.5 : 0.5), sim.player.y);
          break;
        case 'shieldBroken':
          spawnBlockParticles(e.lane, e.row, [0.3, 0.8, 1.0], 18, 5);
          break;
        case 'gemCollected':
          spawnGemSparkles(e.lane, e.row);
          break;
        case 'powerupCollected':
          spawnBlockParticles(e.lane, e.row, POWERUP_PARTICLE_COLORS[e.powerup], 20, 4);
          break;
        case 'died':
          spawnDeathParticles(e.x, e.y);
          break;
      }
    };
    return addSimEventListener(onEvent);
  }, []);

  useFrame((_state, delta) => {
    const store = useGameStore.getState();
    if (store.phase !== 'playing' && store.phase !== 'gameover') return;

    const dt = Math.min(delta, 0.05);

    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.vy -= 9 * dt;
      p.vx *= (1 - 2.5 * dt);
      p.vz *= (1 - 2.5 * dt);
      p.life -= dt;
      if (p.life <= 0) {
        particles.splice(i, 1);
      }
    }

    if (!meshRef.current) return;

    const count = Math.min(particles.length, MAX_PARTICLES);
    for (let i = 0; i < count; i++) {
      const p = particles[i];
      const lifeRatio = Math.max(0, p.life / p.maxLife);
      const fadeOut = lifeRatio < 0.3 ? lifeRatio / 0.3 : 1;
      const s = p.size * fadeOut;
      tmp.pos.set(p.x, p.y, p.z);
      tmp.quat.identity();
      tmp.scl.set(s, s, s);
      tmp.mat.compose(tmp.pos, tmp.quat, tmp.scl);
      meshRef.current.setMatrixAt(i, tmp.mat);
      const brightness = 0.6 + lifeRatio * 0.4;
      tmp.col.setRGB(p.color[0] * brightness, p.color[1] * brightness, p.color[2] * brightness);
      meshRef.current.setColorAt(i, tmp.col);
    }

    meshRef.current.count = count;
    meshRef.current.instanceMatrix.needsUpdate = true;
    if (meshRef.current.instanceColor)
      meshRef.current.instanceColor.needsUpdate = true;
  });

  return (
    <instancedMesh ref={meshRef} args={[undefined, undefined, MAX_PARTICLES]} frustumCulled={false}>
      <boxGeometry args={[1, 1, 1]} />
      <meshStandardMaterial
        roughness={0.4}
        metalness={0.3}
        emissive={new THREE.Color(0.2, 0.15, 0.1)}
        emissiveIntensity={0.3}
      />
    </instancedMesh>
  );
}
