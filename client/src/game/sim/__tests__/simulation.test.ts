import { describe, it, expect } from 'vitest';
import {
  createSim, resetSim, stepSim, FIXED_DT, getCurrentRow,
  type SimState, type SimInput, type SimEvent,
} from '../simulation';
import { Rng } from '../rng';
import { comboMultiplier } from '../simulation';
import {
  BlockType, LANE_COUNT, DASH_COOLDOWN, DASH_DURATION, DEATH_DURATION,
  SHIELD_DURATION, MAGNET_DURATION, SPEED_BURST_DURATION, INITIAL_EMPTY_ROWS, GameEvent,
  LAVA_HEAT_PER_TOUCH, LAVA_HEAT_DECAY, DRILL_DURATION, COMBO_WINDOW, COMBO_NEAR_MISS_TOPUP, NEAR_MISS_WINDOW, EVENT_WARNING_TIME,
  SCORE_SOFT, SCORE_GEM, SCORE_CRACKED, SCORE_TNT, SCORE_POWERUP, SCORE_NEAR_MISS,
} from '../../constants';

const NO_INPUT: SimInput = { moveLeft: false, moveRight: false, dash: false };
const B = BlockType;

/** A sim with an empty, hand-controllable shaft (no generation, no random events). */
function blankSim(seed = 1): SimState {
  const s = createSim(seed, { pregenerate: false });
  s.grid.clear();
  s.generatedUpToRow = 100000; // stop stepWorld from generating over hand-placed rows
  s.worldEvent.nextEventIn = 1e9;
  return s;
}

const lane = (s: SimState) => s.player.lane;
function rowOf(type: BlockType, l: number): BlockType[] {
  const r = new Array<BlockType>(LANE_COUNT).fill(B.EMPTY);
  r[l] = type;
  return r;
}
function step(s: SimState, input: Partial<SimInput> = {}): SimEvent[] {
  stepSim(FIXED_DT, { ...NO_INPUT, ...input }, s);
  return s.events;
}
/** Step until the player has resolved `row` (or died / max steps). Collects all events. */
function runPast(s: SimState, row: number, max = 20000): SimEvent[] {
  const all: SimEvent[] = [];
  for (let i = 0; i < max && s.player.lastCheckedRow < row && s.player.alive; i++) all.push(...step(s));
  return all;
}
const has = (evs: SimEvent[], type: SimEvent['type']) => evs.some((e) => e.type === type);

describe('determinism', () => {
  function run(seed: number, steps: number) {
    const s = createSim(seed);
    const inputRng = new Rng(777);
    const log: string[] = [];
    for (let i = 0; i < steps; i++) {
      const input: SimInput = {
        moveLeft: inputRng.chance(0.02),
        moveRight: inputRng.chance(0.02),
        dash: inputRng.chance(0.01),
      };
      stepSim(FIXED_DT, input, s);
      if (s.events.length) log.push(`${s.tick}:${JSON.stringify(s.events)}`);
    }
    const grid: number[] = [];
    for (let r = 0; r < 60; r++) for (let l = 0; l < LANE_COUNT; l++) grid.push(s.grid.get(l, r)?.type ?? 0);
    return { log, grid, player: { ...s.player }, powerups: { ...s.powerups }, gems: s.gems, score: s.score, combo: s.combo, bestCombo: s.bestCombo, stats: { ...s.stats }, heat: s.player.heat, depth: s.depth, tick: s.tick, ev: { ...s.worldEvent } };
  }

  it('same seed + same inputs => identical state and event stream', () => {
    expect(run(31337, 6000)).toEqual(run(31337, 6000));
  });

  it('string seeds behave like their hash', () => {
    const a = createSim('hello'), b = createSim('hello');
    for (let i = 0; i < 500; i++) { stepSim(FIXED_DT, NO_INPUT, a); stepSim(FIXED_DT, NO_INPUT, b); }
    expect(a.player).toEqual(b.player);
    expect(a.seed).toBe(b.seed);
  });

  it('different seeds produce different worlds', () => {
    expect(run(1, 10).grid).not.toEqual(run(2, 10).grid);
  });

  it('resetSim returns a used sim to the pristine state of a fresh one', () => {
    const s = createSim(9);
    for (let i = 0; i < 3000; i++) stepSim(FIXED_DT, { ...NO_INPUT, moveLeft: i % 97 === 0 }, s);
    resetSim(9, s);
    const fresh = createSim(9);
    expect(s.player).toEqual(fresh.player);
    expect(s.powerups).toEqual(fresh.powerups);
    expect(s.worldEvent).toEqual(fresh.worldEvent);
    expect(s.tick).toBe(0);
    expect(s.gems).toBe(0);
    for (let r = 0; r < 40; r++) for (let l = 0; l < LANE_COUNT; l++) {
      expect(s.grid.get(l, r)?.type).toBe(fresh.grid.get(l, r)?.type);
    }
  });

  it('pregenerated start has empty rows then blocks', () => {
    const s = createSim(4);
    for (let r = 0; r < INITIAL_EMPTY_ROWS; r++) expect(s.grid.hasRow(r)).toBe(false);
    expect(s.grid.hasRow(INITIAL_EMPTY_ROWS)).toBe(true);
  });
});

