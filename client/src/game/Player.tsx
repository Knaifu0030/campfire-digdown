import { useRef, useMemo, useEffect } from 'react';
import { useFrame } from '@react-three/fiber';
import { useGLTF } from '@react-three/drei';
import * as THREE from 'three';
import { sim } from './sim/simulation';
import type { SimEvent } from './sim/events';
import { addSimEventListener } from './session';
import { spawnDashTrail } from './fx';
import { useGameStore } from './useGameStore';
import { playSfx } from './audio';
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
  // Materials are cloned per mesh so heat/drill tinting never touches the cached GLTF.
  const shovelMats = useRef<THREE.MeshStandardMaterial[]>([]);
  const shovelModel = useMemo(() => {
    const clone = shovelScene.clone(true);
    const mats: THREE.MeshStandardMaterial[] = [];
    clone.traverse((child) => {
      const mesh = child as THREE.Mesh;
      if (mesh.isMesh) {
        child.castShadow = true;
        const m = (mesh.material as THREE.Material).clone();
        mesh.material = m;
        if ((m as THREE.MeshStandardMaterial).emissive) mats.push(m as THREE.MeshStandardMaterial);
      }
    });
    shovelMats.current = mats;
    return clone;
  }, [shovelScene]);
  const drillGlowRef = useRef<THREE.Mesh>(null);
  const drillSpin = useRef(0);
  const tintColor = useMemo(() => new THREE.Color(), []);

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
            playSfx('hit');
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
            playSfx('success');
            vibrateGamepad(30, 0.15);
          }
          break;
        case 'powerupCollected':
          playSfx('success');
          vibrateGamepad(100, 0.3);
          break;
        case 'crackedSmashed':
          targetScale.current.set(0.8, 1.25, 0.8);
          squashTimer.current = 0.12;
          playSfx('hit', { rate: 0.7, volume: 2.5 });
          playSfx('success', { rate: 1.6, volume: 0.6 });
          vibrateGamepad(120, 0.5);
          break;
        case 'tntExploded':
          playSfx('hit', { rate: 0.4, volume: 3 });
          vibrateGamepad(250, 0.9);
          break;
        case 'lavaTouched':
          playSfx('hit', { rate: 0.55, volume: 2 });
          vibrateGamepad(150, 0.6);
          break;
        case 'nearMiss':
          playSfx('success', { rate: 1.9, volume: 0.5 });
          vibrateGamepad(30, 0.15);
          break;
        case 'eventWarning':
          playSfx('hit', { rate: 0.35, volume: 2 });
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

    const drillOn = sim.powerups.drill > 0;
    const digSpeed = p.dashActive ? 20 : (8 + p.speed * 0.8) * (drillOn ? 2.2 : 1);
    digTime.current += dt * digSpeed;

    if (groupRef.current) {
      groupRef.current.position.set(p.visualX, p.y, 0);
      groupRef.current.scale.copy(scaleRef.current);
    }

    // Heat: shovel glows red as heat rises; drill: orange glow + glow ring.
    const heat = p.heat;
    const mats = shovelMats.current;
    for (let i = 0; i < mats.length; i++) {
      const m = mats[i];
      if (heat > 0.01) {
        tintColor.setRGB(1.0, 0.12, 0.02);
        m.emissive.copy(tintColor);
        m.emissiveIntensity = heat * (1.2 + Math.sin(_state.clock.elapsedTime * 14) * 0.25);
      } else if (drillOn) {
        m.emissive.setRGB(1.0, 0.5, 0.05);
        m.emissiveIntensity = 0.6 + Math.sin(_state.clock.elapsedTime * 18) * 0.2;
      } else if (m.emissiveIntensity !== 0) {
        m.emissiveIntensity = 0;
      }
    }
    if (drillGlowRef.current) {
      drillGlowRef.current.visible = drillOn;
      if (drillOn) {
        drillSpin.current += dt * 14;
        drillGlowRef.current.rotation.set(Math.PI / 2, 0, drillSpin.current);
      }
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
      <mesh ref={drillGlowRef} visible={false} position={[0, -0.25, 0]}>
        <torusGeometry args={[PLAYER_SIZE * 0.55, 0.05, 6, 20]} />
        <meshBasicMaterial color={new THREE.Color(1.0, 0.6, 0.1)} toneMapped={false} />
      </mesh>
      {shieldActive && (
        <mesh material={shieldMat}>
          <sphereGeometry args={[PLAYER_SIZE * 0.85, 16, 16]} />
        </mesh>
      )}
    </group>
  );
}

useGLTF.preload('/models/shovel.glb');
