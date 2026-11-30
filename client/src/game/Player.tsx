import { useRef, useMemo, useEffect } from 'react';
import { useFrame } from '@react-three/fiber';
import { useGLTF } from '@react-three/drei';
import * as THREE from 'three';
import { sim } from './sim/simulation';
import type { SimEvent } from './sim/events';
import { addSimEventListener } from './session';
import { spawnDashTrail } from './fx';
import { useGameStore } from './useGameStore';
import { useAudio } from '../lib/stores/useAudio';
import { vibrateGamepad } from './InputManager';
import { PLAYER_SIZE, BlockType, DEATH_DURATION } from './constants';

export enum Controls {
  left = 'left',
  right = 'right',
  dash = 'dash',
}

export default function Player() {
  const groupRef = useRef<THREE.Group>(null);
  const shovelRef = useRef<THREE.Group>(null);
  const scaleRef = useRef(new THREE.Vector3(1, 1, 1));
  const targetScale = useRef(new THREE.Vector3(1, 1, 1));
  const squashTimer = useRef(0);
  const digTime = useRef(0);
  const dashTrailTimer = useRef(0);
  const tiltAngle = useRef(0);
  const tiltTarget = useRef(0);

  const { scene: shovelScene } = useGLTF('/models/shovel.glb');
  const shovelModel = useMemo(() => {
    const clone = shovelScene.clone(true);
    clone.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        child.castShadow = true;
      }
    });
    return clone;
  }, [shovelScene]);

  const shieldMat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: new THREE.Color(0.3, 0.7, 1.0),
        transparent: true,
        opacity: 0.25,
        emissive: new THREE.Color(0.15, 0.4, 0.8),
        emissiveIntensity: 0.6,
        side: THREE.DoubleSide,
      }),
    [],
  );

  // React to simulation events: squash/stretch, tilt, audio, gamepad rumble.
  useEffect(() => {
    const onEvent = (e: SimEvent) => {
      switch (e.type) {
        case 'moved':
          tiltTarget.current = e.dir < 0 ? 0.15 : -0.15;
          break;
        case 'dashStarted':
          targetScale.current.set(0.75, 1.35, 0.75);
          vibrateGamepad(80, 0.2);
          break;
        case 'dashEnded':
          targetScale.current.set(1.25, 0.75, 1.25);
          squashTimer.current = 0.12;
          break;
        case 'blockBroken':
          if (e.blockType === BlockType.SOFT) {
            targetScale.current.set(1.12, 0.88, 1.12);
            squashTimer.current = 0.1;
            useAudio.getState().playHit();
            vibrateGamepad(40, 0.1);
          }
          break;
        case 'shieldBroken':
          targetScale.current.set(0.8, 1.2, 0.8);
          squashTimer.current = 0.15;
          vibrateGamepad(150, 0.5);
          break;
        case 'gemCollected':
          if (e.source === 'dig') {
            targetScale.current.set(1.08, 0.92, 1.08);
            squashTimer.current = 0.06;
            useAudio.getState().playSuccess();
            vibrateGamepad(30, 0.15);
          }
          break;
        case 'powerupCollected':
          useAudio.getState().playSuccess();
          vibrateGamepad(100, 0.3);
          break;
        case 'died':
          vibrateGamepad(300, 1.0);
          break;
      }
    };
    return addSimEventListener(onEvent);
  }, []);

  useFrame((_state, delta) => {
    const store = useGameStore.getState();
    if (store.phase !== 'playing' || store.paused) return;

    const dt = Math.min(delta, 0.05);
    const p = sim.player;

    if (!p.alive) {
      const t = sim.deathTimer;
      if (t < DEATH_DURATION && groupRef.current) {
        groupRef.current.position.set(p.visualX, p.y, 0);
        const shake = Math.sin(t * 40) * (DEATH_DURATION - t) * 0.3;
        groupRef.current.position.x += shake;
        const s = 1 - t * 0.5;
        groupRef.current.scale.set(s, s, s);
      }
      return;
    }

    if (p.dashActive) {
      dashTrailTimer.current -= dt;
      if (dashTrailTimer.current <= 0) {
        spawnDashTrail(p.visualX, p.y);
        dashTrailTimer.current = 0.03;
      }
    }
    if (squashTimer.current > 0) {
      squashTimer.current -= dt;
      if (squashTimer.current <= 0) {
        targetScale.current.set(1, 1, 1);
      }
    }

    tiltTarget.current *= (1 - Math.min(1, 6 * dt));
    tiltAngle.current += (tiltTarget.current - tiltAngle.current) * Math.min(1, 10 * dt);

    const lerpSpeed = Math.min(1, 14 * dt);
    scaleRef.current.lerp(targetScale.current, lerpSpeed);

    const digSpeed = p.dashActive ? 20 : (8 + p.speed * 0.8);
    digTime.current += dt * digSpeed;

    if (groupRef.current) {
      groupRef.current.position.set(p.visualX, p.y, 0);
      groupRef.current.scale.copy(scaleRef.current);
    }

    if (shovelRef.current) {
      const digAmplitude = p.dashActive ? 0.35 : 0.2;
      const digSwing = Math.sin(digTime.current) * digAmplitude;
      const digBob = Math.sin(digTime.current * 2) * 0.05;
      shovelRef.current.rotation.set(tiltAngle.current * 0.5, 0, digSwing);
      shovelRef.current.position.y = digBob;
    }
  });

  const shieldActive = useGameStore((s) => s.shieldActive);

  return (
    <group ref={groupRef}>
      <group ref={shovelRef}>
        <primitive
          object={shovelModel}
          scale={[2.0, 2.0, 2.0]}
          rotation={[0, Math.PI, 0]}
        />
      </group>
      {shieldActive && (
        <mesh material={shieldMat}>
          <sphereGeometry args={[PLAYER_SIZE * 0.85, 16, 16]} />
        </mesh>
      )}
    </group>
  );
}

useGLTF.preload('/models/shovel.glb');
