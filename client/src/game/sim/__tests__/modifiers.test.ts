import { describe, it, expect } from 'vitest';
import {
  createSim, resetSim, stepSim, FIXED_DT, REVIVE_CLEAR_ROWS, REVIVE_INVULN,
  effectiveComboWindow, effectiveDashCooldown, powerupDuration,
  IDENTITY_MODIFIERS, makeModifiers,
  type SimState, type SimInput, type SimEvent, type RunModifiers,
} from '../simulation';
import { playGoldenRun } from './golden.fixture';
import {
  BlockType, LANE_COUNT, DASH_COOLDOWN, DASH_DURATION, COMBO_WINDOW, SHIELD_DURATION, MAGNET_DURATION,
  DRILL_DURATION, SPEED_BURST_DURATION, LAVA_HEAT_PER_TOUCH, HEAD_START_SHIELD_DURATION,
} from '../../constants';

const NO_INPUT: SimInput = { moveLeft: false, moveRight: false, dash: false };
const B = BlockType;

function blankSim(mods?: Partial<RunModifiers>, seed = 1): SimState {
  const s = createSim(seed, { pregenerate: false, modifiers: mods ? makeModifiers(mods) : undefined });
  s.grid.clear();
  s.generatedUpToRow = 100000;
  s.worldEvent.nextEventIn = 1e9;
  return s;
}
function rowOf(type: BlockType, l: number): BlockType[] {
  const r = new Array<BlockType>(LANE_COUNT).fill(B.EMPTY);
  r[l] = type;
  return r;
}
function fullRow(type: BlockType): BlockType[] {
  return new Array<BlockType>(LANE_COUNT).fill(type);
}
function step(s: SimState, input: Partial<SimInput> = {}): SimEvent[] {
  stepSim(FIXED_DT, { ...NO_INPUT, ...input }, s);
  return s.events;
}
function runPast(s: SimState, row: number, max = 20000): SimEvent[] {
  const all: SimEvent[] = [];
  for (let i = 0; i < max && s.player.lastCheckedRow < row && s.player.alive; i++) all.push(...step(s));
  return all;
}
const of = <T extends SimEvent['type']>(evs: SimEvent[], type: T) =>
  evs.filter((e) => e.type === type) as Extract<SimEvent, { type: T }>[];

/**
 * Recorded with the current rules (combo x0.04/step, near-miss top-up, speed multipliers) from the
 * fixed golden fixture (rows streamed ahead of the player; see golden.fixture.ts).
 */
const GOLDEN: Record<number, string> = {
  1: '87/752/2865938640/293260134',
  2: '407/3922/383262870/1023349188',
  3: '64/694/934742634/3606011963',
  4: '31/348/1341687929/567220314',
  5: '225/1988/3880260446/4046487445',
};

describe('identity modifiers', () => {
  it.each(Object.keys(GOLDEN).map(Number))('default options reproduce the recorded golden run %i bit-identically', (seed) => {
    expect(playGoldenRun(seed)).toBe(GOLDEN[seed]);
  });

  it.each(Object.keys(GOLDEN).map(Number))('explicit IDENTITY_MODIFIERS reproduce recorded run %i', (seed) => {
    expect(playGoldenRun(seed, { modifiers: IDENTITY_MODIFIERS })).toBe(GOLDEN[seed]);
  });

  it('a generated-world run is identical with and without identity modifiers', () => {
    const play = (mods?: RunModifiers) => {
      const s = createSim(4242, mods ? { modifiers: mods } : undefined);
      const log: string[] = [];
      for (let i = 0; i < 4000 && !s.gameOver; i++) {
        stepSim(FIXED_DT, { moveLeft: i % 97 === 0, moveRight: i % 131 === 0, dash: i % 173 === 0 }, s);
        if (s.events.length) log.push(JSON.stringify(s.events));
      }
      return { log, score: s.score, stats: { ...s.stats } };
    };
    expect(play(makeModifiers())).toEqual(play());
  });

  it('defaults: modifiers are identity, effective values equal the constants, no revives', () => {
    const s = createSim(1, { pregenerate: false });
    expect(s.modifiers).toEqual(IDENTITY_MODIFIERS);
    expect(s.revivesLeft).toBe(0);
    expect(effectiveDashCooldown(s)).toBe(DASH_COOLDOWN);
    expect(effectiveComboWindow(s)).toBe(COMBO_WINDOW);
    expect(powerupDuration(s, 'shield')).toBe(SHIELD_DURATION);
    expect(s.powerups.shield).toBe(0);
  });

  it('modifiers are copied, and resetSim without modifiers goes back to identity', () => {
    const mods = makeModifiers({ revives: 1 });
    const s = createSim(1, { pregenerate: false, modifiers: mods });
    mods.revives = 5;
    expect(s.modifiers.revives).toBe(1);
    resetSim(1, s, { pregenerate: false });
    expect(s.modifiers).toEqual(IDENTITY_MODIFIERS);
    expect(s.revivesLeft).toBe(0);
  });
});

