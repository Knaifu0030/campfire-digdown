/**
 * DIG DOWN game rules. Pure TypeScript: no React, three.js, zustand, DOM or audio.
 *
 * Usage:
 *   resetSim(seed);                       // reset the shared `sim` singleton
 *   stepSim(FIXED_DT, input);             // advance one fixed step
 *   for (const e of sim.events) ...       // events emitted during that step
 *
 * `createSim(seed)` builds an independent state object; every function takes
 * an optional state argument (defaults to the `sim` singleton) so tests can
 * run several sims side by side.
 */
import {
  LANE_COUNT,
  BASE_SPEED,
  MAX_SPEED,
  SPEED_INCREASE_RATE,
  DASH_SPEED_MULT,
  DASH_DURATION,
  DASH_COOLDOWN,
  ROW_SPACING,
  GENERATE_AHEAD,
  REMOVE_BEHIND,
  SPRING_STIFFNESS,
  SPRING_DAMPING,
  SPRING_SNAP_THRESHOLD,
  SPRING_SNAP_VELOCITY,
  SHIELD_DURATION,
  MAGNET_DURATION,
  SPEED_BURST_DURATION,
  SPEED_BURST_MULT,
  MAGNET_RANGE,
  GAP_BOOST_PER_ROW,
  GAP_BOOST_MAX,
  GAP_BOOST_DECAY,
  DEATH_DURATION,
  EVENT_INTERVAL_MIN,
  EVENT_INTERVAL_JITTER,
  EVENT_DURATIONS,
  RANDOM_EVENTS,
  BlockType,
  GameEvent,
  getLaneX,
} from '../constants';
import { BlockGrid } from './grid';
import { Rng, deriveSeed, seedFromString } from './rng';
import { generateRow } from './worldGen';
import type { SimEvent, PowerupKind, GemSource } from './events';

export type { SimEvent, SimEventType, SimEventOf, SimEventListener, PowerupKind, GemSource } from './events';

/** Fixed simulation timestep (seconds). */
export const FIXED_DT = 1 / 120;

/** Per-step player intent. Each flag is an edge (a press), not a held state. */
export interface SimInput {
  moveLeft: boolean;
  moveRight: boolean;
  dash: boolean;
}

export interface SimPlayer {
  lane: number;
  /** Vertical world position (negative = deeper). */
  y: number;
  /** Horizontal world position, springs toward the lane centre. */
  visualX: number;
  xVelocity: number;
  /** Current downward speed (units/s), after all multipliers. */
  speed: number;
  gapSpeedBoost: number;
  dashActive: boolean;
  dashTimer: number;
  dashCooldown: number;
  /** Last row whose cell in the player's lane has been resolved. */
  lastCheckedRow: number;
  alive: boolean;
}

/** Remaining seconds per powerup; > 0 means active. */
export interface SimPowerups {
  shield: number;
  magnet: number;
  speedBurst: number;
}

export interface SimWorldEvent {
  active: GameEvent;
  timeLeft: number;
  /** Countdown until the scheduler may start the next event. */
  nextEventIn: number;
}

export interface SimState {
  seed: number;
  tick: number;
  time: number;
  player: SimPlayer;
  powerups: SimPowerups;
  worldEvent: SimWorldEvent;
  gems: number;
  /** Depth in rows (the score). Frozen once the player dies. */
  depth: number;
  /** Seconds since death (0 while alive). */
  deathTimer: number;
  /** True once the death sequence has finished. stepSim is a no-op afterwards. */
  gameOver: boolean;
  grid: BlockGrid;
  generatedUpToRow: number;
  /** Events emitted by the most recent step (cleared at the start of each step). */
  events: SimEvent[];
  /** Independent RNG streams so adding randomness in one system doesn't reshuffle another. */
  rng: { world: Rng; events: Rng };
}

export interface SimOptions {
  /** Pre-generate the rows ahead of the start position (default true). */
  pregenerate?: boolean;
}

