import { describe, it, expect } from 'vitest';
import { BlockGrid } from '../grid';
import { Rng, deriveSeed } from '../rng';
import { generateRow, dumpRows, WorldGenerator, PATTERN_IDS, generatorFor } from '../worldGen';
import { INTENSE_HEAT, intenseHeat } from '../gen/generator';
import { TUTORIAL_END_ROW, lateRamp } from '../gen/difficulty';
import {
  BlockType, GameEvent, LANE_COUNT, INITIAL_EMPTY_ROWS,
  BASE_SPEED, MAX_SPEED, ROW_SPACING, SPEED_INCREASE_RATE,
  GEN_REACTION_TIME, GEN_SPEED_MARGIN,
  DASH_DURATION, DASH_COOLDOWN, DASH_SPEED_MULT, SPEED_BURST_MULT, SPEED_TUNNEL_MULT,
} from '../../constants';

const B = BlockType;
const POWERUPS: number[] = [B.POWERUP_SHIELD, B.POWERUP_MAGNET, B.POWERUP_SPEED, B.POWERUP_DRILL];
const ALL_EVENTS = Object.values(GameEvent) as GameEvent[];
const SEEDS = [1, 2, 3, 77, 2024, 0xdeadbeef];

type Rows = Uint8Array[];

interface GenRun {
  rows: Rows;
  /** Chunk starts: row, pattern id, heat. */
  chunks: { row: number; id: string; heat: number }[];
}

/** Generate rows [0, n) for a world rng seed; `evAt(row)` gives the active event. */
function generate(seed: number, n: number, evAt: (row: number) => GameEvent = () => GameEvent.NONE): GenRun {
  const g = new BlockGrid();
  const rng = new Rng(seed);
  const gen = generatorFor(rng);
  const rows: Rows = [];
  const chunks: GenRun['chunks'] = [];
  let lastStart = -1;
  for (let row = 0; row < n; row++) {
    generateRow(g, row, evAt(row), rng);
    const out = new Uint8Array(LANE_COUNT);
    for (let l = 0; l < LANE_COUNT; l++) out[l] = g.get(l, row)?.type ?? B.EMPTY;
    rows.push(out);
    if (row >= INITIAL_EMPTY_ROWS && gen.chunk.startRow !== lastStart) {
      lastStart = gen.chunk.startRow;
      chunks.push({ row, id: gen.patternId, heat: gen.chunk.heat });
    }
  }
  return { rows, chunks };
}

// ---------------------------------------------------------------------------
// Independent fairness checker (does not use the generator's path cursor).
// ---------------------------------------------------------------------------

/** Re-derived from the constants: rows needed between two safe-path lane shifts. */
function shiftGap(row: number): number {
  const units = Math.min(BASE_SPEED + ((row * ROW_SPACING) / 100) * SPEED_INCREASE_RATE, MAX_SPEED);
  return Math.max(1, Math.ceil((units / ROW_SPACING) * GEN_SPEED_MARGIN * GEN_REACTION_TIME));
}
/**
 * Re-derived from the constants: rows needed between two forced-dash rows (the
 * second at `row`) so the dash is recharged in time at the fastest speed event
 * (burst/tunnel, whichever is faster) with the generator's speed margin. Between
 * the two dash presses the full cooldown elapses, DASH_DURATION of it at dash speed.
 */
const rowsPerSec = (row: number) => Math.min(BASE_SPEED + ((row * ROW_SPACING) / 100) * SPEED_INCREASE_RATE, MAX_SPEED) / ROW_SPACING;
function dashSpacing(row: number): number {
  const fastest = Math.max(SPEED_BURST_MULT, SPEED_TUNNEL_MULT) * GEN_SPEED_MARGIN;
  const secondsAtNormalSpeed = DASH_DURATION * DASH_SPEED_MULT + DASH_COOLDOWN - DASH_DURATION;
  return Math.max(10, Math.ceil(secondsAtNormalSpeed * rowsPerSec(row) * fastest));
}
const DASH_SPACING_MAX = dashSpacing(1e9);
const CRACKED_MIN = 90;
const lethal = (t: number) => t === B.HARD || t === B.CRACKED || t === B.LAVA;