describe('collision rules', () => {
  it('soft block breaks and the player survives', () => {
    const s = blankSim();
    s.grid.setRow(2, rowOf(B.SOFT, lane(s)));
    const evs = runPast(s, 2);
    expect(s.player.alive).toBe(true);
    expect(s.grid.get(lane(s), 2)!.broken).toBe(true);
    expect(evs.some((e) => e.type === 'blockBroken' && e.row === 2 && e.blockType === B.SOFT)).toBe(true);
  });

  it('hard block kills without a shield', () => {
    const s = blankSim();
    s.grid.setRow(2, rowOf(B.HARD, lane(s)));
    const evs = runPast(s, 2);
    expect(s.player.alive).toBe(false);
    expect(has(evs, 'died')).toBe(true);
    expect(s.gameOver).toBe(false);
  });

  it('a hard block in another lane is harmless', () => {
    const s = blankSim();
    s.grid.setRow(2, rowOf(B.HARD, lane(s) + 1));
    runPast(s, 3);
    expect(s.player.alive).toBe(true);
  });

  it('shield absorbs exactly one hard block, then the next kills', () => {
    const s = blankSim();
    const l = lane(s);
    s.grid.setRow(1, rowOf(B.POWERUP_SHIELD, l));
    s.grid.setRow(3, rowOf(B.HARD, l));
    s.grid.setRow(5, rowOf(B.HARD, l));
    runPast(s, 2);
    expect(s.powerups.shield).toBeGreaterThan(0);
    const evs = runPast(s, 3);
    expect(s.player.alive).toBe(true);
    expect(s.powerups.shield).toBe(0);
    expect(evs.some((e) => e.type === 'shieldBroken' && e.row === 3)).toBe(true);
    expect(s.grid.get(l, 3)!.broken).toBe(true);
    const evs2 = runPast(s, 5);
    expect(s.player.alive).toBe(false);
    expect(has(evs2, 'died')).toBe(true);
  });

  it('digging through a gem increments gems and emits events', () => {
    const s = blankSim();
    s.grid.setRow(2, rowOf(B.GEM, lane(s)));
    const evs = runPast(s, 2);
    expect(s.gems).toBe(1);
    expect(evs.filter((e) => e.type === 'gemCollected')).toHaveLength(1);
  });

  it('a gem is only counted once even though nearby/dig both could collect it', () => {
    const s = blankSim();
    s.grid.setRow(4, rowOf(B.GEM, lane(s)));
    runPast(s, 8);
    expect(s.gems).toBe(1);
  });

  it('gems in other lanes are not collected without a magnet', () => {
    const s = blankSim();
    s.grid.setRow(3, rowOf(B.GEM, lane(s) + 2));
    runPast(s, 8);
    expect(s.gems).toBe(0);
  });

  it('each powerup sets its own timer without resetting the others', () => {
    const s = blankSim();
    const l = lane(s);
    s.grid.setRow(1, rowOf(B.POWERUP_SHIELD, l));
    s.grid.setRow(3, rowOf(B.POWERUP_MAGNET, l));
    s.grid.setRow(5, rowOf(B.POWERUP_SPEED, l));

    runPast(s, 1);
    expect(s.powerups.shield).toBeCloseTo(SHIELD_DURATION, 1);
    expect(s.powerups.magnet).toBe(0);
    expect(s.powerups.speedBurst).toBe(0);

    runPast(s, 3);
    const shieldAfterMagnet = s.powerups.shield;
    expect(shieldAfterMagnet).toBeLessThan(SHIELD_DURATION);
    expect(shieldAfterMagnet).toBeGreaterThan(0);
    expect(s.powerups.magnet).toBeCloseTo(MAGNET_DURATION, 1);
    expect(s.powerups.speedBurst).toBe(0);

    runPast(s, 5);
    expect(s.powerups.shield).toBeGreaterThan(0);
    expect(s.powerups.shield).toBeLessThan(shieldAfterMagnet);
    expect(s.powerups.magnet).toBeGreaterThan(0);
    expect(s.powerups.magnet).toBeLessThan(MAGNET_DURATION);
    expect(s.powerups.speedBurst).toBeCloseTo(SPEED_BURST_DURATION, 1);
  });

  it('powerup timers expire independently and emit powerupExpired', () => {
    const s = blankSim();
    s.powerups.shield = 0.05;
    s.powerups.magnet = 10;
    const all: SimEvent[] = [];
    for (let i = 0; i < 12; i++) all.push(...step(s));
    expect(s.powerups.shield).toBe(0);
    expect(s.powerups.magnet).toBeGreaterThan(9);
    expect(all.filter((e) => e.type === 'powerupExpired')).toEqual([{ type: 'powerupExpired', powerup: 'shield' }]);
  });

  it('magnet pulls gems from neighbouring lanes', () => {
    const s = blankSim();
    s.powerups.magnet = 10;
    s.grid.setRow(3, rowOf(B.GEM, lane(s) + 2));
    const evs = runPast(s, 4);
    expect(s.gems).toBe(1);
    expect(evs.some((e) => e.type === 'gemCollected' && e.source === 'magnet')).toBe(true);
  });

  it('empty cells give a gap speed boost', () => {
    const s = blankSim();
    const evs = runPast(s, 3);
    expect(has(evs, 'gapPassed')).toBe(true);
    expect(s.player.gapSpeedBoost).toBeGreaterThan(0);
  });
});