function normaliseSeed(seed: number | string): number {
  return typeof seed === 'string' ? seedFromString(seed) : seed >>> 0;
}

export function createSim(seed: number | string, options?: SimOptions): SimState {
  const s = normaliseSeed(seed);
  const state: SimState = {
    seed: s,
    tick: 0,
    time: 0,
    player: {
      lane: 0, y: 0, visualX: 0, xVelocity: 0, speed: BASE_SPEED, gapSpeedBoost: 0,
      dashActive: false, dashTimer: 0, dashCooldown: 0, lastCheckedRow: -1, alive: true,
    },
    powerups: { shield: 0, magnet: 0, speedBurst: 0 },
    worldEvent: { active: GameEvent.NONE, timeLeft: 0, nextEventIn: 0 },
    gems: 0,
    depth: 0,
    deathTimer: 0,
    gameOver: false,
    grid: new BlockGrid(),
    generatedUpToRow: -1,
    events: [],
    rng: { world: new Rng(deriveSeed(s, 'world')), events: new Rng(deriveSeed(s, 'events')) },
  };
  resetSim(s, state, options);
  return state;
}

/** The live simulation used by the game. */
export const sim: SimState = createSim(0);

/** Reset `state` (default: the `sim` singleton) in place to the start of a run with `seed`. */
export function resetSim(seed: number | string, state: SimState = sim, options?: SimOptions): void {
  const s = normaliseSeed(seed);
  state.seed = s;
  state.tick = 0;
  state.time = 0;
  state.rng.world = new Rng(deriveSeed(s, 'world'));
  state.rng.events = new Rng(deriveSeed(s, 'events'));

  const p = state.player;
  p.lane = Math.floor(LANE_COUNT / 2);
  p.y = 0;
  p.visualX = getLaneX(p.lane);
  p.xVelocity = 0;
  p.speed = BASE_SPEED;
  p.gapSpeedBoost = 0;
  p.dashActive = false;
  p.dashTimer = 0;
  p.dashCooldown = 0;
  p.lastCheckedRow = -1;
  p.alive = true;

  state.powerups.shield = 0;
  state.powerups.magnet = 0;
  state.powerups.speedBurst = 0;

  state.worldEvent.active = GameEvent.NONE;
  state.worldEvent.timeLeft = 0;
  state.worldEvent.nextEventIn = EVENT_INTERVAL_MIN + state.rng.events.next() * EVENT_INTERVAL_JITTER;

  state.gems = 0;
  state.depth = 0;
  state.deathTimer = 0;
  state.gameOver = false;
  state.grid.clear();
  state.generatedUpToRow = -1;
  state.events.length = 0;

  if (options?.pregenerate !== false) generateAhead(state, 0);
}

export function getCurrentRow(state: SimState = sim): number {
  return Math.floor(-state.player.y / ROW_SPACING);
}

function emit(state: SimState, e: SimEvent): void {
  state.events.push(e);
}

// ---------------------------------------------------------------------------
// Step
// ---------------------------------------------------------------------------

/** Advance the simulation by `dt` seconds. Callers should use FIXED_DT. */
export function stepSim(dt: number, input: SimInput, state: SimState = sim): void {
  state.events.length = 0;
  if (state.gameOver) return;
  state.tick++;
  state.time += dt;

  if (!state.player.alive) {
    stepDeath(state, dt);
    return;
  }

  if (!stepPlayer(state, dt, input)) return; // died this step
  stepWorld(state, dt);
}

function stepDeath(state: SimState, dt: number): void {
  const p = state.player;
  state.deathTimer += dt;
  if (state.deathTimer < DEATH_DURATION) {
    // Slow-motion slide during the death animation.
    p.y -= p.speed * dt * 0.15 * 0.3;
  } else {
    state.gameOver = true;
    emit(state, { type: 'gameOver', depth: state.depth, gems: state.gems });
  }
}

