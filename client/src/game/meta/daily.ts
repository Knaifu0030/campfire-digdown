/**
 * Daily challenge: one shared seed per UTC day, played with IDENTITY run
 * modifiers (no upgrades, no gem-value bonus) so scores are comparable between
 * players. Daily runs still bank gems, count towards missions and lifetime
 * stats, but do NOT touch the normal-mode bestDepth/bestScore. Pure.
 *
 * Public API
 *   type DailyRecord = { date: 'YYYY-MM-DD' | '', bestScore, bestDepth, attempts }
 *   DAILY_HISTORY_CAP (14)
 *   dailyDateKey(now: Date): string          UTC date key, e.g. '2026-11-30'
 *   isDateKey(s): boolean
 *   dailySeed(dateKey): number               seedFromString('digdown:daily:' + dateKey)
 *   emptyDailyRecord(date): DailyRecord
 *   rolloverDaily(save, dateKey): SaveData   if save.daily is another day, archive it (when it has
 *                                            attempts) into dailyHistory (newest first, capped) and
 *                                            start an empty record for dateKey. Same day: unchanged.
 *   todayRecord(save, dateKey): DailyRecord  the record for dateKey without modifying the save
 *   applyDailyResult(save, dateKey, score, depth): { save, newBestScore, newBestDepth, record }
 *                                            rollover + attempts++ + bests. The flags are relative to
 *                                            today's earlier attempts (the first attempt sets both when > 0).
 *   sanitiseDailyRecord(raw), sanitiseDailyHistory(raw)   (used by save.ts)
 */
import type { SaveData } from '../save';
import { seedFromString } from '../sim/rng';

export interface DailyRecord {
  /** UTC 'YYYY-MM-DD'; '' = never played. */
  date: string;
  bestScore: number;
  bestDepth: number;
  attempts: number;
}

export const DAILY_HISTORY_CAP = 14;

const pad = (n: number, w = 2) => String(n).padStart(w, '0');

export function dailyDateKey(now: Date): string {
  return `${pad(now.getUTCFullYear(), 4)}-${pad(now.getUTCMonth() + 1)}-${pad(now.getUTCDate())}`;
}

const DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

export function isDateKey(s: unknown): s is string {
  if (typeof s !== 'string' || !DATE_RE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && dailyDateKey(d) === s; // rejects e.g. 2026-02-31
}

export function dailySeed(dateKey: string): number {
  return seedFromString(`digdown:daily:${dateKey}`);
}

export function emptyDailyRecord(date: string): DailyRecord {
  return { date, bestScore: 0, bestDepth: 0, attempts: 0 };
}

const nonNeg = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.min(Number.MAX_SAFE_INTEGER, Math.floor(v)) : 0);

export function sanitiseDailyRecord(raw: unknown): DailyRecord {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return emptyDailyRecord('');
  const r = raw as Record<string, unknown>;
  if (!isDateKey(r.date)) return emptyDailyRecord('');
  return { date: r.date, bestScore: nonNeg(r.bestScore), bestDepth: nonNeg(r.bestDepth), attempts: nonNeg(r.attempts) };
}

export function sanitiseDailyHistory(raw: unknown): DailyRecord[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: DailyRecord[] = [];
  for (const item of raw) {
    const rec = sanitiseDailyRecord(item);
    if (!rec.date || seen.has(rec.date)) continue;
    seen.add(rec.date);
    out.push(rec);
  }
  out.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  return out.slice(0, DAILY_HISTORY_CAP);
}

export function rolloverDaily(save: SaveData, dateKey: string): SaveData {
  if (save.daily.date === dateKey) return save;
  let history = save.dailyHistory;
  if (save.daily.date && save.daily.attempts > 0) {
    history = sanitiseDailyHistory([save.daily, ...history.filter((h) => h.date !== save.daily.date)]);
  }
  return { ...save, daily: emptyDailyRecord(dateKey), dailyHistory: history };
}

export function todayRecord(save: SaveData, dateKey: string): DailyRecord {
  return save.daily.date === dateKey ? save.daily : emptyDailyRecord(dateKey);
}

export interface DailyApplyResult {
  save: SaveData;
  newBestScore: boolean;
  newBestDepth: boolean;
  record: DailyRecord;
}

export function applyDailyResult(save: SaveData, dateKey: string, score: number, depth: number): DailyApplyResult {
  const rolled = rolloverDaily(save, dateKey);
  const prev = rolled.daily;
  const s = Math.max(0, Math.floor(score));
  const d = Math.max(0, Math.floor(depth));
  const record: DailyRecord = {
    date: dateKey,
    attempts: prev.attempts + 1,
    bestScore: Math.max(prev.bestScore, s),
    bestDepth: Math.max(prev.bestDepth, d),
  };
  return {
    save: { ...rolled, daily: record },
    newBestScore: s > prev.bestScore,
    newBestDepth: d > prev.bestDepth,
    record,
  };
}
