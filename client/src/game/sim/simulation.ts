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
 *
 * Run modifiers (meta-progression upgrades) are passed at reset:
 *   resetSim(seed, sim, { modifiers });   // or createSim(seed, { modifiers })
 * They are copied to `state.modifiers` (identity when omitted, which is
 * bit-identical to the unmodified game). The sim applies: powerup duration
 * bonuses, dash cooldown reduction, combo window bonus, a head-start shield
 * (HEAD_START_SHIELD_DURATION, not the pickup duration) and revives. `powerupWeightMult` is pushed into the world generator
 * (WorldGenerator.powerupMult) before every generation pass;
 * `gemValueMult` is applied by the meta layer when banking.
 *
 * Revive rule: on a lethal contact (rock, cracked rock, or lava heat reaching
 * 1) while `state.revivesLeft > 0`, the player does not die. One revive is
 * consumed; every SOFT/HARD/CRACKED/LAVA/TNT block in the player's lane +-1
 * from the lethal row through the next REVIVE_CLEAR_ROWS rows is removed
 * (no points, no stats, gems and powerups are left in place, TNT does not
 * detonate); the player gets REVIVE_INVULN seconds of invulnerability
 * (`player.invulnTimer`: HARD/CRACKED break on contact, lava adds no heat);
 * heat resets to 0; a `revived` event is emitted.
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
  SPEED_TUNNEL_MULT,
  HEAD_START_SHIELD_DURATION,
  MAGNET_RANGE,
  GAP_BOOST_PER_ROW,
  GAP_BOOST_MAX,
  GAP_BOOST_DECAY,
  DEATH_DURATION,
  EVENT_INTERVAL_MIN,
  EVENT_INTERVAL_JITTER,
  EVENT_DURATIONS,
  RANDOM_EVENTS,
  LAVA_HEAT_PER_TOUCH,
  LAVA_HEAT_DECAY,
  DRILL_DURATION,
  DRILL_SPEED_MULT,
  TNT_RADIUS,
  COMBO_WINDOW,
  COMBO_MULT_STEP,
  COMBO_MAX_STACK,
  COMBO_NEAR_MISS_TOPUP,
  NEAR_MISS_WINDOW,
  EVENT_WARNING_TIME,
  SCORE_DEPTH_ROW,
  SCORE_SOFT,
  SCORE_GEM,
  SCORE_CRACKED,
  SCORE_TNT,
  SCORE_POWERUP,
  SCORE_NEAR_MISS,
  BlockType,
  GameEvent,
  getLaneX,
} from '../constants';
import { BlockGrid, type BlockCell } from './grid';
import { Rng, deriveSeed, seedFromString } from './rng';
import { generateRow, generatorFor } from './worldGen';
import type { SimEvent, PowerupKind, GemSource, ScoreReason, DeathCause } from './events';
import { IDENTITY_MODIFIERS, type RunModifiers } from './modifiers';

export { IDENTITY_MODIFIERS, makeModifiers, type RunModifiers } from './modifiers';

export type {
  SimEvent, SimEventType, SimEventOf, SimEventListener, PowerupKind, GemSource, ScoreReason, DeathCause,
} from './events';

/** Fixed simulation timestep (seconds). */
export const FIXED_DT = 1 / 120;

/** Rows below the lethal row that a revive clears (lane +-1). */
export const REVIVE_CLEAR_ROWS = 4;
/** Seconds of invulnerability after a revive. */
export const REVIVE_INVULN = 2.0;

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
  /** Lava heat 0..1; reaching 1 is fatal. */
  heat: number;
  /** sim.time of the most recent lane change that actually moved the player. */
  laneChangedAt: number;
  /** Seconds of invulnerability left (after a revive). HARD/CRACKED break on contact, lava adds no heat. */
  invulnTimer: number;
}

/** Remaining seconds per powerup; > 0 means active. */
export interface SimPowerups {
  shield: number;
  magnet: number;
  speedBurst: number;
  drill: number;
}

