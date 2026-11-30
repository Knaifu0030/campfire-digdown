/**
 * Native haptics backend (Capacitor Haptics). Same four names as ui/haptics.ts.
 *
 * Contract: every function returns true when the native plugin handled the effect and false on the web
 * (or before the plugin finished loading), so the caller can fall back to navigator.vibrate:
 *
 *   // ui/haptics.ts
 *   import * as native from '../native/haptics';
 *   export const impact = () => { if (!enabled()) return; if (!native.impact()) navigator.vibrate?.(28); };
 *
 * The plugin is dynamically imported by initNativeHaptics() (called from native/index.ts only inside the
 * Android app), so the web bundle never contains it. The Vibration setting must be checked by the caller.
 */
type HapticsApi = typeof import('@capacitor/haptics');

let api: HapticsApi | null = null;

export async function initNativeHaptics(): Promise<void> {
  try {
    api = await import('@capacitor/haptics');
  } catch {
    api = null;
  }
}

export const isNativeHaptics = (): boolean => api !== null;

function run(fn: (a: HapticsApi) => Promise<unknown>): boolean {
  if (!api) return false;
  try { void fn(api).catch(() => {}); } catch { return false; }
  return true;
}

/** Light tick: lane change, UI selection. */
export const tick = (): boolean => run((a) => a.Haptics.impact({ style: a.ImpactStyle.Light }));
/** Strong thump: dash, impacts. */
export const impact = (): boolean => run((a) => a.Haptics.impact({ style: a.ImpactStyle.Heavy }));
/** Positive confirmation: purchase, mission complete. */
export const success = (): boolean => run((a) => a.Haptics.notification({ type: a.NotificationType.Success }));
/** Refused action / failure. */
export const error = (): boolean => run((a) => a.Haptics.notification({ type: a.NotificationType.Error }));