/**
 * Forward reachability over (lane, rows since last shift, rows since last
 * dash). A move goes down one row and at most one lane; a shift needs
 * shiftGap(row) rows since the previous one; the entered cell must be
 * non-lethal, or CRACKED on a forced-dash row (row >= 90, >= dashSpacing(row)
 * >= 10 rows after the previous dash, which also makes the 3 rows before / 2 after safe).
 * The player starts in the middle lane at row 0. Returns the first row with
 * no reachable state, or -1 if a path exists through every row.
 */
function firstUnreachableRow(rows: Rows): number {
  const S = 6;
  const D = DASH_SPACING_MAX + 1;
  const size = LANE_COUNT * S * D;
  let cur = new Uint8Array(size);
  let nxt = new Uint8Array(size);
  const id = (l: number, s: number, d: number) => (l * S + s) * D + d;
  cur[id(Math.floor(LANE_COUNT / 2), S - 1, D - 1)] = 1;
  for (let row = 1; row < rows.length; row++) {
    nxt.fill(0);
    const gap = shiftGap(row);
    const dashGap = dashSpacing(row);
    const cells = rows[row];
    let any = false;
    for (let l = 0; l < LANE_COUNT; l++) for (let s = 0; s < S; s++) for (let d = 0; d < D; d++) {
      if (!cur[id(l, s, d)]) continue;
      for (let nl = l - 1; nl <= l + 1; nl++) {
        if (nl < 0 || nl >= LANE_COUNT) continue;
        const shift = nl !== l;
        if (shift && s + 1 < gap) continue;
        const t = cells[nl];
        let nd: number;
        if (!lethal(t)) nd = Math.min(D - 1, d + 1);
        else if (t === B.CRACKED && row >= CRACKED_MIN && d + 1 >= dashGap && isDashRow(cells)) nd = 0;
        else continue;
        nxt[id(nl, shift ? 0 : Math.min(S - 1, s + 1), nd)] = 1;
        any = true;
      }
    }
    if (!any) return row;
    [cur, nxt] = [nxt, cur];
  }
  return -1;
}

/** A forced-dash row: every cell is CRACKED or HARD, with at least 2 CRACKED. */
function isDashRow(cells: Uint8Array): boolean {
  let cracked = 0;
  for (const t of cells) {
    if (t === B.CRACKED) cracked++;
    else if (t !== B.HARD) return false;
  }
  return cracked >= 2;
}

function count(rows: Rows, from: number, to: number, pred: (t: number) => boolean): number {
  let n = 0;
  for (let r = from; r < Math.min(to, rows.length); r++) for (const t of rows[r]) if (pred(t)) n++;
  return n;
}