export interface SimWorldEvent {
  active: GameEvent;
  timeLeft: number;
  /** Event announced but not started yet (GameEvent.NONE when no warning is running). */
  pending: GameEvent;
  /** Seconds until the pending event starts. */
  warningLeft: number;
  /** Countdown until the scheduler may start the next event. */
  nextEventIn: number;
}

export interface SimStats {
  blocksBroken: number;
  gemsCollected: number;
  nearMisses: number;
  crackedSmashed: number;
  tntExploded: number;
  powerupsCollected: number;
  maxSpeed: number;
  /** Dashes started. */
  dashesUsed: number;
  /** Lava contacts that added heat (including a fatal one). */
  lavaTouches: number;
  /** Lava contacts that added heat and were survived. */
  lavaSurvived: number;
  /** Seconds the player has been alive this run. */
  timeAlive: number;
  /** Deepest row reached before the first dash (the whole run's depth if never dashed). */
  noDashDepth: number;
  /** Revives consumed. */
  revivesUsed: number;
}

export interface SimState {
  seed: number;
  tick: number;
  time: number;
  player: SimPlayer;
  powerups: SimPowerups;
  worldEvent: SimWorldEvent;
  gems: number;
  /** Points (depth rows, blocks, gems... all times the combo multiplier). */
  score: number;
  /** Current combo count and seconds left before it resets. */
  combo: number;
  comboTimer: number;
  bestCombo: number;
  stats: SimStats;
  /** Fractional depth points carried between rows (internal). */
  depthCarry: number;
  /** Depth in rows. Frozen once the player dies. */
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
  /** Run modifiers in effect (copied at reset; identity by default). The level generator may read `powerupWeightMult`. */
  modifiers: RunModifiers;
  /** Automatic revives remaining this run. */
  revivesLeft: number;
}

export interface SimOptions {
  /** Pre-generate the rows ahead of the start position (default true). */
  pregenerate?: boolean;
  /** Run modifiers (default: IDENTITY_MODIFIERS). Copied, so later mutation of the argument has no effect. */
  modifiers?: Readonly<RunModifiers>;
}

const NEVER = -1e9;

function newStats(): SimStats {
  return {
    blocksBroken: 0, gemsCollected: 0, nearMisses: 0, crackedSmashed: 0, tntExploded: 0, powerupsCollected: 0, maxSpeed: 0,
    dashesUsed: 0, lavaTouches: 0, lavaSurvived: 0, timeAlive: 0, noDashDepth: 0, revivesUsed: 0,
  };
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
      dashActive: false, dashTimer: 0, dashCooldown: 0, lastCheckedRow: -1, alive: true, heat: 0, laneChangedAt: NEVER,
      invulnTimer: 0,
    },
    powerups: { shield: 0, magnet: 0, speedBurst: 0, drill: 0 },
    worldEvent: { active: GameEvent.NONE, timeLeft: 0, pending: GameEvent.NONE, warningLeft: 0, nextEventIn: 0 },
    gems: 0,
    score: 0,
    combo: 0,
    comboTimer: 0,
    bestCombo: 0,
    stats: newStats(),
    depthCarry: 0,
    depth: 0,
    deathTimer: 0,
    gameOver: false,
    grid: new BlockGrid(),
    generatedUpToRow: -1,
    events: [],
    rng: { world: new Rng(deriveSeed(s, 'world')), events: new Rng(deriveSeed(s, 'events')) },
    modifiers: { ...IDENTITY_MODIFIERS },
    revivesLeft: 0,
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
  p.heat = 0;
  p.laneChangedAt = NEVER;
  p.invulnTimer = 0;

  state.modifiers = { ...IDENTITY_MODIFIERS, ...options?.modifiers };
  state.revivesLeft = Math.max(0, Math.floor(state.modifiers.revives));

  state.powerups.shield = 0;
  state.powerups.magnet = 0;
  state.powerups.speedBurst = 0;
  state.powerups.drill = 0;

  state.worldEvent.active = GameEvent.NONE;
  state.worldEvent.timeLeft = 0;
  state.worldEvent.pending = GameEvent.NONE;
  state.worldEvent.warningLeft = 0;
  state.worldEvent.nextEventIn = EVENT_INTERVAL_MIN + state.rng.events.next() * EVENT_INTERVAL_JITTER;

  state.gems = 0;
  state.score = 0;
  state.combo = 0;
  state.comboTimer = 0;
  state.bestCombo = 0;
  state.stats = newStats();
  state.depthCarry = 0;
  state.depth = 0;
  state.deathTimer = 0;
  state.gameOver = false;
  state.grid.clear();
  state.generatedUpToRow = -1;
  state.events.length = 0;

  // Head start: begins the run with a long shield (HEAD_START_SHIELD_DURATION, distinct from the
  // pickup duration so it outlasts the hazard-free opening; no pickup event, the HUD reads the timer).
  if (state.modifiers.startShield) state.powerups.shield = HEAD_START_SHIELD_DURATION;

  if (options?.pregenerate !== false) generateAhead(state, 0);
}

