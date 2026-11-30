import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  loadSave, updateSave, writeSave, defaultSave, migrateSave, MIGRATIONS, SAVE_KEY, SAVE_VERSION, type SaveData,
} from '../save';
import { UPGRADE_IDS } from '../meta/upgrades';
import { MISSION_IDS, ACTIVE_MISSION_COUNT, missionTemplate } from '../meta/missions';

function mockStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  const storage = {
    getItem: vi.fn((k: string) => (data.has(k) ? data.get(k)! : null)),
    setItem: vi.fn((k: string, v: string) => { data.set(k, v); }),
    removeItem: vi.fn((k: string) => { data.delete(k); }),
  };
  vi.stubGlobal('localStorage', storage);
  return { data, storage };
}

const core = (s: SaveData) => ({ version: s.version, bestDepth: s.bestDepth, bestScore: s.bestScore, totalGems: s.totalGems, runs: s.runs });

/** Structural validity of a v3 save. */
function expectValid(s: SaveData) {
  expect(s.version).toBe(3);
  for (const k of ['bestDepth', 'bestScore', 'totalGems', 'lifetimeGems', 'runs'] as const) {
    expect(Number.isInteger(s[k]) && s[k] >= 0).toBe(true);
  }
  expect(s.lifetimeGems).toBeGreaterThanOrEqual(s.totalGems);
  expect(Object.keys(s.upgrades).sort()).toEqual([...UPGRADE_IDS].sort());
  expect(s.missions.active).toHaveLength(ACTIVE_MISSION_COUNT);
  expect(new Set(s.missions.active.map((m) => m.id)).size).toBe(ACTIVE_MISSION_COUNT);
  for (const m of s.missions.active) expect(MISSION_IDS).toContain(m.id);
  expect(s.unlockedSkins).toContain(s.selectedSkin);
  expect(s.unlockedTrails).toContain(s.selectedTrail);
  expect(typeof s.tutorialDone).toBe('boolean');
}

afterEach(() => vi.unstubAllGlobals());

