/**
 * Missions: three active goals at a time, rewarded with gems. Pure.
 *
 * Public API
 *   type MissionId, MissionScope ('run' | 'cumulative'), MissionTemplate, MissionState, MissionsSave
 *   MISSION_TEMPLATES, MISSION_IDS, ACTIVE_MISSION_COUNT (3)
 *   missionTemplate(id): MissionTemplate | undefined
 *   describeMission(m): string                         e.g. "Reach 100m in one run"
 *   missionProgress(m, liveRun?): MissionProgress     { current, target, fraction 0..1, done }
 *       liveRun: a RunResult snapshot of the run in progress (see runResultFromSim) to show
 *       live progress: 'run' scope -> max(stored best, live value); 'cumulative' -> stored + live.
 *   applyRunToMissions(save, run, now?): { save, completed, rewardGems }
 *       Adds the run to every active mission, pays rewards into totalGems AND lifetimeGems,
 *       replaces completed missions and bumps completedCount. Returns a new save.
 *   defaultMissions(), sanitiseMissions(raw), fillMissions(ms, exclude?)   (used by save.ts)
 *   missionTierFor(completedCount): number
 *
 * Rules
 *   - 'run' missions keep the best single-run value as `progress`; 'cumulative' ones sum runs.
 *   - A mission is complete when progress >= target.
 *   - Replacement is deterministic: each pick uses Rng(deriveSeed(missions.seed, 'mission:' + rolls))
 *     and increments `rolls`. Active missions never share a template id; a just-completed
 *     template is not re-offered in the same refill.
 *   - Difficulty tier = floor(completedCount / 4), +1 with 25% chance, capped by the template's tiers.
 *     Templates with minTier above that tier are not offered (e.g. lava appears deep in the shaft).
 *   - target/reward are always re-derived from (template, tier), so tuning changes apply on load.
 */
import type { SaveData } from '../save';
import type { RunResult } from './runResult';
import { Rng, deriveSeed } from '../sim/rng';

export type MissionScope = 'run' | 'cumulative';

export type MissionId =
  | 'depthRun' | 'depthTotal' | 'gemsRun' | 'gemsTotal' | 'comboRun' | 'crackedRun' | 'crackedTotal'
  | 'tntRun' | 'tntTotal' | 'nearMissRun' | 'nearMissTotal' | 'scoreRun' | 'scoreTotal' | 'timeRun'
  | 'powerupsRun' | 'powerupsTotal' | 'noDashRun' | 'lavaRun' | 'blocksTotal' | 'runsTotal'
  | 'dashesRun' | 'dailyTotal';

export interface MissionTemplate {
  id: MissionId;
  scope: MissionScope;
  /** Targets per tier (index = tier). */
  targets: readonly number[];
  /** Gem reward at tier 0; scales +60% per tier. */
  rewardBase: number;
  /** Lowest tier at which this mission may be offered. */
  minTier: number;
  /** Description with the target filled in. */
  text(target: number): string;
  /** Contribution of one run (whole number). */
  metric(run: RunResult): number;
}

export interface MissionState {
  id: MissionId;
  tier: number;
  target: number;
  reward: number;
  /** 'run': best single-run value so far. 'cumulative': running total. */
  progress: number;
}

export interface MissionsSave {
  /** Exactly ACTIVE_MISSION_COUNT missions, distinct ids. */
  active: MissionState[];
  completedCount: number;
  /** ms epoch of the last time a mission was completed/replaced (0 = never). */
  lastRefreshed: number;
  /** Seed for deterministic mission picks. */
  seed: number;
  /** Number of picks made so far (the pick stream position). */
  rolls: number;
}

export interface MissionProgress {
  current: number;
  target: number;
  fraction: number;
  done: boolean;
}

export const ACTIVE_MISSION_COUNT = 3;
export const DEFAULT_MISSION_SEED = 0x5eed1e55;

function t(
  id: MissionId, scope: MissionScope, targets: number[], rewardBase: number,
  text: (n: number) => string, metric: (r: RunResult) => number, minTier = 0,
): MissionTemplate {
  return { id, scope, targets, rewardBase, minTier, text, metric };
}

const fmt = (n: number) => n.toLocaleString('en-US');

