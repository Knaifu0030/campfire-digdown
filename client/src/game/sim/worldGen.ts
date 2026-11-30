/**
 * Level generation entry point. The shaft is built from hand-designed,
 * parameterised patterns (see ./gen/patterns.ts) stitched together by a
 * WorldGenerator (./gen/generator.ts) that keeps a provably safe path through
 * the whole shaft, scales difficulty with depth and applies world events as a
 * modifier pass. All randomness comes from the world Rng passed in.
 */
import { BlockType, GameEvent, LANE_COUNT } from '../constants';
import { BlockGrid } from './grid';
import { Rng, deriveSeed, seedFromString } from './rng';
import { WorldGenerator } from './gen/generator';

export { WorldGenerator } from './gen/generator';
export { PATTERNS, PATTERN_IDS } from './gen/patterns';
export { difficulty, minShiftGap, speedRowsPerSec } from './gen/difficulty';

/**
 * Generator state is owned by the world Rng instance of a SimState: resetSim
 * replaces `state.rng.world` with a fresh Rng, so the generator is reset with
 * it, and two SimStates (two Rngs) never share generator state.
 */
const generators = new WeakMap<Rng, WorldGenerator>();
let lastRng: Rng | null = null;
let lastGen: WorldGenerator | null = null;

/** The generator bound to `rng` (created on first use). */
export function generatorFor(rng: Rng): WorldGenerator {
  if (rng === lastRng && lastGen) return lastGen;
  let g = generators.get(rng);
  if (!g) {
    g = new WorldGenerator();
    generators.set(rng, g);
  }
  lastRng = rng;
  lastGen = g;
  return g;
}

/**
 * Generate one row of the shaft into `grid`, using only `rng` for randomness.
 * Rows must be requested in increasing order (as the sim does); rows above
 * INITIAL_EMPTY_ROWS are left empty. Pass `gen` to use an explicit generator
 * instead of the one bound to `rng`.
 */
export function generateRow(
  grid: BlockGrid,
  row: number,
  activeEvent: GameEvent,
  rng: Rng,
  gen: WorldGenerator = generatorFor(rng),
): void {
  gen.generate(grid, row, activeEvent, rng);
}

const CHARS: Record<number, string> = {
  [BlockType.EMPTY]: '.',
  [BlockType.SOFT]: 'o',
  [BlockType.HARD]: '#',
  [BlockType.GEM]: '*',
  [BlockType.POWERUP_SHIELD]: 'S',
  [BlockType.POWERUP_MAGNET]: 'M',
  [BlockType.POWERUP_SPEED]: 'V',
  [BlockType.CRACKED]: '%',
  [BlockType.TNT]: 'T',
  [BlockType.LAVA]: '~',
  [BlockType.POWERUP_DRILL]: 'D',
};

/**
 * Debug helper: ASCII map of rows [fromRow, toRow] for a sim seed (the same
 * world the game builds for that seed, with no events unless `event` is
 * given). The safe-path cell is shown in brackets, `!` marks a forced-dash
 * row, and the pattern name is printed where each chunk starts.
 *
 *   . empty  o soft  # hard  % cracked  * gem  T tnt  ~ lava  S/M/V/D powerups
 */
export function dumpRows(seed: number | string, fromRow: number, toRow: number, event: GameEvent = GameEvent.NONE): string {
  const s = typeof seed === 'string' ? seedFromString(seed) : seed >>> 0;
  const rng = new Rng(deriveSeed(s, 'world'));
  const gen = new WorldGenerator();
  const grid = new BlockGrid();
  const lines: string[] = [];
  let lastChunkStart = -1;
  for (let row = 0; row <= toRow; row++) {
    generateRow(grid, row, event, rng, gen);
    if (row < fromRow) continue;
    let line = String(row).padStart(5) + ' |';
    const hasRow = grid.hasRow(row);
    for (let l = 0; l < LANE_COUNT; l++) {
      const t = grid.get(l, row)?.type ?? BlockType.EMPTY;
      const ch = CHARS[t] ?? '?';
      line += hasRow && l === gen.pathLane ? `[${ch}]` : ` ${ch} `;
    }
    line += '|';
    if (hasRow && gen.pathDash) line += ' !';
    if (hasRow && gen.chunk.startRow !== lastChunkStart) {
      lastChunkStart = gen.chunk.startRow;
      line += (gen.pathDash ? ' ' : '   ') + gen.patternId;
    }
    lines.push(line);
  }
  return lines.join('\n');
}
