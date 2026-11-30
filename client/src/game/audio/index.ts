/**
 * DIG DOWN audio. Everything is synthesised in code (./synth, ./sfx, ./music); nothing is loaded.
 *
 *   initAudio()                 once at app start: graph, lifecycle (tab pause, unlock, M key),
 *                               background rendering, and the director (sim events -> sounds).
 *   useAudioSettings / setMuted / toggleMuted / setMusicVolume / setSfxVolume   persisted settings
 *   startMusic / stopMusic / setMusicMode('menu'|'play'|'paused')               music transport
 *   playSfx(id, opts)           low-level one-shot (prefer adding a mapping in director.ts)
 *   uiSfx.move/select/back/buy/denied()                                         menu blips
 *   window.__audioDebug()       counts per sfx, music state, render timings + memory
 */
import { debugState, installLifecycle, startRendering, toggleMuted } from './engine';
import { debugSimEvent, startDirector, uiSfx } from './director';
import { wavDataUri } from './synth';

export {
  useAudioSettings,
  setMuted,
  toggleMuted,
  setMusicVolume,
  setSfxVolume,
  playSfx,
  startMusic,
  stopMusic,
  setMusicMode,
  setMusicIntensity,
  setMusicTrack,
  duckMusic,
  type AudioSettings,
  type MusicMode,
  type SfxName,
  type PlayOpts,
} from './engine';
export { uiSfx, biomeAtDepth } from './director';
export { SFX_RECIPES as SFX, SFX_IDS, type SfxId } from './sfx';

/** Build a 16-bit mono WAV data URI from a sample function f(t seconds) -> [-1,1]. */
export function synthWav(duration: number, f: (t: number) => number, sampleRate = 22050): string {
  const n = Math.max(1, Math.floor(duration * sampleRate));
  const buf = new Float32Array(n);
  for (let i = 0; i < n; i++) buf[i] = f(i / sampleRate);
  return wavDataUri([buf], sampleRate);
}

let initialised = false;

export function initAudio() {
  if (initialised || typeof window === 'undefined') return;
  initialised = true;
  installLifecycle();
  startDirector();
  // Let first paint happen before spinning up the render worker.
  const kick = () => startRendering();
  const w = window as unknown as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => void };
  if (w.requestIdleCallback) w.requestIdleCallback(kick, { timeout: 400 });
  else setTimeout(kick, 100);

  window.addEventListener('keydown', (e) => {
    if (e.code !== 'KeyM' || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
    toggleMuted();
  });

  // Debug/testing hook.
  (window as unknown as { __audioDebug?: () => unknown }).__audioDebug = debugState;
  if (import.meta.env.DEV) {
    const w = window as unknown as { __audioUi?: typeof uiSfx; __audioSimEvent?: typeof debugSimEvent };
    w.__audioUi = uiSfx;
    w.__audioSimEvent = debugSimEvent;
  }
}