describe('modifiers change behaviour', () => {
  it('powerup duration bonuses extend each pickup', () => {
    const s = blankSim({ shieldDurationBonus: 3, magnetDurationBonus: 1.5, drillDurationBonus: 0.5, speedBurstDurationBonus: 1 });
    const l = s.player.lane;
    s.grid.setRow(2, rowOf(B.POWERUP_SHIELD, l));
    s.grid.setRow(3, rowOf(B.POWERUP_MAGNET, l));
    s.grid.setRow(4, rowOf(B.POWERUP_DRILL, l));
    s.grid.setRow(5, rowOf(B.POWERUP_SPEED, l));
    const evs = runPast(s, 5);
    const d = Object.fromEntries(of(evs, 'powerupCollected').map((e) => [e.powerup, e.duration]));
    expect(d).toEqual({
      shield: SHIELD_DURATION + 3, magnet: MAGNET_DURATION + 1.5, drill: DRILL_DURATION + 0.5, speedBurst: SPEED_BURST_DURATION + 1,
    });
  });

  it('dash cooldown reduction shortens the cooldown (never below the dash itself)', () => {
    const s = blankSim({ dashCooldownReduction: 0.2 });
    step(s, { dash: true });
    expect(s.player.dashCooldown).toBeCloseTo(DASH_COOLDOWN - 0.2 - FIXED_DT, 6);
    expect(s.stats.dashesUsed).toBe(1);
    expect(effectiveDashCooldown(blankSim({ dashCooldownReduction: 99 }))).toBe(DASH_DURATION);
  });

  it('dash becomes available again sooner with the upgrade', () => {
    const ready = (mods?: Partial<RunModifiers>) => {
      const s = blankSim(mods);
      step(s, { dash: true });
      let n = 0;
      while (s.player.dashCooldown > 0) { step(s); n++; }
      return n;
    };
    expect(ready({ dashCooldownReduction: 0.2 })).toBeLessThan(ready());
  });

  it('combo window bonus keeps a combo alive longer', () => {
    const comboLife = (mods?: Partial<RunModifiers>) => {
      const s = blankSim(mods);
      s.grid.setRow(1, rowOf(B.GEM, s.player.lane));
      runPast(s, 1);
      expect(s.combo).toBe(1);
      let t = 0;
      while (s.combo > 0) { step(s); t += FIXED_DT; }
      return t;
    };
    const base = comboLife();
    const longer = comboLife({ comboWindowBonus: 0.5 });
    expect(longer - base).toBeCloseTo(0.5, 1);
  });

  it('head start begins the run with a long HEAD_START_SHIELD_DURATION shield that absorbs a hard block', () => {
    const s = blankSim({ startShield: true, shieldDurationBonus: 6 });
    expect(s.powerups.shield).toBe(HEAD_START_SHIELD_DURATION);
    expect(HEAD_START_SHIELD_DURATION).toBeGreaterThan(SHIELD_DURATION + 6);
    // Normal pickups still use the pickup duration (+ bonus).
    expect(powerupDuration(s, 'shield')).toBe(SHIELD_DURATION + 6);
    s.grid.setRow(3, rowOf(B.HARD, s.player.lane));
    const evs = runPast(s, 3);
    expect(s.player.alive).toBe(true);
    expect(of(evs, 'shieldBroken')).toHaveLength(1);
  });

  it('powerupWeightMult is exposed on the state for the generator', () => {
    expect(blankSim({ powerupWeightMult: 1.3 }).modifiers.powerupWeightMult).toBe(1.3);
  });
});