/** Dash cooldown in effect for `state` (base minus the upgrade, never shorter than the dash itself). */
export function effectiveDashCooldown(state: SimState = sim): number {
  const r = state.modifiers.dashCooldownReduction;
  return r === 0 ? DASH_COOLDOWN : Math.max(DASH_DURATION, DASH_COOLDOWN - r);
}

/** Combo window in effect for `state` (seconds). */
export function effectiveComboWindow(state: SimState = sim): number {
  return COMBO_WINDOW + state.modifiers.comboWindowBonus;
}

/** Duration a pickup of `kind` grants in `state` (base + upgrade bonus). */
export function powerupDuration(state: SimState, kind: PowerupKind): number {
  const m = state.modifiers;
  switch (kind) {
    case 'shield': return SHIELD_DURATION + m.shieldDurationBonus;
    case 'magnet': return MAGNET_DURATION + m.magnetDurationBonus;
    case 'speedBurst': return SPEED_BURST_DURATION + m.speedBurstDurationBonus;
    case 'drill': return DRILL_DURATION + m.drillDurationBonus;
  }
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
  state.stats.timeAlive += dt;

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
  // Speed burst (powerup) and speed tunnel (event) do not stack: the larger multiplier applies.
  if (state.powerups.speedBurst > 0) speed *= SPEED_BURST_MULT;
  else if (ev === GameEvent.SPEED_TUNNEL) speed *= SPEED_TUNNEL_MULT;
  if (ev === GameEvent.LOW_GRAVITY) speed *= 0.5;
  if (state.powerups.drill > 0) speed *= DRILL_SPEED_MULT;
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
    if (p.lane !== from) p.laneChangedAt = state.time;
    emit(state, { type: 'moved', dir: -1, fromLane: from, lane: p.lane });
  }
  if (input.moveRight) {
    const from = p.lane;
    p.lane = Math.min(LANE_COUNT - 1, p.lane + 1);
    if (p.lane !== from) p.laneChangedAt = state.time;
    emit(state, { type: 'moved', dir: 1, fromLane: from, lane: p.lane });
  }
  if (input.dash && p.dashCooldown <= 0) {
    p.dashActive = true;
    p.dashTimer = DASH_DURATION;
    p.dashCooldown = effectiveDashCooldown(state);
    state.stats.dashesUsed++;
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
  p.heat = Math.max(0, p.heat - LAVA_HEAT_DECAY * dt);
  if (p.invulnTimer > 0) p.invulnTimer = Math.max(0, p.invulnTimer - dt);

  // --- vertical movement
  p.gapSpeedBoost = Math.max(0, p.gapSpeedBoost - dt * GAP_BOOST_DECAY);
  p.speed = computeSpeed(state);
  p.y -= p.speed * dt;
  if (p.speed > state.stats.maxSpeed) state.stats.maxSpeed = p.speed;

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

  if (currentRow > state.depth) {
    const mult = comboMultiplier(state.combo);
    for (let r = state.depth; r < currentRow; r++) {
      state.depthCarry += SCORE_DEPTH_ROW * mult;
      const pts = Math.floor(state.depthCarry + 1e-9);
      state.depthCarry -= pts;
      state.score += pts;
    }
  }
  state.depth = currentRow;
  if (state.stats.dashesUsed === 0) state.stats.noDashDepth = currentRow;
  return true;
}