describe('movement and dash', () => {
  it('lanes clamp at both walls and report blocked moves', () => {
    const s = blankSim();
    const events: SimEvent[] = [];
    for (let i = 0; i < LANE_COUNT + 3; i++) events.push(...step(s, { moveLeft: true }));
    expect(s.player.lane).toBe(0);
    const last = events[events.length - 1];
    expect(last).toMatchObject({ type: 'moved', dir: -1, fromLane: 0, lane: 0 });
    for (let i = 0; i < LANE_COUNT + 3; i++) step(s, { moveRight: true });
    expect(s.player.lane).toBe(LANE_COUNT - 1);
  });

  it('a single move input shifts exactly one lane', () => {
    const s = blankSim();
    const start = lane(s);
    step(s, { moveRight: true });
    expect(lane(s)).toBe(start + 1);
    step(s);
    expect(lane(s)).toBe(start + 1);
  });

  it('dash starts, sets cooldown, and cannot retrigger during cooldown', () => {
    const s = blankSim();
    const evs = step(s, { dash: true });
    expect(has(evs, 'dashStarted')).toBe(true);
    expect(s.player.dashActive).toBe(true);
    expect(s.player.dashCooldown).toBeGreaterThan(DASH_COOLDOWN - 0.05);

    // spam dash through the cooldown
    let starts = 0;
    let ended = false;
    const steps = Math.floor((DASH_COOLDOWN - 0.05) / FIXED_DT);
    for (let i = 0; i < steps; i++) {
      const e = step(s, { dash: true });
      starts += e.filter((x) => x.type === 'dashStarted').length;
      if (has(e, 'dashEnded')) ended = true;
    }
    expect(starts).toBe(0);
    expect(ended).toBe(true);
    expect(s.player.dashActive).toBe(false);
    expect(DASH_DURATION).toBeLessThan(DASH_COOLDOWN);

    // after the cooldown a new dash works
    for (let i = 0; i < 20; i++) step(s);
    expect(s.player.dashCooldown).toBe(0);
    expect(has(step(s, { dash: true }), 'dashStarted')).toBe(true);
  });

  it('dashing is faster than not dashing', () => {
    const a = blankSim(), b = blankSim();
    step(a, { dash: true }); step(b);
    expect(a.player.speed).toBeGreaterThan(b.player.speed * 2);
  });
});

describe('death and game over', () => {
  it('gameOver fires DEATH_DURATION after death, once, then the sim is inert', () => {
    const s = blankSim();
    s.grid.setRow(1, rowOf(B.HARD, lane(s)));
    s.gems = 3;
    runPast(s, 1);
    expect(s.player.alive).toBe(false);
    const depthAtDeath = s.depth;

    let steps = 0;
    let gameOver: SimEvent | undefined;
    while (!s.gameOver && steps < 2000) {
      steps++;
      gameOver = step(s).find((e) => e.type === 'gameOver') ?? gameOver;
    }
    expect(s.gameOver).toBe(true);
    expect(steps * FIXED_DT).toBeGreaterThanOrEqual(DEATH_DURATION - 1e-9);
    expect(steps * FIXED_DT).toBeLessThan(DEATH_DURATION + 2 * FIXED_DT);
    expect(gameOver).toEqual({ type: 'gameOver', depth: depthAtDeath, gems: 3 });

    const tick = s.tick;
    expect(step(s)).toHaveLength(0);
    expect(s.tick).toBe(tick);
  });

  it('depth tracks the current row while alive and is frozen after death', () => {
    const s = blankSim();
    s.grid.setRow(20, rowOf(B.HARD, lane(s)));
    runPast(s, 10);
    expect(s.depth).toBe(getCurrentRow(s));
    runPast(s, 20);
    const d = s.depth;
    for (let i = 0; i < 30; i++) step(s);
    expect(s.depth).toBe(d);
  });
});

describe('world events', () => {
  it('events start, last their duration, and end in order', () => {
    const s = blankSim(5);
    s.worldEvent.nextEventIn = 0.1;
    const log: SimEvent[] = [];
    for (let i = 0; i < 120 * 40; i++) {
      step(s);
      log.push(...s.events.filter((e) => e.type === 'eventStarted' || e.type === 'eventEnded'));
    }
    expect(s.player.alive).toBe(true);
    const starts = log.filter((e) => e.type === 'eventStarted');
    const ends = log.filter((e) => e.type === 'eventEnded');
    expect(starts.length).toBeGreaterThanOrEqual(1);
    ends.forEach((e, i) => expect(e.type === 'eventEnded' && starts[i].type === 'eventStarted' && e.event === starts[i].event).toBe(true));
    // never two events overlapping: started/ended strictly alternate
    log.forEach((e, i) => expect(e.type).toBe(i % 2 === 0 ? 'eventStarted' : 'eventEnded'));
  });
});