function computeSpeed(state: SimState): number {
  const p = state.player;
  const ev = state.worldEvent.active;
  let speed = BASE_SPEED + (-p.y / 100) * SPEED_INCREASE_RATE;
  speed = Math.min(speed, MAX_SPEED);
  if (state.powerups.speedBurst > 0 || ev === GameEvent.SPEED_TUNNEL) speed *= SPEED_BURST_MULT;
  if (ev === GameEvent.LOW_GRAVITY) speed *= 0.5;
  if (p.dashActive) speed *= DASH_SPEED_MULT;
  speed *= 1 + p.gapSpeedBoost;
  return speed;
}

/** Returns false if the player died during this step. */
function stepPlayer(state: SimState, dt: number, input: SimInput): boolean {
  const p = state.player;

  // --- input
  if (input.moveLeft) {
    const from = p.lane;
    p.lane = Math.max(0, p.lane - 1);
    emit(state, { type: 'moved', dir: -1, fromLane: from, lane: p.lane });
  }
  if (input.moveRight) {
    const from = p.lane;
    p.lane = Math.min(LANE_COUNT - 1, p.lane + 1);
    emit(state, { type: 'moved', dir: 1, fromLane: from, lane: p.lane });
  }
  if (input.dash && p.dashCooldown <= 0) {
    p.dashActive = true;
    p.dashTimer = DASH_DURATION;
    p.dashCooldown = DASH_COOLDOWN;
    emit(state, { type: 'dashStarted' });
  }

  // --- dash timers
  if (p.dashActive) {
    p.dashTimer -= dt;
    if (p.dashTimer <= 0) {
      p.dashActive = false;
      emit(state, { type: 'dashEnded' });
    }
  }
  p.dashCooldown = Math.max(0, p.dashCooldown - dt);

  // --- vertical movement
  p.gapSpeedBoost = Math.max(0, p.gapSpeedBoost - dt * GAP_BOOST_DECAY);
  p.speed = computeSpeed(state);
  p.y -= p.speed * dt;

  // --- lane spring
  const targetX = getLaneX(p.lane);
  const dx = targetX - p.visualX;
  p.xVelocity += (dx * SPRING_STIFFNESS - p.xVelocity * SPRING_DAMPING) * dt;
  p.visualX += p.xVelocity * dt;
  if (Math.abs(dx) < SPRING_SNAP_THRESHOLD && Math.abs(p.xVelocity) < SPRING_SNAP_VELOCITY) {
    p.visualX = targetX;
    p.xVelocity = 0;
  }

  // --- resolve every row crossed this step
  const currentRow = getCurrentRow(state);
  while (p.lastCheckedRow < currentRow) {
    p.lastCheckedRow++;
    if (!resolveCell(state, p.lane, p.lastCheckedRow)) return false;
  }

  // --- gems in adjacent rows of own lane
  for (let r = currentRow - 1; r <= currentRow + 1; r++) {
    collectGemAt(state, p.lane, r, 'nearby');
  }

  // --- magnet
  if (state.powerups.magnet > 0) {
    for (let r = currentRow - 2; r <= currentRow + MAGNET_RANGE; r++) {
      for (let l = 0; l < LANE_COUNT; l++) {
        if (Math.abs(l - p.lane) + Math.abs(r - currentRow) <= MAGNET_RANGE) {
          collectGemAt(state, l, r, 'magnet');
        }
      }
    }
  }

  state.depth = currentRow;
  return true;
}

function collectGemAt(state: SimState, lane: number, row: number, source: GemSource): void {
  const cell = state.grid.get(lane, row);
  if (!cell || cell.broken || cell.type !== BlockType.GEM) return;
  cell.broken = true;
  state.gems++;
  emit(state, { type: 'blockBroken', lane, row, blockType: BlockType.GEM });
  emit(state, { type: 'gemCollected', lane, row, source, total: state.gems });
}

function collectPowerup(state: SimState, lane: number, row: number, kind: PowerupKind, duration: number): void {
  state.powerups[kind] = duration;
  emit(state, { type: 'powerupCollected', lane, row, powerup: kind, duration });
}

