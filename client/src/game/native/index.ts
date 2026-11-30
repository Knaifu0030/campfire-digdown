/**
 * Single entry for platform glue; call initNative() once at startup (main.tsx).
 *
 * Web (production): registers the service worker (offline + update hook, see pwa.ts).
 * Android app:      loads ./capacitor (back button, lifecycle, keep-awake, bars, splash, haptics) lazily.
 * Everything is feature-detected and a no-op where unsupported.
 *
 * Back-button contract: the Android shell calls `handleBackAction(): boolean` from ui/native.ts. If that
 * function is ever removed, dispatch/handle `window` CustomEvent `digdown:back` with `detail.handled` instead.
 */
import { isNativeApp } from './config';
import { registerServiceWorker } from './pwa';

export { API_BASE, isNativeApp } from './config';
export { registerServiceWorker, onUpdateAvailable, applyUpdate } from './pwa';

export function initNative(): void {
  try {
    if (isNativeApp()) {
      void import('./capacitor').then((m) => m.initCapacitor()).catch(() => {});
    } else {
      registerServiceWorker();
    }
  } catch { /* never block startup */ }
}
