/**
 * Adaptive quality: a frame-time governor that walks the tier ladder in art/quality.ts.
 *
 * Acts only while a run is being played (not in menus, paused, or with the tab hidden) and only with
 * the 'high' setting ('low' pins the bottom tier). Real frame intervals (performance.now between
 * frames, independent of the sim/time scale) feed a ~2 s rolling window, evaluated twice a second.
 * The display's frame interval is learned from the fastest window seen in any phase (menu included):
 *
 *   down  window average > 22 ms (below ~45 fps) and > 1.15 x the display interval (so a display
 *         locked at 30 Hz is not "slow"), at least 5 s after the last change
 *   up    average < max(12 ms, 1.08 x display interval), i.e. hitting vsync, for 10 s straight,
 *         at least 5 s after the last change, and only to a tier that has not already failed twice
 *
 * Frames longer than 250 ms (tab switch, GC, shader compile) reset the window instead of counting.
 * Dev builds show a small overlay (tier, average, display interval) at the bottom left.
 */
import { useEffect, useSyncExternalStore } from 'react';
import { useFrame } from './perf';
import { useGameStore } from './useGameStore';
import { LOW_TIER, TIERS, getQuality, getTier, getTierParams, onTierChange, setTier, type TierParams } from './art/quality';

const WINDOW_MS = 2000;
const EVAL_MS = 500;
const DOWN_MS = 22;
const UP_MS = 12;
const MIN_GAP_MS = 5000;
const UP_AFTER_MS = 10000;
const MAX_FRAME_MS = 250;
const RING = 512;

const gov = {
  last: 0,
  ring: new Float32Array(RING),
  head: 0,
  len: 0,
  sum: 0,
  spanMs: 0,
  lastEval: 0,
  lastChange: -1e9,
  goodMs: 0,
  avg: 0,
  refresh: 0,
  /** Display frame interval: the smallest ~20th-percentile interval seen this session (menu included). */
  best: Infinity,
  /** Last phase key ('playing' or not): the window restarts when it changes. */
  playing: false,
  /** downgrades away from each tier; a tier that failed twice is not retried this session */
  failed: new Uint8Array(TIERS.length),
  scratch: new Float32Array(RING),
  /** dev/harness switch: hold the current tier */
  disabled: false,
};

function resetWindow() {
  gov.len = 0;
  gov.sum = 0;
  gov.spanMs = 0;
  gov.goodMs = 0;
  gov.last = 0;
}

/** ~20th percentile of the window: the display's frame interval when frames are vsync-locked. */
function refreshInterval(): number {
  const n = gov.len;
  const a = gov.scratch;
  for (let i = 0; i < n; i++) a[i] = gov.ring[(gov.head - 1 - i + RING) % RING];
  const s = a.subarray(0, n).sort();
  return s[Math.floor(n * 0.2)];
}

function change(to: number, now: number) {
  gov.lastChange = now;
  gov.goodMs = 0;
  setTier(to);
  resetWindow();
}

function evaluate(now: number, act: boolean) {
  if (gov.spanMs < WINDOW_MS * 0.75) return;
  const avg = gov.sum / gov.len;
  gov.best = Math.min(gov.best, refreshInterval());
  // Unknown display rate: assume 60 Hz. A 30 Hz-locked display (battery saver) shows up as never
  // producing faster frames, not even in the menu, and is then not treated as "slow".
  const refresh = Number.isFinite(gov.best) ? gov.best : 1000 / 60;
  gov.avg = avg;
  gov.refresh = refresh;
  if (!act) return;
  const tier = getTier();
  const since = now - gov.lastChange;
  if (avg > DOWN_MS && avg > refresh * 1.15) {
    gov.goodMs = 0;
    if (since >= MIN_GAP_MS && tier < LOW_TIER) {
      if (gov.failed[tier] < 255) gov.failed[tier]++;
      change(tier + 1, now);
    }
    return;
  }
  if (avg < Math.max(UP_MS, refresh * 1.08)) gov.goodMs += EVAL_MS;
  else gov.goodMs = 0;
  if (gov.goodMs >= UP_AFTER_MS && since >= MIN_GAP_MS && tier > 0 && gov.failed[tier - 1] < 2) change(tier - 1, now);
}