// ---------------------------------------------------------------------------
// Phase 2 gameplay
// ---------------------------------------------------------------------------

function rowOfMany(cells: Record<number, BlockType>): BlockType[] {
  const r = new Array<BlockType>(LANE_COUNT).fill(B.EMPTY);
  for (const [l, t] of Object.entries(cells)) r[Number(l)] = t;
  return r;
}
const of = <T extends SimEvent['type']>(evs: SimEvent[], type: T) =>
  evs.filter((e) => e.type === type) as Extract<SimEvent, { type: T }>[];
/** Step n times, collecting events. */
function stepN(s: SimState, n: number, input: Partial<SimInput> = {}): SimEvent[] {
  const all: SimEvent[] = [];
  for (let i = 0; i < n; i++) all.push(...step(s, i === 0 ? input : {}));
  return all;
}

describe('cracked rock', () => {
  it('kills without a dash and reports the cause', () => {
    const s = blankSim();
    s.grid.setRow(2, rowOf(B.CRACKED, lane(s)));
    const evs = runPast(s, 2);
    expect(s.player.alive).toBe(false);
    expect(of(evs, 'died')[0]).toMatchObject({ cause: 'cracked', row: 2 });
  });

  it('breaks when dashing through it, scoring and emitting crackedSmashed', () => {
    const s = blankSim();
    s.grid.setRow(2, rowOf(B.CRACKED, lane(s)));
    step(s, { dash: true });
    const evs = runPast(s, 2);
    expect(s.player.alive).toBe(true);
    expect(s.grid.get(lane(s), 2)!.broken).toBe(true);
    expect(of(evs, 'crackedSmashed')).toEqual([{ type: 'crackedSmashed', lane: lane(s), row: 2, by: 'dash' }]);
    expect(evs.some((e) => e.type === 'blockBroken' && e.blockType === B.CRACKED)).toBe(true);
    expect(s.stats.crackedSmashed).toBe(1);
    expect(s.score).toBeGreaterThanOrEqual(SCORE_CRACKED);
    expect(s.combo).toBe(1);
  });

  it('is absorbed by a shield like hard rock when not dashing', () => {
    const s = blankSim();
    s.powerups.shield = 10;
    s.grid.setRow(2, rowOf(B.CRACKED, lane(s)));
    const evs = runPast(s, 2);
    expect(s.player.alive).toBe(true);
    expect(s.powerups.shield).toBe(0);
    expect(has(evs, 'shieldBroken')).toBe(true);
  });

  it('a dash smash does not consume the shield', () => {
    const s = blankSim();
    s.powerups.shield = 10;
    s.grid.setRow(2, rowOf(B.CRACKED, lane(s)));
    step(s, { dash: true });
    runPast(s, 2);
    expect(s.powerups.shield).toBeGreaterThan(9);
  });
});

describe('dash rework', () => {
  it('does not protect against hard rock', () => {
    const s = blankSim();
    s.grid.setRow(2, rowOf(B.HARD, lane(s)));
    step(s, { dash: true });
    const evs = runPast(s, 2);
    expect(s.player.alive).toBe(false);
    expect(of(evs, 'died')[0].cause).toBe('rock');
  });
});

describe('drill', () => {
  it('is collected from its block with a 4s timer and expires with an event', () => {
    const s = blankSim();
    s.grid.setRow(1, rowOf(B.POWERUP_DRILL, lane(s)));
    const evs = runPast(s, 1);
    expect(of(evs, 'powerupCollected')[0]).toMatchObject({ powerup: 'drill', duration: DRILL_DURATION });
    expect(s.powerups.drill).toBeCloseTo(DRILL_DURATION, 1);
    const later: SimEvent[] = [];
    for (let i = 0; i < Math.ceil((DRILL_DURATION + 0.1) / FIXED_DT); i++) later.push(...step(s));
    expect(s.powerups.drill).toBe(0);
    expect(of(later, 'powerupExpired')).toContainEqual({ type: 'powerupExpired', powerup: 'drill' });
  });

  it('breaks hard and cracked rock without consuming the shield', () => {
    const s = blankSim();
    const l = lane(s);
    s.powerups.shield = 10;
    s.powerups.drill = 10;
    s.grid.setRow(2, rowOf(B.HARD, l));
    s.grid.setRow(4, rowOf(B.CRACKED, l));
    const evs = runPast(s, 4);
    expect(s.player.alive).toBe(true);
    expect(s.grid.get(l, 2)!.broken).toBe(true);
    expect(s.grid.get(l, 4)!.broken).toBe(true);
    expect(s.powerups.shield).toBeGreaterThan(5);
    expect(has(evs, 'shieldBroken')).toBe(false);
  });

  it('makes lava harmless and speeds the fall by x1.3', () => {
    const s = blankSim(), ref = blankSim();
    s.powerups.drill = 10;
    s.grid.setRow(2, rowOf(B.LAVA, lane(s)));
    step(s); step(ref);
    expect(s.player.speed / ref.player.speed).toBeCloseTo(1.3, 5);
    runPast(s, 2);
    expect(s.player.heat).toBe(0);
    expect(s.player.alive).toBe(true);
  });
});

