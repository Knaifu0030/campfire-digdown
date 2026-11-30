import { useFrame, perfAdd, perfNow } from './perf';
import { useGameStore } from './useGameStore';
import { pollInput } from './InputManager';
import { advanceSim, finishRun, syncStoreFromSim } from './session';

/**
 * The single place that drives the simulation each frame. Runs before every
 * view (negative priority keeps R3F's automatic rendering).
 */
export default function SimDriver() {
  useFrame((_state, delta) => {
    const store = useGameStore.getState();
    if (store.phase !== 'playing' || store.paused) return;

    let t0 = perfNow();
    const ended = advanceSim(delta, pollInput());
    perfAdd('sim.advance(total)', t0);
    t0 = perfNow();
    syncStoreFromSim();
    perfAdd('store.sync', t0);
    if (ended) finishRun();
  }, -1);

  return null;
}
