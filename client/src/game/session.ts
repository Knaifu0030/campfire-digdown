/**
 * Glue between the pure simulation (./sim) and the rendering/UI layer:
 * fixed-timestep driving, event dispatch to view listeners, and syncing the
 * UI-facing fields into the zustand store.
 *
 * Run lifecycle
 *   startRun({ mode: 'normal' | 'daily', seed? })  (or startRun('daily'))
 *       normal: random seed (or `seed`) + upgrade modifiers from the save
 *       daily:  today's UTC daily seed + identity modifiers
 *       Resets the sim/fx/driver and records mode/seed in the store (beginRun).
 *       The phase still switches to 'playing' via store.startGame() (menu transition).
 *   finishRun()  the single end-of-run path (SimDriver calls it on game over): snapshots the sim
 *       into a RunResult and hands it to store.finishRun (banking, bests, missions, unlocks,
 *       lifetime stats, one save write, lastRunSummary). Safe to call twice.
 *   currentRunResult()  live RunResult of the run in progress (for in-run mission progress).
 *   isRunAssisted()  assist slow mode was on during this run (not submitted to leaderboards).
 *   resetGameState(seed?)  legacy: startRun({ mode: 'normal', seed }).
 */
import {
  sim,
  resetSim,
  stepSim,
  comboMultiplier,
  FIXED_DT,
  type SimInput,
  type SimEvent,
  type SimEventListener,
} from './sim/simulation';
import { effectiveComboWindow, effectiveDashCooldown } from './sim/simulation';
import { randomSeed } from './sim/rng';
import { resetFx } from './fx';
import { getTimeScale, isAssistSlowMode } from './timeScale';

/** View-driver time feel (the sim keeps its fixed step; only the frame delta fed to the accumulator is scaled). */
export { requestHitStop, setTimeScale, slowMo } from './timeScale';
import { useGameStore, type GameStoreState } from './useGameStore';
import { loadSave } from './save';
import { planRun, type RunConfig, type RunSummary } from './meta/progression';
import { runResultFromSim, type RunMode, type RunResult } from './meta/runResult';
import { beginReplayRecording, recordReplayInput, takeReplay } from './net/recorder';
import { onRunFinished } from './net';
import { PERF, callerName, instrumentStore, perfAdd, perfCount, perfNow } from './perf';

/** Max frame time fed into the accumulator (same 0.05s clamp the game always used). */
const MAX_FRAME_DELTA = 0.05;

const listeners = new Set<SimEventListener>();