describe('TNT', () => {
  it('is safe to dig and clears the 3x3 including hard, cracked and lava', () => {
    const s = blankSim();
    const l = lane(s);
    s.grid.setRow(5, rowOfMany({ [l]: B.TNT, [l - 1]: B.HARD, [l + 1]: B.CRACKED, [l - 3]: B.HARD }));
    s.grid.setRow(4, rowOfMany({ [l]: B.SOFT, [l - 1]: B.LAVA }));
    s.grid.setRow(6, rowOfMany({ [l + 1]: B.HARD, [l]: B.SOFT, [l + 2]: B.HARD }));
    const evs = runPast(s, 5);
    expect(s.player.alive).toBe(true);
    expect(of(evs, 'tntExploded')).toEqual([{ type: 'tntExploded', lane: l, row: 5 }]);
    for (const [ll, r] of [[l, 5], [l - 1, 5], [l + 1, 5], [l, 4], [l - 1, 4], [l + 1, 6], [l, 6]]) {
      expect(s.grid.get(ll, r)!.broken, `cell ${ll},${r}`).toBe(true);
    }
    // outside the blast stays intact
    expect(s.grid.get(l - 3, 5)!.broken).toBe(false);
    expect(s.grid.get(l + 2, 6)!.broken).toBe(false);
    expect(s.player.heat).toBe(0);
    expect(s.stats.tntExploded).toBe(1);
    expect(s.score).toBeGreaterThanOrEqual(SCORE_TNT);
  });

  it('collects gems and powerups in range (source tnt)', () => {
    const s = blankSim();
    const l = lane(s);
    s.grid.setRow(5, rowOfMany({ [l]: B.TNT, [l - 1]: B.GEM, [l + 1]: B.POWERUP_SHIELD }));
    s.grid.setRow(6, rowOfMany({ [l + 1]: B.GEM }));
    const evs = runPast(s, 5);
    expect(s.gems).toBe(2);
    expect(of(evs, 'gemCollected').every((e) => e.source === 'tnt')).toBe(true);
    expect(s.powerups.shield).toBeGreaterThan(0);
    expect(s.stats.powerupsCollected).toBe(1);
  });

  it('chain-explodes neighbouring TNT, reaching blocks beyond the first blast', () => {
    const s = blankSim();
    const l = lane(s);
    s.grid.setRow(5, rowOfMany({ [l]: B.TNT, [l + 1]: B.TNT }));
    s.grid.setRow(6, rowOfMany({ [l + 2]: B.TNT }));
    s.grid.setRow(7, rowOfMany({ [l + 3]: B.HARD, [l + 2]: B.SOFT }));
    const evs = runPast(s, 5);
    expect(of(evs, 'tntExploded')).toHaveLength(3);
    expect(s.grid.get(l + 3, 7)!.broken).toBe(true);
    expect(s.grid.get(l + 2, 7)!.broken).toBe(true);
    expect(s.stats.tntExploded).toBe(3);
    expect(s.combo).toBeGreaterThanOrEqual(3);
  });

  it('survives a long chain without recursion trouble', () => {
    const s = blankSim();
    for (let r = 5; r < 60; r++) s.grid.setRow(r, new Array<BlockType>(LANE_COUNT).fill(B.TNT));
    const evs = runPast(s, 5);
    expect(of(evs, 'tntExploded').length).toBe(7 * 55);
    expect(s.player.alive).toBe(true);
  });
});

describe('lava heat', () => {
  it('accumulates per touch, breaks the cell and emits lavaTouched', () => {
    const s = blankSim();
    s.grid.setRow(2, rowOf(B.LAVA, lane(s)));
    const evs = runPast(s, 2);
    expect(s.player.alive).toBe(true);
    expect(s.grid.get(lane(s), 2)!.broken).toBe(true);
    expect(of(evs, 'lavaTouched')[0].heat).toBeCloseTo(LAVA_HEAT_PER_TOUCH, 2);
    expect(s.player.heat).toBeGreaterThan(LAVA_HEAT_PER_TOUCH - 0.1);
  });

  it('decays at LAVA_HEAT_DECAY per second', () => {
    const s = blankSim();
    s.player.heat = 0.5;
    const steps = Math.round(1 / FIXED_DT);
    stepN(s, steps);
    expect(s.player.heat).toBeCloseTo(0.5 - LAVA_HEAT_DECAY, 2);
    stepN(s, steps * 5);
    expect(s.player.heat).toBe(0);
  });

  it('two quick touches are fatal (cause lava); spaced touches are survivable', () => {
    const quick = blankSim();
    quick.grid.setRow(2, rowOf(B.LAVA, lane(quick)));
    quick.grid.setRow(3, rowOf(B.LAVA, lane(quick)));
    const evs = runPast(quick, 3);
    expect(quick.player.alive).toBe(false);
    expect(of(evs, 'died')[0].cause).toBe('lava');

    const slow = blankSim();
    slow.grid.setRow(2, rowOf(B.LAVA, lane(slow)));
    slow.grid.setRow(30, rowOf(B.LAVA, lane(slow)));
    runPast(slow, 30);
    expect(slow.player.alive).toBe(true);
  });

  it('shield does not help against lava heat', () => {
    const s = blankSim();
    s.powerups.shield = 10;
    s.player.heat = 0.6;
    s.grid.setRow(2, rowOf(B.LAVA, lane(s)));
    runPast(s, 2);
    expect(s.player.alive).toBe(false);
  });

  it('dashing through lava breaks it with no heat', () => {
    const s = blankSim();
    s.grid.setRow(1, rowOf(B.LAVA, lane(s)));
    s.grid.setRow(2, rowOf(B.LAVA, lane(s)));
    step(s, { dash: true });
    const evs = runPast(s, 2);
    expect(s.player.dashActive).toBe(true);
    expect(s.player.alive).toBe(true);
    expect(s.player.heat).toBe(0);
    expect(has(evs, 'lavaTouched')).toBe(false);
    expect(s.grid.get(lane(s), 2)!.broken).toBe(true);
  });
});

