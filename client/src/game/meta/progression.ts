/**
 * Run lifecycle rules for the meta layer, as pure functions over SaveData.
 * session.ts / useGameStore.ts call these and do the I/O (sim reset, storage).
 *
 * Public API
 *   type RunConfig = { mode, seed, modifiers, dailyDate? }
 *   planRun(save, mode, now, randomSeed): RunConfig
 *       normal: the given random seed + getRunModifiers(save)
 *       daily:  dailySeed(dailyDateKey(now)) + IDENTITY modifiers
 *   type RunSummary (what the game-over screen shows)
 *   finishRunOnSave(save, run, now?): { save, summary }
 *       1. bank gems: gemsBanked = floor(run.gems * run.gemValueMult) (bonus = banked - gems)
 *       2. bests: normal -> bestDepth/bestScore; daily -> today's daily record (+attempts, rollover)
 *       3. lifetime stats + runs (+ dailyRuns)
 *       4. missions (rewards are paid into the bank)
 *       5. achievement cosmetics
 *   type MetaState, metaFromSave(save, now?): MetaState   UI-facing snapshot for the store
 */
import type { SaveData, LifetimeStats, DailyRecord, MissionState } from '../save';
import { IDENTITY_MODIFIERS, type RunModifiers } from '../sim/modifiers';
import { getRunModifiers, type UpgradeLevels } from './upgrades';
import { applyRunToMissions } from './missions';
import { applyAchievementUnlocks, cosmetic, type CosmeticKind } from './cosmetics';
import { applyDailyResult, dailyDateKey, dailySeed, sanitiseDailyHistory, todayRecord } from './daily';
import type { RunMode, RunResult } from './runResult';

export interface RunConfig {
  mode: RunMode;
  seed: number;
  modifiers: RunModifiers;
  /** UTC date key of the daily challenge (daily mode only). */
  dailyDate?: string;
}

export function planRun(save: SaveData, mode: RunMode, now: Date, randomSeed: number): RunConfig {
  if (mode === 'daily') {
    const dailyDate = dailyDateKey(now);
    return { mode, seed: dailySeed(dailyDate), modifiers: { ...IDENTITY_MODIFIERS }, dailyDate };
  }
  return { mode: 'normal', seed: randomSeed >>> 0, modifiers: getRunModifiers(save) };
}

export interface UnlockInfo {
  id: string;
  kind: CosmeticKind;
  name: string;
}

export interface RunSummary {
  mode: RunMode;
  dailyDate?: string;
  score: number;
  depth: number;
  bestCombo: number;
  /** Gems picked up during the run. */
  gemsCollected: number;
  /** Extra gems from the gem-value upgrade. */
  gemBonus: number;
  /** gemsCollected + gemBonus (mission rewards not included). */
  gemsEarned: number;
  /** Sum of mission rewards paid by this run. */
  missionRewardGems: number;
  missionsCompleted: MissionState[];
  newUnlocks: UnlockInfo[];
  /** Normal mode: vs. bestScore/bestDepth. Daily mode: vs. today's earlier attempts. */
  newBestScore: boolean;
  newBestDepth: boolean;
  /** Today's daily record after this run (daily mode only). */
  daily?: DailyRecord;
  /** Bank after everything was paid. */
  totalGems: number;
}

function addLifetime(l: LifetimeStats, run: RunResult): LifetimeStats {
  return {
    blocksBroken: l.blocksBroken + run.blocksBroken,
    gemsCollected: l.gemsCollected + run.gems,
    nearMisses: l.nearMisses + run.nearMisses,
    crackedSmashed: l.crackedSmashed + run.crackedSmashed,
    tntExploded: l.tntExploded + run.tntExploded,
    powerupsCollected: l.powerupsCollected + run.powerupsCollected,
    dashesUsed: l.dashesUsed + run.dashesUsed,
    lavaTouches: l.lavaTouches + run.lavaTouches,
    revivesUsed: l.revivesUsed + run.revivesUsed,
    totalDepth: l.totalDepth + run.depth,
    totalScore: l.totalScore + run.score,
    timePlayed: l.timePlayed + Math.floor(run.timeAlive),
    dailyRuns: l.dailyRuns + (run.mode === 'daily' ? 1 : 0),
    maxCombo: Math.max(l.maxCombo, run.bestCombo),
    deepest: Math.max(l.deepest, run.depth),
    highestScore: Math.max(l.highestScore, run.score),
  };
}