/** Subscribe to simulation events. Returns an unsubscribe function. */
export function addSimEventListener(fn: SimEventListener): () => void {
  if (PERF) {
    // dev: time each listener under the name of the code that subscribed it
    const name = 'event:' + callerName(/session\.ts/);
    const inner = fn;
    fn = (e) => {
      const t0 = perfNow();
      inner(e);
      perfAdd(name, t0);
    };
  }
  const l = fn;
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

function dispatch(events: readonly SimEvent[]) {
  for (let i = 0; i < events.length; i++) {
    const e = events[i];
    listeners.forEach((l) => l(e));
  }
}

/**
 * Render interpolation (view only): the sim steps at 120 Hz, displays run at 60/90/120/144 Hz, so a frame
 * covers 1, 2 or a varying number of steps (90 Hz: 1,1,2,...). Drawing the player at the last step's
 * position makes its on-screen speed beat by up to one step (~0.08 world units at max fall speed,
 * ~0.25 while dashing). The player and the follow camera draw at
 *   prev + (current - prev) * alpha,  alpha = accumulator / FIXED_DT
 * i.e. between the last two sim states (at most one step = 8.3 ms behind). The sim is untouched.
 */
export const renderLerp = { alpha: 1, prevX: 0, prevY: 0 };

/** Interpolated player position for drawing (see renderLerp). */
export function playerRenderX(): number {
  const p = sim.player;
  return renderLerp.prevX + (p.visualX - renderLerp.prevX) * renderLerp.alpha;
}
export function playerRenderY(): number {
  const p = sim.player;
  return renderLerp.prevY + (p.y - renderLerp.prevY) * renderLerp.alpha;
}

function snapRenderLerp() {
  renderLerp.prevX = sim.player.visualX;
  renderLerp.prevY = sim.player.y;
  renderLerp.alpha = 1;
}

const driver = {
  accumulator: 0,
  /** True once assist slow mode was on at any point of the current run (such runs skip the leaderboards). */
  assisted: false,
  /** Input edges latched between steps so presses on frames without a step are not lost. */
  pending: { moveLeft: false, moveRight: false, dash: false } as SimInput,
};

export interface StartRunOptions {
  mode: RunMode;
  /** Normal mode only: force a seed (default: random). Ignored for daily runs. */
  seed?: number | string;
  /** Clock used for the daily date (default: now). */
  now?: Date;
}

/** Start a fresh run: compute seed + modifiers, reset the sim, record the mode in the store. */
export function startRun(opts: StartRunOptions | RunMode = 'normal'): RunConfig {
  const o: StartRunOptions = typeof opts === 'string' ? { mode: opts } : opts;
  const config = planRun(loadSave(), o.mode, o.now ?? new Date(), randomSeed());
  if (o.mode !== 'daily' && o.seed !== undefined) {
    resetSim(o.seed, sim, { modifiers: config.modifiers });
    config.seed = sim.seed;
  } else {
    resetSim(config.seed, sim, { modifiers: config.modifiers });
  }
  beginReplayRecording(sim, config.mode, config.dailyDate); // leaderboard replay (net/)
  resetFx();
  driver.accumulator = 0;
  driver.assisted = isAssistSlowMode();
  driver.pending.moveLeft = false;
  driver.pending.moveRight = false;
  driver.pending.dash = false;
  snapRenderLerp();
  useGameStore.getState().beginRun(config);
  return config;
}

/** Legacy entry point: a normal run (new random seed unless one is given). */
export function resetGameState(seed?: number | string) {
  startRun({ mode: 'normal', seed });
}

/** Snapshot of the run in progress (or just finished) as a RunResult. */
export function currentRunResult(): RunResult {
  const st = useGameStore.getState();
  return runResultFromSim(sim, st.runMode, st.runDailyDate ?? undefined);
}

/** End the run: bank + persist via the store. Returns null if it was already finished. */
export function finishRun(): RunSummary | null {
  const summary = useGameStore.getState().finishRun(currentRunResult());
  // Leaderboard: queue the replay (auto-submitted when a player name is set). Never throws.
  // Runs played (even partly) with assist slow mode are not submitted (net status 'assist-run').
  if (summary) onRunFinished(takeReplay(sim), { score: summary.score, depth: summary.depth }, { assist: driver.assisted });
  return summary;
}

/** True if assist slow mode was on at any point of the current (or just finished) run. */
export function isRunAssisted(): boolean {
  return driver.assisted;
}

/**
 * Feed one rendered frame into the sim: latch input, run as many fixed steps
 * as the accumulated time allows, dispatch each step's events.
 * Returns true if the run ended (death sequence finished) during this frame.
 */
export function advanceSim(frameDelta: number, input: SimInput): boolean {
  const pending = driver.pending;
  pending.moveLeft ||= input.moveLeft;
  pending.moveRight ||= input.moveRight;
  pending.dash ||= input.dash;

  if (!driver.assisted && isAssistSlowMode() && !sim.gameOver) driver.assisted = true;
  driver.accumulator += Math.min(frameDelta, MAX_FRAME_DELTA) * getTimeScale();
  while (driver.accumulator >= FIXED_DT) {
    driver.accumulator -= FIXED_DT;
    recordReplayInput(sim.tick + 1, pending); // exactly the input this step gets (net/recorder)
    renderLerp.prevX = sim.player.visualX;
    renderLerp.prevY = sim.player.y;
    const t0 = perfNow();
    stepSim(FIXED_DT, pending);
    perfAdd('sim.step', t0);
    pending.moveLeft = false;
    pending.moveRight = false;
    pending.dash = false;
    if (sim.events.length > 0) dispatch(sim.events);
    if (sim.gameOver) {
      driver.accumulator = 0;
      snapRenderLerp();
      return true;
    }
  }
  renderLerp.alpha = driver.accumulator / FIXED_DT;
  // a teleport (revive, dev tools) must not be drawn as a slide
  if (Math.abs(sim.player.y - renderLerp.prevY) > 2) snapRenderLerp();
  return false;
}

const q10 = (t: number) => Math.ceil(t * 10) / 10;
const q50 = (t: number) => Math.ceil(t * 50) / 50;

/** Copy UI-facing sim values into the store, only touching fields that changed. */
export function syncStoreFromSim() {
  const st = useGameStore.getState();
  let patch: Partial<GameStoreState> | null = null;
  const set = <K extends keyof GameStoreState>(k: K, v: GameStoreState[K]) => {
    if (st[k] !== v) (patch ??= {})[k] = v;
  };

  if (sim.player.alive) set('depth', sim.depth);
  set('gems', sim.gems);
  set('score', sim.score);
  set('combo', sim.combo);
  set('multiplier', comboMultiplier(sim.combo));
  set('comboTimerPct', sim.combo > 0 ? q50(sim.comboTimer / effectiveComboWindow(sim)) : 0);
  set('heat', q50(sim.player.heat));
  set('bestCombo', sim.bestCombo);

  const pu = sim.powerups;
  set('shieldActive', pu.shield > 0);
  set('shieldTimer', q10(pu.shield));
  set('magnetActive', pu.magnet > 0);
  set('magnetTimer', q10(pu.magnet));
  set('speedBurstActive', pu.speedBurst > 0);
  set('speedBurstTimer', q10(pu.speedBurst));
  set('drillActive', pu.drill > 0);
  set('drillTimer', q10(pu.drill));

  set('activeEvent', sim.worldEvent.active);
  set('eventTimeLeft', q10(sim.worldEvent.timeLeft));
  set('pendingEvent', sim.worldEvent.pending);
  set('warningLeft', q10(sim.worldEvent.warningLeft));
  set('dashCooldownPct', q50(sim.player.dashCooldown / effectiveDashCooldown(sim)));
  set('revivesLeft', sim.revivesLeft);
  set('invulnerable', sim.player.invulnTimer > 0);

  if (patch) useGameStore.setState(patch);
}

// Dev-only debugging hook (stripped from production builds): drive the sim from the console / Playwright.
if (import.meta.env.DEV && typeof window !== 'undefined') {
  instrumentStore('game', useGameStore);
  useGameStore.subscribe(() => perfCount('stateChange:game'));
  (window as unknown as { __dig: unknown }).__dig = { sim, resetGameState, startRun, finishRun, currentRunResult, useGameStore };
}