export const MISSION_TEMPLATES: readonly MissionTemplate[] = [
  t('depthRun', 'run', [50, 100, 175, 250, 350, 500, 700, 1000], 60, (n) => `Reach ${fmt(n)}m in one run`, (r) => r.depth),
  t('depthTotal', 'cumulative', [300, 750, 1500, 3000, 5000, 8000], 75, (n) => `Dig ${fmt(n)}m in total`, (r) => r.depth),
  t('gemsRun', 'run', [15, 30, 50, 80, 120, 175], 60, (n) => `Collect ${fmt(n)} gems in one run`, (r) => r.gems),
  t('gemsTotal', 'cumulative', [75, 150, 300, 600, 1000, 1600], 75, (n) => `Collect ${fmt(n)} gems in total`, (r) => r.gems),
  t('comboRun', 'run', [5, 10, 15, 20, 30, 40], 60, (n) => `Reach a x${n} combo`, (r) => r.bestCombo),
  t('crackedRun', 'run', [2, 5, 8, 12, 18, 25], 75, (n) => `Smash ${n} cracked rocks in one run`, (r) => r.crackedSmashed),
  t('crackedTotal', 'cumulative', [10, 25, 50, 100, 160, 250], 75, (n) => `Smash ${fmt(n)} cracked rocks in total`, (r) => r.crackedSmashed),
  t('tntRun', 'run', [1, 3, 5, 8, 12, 18], 60, (n) => (n === 1 ? 'Explode a TNT block' : `Explode ${n} TNT in one run`), (r) => r.tntExploded),
  t('tntTotal', 'cumulative', [5, 15, 30, 60, 100, 160], 75, (n) => `Explode ${fmt(n)} TNT in total`, (r) => r.tntExploded),
  t('nearMissRun', 'run', [2, 4, 7, 10, 15, 20], 75, (n) => `Pull off ${n} near misses in one run`, (r) => r.nearMisses),
  t('nearMissTotal', 'cumulative', [10, 25, 50, 90, 150, 250], 75, (n) => `Pull off ${fmt(n)} near misses in total`, (r) => r.nearMisses),
  t('scoreRun', 'run', [500, 1000, 2000, 3500, 6000, 10000], 60, (n) => `Score ${fmt(n)} in one run`, (r) => r.score),
  t('scoreTotal', 'cumulative', [3000, 8000, 20000, 45000, 90000, 160000], 75, (n) => `Score ${fmt(n)} in total`, (r) => r.score),
  t('timeRun', 'run', [30, 45, 60, 90, 120, 180], 60, (n) => `Survive ${n} seconds in one run`, (r) => Math.floor(r.timeAlive)),
  t('powerupsRun', 'run', [1, 2, 3, 5, 7, 10], 60, (n) => (n === 1 ? 'Grab a powerup' : `Grab ${n} powerups in one run`), (r) => r.powerupsCollected),
  t('powerupsTotal', 'cumulative', [5, 12, 25, 45, 75, 120], 75, (n) => `Grab ${fmt(n)} powerups in total`, (r) => r.powerupsCollected),
  t('noDashRun', 'run', [30, 60, 100, 150, 220, 300], 75, (n) => `Reach ${n}m without dashing`, (r) => r.noDashDepth),
  t('lavaRun', 'run', [1, 2, 3, 4, 6, 8], 90, (n) => (n === 1 ? 'Touch lava and survive' : `Survive ${n} lava touches in one run`), (r) => r.lavaSurvived, 2),
  t('blocksTotal', 'cumulative', [200, 500, 1000, 2000, 3500, 6000], 60, (n) => `Break ${fmt(n)} blocks in total`, (r) => r.blocksBroken),
  t('runsTotal', 'cumulative', [3, 5, 8, 12, 20, 30], 45, (n) => `Play ${n} runs`, () => 1),
  t('dashesRun', 'run', [5, 10, 20, 30, 45, 60], 60, (n) => `Dash ${n} times in one run`, (r) => r.dashesUsed),
  t('dailyTotal', 'cumulative', [1, 2, 3, 5, 7, 10], 75, (n) => (n === 1 ? 'Play the daily challenge' : `Play ${n} daily challenges`), (r) => (r.mode === 'daily' ? 1 : 0)),
];

const BY_ID = new Map<string, MissionTemplate>(MISSION_TEMPLATES.map((m) => [m.id, m]));
export const MISSION_IDS: readonly MissionId[] = MISSION_TEMPLATES.map((m) => m.id);

export function missionTemplate(id: string): MissionTemplate | undefined {
  return BY_ID.get(id);
}

export function missionTierFor(completedCount: number): number {
  return Math.floor(Math.max(0, completedCount) / 4);
}

function rewardFor(tpl: MissionTemplate, tier: number): number {
  return Math.round((tpl.rewardBase * (1 + 0.6 * tier)) / 5) * 5;
}

/** Build a fresh mission (progress 0) for `tpl` at `tier` (clamped). */
export function makeMission(tpl: MissionTemplate, tier: number): MissionState {
  const tr = Math.max(0, Math.min(tpl.targets.length - 1, Math.floor(tier)));
  return { id: tpl.id, tier: tr, target: tpl.targets[tr], reward: rewardFor(tpl, tr), progress: 0 };
}

/** Pick the next mission (pure, deterministic given ms.seed/ms.rolls). */
function pickMission(ms: MissionsSave, exclude: ReadonlySet<string>): MissionState | null {
  const rng = new Rng(deriveSeed(ms.seed, `mission:${ms.rolls}`));
  const tier = missionTierFor(ms.completedCount) + (rng.chance(0.25) ? 1 : 0);
  let pool = MISSION_TEMPLATES.filter((m) => !exclude.has(m.id) && m.minTier <= tier);
  if (pool.length === 0) pool = MISSION_TEMPLATES.filter((m) => !exclude.has(m.id));
  if (pool.length === 0) return null;
  return makeMission(rng.pick(pool), tier);
}

