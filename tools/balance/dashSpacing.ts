/**
 * Generator audit: are consecutive forced-dash walls ever too close in TIME for the dash cooldown?
 * Usage: npx tsx tools/balance/dashSpacing.ts [seeds=300] [rows=2000]
 * The generator spaces forced-dash rows >= GEN_DASH_MIN_SPACING ROWS apart, but the dash cooldown is in SECONDS and
 * the dash itself covers ~0.64*v rows after the cracked row (3.2x speed for the rest of its 0.3 s), so a speed burst /
 * speed tunnel (x1.8) or a gap boost (up to x1.5) can make two min-spaced walls impossible to dash back to back.
 * Time between crossing wall 1 and wall 2 = gap/(m*v) - 0.44 s (press 0.1 s before crossing, 0.2 s dash left) must be
 * >= DASH_COOLDOWN.
 */
import { BlockGrid } from '../../client/src/game/sim/grid';
import { Rng, deriveSeed } from '../../client/src/game/sim/rng';
import { generateRow, WorldGenerator } from '../../client/src/game/sim/worldGen';
import { BASE_SPEED, MAX_SPEED, SPEED_INCREASE_RATE, ROW_SPACING, GameEvent, DASH_COOLDOWN, DASH_DURATION, DASH_SPEED_MULT } from '../../client/src/game/constants';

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
console.log('gap (rows) histogram (<=40):', Object.entries(hist).filter(([k]) => Number(k) <= 24).map(([k, v]) => `${k}:${v}`).join(' '));

const need = DASH_COOLDOWN; // seconds between crossings
const dashRowsAfter = (v: number, m: number) => (DASH_DURATION - LEAD) * DASH_SPEED_MULT * m * v;
console.log(`\nfraction of consecutive wall pairs whose dash cannot be recharged in time (need >= ${need}s between crossings):`);
console.log('depth band     base  x1.3(gap boost)  x1.8(burst/tunnel)  x2.3(both)');
for (const [lo, hi] of [[60, 300], [300, 600], [600, 900], [900, 1200], [1200, 2000]]) {
  const sel = gaps.filter((g) => g.row >= lo && g.row < hi);
  const frac = (m: number) => {
    let bad = 0;
    for (const g of sel) {
      const v = rowsPerSec(g.row);
      const t12 = g.gap <= dashRowsAfter(v, m) ? g.gap / (DASH_SPEED_MULT * m * v) : DASH_DURATION - LEAD + (g.gap - dashRowsAfter(v, m)) / (m * v);
      if (t12 < need) bad++;
    }
    return sel.length ? ((bad / sel.length) * 100).toFixed(0) + '%' : '-';
  };
  console.log(`${String(lo).padStart(4)}-${String(hi).padEnd(5)} n=${String(sel.length).padEnd(5)} ${frac(1).padStart(5)} ${frac(1.3).padStart(10)} ${frac(1.8).padStart(15)} ${frac(2.3).padStart(14)}`);
}
console.log('\nmin spacing (rows) between two walls so the dash is recharged in time, by depth and speed multiplier m:');
for (const row of [100, 300, 600, 900, 1200, 1500]) {
  const v = rowsPerSec(row);
  const f = (m: number) => Math.ceil(dashRowsAfter(v, m) + (need - (DASH_DURATION - LEAD)) * m * v);
  console.log(`row ${String(row).padStart(4)}: base ${String(f(1)).padStart(3)}  x1.3 ${String(f(1.3)).padStart(3)}  x1.8 ${String(f(1.8)).padStart(3)}  x2.3 ${String(f(2.3)).padStart(3)}   (generator min = 10)`);
}
