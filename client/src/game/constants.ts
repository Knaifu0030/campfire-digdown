/**
 * Gameplay constants. PURE: imported by the simulation, the Node balance tools
 * and the server bundle, so this file must never import view code (art/, ui/,
 * audio/, three, react...). See sim/__tests__/purity.test.ts.
 */
export const LANE_COUNT = 7;
export const LANE_SPACING = 1.3;
export const BLOCK_SIZE = 1.1;
export const ROW_SPACING = 1.1;
export const BASE_SPEED = 2.8;
export const MAX_SPEED = 9.5;
export const SPEED_INCREASE_RATE = 0.4;
export const DASH_SPEED_MULT = 3.2;
export const DASH_DURATION = 0.3;
export const DASH_COOLDOWN = 0.7;
export const PLAYER_SIZE = 0.65;
export const GENERATE_AHEAD = 40;
export const REMOVE_BEHIND = 15;
export const INITIAL_EMPTY_ROWS = 6;
export const CAMERA_OFFSET_Y = 3.5;
export const CAMERA_OFFSET_Z = 14;
export const CAMERA_LOOK_AHEAD = 5.5;
export const CAMERA_SMOOTH = 0.09;
export const SHAFT_HALF_WIDTH = ((LANE_COUNT - 1) / 2) * LANE_SPACING + LANE_SPACING * 0.7;

export const SPRING_STIFFNESS = 320;
export const SPRING_DAMPING = 22;
export const SPRING_SNAP_THRESHOLD = 0.01;
export const SPRING_SNAP_VELOCITY = 0.1;

// Powerup durations (seconds). Each powerup has its own independent timer.
export const SHIELD_DURATION = 15;
export const MAGNET_DURATION = 8;
export const SPEED_BURST_DURATION = 5;
/** Fall-speed multiplier of the speed-burst POWERUP. */
export const SPEED_BURST_MULT = 1.6;
/** Fall-speed multiplier of the SPEED_TUNNEL world event (does not stack with the burst: the larger applies). */
export const SPEED_TUNNEL_MULT = 1.4;
/** Fastest speed-event multiplier the generator must stay fair under. */
export const SPEED_EVENT_MAX_MULT = Math.max(SPEED_BURST_MULT, SPEED_TUNNEL_MULT);
/** The Head Start upgrade's shield, granted at reset (seconds). Normal shield pickups use SHIELD_DURATION. */
export const HEAD_START_SHIELD_DURATION = 90;
export const MAGNET_RANGE = 4;

// Gap (empty row) speed boost
export const GAP_BOOST_PER_ROW = 0.1;
export const GAP_BOOST_MAX = 0.5;
export const GAP_BOOST_DECAY = 1.8;

// Death sequence length before the game-over screen (seconds)
export const DEATH_DURATION = 0.6;

// Random world events: delay between events is EVENT_INTERVAL_MIN + rng * EVENT_INTERVAL_JITTER
export const EVENT_INTERVAL_MIN = 15;
export const EVENT_INTERVAL_JITTER = 10;

// ===========================================================================
// Phase 2 gameplay: lava heat, drill, combo/score, near-miss, event warnings
// ===========================================================================
export const LAVA_HEAT_PER_TOUCH = 0.55;
/** Heat (0..1) lost per second. Reaching 1 is fatal. */
export const LAVA_HEAT_DECAY = 0.18;
export const DRILL_DURATION = 4;
export const DRILL_SPEED_MULT = 1.3;
/** TNT blast covers lanes/rows within this many cells (1 = 3x3). */
export const TNT_RADIUS = 1;

export const COMBO_WINDOW = 2.0;
export const COMBO_MULT_STEP = 0.04;
/** Combo count at which the multiplier stops growing (1 + 100*0.04 = x5). */
export const COMBO_MAX_STACK = 100;
/** A near miss adds +1 combo but only tops the combo timer up to at most this many seconds. */
export const COMBO_NEAR_MISS_TOPUP = 1.2;

/** A near miss only counts if the player changed lane within this many seconds. */
export const NEAR_MISS_WINDOW = 0.45;

/** Seconds between an event being announced and actually starting. */
export const EVENT_WARNING_TIME = 2.0;

/** Base points (before the combo multiplier). Depth is +1 per new row. */
export const SCORE_DEPTH_ROW = 1;
export const SCORE_SOFT = 2;
export const SCORE_GEM = 25;
export const SCORE_CRACKED = 40;
export const SCORE_TNT = 30;
export const SCORE_POWERUP = 50;
export const SCORE_NEAR_MISS = 15;
// ===========================================================================

