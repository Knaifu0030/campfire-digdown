import { describe, it, expect } from 'vitest';
import {
  dailyDateKey, dailySeed, isDateKey, rolloverDaily, applyDailyResult, todayRecord, DAILY_HISTORY_CAP,
} from '../daily';
import { planRun } from '../progression';
import { IDENTITY_MODIFIERS } from '../../sim/modifiers';
import { seedFromString } from '../../sim/rng';
import { defaultSave, type SaveData } from '../../save';

describe('dailyDateKey', () => {
  it('uses UTC, not local time', () => {
    expect(dailyDateKey(new Date('2026-11-30T23:59:59.999Z'))).toBe('2026-11-30');
    expect(dailyDateKey(new Date('2026-12-01T00:00:00.000Z'))).toBe('2026-12-01');
    // 23:30 at UTC-5 is already the next UTC day
    expect(dailyDateKey(new Date('2026-11-30T23:30:00-05:00'))).toBe('2026-12-01');
    // 00:30 at UTC+9 is still the previous UTC day
    expect(dailyDateKey(new Date('2026-12-01T00:30:00+09:00'))).toBe('2026-11-30');
  });

  it('handles year and leap-day boundaries and pads', () => {
    expect(dailyDateKey(new Date('2027-01-01T00:00:00Z'))).toBe('2027-01-01');
    expect(dailyDateKey(new Date('2028-02-29T12:00:00Z'))).toBe('2028-02-29');
    expect(dailyDateKey(new Date('2026-03-05T12:00:00Z'))).toBe('2026-03-05');
  });

  it('isDateKey validates real calendar dates', () => {
    expect(isDateKey('2026-11-30')).toBe(true);
    expect(isDateKey('2028-02-29')).toBe(true);
    expect(isDateKey('2026-02-29')).toBe(false);
    expect(isDateKey('2026-13-01')).toBe(false);
    expect(isDateKey('2026-1-01')).toBe(false);
    expect(isDateKey(20261130)).toBe(false);
  });
});

describe('dailySeed', () => {
  it('is stable, namespaced and differs between days', () => {
    expect(dailySeed('2026-11-30')).toBe(dailySeed('2026-11-30'));
    expect(dailySeed('2026-11-30')).toBe(seedFromString('digdown:daily:2026-11-30'));
    expect(dailySeed('2026-11-30')).not.toBe(seedFromString('2026-11-30'));
    expect(dailySeed('2026-11-30')).not.toBe(dailySeed('2026-12-01'));
    // pinned so an accidental change to the scheme (which would break shared dailies) is caught
    expect(dailySeed('2026-11-30')).toBe(2065899359);
  });

  it('daily runs use the daily seed and identity modifiers regardless of upgrades', () => {
    const s: SaveData = { ...defaultSave(), upgrades: { ...defaultSave().upgrades, revive: 1, magnetDuration: 5 } };
    const cfg = planRun(s, 'daily', new Date('2026-11-30T10:00:00Z'), 123);
    expect(cfg).toEqual({ mode: 'daily', seed: dailySeed('2026-11-30'), modifiers: IDENTITY_MODIFIERS, dailyDate: '2026-11-30' });
    const normal = planRun(s, 'normal', new Date(), 123);
    expect(normal.seed).toBe(123);
    expect(normal.modifiers.revives).toBe(1);
  });
});

describe('daily record', () => {
  it('first attempt of the day: attempts 1, bests set, both flags true when > 0', () => {
    const r = applyDailyResult(defaultSave(), '2026-11-30', 500, 40);
    expect(r.record).toEqual({ date: '2026-11-30', bestScore: 500, bestDepth: 40, attempts: 1 });
    expect(r.save.daily).toEqual(r.record);
    expect(r.newBestScore && r.newBestDepth).toBe(true);
  });

  it('later attempts keep the best and count attempts', () => {
    let s = applyDailyResult(defaultSave(), '2026-11-30', 500, 40).save;
    const r = applyDailyResult(s, '2026-11-30', 300, 60);
    expect(r.record).toEqual({ date: '2026-11-30', bestScore: 500, bestDepth: 60, attempts: 2 });
    expect(r.newBestScore).toBe(false);
    expect(r.newBestDepth).toBe(true);
    s = r.save;
    expect(s.dailyHistory).toEqual([]);
  });

  it('rolls the previous day into history when the date changes', () => {
    let s = applyDailyResult(defaultSave(), '2026-11-29', 100, 10).save;
    s = applyDailyResult(s, '2026-11-30', 50, 5).save;
    expect(s.daily).toEqual({ date: '2026-11-30', bestScore: 50, bestDepth: 5, attempts: 1 });
    expect(s.dailyHistory).toEqual([{ date: '2026-11-29', bestScore: 100, bestDepth: 10, attempts: 1 }]);
  });

  it('rollover is a no-op on the same day and skips days without attempts', () => {
    const s = defaultSave();
    expect(rolloverDaily(s, '2026-11-30').dailyHistory).toEqual([]);
    const same = applyDailyResult(s, '2026-11-30', 1, 1).save;
    expect(rolloverDaily(same, '2026-11-30')).toBe(same);
  });

  it('history is newest first and capped', () => {
    let s = defaultSave();
    for (let d = 1; d <= 25; d++) s = applyDailyResult(s, `2026-10-${String(d).padStart(2, '0')}`, d, d).save;
    expect(s.dailyHistory).toHaveLength(DAILY_HISTORY_CAP);
    expect(s.dailyHistory[0].date).toBe('2026-10-24');
    expect(s.dailyHistory[DAILY_HISTORY_CAP - 1].date).toBe('2026-10-11');
  });

  it('todayRecord returns an empty record for a stale day without changing the save', () => {
    const s = applyDailyResult(defaultSave(), '2026-11-29', 100, 10).save;
    expect(todayRecord(s, '2026-11-30')).toEqual({ date: '2026-11-30', bestScore: 0, bestDepth: 0, attempts: 0 });
    expect(todayRecord(s, '2026-11-29').attempts).toBe(1);
  });
});