/** Apply the effect of the player entering (lane,row). Returns false on death. */
function resolveCell(state: SimState, lane: number, row: number): boolean {
  const p = state.player;
  const cell = state.grid.get(lane, row);
  if (!cell || cell.broken) {
    p.gapSpeedBoost = Math.min(GAP_BOOST_MAX, p.gapSpeedBoost + GAP_BOOST_PER_ROW);
    emit(state, { type: 'gapPassed', lane, row, boost: p.gapSpeedBoost });
    return true;
  }

  switch (cell.type) {
    case BlockType.SOFT:
      cell.broken = true;
      emit(state, { type: 'blockBroken', lane, row, blockType: BlockType.SOFT });
      return true;

    case BlockType.HARD:
      if (state.powerups.shield > 0) {
        state.powerups.shield = 0;
        cell.broken = true;
        emit(state, { type: 'blockBroken', lane, row, blockType: BlockType.HARD });
        emit(state, { type: 'shieldBroken', lane, row });
        return true;
      }
      p.alive = false;
      state.deathTimer = 0;
      emit(state, { type: 'died', lane, row, x: p.visualX, y: p.y });
      return false;

    case BlockType.GEM:
      collectGemAt(state, lane, row, 'dig');
      return true;

    case BlockType.POWERUP_SHIELD:
      cell.broken = true;
      emit(state, { type: 'blockBroken', lane, row, blockType: cell.type });
      collectPowerup(state, lane, row, 'shield', SHIELD_DURATION);
      return true;

    case BlockType.POWERUP_MAGNET:
      cell.broken = true;
      emit(state, { type: 'blockBroken', lane, row, blockType: cell.type });
      collectPowerup(state, lane, row, 'magnet', MAGNET_DURATION);
      return true;

    case BlockType.POWERUP_SPEED:
      cell.broken = true;
      emit(state, { type: 'blockBroken', lane, row, blockType: cell.type });
      collectPowerup(state, lane, row, 'speedBurst', SPEED_BURST_DURATION);
      return true;

    default:
      return true;
  }
}

function generateAhead(state: SimState, currentRow: number): void {
  const target = currentRow + GENERATE_AHEAD;
  while (state.generatedUpToRow < target) {
    state.generatedUpToRow++;
    generateRow(state.grid, state.generatedUpToRow, state.worldEvent.active, state.rng.world);
  }
}

function tickPowerup(state: SimState, kind: PowerupKind, dt: number): void {
  const t = state.powerups[kind];
  if (t <= 0) return;
  const next = t - dt;
  if (next <= 0) {
    state.powerups[kind] = 0;
    emit(state, { type: 'powerupExpired', powerup: kind });
  } else {
    state.powerups[kind] = next;
  }
}

function stepWorld(state: SimState, dt: number): void {
  const currentRow = getCurrentRow(state);

  generateAhead(state, currentRow);
  state.grid.removeRowsBelow(currentRow - REMOVE_BEHIND);

  // --- random world events
  const we = state.worldEvent;
  we.nextEventIn -= dt;
  if (we.nextEventIn <= 0 && we.active === GameEvent.NONE) {
    const picked = state.rng.events.pick(RANDOM_EVENTS);
    we.active = picked;
    we.timeLeft = EVENT_DURATIONS[picked as Exclude<GameEvent, GameEvent.NONE>] ?? 4;
    emit(state, { type: 'eventStarted', event: picked, duration: we.timeLeft });
  }
  if (we.active !== GameEvent.NONE) {
    we.timeLeft -= dt;
    if (we.timeLeft <= 0) {
      const ended = we.active;
      we.active = GameEvent.NONE;
      we.timeLeft = 0;
      we.nextEventIn = EVENT_INTERVAL_MIN + state.rng.events.next() * EVENT_INTERVAL_JITTER;
      emit(state, { type: 'eventEnded', event: ended });
    }
  }

  // --- powerup timers (independent)
  tickPowerup(state, 'shield', dt);
  tickPowerup(state, 'magnet', dt);
  tickPowerup(state, 'speedBurst', dt);
}
