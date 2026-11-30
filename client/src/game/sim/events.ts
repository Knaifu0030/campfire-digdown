import type { BlockType, GameEvent } from '../constants';

export type PowerupKind = 'shield' | 'magnet' | 'speedBurst' | 'drill';

export type DeathCause = 'rock' | 'cracked' | 'lava';

export type ScoreReason = 'soft' | 'gem' | 'cracked' | 'tnt' | 'powerup' | 'nearMiss';

/** How a gem was collected. 'dig' = dug through it; 'nearby' = adjacent row in own lane; 'magnet' = pulled by magnet; 'tnt' = caught in a blast. */
export type GemSource = 'dig' | 'nearby' | 'magnet' | 'tnt';

/**
 * Everything the simulation reports to the outside world during one step.
 * The view layer reacts to these (particles, audio, shake, HUD...).
 *
 * To add a new kind: add a member to this union and `emit()` it from the sim;
 * listeners that switch on `type` keep compiling and simply ignore it.
 */
export type SimEvent =
  /** A lane-change input was applied (lane may equal fromLane when blocked by the wall). */
  | { type: 'moved'; dir: -1 | 1; fromLane: number; lane: number }
  | { type: 'dashStarted' }
  | { type: 'dashEnded' }
  /** Any block destroyed/consumed by the player (soft dig, hard via shield, gem, powerup). Specific events follow. */
  | { type: 'blockBroken'; lane: number; row: number; blockType: BlockType }
  | { type: 'gemCollected'; lane: number; row: number; source: GemSource; total: number }
  | { type: 'powerupCollected'; lane: number; row: number; powerup: PowerupKind; duration: number }
  | { type: 'powerupExpired'; powerup: PowerupKind }
  /** The shield absorbed a hard block (the shield is consumed). */
  | { type: 'shieldBroken'; lane: number; row: number }
  /** The player fell through an empty/broken cell and gained gap speed boost. */
  | { type: 'gapPassed'; lane: number; row: number; boost: number }
  /** The player hit a lethal block (or overheated) without protection. The death sequence starts. */
  | { type: 'died'; lane: number; row: number; x: number; y: number; cause: DeathCause }
  /**
   * A lethal contact at (lane,row) was cancelled by a revive upgrade: blocks around
   * the player were cleared and a short invulnerability started. `left` = revives remaining.
   */
  | { type: 'revived'; lane: number; row: number; left: number }
  /** Cracked rock was smashed by a dash (or the drill). */
  | { type: 'crackedSmashed'; lane: number; row: number; by: 'dash' | 'drill' }
  /** A TNT block detonated at (lane,row). Chain reactions emit one per TNT. */
  | { type: 'tntExploded'; lane: number; row: number }
  /** The player touched lava without dash/drill. `heat` is the new heat (0..1, clamped). */
  | { type: 'lavaTouched'; lane: number; row: number; heat: number }
  /** A late lane change dodged past adjacent rock. */
  | { type: 'nearMiss'; lane: number; row: number }
  | { type: 'comboChanged'; combo: number; multiplier: number }
  /** The combo timer ran out. `best` is the final count of the streak that just ended. */
  | { type: 'comboEnded'; best: number }
  /** A discrete score award (not emitted for per-row depth points). */
  | { type: 'scoreAwarded'; points: number; reason: ScoreReason; lane: number; row: number }
  /** A world event was scheduled and will start in `startsIn` seconds. */
  | { type: 'eventWarning'; event: GameEvent; startsIn: number }
  /** The death sequence finished; the run is over. */
  | { type: 'gameOver'; depth: number; gems: number }
  | { type: 'eventStarted'; event: GameEvent; duration: number }
  | { type: 'eventEnded'; event: GameEvent };

export type SimEventType = SimEvent['type'];
export type SimEventOf<T extends SimEventType> = Extract<SimEvent, { type: T }>;
export type SimEventListener = (e: SimEvent) => void;