describe('fairness checker (self-test)', () => {
  const open = (n: number) => Array.from({ length: n }, () => new Uint8Array(LANE_COUNT).fill(B.SOFT));
  it('accepts an open shaft and rejects a sealed row', () => {
    const rows = open(100);
    expect(firstUnreachableRow(rows)).toBe(-1);
    rows[50].fill(B.HARD);
    expect(firstUnreachableRow(rows)).toBe(50);
  });
  it('enforces shift spacing at depth', () => {
    const rows = open(400);
    // single-lane corridor that jumps a lane every row around row 300 (gap there is 2)
    for (let r = 300; r < 304; r++) { rows[r].fill(B.HARD); rows[r][r - 297] = B.SOFT; }
    expect(firstUnreachableRow(rows)).toBe(302);
  });
  it('allows forced-dash walls only deep enough and spaced out', () => {
    const wall = () => { const w = new Uint8Array(LANE_COUNT).fill(B.HARD); w[2] = B.CRACKED; w[5] = B.CRACKED; return w; };
    const early = open(100);
    early[40] = wall();
    expect(firstUnreachableRow(early)).toBe(40);
    const ok = open(200);
    ok[100] = wall();
    ok[110] = wall();
    expect(firstUnreachableRow(ok)).toBe(-1);
    ok[115] = wall();
    expect(firstUnreachableRow(ok)).toBe(115);
    const shallow = open(100);
    shallow[80] = wall(); // below GEN_CRACKED_MIN_ROW (90)
    expect(firstUnreachableRow(shallow)).toBe(80);
  });
  it('scales forced-dash spacing with fall speed', () => {
    const wall = () => { const w = new Uint8Array(LANE_COUNT).fill(B.HARD); w[1] = B.CRACKED; w[4] = B.CRACKED; return w; };
    expect(dashSpacing(100)).toBe(10);
    expect(dashSpacing(1500)).toBeGreaterThan(20);
    const deep = open(1700);
    const g = dashSpacing(1600);
    deep[1600 - g] = wall();
    deep[1600] = wall();
    expect(firstUnreachableRow(deep)).toBe(-1);
    deep[1600 - g + 1] = wall();
    deep[1600 - g] = new Uint8Array(LANE_COUNT).fill(B.SOFT);
    expect(firstUnreachableRow(deep)).toBe(1600);
  });
});

// ---------------------------------------------------------------------------

describe.each(ALL_EVENTS)('world generation under event %s', (ev) => {
  const ROWS = 2500;
  const runs = SEEDS.map((s) => generate(s, ROWS, () => ev));

  it('is deterministic for a given seed and differs across seeds', () => {
    const a = generate(55, 400, () => ev).rows;
    const b = generate(55, 400, () => ev).rows;
    expect(a).toEqual(b);
    expect(generate(56, 400, () => ev).rows).not.toEqual(a);
  });

  it('always has a fair safe path (independent DP checker)', () => {
    for (const run of runs) expect(firstUnreachableRow(run.rows)).toBe(-1);
  });

  it('upholds per-row invariants', () => {
    for (const { rows } of runs) {
      for (let row = 0; row < ROWS; row++) {
        const cells = rows[row];
        if (row < INITIAL_EMPTY_ROWS) {
          expect(Array.from(cells).every((t) => t === B.EMPTY)).toBe(true);
          continue;
        }
        let nonHard = 0;
        for (const t of cells) {
          if (t !== B.HARD) nonHard++;
          if (row < 300) expect(t).not.toBe(B.LAVA);
          if (row < 90) expect(t).not.toBe(B.CRACKED);
          if (row < 30 && ev !== GameEvent.TREASURE_POCKET) expect(POWERUPS).not.toContain(t);
        }
        expect(nonHard).toBeGreaterThanOrEqual(2);
      }
    }
  });
});

