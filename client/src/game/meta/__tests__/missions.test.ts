import { describe, it, expect } from 'vitest';
import {
  MISSION_TEMPLATES, MISSION_IDS, ACTIVE_MISSION_COUNT, applyRunToMissions, describeMission, missionProgress,
  missionTemplate, makeMission, defaultMissions, fillMissions, missionTierFor, type MissionState, type MissionsSave,
} from '../missions';
import { emptyRunResult, type RunResult } from '../runResult';
import { defaultSave, type SaveData } from '../../save';

const run = (p: Partial<RunResult> = {}): RunResult => ({ ...emptyRunResult(), ...p });

function withActive(active: MissionState[], extra: Partial<MissionsSave> = {}): SaveData {
  const s = defaultSave();
  return { ...s, missions: { ...s.missions, active, ...extra } };
}
const m = (id: MissionState['id'], tier = 0, progress = 0): MissionState => ({ ...makeMission(missionTemplate(id)!, tier), progress });

describe('mission pool', () => {
  it('has ~20 templates with unique ids, increasing targets and descriptions with numbers', () => {
    expect(MISSION_TEMPLATES.length).toBeGreaterThanOrEqual(20);
    expect(new Set(MISSION_IDS).size).toBe(MISSION_IDS.length);
    for (const t of MISSION_TEMPLATES) {
      expect(t.targets.length).toBeGreaterThanOrEqual(4);
      for (let i = 1; i < t.targets.length; i++) expect(t.targets[i]).toBeGreaterThan(t.targets[i - 1]);
      const text = describeMission({ id: t.id, target: t.targets[2] });
      expect(text).toMatch(/\d/);
      expect(['run', 'cumulative']).toContain(t.scope);
    }
  });

  it('describes missions with the numbers filled in', () => {
    expect(describeMission(m('depthRun', 1))).toBe('Reach 100m in one run');
    expect(describeMission(m('gemsTotal', 0))).toBe('Collect 75 gems in total');
    expect(describeMission(m('noDashRun', 0))).toBe('Reach 30m without dashing');
    expect(describeMission(m('scoreRun', 1))).toBe('Score 1,000 in one run');
    expect(describeMission({ id: 'nope' as MissionState['id'], target: 1 })).toBe('Unknown mission');
  });

  it('rewards grow with tier', () => {
    for (const t of MISSION_TEMPLATES) {
      expect(makeMission(t, 3).reward).toBeGreaterThan(makeMission(t, 0).reward);
      expect(makeMission(t, 0).reward).toBeGreaterThan(0);
    }
  });

  it('every metric reads the RunResult sensibly', () => {
    const r = run({
      mode: 'daily', score: 1, depth: 2, gems: 3, bestCombo: 4, timeAlive: 5.9, crackedSmashed: 6, tntExploded: 7,
      nearMisses: 8, powerupsCollected: 9, noDashDepth: 10, lavaSurvived: 11, blocksBroken: 12, dashesUsed: 13,
    });
    const v = Object.fromEntries(MISSION_TEMPLATES.map((t) => [t.id, t.metric(r)]));
    expect(v).toMatchObject({
      depthRun: 2, depthTotal: 2, gemsRun: 3, gemsTotal: 3, comboRun: 4, timeRun: 5, crackedRun: 6, tntTotal: 7,
      nearMissRun: 8, powerupsTotal: 9, noDashRun: 10, lavaRun: 11, blocksTotal: 12, dashesRun: 13, runsTotal: 1,
      dailyTotal: 1, scoreRun: 1,
    });
    expect(missionTemplate('dailyTotal')!.metric(run({ mode: 'normal' }))).toBe(0);
  });
});

