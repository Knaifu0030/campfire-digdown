/**
 * UI/gameplay haptics. Delegates to the native backend first (Capacitor Haptics inside the Android app;
 * native/haptics.ts functions return true when the plugin handled the effect) and falls back to
 * navigator.vibrate on the web. The Vibration setting is checked here, once, for every caller.
 */
import { useSettings } from './settingsStore';

type NativeHaptics = typeof import('../native/haptics');

/** Loaded lazily so haptics stay usable (via vibrate) before / without the native module. */
let native: NativeHaptics | null = null;
if (typeof window !== 'undefined') {
  void import('../native/haptics').then((m) => { native = m; }).catch(() => { /* web fallback only */ });
}

type Kind = 'tick' | 'impact' | 'success' | 'error';
const PATTERN: Record<Kind, number | number[]> = { tick: 8, impact: 28, success: [14, 40, 22], error: [40, 50, 40] };

function play(kind: Kind) {
  try {
    if (!useSettings.getState().haptics) return;
    if (native?.[kind]()) return;
    if (typeof navigator !== 'undefined' && navigator.vibrate) navigator.vibrate(PATTERN[kind]);
  } catch { /* unsupported */ }
}

/** Light tick: lane change, UI selection. */
export const tick = () => play('tick');
/** Strong thump: dash, impacts. */
export const impact = () => play('impact');
/** Positive confirmation: purchase, mission complete. */
export const success = () => play('success');
/** Refused action / failure. */
export const error = () => play('error');
