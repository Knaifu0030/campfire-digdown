import {
  BASE_SPEED,
  MAX_SPEED,
  ROW_SPACING,
  SPEED_INCREASE_RATE,
  INITIAL_EMPTY_ROWS,
  GEN_TUTORIAL_ROWS,
  GEN_DIFFICULTY_SCALE,
  GEN_REACTION_TIME,
  GEN_SPEED_MARGIN,
  GEN_LAVA_MIN_ROW,
} from '../../constants';

/** Row where the scripted tutorial ends and difficulty starts rising. */
export const TUTORIAL_END_ROW = INITIAL_EMPTY_ROWS + GEN_TUTORIAL_ROWS;

/**
 * Smooth difficulty in [0, 1): 0 through the tutorial, ~0.16 at row 100,
 * ~0.5 at 300, ~0.82 at 700, saturating towards 1 deeper down.
 */
export function difficulty(row: number): number {
  const x = row - TUTORIAL_END_ROW;
  return x <= 0 ? 0 : 1 - Math.exp(-x / GEN_DIFFICULTY_SCALE);
}

/** 0 above the lava layer, ramping to 1 over the 300 rows below it. */
export function lavaRamp(row: number): number {
  if (row < GEN_LAVA_MIN_ROW) return 0;
  return Math.min(1, 0.25 + (row - GEN_LAVA_MIN_ROW) / 300);
}

/** Fall speed (rows/s) at `row` before powerups/events, times the safety margin. */
export function speedRowsPerSec(row: number): number {
  const units = Math.min(BASE_SPEED + ((row * ROW_SPACING) / 100) * SPEED_INCREASE_RATE, MAX_SPEED);
  return (units / ROW_SPACING) * GEN_SPEED_MARGIN;
}

/**
 * Minimum number of rows between two successive lane shifts of the safe path
 * arriving at `row`: a shift at row R is allowed iff R - lastShiftRow >= gap(R).
 */
export function minShiftGap(row: number): number {
  return Math.max(1, Math.ceil(speedRowsPerSec(row) * GEN_REACTION_TIME));
}

/** Largest value minShiftGap can ever return (used to size solver state). */
export const MAX_SHIFT_GAP = Math.max(1, Math.ceil((MAX_SPEED / ROW_SPACING) * GEN_SPEED_MARGIN * GEN_REACTION_TIME));
