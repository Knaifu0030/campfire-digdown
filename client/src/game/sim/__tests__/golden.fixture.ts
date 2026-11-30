/**
 * Golden-run fixture: a hand-built shaft (no world generation, so it is
 * independent of worldGen changes) played with seeded random input. The
 * fingerprint covers the full event stream and the pre-meta state fields.
 *
 * Rows are written just ahead of the player (the BlockGrid is a 128-row ring
 * buffer). The original fixture wrote all 600 rows up front, so only the last
 * 128 survived and the recorded run never touched a block; it was re-recorded
 * with the rows streamed in (and the current rules) when the combo/speed rules
 * changed. It proves that default / identity modifiers leave a run bit-identical.
 */
import { createSim, stepSim, FIXED_DT, type SimOptions, type SimState } from '../simulation';
import { Rng, seedFromString } from '../rng';
import { BlockType, LANE_COUNT } from '../../constants';

export function playGoldenRun(inputSeed: number, options?: SimOptions): string {
  const s: SimState = createSim(3, { ...options, pregenerate: false });
  s.grid.clear();
  s.generatedUpToRow = 100000;
  s.worldEvent.nextEventIn = 1e9;
  const types = [BlockType.SOFT, BlockType.CRACKED, BlockType.TNT, BlockType.LAVA, BlockType.GEM, BlockType.HARD,
    BlockType.POWERUP_DRILL, BlockType.POWERUP_SHIELD, BlockType.POWERUP_MAGNET, BlockType.POWERUP_SPEED];
  let filled = 2;
  const fillAhead = () => {
    for (; filled < 600 && filled <= s.player.lastCheckedRow + 60; filled++) {
      const r = filled;
      const row = new Array<BlockType>(LANE_COUNT).fill(BlockType.EMPTY);
      row[(r * 3) % LANE_COUNT] = types[r % types.length];
      row[(r * 5 + 1) % LANE_COUNT] = BlockType.GEM;
      if (r % 7 === 0) row[(r * 2 + 3) % LANE_COUNT] = BlockType.SOFT;
      s.grid.setRow(r, row);
    }
  };
  const rng = new Rng(inputSeed);
  const log: string[] = [];
  for (let i = 0; i < 8000 && !s.gameOver; i++) {
    fillAhead();
    stepSim(FIXED_DT, { moveLeft: rng.chance(0.03), moveRight: rng.chance(0.03), dash: rng.chance(0.02) }, s);
    if (s.events.length) log.push(`${s.tick}:${JSON.stringify(s.events)}`);
  }
  const st = s.stats;
  const legacy = {
    score: s.score, gems: s.gems, depth: s.depth, combo: s.combo, bestCombo: s.bestCombo, tick: s.tick,
    gameOver: s.gameOver, heat: s.player.heat, y: s.player.y, lane: s.player.lane,
    powerups: { ...s.powerups },
    stats: { blocksBroken: st.blocksBroken, gemsCollected: st.gemsCollected, nearMisses: st.nearMisses, crackedSmashed: st.crackedSmashed, tntExploded: st.tntExploded, powerupsCollected: st.powerupsCollected, maxSpeed: st.maxSpeed },
  };
  return `${log.length}/${s.tick}/${seedFromString(log.join('\n'))}/${seedFromString(JSON.stringify(legacy))}`;
}
