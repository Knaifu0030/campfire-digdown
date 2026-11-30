/**
 * Native-app integration: back handling, auto-pause, wake lock / fullscreen, gesture suppression.
 *
 *   handleBackAction(): boolean   single entry for the Android hardware back button / browser back (the
 *       Capacitor wrapper calls it from its `backButton` listener). Order: top registered sub-screen
 *       (menu sub-pages, settings, pause menu -> resume, game-over -> menu), else pause a running game,
 *       else false (nothing to do: the wrapper may exit/minimise).
 *   registerBackHandler(fn)       used by useFocusNav; returns an unregister function.
 *   useNativeIntegration()        mount once in <App/>.
 *   enterImmersive()              call from a user gesture when a run starts (touch devices only).
 */
import { useEffect } from 'react';
import { useGameStore } from '../useGameStore';
import { isMobile } from '../InputManager';
import { useSettings } from './settingsStore';

type BackHandler = () => void;
const stack: BackHandler[] = [];

export function registerBackHandler(fn: BackHandler): () => void {
  stack.push(fn);
  return () => {
    const i = stack.lastIndexOf(fn);
    if (i >= 0) stack.splice(i, 1);
  };
}

export function handleBackAction(): boolean {
  const top = stack[stack.length - 1];
  if (top) { top(); return true; }
  const s = useGameStore.getState();
  if (s.phase === 'playing' && !s.paused) { s.setPaused(true); return true; }
  return false;
}

/* ---- wake lock / fullscreen -------------------------------------------- */

interface WakeLockSentinelLike { release: () => Promise<void>; addEventListener?: (t: string, cb: () => void) => void }
let wakeLock: WakeLockSentinelLike | null = null;

async function acquireWakeLock() {
  try {
    const nav = navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<WakeLockSentinelLike> } };
    if (!nav.wakeLock || wakeLock) return;
    wakeLock = await nav.wakeLock.request('screen');
    wakeLock.addEventListener?.('release', () => { wakeLock = null; });
  } catch { wakeLock = null; }
}
function releaseWakeLock() {
  try { void wakeLock?.release(); } catch { /* ignore */ }
  wakeLock = null;
}

export function enterImmersive() {
  try {
    if (!isMobile() || document.fullscreenElement) return;
    void document.documentElement.requestFullscreen?.({ navigationUI: 'hide' } as FullscreenOptions)?.catch(() => {});
  } catch { /* fullscreen unavailable */ }
}

export function useNativeIntegration() {
  const phase = useGameStore((s) => s.phase);
  const paused = useGameStore((s) => s.paused);
  const running = phase === 'playing' && !paused;

  // Wake lock only while a run is actually progressing; browsers drop it when the tab hides, so re-acquire on return.
  useEffect(() => {
    if (!running) { releaseWakeLock(); return; }
    void acquireWakeLock();
    const vis = () => { if (document.visibilityState === 'visible') void acquireWakeLock(); };
    document.addEventListener('visibilitychange', vis);
    return () => { document.removeEventListener('visibilitychange', vis); releaseWakeLock(); };
  }, [running]);

  // Play-surface chrome: suppress selection / callout / pinch / long-press menu while a run is on screen.
  useEffect(() => {
    document.documentElement.classList.toggle('dd-playing', phase === 'playing');
    return () => document.documentElement.classList.remove('dd-playing');
  }, [phase]);

  useEffect(() => {
    const noMenu = (e: Event) => { if (useGameStore.getState().phase === 'playing') e.preventDefault(); };
    const noGesture = (e: Event) => e.preventDefault();
    const noPinch = (e: TouchEvent) => { if (e.touches.length > 1 && useGameStore.getState().phase === 'playing') e.preventDefault(); };
    document.addEventListener('contextmenu', noMenu);
    document.addEventListener('gesturestart', noGesture);
    document.addEventListener('touchstart', noPinch, { passive: false });
    return () => {
      document.removeEventListener('contextmenu', noMenu);
      document.removeEventListener('gesturestart', noGesture);
      document.removeEventListener('touchstart', noPinch);
    };
  }, []);

  // Auto-pause when the page/app is hidden or loses focus; the pause menu is waiting on return.
  useEffect(() => {
    const pause = () => {
      const s = useGameStore.getState();
      if (s.phase === 'playing' && !s.paused) s.setPaused(true);
    };
    const vis = () => { if (document.visibilityState === 'hidden') pause(); };
    document.addEventListener('visibilitychange', vis);
    window.addEventListener('pagehide', pause);
    window.addEventListener('blur', pause);
    return () => {
      document.removeEventListener('visibilitychange', vis);
      window.removeEventListener('pagehide', pause);
      window.removeEventListener('blur', pause);
    };
  }, []);

  // Browser back button: keep a sentinel history entry so "back" is routed to handleBackAction instead of leaving.
  useEffect(() => {
    try { history.pushState({ dd: 1 }, ''); } catch { return; }
    const onPop = () => {
      if (handleBackAction()) { try { history.pushState({ dd: 1 }, ''); } catch { /* ignore */ } }
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  // keep store referenced for tree-shaking-safe settings side effects
  useSettings.getState();
}
