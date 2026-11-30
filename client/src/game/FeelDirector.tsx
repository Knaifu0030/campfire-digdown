import { useEffect } from 'react';
import { useFrame } from '@react-three/fiber';
import { addSimEventListener } from './session';
import type { SimEvent } from './sim/events';
import { useGameStore } from './useGameStore';
import { addTrauma, punchZoom, stepFx, triggerFlash } from './fx';
import { requestHitStop, setTimeScale, slowMo, stepTimeScale } from './timeScale';

/**
 * Game-feel director (renders nothing). Runs before the SimDriver every frame to
 * advance the real-time ramps (time scale, trauma, flashes) and turns sim events
 * into hit-stop, slow motion, shake, camera punch and screen flashes. Everything
 * lives in the view layer; the simulation keeps its fixed step.
 */
export default function FeelDirector() {
  useEffect(() => {
    const onEvent = (e: SimEvent) => {
      switch (e.type) {
        case 'dashStarted': addTrauma(0.22); break;
        case 'blockBroken': addTrauma(0.03); break;
        case 'powerupCollected': addTrauma(0.15); break;
        case 'nearMiss': addTrauma(0.1); break;
        case 'lavaTouched':
          addTrauma(0.35);
          triggerFlash(1.0, 0.18, 0.04, 0.16, 4);
          break;
        case 'shieldBroken':
          requestHitStop(35);
          addTrauma(0.55);
          triggerFlash(0.3, 0.6, 1.0, 0.2, 5);
          break;
        case 'crackedSmashed':
          requestHitStop(60);
          addTrauma(0.55);
          break;
        case 'tntExploded':
          requestHitStop(60);
          addTrauma(0.7);
          triggerFlash(1.0, 0.45, 0.1, 0.22, 4);
          break;
        case 'died':
          requestHitStop(70);
          addTrauma(0.9);
          triggerFlash(1, 1, 1, 0.9, 3);
          punchZoom(0.14, Infinity);
          setTimeScale(0.45, 12);
          break;
        case 'revived':
          requestHitStop(40);
          addTrauma(0.5);
          triggerFlash(1.0, 0.8, 0.2, 0.45, 3);
          punchZoom(0.1, 0.55);
          slowMo(0.35, 0.3, 10);
          break;
        case 'gameOver':
          setTimeScale(1, 6);
          break;
      }
    };
    return addSimEventListener(onEvent);
  }, []);

  useFrame((_s, delta) => {
    const store = useGameStore.getState();
    if (store.paused) return;
    stepTimeScale(delta);
    stepFx(delta);
  }, -3);

  return null;
}
