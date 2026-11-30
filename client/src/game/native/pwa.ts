/**
 * PWA glue: service worker registration + "update available" hook.
 *
 *   registerServiceWorker()   production web builds only (no-op in dev and inside the Capacitor app, which
 *                             already ships the assets). Safe to call more than once.
 *   onUpdateAvailable(cb)     cb(applyUpdate) fires when a new version finished installing and is waiting.
 *                             Calling applyUpdate() activates it and reloads the page. Returns an unsubscribe fn.
 *                             Also fires immediately if an update is already waiting. A window event
 *                             `digdown:update-available` is dispatched as well, for non-React listeners.
 *   applyUpdate()             same as the argument passed to the callback.
 */
type UpdateCb = (apply: () => void) => void;

const listeners = new Set<UpdateCb>();
let waiting: ServiceWorker | null = null;
let registered = false;
let reloading = false;

export function applyUpdate(): void {
  if (!waiting) { location.reload(); return; }
  try { waiting.postMessage({ type: 'SKIP_WAITING' }); } catch { location.reload(); }
}

function announce(worker: ServiceWorker) {
  waiting = worker;
  listeners.forEach((cb) => { try { cb(applyUpdate); } catch { /* listener bug must not break the SW flow */ } });
  try { window.dispatchEvent(new CustomEvent('digdown:update-available')); } catch { /* ignore */ }
}

export function onUpdateAvailable(cb: UpdateCb): () => void {
  listeners.add(cb);
  if (waiting) { try { cb(applyUpdate); } catch { /* ignore */ } }
  return () => { listeners.delete(cb); };
}

function isNativeApp(): boolean {
  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  return !!cap?.isNativePlatform?.();
}

export function registerServiceWorker(): void {
  if (registered) return;
  if (!import.meta.env.PROD) return;
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  if (isNativeApp()) return;
  registered = true;

  const start = () => {
    navigator.serviceWorker
      .register('/sw.js', { scope: '/' })
      .then((reg) => {
        if (reg.waiting && navigator.serviceWorker.controller) announce(reg.waiting);
        reg.addEventListener('updatefound', () => {
          const w = reg.installing;
          if (!w) return;
          w.addEventListener('statechange', () => {
            if (w.state === 'installed' && navigator.serviceWorker.controller) announce(w);
          });
        });
        // Look for a new version when the app returns to the foreground and hourly while open.
        const check = () => { reg.update().catch(() => {}); };
        document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
        setInterval(check, 60 * 60 * 1000);
      })
      .catch(() => { registered = false; });
  };

  // A controller swap after SKIP_WAITING means the new version is live: reload once into it.
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reloading || !waiting) return;
    reloading = true;
    location.reload();
  });

  if (document.readyState === 'complete') start();
  else window.addEventListener('load', start, { once: true });
}
