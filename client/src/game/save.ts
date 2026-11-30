/**
 * Versioned persistent save (localStorage). No React/zustand imports.
 * Never throws: missing, corrupt or unavailable storage falls back to defaults.
 *
 * Public API
 *   SAVE_KEY, SAVE_VERSION
 *   type SaveData, LifetimeStats, MissionsSave, DailyRecord
 *   defaultSave(): SaveData
 *   migrateSave(raw: unknown): SaveData      // parsed JSON (any version / garbage) -> sanitised current save
 *   loadSave(): SaveData                     // read + migrate + sanitise
 *   writeSave(save): SaveData                // sanitise + persist the whole save; returns what was stored
 *   updateSave(patch): SaveData              // load, shallow-merge `patch`, write (legacy helper)
 *   MIGRATIONS                               // table: from-version -> raw object of version+1
 *
 * Versions (the storage key never changes, data is migrated in place on load):
 *   v1: { highScore (best depth), totalGems, runs }
 *   v2: highScore split into bestDepth + bestScore.
 *   v3: meta-progression. totalGems is the *spendable* bank; lifetimeGems counts
 *       every gem ever earned. Adds upgrades, missions, cosmetics, daily
 *       challenge record + history, tutorial flag and lifetime stats.
 *       bestDepth/bestScore are NORMAL-mode bests; daily bests live in `daily`.
 *
 * Load pipeline: detect version (missing/invalid -> 1, the v1->v2 step is
 * tolerant of v2-shaped data) -> run each migration up to SAVE_VERSION ->
 * sanitise every field (types, ranges, unknown upgrade/skin/trail/mission ids
 * dropped, selections fall back to defaults, missions refilled to 3).
 * A save from a newer, unknown version is sanitised as-is.
 */
import { sanitiseUpgradeLevels, type UpgradeLevels } from './meta/upgrades';
import { sanitiseMissions, defaultMissions, type MissionsSave } from './meta/missions';
import {
  DEFAULT_SKIN, DEFAULT_TRAIL, sanitiseOwned, SKIN_IDS, TRAIL_IDS,
} from './meta/cosmetics';
import { sanitiseDailyRecord, sanitiseDailyHistory, emptyDailyRecord, type DailyRecord } from './meta/daily';

export type { MissionsSave, MissionState } from './meta/missions';
export type { DailyRecord } from './meta/daily';
export type { UpgradeLevels } from './meta/upgrades';

export const SAVE_KEY = 'digdown.save.v1';
export const SAVE_VERSION = 3;

/** Totals across every run (normal and daily). */
export interface LifetimeStats {
  blocksBroken: number;
  gemsCollected: number;
  nearMisses: number;
  crackedSmashed: number;
  tntExploded: number;
  powerupsCollected: number;
  dashesUsed: number;
  lavaTouches: number;
  revivesUsed: number;
  /** Sum of final depths (rows). */
  totalDepth: number;
  /** Sum of final scores. */
  totalScore: number;
  /** Whole seconds alive, summed. */
  timePlayed: number;
  dailyRuns: number;
  /** Records (max over all runs, both modes). */
  maxCombo: number;
  deepest: number;
  highestScore: number;
}

export interface SaveData {
  version: 3;
  /** Best depth / score in NORMAL mode. */
  bestDepth: number;
  bestScore: number;
  /** Spendable gem bank. */
  totalGems: number;
  /** Every gem ever earned (runs, bonuses, mission rewards); never decreases. */
  lifetimeGems: number;
  /** Finished runs, both modes. */
  runs: number;
  upgrades: UpgradeLevels;
  missions: MissionsSave;
  unlockedSkins: string[];
  selectedSkin: string;
  unlockedTrails: string[];
  selectedTrail: string;
  /** Today's (or the most recently played day's) daily challenge record. */
  daily: DailyRecord;
  /** Previous days, newest first, capped (see DAILY_HISTORY_CAP). */
  dailyHistory: DailyRecord[];
  tutorialDone: boolean;
  lifetime: LifetimeStats;
}

export function defaultLifetime(): LifetimeStats {
  return {
    blocksBroken: 0, gemsCollected: 0, nearMisses: 0, crackedSmashed: 0, tntExploded: 0, powerupsCollected: 0,
    dashesUsed: 0, lavaTouches: 0, revivesUsed: 0, totalDepth: 0, totalScore: 0, timePlayed: 0, dailyRuns: 0,
    maxCombo: 0, deepest: 0, highestScore: 0,
  };
}

export function defaultSave(): SaveData {
  return {
    version: SAVE_VERSION,
    bestDepth: 0,
    bestScore: 0,
    totalGems: 0,
    lifetimeGems: 0,
    runs: 0,
    upgrades: sanitiseUpgradeLevels(undefined),
    missions: defaultMissions(),
    unlockedSkins: [DEFAULT_SKIN],
    selectedSkin: DEFAULT_SKIN,
    unlockedTrails: [DEFAULT_TRAIL],
    selectedTrail: DEFAULT_TRAIL,
    daily: emptyDailyRecord(''),
    dailyHistory: [],
    tutorialDone: false,
    lifetime: defaultLifetime(),
  };
}