// ---------------------------------------------------------------------------
// Score / combo
// ---------------------------------------------------------------------------

/** Score multiplier for a combo count: 1 + min(combo, COMBO_MAX_STACK) * COMBO_MULT_STEP (x5 at 100), 2 decimals. */
export function comboMultiplier(combo: number): number {
  return Math.round((1 + Math.min(combo, COMBO_MAX_STACK) * COMBO_MULT_STEP) * 100) / 100;
}

/** Award `base` points times the current multiplier and report it. */
function awardScore(state: SimState, base: number, reason: ScoreReason, lane: number, row: number): void {
  const points = Math.round(base * comboMultiplier(state.combo));
  state.score += points;
  emit(state, { type: 'scoreAwarded', points, reason, lane, row });
}

/**
 * Count one combo-worthy action and restart the combo window. A near miss
 * (`nearMiss`) still adds +1 but only tops the timer up to at most
 * COMBO_NEAR_MISS_TOPUP seconds (never shortens it).
 */
function bumpCombo(state: SimState, nearMiss = false): void {
  state.combo++;
  if (!nearMiss) state.comboTimer = effectiveComboWindow(state);
  else state.comboTimer = Math.max(state.comboTimer, Math.min(COMBO_NEAR_MISS_TOPUP, effectiveComboWindow(state)));
  if (state.combo > state.bestCombo) state.bestCombo = state.combo;
  emit(state, { type: 'comboChanged', combo: state.combo, multiplier: comboMultiplier(state.combo) });
}

function tickCombo(state: SimState, dt: number): void {
  if (state.combo <= 0) return;
  state.comboTimer -= dt;
  if (state.comboTimer <= 0) {
    const best = state.combo;
    state.combo = 0;
    state.comboTimer = 0;
    emit(state, { type: 'comboEnded', best });
    emit(state, { type: 'comboChanged', combo: 0, multiplier: 1 });
  }
}

// ---------------------------------------------------------------------------
// Breaking blocks
// ---------------------------------------------------------------------------

function powerupKindOf(type: BlockType): PowerupKind | null {
  switch (type) {
    case BlockType.POWERUP_SHIELD: return 'shield';
    case BlockType.POWERUP_MAGNET: return 'magnet';
    case BlockType.POWERUP_SPEED: return 'speedBurst';
    case BlockType.POWERUP_DRILL: return 'drill';
    default: return null;
  }
}

function markBroken(state: SimState, cell: BlockCell, lane: number, row: number): void {
  cell.broken = true;
  state.stats.blocksBroken++;
  emit(state, { type: 'blockBroken', lane, row, blockType: cell.type });
}

function collectGemAt(state: SimState, lane: number, row: number, source: GemSource): void {
  const cell = state.grid.get(lane, row);
  if (!cell || cell.broken || cell.type !== BlockType.GEM) return;
  markBroken(state, cell, lane, row);
  state.gems++;
  state.stats.gemsCollected++;
  emit(state, { type: 'gemCollected', lane, row, source, total: state.gems });
  awardScore(state, SCORE_GEM, 'gem', lane, row);
  bumpCombo(state);
}

function collectPowerupCell(state: SimState, cell: BlockCell, lane: number, row: number, kind: PowerupKind): void {
  markBroken(state, cell, lane, row);
  const duration = powerupDuration(state, kind);
  state.powerups[kind] = duration;
  state.stats.powerupsCollected++;
  emit(state, { type: 'powerupCollected', lane, row, powerup: kind, duration });
  awardScore(state, SCORE_POWERUP, 'powerup', lane, row);
}

/** Pending TNT cells to detonate (lane,row pairs). Module scratch, reused: no allocation per blast. */
const tntQueue: number[] = [];