export enum BlockType {
  EMPTY = 0,
  SOFT = 1,
  HARD = 2,
  GEM = 3,
  POWERUP_SHIELD = 4,
  POWERUP_MAGNET = 5,
  POWERUP_SPEED = 6,
  CRACKED = 7,
  TNT = 8,
  LAVA = 9,
  POWERUP_DRILL = 10,
}

export enum GameEvent {
  NONE = 'none',
  GEM_RUSH = 'gem_rush',
  SPEED_TUNNEL = 'speed_tunnel',
  LOW_GRAVITY = 'low_gravity',
  TREASURE_POCKET = 'treasure_pocket',
  ROCK_RAIN = 'rock_rain',
}

/** Events that can be picked by the random event scheduler, with their durations (seconds). */
export const EVENT_DURATIONS: Readonly<Record<Exclude<GameEvent, GameEvent.NONE>, number>> = {
  [GameEvent.GEM_RUSH]: 5,
  [GameEvent.SPEED_TUNNEL]: 3,
  [GameEvent.LOW_GRAVITY]: 5,
  [GameEvent.TREASURE_POCKET]: 6,
  [GameEvent.ROCK_RAIN]: 4,
};

export const RANDOM_EVENTS: readonly GameEvent[] = [
  GameEvent.GEM_RUSH,
  GameEvent.SPEED_TUNNEL,
  GameEvent.LOW_GRAVITY,
  GameEvent.TREASURE_POCKET,
  GameEvent.ROCK_RAIN,
];

export function getLaneX(lane: number): number {
  return (lane - (LANE_COUNT - 1) / 2) * LANE_SPACING;
}

export function getRowY(row: number): number {
  return -row * ROW_SPACING;
}

// ===========================================================================
// Level generation tunables (owned by sim/worldGen.ts + sim/gen/)
// ===========================================================================
/** Rows after INITIAL_EMPTY_ROWS that use the scripted, gentle tutorial patterns. */
export const GEN_TUTORIAL_ROWS = 30;
/** First row where CRACKED blocks (and forced-dash walls) may appear. */
export const GEN_CRACKED_MIN_ROW = 90;
/** First row where LAVA may appear. */
export const GEN_LAVA_MIN_ROW = 300;
/** First row where powerups may appear (outside treasure pockets). */
export const GEN_POWERUP_MIN_ROW = 30;
/**
 * Forced-dash rows on the safe path are at least this many rows apart; deeper
 * down the spacing grows with fall speed (see minDashSpacing in sim/gen/difficulty.ts).
 */
export const GEN_DASH_MIN_SPACING = 10;
/** Human reaction time per decision (s) used to space safe-path lane shifts. */
export const GEN_REACTION_TIME = 0.25;
/** Fall-speed safety margin (gap boost etc.) applied when spacing path shifts. */
export const GEN_SPEED_MARGIN = 1.4;
/** Difficulty is 1 - exp(-(row - start) / GEN_DIFFICULTY_SCALE). */
export const GEN_DIFFICULTY_SCALE = 400;
/**
 * Late game: difficulty() saturates near 1 by row ~1000, so past GEN_LATE_START_ROW
 * a second ramp (0..1 over GEN_LATE_RAMP_ROWS rows, see lateRamp in sim/gen/difficulty.ts)
 * keeps it rising for top players: difficulty() gains up to +GEN_LATE_DIFF_BONUS (so it
 * ends near 1 + bonus instead of 1), and the background hazard pass ("grit") gets a
 * per-row cap up to GEN_LATE_GRIT_EXTRA_CAP rocks higher, a rate up to
 * x(1 + GEN_LATE_GRIT_BOOST), and up to GEN_LATE_GRIT_BASE on patterns without their own grit;
 * fewer intense chunks are followed by a forced breather (GEN_LATE_BREATHER_HEAT).
 */
export const GEN_LATE_START_ROW = 1000;
export const GEN_LATE_RAMP_ROWS = 500;
export const GEN_LATE_DIFF_BONUS = 0.6;
export const GEN_LATE_GRIT_EXTRA_CAP = 2;
export const GEN_LATE_GRIT_BOOST = 1.5;
export const GEN_LATE_GRIT_BASE = 0.3;
/** Late game: the heat that forces a breather after a chunk rises by up to this much (see intenseHeat in sim/gen/generator.ts). */
export const GEN_LATE_BREATHER_HEAT = 0.3;
/** Powerup alcoves become likely after this many rows without a powerup... */
export const GEN_POWERUP_SOFT_GAP = 45;
/** ...and a powerup is forced onto the safe path after this many. */
export const GEN_POWERUP_MAX_GAP = 100;