/**
 * Top `ms.active` up to ACTIVE_MISSION_COUNT. Ids already active and ids in
 * `exclude` are not picked. Returns a new MissionsSave.
 */
export function fillMissions(ms: MissionsSave, exclude: readonly string[] = []): MissionsSave {
  const next: MissionsSave = { ...ms, active: ms.active.slice(0, ACTIVE_MISSION_COUNT) };
  const taken = new Set<string>([...exclude, ...next.active.map((m) => m.id)]);
  while (next.active.length < ACTIVE_MISSION_COUNT) {
    const m = pickMission(next, taken);
    next.rolls++;
    if (!m) break;
    taken.add(m.id);
    next.active.push(m);
  }
  return next;
}

export function defaultMissions(seed = DEFAULT_MISSION_SEED): MissionsSave {
  return fillMissions({ active: [], completedCount: 0, lastRefreshed: 0, seed: seed >>> 0, rolls: 0 });
}

const nonNeg = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.min(Number.MAX_SAFE_INTEGER, Math.floor(v)) : 0);

export function sanitiseMissions(raw: unknown): MissionsSave {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return defaultMissions();
  const r = raw as Record<string, unknown>;
  const active: MissionState[] = [];
  const seen = new Set<string>();
  if (Array.isArray(r.active)) {
    for (const item of r.active) {
      if (active.length >= ACTIVE_MISSION_COUNT) break;
      if (typeof item !== 'object' || item === null) continue;
      const it = item as Record<string, unknown>;
      const tpl = typeof it.id === 'string' ? missionTemplate(it.id) : undefined;
      if (!tpl || seen.has(tpl.id)) continue;
      seen.add(tpl.id);
      const m = makeMission(tpl, nonNeg(it.tier));
      m.progress = nonNeg(it.progress);
      active.push(m);
    }
  }
  const seed = typeof r.seed === 'number' && Number.isFinite(r.seed) ? r.seed >>> 0 : DEFAULT_MISSION_SEED;
  return fillMissions({
    active,
    completedCount: nonNeg(r.completedCount),
    lastRefreshed: nonNeg(r.lastRefreshed),
    seed,
    rolls: nonNeg(r.rolls),
  });
}

function addRun(m: MissionState, tpl: MissionTemplate, run: RunResult | undefined): number {
  if (!run) return m.progress;
  const v = Math.max(0, Math.floor(tpl.metric(run)));
  return tpl.scope === 'run' ? Math.max(m.progress, v) : m.progress + v;
}

export function missionProgress(m: MissionState, liveRun?: RunResult): MissionProgress {
  const tpl = missionTemplate(m.id);
  const current = tpl ? addRun(m, tpl, liveRun) : m.progress;
  const target = Math.max(1, m.target);
  return { current, target, fraction: Math.min(1, current / target), done: current >= target };
}

export function describeMission(m: Pick<MissionState, 'id' | 'target'>): string {
  const tpl = missionTemplate(m.id);
  return tpl ? tpl.text(m.target) : 'Unknown mission';
}

export interface MissionRunOutcome {
  save: SaveData;
  /** Missions completed by this run (with their final progress), in active-slot order. */
  completed: MissionState[];
  /** Sum of rewards paid into the bank. */
  rewardGems: number;
}

/** Apply a finished run to the active missions (see module header). Pure. */
export function applyRunToMissions(save: SaveData, run: RunResult, now: number = Date.now()): MissionRunOutcome {
  const completed: MissionState[] = [];
  const remaining: MissionState[] = [];
  for (const m of save.missions.active) {
    const tpl = missionTemplate(m.id);
    if (!tpl) continue;
    const updated = { ...m, progress: addRun(m, tpl, run) };
    if (updated.progress >= updated.target) completed.push(updated);
    else remaining.push(updated);
  }
  const rewardGems = completed.reduce((s, m) => s + m.reward, 0);
  let missions: MissionsSave = {
    ...save.missions,
    active: remaining,
    completedCount: save.missions.completedCount + completed.length,
  };
  if (completed.length > 0) missions.lastRefreshed = Math.max(0, Math.floor(now));
  missions = fillMissions(missions, completed.map((m) => m.id));
  // Keep slot order stable: replacements take the completed missions' slots.
  const fresh = missions.active.slice(remaining.length);
  const doneIds = new Set(completed.map((m) => m.id));
  const slotted: MissionState[] = [];
  for (const m of save.missions.active) {
    if (doneIds.has(m.id)) {
      const n = fresh.shift();
      if (n) slotted.push(n);
    } else {
      const kept = remaining.find((r) => r.id === m.id);
      if (kept) slotted.push(kept);
    }
  }
  slotted.push(...fresh);
  missions = { ...missions, active: slotted };
  return {
    save: {
      ...save,
      missions,
      totalGems: save.totalGems + rewardGems,
      lifetimeGems: save.lifetimeGems + rewardGems,
    },
    completed,
    rewardGems,
  };
}
