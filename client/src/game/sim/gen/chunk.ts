import {
  LANE_COUNT,
  BlockType,
  GEN_CRACKED_MIN_ROW,
  GEN_LAVA_MIN_ROW,
  GEN_POWERUP_MIN_ROW,
} from '../../constants';
import type { Rng } from '../rng';

export const MAX_CHUNK_ROWS = 32;
const LAST_LANE = LANE_COUNT - 1;

/** Cells the safe path may never use (except CRACKED on a marked forced-dash row). */
export function isLethal(t: number): boolean {
  return t === BlockType.HARD || t === BlockType.CRACKED || t === BlockType.LAVA;
}

export function isPowerup(t: number): boolean {
  return (
    t === BlockType.POWERUP_SHIELD ||
    t === BlockType.POWERUP_MAGNET ||
    t === BlockType.POWERUP_SPEED ||
    t === BlockType.POWERUP_DRILL
  );
}

/** Weighted powerup pick; the drill is the rarest. */
export function pickPowerup(rng: Rng): BlockType {
  const r = rng.next();
  if (r < 0.32) return BlockType.POWERUP_SHIELD;
  if (r < 0.62) return BlockType.POWERUP_MAGNET;
  if (r < 0.88) return BlockType.POWERUP_SPEED;
  return BlockType.POWERUP_DRILL;
}

/**
 * A reusable buffer for one pattern instance ("chunk") plus the context the
 * pattern builders write through. Builders work in a *canonical* lane frame:
 * when `mirror` is set every lane is flipped on write, so each pattern gets
 * its mirrored variant for free. `entry` is the safe-path lane (canonical)
 * the chunk is entered from.
 */
export class Chunk {
  /** Rows in this chunk. */
  n = 0;
  /** Absolute row of chunk row 0. */
  startRow = 0;
  /** Real-frame cells, row-major. */
  readonly cells = new Uint8Array(MAX_CHUNK_ROWS * LANE_COUNT);
  /** 1 = forced-dash row: the path may use a CRACKED cell here. */
  readonly dash = new Uint8Array(MAX_CHUNK_ROWS);
  /** Extra path cost per cell (real frame), lets patterns steer the solver. */
  readonly bias = new Float32Array(MAX_CHUNK_ROWS * LANE_COUNT);
  /** 1 = feature cell the background hazard pass must leave alone (real frame). */
  readonly keep = new Uint8Array(MAX_CHUNK_ROWS * LANE_COUNT);
  /** Solved safe-path lane per row (real frame). */
  readonly path = new Int8Array(MAX_CHUNK_ROWS);
  /** Scratch output of planPath (canonical frame). */
  readonly plan = new Int8Array(MAX_CHUNK_ROWS);

  mirror = false;
  /** Path lane on the row above this chunk, canonical frame. */
  entry = 3;
  /** Path lane on the row above this chunk, real frame. */
  entryReal = 3;
  /** Earliest chunk row at which the path may shift lanes. */
  firstShift = 0;
  /** Conservative minimum rows between path shifts inside this chunk. */
  gap = 1;
  /** Difficulty at chunk start, 0..1 (up to 1 + GEN_LATE_DIFF_BONUS in the late game). */
  diff = 0;
  /** Late-game ramp at chunk start, 0..1 (lateRamp). */
  late = 0;
  /** Per-instance intensity, 0..1, centred on diff. */
  intensity = 0;
  /** Intensity the builder reports (>= ~0.65 forces a breather next). */
  heat = 0;
  /** Rows since the last forced-dash row on the path, at chunk start. */
  rowsSinceDash = 0;
  /** Rows since the last powerup, at chunk start. */
  rowsSincePowerup = 0;
  /** Powerup spawn multiplier (RunModifiers.powerupWeightMult); 1 = unchanged. */
  powerupMult = 1;
  /** Absolute row of the last powerup this chunk placed, or -1. */
  powerupRow = -1;
  patternIndex = -1;
  patternId = '';
  rng!: Rng;

  /** Start a new chunk of `n` rows filled with `fill`. */
  begin(n: number, fill: BlockType = BlockType.SOFT): void {
    this.n = Math.max(1, Math.min(MAX_CHUNK_ROWS, n));
    this.cells.fill(fill, 0, this.n * LANE_COUNT);
    this.dash.fill(0, 0, this.n);
    this.bias.fill(0, 0, this.n * LANE_COUNT);
    this.keep.fill(0, 0, this.n * LANE_COUNT);
  }

