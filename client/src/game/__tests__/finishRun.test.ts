import { describe, it, expect, beforeEach, vi } from 'vitest';
import { SAVE_KEY, defaultSave, migrateSave, type SaveData } from '../save';
import { emptyRunResult, type RunResult } from '../meta/runResult';
import { finishRunOnSave } from '../meta/progression';
import { makeMission, missionTemplate } from '../meta/missions';
import { UPGRADES } from '../meta/upgrades';
import { dailySeed, dailyDateKey } from '../meta/daily';

function mockStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  const setItem = vi.fn((k: string, v: string) => { data.set(k, v); });
  vi.stubGlobal('localStorage', { getItem: (k: string) => (data.has(k) ? data.get(k)! : null), setItem });
  return { data, setItem };
}
const stored = (data: Map<string, string>): SaveData => JSON.parse(data.get(SAVE_KEY)!);
const run = (p: Partial<RunResult> = {}): RunResult => ({ ...emptyRunResult(), ...p });

/** A save whose missions are known: gemsRun (15), depthRun (50), tntRun (1). */
function knownSave(patch: Partial<SaveData> = {}): SaveData {
  const s = defaultSave();
  const active = (['gemsRun', 'depthRun', 'tntRun'] as const).map((id) => makeMission(missionTemplate(id)!, 0));
  return { ...s, missions: { ...s.missions, active }, ...patch };
}

describe('finishRunOnSave (pure)', () => {
  it('banks gems with the gem-value bonus, updates bests, lifetime stats and runs', () => {
    const save = knownSave({ totalGems: 10, lifetimeGems: 100, bestDepth: 30, bestScore: 5000 });
    const { save: s, summary } = finishRunOnSave(save, run({ gems: 7, gemValueMult: 1.5, depth: 40, score: 900, bestCombo: 6, blocksBroken: 50, timeAlive: 33.7 }));
    expect(summary).toMatchObject({ gemsCollected: 7, gemBonus: 3, gemsEarned: 10, newBestDepth: true, newBestScore: false, mode: 'normal' });
    expect(s.bestDepth).toBe(40);
    expect(s.bestScore).toBe(5000);
    expect(s.runs).toBe(1);
    expect(s.lifetime).toMatchObject({ blocksBroken: 50, gemsCollected: 7, maxCombo: 6, deepest: 40, timePlayed: 33, totalDepth: 40, totalScore: 900 });
    expect(s.totalGems).toBe(10 + 10 + summary.missionRewardGems);
    expect(s.lifetimeGems).toBe(100 + 10 + summary.missionRewardGems);
  });

  it('applies missions and pays their rewards', () => {
    const { save: s, summary } = finishRunOnSave(knownSave(), run({ gems: 20, depth: 10 }));
    expect(summary.missionsCompleted.map((m) => m.id)).toEqual(['gemsRun']);
    expect(summary.missionRewardGems).toBe(summary.missionsCompleted[0].reward);
    expect(s.totalGems).toBe(20 + summary.missionRewardGems);
    expect(summary.totalGems).toBe(s.totalGems);
    expect(s.missions.completedCount).toBe(1);
  });

  it('daily runs update the daily record, not the normal bests, and still bank gems + missions', () => {
    const save = knownSave({ bestDepth: 10, bestScore: 10 });
    const { save: s, summary } = finishRunOnSave(save, run({ mode: 'daily', dailyDate: '2026-11-30', score: 999, depth: 99, gems: 16, gemValueMult: 1 }));
    expect(s.bestDepth).toBe(10);
    expect(s.bestScore).toBe(10);
    expect(s.daily).toEqual({ date: '2026-11-30', bestScore: 999, bestDepth: 99, attempts: 1 });
    expect(summary).toMatchObject({ mode: 'daily', dailyDate: '2026-11-30', newBestScore: true, newBestDepth: true, gemsEarned: 16 });
    expect(summary.daily).toEqual(s.daily);
    expect(s.lifetime.dailyRuns).toBe(1);
    expect(s.lifetime.deepest).toBe(99);
    expect(summary.missionsCompleted.map((m) => m.id).sort()).toEqual(['depthRun', 'gemsRun']);
  });

  it('reports achievement unlocks', () => {
    const { save: s, summary } = finishRunOnSave(knownSave(), run({ depth: 512 }));
    expect(summary.newUnlocks).toEqual([{ id: 'bone', kind: 'skin', name: 'Bone Digger' }]);
    expect(s.unlockedSkins).toContain('bone');
  });

  it('result is a valid save (sanitising is a no-op)', () => {
    const { save: s } = finishRunOnSave(knownSave(), run({ gems: 3, depth: 77, score: 400 }));
    expect(migrateSave(JSON.parse(JSON.stringify(s)))).toEqual(s);
  });
});

