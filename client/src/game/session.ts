/**
 * Glue between the pure simulation (./sim) and the rendering/UI layer:
 * fixed-timestep driving, event dispatch to view listeners, and syncing the
 * UI-facing fields into the zustand store.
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
import { randomSeed } from './sim/rng';
import { resetFx } from './fx';
import { useGameStore, type GameStoreState } from './useGameStore';
import { DASH_COOLDOWN, COMBO_WINDOW } from './constants';

/** Max frame time fed into the accumulator (same 0.05s clamp the game always used). */
const MAX_FRAME_DELTA = 0.05;

const listeners = new Set<SimEventListener>();

/** Subscribe to simulation events. Returns an unsubscribe function. */
export function addSimEventListener(fn: SimEventListener): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

function dispatch(events: readonly SimEvent[]) {
  for (let i = 0; i < events.length; i++) {
    const e = events[i];
    listeners.forEach((l) => l(e));
  }
}

const driver = {
  accumulator: 0,
  /** Input edges latched between steps so presses on frames without a step are not lost. */
  pending: { moveLeft: false, moveRight: false, dash: false } as SimInput,
};

/** Start a fresh run (new random seed unless one is given). */
export function resetGameState(seed: number | string = randomSeed()) {
  resetSim(seed);
  resetFx();
  driver.accumulator = 0;
  driver.pending.moveLeft = false;
  driver.pending.moveRight = false;
  driver.pending.dash = false;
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

  driver.accumulator += Math.min(frameDelta, MAX_FRAME_DELTA);
  while (driver.accumulator >= FIXED_DT) {
    driver.accumulator -= FIXED_DT;
    stepSim(FIXED_DT, pending);
    pending.moveLeft = false;
    pending.moveRight = false;
    pending.dash = false;
    if (sim.events.length > 0) dispatch(sim.events);
    if (sim.gameOver) {
      driver.accumulator = 0;
      return true;
    }
  }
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
  set('comboTimerPct', sim.combo > 0 ? q50(sim.comboTimer / COMBO_WINDOW) : 0);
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
  set('dashCooldownPct', q50(sim.player.dashCooldown / DASH_COOLDOWN));

  if (patch) useGameStore.setState(patch);
}

// Dev-only debugging hook (stripped from production builds): drive the sim from the console / Playwright.
if (import.meta.env.DEV && typeof window !== 'undefined') {
  (window as unknown as { __dig: unknown }).__dig = { sim, resetGameState, useGameStore };
}