describe('progress and completion', () => {
  it("'run' missions keep the best single run; 'cumulative' missions sum", () => {
    let s = withActive([m('gemsRun'), m('gemsTotal'), m('depthRun')]);
    s = applyRunToMissions(s, run({ gems: 10, depth: 20 })).save;
    s = applyRunToMissions(s, run({ gems: 4, depth: 10 })).save;
    const by = Object.fromEntries(s.missions.active.map((x) => [x.id, x.progress]));
    expect(by).toEqual({ gemsRun: 10, gemsTotal: 14, depthRun: 20 });
  });

  it('completes, pays the reward into bank and lifetime gems, and replaces the mission in the same slot', () => {
    const s0 = { ...withActive([m('gemsRun'), m('depthRun'), m('tntRun')]), totalGems: 5, lifetimeGems: 50 };
    const out = applyRunToMissions(s0, run({ depth: 60 }), 1234);
    expect(out.completed.map((x) => x.id)).toEqual(['depthRun']);
    expect(out.completed[0].progress).toBe(60);
    expect(out.rewardGems).toBe(out.completed[0].reward);
    expect(out.save.totalGems).toBe(5 + out.rewardGems);
    expect(out.save.lifetimeGems).toBe(50 + out.rewardGems);
    expect(out.save.missions.completedCount).toBe(1);
    expect(out.save.missions.lastRefreshed).toBe(1234);
    const ids = out.save.missions.active.map((x) => x.id);
    expect(ids[0]).toBe('gemsRun');
    expect(ids[2]).toBe('tntRun');
    expect(ids[1]).not.toBe('depthRun'); // just-completed template not re-offered immediately
    expect(new Set(ids).size).toBe(3);
    expect(out.save.missions.active[1].progress).toBe(0);
  });

  it('several missions can complete in one run', () => {
    const s = withActive([m('gemsRun'), m('depthRun'), m('runsTotal', 0, 2)]);
    const out = applyRunToMissions(s, run({ gems: 99, depth: 999 }));
    expect(out.completed).toHaveLength(3);
    expect(out.save.missions.active).toHaveLength(3);
    expect(out.save.missions.completedCount).toBe(3);
  });

  it('nothing completed => no reward, lastRefreshed unchanged, input not mutated', () => {
    const s = withActive([m('gemsRun'), m('depthRun'), m('tntRun')]);
    const before = JSON.stringify(s);
    const out = applyRunToMissions(s, run({ gems: 1 }), 999);
    expect(out.completed).toEqual([]);
    expect(out.rewardGems).toBe(0);
    expect(out.save.missions.lastRefreshed).toBe(0);
    expect(JSON.stringify(s)).toBe(before);
  });

  it('missionProgress shows stored progress and live progress', () => {
    const runM = m('gemsRun', 0, 8);
    const cum = m('gemsTotal', 0, 70);
    expect(missionProgress(runM)).toMatchObject({ current: 8, target: 15, done: false });
    expect(missionProgress(runM, run({ gems: 5 })).current).toBe(8);
    expect(missionProgress(runM, run({ gems: 16 }))).toMatchObject({ current: 16, done: true, fraction: 1 });
    expect(missionProgress(cum, run({ gems: 3 }))).toMatchObject({ current: 73, target: 75, done: false });
    expect(missionProgress(cum, run({ gems: 3 })).fraction).toBeCloseTo(73 / 75);
  });
});

describe('replacement', () => {
  it('never duplicates active ids over a long sequence of completions', () => {
    let s = defaultSave();
    for (let i = 0; i < 200; i++) {
      const out = applyRunToMissions(s, run({ depth: 5000, gems: 5000, score: 1e6, bestCombo: 99, timeAlive: 999, crackedSmashed: 999, tntExploded: 999, nearMisses: 999, powerupsCollected: 999, noDashDepth: 999, lavaSurvived: 99, blocksBroken: 1e5, dashesUsed: 999, mode: 'daily' }));
      s = out.save;
      const ids = s.missions.active.map((x) => x.id);
      expect(ids).toHaveLength(ACTIVE_MISSION_COUNT);
      expect(new Set(ids).size).toBe(ACTIVE_MISSION_COUNT);
    }
    expect(s.missions.completedCount).toBeGreaterThan(200);
  });

  it('is deterministic given the stored seed', () => {
    const seq = (seed: number) => {
      let s: SaveData = { ...defaultSave(), missions: defaultMissions(seed) };
      const ids: string[] = [];
      for (let i = 0; i < 20; i++) {
        s = applyRunToMissions(s, run({ depth: 5000, gems: 5000, score: 1e6 }), 0).save;
        ids.push(s.missions.active.map((x) => `${x.id}@${x.tier}`).join(','));
      }
      return ids;
    };
    expect(seq(7)).toEqual(seq(7));
    expect(seq(7)).not.toEqual(seq(8));
    expect(defaultMissions()).toEqual(defaultMissions());
  });

  it('difficulty tier rises with completedCount', () => {
    expect(missionTierFor(0)).toBe(0);
    expect(missionTierFor(4)).toBe(1);
    expect(missionTierFor(40)).toBe(10);
    const avgTier = (completedCount: number) => {
      let total = 0;
      for (let rolls = 0; rolls < 60; rolls++) {
        const ms = fillMissions({ active: [], completedCount, lastRefreshed: 0, seed: 99, rolls });
        total += ms.active.reduce((a, x) => a + x.tier, 0);
      }
      return total / 180;
    };
    expect(avgTier(0)).toBeLessThan(0.5);
    expect(avgTier(12)).toBeGreaterThan(avgTier(0) + 2);
  });

  it('templates above the current tier (lava) are not offered to beginners', () => {
    for (let rolls = 0; rolls < 200; rolls++) {
      const ms = fillMissions({ active: [], completedCount: 0, lastRefreshed: 0, seed: 1, rolls });
      expect(ms.active.map((x) => x.id)).not.toContain('lavaRun');
    }
  });

  it('target and reward match the template tier', () => {
    const ms = fillMissions({ active: [], completedCount: 20, lastRefreshed: 0, seed: 3, rolls: 0 });
    for (const x of ms.active) {
      const t = missionTemplate(x.id)!;
      expect(x.target).toBe(t.targets[x.tier]);
      expect(x.reward).toBe(makeMission(t, x.tier).reward);
    }
  });
});
