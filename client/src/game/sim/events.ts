import type { BlockType, GameEvent } from '../constants';

export type PowerupKind = 'shield' | 'magnet' | 'speedBurst';

/** How a gem was collected. 'dig' = dug through it; 'nearby' = adjacent row in own lane; 'magnet' = pulled by magnet. */
export type GemSource = 'dig' | 'nearby' | 'magnet';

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
  /** The player hit a hard block without a shield. The death sequence starts. */
  | { type: 'died'; lane: number; row: number; x: number; y: number }
  /** The death sequence finished; the run is over. */
  | { type: 'gameOver'; depth: number; gems: number }
  | { type: 'eventStarted'; event: GameEvent; duration: number }
  | { type: 'eventEnded'; event: GameEvent };

export type SimEventType = SimEvent['type'];
export type SimEventOf<T extends SimEventType> = Extract<SimEvent, { type: T }>;
export type SimEventListener = (e: SimEvent) => void;
