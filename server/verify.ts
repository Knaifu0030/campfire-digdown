/**
 * Server-side replay verification. The server never trusts client numbers: it
 * decodes the replay, checks it against the game rules (rules version, daily
 * seed/date/modifiers, legal upgrade modifiers), RE-SIMULATES it with its own
 * copy of the sim and returns the numbers it computed.
 *
 * Re-simulation is chunked (VERIFY_CHUNK_TICKS steps, then setImmediate) so a
 * 30-minute replay (216k steps, ~0.5 s) never blocks the event loop for more
 * than a few ms, and the number of verifications in flight is capped.
 */
import { createHash } from 'crypto';
import {
  decodeReplay,
  encodeReplay,
  createReplaySimulation,
  ReplayError,
  MODIFIER_NUMBER_FIELDS,
  type Replay,
  type ReplaySummary,
} from '@/game/net/replay';
import { RULES_VERSION } from '@/game/net/rulesVersion';
import { IDENTITY_MODIFIERS, type RunModifiers } from '@/game/sim/modifiers';
import { UPGRADES, UPGRADE_IDS, getRunModifiers, type UpgradeLevels } from '@/game/meta/upgrades';
import { dailyDateKey, dailySeed } from '@/game/meta/daily';
import type { SaveData } from '@/game/save';
import type { ApiErrorCode, Board } from '@shared/api';

export const VERIFY_CHUNK_TICKS = 4000;
export const MAX_CONCURRENT_VERIFICATIONS = 8;

export class VerifyError extends Error {
  constructor(
    public readonly code: ApiErrorCode,
    message: string,
    public readonly status = 422,
  ) {
    super(message);
    this.name = 'VerifyError';
  }
}

// ---------------------------------------------------------------------------
// Legal modifiers: every value each field can take with some upgrade level.
// Derived from the upgrade table (meta/upgrades.ts), so it follows balance changes.
// ---------------------------------------------------------------------------

type ModifierValues = { [K in keyof RunModifiers]: RunModifiers[K][] };

function computeLegalModifierValues(): ModifierValues {
  const maxLevel = Math.max(...UPGRADE_IDS.map((id) => UPGRADES[id].maxLevel));
  const sets = new Map<keyof RunModifiers, Set<number | boolean>>();
  for (let level = 0; level <= maxLevel; level++) {
    const upgrades = {} as UpgradeLevels;
    for (const id of UPGRADE_IDS) upgrades[id] = Math.min(level, UPGRADES[id].maxLevel);
    const mods = getRunModifiers({ upgrades } as SaveData);
    for (const [k, v] of Object.entries(mods) as [keyof RunModifiers, number | boolean][]) {
      if (!sets.has(k)) sets.set(k, new Set());
      sets.get(k)!.add(v);
    }
  }
  const out = {} as Record<string, unknown[]>;
  sets.forEach((s, k) => {
    out[k] = Array.from(s);
  });
  return out as ModifierValues;
}

export const LEGAL_MODIFIER_VALUES: Readonly<ModifierValues> = computeLegalModifierValues();

/**
 * Returns the canonical (table) modifiers if every field takes a value some
 * upgrade level produces, else null. Canonicalising also folds -0 into 0 so
 * byte-level variants of one run hash identically.
 */
export function canonicalLegalModifiers(m: RunModifiers): RunModifiers | null {
  const out = { ...IDENTITY_MODIFIERS } as RunModifiers;
  for (const f of MODIFIER_NUMBER_FIELDS) {
    const legal = LEGAL_MODIFIER_VALUES[f] as number[];
    const hit = legal.find((v) => v === m[f]);
    if (hit === undefined) return null;
    out[f] = hit;
  }
  if (!(LEGAL_MODIFIER_VALUES.startShield as boolean[]).includes(m.startShield)) return null;
  out.startShield = m.startShield;
  return out;
}

function isIdentity(m: RunModifiers): boolean {
  return (Object.keys(IDENTITY_MODIFIERS) as (keyof RunModifiers)[]).every((k) => m[k] === IDENTITY_MODIFIERS[k]);
}

