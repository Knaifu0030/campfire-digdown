import {
  LANE_COUNT, BlockType, GameEvent, INITIAL_EMPTY_ROWS, GEN_POWERUP_MIN_ROW, GEN_POWERUP_MAX_GAP,
  GEN_LATE_GRIT_BOOST, GEN_LATE_GRIT_BASE, GEN_LATE_BREATHER_HEAT,
} from '../../constants';
import type { BlockGrid } from '../grid';
import type { Rng } from '../rng';
import { Chunk, isLethal, isPowerup, pickPowerup } from './chunk';
import { difficulty, lateRamp, minShiftGap, MAX_SHIFT_GAP, TUTORIAL_END_ROW } from './difficulty';
import { BREATHER, PATTERNS, TUTORIAL_SEQUENCE, applyGrit, type PatternDef } from './patterns';
import { carvePath, solvePath, type PathState } from './pathSolver';

const B = BlockType;
const L = LANE_COUNT;
const START_LANE = Math.floor(L / 2);
const FAR_PAST = -1000;
/** Rows of per-row pattern bookkeeping kept (ring buffer). */
const ROW_INFO_SIZE = 256;

/** Chunks with heat >= this are always followed by a breather. */
export const INTENSE_HEAT = 0.75;

/**
 * Heat that forces a breather after a chunk: INTENSE_HEAT, rising by up to
 * GEN_LATE_BREATHER_HEAT in the late game (late = lateRamp at the chunk start), so
 * fewer hard chunks get an automatic breather (the stress budget still applies).
 */
export function intenseHeat(late: number): number {
  return late > 0 ? INTENSE_HEAT + GEN_LATE_BREATHER_HEAT * late : INTENSE_HEAT;
}

/**
 * Pattern/chunk based level generator. Owns all generation state; one
 * instance per simulation (see `generatorFor` in worldGen.ts). Rows must be
 * requested in increasing order; requesting any other row restarts it.
 */
export class WorldGenerator {
  /** Next row expected by `generate`. */
  nextRow = INITIAL_EMPTY_ROWS;
  readonly chunk = new Chunk();
  /** Row index inside `chunk` of the next row to emit. */
  pos = 0;
  /** Path state at the end of the last *built* chunk. */
  private readonly st: PathState = { lane: START_LANE, lastShiftRow: FAR_PAST, lastDashRow: FAR_PAST };

  /** Safe-path lane of the most recently emitted row. */
  pathLane = START_LANE;
  /** Whether the most recently emitted row is a forced-dash row on the path. */
  pathDash = false;
  /** Pattern id of the most recently emitted row. */
  patternId = '';

  /**
   * Multiplier on powerup spawn weight/rate (RunModifiers.powerupWeightMult, 1 = unchanged).
   * Set by the sim before generating (see generateAhead in simulation.ts); survives reset().
   * With 1 every comparison/draw below is bit-identical to the unmodified generator.
   */
  powerupMult = 1;

  /** Read-only per-row bookkeeping for the last ROW_INFO_SIZE rows (balance tools / debugging). */
  private readonly infoRow = new Int32Array(ROW_INFO_SIZE).fill(-1);
  private readonly infoPattern = new Int16Array(ROW_INFO_SIZE);
  private readonly infoChunk = new Int32Array(ROW_INFO_SIZE);
  private readonly infoDash = new Uint8Array(ROW_INFO_SIZE);
  private readonly infoPath = new Int8Array(ROW_INFO_SIZE);

  private stress = 0;
  private forceBreather = false;
  private lastPattern = -1;
  private tutorialStep = 0;
  private lastPowerupRow = 0;

  /** Debug counters. */
  carvedCells = 0;
  chunksBuilt = 0;

  private readonly weights = new Float64Array(PATTERNS.length);
  private readonly rowBuf: BlockType[] = new Array<BlockType>(L).fill(B.EMPTY);

  reset(): void {
    this.nextRow = INITIAL_EMPTY_ROWS;
    this.pos = 0;
    this.chunk.n = 0;
    this.st.lane = START_LANE;
    this.st.lastShiftRow = FAR_PAST;
    this.st.lastDashRow = FAR_PAST;
    this.pathLane = START_LANE;
    this.pathDash = false;
    this.patternId = '';
    this.stress = 0;
    this.forceBreather = false;
    this.lastPattern = -1;
    this.tutorialStep = 0;
    this.lastPowerupRow = 0;
    this.carvedCells = 0;
    this.chunksBuilt = 0;
    this.infoRow.fill(-1);
  }

