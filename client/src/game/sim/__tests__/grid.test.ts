import { describe, it, expect } from 'vitest';
import { BlockGrid, GRID_ROW_CAPACITY } from '../grid';
import { BlockType, LANE_COUNT } from '../../constants';

const row = (t: BlockType) => new Array<BlockType>(LANE_COUNT).fill(t);

describe('BlockGrid', () => {
  it('reads as empty before anything is set', () => {
    const g = new BlockGrid();
    expect(g.hasRow(0)).toBe(false);
    expect(g.get(0, 0)).toBeUndefined();
  });

  it('setRow / get round-trips per lane; EMPTY cells read undefined', () => {
    const g = new BlockGrid();
    const types = [BlockType.SOFT, BlockType.HARD, BlockType.GEM, BlockType.EMPTY,
      BlockType.POWERUP_SHIELD, BlockType.POWERUP_MAGNET, BlockType.POWERUP_SPEED];
    g.setRow(10, types);
    expect(g.hasRow(10)).toBe(true);
    for (let l = 0; l < LANE_COUNT; l++) {
      if (types[l] === BlockType.EMPTY) expect(g.get(l, 10)).toBeUndefined();
      else expect(g.get(l, 10)?.type).toBe(types[l]);
    }
  });

  it('out-of-range lanes return undefined', () => {
    const g = new BlockGrid();
    g.setRow(0, row(BlockType.SOFT));
    expect(g.get(-1, 0)).toBeUndefined();
    expect(g.get(LANE_COUNT, 0)).toBeUndefined();
  });

  it('setRow clears the broken flag of the reused cell', () => {
    const g = new BlockGrid();
    g.setRow(3, row(BlockType.SOFT));
    g.get(2, 3)!.broken = true;
    g.setRow(3, row(BlockType.SOFT));
    expect(g.get(2, 3)!.broken).toBe(false);
  });

  it('ring wraparound: a row GRID_ROW_CAPACITY later evicts the old one', () => {
    const g = new BlockGrid();
    g.setRow(5, row(BlockType.SOFT));
    g.setRow(5 + GRID_ROW_CAPACITY, row(BlockType.HARD));
    expect(g.hasRow(5)).toBe(false);
    expect(g.get(0, 5)).toBeUndefined();
    expect(g.get(0, 5 + GRID_ROW_CAPACITY)?.type).toBe(BlockType.HARD);
  });

  it('distinct rows within capacity do not collide', () => {
    const g = new BlockGrid();
    for (let r = 0; r < GRID_ROW_CAPACITY; r++) g.setRow(r, row(r % 2 ? BlockType.SOFT : BlockType.HARD));
    for (let r = 0; r < GRID_ROW_CAPACITY; r++) {
      expect(g.get(1, r)?.type).toBe(r % 2 ? BlockType.SOFT : BlockType.HARD);
    }
  });

  it('handles negative row indices', () => {
    const g = new BlockGrid();
    g.setRow(-1, row(BlockType.GEM));
    expect(g.get(0, -1)?.type).toBe(BlockType.GEM);
    expect(g.get(0, GRID_ROW_CAPACITY - 1)).toBeUndefined();
  });

  it('removeRowsBelow forgets only rows < minRow', () => {
    const g = new BlockGrid();
    for (let r = 0; r < 10; r++) g.setRow(r, row(BlockType.SOFT));
    g.removeRowsBelow(6);
    for (let r = 0; r < 6; r++) expect(g.hasRow(r)).toBe(false);
    for (let r = 6; r < 10; r++) expect(g.hasRow(r)).toBe(true);
  });

  it('clear() empties everything', () => {
    const g = new BlockGrid();
    g.setRow(0, row(BlockType.SOFT));
    g.clear();
    expect(g.hasRow(0)).toBe(false);
    expect(g.get(0, 0)).toBeUndefined();
  });
});
