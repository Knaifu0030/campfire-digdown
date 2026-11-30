/**
 * Generator audit: are consecutive forced-dash walls ever too close in TIME for the dash cooldown?
 * Usage: npx tsx tools/balance/dashSpacing.ts [seeds=300] [rows=2000]
 * The dash cooldown is in SECONDS and the dash covers DASH_SPEED_MULT x the rows while active, so walls must be
 * spaced by fall speed. Model: dash 1 is pressed LEAD s before wall 1, dash 2 LEAD s before wall 2; the presses must
 * be >= DASH_COOLDOWN apart. Between the two crossings the player covers (DASH_DURATION - LEAD) s of dash 1's tail
 * and LEAD s of dash 2's lead at dash speed (= one full dash for any LEAD <= DASH_DURATION) and the rest at m x the
 * base fall speed, m = speed-event / gap-boost multiplier. A pair is "impossible" when that does not fit.
 * The generator (sim/gen/difficulty.ts minDashSpacing) must keep this at 0% in every column up to row 2000.
 */
import { BlockGrid } from '../../client/src/game/sim/grid';
import { Rng, deriveSeed } from '../../client/src/game/sim/rng';
import { generateRow, WorldGenerator } from '../../client/src/game/sim/worldGen';
import { minDashSpacing } from '../../client/src/game/sim/gen/difficulty';
import {
  BASE_SPEED, MAX_SPEED, SPEED_INCREASE_RATE, ROW_SPACING, GameEvent, DASH_COOLDOWN, DASH_DURATION, DASH_SPEED_MULT,
  SPEED_BURST_MULT, SPEED_TUNNEL_MULT, SPEED_EVENT_MAX_MULT, GEN_SPEED_MARGIN,
} from '../../client/src/game/constants';

const SEEDS = Number(process.argv[2] ?? 300);
const ROWS = Number(process.argv[3] ?? 2000);
const LEAD = 0.1;
const rowsPerSec = (row: number) => Math.min(BASE_SPEED + ((row * ROW_SPACING) / 100) * SPEED_INCREASE_RATE, MAX_SPEED) / ROW_SPACING;

const gaps: { row: number; gap: number }[] = [];
let walls = 0;
for (let seed = 1; seed <= SEEDS; seed++) {
  const g = new BlockGrid();
  const rng = new Rng(deriveSeed(seed, 'world'));
  const gen = new WorldGenerator();
  let prev = -1;
  for (let r = 0; r < ROWS; r++) {
    generateRow(g, r, GameEvent.NONE, rng, gen);
    if (gen.dashRowAt(r)) {
      walls++;
      if (prev >= 0) gaps.push({ row: r, gap: r - prev });
      prev = r;
    }
  }
}
console.log(`${SEEDS} seeds x ${ROWS} rows: ${walls} forced-dash walls, ${gaps.length} consecutive pairs`);
const hist: Record<number, number> = {};
for (const g of gaps) hist[Math.min(g.gap, 40)] = (hist[Math.min(g.gap, 40)] ?? 0) + 1;
console.log('gap (rows) histogram (<=40):', Object.entries(hist).filter(([k]) => Number(k) <= 40).map(([k, v]) => `${k}:${v}`).join(' '));

const need = DASH_COOLDOWN; // seconds between the two dash presses
/** Seconds between crossing wall 1 and wall 2 that are `gap` rows apart at multiplier m (dash 2 pressed LEAD s early). */
function crossingInterval(gap: number, v: number, m: number): number {
  const tail = (DASH_DURATION - LEAD) * DASH_SPEED_MULT * m * v; // rows of dash 1 after wall 1
  const lead = LEAD * DASH_SPEED_MULT * m * v; // rows of dash 2 before wall 2
  if (gap <= tail) return gap / (DASH_SPEED_MULT * m * v);
  if (gap <= tail + lead) return DASH_DURATION - LEAD + (gap - tail) / (DASH_SPEED_MULT * m * v); // dashes overlap
  return DASH_DURATION + (gap - tail - lead) / (m * v);
}
/** Time between the two presses = crossing interval (both pressed LEAD early). */
const impossible = (gap: number, row: number, m: number) => crossingInterval(gap, rowsPerSec(row), m) < need - 1e-9;
const COLS: [string, number][] = [
  ['base', 1],
  [`gap x${GEN_SPEED_MARGIN}`, GEN_SPEED_MARGIN],
  [`tunnel x${SPEED_TUNNEL_MULT}`, SPEED_TUNNEL_MULT],
  [`burst x${SPEED_BURST_MULT}`, SPEED_BURST_MULT],
  [`worst x${(SPEED_EVENT_MAX_MULT * GEN_SPEED_MARGIN).toFixed(2)}`, SPEED_EVENT_MAX_MULT * GEN_SPEED_MARGIN],
];
console.log(`\nimpossible pairs: fraction of consecutive wall pairs whose dash cannot be recharged in time (presses >= ${need}s apart):`);
console.log('depth band   ' + COLS.map(([k]) => k.padStart(14)).join(''));
let worstAll = 0;
for (const [lo, hi] of [[90, 300], [300, 600], [600, 900], [900, 1200], [1200, 1600], [1600, 2001]]) {
  const sel = gaps.filter((g) => g.row >= lo && g.row < hi);
  const cells = COLS.map(([, m]) => {
    const bad = sel.filter((g) => impossible(g.gap, g.row, m)).length;
    if (m === SPEED_EVENT_MAX_MULT * GEN_SPEED_MARGIN) worstAll += bad;
    return sel.length ? ((bad / sel.length) * 100).toFixed(1) + '%' : '-';
  });
  console.log(`${String(lo).padStart(4)}-${String(hi).padEnd(5)} n=${String(sel.length).padEnd(5)}` + cells.map((c) => c.padStart(14)).join(''));
}
console.log(`impossible pairs at the fastest speed event + gap margin, all depths: ${worstAll} of ${gaps.length}`);
console.log('\nmin spacing (rows) so the dash is recharged in time, by depth and multiplier m, vs the generator rule:');
for (const row of [100, 300, 600, 900, 1200, 1500, 2000]) {
  const f = (m: number) => { let g = 1; while (impossible(g, row, m)) g++; return g; };
  console.log(`row ${String(row).padStart(4)}: ` + COLS.map(([k, m]) => `${k} ${String(f(m)).padStart(3)}`).join('  ') + `   (generator min = ${minDashSpacing(row)})`);
}