describe('score and combo', () => {
  it('multiplier is 1 + 0.04 per combo, capped at x5 (combo 100)', () => {
    expect(comboMultiplier(0)).toBe(1);
    expect(comboMultiplier(5)).toBe(1.2);
    expect(comboMultiplier(25)).toBe(2);
    expect(comboMultiplier(40)).toBe(2.6);
    expect(comboMultiplier(99)).toBe(4.96);
    expect(comboMultiplier(100)).toBe(5);
    expect(comboMultiplier(400)).toBe(5);
  });

  it('depth gives +1 per row at x1', () => {
    const s = blankSim();
    runPast(s, 10);
    expect(s.score).toBe(s.depth);
    expect(s.depth).toBeGreaterThanOrEqual(10);
  });

  it('awards the documented points and emits scoreAwarded', () => {
    const s = blankSim();
    const l = lane(s);
    s.grid.setRow(3, rowOf(B.SOFT, l));
    const evs = runPast(s, 3);
    expect(of(evs, 'scoreAwarded')).toContainEqual({ type: 'scoreAwarded', points: SCORE_SOFT, reason: 'soft', lane: l, row: 3 });
    expect(s.combo).toBe(0);

    const g = blankSim();
    g.grid.setRow(3, rowOf(B.GEM, l));
    const gev = runPast(g, 3);
    expect(of(gev, 'scoreAwarded')).toContainEqual({ type: 'scoreAwarded', points: SCORE_GEM, reason: 'gem', lane: l, row: 3 });
    expect(of(gev, 'comboChanged')).toEqual([{ type: 'comboChanged', combo: 1, multiplier: 1.04 }]);

    const p = blankSim();
    p.grid.setRow(3, rowOf(B.POWERUP_MAGNET, l));
    const pev = runPast(p, 3);
    expect(of(pev, 'scoreAwarded')).toContainEqual({ type: 'scoreAwarded', points: SCORE_POWERUP, reason: 'powerup', lane: l, row: 3 });
    expect(p.combo).toBe(0);
  });

  it('scales awards by the current multiplier (rounded)', () => {
    const s = blankSim();
    s.combo = 25; // x2
    s.comboTimer = 100;
    s.grid.setRow(3, rowOf(B.SOFT, lane(s)));
    s.grid.setRow(4, rowOf(B.GEM, lane(s)));
    const evs = runPast(s, 4);
    const pts = of(evs, 'scoreAwarded').map((e) => [e.reason, e.points]);
    expect(pts).toContainEqual(['soft', SCORE_SOFT * 2]);
    // gem collected as a nearby gem (row 3 -> row 4) while still at x2, or via dig; either way x2 then x2.04
    const gem = of(evs, 'scoreAwarded').find((e) => e.reason === 'gem')!;
    expect(gem.points).toBe(Math.round(SCORE_GEM * 2));
    expect(s.combo).toBe(26);
  });

  it('gems, cracked smashes, TNT and near misses all feed the same combo', () => {
    const s = blankSim();
    const l = lane(s);
    s.grid.setRow(2, rowOf(B.GEM, l));
    s.grid.setRow(4, rowOf(B.TNT, l));
    runPast(s, 4);
    expect(s.combo).toBeGreaterThanOrEqual(2);
    expect(s.bestCombo).toBe(s.combo);
    expect(s.comboTimer).toBeCloseTo(COMBO_WINDOW, 1);
  });

  it('combo resets after COMBO_WINDOW without a new action and emits comboEnded', () => {
    const s = blankSim();
    s.grid.setRow(1, rowOf(B.GEM, lane(s)));
    runPast(s, 1);
    expect(s.combo).toBe(1);
    const left = s.comboTimer;
    const all: SimEvent[] = [];
    for (let i = 0; i < Math.floor((left - 0.1) / FIXED_DT); i++) all.push(...step(s));
    expect(s.combo).toBe(1);
    for (let i = 0; i < Math.ceil(0.3 / FIXED_DT); i++) all.push(...step(s));
    expect(s.combo).toBe(0);
    expect(s.bestCombo).toBe(1);
    expect(of(all, 'comboEnded')).toEqual([{ type: 'comboEnded', best: 1 }]);
    expect(of(all, 'comboChanged').pop()).toEqual({ type: 'comboChanged', combo: 0, multiplier: 1 });
  });

  it('a fresh action refreshes the window', () => {
    const s = blankSim();
    s.combo = 3;
    s.comboTimer = 0.5;
    s.grid.setRow(1, rowOf(B.GEM, lane(s)));
    runPast(s, 1);
    expect(s.comboTimer).toBeGreaterThan(COMBO_WINDOW - 0.6);
  });

  it('stats track the run', () => {
    const s = blankSim();
    const l = lane(s);
    s.grid.setRow(2, rowOf(B.SOFT, l));
    s.grid.setRow(3, rowOf(B.GEM, l));
    runPast(s, 5);
    expect(s.stats).toMatchObject({ blocksBroken: 2, gemsCollected: 1, nearMisses: 0, crackedSmashed: 0, tntExploded: 0 });
    expect(s.stats.maxSpeed).toBeGreaterThan(0);
  });

  it('resetSim clears score, combo, stats, heat and drill', () => {
    const s = blankSim();
    s.grid.setRow(2, rowOf(B.GEM, lane(s)));
    runPast(s, 3);
    s.player.heat = 0.5;
    s.powerups.drill = 2;
    resetSim(1, s, { pregenerate: false });
    expect(s).toMatchObject({ score: 0, combo: 0, comboTimer: 0, bestCombo: 0 });
    expect(s.stats).toEqual({
      blocksBroken: 0, gemsCollected: 0, nearMisses: 0, crackedSmashed: 0, tntExploded: 0, powerupsCollected: 0, maxSpeed: 0,
      dashesUsed: 0, lavaTouches: 0, lavaSurvived: 0, timeAlive: 0, noDashDepth: 0, revivesUsed: 0,
    });
    expect(s.player.heat).toBe(0);
    expect(s.powerups.drill).toBe(0);
  });
});

