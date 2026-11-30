/**
 * View-side access to the motion settings (ui/settingsStore.ts): reduced motion
 * (no flashes, no hit-stop, no shake), reduce flashes, and the 0..1 screen-shake multiplier.
 * Plain getters so per-frame code never subscribes to React state.
 */
import { useSettings } from '../ui/settingsStore';

export function isReducedMotion(): boolean {
  return useSettings.getState().reducedMotion;
}

/** Reduce flashes setting: skip full-screen flashes and additive flash sprites. */
export function isReduceFlashes(): boolean {
  return useSettings.getState().reduceFlashes;
}

/** Screen-shake multiplier 0..1 (0 under reduced motion). */
export function getShakeScale(): number {
  const s = useSettings.getState();
  return s.reducedMotion ? 0 : s.screenShake;
}
