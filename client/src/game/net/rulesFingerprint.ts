/**
 * Rules fingerprint: a short hash of how the simulation + world generation
 * actually behave. RULES_VERSION (./rulesVersion.ts) stores the fingerprint the
 * game was released with; the `rulesVersion` test recomputes it and fails when
 * sim rules, generation or constants changed without updating RULES_VERSION,
 * printing the new value to paste in. The server also recomputes it at startup
 * and warns on a mismatch.
 *
 * Inputs (all deterministic):
 *   - a few seeds, each played with seeded random input for up to FP_TICKS steps,
 *     once with identity modifiers and once with every upgrade maxed plus a huge
 *     revive count (so the run survives long enough to cover speed ramp, lava,
 *     events and deep generation);
 *   - the generated shaft (rows 0..FP_ROWS) for two seeds.
 * Costs roughly 100-200 ms. Pure.
 */
import { createSim, stepSim, FIXED_DT, type SimState } from '../sim/simulation';
import { makeModifiers } from '../sim/modifiers';
import { Rng, deriveSeed } from '../sim/rng';
import { BlockGrid } from '../sim/grid';
import { WorldGenerator } from '../sim/gen/generator';
import { GameEvent, LANE_COUNT } from '../constants';

const FP_SEEDS = [1, 42, 20261130];
const FP_TICKS = 12_000;
const FP_ROWS = 2_500;
/** World event applied to each 100-row band of the generation check. */
const FP_EVENTS: GameEvent[] = [GameEvent.NONE, GameEvent.NONE, GameEvent.GEM_RUSH, GameEvent.NONE, GameEvent.ROCK_RAIN, GameEvent.TREASURE_POCKET];

class Fnv {
  h = 0x811c9dc5;
  h2 = 0x01000193 ^ 0x5bd1e995;
  add(s: string) {
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      this.h = Math.imul(this.h ^ c, 0x01000193);
      this.h2 = Math.imul(this.h2 ^ c, 0x5bd1e995) ^ (this.h2 >>> 15);
    }
    this.h = Math.imul(this.h ^ 0x2c, 0x01000193);
  }
  hex(): string {
    return (this.h >>> 0).toString(16).padStart(8, '0') + (this.h2 >>> 0).toString(16).padStart(8, '0').slice(0, 4);
  }
}

function digestState(f: Fnv, s: SimState) {
  const p = s.player;
  f.add(`${s.tick}|${s.score}|${s.depth}|${s.gems}|${s.bestCombo}|${s.combo}|${s.gameOver}|${s.revivesLeft}`);
  f.add(`${p.lane}|${p.y}|${p.visualX}|${p.speed}|${p.heat}|${p.alive}`);
  f.add(JSON.stringify(s.stats));
  f.add(JSON.stringify(s.powerups));
  f.add(JSON.stringify(s.worldEvent));
}

export function computeRulesFingerprint(): string {
  const f = new Fnv();
  const maxed = makeModifiers({
    magnetDurationBonus: 7.5, shieldDurationBonus: 15, drillDurationBonus: 2, dashCooldownReduction: 0.2,
    comboWindowBonus: 1, startShield: true, revives: 1e9, powerupWeightMult: 1.3, gemValueMult: 1.5,
  });
  for (const seed of FP_SEEDS) {
    for (const modifiers of [undefined, maxed]) {
      const s = createSim(seed, { modifiers });
      const rng = new Rng(deriveSeed(seed, 'fingerprint-input'));
      for (let i = 0; i < FP_TICKS && !s.gameOver; i++) {
        stepSim(FIXED_DT, { moveLeft: rng.chance(0.02), moveRight: rng.chance(0.02), dash: rng.chance(0.01) }, s);
        for (const e of s.events) f.add(e.type);
        if (i % 600 === 0) digestState(f, s);
      }
      digestState(f, s);
    }
  }
  for (const seed of FP_SEEDS.slice(0, 2)) {
    const rng = new Rng(deriveSeed(seed, 'world'));
    const gen = new WorldGenerator();
    const grid = new BlockGrid();
    for (let row = 0; row <= FP_ROWS; row++) {
      gen.generate(grid, row, FP_EVENTS[Math.floor(row / 100) % FP_EVENTS.length], rng);
      let line = '';
      for (let l = 0; l < LANE_COUNT; l++) line += String(grid.get(l, row)?.type ?? -1) + ',';
      f.add(line);
    }
  }
  return f.hex();
}