  /**
   * Read-only: which pattern produced `row` (index into PATTERNS, -1 if the row is
   * unknown / older than ROW_INFO_SIZE rows), the absolute row where its chunk starts,
   * the safe-path lane (-1 unknown), and whether the safe path crosses a forced-dash (CRACKED) cell on that row.
   */
  patternIndexAt(row: number): number {
    const i = ((row % ROW_INFO_SIZE) + ROW_INFO_SIZE) % ROW_INFO_SIZE;
    return this.infoRow[i] === row ? this.infoPattern[i] : -1;
  }
  chunkStartAt(row: number): number {
    const i = ((row % ROW_INFO_SIZE) + ROW_INFO_SIZE) % ROW_INFO_SIZE;
    return this.infoRow[i] === row ? this.infoChunk[i] : -1;
  }
  pathLaneAt(row: number): number {
    const i = ((row % ROW_INFO_SIZE) + ROW_INFO_SIZE) % ROW_INFO_SIZE;
    return this.infoRow[i] === row ? this.infoPath[i] : -1;
  }
  dashRowAt(row: number): boolean {
    const i = ((row % ROW_INFO_SIZE) + ROW_INFO_SIZE) % ROW_INFO_SIZE;
    return this.infoRow[i] === row && this.infoDash[i] === 1;
  }

  /** Generate `row` into `grid`. Rows above INITIAL_EMPTY_ROWS stay empty. */
  generate(grid: BlockGrid, row: number, ev: GameEvent, rng: Rng): void {
    if (row < INITIAL_EMPTY_ROWS) return;
    if (row !== this.nextRow) {
      this.reset();
      this.nextRow = row;
    }
    if (this.pos >= this.chunk.n) this.buildChunk(row, rng);

    const c = this.chunk;
    const r = this.pos;
    const buf = this.rowBuf;
    for (let l = 0; l < L; l++) buf[l] = c.cells[r * L + l] as BlockType;
    const pl = c.path[r];
    const dashRow = c.dash[r] === 1 && buf[pl] === B.CRACKED;

    this.applyEvent(buf, row, pl, dashRow, ev, rng);
    ensureTwoNonHard(buf, pl);

    grid.setRow(row, buf);
    this.pathLane = pl;
    this.pathDash = buf[pl] === B.CRACKED;
    this.patternId = c.patternId;
    const ri = ((row % ROW_INFO_SIZE) + ROW_INFO_SIZE) % ROW_INFO_SIZE;
    this.infoRow[ri] = row;
    this.infoPattern[ri] = c.patternIndex;
    this.infoChunk[ri] = c.startRow;
    this.infoDash[ri] = this.pathDash ? 1 : 0;
    this.infoPath[ri] = pl;
    this.pos++;
    this.nextRow = row + 1;
  }

  // -------------------------------------------------------------------------

  private pickPattern(c: Chunk, startRow: number, rng: Rng): number {
    if (startRow < TUTORIAL_END_ROW) {
      const p = TUTORIAL_SEQUENCE[Math.min(this.tutorialStep, TUTORIAL_SEQUENCE.length - 1)];
      this.tutorialStep++;
      return PATTERNS.indexOf(p);
    }
    if (this.forceBreather) return PATTERNS.indexOf(BREATHER);

    let total = 0;
    for (let i = 0; i < PATTERNS.length; i++) {
      const p = PATTERNS[i];
      let w = 0;
      if (!p.tutorial && startRow >= p.minRow) {
        w = Math.max(0, p.weight(c));
        if (i === this.lastPattern) w *= 0.15;
      }
      this.weights[i] = w;
      total += w;
    }
    let x = rng.next() * total;
    for (let i = 0; i < PATTERNS.length; i++) {
      x -= this.weights[i];
      if (x < 0 && this.weights[i] > 0) return i;
    }
    return PATTERNS.indexOf(BREATHER);
  }