describe('save', () => {
  it('uses the documented key and version', () => {
    expect(SAVE_KEY).toBe('digdown.save.v1');
    expect(SAVE_VERSION).toBe(3);
  });

  it('defaultSave is a valid v3 save and stable', () => {
    const d = defaultSave();
    expectValid(d);
    expect(d).toEqual(defaultSave());
    expect(d).toMatchObject({ totalGems: 0, lifetimeGems: 0, selectedSkin: 'shovel', selectedTrail: 'dust', tutorialDone: false });
    expect(Object.values(d.upgrades).every((l) => l === 0)).toBe(true);
  });

  it('round-trips through migrateSave unchanged', () => {
    const d = defaultSave();
    expect(migrateSave(JSON.parse(JSON.stringify(d)))).toEqual(d);
  });

  describe('with working storage', () => {
    beforeEach(() => { mockStorage(); });

    it('returns defaults when nothing is saved', () => {
      expect(loadSave()).toEqual(defaultSave());
    });

    it('updateSave persists and merges patches', () => {
      updateSave({ bestDepth: 120, bestScore: 900 });
      updateSave({ totalGems: 7, runs: 1 });
      expect(core(loadSave())).toEqual({ version: 3, bestDepth: 120, bestScore: 900, totalGems: 7, runs: 1 });
    });

    it('updateSave returns the new save and stores JSON under the key', () => {
      const { data } = mockStorage();
      const r = updateSave({ runs: 2 });
      expect(r.runs).toBe(2);
      expect(JSON.parse(data.get(SAVE_KEY)!)).toEqual(r);
    });

    it('writeSave sanitises before storing', () => {
      const { data } = mockStorage();
      const bad = { ...defaultSave(), totalGems: -3, selectedSkin: 'nope' } as SaveData;
      const r = writeSave(bad);
      expect(r.totalGems).toBe(0);
      expect(r.selectedSkin).toBe('shovel');
      expect(JSON.parse(data.get(SAVE_KEY)!)).toEqual(r);
    });
  });

  it('falls back to defaults on corrupt JSON', () => {
    mockStorage({ [SAVE_KEY]: '{not json' });
    expect(loadSave()).toEqual(defaultSave());
  });

  it('recovers from corrupt JSON on the next update', () => {
    const { data } = mockStorage({ [SAVE_KEY]: '}}}' });
    updateSave({ bestDepth: 5 });
    expect(JSON.parse(data.get(SAVE_KEY)!).bestDepth).toBe(5);
  });

  it.each([['null'], ['42'], ['"str"'], ['[1,2]'], ['true']])('rejects non-object JSON %s', (json) => {
    mockStorage({ [SAVE_KEY]: json });
    expect(loadSave()).toEqual(defaultSave());
  });

  it('sanitises bad field types and values', () => {
    mockStorage({ [SAVE_KEY]: JSON.stringify({ version: 99, bestDepth: 'x', bestScore: -4, totalGems: -5, runs: 3.9 }) });
    expect(core(loadSave())).toEqual({ version: 3, bestDepth: 0, bestScore: 0, totalGems: 0, runs: 3 });
    expectValid(loadSave());
  });

  it('keeps valid fields when others are missing', () => {
    mockStorage({ [SAVE_KEY]: JSON.stringify({ bestScore: 50 }) });
    expect(core(loadSave())).toEqual({ version: 3, bestDepth: 0, bestScore: 50, totalGems: 0, runs: 0 });
  });

  it('prefers bestDepth over a stale highScore when both exist', () => {
    mockStorage({ [SAVE_KEY]: JSON.stringify({ highScore: 10, bestDepth: 20 }) });
    expect(loadSave().bestDepth).toBe(20);
  });

  describe('migrations', () => {
    it('has one step per version below the current one', () => {
      for (let v = 1; v < SAVE_VERSION; v++) expect(typeof MIGRATIONS[v]).toBe('function');
    });

    it('v1 fixture: highScore becomes bestDepth, score starts at 0, bank becomes lifetime gems', () => {
      const s = migrateSave({ version: 1, highScore: 321, totalGems: 9, runs: 4 });
      expectValid(s);
      expect(core(s)).toEqual({ version: 3, bestDepth: 321, bestScore: 0, totalGems: 9, runs: 4 });
      expect(s.lifetimeGems).toBe(9);
      expect(s.lifetime.deepest).toBe(321);
      expect(s).not.toHaveProperty('highScore');
    });

    it('v1 -> v2 step alone produces the v2 shape', () => {
      expect(MIGRATIONS[1]({ version: 1, highScore: 40, totalGems: 1, runs: 1 }))
        .toEqual({ version: 2, bestDepth: 40, bestScore: 0, totalGems: 1, runs: 1 });
    });

    it('v2 fixture keeps bests/bank/runs and gets v3 defaults', () => {
      const s = migrateSave({ version: 2, bestDepth: 80, bestScore: 700, totalGems: 12, runs: 4 });
      expectValid(s);
      expect(core(s)).toEqual({ version: 3, bestDepth: 80, bestScore: 700, totalGems: 12, runs: 4 });
      expect(s).toMatchObject({
        lifetimeGems: 12, selectedSkin: 'shovel', unlockedSkins: ['shovel'], selectedTrail: 'dust',
        tutorialDone: false, dailyHistory: [], daily: { date: '', attempts: 0 },
      });
      expect(s.lifetime).toMatchObject({ deepest: 80, highestScore: 700, maxCombo: 0 });
      expect(s.missions.completedCount).toBe(0);
    });

    it('a migrated save is rewritten in the v3 shape on the next update', () => {
      const { data } = mockStorage({ [SAVE_KEY]: JSON.stringify({ version: 1, highScore: 40, totalGems: 1, runs: 1 }) });
      updateSave({ bestScore: 10 });
      const stored = JSON.parse(data.get(SAVE_KEY)!);
      expect(core(stored)).toEqual({ version: 3, bestDepth: 40, bestScore: 10, totalGems: 1, runs: 1 });
      expect(stored).not.toHaveProperty('highScore');
      expect(migrateSave(stored)).toEqual(stored);
    });

    it.each([
      ['garbage object', { foo: 'bar', version: 'three', upgrades: 5, missions: 'x', daily: [] }],
      ['nested garbage', { version: 3, upgrades: { revive: 'a', nope: 3 }, missions: { active: [null, 1, { id: 'zzz' }] }, lifetime: [1, 2], dailyHistory: {} }],
      ['negative/NaN/Infinity', { version: 3, totalGems: Infinity, lifetimeGems: NaN, runs: -1 }],
    ])('never throws on %s and yields a valid save', (_n, raw) => {
      expectValid(migrateSave(raw));
    });
  });

  describe('v3 field sanitising', () => {
    const v3 = (patch: Record<string, unknown>) => migrateSave({ ...JSON.parse(JSON.stringify(defaultSave())), ...patch });

    it('clamps upgrade levels and drops unknown upgrade ids', () => {
      const s = v3({ upgrades: { magnetDuration: 99, shieldDuration: -2, drillDuration: 2.7, bogus: 4, revive: '1' } });
      expect(s.upgrades).toMatchObject({ magnetDuration: 5, shieldDuration: 0, drillDuration: 2, revive: 0 });
      expect(s.upgrades).not.toHaveProperty('bogus');
    });

    it('drops unknown / duplicate cosmetics and falls back to default selections', () => {
      const s = v3({ unlockedSkins: ['golden', 'golden', 'laser', 7], selectedSkin: 'laser', unlockedTrails: 'ember', selectedTrail: 'ember' });
      expect(s.unlockedSkins).toEqual(['shovel', 'golden']);
      expect(s.selectedSkin).toBe('shovel');
      expect(s.unlockedTrails).toEqual(['dust']);
      expect(s.selectedTrail).toBe('dust');
    });

    it('keeps a valid owned selection', () => {
      const s = v3({ unlockedSkins: ['pickaxe'], selectedSkin: 'pickaxe' });
      expect(s.selectedSkin).toBe('pickaxe');
    });

    it('missions: unknown ids dropped, duplicates removed, refilled to 3, target/reward re-derived', () => {
      const s = v3({
        missions: {
          active: [
            { id: 'gemsRun', tier: 1, target: 1, reward: 99999, progress: 7 },
            { id: 'gemsRun', tier: 0, progress: 1 },
            { id: 'notAMission', tier: 0, progress: 3 },
          ],
          completedCount: 5, lastRefreshed: 123, seed: 42, rolls: 10,
        },
      });
      expectValid(s);
      const first = s.missions.active[0];
      expect(first.id).toBe('gemsRun');
      expect(first.progress).toBe(7);
      expect(first.target).toBe(missionTemplate('gemsRun')!.targets[1]);
      expect(first.reward).toBeLessThan(1000);
      expect(s.missions).toMatchObject({ completedCount: 5, lastRefreshed: 123, seed: 42 });
      expect(s.missions.rolls).toBe(12); // two refills
    });

    it('daily: invalid dates are reset, history is deduped, sorted and capped', () => {
      const hist = Array.from({ length: 30 }, (_, i) => ({ date: `2026-01-${String((i % 28) + 1).padStart(2, '0')}`, bestScore: i, bestDepth: i, attempts: 1 }));
      const s = v3({ daily: { date: '2026-13-01', bestScore: 5, attempts: 2 }, dailyHistory: [...hist, { date: 'bad' }, null] });
      expect(s.daily).toEqual({ date: '', bestScore: 0, bestDepth: 0, attempts: 0 });
      expect(s.dailyHistory).toHaveLength(14);
      expect(s.dailyHistory[0].date).toBe('2026-01-28');
      expect(new Set(s.dailyHistory.map((h) => h.date)).size).toBe(14);
    });

    it('lifetimeGems is never below the bank; lifetime records cover the bests', () => {
      const s = v3({ totalGems: 50, lifetimeGems: 10, bestDepth: 300, lifetime: { deepest: 100, maxCombo: 3.5, bogus: 1 } });
      expect(s.lifetimeGems).toBe(50);
      expect(s.lifetime.deepest).toBe(300);
      expect(s.lifetime.maxCombo).toBe(3);
      expect(s.lifetime).not.toHaveProperty('bogus');
    });

    it('tutorialDone must be literally true', () => {
      expect(v3({ tutorialDone: 'yes' }).tutorialDone).toBe(false);
      expect(v3({ tutorialDone: true }).tutorialDone).toBe(true);
    });
  });

  it('never throws when storage methods throw', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => { throw new Error('denied'); },
      setItem: () => { throw new Error('quota'); },
    });
    expect(loadSave()).toEqual(defaultSave());
    expect(updateSave({ bestDepth: 9 }).bestDepth).toBe(9);
  });

  it('never throws when localStorage is missing or its getter throws', () => {
    vi.stubGlobal('localStorage', undefined);
    expect(loadSave()).toEqual(defaultSave());
    expect(updateSave({ runs: 1 }).runs).toBe(1);
    vi.unstubAllGlobals();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() { throw new Error('SecurityError'); },
    });
    try {
      expect(loadSave()).toEqual(defaultSave());
      expect(() => updateSave({ runs: 1 })).not.toThrow();
    } finally {
      delete (globalThis as { localStorage?: unknown }).localStorage;
    }
  });
});
