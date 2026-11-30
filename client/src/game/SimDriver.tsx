import { useFrame } from '@react-three/fiber';
import { useGameStore } from './useGameStore';
import { pollInput } from './InputManager';
import { advanceSim, syncStoreFromSim } from './session';

/**
 * The single place that drives the simulation each frame. Runs before every
 * view (negative priority keeps R3F's automatic rendering).
 */
export default function SimDriver() {
  useFrame((_state, delta) => {
    const store = useGameStore.getState();
    if (store.phase !== 'playing' || store.paused) return;

    const ended = advanceSim(delta, pollInput());
    syncStoreFromSim();
    if (ended) useGameStore.getState().endGame();
  }, -1);

  return null;
}