  /** Protect rows [r0, r1) x lanes [lo, hi] from the background hazard pass. */
  protect(r0: number, r1: number, lo: number, hi: number): void {
    for (let r = Math.max(0, r0); r < Math.min(r1, this.n); r++) {
      for (let l = Math.max(0, lo); l <= Math.min(LAST_LANE, hi); l++) this.keep[r * LANE_COUNT + this.real(l)] = 1;
    }
  }

  /** Choose the mirror so the canonical entry lane is >= 3 (patterns that use the left side). */
  orient(): void {
    const e = this.entryReal;
    const mid = LAST_LANE / 2;
    this.mirror = e < mid ? true : e > mid ? false : this.rng.next() < 0.5;
    this.entry = this.mirror ? LAST_LANE - e : e;
  }

  /** Absolute row of chunk row r. */
  row(r: number): number {
    return this.startRow + r;
  }

  private real(lane: number): number {
    return this.mirror ? LAST_LANE - lane : lane;
  }

  set(r: number, lane: number, t: BlockType): void {
    if (lane < 0 || lane > LAST_LANE || r < 0 || r >= this.n) return;
    const abs = this.startRow + r;
    if (t === BlockType.LAVA && abs < GEN_LAVA_MIN_ROW) t = BlockType.SOFT;
    else if (t === BlockType.CRACKED && abs < GEN_CRACKED_MIN_ROW) t = BlockType.SOFT;
    this.cells[r * LANE_COUNT + this.real(lane)] = t;
  }

  get(r: number, lane: number): BlockType {
    if (lane < 0 || lane > LAST_LANE || r < 0 || r >= this.n) return BlockType.HARD;
    return this.cells[r * LANE_COUNT + this.real(lane)] as BlockType;
  }

  fillRow(r: number, t: BlockType, lo = 0, hi = LAST_LANE): void {
    for (let l = lo; l <= hi; l++) this.set(r, l, t);
  }

  markDash(r: number): void {
    if (r >= 0 && r < this.n) this.dash[r] = 1;
  }

  addBias(r: number, lane: number, v: number): void {
    if (lane < 0 || lane > LAST_LANE || r < 0 || r >= this.n) return;
    this.bias[r * LANE_COUNT + this.real(lane)] += v;
  }

  canCrack(r: number): boolean {
    return this.startRow + r >= GEN_CRACKED_MIN_ROW;
  }

  canLava(r: number): boolean {
    return this.startRow + r >= GEN_LAVA_MIN_ROW;
  }

  /** Place a powerup (a gem instead when too shallow). */
  powerup(r: number, lane: number): void {
    if (this.startRow + r < GEN_POWERUP_MIN_ROW) {
      this.set(r, lane, BlockType.GEM);
      return;
    }
    this.set(r, lane, pickPowerup(this.rng));
    this.powerupRow = this.startRow + r;
  }

  /** Fill rows [r0, r1) with soft ground, some empty pockets and gems. */
  softField(r0: number, r1: number, emptyP: number, gemP: number, lo = 0, hi = LAST_LANE): void {
    const rng = this.rng;
    for (let r = r0; r < r1; r++) {
      for (let l = lo; l <= hi; l++) {
        const x = rng.next();
        this.set(r, l, x < emptyP ? BlockType.EMPTY : x < emptyP + gemP ? BlockType.GEM : BlockType.SOFT);
      }
    }
  }

  /**
   * Plan a lane sequence (canonical) into `plan[0..n)` starting from `entry`,
   * shifting at most one lane per row and never sooner than `gap` rows after
   * the previous shift. Lanes outside [lo, hi] are walked back into range.
   * With `sweep` the walk keeps its direction and bounces off the bounds.
   */
  planPath(n: number, turnChance: number, lo = 0, hi = LAST_LANE, sweep = false, gap = this.gap): Int8Array {
    const rng = this.rng;
    let lane = this.entry;
    let last = this.firstShift - gap;
    let dir = lane <= (lo + hi) / 2 ? 1 : -1;
    for (let r = 0; r < n; r++) {
      if (r - last >= gap) {
        let move = 0;
        if (lane < lo) move = 1;
        else if (lane > hi) move = -1;
        else if (rng.next() < turnChance) {
          if (!sweep) dir = rng.next() < 0.5 ? -1 : 1;
          if (lane + dir < lo || lane + dir > hi) dir = -dir;
          if (lane + dir >= lo && lane + dir <= hi) move = dir;
        }
        if (move !== 0) {
          lane += move;
          last = r;
        }
      }
      this.plan[r] = lane;
    }
    return this.plan;
  }
}
