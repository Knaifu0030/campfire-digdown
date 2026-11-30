import { LANE_COUNT, BlockType, GameEvent, INITIAL_EMPTY_ROWS } from '../constants';
import type { BlockGrid } from './grid';
import type { Rng } from './rng';

// Scratch buffers (no per-row allocation).
const cells: BlockType[] = new Array(LANE_COUNT).fill(BlockType.EMPTY);
const hardIndices: number[] = [];

/**
 * Generate one row of the shaft into `grid`, using only `rng` for randomness.
 * Rows above INITIAL_EMPTY_ROWS are left empty.
 */
export function generateRow(grid: BlockGrid, row: number, activeEvent: GameEvent, rng: Rng): void {
  if (row < INITIAL_EMPTY_ROWS) return;

  const depth = row;
  const isTreasure = activeEvent === GameEvent.TREASURE_POCKET;
  const isRockRain = activeEvent === GameEvent.ROCK_RAIN;

  const depthFactor = Math.min(depth / 800, 1);
  const hardBase = isRockRain
    ? Math.min(0.4 + depthFactor * 0.2, 0.6)
    : isTreasure ? 0.04 : Math.min(0.2 + depthFactor * 0.25, 0.45);
  const gemBase = (activeEvent === GameEvent.GEM_RUSH || isTreasure) ? 0.3 : Math.min(0.07 + depthFactor * 0.03, 0.1);
  const emptyBase = isTreasure ? 0.06 : Math.max(0.1, 0.15 - depthFactor * 0.05);
  const powerupChance = isTreasure ? 0.07 : depth > 30 ? Math.min(0.012 + depthFactor * 0.008, 0.02) : 0;

  for (let lane = 0; lane < LANE_COUNT; lane++) {
    const r = rng.next();
    if (r < emptyBase) {
      cells[lane] = BlockType.EMPTY;
    } else if (r < emptyBase + hardBase) {
      cells[lane] = BlockType.HARD;
    } else if (r < emptyBase + hardBase + gemBase) {
      cells[lane] = BlockType.GEM;
    } else if (r < emptyBase + hardBase + gemBase + powerupChance) {
      const pt = rng.next();
      if (pt < 0.33) cells[lane] = BlockType.POWERUP_SHIELD;
      else if (pt < 0.66) cells[lane] = BlockType.POWERUP_MAGNET;
      else cells[lane] = BlockType.POWERUP_SPEED;
    } else {
      cells[lane] = BlockType.SOFT;
    }
  }

  // Guarantee at least two passable lanes.
  let passableCount = 0;
  for (let i = 0; i < LANE_COUNT; i++) {
    if (cells[i] !== BlockType.HARD) passableCount++;
  }
  if (passableCount < 2) {
    hardIndices.length = 0;
    for (let i = 0; i < LANE_COUNT; i++) {
      if (cells[i] === BlockType.HARD) hardIndices.push(i);
    }
    const needed = 2 - passableCount;
    for (let i = 0; i < needed && hardIndices.length > 0; i++) {
      const pick = rng.int(hardIndices.length);
      cells[hardIndices[pick]] = BlockType.SOFT;
      hardIndices.splice(pick, 1);
    }
  }

  // Sometimes break up long walls of hard blocks.
  let maxConsecutiveHard = 0;
  let consecutive = 0;
  for (let i = 0; i < LANE_COUNT; i++) {
    if (cells[i] === BlockType.HARD) {
      consecutive++;
      if (consecutive > maxConsecutiveHard) maxConsecutiveHard = consecutive;
    } else {
      consecutive = 0;
    }
  }
  if (maxConsecutiveHard >= 4) {
    for (let i = 0; i < LANE_COUNT; i++) {
      if (cells[i] === BlockType.HARD && rng.next() < 0.4) {
        cells[i] = BlockType.SOFT;
        break;
      }
    }
  }

  grid.setRow(row, cells);
}
