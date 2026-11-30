/**
 * Runtime config shared by web and the Android wrapper.
 *
 * API_BASE is prefixed to every leaderboard/API request. On the web build it is '' (same origin as the
 * server that served the page). Inside the Capacitor app the page origin is https://localhost, NOT the
 * game server, so the Android build must be made with VITE_API_BASE set to the deployed server URL, e.g.
 *
 *   VITE_API_BASE=https://digdown.example.com npm run android:apk
 *
 * Without it the app is fully playable offline; only online leaderboards are unavailable.
 */
export const API_BASE: string = ((import.meta.env.VITE_API_BASE as string | undefined) ?? '').replace(/\/+$/, '');

/** True when running inside the Capacitor Android shell (feature-detected, no plugin import needed). */
export function isNativeApp(): boolean {
  try {
    const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
    return !!cap?.isNativePlatform?.();
  } catch {
    return false;
  }
}
