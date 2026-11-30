import { describe, it, expect } from 'vitest';
import {
  createSim, resetSim, stepSim, FIXED_DT, getCurrentRow,
  type SimState, type SimInput, type SimEvent,
} from '../simulation';
import { Rng } from '../rng';
import {
  BlockType, LANE_COUNT, DASH_COOLDOWN, DASH_DURATION, DEATH_DURATION,
  SHIELD_DURATION, MAGNET_DURATION, SPEED_BURST_DURATION, INITIAL_EMPTY_ROWS,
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
    return { log, grid, player: { ...s.player }, powerups: { ...s.powerups }, gems: s.gems, depth: s.depth, tick: s.tick, ev: { ...s.worldEvent } };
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