/** Detonate the TNT at (lane,row) and everything it chains into. Iterative. */
function explodeTnt(state: SimState, startLane: number, startRow: number): void {
  tntQueue.length = 0;
  tntQueue.push(startLane, startRow);
  for (let q = 0; q < tntQueue.length; q += 2) {
    const cl = tntQueue[q];
    const cr = tntQueue[q + 1];
    emit(state, { type: 'tntExploded', lane: cl, row: cr });
    state.stats.tntExploded++;
    awardScore(state, SCORE_TNT, 'tnt', cl, cr);
    bumpCombo(state);

    for (let r = cr - TNT_RADIUS; r <= cr + TNT_RADIUS; r++) {
      for (let l = cl - TNT_RADIUS; l <= cl + TNT_RADIUS; l++) {
        const cell = state.grid.get(l, r);
        if (!cell || cell.broken) continue;
        switch (cell.type) {
          case BlockType.TNT:
            // Break it now (so it is not queued twice); it detonates when its turn comes.
            markBroken(state, cell, l, r);
            tntQueue.push(l, r);
            break;
          case BlockType.GEM:
            collectGemAt(state, l, r, 'tnt');
            break;
          case BlockType.SOFT:
            markBroken(state, cell, l, r);
            awardScore(state, SCORE_SOFT, 'soft', l, r);
            break;
          case BlockType.HARD:
          case BlockType.CRACKED:
          case BlockType.LAVA:
            markBroken(state, cell, l, r);
            break;
          default: {
            const kind = powerupKindOf(cell.type);
            if (kind) collectPowerupCell(state, cell, l, r, kind);
          }
        }
      }
    }
  }
  tntQueue.length = 0;
}

/**
 * A lethal contact at (lane,row). Revives if one is left (returns true: the
 * player lives on), otherwise starts the death sequence (returns false).
 */
function lethal(state: SimState, lane: number, row: number, cause: DeathCause): boolean {
  if (state.revivesLeft > 0) {
    revive(state, lane, row);
    return true;
  }
  return kill(state, lane, row, cause);
}

function revive(state: SimState, lane: number, row: number): void {
  const p = state.player;
  state.revivesLeft--;
  state.stats.revivesUsed++;
  for (let r = row; r <= row + REVIVE_CLEAR_ROWS; r++) {
    for (let l = lane - 1; l <= lane + 1; l++) {
      const c = state.grid.get(l, r);
      if (!c || c.broken) continue;
      switch (c.type) {
        case BlockType.SOFT:
        case BlockType.HARD:
        case BlockType.CRACKED:
        case BlockType.LAVA:
        case BlockType.TNT:
          c.broken = true;
          emit(state, { type: 'blockBroken', lane: l, row: r, blockType: c.type });
          break;
        default:
          break; // gems / powerups stay collectable
      }
    }
  }
  p.invulnTimer = REVIVE_INVULN;
  p.heat = 0;
  emit(state, { type: 'revived', lane, row, left: state.revivesLeft });
}

function kill(state: SimState, lane: number, row: number, cause: DeathCause): false {
  const p = state.player;
  p.alive = false;
  state.deathTimer = 0;
  emit(state, { type: 'died', lane, row, x: p.visualX, y: p.y, cause });
  return false;
}

/** True if (lane,row) holds an unbroken block that would kill an unprotected player. */
function isRockAt(state: SimState, lane: number, row: number): boolean {
  const c = state.grid.get(lane, row);
  return !!c && !c.broken && (c.type === BlockType.HARD || c.type === BlockType.CRACKED);
}

/** Award a near miss if the player just dodged into this lane past adjacent rock. */
function checkNearMiss(state: SimState, lane: number, row: number): void {
  if (state.time - state.player.laneChangedAt > NEAR_MISS_WINDOW) return;
  if (!isRockAt(state, lane - 1, row) && !isRockAt(state, lane + 1, row)) return;
  state.stats.nearMisses++;
  emit(state, { type: 'nearMiss', lane, row });
  awardScore(state, SCORE_NEAR_MISS, 'nearMiss', lane, row);
  bumpCombo(state, true);
}