describe('store/session run lifecycle (mocked localStorage)', () => {
  beforeEach(() => { vi.resetModules(); vi.unstubAllGlobals(); });

  async function load(initial?: SaveData) {
    const storage = mockStorage(initial ? { [SAVE_KEY]: JSON.stringify(initial) } : {});
    const store = await import('../useGameStore');
    const session = await import('../session');
    const simMod = await import('../sim/simulation');
    return { ...storage, useGameStore: store.useGameStore, session, sim: simMod.sim };
  }

  it('startRun(normal) applies upgrade modifiers to the sim and records the mode', async () => {
    const save = knownSave({ upgrades: { ...defaultSave().upgrades, revive: 1, headStart: 1 } });
    const { useGameStore, session, sim } = await load(save);
    const cfg = session.startRun({ mode: 'normal', seed: 77 });
    expect(cfg.mode).toBe('normal');
    expect(sim.seed).toBe(77);
    expect(sim.revivesLeft).toBe(1);
    expect(sim.powerups.shield).toBeGreaterThan(0);
    expect(useGameStore.getState()).toMatchObject({ runMode: 'normal', runSeed: 77, runDailyDate: null, revivesLeft: 1 });
    // string form
    expect(session.startRun('normal').mode).toBe('normal');
  });

  it('startRun(daily) uses the daily seed and identity modifiers', async () => {
    const save = knownSave({ upgrades: { ...defaultSave().upgrades, revive: 1, gemValue: 5 } });
    const { useGameStore, session, sim } = await load(save);
    const now = new Date('2026-11-30T12:00:00Z');
    session.startRun({ mode: 'daily', now });
    expect(sim.seed).toBe(dailySeed('2026-11-30'));
    expect(sim.revivesLeft).toBe(0);
    expect(sim.modifiers.gemValueMult).toBe(1);
    expect(useGameStore.getState()).toMatchObject({ runMode: 'daily', runDailyDate: '2026-11-30', runGemValueMult: 1 });
  });

  it('finishRun banks once, saves once, fills lastRunSummary and refreshes meta', async () => {
    const save = knownSave({ totalGems: 100, lifetimeGems: 100, upgrades: { ...defaultSave().upgrades, gemValue: 2 } });
    const { useGameStore, session, sim, data, setItem } = await load(save);
    session.startRun({ mode: 'normal', seed: 5 });
    useGameStore.getState().startGame();
    // fake a finished run on the live sim
    sim.gems = 10;
    sim.depth = 60;
    sim.score = 1234;
    sim.bestCombo = 8;
    sim.stats.tntExploded = 2;
    sim.stats.timeAlive = 42.5;
    const writesBefore = setItem.mock.calls.length;
    const summary = session.finishRun()!;
    expect(setItem.mock.calls.length - writesBefore).toBe(1);
    expect(summary).toMatchObject({ mode: 'normal', score: 1234, depth: 60, gemsCollected: 10, gemBonus: 2, gemsEarned: 12, newBestDepth: true, newBestScore: true });
    expect(summary.missionsCompleted.map((m) => m.id).sort()).toEqual(['depthRun', 'tntRun']);
    const s = stored(data);
    const expectedBank = 100 + 12 + summary.missionRewardGems;
    expect(s).toMatchObject({ totalGems: expectedBank, runs: 1, bestDepth: 60, bestScore: 1234 });
    expect(s.lifetime).toMatchObject({ tntExploded: 2, timePlayed: 42, maxCombo: 8 });
    const st = useGameStore.getState();
    expect(st).toMatchObject({ phase: 'gameover', totalGems: expectedBank, bestDepth: 60, bestScore: 1234, newBestDepth: true });
    expect(st.lastRunSummary).toEqual(summary);
    expect(st.meta.gems).toBe(expectedBank);
    expect(st.meta.missionsCompleted).toBe(2);
    expect(st.meta.missions).toEqual(s.missions.active);

    // no double counting: a second finish (or legacy endGame) is a no-op
    expect(session.finishRun()).toBeNull();
    useGameStore.getState().endGame();
    expect(setItem.mock.calls.length - writesBefore).toBe(1);
    expect(stored(data)).toEqual(s);
  });

  it('a daily run keeps normal bests and records the daily', async () => {
    const { useGameStore, session, sim, data } = await load(knownSave({ bestDepth: 500, bestScore: 9000 }));
    session.startRun({ mode: 'daily' });
    useGameStore.getState().startGame();
    sim.depth = 70;
    sim.score = 800;
    session.finishRun();
    const s = stored(data);
    expect(s).toMatchObject({ bestDepth: 500, bestScore: 9000 });
    expect(s.daily).toMatchObject({ date: dailyDateKey(new Date()), bestDepth: 70, bestScore: 800, attempts: 1 });
    expect(useGameStore.getState().meta.daily.attempts).toBe(1);
    expect(useGameStore.getState().lastRunSummary!.mode).toBe('daily');
  });

  it('a new run after game over can be finished again (counted once per run)', async () => {
    const { useGameStore, session, sim, data } = await load(knownSave());
    for (let i = 0; i < 3; i++) {
      session.startRun('normal');
      useGameStore.getState().startGame();
      sim.gems = 1;
      session.finishRun();
      session.finishRun();
      useGameStore.getState().restart();
    }
    expect(stored(data).runs).toBe(3);
    expect(stored(data).lifetime.gemsCollected).toBe(3);
  });

  it('store actions persist purchases and selections and report reasons', async () => {
    const G = UPGRADES.magnetDuration.cost(0)! + 400; // enough for one magnet level + the 300-gem pickaxe, not for revive
    const { useGameStore, data } = await load(knownSave({ totalGems: G, lifetimeGems: G }));
    const st = () => useGameStore.getState();
    expect(st().buyUpgrade('revive')).toEqual({ ok: false, reason: 'insufficient' });
    expect(st().buyUpgrade('magnetDuration')).toEqual({ ok: true });
    const cost = UPGRADES.magnetDuration.cost(0)!;
    expect(st().meta.upgrades.magnetDuration).toBe(1);
    expect(st().totalGems).toBe(G - cost);
    expect(stored(data).upgrades.magnetDuration).toBe(1);

    expect(st().buyCosmetic('pickaxe')).toEqual({ ok: true });
    expect(st().buyCosmetic('pickaxe')).toEqual({ ok: false, reason: 'owned' });
    expect(st().selectSkin('golden')).toEqual({ ok: false, reason: 'locked' });
    expect(st().selectSkin('pickaxe')).toEqual({ ok: true });
    expect(st().selectTrail('nope')).toEqual({ ok: false, reason: 'unknown' });
    expect(stored(data)).toMatchObject({ selectedSkin: 'pickaxe', unlockedSkins: ['shovel', 'pickaxe'], totalGems: G - cost - 300 });
    expect(st().meta).toMatchObject({ selectedSkin: 'pickaxe', gems: G - cost - 300 });

    st().setTutorialDone();
    expect(stored(data).tutorialDone).toBe(true);
    expect(st().meta.tutorialDone).toBe(true);
  });

  it('migrates an old v2 save at startup and exposes meta', async () => {
    mockStorage({ [SAVE_KEY]: JSON.stringify({ version: 2, bestDepth: 80, bestScore: 700, totalGems: 12, runs: 4 }) });
    const { useGameStore } = await import('../useGameStore');
    expect(useGameStore.getState().meta).toMatchObject({ gems: 12, lifetimeGems: 12, runs: 4, selectedSkin: 'shovel' });
    expect(useGameStore.getState().meta.missions).toHaveLength(3);
  });
});