  private buildChunk(startRow: number, rng: Rng): void {
    const c = this.chunk;
    const st = this.st;
    c.rng = rng;
    c.startRow = startRow;
    c.diff = difficulty(startRow);
    c.late = lateRamp(startRow);
    c.intensity = Math.min(1, Math.max(0, c.diff + (rng.next() - 0.5) * 0.4));
    c.heat = 0;
    c.gap = Math.min(MAX_SHIFT_GAP, minShiftGap(startRow + 24));
    c.firstShift = Math.max(0, st.lastShiftRow + c.gap - startRow);
    c.rowsSinceDash = startRow - st.lastDashRow;
    c.rowsSincePowerup = startRow - this.lastPowerupRow;
    c.powerupMult = this.powerupMult;
    c.powerupRow = -1;
    c.entryReal = st.lane;
    c.mirror = rng.next() < 0.5;
    c.entry = c.mirror ? L - 1 - st.lane : st.lane;

    const idx = this.pickPattern(c, startRow, rng);
    const def: PatternDef = PATTERNS[idx];
    c.patternIndex = idx;
    c.patternId = def.id;
    def.build(c);

    if (!solvePath(c, st, rng)) {
      this.carvedCells += carvePath(c, st);
    }
    // Background hazards; past GEN_LATE_START_ROW every non-breather pattern gets some and the rate keeps rising.
    const grit = def.breather ? 0 : (def.grit ?? 0) + GEN_LATE_GRIT_BASE * c.late;
    if (grit > 0) applyGrit(c, grit * c.diff * (0.6 + 0.8 * c.diff) * (1 + GEN_LATE_GRIT_BOOST * c.late));

    // Powerup bookkeeping (+ a guaranteed one on the path if long overdue).
    if (c.powerupRow >= 0) this.lastPowerupRow = c.powerupRow;
    else if (startRow >= GEN_POWERUP_MIN_ROW && (startRow + c.n - this.lastPowerupRow) * this.powerupMult > GEN_POWERUP_MAX_GAP) {
      const r = c.n - 1 - rng.int(Math.min(c.n, 3));
      const i = r * L + c.path[r];
      if (!isLethal(c.cells[i])) {
        c.cells[i] = pickPowerup(rng);
        this.lastPowerupRow = startRow + r;
      }
    }

    // Pacing: breathers after intense chunks or when stress accumulates.
    if (def.breather) {
      this.stress = 0;
      this.forceBreather = false;
    } else {
      this.stress += (c.heat * c.n) / 8;
      const budget = 3 + 3 * c.diff;
      this.forceBreather = startRow >= TUTORIAL_END_ROW && (c.heat >= intenseHeat(c.late) || this.stress >= budget);
    }
    this.lastPattern = idx;
    this.pos = 0;
    this.chunksBuilt++;
  }

  /** Event modifier pass on one row. Never makes the path cell lethal. */
  private applyEvent(buf: BlockType[], row: number, pl: number, dashRow: boolean, ev: GameEvent, rng: Rng): void {
    switch (ev) {
      case GameEvent.GEM_RUSH:
        for (let l = 0; l < L; l++) {
          const t = buf[l];
          if (t === B.SOFT && rng.next() < 0.5) buf[l] = B.GEM;
          else if (t === B.EMPTY && rng.next() < 0.3) buf[l] = B.GEM;
        }
        break;

      case GameEvent.TREASURE_POCKET: {
        for (let l = 0; l < L; l++) {
          const t = buf[l];
          if (t === B.HARD) {
            const x = rng.next();
            buf[l] = x < 0.06 ? B.HARD : x < 0.4 ? B.GEM : B.SOFT;
          } else if (t === B.CRACKED || t === B.LAVA) buf[l] = B.GEM;
          else if (t === B.SOFT && rng.next() < 0.3) buf[l] = B.GEM;
        }
        if (rng.next() < 0.1 * this.powerupMult) {
          const l = rng.int(L);
          if (!isLethal(buf[l]) && buf[l] !== B.TNT && !isPowerup(buf[l])) {
            buf[l] = pickPowerup(rng);
            this.lastPowerupRow = row;
          }
        }
        break;
      }

      case GameEvent.ROCK_RAIN: {
        if (dashRow) break;
        const p = 0.28 + 0.12 * difficulty(row);
        for (let l = 0; l < L; l++) {
          if (l === pl) continue;
          const t = buf[l];
          if ((t === B.SOFT || t === B.EMPTY || t === B.GEM) && rng.next() < p) buf[l] = B.HARD;
        }
        break;
      }

      case GameEvent.SPEED_TUNNEL:
        // SPEED_TUNNEL_MULT speed: thin out the hazards (dash walls stay intact).
        if (dashRow) break;
        for (let l = 0; l < L; l++) {
          const t = buf[l];
          if ((t === B.HARD || t === B.LAVA) && rng.next() < 0.7) buf[l] = B.SOFT;
        }
        break;

      default:
        break;
    }
  }
}

/** Old invariant: every row keeps >= 2 cells that are not HARD. Softens hard cells nearest the path. */
function ensureTwoNonHard(buf: BlockType[], pl: number): void {
  let ok = 0;
  for (let l = 0; l < L; l++) if (buf[l] !== B.HARD) ok++;
  for (let dist = 1; ok < 2 && dist < L; dist++) {
    for (let side = 0; side < 2 && ok < 2; side++) {
      const l = side === 0 ? pl - dist : pl + dist;
      if (l >= 0 && l < L && buf[l] === B.HARD) {
        buf[l] = B.SOFT;
        ok++;
      }
    }
  }
}
