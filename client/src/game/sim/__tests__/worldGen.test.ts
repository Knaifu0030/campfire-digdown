import { describe, it, expect } from 'vitest';
import { BlockGrid } from '../grid';
import { Rng } from '../rng';
import { generateRow } from '../worldGen';
import { BlockType, GameEvent, LANE_COUNT, INITIAL_EMPTY_ROWS } from '../../constants';

const POWERUPS = [BlockType.POWERUP_SHIELD, BlockType.POWERUP_MAGNET, BlockType.POWERUP_SPEED];
const ROWS = 4000;

function rowTypes(g: BlockGrid, row: number): BlockType[] {
  const out: BlockType[] = [];
  for (let l = 0; l < LANE_COUNT; l++) out.push(g.get(l, row)?.type ?? BlockType.EMPTY);
  return out;
}

describe.each(Object.values(GameEvent))('generateRow with event %s', (ev) => {
  it('upholds row invariants over many rows', () => {
    const g = new BlockGrid();
    const rng = new Rng(2024);
    for (let row = 0; row < ROWS; row++) {
      generateRow(g, row, ev, rng);
      const types = rowTypes(g, row);
      if (row < INITIAL_EMPTY_ROWS) {
        expect(g.hasRow(row)).toBe(false);
        continue;
      }
      expect(g.hasRow(row)).toBe(true);
      expect(types.filter((t) => t !== BlockType.HARD).length).toBeGreaterThanOrEqual(2);
      if (ev !== GameEvent.TREASURE_POCKET && row <= 30) {
        for (const t of types) expect(POWERUPS).not.toContain(t);
      }
    }
  });

  it('is deterministic for a given seed', () => {
    const run = () => {
      const g = new BlockGrid();
      const rng = new Rng(55);
      const out: BlockType[][] = [];
      for (let row = 0; row < 200; row++) {
        generateRow(g, row, ev, rng);
        out.push(rowTypes(g, row));
      }
      return out;
    };
    expect(run()).toEqual(run());
  });
});

describe('generateRow content', () => {
  it('powerups do appear deep in the shaft', () => {
    const g = new BlockGrid();
    const rng = new Rng(1);
    let found = 0;
    for (let row = 31; row < 3000; row++) {
      generateRow(g, row, GameEvent.NONE, rng);
      found += rowTypes(g, row).filter((t) => POWERUPS.includes(t)).length;
    }
    expect(found).toBeGreaterThan(0);
  });

  it('gem rush yields more gems than the baseline', () => {
    const count = (ev: GameEvent) => {
      const g = new BlockGrid();
      const rng = new Rng(3);
      let n = 0;
      for (let row = 10; row < 1500; row++) {
        generateRow(g, row, ev, rng);
        n += rowTypes(g, row).filter((t) => t === BlockType.GEM).length;
      }
      return n;
    };
    expect(count(GameEvent.GEM_RUSH)).toBeGreaterThan(count(GameEvent.NONE) * 2);
  });

  it('rock rain yields more hard blocks than treasure pocket', () => {
    const count = (ev: GameEvent) => {
      const g = new BlockGrid();
      const rng = new Rng(3);
      let n = 0;
      for (let row = 10; row < 1500; row++) {
        generateRow(g, row, ev, rng);
        n += rowTypes(g, row).filter((t) => t === BlockType.HARD).length;
      }
      return n;
    };
    expect(count(GameEvent.ROCK_RAIN)).toBeGreaterThan(count(GameEvent.TREASURE_POCKET) * 3);
  });
});