describe('revive', () => {
  it('hard rock: survives, consumes the revive, clears lane +-1 for the next rows, emits revived', () => {
    const s = blankSim({ revives: 1 });
    const l = s.player.lane;
    s.grid.setRow(3, rowOf(B.HARD, l));
    for (let r = 4; r <= 3 + REVIVE_CLEAR_ROWS; r++) s.grid.setRow(r, fullRow(r % 2 ? B.CRACKED : B.LAVA));
    s.grid.setRow(4 + REVIVE_CLEAR_ROWS, fullRow(B.HARD)); // just outside the cleared area
    s.grid.setRow(5, [B.GEM, B.GEM, B.GEM, B.GEM, B.GEM, B.GEM, B.GEM]);
    const scoreBefore = s.score;
    const evs = runPast(s, 3);
    expect(s.player.alive).toBe(true);
    expect(s.revivesLeft).toBe(0);
    expect(s.stats.revivesUsed).toBe(1);
    expect(of(evs, 'revived')).toEqual([{ type: 'revived', lane: l, row: 3, left: 0 }]);
    expect(of(evs, 'died')).toHaveLength(0);
    expect(s.player.invulnTimer).toBeGreaterThan(REVIVE_INVULN - 0.05);
    expect(s.player.heat).toBe(0);
    for (let r = 3; r <= 3 + REVIVE_CLEAR_ROWS; r++) {
      for (let dl = -1; dl <= 1; dl++) {
        const c = s.grid.get(l + dl, r);
        if (!c) continue; // empty cell
        if (c.type === B.GEM) expect(c.broken).toBe(false); // collectables stay
        else expect(c.broken).toBe(true);
      }
      if (r > 3) expect(s.grid.get(l + 2, r)!.broken).toBe(false); // outside +-1
    }
    expect(s.grid.get(l, 4 + REVIVE_CLEAR_ROWS)!.broken).toBe(false);
    // no points / stats for the clearing (only per-row depth points accrue)
    expect(of(evs, 'scoreAwarded')).toHaveLength(0);
    expect(s.stats.blocksBroken).toBe(0);
    expect(s.score).toBe(scoreBefore + 3);
  });

  it('cracked rock and lava overheat also trigger the revive', () => {
    const a = blankSim({ revives: 1 });
    a.grid.setRow(3, rowOf(B.CRACKED, a.player.lane));
    expect(of(runPast(a, 3), 'revived')).toHaveLength(1);
    expect(a.player.alive).toBe(true);

    const b = blankSim({ revives: 1 });
    b.player.heat = 1 - LAVA_HEAT_PER_TOUCH / 2;
    b.grid.setRow(3, rowOf(B.LAVA, b.player.lane));
    const evs = runPast(b, 3);
    expect(of(evs, 'revived')).toHaveLength(1);
    expect(b.player.alive).toBe(true);
    expect(b.player.heat).toBe(0);
    expect(b.stats.lavaTouches).toBe(1);
  });

  it('during invulnerability HARD/CRACKED break on contact and lava adds no heat; afterwards rock kills', () => {
    const s = blankSim({ revives: 1 });
    const l = s.player.lane;
    s.grid.setRow(2, rowOf(B.HARD, l));
    runPast(s, 2);
    expect(s.player.invulnTimer).toBeGreaterThan(0);
    // re-fill rows just below the player (the revive cleared them) so they are reached within the window
    const r0 = 3;
    s.grid.setRow(r0, rowOf(B.HARD, l));
    s.grid.setRow(r0 + 1, rowOf(B.CRACKED, l));
    s.grid.setRow(r0 + 2, rowOf(B.LAVA, l));
    const evs = runPast(s, r0 + 2);
    expect(s.player.invulnTimer).toBeGreaterThan(0);
    expect(s.player.alive).toBe(true);
    expect(s.player.heat).toBe(0);
    expect(of(evs, 'lavaTouched')).toHaveLength(0);
    expect(of(evs, 'crackedSmashed')).toHaveLength(0); // no smash reward, just broken
    expect(s.grid.get(l, r0)!.broken && s.grid.get(l, r0 + 1)!.broken).toBe(true);
    // let invulnerability run out, then the next rock is lethal (no revives left)
    while (s.player.invulnTimer > 0) step(s);
    const far = s.player.lastCheckedRow + 3;
    s.grid.setRow(far, rowOf(B.HARD, l));
    const evs2 = runPast(s, far);
    expect(s.player.alive).toBe(false);
    expect(of(evs2, 'died')).toHaveLength(1);
  });

  it('invulnerability does not consume a shield', () => {
    const s = blankSim({ revives: 1, startShield: true });
    const l = s.player.lane;
    s.powerups.shield = 0; // spend nothing yet: revive first, then pick a shield
    s.grid.setRow(2, rowOf(B.HARD, l));
    runPast(s, 2);
    s.powerups.shield = 5;
    const r = 3 + REVIVE_CLEAR_ROWS;
    s.grid.setRow(r, rowOf(B.HARD, l));
    runPast(s, r);
    expect(s.powerups.shield).toBeGreaterThan(0);
  });

  it('two revives are used one at a time', () => {
    const s = blankSim({ revives: 2 });
    const l = s.player.lane;
    s.grid.setRow(2, rowOf(B.HARD, l));
    runPast(s, 2);
    expect(s.revivesLeft).toBe(1);
    while (s.player.invulnTimer > 0) step(s);
    const r = s.player.lastCheckedRow + 3;
    s.grid.setRow(r, rowOf(B.HARD, l));
    const evs = runPast(s, r);
    expect(of(evs, 'revived')).toEqual([{ type: 'revived', lane: l, row: r, left: 0 }]);
    expect(s.player.alive).toBe(true);
  });

  it('is deterministic', () => {
    const play = () => {
      const s = blankSim({ revives: 1 });
      for (let r = 3; r < 200; r += 3) s.grid.setRow(r, rowOf(r % 2 ? B.HARD : B.LAVA, (r * 5) % LANE_COUNT));
      const log: string[] = [];
      for (let i = 0; i < 3000; i++) {
        stepSim(FIXED_DT, { moveLeft: i % 50 === 0, moveRight: i % 70 === 0, dash: false }, s);
        if (s.events.length) log.push(JSON.stringify(s.events));
      }
      return log;
    };
    expect(play()).toEqual(play());
  });
});

describe('new stats', () => {
  it('timeAlive, dashesUsed, noDashDepth and lava counters track the run', () => {
    const s = blankSim();
    const l = s.player.lane;
    s.grid.setRow(4, rowOf(B.LAVA, l));
    runPast(s, 10);
    expect(s.stats.lavaTouches).toBe(1);
    expect(s.stats.lavaSurvived).toBe(1);
    expect(s.stats.noDashDepth).toBe(s.depth);
    const depthAtDash = s.depth;
    step(s, { dash: true });
    runPast(s, 30);
    expect(s.stats.dashesUsed).toBe(1);
    expect(s.stats.noDashDepth).toBe(depthAtDash);
    expect(s.stats.timeAlive).toBeCloseTo(s.tick * FIXED_DT, 6);
  });

  it('timeAlive stops counting after death', () => {
    const s = blankSim();
    s.grid.setRow(2, rowOf(B.HARD, s.player.lane));
    runPast(s, 2);
    const t = s.stats.timeAlive;
    for (let i = 0; i < 30; i++) step(s);
    expect(s.stats.timeAlive).toBe(t);
  });
});
