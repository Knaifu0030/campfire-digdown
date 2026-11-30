/**
 * RunResult: the plain summary of one run that the meta layer (missions,
 * banking, lifetime stats, daily record) consumes. Pure.
 *
 * Public API
 *   type RunMode = 'normal' | 'daily'
 *   type RunResult
 *   runResultFromSim(state, mode, dailyDate?): RunResult   snapshot of a SimState (finished or live)
 *   emptyRunResult(mode?): RunResult                         all-zero result (live display before a run)
 */
import type { SimState } from '../sim/simulation';

export type RunMode = 'normal' | 'daily';

export interface RunResult {
  mode: RunMode;
  /** UTC date key of the daily challenge played (daily mode only). */
  dailyDate?: string;
  score: number;
  /** Final depth in rows. */
  depth: number;
  /** Gems collected during the run (before the gem-value bonus). */
  gems: number;
  bestCombo: number;
  /** Seconds alive. */
  timeAlive: number;
  /** Bank multiplier in effect for this run (RunModifiers.gemValueMult; 1 for daily runs). */
  gemValueMult: number;
  blocksBroken: number;
  nearMisses: number;
  crackedSmashed: number;
  tntExploded: number;
  powerupsCollected: number;
  dashesUsed: number;
  lavaTouches: number;
  lavaSurvived: number;
  noDashDepth: number;
  revivesUsed: number;
}

export function emptyRunResult(mode: RunMode = 'normal'): RunResult {
  return {
    mode, score: 0, depth: 0, gems: 0, bestCombo: 0, timeAlive: 0, gemValueMult: 1,
    blocksBroken: 0, nearMisses: 0, crackedSmashed: 0, tntExploded: 0, powerupsCollected: 0,
    dashesUsed: 0, lavaTouches: 0, lavaSurvived: 0, noDashDepth: 0, revivesUsed: 0,
  };
}

export function runResultFromSim(state: SimState, mode: RunMode, dailyDate?: string): RunResult {
  const st = state.stats;
  const r: RunResult = {
    mode,
    score: Math.floor(state.score),
    depth: Math.floor(state.depth),
    gems: state.gems,
    bestCombo: state.bestCombo,
    timeAlive: st.timeAlive,
    gemValueMult: mode === 'daily' ? 1 : state.modifiers.gemValueMult,
    blocksBroken: st.blocksBroken,
    nearMisses: st.nearMisses,
    crackedSmashed: st.crackedSmashed,
    tntExploded: st.tntExploded,
    powerupsCollected: st.powerupsCollected,
    dashesUsed: st.dashesUsed,
    lavaTouches: st.lavaTouches,
    lavaSurvived: st.lavaSurvived,
    noDashDepth: st.noDashDepth,
    revivesUsed: st.revivesUsed,
  };
  if (mode === 'daily' && dailyDate) r.dailyDate = dailyDate;
  return r;
}
