import { createSim, stepSim, FIXED_DT, type SimInput } from '@/game/sim/simulation';
import { Rng } from '@/game/sim/rng';
import { IDENTITY_MODIFIERS, type RunModifiers } from '@/game/sim/modifiers';
import { inputMask, encodeReplay, type Replay, type ReplayEvent } from '@/game/net/replay';
import { RULES_VERSION } from '@/game/net/rulesVersion';
import { dailySeed } from '@/game/meta/daily';

export interface PlayOptions {
  seed?: number;
  inputSeed?: number;
  modifiers?: RunModifiers;
  mode?: 'normal' | 'daily';
  dateKey?: string;
  pPress?: number;
}

/** Play a full run (until game over) with seeded random input, like a client would record it. */
export function playRun(o: PlayOptions = {}) {
  const mode = o.mode ?? 'normal';
  const seed = mode === 'daily' ? dailySeed(o.dateKey!) : (o.seed ?? 1);
  const s = createSim(seed, { modifiers: o.modifiers ?? IDENTITY_MODIFIERS });
  const rng = new Rng(o.inputSeed ?? 1);
  const p = o.pPress ?? 0.03;
  const events: ReplayEvent[] = [];
  const input: SimInput = { moveLeft: false, moveRight: false, dash: false };
  while (!s.gameOver) {
    input.moveLeft = rng.chance(p);
    input.moveRight = rng.chance(p);
    input.dash = rng.chance(p / 2);
    const mask = inputMask(input);
    if (mask) events.push({ tick: s.tick + 1, mask });
    stepSim(FIXED_DT, input, s);
  }
  const replay: Replay = { rulesVersion: RULES_VERSION, mode, seed: s.seed, modifiers: { ...s.modifiers }, ticks: s.tick, events };
  if (mode === 'daily') replay.dateKey = o.dateKey;
  return { replay, text: encodeReplay(replay), score: Math.floor(s.score), depth: s.depth, gems: s.gems, ticks: s.tick };
}

/** Find `n` runs with pairwise distinct scores (sorted descending). */
export function distinctRuns(n: number, base: PlayOptions = {}) {
  const out: ReturnType<typeof playRun>[] = [];
  const seen = new Set<number>();
  for (let i = 1; out.length < n && i < 500; i++) {
    const r = playRun({ ...base, seed: (base.seed ?? 1000) + i, inputSeed: i });
    if (seen.has(r.score)) continue;
    seen.add(r.score);
    out.push(r);
  }
  return out.sort((a, b) => b.score - a.score);
}

export const uuid = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