function cleanRun(run: RunResult): RunResult {
  const n = (v: number) => (Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
  return {
    ...run,
    score: n(run.score), depth: n(run.depth), gems: n(run.gems), bestCombo: n(run.bestCombo),
    timeAlive: Number.isFinite(run.timeAlive) && run.timeAlive > 0 ? run.timeAlive : 0,
    gemValueMult: Number.isFinite(run.gemValueMult) && run.gemValueMult >= 1 ? run.gemValueMult : 1,
  };
}

export function finishRunOnSave(save: SaveData, rawRun: RunResult, now: Date = new Date()): { save: SaveData; summary: RunSummary } {
  const run = cleanRun(rawRun);
  const daily = run.mode === 'daily';

  // 1. bank
  const gemsEarned = Math.floor(run.gems * run.gemValueMult + 1e-9);
  const gemBonus = gemsEarned - run.gems;
  let next: SaveData = {
    ...save,
    totalGems: save.totalGems + gemsEarned,
    lifetimeGems: save.lifetimeGems + gemsEarned,
  };

  // 2. bests
  let newBestScore: boolean;
  let newBestDepth: boolean;
  let dailyRecord: DailyRecord | undefined;
  if (daily) {
    const r = applyDailyResult(next, run.dailyDate ?? dailyDateKey(now), run.score, run.depth);
    next = r.save;
    newBestScore = r.newBestScore;
    newBestDepth = r.newBestDepth;
    dailyRecord = r.record;
  } else {
    newBestScore = run.score > save.bestScore;
    newBestDepth = run.depth > save.bestDepth;
    next = { ...next, bestScore: Math.max(save.bestScore, run.score), bestDepth: Math.max(save.bestDepth, run.depth) };
  }

  // 3. lifetime
  next = { ...next, runs: next.runs + 1, lifetime: addLifetime(next.lifetime, run) };

  // 4. missions
  const m = applyRunToMissions(next, run, now.getTime());
  next = m.save;

  // 5. achievements
  const a = applyAchievementUnlocks(next);
  next = a.save;

  const summary: RunSummary = {
    mode: run.mode,
    score: run.score,
    depth: run.depth,
    bestCombo: run.bestCombo,
    gemsCollected: run.gems,
    gemBonus,
    gemsEarned,
    missionRewardGems: m.rewardGems,
    missionsCompleted: m.completed,
    newUnlocks: a.unlocked.map((id) => {
      const c = cosmetic(id)!;
      return { id, kind: c.kind, name: c.name };
    }),
    newBestScore,
    newBestDepth,
    totalGems: next.totalGems,
  };
  if (daily) {
    summary.dailyDate = dailyRecord!.date;
    summary.daily = dailyRecord;
  }
  return { save: next, summary };
}

/** UI-facing snapshot of the save (store field `meta`). */
export interface MetaState {
  /** Spendable bank. */
  gems: number;
  lifetimeGems: number;
  runs: number;
  bestDepth: number;
  bestScore: number;
  upgrades: UpgradeLevels;
  missions: MissionState[];
  missionsCompleted: number;
  unlockedSkins: string[];
  selectedSkin: string;
  unlockedTrails: string[];
  selectedTrail: string;
  /** Today's daily record (empty if not played today). */
  daily: DailyRecord;
  dailyHistory: DailyRecord[];
  tutorialDone: boolean;
  lifetime: LifetimeStats;
}

export function metaFromSave(save: SaveData, now: Date = new Date()): MetaState {
  const today = dailyDateKey(now);
  // Yesterday's record belongs in the history view even before it is rolled over in storage.
  const history = save.daily.date && save.daily.date !== today && save.daily.attempts > 0
    ? sanitiseDailyHistory([save.daily, ...save.dailyHistory])
    : save.dailyHistory;
  return {
    gems: save.totalGems,
    lifetimeGems: save.lifetimeGems,
    runs: save.runs,
    bestDepth: save.bestDepth,
    bestScore: save.bestScore,
    upgrades: save.upgrades,
    missions: save.missions.active,
    missionsCompleted: save.missions.completedCount,
    unlockedSkins: save.unlockedSkins,
    selectedSkin: save.selectedSkin,
    unlockedTrails: save.unlockedTrails,
    selectedTrail: save.selectedTrail,
    daily: todayRecord(save, today),
    dailyHistory: history,
    tutorialDone: save.tutorialDone,
    lifetime: save.lifetime,
  };
}