// ---------------------------------------------------------------------------
// Sanitising helpers (exported for the meta modules)
// ---------------------------------------------------------------------------

const MAX_COUNT = Number.MAX_SAFE_INTEGER;

/** Non-negative integer (floored), anything else -> 0. */
export function count(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.min(MAX_COUNT, Math.floor(v)) : 0;
}

export function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

type Raw = Record<string, unknown>;

// ---------------------------------------------------------------------------
// Migrations: MIGRATIONS[n] turns a raw v(n) object into a raw v(n+1) object.
// They only reshape; sanitising happens once at the end.
// ---------------------------------------------------------------------------

export const MIGRATIONS: Readonly<Record<number, (raw: Raw) => Raw>> = {
  1: (r) => {
    const { highScore, ...rest } = r;
    return { ...rest, version: 2, bestDepth: r.bestDepth ?? highScore, bestScore: r.bestScore ?? 0 };
  },
  2: (r) => ({
    ...r,
    version: 3,
    // Everything banked so far was earned: seed lifetime totals from the v2 data.
    lifetimeGems: r.totalGems,
    lifetime: { ...defaultLifetime(), deepest: count(r.bestDepth), highestScore: count(r.bestScore) },
  }),
};

function detectVersion(r: Raw): number {
  const v = r.version;
  return typeof v === 'number' && Number.isInteger(v) && v >= 1 ? v : 1;
}

function sanitiseLifetime(raw: unknown): LifetimeStats {
  const out = defaultLifetime();
  if (!isRecord(raw)) return out;
  for (const k of Object.keys(out) as (keyof LifetimeStats)[]) out[k] = count(raw[k]);
  return out;
}

function sanitise(r: Raw): SaveData {
  const unlockedSkins = sanitiseOwned(r.unlockedSkins, SKIN_IDS, DEFAULT_SKIN);
  const unlockedTrails = sanitiseOwned(r.unlockedTrails, TRAIL_IDS, DEFAULT_TRAIL);
  const totalGems = count(r.totalGems);
  const lifetime = sanitiseLifetime(r.lifetime);
  const bestDepth = count(r.bestDepth);
  const bestScore = count(r.bestScore);
  lifetime.deepest = Math.max(lifetime.deepest, bestDepth);
  lifetime.highestScore = Math.max(lifetime.highestScore, bestScore);
  return {
    version: SAVE_VERSION,
    bestDepth,
    bestScore,
    totalGems,
    lifetimeGems: Math.max(count(r.lifetimeGems), totalGems),
    runs: count(r.runs),
    upgrades: sanitiseUpgradeLevels(r.upgrades),
    missions: sanitiseMissions(r.missions),
    unlockedSkins,
    selectedSkin: typeof r.selectedSkin === 'string' && unlockedSkins.includes(r.selectedSkin) ? r.selectedSkin : DEFAULT_SKIN,
    unlockedTrails,
    selectedTrail: typeof r.selectedTrail === 'string' && unlockedTrails.includes(r.selectedTrail) ? r.selectedTrail : DEFAULT_TRAIL,
    daily: sanitiseDailyRecord(r.daily),
    dailyHistory: sanitiseDailyHistory(r.dailyHistory),
    tutorialDone: r.tutorialDone === true,
    lifetime,
  };
}

/** Migrate + sanitise arbitrary parsed JSON into a current SaveData. Never throws. */
export function migrateSave(raw: unknown): SaveData {
  try {
    if (!isRecord(raw)) return defaultSave();
    let r: Raw = raw;
    for (let v = detectVersion(r); v < SAVE_VERSION; v++) {
      const step = MIGRATIONS[v];
      if (!step) return defaultSave();
      r = step(r);
    }
    return sanitise(r);
  } catch {
    return defaultSave();
  }
}

// ---------------------------------------------------------------------------
// Storage
// ---------------------------------------------------------------------------

function getStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export function loadSave(): SaveData {
  const storage = getStorage();
  if (!storage) return defaultSave();
  try {
    const text = storage.getItem(SAVE_KEY);
    if (!text) return defaultSave();
    return migrateSave(JSON.parse(text));
  } catch {
    return defaultSave();
  }
}

/** Sanitise and persist a whole save. Returns the stored save (even if persisting failed). */
export function writeSave(save: SaveData): SaveData {
  const next = migrateSave(save);
  const storage = getStorage();
  if (storage) {
    try {
      storage.setItem(SAVE_KEY, JSON.stringify(next));
    } catch {
      /* quota / private mode: ignore */
    }
  }
  return next;
}

/** Merge `patch` into the stored save and persist it. Returns the resulting save (even if persisting failed). */
export function updateSave(patch: Partial<Omit<SaveData, 'version'>>): SaveData {
  return writeSave({ ...loadSave(), ...patch });
}
