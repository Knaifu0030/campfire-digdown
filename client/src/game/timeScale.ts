/**
 * View-driver time feel. The simulation always steps with its fixed dt; what
 * changes here is how much real frame time is fed into the accumulator
 * (session.advanceSim multiplies the frame delta by getTimeScale()). View code
 * (particles, debris, animation) uses viewDt() so it freezes/slows together.
 *
 *   requestHitStop(ms)            freeze for ms of REAL time (ignored under reduced motion)
 *   slowMo(scale, holdSec, rate)  ease to `scale`, hold for holdSec real seconds, ease back to 1
 *   setTimeScale(scale, rate)     ease to `scale` and stay there until changed / reset
 *
 * stepTimeScale(rawDelta) is called once per rendered frame by <FeelDirector/>.
 *
 * Assist slow mode (settings.assistSlowMode) multiplies the BASE scale by
 * ASSIST_TIME_SCALE; hit-stop and slow-mo compose on top. The sim and its
 * replay are unchanged (it is only stepped slower in wall-clock time), so
 * session.ts marks such runs as assisted and they are not submitted to the
 * leaderboards (net store status 'assist-run').
 */
import { isReducedMotion } from './art/motionPrefs';
import { useSettings } from './ui/settingsStore';

/** Base time scale while assist slow mode is on. */
export const ASSIST_TIME_SCALE = 0.8;

/** True while the assist slow-mode setting is on. */
export function isAssistSlowMode(): boolean {
  return useSettings.getState().assistSlowMode === true;
}

/** Base scale before hit-stop / slow-mo: ASSIST_TIME_SCALE with assist slow mode, else 1. */
export function getBaseTimeScale(): number {
  return isAssistSlowMode() ? ASSIST_TIME_SCALE : 1;
}

const st = { scale: 1, target: 1, rate: 12, hold: 0, hitStop: 0 };

export function requestHitStop(ms: number): void {
  if (isReducedMotion()) return;
  st.hitStop = Math.max(st.hitStop, Math.min(250, ms) / 1000);
}

export function setTimeScale(scale: number, rate = 12): void {
  st.target = Math.min(1, Math.max(0.05, scale));
  st.rate = rate;
  st.hold = 0;
}

export function slowMo(scale: number, holdSec: number, rate = 14): void {
  st.target = Math.min(1, Math.max(0.05, scale));
  st.rate = rate;
  st.hold = holdSec;
}

export function resetTimeScale(): void {
  st.scale = 1;
  st.target = 1;
  st.hold = 0;
  st.hitStop = 0;
}

/** Advance the ramps by one real frame. */
export function stepTimeScale(rawDelta: number): void {
  const dt = Math.min(rawDelta, 0.05);
  if (st.hitStop > 0) st.hitStop -= dt;
  if (st.hold > 0) {
    st.hold -= dt;
    if (st.hold <= 0) {
      st.hold = 0;
      st.target = 1;
      st.rate = Math.min(st.rate, 8);
    }
  }
  st.scale += (st.target - st.scale) * Math.min(1, st.rate * dt);
  if (Math.abs(st.target - st.scale) < 0.002) st.scale = st.target;
}

/** Current multiplier applied to the frame delta (0 during a hit-stop), including the assist base scale. */
export function getTimeScale(): number {
  return st.hitStop > 0 ? 0 : st.scale * getBaseTimeScale();
}

/** Scaled, clamped frame delta for view code. */
export function viewDt(delta: number): number {
  return Math.min(delta, 0.05) * getTimeScale();
}