/** Apply the effect of the player entering (lane,row). Returns false on death. */
function resolveCell(state: SimState, lane: number, row: number): boolean {
  const p = state.player;
  const cell = state.grid.get(lane, row);
  if (!cell || cell.broken) {
    p.gapSpeedBoost = Math.min(GAP_BOOST_MAX, p.gapSpeedBoost + GAP_BOOST_PER_ROW);
    emit(state, { type: 'gapPassed', lane, row, boost: p.gapSpeedBoost });
    checkNearMiss(state, lane, row);
    return true;
  }

  const drill = state.powerups.drill > 0;
  const invuln = p.invulnTimer > 0;

  switch (cell.type) {
    case BlockType.SOFT:
      markBroken(state, cell, lane, row);
      awardScore(state, SCORE_SOFT, 'soft', lane, row);
      break;

    case BlockType.HARD:
      if (drill || invuln) {
        markBroken(state, cell, lane, row);
      } else if (state.powerups.shield > 0) {
        state.powerups.shield = 0;
        markBroken(state, cell, lane, row);
        emit(state, { type: 'shieldBroken', lane, row });
      } else if (!lethal(state, lane, row, 'rock')) {
        return false;
      }
      break;

    case BlockType.CRACKED:
      if (p.dashActive || drill) {
        markBroken(state, cell, lane, row);
        state.stats.crackedSmashed++;
        emit(state, { type: 'crackedSmashed', lane, row, by: p.dashActive ? 'dash' : 'drill' });
        awardScore(state, SCORE_CRACKED, 'cracked', lane, row);
        bumpCombo(state);
      } else if (invuln) {
        markBroken(state, cell, lane, row);
      } else if (state.powerups.shield > 0) {
        state.powerups.shield = 0;
        markBroken(state, cell, lane, row);
        emit(state, { type: 'shieldBroken', lane, row });
      } else if (!lethal(state, lane, row, 'cracked')) {
        return false;
      }
      break;

    case BlockType.TNT:
      markBroken(state, cell, lane, row);
      explodeTnt(state, lane, row);
      break;

    case BlockType.LAVA:
      markBroken(state, cell, lane, row);
      if (!p.dashActive && !drill && !invuln) {
        p.heat += LAVA_HEAT_PER_TOUCH;
        state.stats.lavaTouches++;
        emit(state, { type: 'lavaTouched', lane, row, heat: Math.min(1, p.heat) });
        if (p.heat >= 1) {
          p.heat = 1;
          if (!lethal(state, lane, row, 'lava')) return false;
        } else {
          state.stats.lavaSurvived++;
        }
      }
      break;

    case BlockType.GEM:
      collectGemAt(state, lane, row, 'dig');
      break;

    default: {
      const kind = powerupKindOf(cell.type);
      if (kind) collectPowerupCell(state, cell, lane, row, kind);
    }
  }

  checkNearMiss(state, lane, row);
  return true;
}

function generateAhead(state: SimState, currentRow: number): void {
  const target = currentRow + GENERATE_AHEAD;
  // Lucky Dig: the generator scales its powerup rate by the run modifier (1 = bit-identical).
  generatorFor(state.rng.world).powerupMult = state.modifiers.powerupWeightMult;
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

  // --- random world events: schedule -> warning phase -> start -> end
  const we = state.worldEvent;
  we.nextEventIn -= dt;
  if (we.nextEventIn <= 0 && we.active === GameEvent.NONE && we.pending === GameEvent.NONE) {
    const picked = state.rng.events.pick(RANDOM_EVENTS);
    we.pending = picked;
    we.warningLeft = EVENT_WARNING_TIME;
    emit(state, { type: 'eventWarning', event: picked, startsIn: EVENT_WARNING_TIME });
  }
  if (we.pending !== GameEvent.NONE) {
    we.warningLeft -= dt;
    if (we.warningLeft <= 0) {
      const picked = we.pending;
      we.pending = GameEvent.NONE;
      we.warningLeft = 0;
      we.active = picked;
      we.timeLeft = EVENT_DURATIONS[picked as Exclude<GameEvent, GameEvent.NONE>] ?? 4;
      emit(state, { type: 'eventStarted', event: picked, duration: we.timeLeft });
    }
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

  tickCombo(state, dt);

  // --- powerup timers (independent)
  tickPowerup(state, 'shield', dt);
  tickPowerup(state, 'magnet', dt);
  tickPowerup(state, 'speedBurst', dt);
  tickPowerup(state, 'drill', dt);
}
