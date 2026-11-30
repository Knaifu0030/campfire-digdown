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
export const SPEED_BURST_MULT = 1.8;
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

export const COMBO_WINDOW = 2.5;
export const COMBO_MULT_STEP = 0.1;
/** Combo count at which the multiplier stops growing (1 + 40*0.1 = x5). */
export const COMBO_MAX_STACK = 40;

/** A near miss only counts if the player changed lane within this many seconds. */
export const NEAR_MISS_WINDOW = 0.45;

/** Seconds between an event being announced and actually starting. */
export const EVENT_WARNING_TIME = 1.5;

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

export interface LayerColors {
  background: [number, number, number];
  fog: [number, number, number];
  fogNear: number;
  fogFar: number;
  ambient: [number, number, number];
  ambientIntensity: number;
  directional: [number, number, number];
  softBlock: [number, number, number];
  hardBlock: [number, number, number];
  wallColor: [number, number, number];
  emissive: [number, number, number];
  emissiveIntensity: number;
}

export const LAYER_CONFIGS: LayerColors[] = [
  {
    background: [0.18, 0.12, 0.08],
    fog: [0.15, 0.1, 0.07],
    fogNear: 8,
    fogFar: 30,
    ambient: [1.0, 0.9, 0.7],
    ambientIntensity: 0.6,
    directional: [1.0, 0.95, 0.8],
    softBlock: [0.55, 0.35, 0.18],
    hardBlock: [0.3, 0.22, 0.12],
    wallColor: [0.25, 0.18, 0.1],
    emissive: [0.0, 0.0, 0.0],
    emissiveIntensity: 0,
  },
  {
    background: [0.06, 0.07, 0.12],
    fog: [0.05, 0.06, 0.1],
    fogNear: 6,
    fogFar: 25,
    ambient: [0.4, 0.5, 0.8],
    ambientIntensity: 0.4,
    directional: [0.5, 0.6, 0.9],
    softBlock: [0.38, 0.38, 0.45],
    hardBlock: [0.18, 0.18, 0.25],
    wallColor: [0.12, 0.13, 0.2],
    emissive: [0.0, 0.0, 0.0],
    emissiveIntensity: 0,
  },
  {
    background: [0.15, 0.03, 0.02],
    fog: [0.18, 0.04, 0.02],
    fogNear: 5,
    fogFar: 22,
    ambient: [1.0, 0.35, 0.1],
    ambientIntensity: 0.5,
    directional: [1.0, 0.45, 0.15],
    softBlock: [0.55, 0.18, 0.06],
    hardBlock: [0.22, 0.06, 0.03],
    wallColor: [0.3, 0.06, 0.02],
    emissive: [1.0, 0.3, 0.0],
    emissiveIntensity: 0.15,
  },
  {
    background: [0.02, 0.02, 0.08],
    fog: [0.02, 0.01, 0.06],
    fogNear: 5,
    fogFar: 24,
    ambient: [0.3, 0.4, 1.0],
    ambientIntensity: 0.5,
    directional: [0.4, 0.3, 1.0],
    softBlock: [0.15, 0.3, 0.55],
    hardBlock: [0.08, 0.1, 0.28],
    wallColor: [0.04, 0.06, 0.18],
    emissive: [0.2, 0.4, 1.0],
    emissiveIntensity: 0.3,
  },
];

function lerpVal(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpColor(
  a: [number, number, number],
  b: [number, number, number],
  t: number,
): [number, number, number] {
  return [lerpVal(a[0], b[0], t), lerpVal(a[1], b[1], t), lerpVal(a[2], b[2], t)];
}

export function getLayerColors(depth: number): LayerColors {
  let index: number;
  let t: number;

  if (depth < 100) {
    index = 0;
    t = depth / 100;
  } else if (depth < 300) {
    index = 1;
    t = (depth - 100) / 200;
  } else if (depth < 600) {
    index = 2;
    t = (depth - 300) / 300;
  } else {
    return LAYER_CONFIGS[3];
  }

  const cur = LAYER_CONFIGS[index];
  const nxt = LAYER_CONFIGS[Math.min(index + 1, 3)];

  return {
    background: lerpColor(cur.background, nxt.background, t),
    fog: lerpColor(cur.fog, nxt.fog, t),
    fogNear: lerpVal(cur.fogNear, nxt.fogNear, t),
    fogFar: lerpVal(cur.fogFar, nxt.fogFar, t),
    ambient: lerpColor(cur.ambient, nxt.ambient, t),
    ambientIntensity: lerpVal(cur.ambientIntensity, nxt.ambientIntensity, t),
    directional: lerpColor(cur.directional, nxt.directional, t),
    softBlock: lerpColor(cur.softBlock, nxt.softBlock, t),
    hardBlock: lerpColor(cur.hardBlock, nxt.hardBlock, t),
    wallColor: lerpColor(cur.wallColor, nxt.wallColor, t),
    emissive: lerpColor(cur.emissive, nxt.emissive, t),
    emissiveIntensity: lerpVal(cur.emissiveIntensity, nxt.emissiveIntensity, t),
  };
}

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
export const GEN_CRACKED_MIN_ROW = 60;
/** First row where LAVA may appear. */
export const GEN_LAVA_MIN_ROW = 300;
/** First row where powerups may appear (outside treasure pockets). */
export const GEN_POWERUP_MIN_ROW = 30;
/** Forced-dash rows on the safe path are at least this many rows apart. */
export const GEN_DASH_MIN_SPACING = 10;
/** Human reaction time per decision (s) used to space safe-path lane shifts. */
export const GEN_REACTION_TIME = 0.25;
/** Fall-speed safety margin (gap boost etc.) applied when spacing path shifts. */
export const GEN_SPEED_MARGIN = 1.4;
/** Difficulty is 1 - exp(-(row - start) / GEN_DIFFICULTY_SCALE). */
export const GEN_DIFFICULTY_SCALE = 400;
/** Powerup alcoves become likely after this many rows without a powerup... */
export const GEN_POWERUP_SOFT_GAP = 50;
/** ...and a powerup is forced onto the safe path after this many. */
export const GEN_POWERUP_MAX_GAP = 110;