describe('near miss', () => {
  it('awards a near miss for a late dodge past adjacent rock, once per row', () => {
    const s = blankSim();
    const l = lane(s);
    s.grid.setRow(1, rowOf(B.HARD, l));
    step(s, { moveRight: true }); // dodge right: now lane l+1, rock at l (adjacent)
    const evs = runPast(s, 2);
    expect(s.player.alive).toBe(true);
    const nm = of(evs, 'nearMiss');
    expect(nm.filter((e) => e.row === 1)).toHaveLength(1);
    expect(s.stats.nearMisses).toBe(nm.length);
    expect(of(evs, 'scoreAwarded')).toContainEqual({ type: 'scoreAwarded', points: SCORE_NEAR_MISS, reason: 'nearMiss', lane: l + 1, row: 1 });
    expect(s.combo).toBeGreaterThanOrEqual(1);
  });

  it('adds +1 combo but only tops the combo timer up to COMBO_NEAR_MISS_TOPUP', () => {
    // Fresh combo: a near miss alone starts it with only the top-up window.
    const s = blankSim();
    const l = lane(s);
    s.grid.setRow(1, rowOf(B.HARD, l));
    step(s, { moveRight: true });
    const evs = runPast(s, 1);
    expect(of(evs, 'nearMiss')).toHaveLength(1);
    expect(s.combo).toBe(1);
    expect(s.comboTimer).toBeLessThanOrEqual(COMBO_NEAR_MISS_TOPUP);
    expect(s.comboTimer).toBeGreaterThan(COMBO_NEAR_MISS_TOPUP - 0.1);

    // Timer above the top-up: unchanged (not refreshed to the full window).
    const t = blankSim();
    t.combo = 4;
    t.comboTimer = 1.8;
    t.grid.setRow(1, rowOf(B.HARD, lane(t)));
    step(t, { moveLeft: true });
    const before = t.comboTimer;
    const tev = runPast(t, 1);
    expect(of(tev, 'nearMiss')).toHaveLength(1);
    expect(t.combo).toBe(5);
    expect(t.comboTimer).toBeLessThan(before);
    expect(t.comboTimer).toBeGreaterThan(COMBO_NEAR_MISS_TOPUP);

    // Timer below the top-up: raised to it, not to COMBO_WINDOW.
    const u = blankSim();
    u.combo = 4;
    u.comboTimer = 0.6;
    u.grid.setRow(1, rowOf(B.HARD, lane(u)));
    step(u, { moveLeft: true });
    runPast(u, 1);
    expect(u.combo).toBe(5);
    expect(u.comboTimer).toBeGreaterThan(COMBO_NEAR_MISS_TOPUP - 0.1);
    expect(u.comboTimer).toBeLessThanOrEqual(COMBO_NEAR_MISS_TOPUP);
    expect(COMBO_NEAR_MISS_TOPUP).toBeLessThan(COMBO_WINDOW);
  });

  it('cracked rock next to the lane also counts', () => {
    const s = blankSim();
    const l = lane(s);
    s.grid.setRow(1, rowOf(B.CRACKED, l));
    step(s, { moveLeft: true });
    runPast(s, 2);
    expect(s.stats.nearMisses).toBe(1);
  });

  it('does not count when merely cruising beside rock (no recent lane change)', () => {
    const s = blankSim();
    const l = lane(s);
    s.grid.setRow(2, rowOf(B.HARD, l + 1));
    s.grid.setRow(3, rowOf(B.HARD, l - 1));
    runPast(s, 4);
    expect(s.stats.nearMisses).toBe(0);
  });

  it('does not count once the lane change is older than NEAR_MISS_WINDOW', () => {
    const s = blankSim();
    const l = lane(s);
    step(s, { moveRight: true });
    stepN(s, Math.ceil((NEAR_MISS_WINDOW + 0.1) / FIXED_DT));
    const row = s.player.lastCheckedRow + 3;
    s.grid.setRow(row, rowOf(B.HARD, l));
    runPast(s, row + 1);
    expect(s.stats.nearMisses).toBe(0);
  });

  it('a wall bump (no lane change) does not refresh the window', () => {
    const s = blankSim();
    for (let i = 0; i < LANE_COUNT; i++) step(s, { moveLeft: true });
    stepN(s, Math.ceil((NEAR_MISS_WINDOW + 0.1) / FIXED_DT));
    step(s, { moveLeft: true }); // blocked by the wall
    const row = s.player.lastCheckedRow + 2;
    s.grid.setRow(row, rowOf(B.HARD, 1));
    runPast(s, row + 1);
    expect(s.stats.nearMisses).toBe(0);
  });

  it('does not count when the dodge itself lands on a lethal block', () => {
    const s = blankSim();
    const l = lane(s);
    s.grid.setRow(1, rowOfMany({ [l]: B.HARD, [l + 1]: B.HARD }));
    step(s, { moveRight: true });
    runPast(s, 2);
    expect(s.player.alive).toBe(false);
    expect(s.stats.nearMisses).toBe(0);
  });
});

