import { describe, it, expect } from 'vitest';
import { BlockGrid } from '../grid';
import { Rng, deriveSeed } from '../rng';
import { generateRow, generatorFor, WorldGenerator } from '../worldGen';
import { createSim } from '../simulation';
import { BlockType, GameEvent, LANE_COUNT } from '../../constants';

const B = BlockType;
const isPowerup = (t: number) =>
  t === B.POWERUP_SHIELD || t === B.POWERUP_MAGNET || t === B.POWERUP_SPEED || t === B.POWERUP_DRILL;

/** Generate rows [0, n) with the given powerup multiplier; returns the rows and the powerup count. */
function gen(seed: number, n: number, mult: number | undefined): { rows: string[]; powerups: number } {
  const grid = new BlockGrid();
  const rng = new Rng(deriveSeed(seed, 'world'));
  const g = new WorldGenerator();
  if (mult !== undefined) g.powerupMult = mult;
  const rows: string[] = [];
  let powerups = 0;
  for (let r = 0; r < n; r++) {
    generateRow(grid, r, GameEvent.NONE, rng, g);
    let s = '';
    for (let l = 0; l < LANE_COUNT; l++) {
      const t = grid.get(l, r)?.type ?? B.EMPTY;
      s += String.fromCharCode(48 + t);
      if (isPowerup(t)) powerups++;
    }
    rows.push(s);
  }
  return { rows, powerups };
}

describe('luckyDig / powerupWeightMult', () => {
  it('mult 1 is bit-identical to the default generator', () => {
    for (const seed of [1, 7, 99, 2024]) {
      expect(gen(seed, 800, 1).rows).toEqual(gen(seed, 800, undefined).rows);
    }
  });

  it('mult 1.3 yields measurably more powerups over many rows', () => {
    let base = 0;
    let lucky = 0;
    for (let seed = 1; seed <= 60; seed++) {
      base += gen(seed, 1200, 1).powerups;
      lucky += gen(seed, 1200, 1.3).powerups;
    }
    expect(base).toBeGreaterThan(300); // sanity: there are powerups at all
    expect(lucky).toBeGreaterThan(base * 1.1);
  });

  it('more upgrade levels give more powerups (monotone)', () => {
    const total = (m: number) => {
      let n = 0;
      for (let seed = 1; seed <= 60; seed++) n += gen(seed, 1200, m).powerups;
      return n;
    };
    const a = total(1);
    const b = total(1.1);
    const c = total(1.3);
    expect(b).toBeGreaterThan(a);
    expect(c).toBeGreaterThan(b);
  });

  it('the sim pushes state.modifiers.powerupWeightMult into the generator', () => {
    const plain = createSim(5);
    expect(generatorFor(plain.rng.world).powerupMult).toBe(1);
    const lucky = createSim(5, { modifiers: { powerupWeightMult: 1.3 } });
    expect(generatorFor(lucky.rng.world).powerupMult).toBe(1.3);
  });

  it('an identity-modifier sim builds the same opening rows as one without modifiers', () => {
    const a = createSim(11);
    const b = createSim(11, { modifiers: { powerupWeightMult: 1 } });
    for (let r = 0; r < 40; r++) {
      for (let l = 0; l < LANE_COUNT; l++) {
        expect(b.grid.get(l, r)?.type).toBe(a.grid.get(l, r)?.type);
      }
    }
  });
});
