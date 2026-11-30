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
  GEN_DASH_MIN_SPACING,
  DASH_DURATION,
  DASH_COOLDOWN,
  DASH_SPEED_MULT,
  SPEED_EVENT_MAX_MULT,
  GEN_LATE_START_ROW,
  GEN_LATE_RAMP_ROWS,
  GEN_LATE_DIFF_BONUS,
} from '../../constants';
import { detExp } from '../detMath';

/** Row where the scripted tutorial ends and difficulty starts rising. */
export const TUTORIAL_END_ROW = INITIAL_EMPTY_ROWS + GEN_TUTORIAL_ROWS;

/**
 * Smooth difficulty: 0 through the tutorial, ~0.16 at row 100, ~0.5 at 300,
 * ~0.82 at 700, ~0.91 at 1000; past GEN_LATE_START_ROW the late ramp adds up
 * to GEN_LATE_DIFF_BONUS (~1.25 at 1250, ~1.57 at 1500, ~1.6 deeper). Values above 1
 * only raise densities; pattern intensity stays clamped to [0, 1].
 */
export function difficulty(row: number): number {
  const x = row - TUTORIAL_END_ROW;
  if (x <= 0) return 0;
  const base = 1 - detExp(-x / GEN_DIFFICULTY_SCALE);
  const late = lateRamp(row);
  return late > 0 ? base + GEN_LATE_DIFF_BONUS * late : base;
}

/** Late-game ramp: 0 down to GEN_LATE_START_ROW, rising linearly to 1 over GEN_LATE_RAMP_ROWS rows. */
export function lateRamp(row: number): number {
  if (row <= GEN_LATE_START_ROW) return 0;
  return Math.min(1, (row - GEN_LATE_START_ROW) / GEN_LATE_RAMP_ROWS);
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

/**
 * Rows the player falls between pressing dash for one forced-dash wall and
 * being able to press it again for the next, per row/s of fall speed: the
 * whole cooldown elapses between the two presses, DASH_DURATION of it at dash
 * speed (the tail of dash 1 after wall 1 plus the lead of dash 2 before wall 2
 * add up to one full dash) and the rest at normal speed. Independent of how
 * early the player presses, as long as the lead is shorter than the dash.
 */
export const DASH_PAIR_ROWS_PER_SPEED = DASH_DURATION * DASH_SPEED_MULT + (DASH_COOLDOWN - DASH_DURATION);

/**
 * Minimum rows between two forced-dash rows on the safe path, the second one
 * at `row`: both must be dashable back to back even during the fastest speed
 * event (SPEED_EVENT_MAX_MULT) with the generator's fall-speed margin (gap
 * boost etc., inside speedRowsPerSec). Never below GEN_DASH_MIN_SPACING.
 * Non-decreasing in `row`.
 */
export function minDashSpacing(row: number): number {
  return Math.max(GEN_DASH_MIN_SPACING, Math.ceil(DASH_PAIR_ROWS_PER_SPEED * speedRowsPerSec(row) * SPEED_EVENT_MAX_MULT));
}

/** Largest value minDashSpacing can ever return (used to size solver state). */
export const MAX_DASH_SPACING = Math.max(
  GEN_DASH_MIN_SPACING,
  Math.ceil(DASH_PAIR_ROWS_PER_SPEED * (MAX_SPEED / ROW_SPACING) * GEN_SPEED_MARGIN * SPEED_EVENT_MAX_MULT),
);
