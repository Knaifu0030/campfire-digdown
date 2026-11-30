/**
 * Single haptics entry point. Uses navigator.vibrate today; swap the body of `play` for the
 * Capacitor Haptics plugin (Haptics.impact / notification) later without touching callers.
 * Respects the Vibration setting.
 */
import { useSettings } from './settingsStore';

function play(pattern: number | number[]) {
  try {
    if (!useSettings.getState().haptics || typeof navigator === 'undefined' || !navigator.vibrate) return;
    navigator.vibrate(pattern);
  } catch { /* unsupported */ }
}

/** Light tick: lane change, UI selection. */
export const tick = () => play(8);
/** Strong thump: dash, impacts. */
export const impact = () => play(28);
/** Positive confirmation: purchase, mission complete. */
export const success = () => play([14, 40, 22]);
/** Refused action / failure. */
export const error = () => play([40, 50, 40]);