describe('world generation: structure and pacing', () => {
  const ROWS = 3000;
  const runs = SEEDS.map((s) => generate(s, ROWS));

  it('stays fair when events start and stop mid-pattern', () => {
    for (const seed of SEEDS) {
      const evRng = new Rng(seed ^ 0x5eed);
      const schedule: GameEvent[] = [];
      let cur = GameEvent.NONE;
      for (let r = 0; r < ROWS; r++) {
        if (r % 17 === 0) cur = evRng.pick(ALL_EVENTS);
        schedule.push(cur);
      }
      const { rows } = generate(seed, ROWS, (r) => schedule[r]);
      expect(firstUnreachableRow(rows)).toBe(-1);
    }
  });

  it('two generators driven in lockstep do not share state', () => {
    const solo = generate(9, 600).rows;
    const g1 = new BlockGrid(), g2 = new BlockGrid();
    const r1 = new Rng(9), r2 = new Rng(10);
    const inter: Rows = [];
    for (let row = 0; row < 600; row++) {
      generateRow(g1, row, GameEvent.NONE, r1);
      generateRow(g2, row, GameEvent.NONE, r2);
      const out = new Uint8Array(LANE_COUNT);
      for (let l = 0; l < LANE_COUNT; l++) out[l] = g1.get(l, row)?.type ?? B.EMPTY;
      inter.push(out);
    }
    expect(inter).toEqual(solo);
  });

  it('restarts cleanly when generation restarts from the top', () => {
    const rng = new Rng(4);
    const g = new BlockGrid();
    const gen = new WorldGenerator();
    for (let row = 0; row < 300; row++) generateRow(g, row, GameEvent.NONE, rng, gen);
    rng.reset();
    const again: Rows = [];
    for (let row = 0; row < 200; row++) {
      generateRow(g, row, GameEvent.NONE, rng, gen);
      const out = new Uint8Array(LANE_COUNT);
      for (let l = 0; l < LANE_COUNT; l++) out[l] = g.get(l, row)?.type ?? B.EMPTY;
      again.push(out);
    }
    expect(again).toEqual(generate(4, 200).rows);
  });

  it('every pattern appears', () => {
    const seen = new Set<string>();
    for (const r of runs) for (const c of r.chunks) seen.add(c.id);
    for (const id of PATTERN_IDS) expect(seen, `pattern ${id}`).toContain(id);
    expect(PATTERN_IDS.length).toBeGreaterThanOrEqual(18);
  });

  it('follows intense chunks with a breather', () => {
    let intense = 0;
    for (const { chunks } of runs) {
      for (let i = 0; i + 1 < chunks.length; i++) {
        if (chunks[i].row < TUTORIAL_END_ROW || chunks[i].heat < intenseHeat(lateRamp(chunks[i].row))) continue;
        intense++;
        expect(chunks[i + 1].id).toBe('breather');
      }
    }
    expect(intense).toBeGreaterThan(50);
    expect(intenseHeat(0)).toBe(INTENSE_HEAT);
    expect(intenseHeat(1)).toBeGreaterThan(INTENSE_HEAT);
  });

  it('opens with a gentle tutorial', () => {
    for (const { rows, chunks } of runs) {
      expect(chunks[0].id).toBe('introSoft');
      // soft ground and gems first, no hard rock at all for the first rows
      expect(count(rows, INITIAL_EMPTY_ROWS, INITIAL_EMPTY_ROWS + 14, (t) => t === B.HARD)).toBe(0);
      expect(count(rows, INITIAL_EMPTY_ROWS, INITIAL_EMPTY_ROWS + 14, (t) => t === B.GEM)).toBeGreaterThan(3);
      for (let r = INITIAL_EMPTY_ROWS; r < TUTORIAL_END_ROW; r++) {
        const hard = Array.from(rows[r]).filter((t) => t === B.HARD).length;
        expect(hard).toBeLessThanOrEqual(2); // first rocks with wide gaps
        for (const t of rows[r]) expect([B.EMPTY, B.SOFT, B.GEM, B.HARD]).toContain(t);
      }
    }
  });

  it('hazard density rises with depth', () => {
    const per = (from: number, to: number, pred: (t: number) => boolean) =>
      runs.reduce((a, r) => a + count(r.rows, from, to, pred), 0) / ((to - from) * runs.length);
    const isHard = (t: number) => t === B.HARD;
    const shallow = per(40, 150, lethal);
    const mid = per(250, 450, lethal);
    const deep = per(700, 1000, lethal);
    expect(mid).toBeGreaterThan(shallow * 1.4);
    expect(deep).toBeGreaterThan(mid);
    expect(per(700, 1500, isHard)).toBeGreaterThan(per(40, 150, isHard) * 1.3);
    // Late game: keeps rising past row 1000 (lateRamp) instead of saturating.
    expect(per(1600, 2400, lethal)).toBeGreaterThan(deep * 1.25);
  });

  it('introduces cracked walls (forced dash) after row 90 and lava after row 300', () => {
    let dashRows = 0;
    let lava = 0;
    for (const { rows } of runs) {
      let lastDash = -100;
      for (let r = 0; r < ROWS; r++) {
        if (isDashRow(rows[r])) {
          expect(r).toBeGreaterThanOrEqual(90);
          expect(r - lastDash).toBeGreaterThanOrEqual(dashSpacing(r));
          lastDash = r;
          dashRows++;
        }
      }
      lava += count(rows, 300, ROWS, (t) => t === B.LAVA);
    }
    expect(dashRows).toBeGreaterThan(30);
    expect(lava).toBeGreaterThan(100);
  });

  it('places powerups at a steady, modest rate with the drill rarest', () => {
    const kinds: Record<number, number> = {};
    let total = 0;
    for (const { rows } of runs) {
      for (let r = 300; r < ROWS; r++) for (const t of rows[r]) if (POWERUPS.includes(t)) {
        kinds[t] = (kinds[t] ?? 0) + 1;
        total++;
      }
    }
    const rowsPerPowerup = ((ROWS - 300) * runs.length) / total;
    expect(rowsPerPowerup).toBeGreaterThan(55);
    expect(rowsPerPowerup).toBeLessThan(115);
    const drill = kinds[B.POWERUP_DRILL] ?? 0;
    expect(drill).toBeGreaterThan(0);
    for (const k of [B.POWERUP_SHIELD, B.POWERUP_MAGNET, B.POWERUP_SPEED]) expect(kinds[k]).toBeGreaterThan(drill);
  });
});