// ---------------------------------------------------------------------------
// Rule checks (cheap, before simulating)
// ---------------------------------------------------------------------------

export interface CheckedReplay {
  replay: Replay;
  board: Board;
  /** '' for all-time, else the daily date key. */
  date: string;
  /** sha256 of the canonical encoding. */
  replayHash: string;
}

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

export function decodeAndCheck(text: unknown, now: Date): CheckedReplay {
  let replay: Replay;
  try {
    replay = decodeReplay(text);
  } catch (e) {
    if (e instanceof ReplayError) throw new VerifyError(e.code, e.message, e.code === 'replay_too_large' ? 413 : 400);
    throw e;
  }
  if (replay.rulesVersion !== RULES_VERSION) {
    throw new VerifyError(
      'rules_version_mismatch',
      `replay was recorded with rules ${replay.rulesVersion}, the server runs ${RULES_VERSION}; update the game`,
      409,
    );
  }
  let board: Board;
  let date = '';
  let modifiers: RunModifiers;
  if (replay.mode === 'daily') {
    const key = replay.dateKey!;
    const today = dailyDateKey(now);
    const yesterday = dailyDateKey(new Date(now.getTime() - 86_400_000));
    if (key !== today && key !== yesterday) {
      throw new VerifyError('daily_date_out_of_range', `daily runs can only be submitted for ${yesterday} or ${today} (UTC)`);
    }
    if (replay.seed !== dailySeed(key)) throw new VerifyError('daily_seed_mismatch', 'seed is not the daily seed for that date');
    if (!isIdentity(replay.modifiers)) throw new VerifyError('illegal_modifiers', 'daily runs must not use upgrades');
    board = 'daily';
    date = key;
    modifiers = { ...IDENTITY_MODIFIERS };
  } else {
    const canon = canonicalLegalModifiers(replay.modifiers);
    if (!canon) throw new VerifyError('illegal_modifiers', 'modifiers are outside what the upgrade table allows');
    board = 'all-time';
    modifiers = canon;
  }
  const canonical: Replay = { ...replay, modifiers };
  return { replay: canonical, board, date, replayHash: sha256(encodeReplay(canonical)) };
}

// ---------------------------------------------------------------------------
// Re-simulation
// ---------------------------------------------------------------------------

export interface VerifiedRun extends CheckedReplay {
  summary: ReplaySummary;
  /** Digest of the run's outcome (board, seed, modifiers, final state). Two replays that differ only in no-op inputs share it. */
  resultHash: string;
}

let inFlight = 0;

export function verificationsInFlight(): number {
  return inFlight;
}

const yieldToEventLoop = () => new Promise<void>((resolve) => setImmediate(resolve));

/** Re-simulate a checked replay (chunked) and apply the plausibility rules. */
export async function simulateChecked(checked: CheckedReplay, chunkTicks = VERIFY_CHUNK_TICKS): Promise<VerifiedRun> {
  if (inFlight >= MAX_CONCURRENT_VERIFICATIONS) throw new VerifyError('server_busy', 'too many verifications in progress, retry shortly', 503);
  inFlight++;
  try {
    const run = createReplaySimulation(checked.replay);
    while (!run.step(chunkTicks)) await yieldToEventLoop();
    const summary = run.finish();
    if (!summary.gameOver) {
      throw new VerifyError('run_incomplete', 'the replay does not end with the run being over');
    }
    if (summary.ticks !== checked.replay.ticks) {
      throw new VerifyError('tick_mismatch', `the run ended at tick ${summary.ticks}, the replay claims ${checked.replay.ticks}`);
    }
    const s = run.state;
    const resultHash = sha256(
      JSON.stringify([
        checked.board, checked.date, checked.replay.seed, checked.replay.modifiers, summary,
        s.stats, s.player.lane, s.player.y, s.player.visualX, s.player.heat, s.time,
      ]),
    );
    return { ...checked, summary, resultHash };
  } finally {
    inFlight--;
  }
}

export async function verifyReplay(text: unknown, now: Date): Promise<VerifiedRun> {
  return simulateChecked(decodeAndCheck(text, now));
}
