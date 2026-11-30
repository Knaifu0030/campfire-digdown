import { useFrame, useThree } from '@react-three/fiber';
import { useRef, useEffect } from 'react';
import { sim } from './sim/simulation';
import type { SimEvent } from './sim/events';
import { addSimEventListener } from './session';
import { cameraShake, triggerCameraShake, updateCameraShake } from './fx';
import { useGameStore } from './useGameStore';
import {
  CAMERA_OFFSET_Y,
  CAMERA_OFFSET_Z,
  CAMERA_LOOK_AHEAD,
  CAMERA_SMOOTH,
  MAX_SPEED,
  BlockType,
} from './constants';

export default function FollowCamera() {
  const initialized = useRef(false);
  const { camera } = useThree();
  const smoothX = useRef(0);
  const smoothY = useRef(0);
  const smoothLookY = useRef(0);

  // Camera shake reacts to simulation events.
  useEffect(() => {
    const onEvent = (e: SimEvent) => {
      switch (e.type) {
        case 'dashStarted': triggerCameraShake(0.3); break;
        case 'blockBroken': if (e.blockType === BlockType.SOFT) triggerCameraShake(0.15); break;
        case 'shieldBroken': triggerCameraShake(0.8); break;
        case 'powerupCollected': triggerCameraShake(0.3); break;
        case 'crackedSmashed': triggerCameraShake(0.7); break;
        case 'tntExploded': triggerCameraShake(1.6); break;
        case 'lavaTouched': triggerCameraShake(0.5); break;
        case 'died': triggerCameraShake(2.0); break;
      }
    };
    return addSimEventListener(onEvent);
  }, []);

  useFrame((_state, delta) => {
    const playerState = sim.player;
    const store = useGameStore.getState();
    if (store.phase !== 'playing' && store.phase !== 'gameover') return;

    const dt = Math.min(delta, 0.05);

    const speedRatio = Math.min(playerState.speed / MAX_SPEED, 1);
    const dynamicLookAhead = CAMERA_LOOK_AHEAD + speedRatio * 2.5;
    const dynamicOffsetY = CAMERA_OFFSET_Y + speedRatio * 0.5;

    const targetX = playerState.visualX * 0.25;
    const targetY = playerState.y + dynamicOffsetY;
    const targetZ = CAMERA_OFFSET_Z;

    if (!initialized.current) {
      smoothX.current = targetX;
      smoothY.current = targetY;
      smoothLookY.current = playerState.y - dynamicLookAhead;
      camera.position.set(targetX, targetY, targetZ);
      initialized.current = true;
    }

    const smoothFactor = CAMERA_SMOOTH * dt * 60;
    const ySmoothFactor = smoothFactor * (1 + speedRatio * 0.5);

    smoothX.current += (targetX - smoothX.current) * smoothFactor;
    smoothY.current += (targetY - smoothY.current) * ySmoothFactor;

    camera.position.x = smoothX.current;
    camera.position.y = smoothY.current;
    camera.position.z += (targetZ - camera.position.z) * 0.1;

    const lookTargetY = playerState.y - dynamicLookAhead;
    smoothLookY.current += (lookTargetY - smoothLookY.current) * (smoothFactor * 1.2);
    camera.lookAt(smoothX.current * 0.5, smoothLookY.current, 0);

    if (cameraShake.intensity > 0) {
      const shakeDecay = cameraShake.intensity * cameraShake.intensity;
      camera.position.x += (Math.random() - 0.5) * shakeDecay * 0.3;
      camera.position.y += (Math.random() - 0.5) * shakeDecay * 0.2;
      updateCameraShake(dt);
    }
  });

  return null;
}