function step() {
  const now = performance.now();
  if (typeof document !== 'undefined' && document.hidden) {
    resetWindow();
    return;
  }
  const s = useGameStore.getState();
  const playing = s.phase === 'playing' && !s.paused;
  const last = gov.last;
  gov.last = now;
  if (!last) return;
  feedGovernor(now, now - last, playing && getQuality() !== 'low' && !gov.disabled, playing);
  if (import.meta.env.DEV && now - gov.lastEval < 1) updateOverlay();
}

/**
 * One real frame interval (ms) at time `now` (ms). Exported for tests; the app feeds it from step().
 * Frames longer than MAX_FRAME_MS reset the window instead of counting.
 */
export function feedGovernor(now: number, dt: number, act = true, playing = act): void {
  if (playing !== gov.playing) {
    // menu frames only teach the display rate; the gameplay window starts fresh
    gov.playing = playing;
    resetWindow();
    gov.last = now;
    return;
  }
  if (dt > MAX_FRAME_MS) {
    resetWindow();
    gov.last = now;
    return;
  }
  // push, then drop samples older than the window
  if (gov.len === RING) {
    const old = gov.ring[(gov.head - gov.len + RING) % RING];
    gov.sum -= old;
    gov.spanMs -= old;
    gov.len--;
  }
  gov.ring[gov.head] = dt;
  gov.head = (gov.head + 1) % RING;
  gov.len++;
  gov.sum += dt;
  gov.spanMs += dt;
  while (gov.len > 1 && gov.spanMs - gov.ring[(gov.head - gov.len + RING) % RING] >= WINDOW_MS) {
    const old = gov.ring[(gov.head - gov.len + RING) % RING];
    gov.sum -= old;
    gov.spanMs -= old;
    gov.len--;
  }
  if (now - gov.lastEval >= EVAL_MS) {
    gov.lastEval = now;
    evaluate(now, act);
  }
}

/** Tests: forget all history (window, failures, last change). */
export function resetGovernor(): void {
  resetWindow();
  gov.lastEval = 0;
  gov.lastChange = -1e9;
  gov.failed.fill(0);
  gov.avg = 0;
  gov.refresh = 0;
  gov.best = Infinity;
  gov.playing = false;
}

/** Mount once inside the Canvas: runs the governor every frame. */
export function useFrameGovernor(): void {
  useFrame(step);
}

const subscribeTier = (cb: () => void) => onTierChange(cb);

/** Current tier parameters (re-renders only when the tier changes). */
export function useTierParams(): TierParams {
  return useSyncExternalStore(subscribeTier, getTierParams, getTierParams);
}

/** Snapshot for tests / the dev harness. */
export function governorState() {
  return { tier: getTier(), avgMs: +gov.avg.toFixed(2), refreshMs: +gov.refresh.toFixed(2), goodMs: gov.goodMs, failed: Array.from(gov.failed) };
}

/* ------------------------------------------------------------------ dev overlay */

let overlay: HTMLDivElement | null = null;

function updateOverlay() {
  if (!import.meta.env.DEV || typeof document === 'undefined') return;
  if (!overlay) {
    overlay = document.createElement('div');
    overlay.style.cssText =
      'position:fixed;left:4px;bottom:4px;z-index:9999;font:10px/1.2 monospace;color:#9f9;background:rgba(0,0,0,.55);padding:2px 4px;pointer-events:none;border-radius:3px';
    document.body.appendChild(overlay);
  }
  overlay.textContent = `Q${getTier()}${getQuality() === 'low' ? ' (low)' : ''} ${gov.avg.toFixed(1)}ms vs ${gov.refresh.toFixed(1)}`;
}

/** Dev only: keep the overlay text current when the tier changes outside the governor (settings). */
export function useGovernorOverlay(): void {
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    updateOverlay();
    return onTierChange(updateOverlay);
  }, []);
}

if (import.meta.env.DEV && typeof window !== 'undefined') {
  (window as unknown as { __gov: unknown }).__gov = {
    state: governorState,
    setTier,
    /** hold the tier (benchmarks): __gov.hold(0) */
    hold: (t: number | null) => {
      gov.disabled = t !== null;
      if (t !== null) setTier(t);
      resetWindow();
    },
  };
}
