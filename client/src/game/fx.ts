/**
 * View-only effect state shared between the feel director, camera, screen
 * overlay and post-processing: screen-shake trauma, camera punch/zoom, FOV
 * kick and full-screen flashes. Not part of the simulation (visual randomness
 * may use Math.random). Particles live in ./vfx.ts.
 */
import { resetTimeScale } from './timeScale';
import { getShakeScale, isReducedMotion } from './art/motionPrefs';

/** Trauma-based shake: shake amount = trauma^2 (see FollowCamera). */
export const camFx = {
  /** 0..1, decays linearly in real time. */
  trauma: 0,
  /** Camera push-in (fraction of the distance removed), eased to zoomTarget. */
  zoom: 0,
  zoomTarget: 0,
  /** Seconds before zoomTarget relaxes back to 0 (Infinity = stay until reset). */
  zoomHold: 0,
  /** Speed/dash kick 0..1 (FOV + pull-back). Target is derived per frame from the sim. */
  kick: 0,
};

export function addTrauma(v: number): void {
  const s = getShakeScale();
  if (s <= 0) return;
  camFx.trauma = Math.min(1, camFx.trauma + v);
}

export function punchZoom(amount: number, holdSec: number): void {
  if (isReducedMotion()) return;
  camFx.zoomTarget = amount;
  camFx.zoomHold = holdSec;
}

/** Full-screen colour flash (drawn by <ScreenFx/>). Linear rgb, alpha 0..1. */
export const flash = { r: 1, g: 1, b: 1, a: 0, decay: 3 };

export function triggerFlash(r: number, g: number, b: number, a: number, decayPerSec = 3): void {
  if (isReducedMotion()) return;
  if (a < flash.a * 0.6) return;
  flash.r = r; flash.g = g; flash.b = b;
  flash.a = Math.max(flash.a, a);
  flash.decay = decayPerSec;
}

/** Biome arrival sweep: 0..1 progress (-1 = idle) and the accent colour. */
export const sweep = { t: -1, r: 1, g: 1, b: 1, dur: 1.5 };

export function triggerSweep(r: number, g: number, b: number, dur = 1.5): void {
  if (isReducedMotion()) return;
  sweep.t = 0; sweep.r = r; sweep.g = g; sweep.b = b; sweep.dur = dur;
}

/** Bumped by resetFx so pooled view systems clear themselves at run start. */
export const fxGeneration = { n: 0 };

export function stepFx(realDt: number): void {
  const dt = Math.min(realDt, 0.05);
  camFx.trauma = Math.max(0, camFx.trauma - dt * 1.35);
  if (camFx.zoomHold > 0 && Number.isFinite(camFx.zoomHold)) {
    camFx.zoomHold -= dt;
    if (camFx.zoomHold <= 0) camFx.zoomTarget = 0;
  }
  camFx.zoom += (camFx.zoomTarget - camFx.zoom) * Math.min(1, 9 * dt);
  flash.a = Math.max(0, flash.a - flash.decay * dt);
  if (sweep.t >= 0) {
    sweep.t += dt / sweep.dur;
    if (sweep.t > 1) sweep.t = -1;
  }
}

export function resetFx(): void {
  camFx.trauma = 0;
  camFx.zoom = 0;
  camFx.zoomTarget = 0;
  camFx.zoomHold = 0;
  camFx.kick = 0;
  flash.a = 0;
  sweep.t = -1;
  fxGeneration.n++;
  resetTimeScale();
}

// Dev-only debugging hook: inspect/poke the feel state from the console / Playwright.
if (import.meta.env.DEV && typeof window !== 'undefined') {
  (window as unknown as { __fx: unknown }).__fx = { camFx, flash, sweep };
}
