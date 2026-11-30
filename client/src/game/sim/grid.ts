import { BlockType, LANE_COUNT } from '../constants';

/** One cell of the shaft. Cells are pooled and reused; never hold on to one across steps. */
export interface BlockCell {
  type: BlockType;
  broken: boolean;
}

/**
 * Rows kept in memory at once. Must exceed GENERATE_AHEAD + REMOVE_BEHIND + a
 * margin for rows crossed within one step.
 */
export const GRID_ROW_CAPACITY = 128;

const NO_ROW = -0x7fffffff;

/**
 * Ring buffer of rows keyed by absolute row index. No allocations after
 * construction. Rows that were never generated (or were removed) read as empty.
 */
export class BlockGrid {
  readonly cells: BlockCell[];
  private readonly slotRow: Int32Array;

  constructor() {
    this.cells = new Array(GRID_ROW_CAPACITY * LANE_COUNT);
    for (let i = 0; i < this.cells.length; i++) {
      this.cells[i] = { type: BlockType.EMPTY, broken: false };
    }
    this.slotRow = new Int32Array(GRID_ROW_CAPACITY).fill(NO_ROW);
  }

  private slot(row: number): number {
    return ((row % GRID_ROW_CAPACITY) + GRID_ROW_CAPACITY) % GRID_ROW_CAPACITY;
  }

  clear(): void {
    this.slotRow.fill(NO_ROW);
    for (let i = 0; i < this.cells.length; i++) {
      this.cells[i].type = BlockType.EMPTY;
      this.cells[i].broken = false;
    }
  }

  hasRow(row: number): boolean {
    return this.slotRow[this.slot(row)] === row;
  }

  /**
   * The block at (lane,row), or undefined when there is none (empty cell,
   * row not generated/removed, or lane out of range). Broken blocks are
   * returned; check `broken`.
   */
  get(lane: number, row: number): BlockCell | undefined {
    if (lane < 0 || lane >= LANE_COUNT) return undefined;
    const s = this.slot(row);
    if (this.slotRow[s] !== row) return undefined;
    const cell = this.cells[s * LANE_COUNT + lane];
    return cell.type === BlockType.EMPTY ? undefined : cell;
  }

  /** Write a whole row (one BlockType per lane), replacing whatever used that slot. */
  setRow(row: number, types: ArrayLike<BlockType>): void {
    const s = this.slot(row);
    this.slotRow[s] = row;
    const base = s * LANE_COUNT;
    for (let lane = 0; lane < LANE_COUNT; lane++) {
      const cell = this.cells[base + lane];
      cell.type = types[lane];
      cell.broken = false;
    }
  }

  /** Forget every stored row with index < minRow. */
  removeRowsBelow(minRow: number): void {
    for (let s = 0; s < GRID_ROW_CAPACITY; s++) {
      const r = this.slotRow[s];
      if (r !== NO_ROW && r < minRow) this.slotRow[s] = NO_ROW;
    }
  }
}