describe('event warnings', () => {
  it('announces an event EVENT_WARNING_TIME before it starts, and the generator only sees it once active', () => {
    const s = blankSim(5);
    s.worldEvent.nextEventIn = 0.05;
    let warnTick = -1, startTick = -1;
    let warning: SimEvent | undefined;
    for (let i = 0; i < 120 * 5 && startTick < 0; i++) {
      step(s);
      const w = of(s.events, 'eventWarning')[0];
      if (w) {
        warnTick = s.tick;
        warning = w;
        expect(s.worldEvent.pending).toBe(w.event);
        expect(s.worldEvent.active).toBe(GameEvent.NONE);
      }
      if (warnTick >= 0 && startTick < 0 && s.worldEvent.pending !== GameEvent.NONE) {
        expect(s.worldEvent.active).toBe(GameEvent.NONE);
        expect(s.worldEvent.warningLeft).toBeGreaterThan(0);
      }
      if (has(s.events, 'eventStarted')) startTick = s.tick;
    }
    expect(warning).toMatchObject({ type: 'eventWarning', startsIn: EVENT_WARNING_TIME });
    expect(startTick).toBeGreaterThan(warnTick);
    expect((startTick - warnTick) * FIXED_DT).toBeGreaterThanOrEqual(EVENT_WARNING_TIME - FIXED_DT);
    expect((startTick - warnTick) * FIXED_DT).toBeLessThan(EVENT_WARNING_TIME + 2 * FIXED_DT);
    expect(s.worldEvent.pending).toBe(GameEvent.NONE);
    expect(s.worldEvent.active).toBe((warning as { event: GameEvent }).event);
  });

  it('only one warning/event at a time; warning, start, end strictly in order', () => {
    const s = blankSim(8);
    s.worldEvent.nextEventIn = 0.1;
    const order: string[] = [];
    for (let i = 0; i < 120 * 50; i++) {
      step(s);
      for (const e of s.events) if (e.type === 'eventWarning' || e.type === 'eventStarted' || e.type === 'eventEnded') order.push(e.type);
    }
    expect(order.length).toBeGreaterThanOrEqual(3);
    order.forEach((t, i) => expect(t).toBe(['eventWarning', 'eventStarted', 'eventEnded'][i % 3]));
  });
});

describe('phase 2 determinism', () => {
  it('a hand-built mixed shaft plays out identically twice', () => {
    const play = () => {
      const s = blankSim(3);
      for (let r = 2; r < 80; r += 2) {
        const types = [B.SOFT, B.CRACKED, B.TNT, B.LAVA, B.GEM, B.HARD, B.POWERUP_DRILL];
        s.grid.setRow(r, rowOfMany({ [(r * 3) % LANE_COUNT]: types[(r / 2) % types.length], [(r * 5 + 1) % LANE_COUNT]: B.GEM }));
      }
      const rng = new Rng(5);
      const log: string[] = [];
      for (let i = 0; i < 3000; i++) {
        stepSim(FIXED_DT, { moveLeft: rng.chance(0.03), moveRight: rng.chance(0.03), dash: rng.chance(0.02) }, s);
        if (s.events.length) log.push(JSON.stringify(s.events));
      }
      return { log, score: s.score, stats: { ...s.stats }, combo: s.combo, tick: s.tick };
    };
    const a = play();
    expect(a.log.length).toBeGreaterThan(0);
    expect(a).toEqual(play());
  });
});