describe('world events modify generation', () => {
  const ROWS = 1500;
  const totals = (ev: GameEvent) => {
    let gems = 0, hard = 0, power = 0;
    for (const s of SEEDS) {
      const { rows } = generate(s, ROWS, () => ev);
      gems += count(rows, 40, ROWS, (t) => t === B.GEM);
      hard += count(rows, 40, ROWS, (t) => t === B.HARD);
      power += count(rows, 40, ROWS, (t) => POWERUPS.includes(t));
    }
    return { gems, hard, power };
  };
  const none = totals(GameEvent.NONE);

  it('gem rush yields many more gems', () => {
    expect(totals(GameEvent.GEM_RUSH).gems).toBeGreaterThan(none.gems * 2);
  });

  it('treasure pocket: gems + powerups, very little hard rock', () => {
    const t = totals(GameEvent.TREASURE_POCKET);
    expect(t.gems).toBeGreaterThan(none.gems * 2);
    expect(t.power).toBeGreaterThan(none.power * 2);
    expect(t.hard).toBeLessThan(none.hard * 0.25);
  });

  it('rock rain is much rockier (and still fair, see above)', () => {
    const rr = totals(GameEvent.ROCK_RAIN);
    expect(rr.hard).toBeGreaterThan(none.hard * 1.5);
    expect(rr.hard).toBeGreaterThan(totals(GameEvent.TREASURE_POCKET).hard * 3);
  });
});

describe('dumpRows', () => {
  it('renders the same world the sim builds for a seed, with the path marked', () => {
    const out = dumpRows(123, 0, 80);
    const lines = out.split('\n');
    expect(lines).toHaveLength(81);
    expect(lines[INITIAL_EMPTY_ROWS]).toContain('introSoft');
    for (let r = INITIAL_EMPTY_ROWS; r <= 80; r++) expect(lines[r]).toMatch(/\[[^\]]\]/);
    // Matches generating with the sim's derived world seed.
    const { rows } = generate(deriveSeed(123, 'world'), 81);
    const chars = '.o#*SMV%T~D';
    for (let r = INITIAL_EMPTY_ROWS; r <= 80; r++) {
      const cells = lines[r].split('|')[1].match(/[.o#*SMV%T~D]/g)!.join('');
      expect(cells).toBe(Array.from(rows[r]).map((t) => chars[t]).join(''));
    }
  });
});
