import { LANE_COUNT, BlockType, GEN_CRACKED_MIN_ROW } from '../../constants';
import type { Rng } from '../rng';
import { Chunk, MAX_CHUNK_ROWS, isLethal } from './chunk';
import { MAX_DASH_SPACING, MAX_SHIFT_GAP, minDashSpacing, minShiftGap } from './difficulty';

/**
 * Finds the safe path through a built chunk (DP over rows), continuing the
 * path state left by the previous chunk. Rules:
 *  - the path moves at most one lane per row;
 *  - a shift arriving at row R needs R - lastShiftRow >= minShiftGap(R);
 *  - path cells are never HARD/CRACKED/LAVA, except a CRACKED cell on a row
 *    the pattern marked as forced-dash, at row R >= GEN_CRACKED_MIN_ROW and
 *    R - lastDashRow >= minDashSpacing(R) (depth-scaled: the dash is always
 *    recharged in time, even in the fastest speed event; it is never below
 *    GEN_DASH_MIN_SPACING, so the 3 rows before and 2 after are safe).
 * Among valid paths the cheapest wins: 1 per shift + pattern bias + noise.
 */

const S_CAP = MAX_SHIFT_GAP; // rows-since-shift, capped
const D_CAP = MAX_DASH_SPACING; // rows-since-dash, capped
const S_N = S_CAP + 1;
const D_N = D_CAP + 1;
const STATES = LANE_COUNT * S_N * D_N;

const cost = new Float64Array((MAX_CHUNK_ROWS + 1) * STATES);
const parent = new Int32Array((MAX_CHUNK_ROWS + 1) * STATES);
const noise = new Float32Array(MAX_CHUNK_ROWS * LANE_COUNT);

const idx = (lane: number, s: number, d: number) => (lane * S_N + s) * D_N + d;

export interface PathState {
  lane: number;
  lastShiftRow: number;
  lastDashRow: number;
}

/**
 * Solve the path for `c` starting from `st`. On success writes `c.path`,
 * updates `st` to the state after the chunk's last row and returns true.
 */
export function solvePath(c: Chunk, st: PathState, rng: Rng): boolean {
  const n = c.n;
  for (let i = 0; i < n * LANE_COUNT; i++) noise[i] = rng.next() * 0.45;

  cost.fill(Infinity, 0, (n + 1) * STATES);
  const prevRow = c.startRow - 1;
  // Rows-since-dash only matters up to the spacing at the chunk's last row (minDashSpacing is
  // non-decreasing), so states above it are equivalent: cap there to keep the DP small.
  const dCap = Math.min(D_CAP, minDashSpacing(c.startRow + n - 1));
  const s0 = Math.min(S_CAP, prevRow - st.lastShiftRow);
  const d0 = Math.min(dCap, prevRow - st.lastDashRow);
  cost[idx(st.lane, Math.max(0, s0), Math.max(0, d0))] = 0;

  for (let r = 0; r < n; r++) {
    const R = c.startRow + r;
    const gap = minShiftGap(R);
    const dashGap = minDashSpacing(R);
    const dashOk = c.dash[r] === 1 && R >= GEN_CRACKED_MIN_ROW;
    const base = r * STATES;
    const nbase = (r + 1) * STATES;
    for (let lane = 0; lane < LANE_COUNT; lane++) {
      for (let s = 0; s < S_N; s++) {
        for (let d = 0; d <= dCap; d++) {
          const k = idx(lane, s, d);
          const cur = cost[base + k];
          if (cur === Infinity) continue;
          for (let nl = lane - 1; nl <= lane + 1; nl++) {
            if (nl < 0 || nl >= LANE_COUNT) continue;
            const shift = nl !== lane;
            if (shift && s + 1 < gap) continue;
            const t = c.cells[r * LANE_COUNT + nl];
            let nd: number;
            if (!isLethal(t)) nd = Math.min(dCap, d + 1);
            else if (t === BlockType.CRACKED && dashOk && d + 1 >= dashGap) nd = 0;
            else continue;
            const ns = shift ? 0 : Math.min(S_CAP, s + 1);
            const cc =
              cur + (shift ? 1 : 0) + noise[r * LANE_COUNT + nl] + c.bias[r * LANE_COUNT + nl] + (t === BlockType.GEM ? -0.3 : 0);
            const nk = nbase + idx(nl, ns, nd);
            if (cc < cost[nk]) {
              cost[nk] = cc;
              parent[nk] = k;
            }
          }
        }
      }
    }
  }

  // Best end state.
  const end = n * STATES;
  let best = -1;
  let bestCost = Infinity;
  for (let k = 0; k < STATES; k++) {
    if (cost[end + k] < bestCost) {
      bestCost = cost[end + k];
      best = k;
    }
  }
  if (best < 0) return false;

  // Backtrack.
  let k = best;
  for (let r = n; r >= 1; r--) {
    c.path[r - 1] = Math.floor(k / (S_N * D_N));
    k = parent[r * STATES + k];
  }
  let lane = st.lane;
  for (let r = 0; r < n; r++) {
    const R = c.startRow + r;
    const pl = c.path[r];
    if (pl !== lane) st.lastShiftRow = R;
    if (c.cells[r * LANE_COUNT + pl] === BlockType.CRACKED) st.lastDashRow = R;
    lane = pl;
  }
  st.lane = lane;
  return true;
}

/**
 * Fallback when no valid path exists: carve straight down from the entry
 * lane (never shifts, so spacing always holds), softening anything lethal.
 * Returns the number of carved cells.
 */
export function carvePath(c: Chunk, st: PathState): number {
  let carved = 0;
  const lane = st.lane;
  for (let r = 0; r < c.n; r++) {
    const R = c.startRow + r;
    const i = r * LANE_COUNT + lane;
    const t = c.cells[i];
    c.path[r] = lane;
    if (!isLethal(t)) continue;
    if (c.dash[r] && R >= GEN_CRACKED_MIN_ROW && R - st.lastDashRow >= minDashSpacing(R) && t !== BlockType.LAVA) {
      c.cells[i] = BlockType.CRACKED;
      st.lastDashRow = R;
    } else {
      c.cells[i] = BlockType.SOFT;
    }
    carved++;
  }
  return carved;
}
