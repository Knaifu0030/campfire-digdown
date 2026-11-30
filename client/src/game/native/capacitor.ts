/**
 * Android (Capacitor) integration. Only ever loaded via dynamic import from native/index.ts when
 * Capacitor.isNativePlatform() is true, so none of this is in the web bundle's critical path.
 *
 *   back button      -> ui/native.handleBackAction(); minimise the app when it returns false (menu hub)
 *   app pause/resume -> pause a running game, suspend/resume the shared AudioContext
 *   keep awake       -> native FLAG_KEEP_SCREEN_ON (DigDownNative plugin) while phase === 'playing' && !paused
 *   system bars      -> immersive fullscreen (also enforced in MainActivity.java), re-hidden on resume
 *   splash           -> hidden after the first painted frames
 *   haptics          -> native/haptics.ts backend is loaded
 */
import { Capacitor, registerPlugin, SystemBars } from '@capacitor/core';
import { App } from '@capacitor/app';
import { SplashScreen } from '@capacitor/splash-screen';
import { Howler } from 'howler';
import { useGameStore } from '../useGameStore';
import { handleBackAction } from '../ui/native';
import { initNativeHaptics } from './haptics';

interface DigDownNativePlugin {
  keepAwake(opts: { enabled: boolean }): Promise<void>;
  immersive(): Promise<void>;
}
const DigDownNative = registerPlugin<DigDownNativePlugin>('DigDownNative');

const safe = (p: Promise<unknown> | undefined) => { void p?.catch(() => {}); };

function hideBars() {
  safe(SystemBars.hide());
  safe(DigDownNative.immersive());
}

function setAudioActive(active: boolean) {
  try {
    const ctx = Howler.ctx;
    if (!ctx) return;
    if (active) { if (ctx.state === 'suspended') safe(ctx.resume()); }
    else if (ctx.state === 'running') safe(ctx.suspend());
  } catch { /* audio not initialised yet */ }
}

export async function initCapacitor(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;

  await initNativeHaptics();
  hideBars();

  // Hardware / gesture back.
  safe(App.addListener('backButton', () => {
    if (!handleBackAction()) safe(App.minimizeApp());
  }) as unknown as Promise<unknown>);

  // Background / foreground.
  safe(App.addListener('appStateChange', ({ isActive }) => {
    if (!isActive) {
      const s = useGameStore.getState();
      if (s.phase === 'playing' && !s.paused) s.setPaused(true);
      setAudioActive(false);
    } else {
      setAudioActive(true);
      hideBars();
    }
  }) as unknown as Promise<unknown>);

  // Keep the screen on only while a run is actually progressing.
  let awake = false;
  const syncAwake = () => {
    const s = useGameStore.getState();
    const want = s.phase === 'playing' && !s.paused;
    if (want === awake) return;
    awake = want;
    safe(DigDownNative.keepAwake({ enabled: want }));
  };
  useGameStore.subscribe(syncAwake);
  syncAwake();

  // Hide the splash once the first frames have painted.
  requestAnimationFrame(() => requestAnimationFrame(() => {
    safe(SplashScreen.hide({ fadeOutDuration: 200 }));
  }));
}
