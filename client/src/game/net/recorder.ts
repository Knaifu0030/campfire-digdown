/**
 * Replay recording glue for session.ts. Pure module state, no DOM.
 *
 *   beginReplayRecording(state, mode, dateKey?)   right after the sim was reset for a new run
 *   recordReplayInput(nextTick, input)            right before session.ts calls stepSim(FIXED_DT, input)
 *   takeReplay(state)                             at the end of the run: the Replay, or null if the run
 *                                                 did not reach game over / was not recorded / overflowed
 */
import type { SimInput, SimState } from '../sim/simulation';
import { inputMask, REPLAY_LIMITS, type Replay, type ReplayEvent, type ReplayMode } from './replay';
import { RULES_VERSION } from './rulesVersion';

interface Recording {
  mode: ReplayMode;
  dateKey?: string;
  seed: number;
  modifiers: Replay['modifiers'];
  events: ReplayEvent[];
  overflow: boolean;
}

let current: Recording | null = null;

export function beginReplayRecording(state: SimState, mode: ReplayMode, dateKey?: string): void {
  current = {
    mode,
    dateKey: mode === 'daily' ? dateKey : undefined,
    seed: state.seed >>> 0,
    modifiers: { ...state.modifiers },
    events: [],
    overflow: false,
  };
}

/** `nextTick` = the tick the step is about to produce (state.tick + 1). */
export function recordReplayInput(nextTick: number, input: SimInput): void {
  const rec = current;
  if (!rec) return;
  const mask = inputMask(input);
  if (mask === 0) return;
  if (nextTick > REPLAY_LIMITS.maxTicks || rec.events.length >= REPLAY_LIMITS.maxEvents) {
    rec.overflow = true;
    return;
  }
  rec.events.push({ tick: nextTick, mask });
}

/** Finish the recording. Returns null unless the run ended in game over within the replay limits. */
export function takeReplay(state: SimState): Replay | null {
  const rec = current;
  current = null;
  if (!rec || rec.overflow || !state.gameOver || state.tick < 1 || state.tick > REPLAY_LIMITS.maxTicks) return null;
  if (state.seed >>> 0 !== rec.seed) return null;
  const replay: Replay = {
    rulesVersion: RULES_VERSION,
    mode: rec.mode,
    seed: rec.seed,
    modifiers: rec.modifiers,
    ticks: state.tick,
    events: rec.events,
  };
  if (rec.mode === 'daily') {
    if (!rec.dateKey) return null;
    replay.dateKey = rec.dateKey;
  }
  return replay;
}

/** True while a run is being recorded (for tests/debugging). */
export function isRecording(): boolean {
  return current !== null;
}
