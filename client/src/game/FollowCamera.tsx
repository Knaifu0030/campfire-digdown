import { useThree } from '@react-three/fiber';
import { useFrame } from './perf';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { sim } from './sim/simulation';
import { camFx } from './fx';
import { playerRenderX, playerRenderY } from './session';
import { useGameStore } from './useGameStore';
import { GameEvent, MAX_SPEED } from './constants';
import { BASE_FOV, computeFraming, type Framing } from './art/framing';
import { getShakeScale, isReducedMotion } from './art/motionPrefs';

/** Camera Y smoothing rate (1/s): stiff enough that the player never lags far behind. */
const FOLLOW_RATE = 14;
const MAX_SHAKE_OFFSET = 0.5;
const MAX_SHAKE_ROLL = 0.05;
const MAX_SHAKE_TILT = 0.03;

/** Cheap smooth pseudo-noise in about -1..1 (sum of sines), allocation-free. */
const noise = (t: number, seed: number) =>
  Math.sin(t * 17 + seed) * 0.5 + Math.sin(t * 31.7 + seed * 2.13) * 0.3 + Math.sin(t * 53.3 + seed * 0.71) * 0.2;

/**
 * Aspect-aware follow camera (see art/framing.ts): all 7 lanes + a sliver of
 * wall from 9:21 portrait to 21:9 landscape, the player in the upper third.
 * Adds speed look-ahead, a dash/speed FOV kick + pull-back, trauma-based
 * shake (translation + rotation, amount = trauma^2 * user setting) and the
 * death / revive punch-in.
 */
export default function FollowCamera() {
  const initialized = useRef(false);
  const smoothX = useRef(0);
  const smoothY = useRef(0);
  const framing = useMemo<Framing>(() => ({}) as Framing, []);

  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  useEffect(
    () => () => {
      // hand the shared camera back to the menu scene in its default state
      initialized.current = false;
      camera.fov = BASE_FOV;
      camera.updateProjectionMatrix();
    },
    [camera],
  );

  useFrame((state, delta) => {
    const store = useGameStore.getState();
    if ((store.phase !== 'playing' && store.phase !== 'gameover') || store.paused) return;
    const cam = state.camera as THREE.PerspectiveCamera;
    const dt = Math.min(delta, 0.05);
    const p = sim.player;
    const reduced = isReducedMotion();

    const fr = computeFraming(state.size.width / Math.max(1, state.size.height), framing);

    // --- speed kick: dash = full, speed burst / tunnel = half
    const speedRatio = Math.min(p.speed / MAX_SPEED, 1);
    const boosted = sim.powerups.speedBurst > 0 || sim.worldEvent.active === GameEvent.SPEED_TUNNEL;
    const kickTarget = reduced ? 0 : p.dashActive ? 1 : boosted ? 0.5 : 0;
    camFx.kick += (kickTarget - camFx.kick) * Math.min(1, (kickTarget > camFx.kick ? 14 : 4) * dt);

    const dist = fr.dist * (1 - camFx.zoom) * (1 + 0.06 * camFx.kick);
    const fov = BASE_FOV + 7 * camFx.kick;
    if (Math.abs(cam.fov - fov) > 0.01) {
      cam.fov = fov;
      cam.updateProjectionMatrix();
    }

    // --- follow + look-ahead (camera sinks a little at speed so the player rides higher on screen)
    const lookAhead = speedRatio * 1.3 * (dist / 14);
    const targetX = playerRenderX() * fr.followX;
    const targetY = playerRenderY() + dist * 0.3 - lookAhead;
    if (!initialized.current) {
      smoothX.current = targetX;
      smoothY.current = targetY;
      initialized.current = true;
    }
    const k = 1 - Math.exp(-FOLLOW_RATE * dt);
    smoothX.current += (targetX - smoothX.current) * k;
    smoothY.current += (targetY - smoothY.current) * k;

    // --- trauma shake (real time, so it keeps going through a hit-stop)
    const shake = camFx.trauma * camFx.trauma * getShakeScale();
    const t = state.clock.elapsedTime;
    let ox = 0, oy = 0, roll = 0, tilt = 0, yaw = 0;
    if (shake > 0.0001) {
      const sc = dist / 14;
      ox = noise(t, 1.3) * shake * MAX_SHAKE_OFFSET * sc;
      oy = noise(t, 7.1) * shake * MAX_SHAKE_OFFSET * 0.8 * sc;
      roll = noise(t, 13.7) * shake * MAX_SHAKE_ROLL;
      tilt = noise(t, 21.9) * shake * MAX_SHAKE_TILT;
      yaw = noise(t, 29.3) * shake * MAX_SHAKE_TILT;
    }

    cam.position.set(smoothX.current + ox, smoothY.current + oy, dist);
    cam.rotation.set(-fr.pitch + tilt, yaw, roll);
  });

  return null;
}
