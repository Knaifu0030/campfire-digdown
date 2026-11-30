import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createSim, stepSim, FIXED_DT, type SimInput } from '../../sim/simulation';
import { Rng } from '../../sim/rng';
import { IDENTITY_MODIFIERS, makeModifiers, type RunModifiers } from '../../sim/modifiers';
import { getRunModifiers, UPGRADE_IDS, UPGRADES } from '../../meta/upgrades';
import { dailySeed } from '../../meta/daily';
import { SAVE_KEY, defaultSave, type SaveData } from '../../save';
import {
  encodeReplay,
  decodeReplay,
  simulateReplay,
  inputMask,
  bytesToBase64Url,
  base64UrlToBytes,
  REPLAY_LIMITS,
  ReplayError,
  type Replay,
  type ReplayEvent,
} from '../replay';
import { RULES_VERSION } from '../rulesVersion';

function mockStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => (data.has(k) ? data.get(k)! : null),
    setItem: (k: string, v: string) => {
      data.set(k, v);
    },
    removeItem: (k: string) => {
      data.delete(k);
    },
  });
  return data;
}

/** Play a run directly with the sim and record it the way the recorder does. */
function playRandom(seed: number, inputSeed: number, modifiers: RunModifiers = { ...IDENTITY_MODIFIERS }, pPress = 0.03, maxTicks = 40_000) {
  const s = createSim(seed, { modifiers });
  const rng = new Rng(inputSeed);
  const events: ReplayEvent[] = [];
  const input: SimInput = { moveLeft: false, moveRight: false, dash: false };
  while (!s.gameOver && s.tick < maxTicks) {
    input.moveLeft = rng.chance(pPress);
    input.moveRight = rng.chance(pPress);
    input.dash = rng.chance(pPress / 2);
    const mask = inputMask(input);
    if (mask) events.push({ tick: s.tick + 1, mask });
    stepSim(FIXED_DT, input, s);
  }
  const replay: Replay = { rulesVersion: RULES_VERSION, mode: 'normal', seed: s.seed, modifiers: { ...s.modifiers }, ticks: s.tick, events };
  return { s, replay };
}

function randomLegalModifiers(rng: Rng): RunModifiers {
  const upgrades = {} as SaveData['upgrades'];
  for (const id of UPGRADE_IDS) upgrades[id] = rng.int(UPGRADES[id].maxLevel + 1);
  return getRunModifiers({ ...defaultSave(), upgrades });
}

describe('replay encoding', () => {
  it('round-trips base64url for all lengths', () => {
    for (let n = 0; n < 40; n++) {
      const b = new Uint8Array(n).map((_, i) => (i * 37 + n) & 0xff);
      expect(Array.from(base64UrlToBytes(bytesToBase64Url(b)))).toEqual(Array.from(b));
    }
  });

  it('encode -> decode is the identity (normal and daily)', () => {
    const { replay } = playRandom(7, 1);
    expect(decodeReplay(encodeReplay(replay))).toEqual(replay);
    const daily: Replay = { ...replay, mode: 'daily', dateKey: '2026-11-30', seed: dailySeed('2026-11-30') };
    expect(decodeReplay(encodeReplay(daily))).toEqual(daily);
  });

  it('a busy 5-minute run stays far below 20 KB', () => {
    const rng = new Rng(5);
    const events: ReplayEvent[] = [];
    // ~6 presses per second for 5 minutes, which is more than a human does.
    for (let t = 1; t <= 36_000; t += 10 + rng.int(20)) events.push({ tick: t, mask: 1 + rng.int(7) });
    const text = encodeReplay({ rulesVersion: RULES_VERSION, mode: 'normal', seed: 123, modifiers: { ...IDENTITY_MODIFIERS }, ticks: 36_000, events });
    expect(text.length).toBeLessThan(8_000);
  });

  const valid = () => encodeReplay(playRandom(11, 2).replay);

  it.each([
    ['empty', ''],
    ['bad character', valid().slice(0, -1) + '*'],
    ['truncated', valid().slice(0, -3)],
    ['trailing bytes', bytesToBase64Url(new Uint8Array([...base64UrlToBytes(valid()), 0]))],
    ['bad magic', 'AAAA'],
  ])('rejects malformed replays: %s', (_name, text) => {
    expect(() => decodeReplay(text)).toThrow(ReplayError);
  });

  it('rejects oversize replays and caps', () => {
    expect(() => decodeReplay('A'.repeat(REPLAY_LIMITS.maxEncodedLength + 4))).toThrowError(/too large/);
    const base = playRandom(11, 2).replay;
    expect(() => encodeReplay({ ...base, ticks: REPLAY_LIMITS.maxTicks + 1 })).toThrow(ReplayError);
    expect(() => encodeReplay({ ...base, events: [{ tick: 5, mask: 1 }, { tick: 5, mask: 2 }] })).toThrow(/increasing/);
    expect(() => encodeReplay({ ...base, events: [{ tick: 5, mask: 0 }] })).toThrow(/mask/);
    expect(() => encodeReplay({ ...base, events: [{ tick: base.ticks + 1, mask: 1 }] })).toThrow();
    expect(() => encodeReplay({ ...base, modifiers: { ...base.modifiers, revives: Number.NaN } })).toThrow(/modifiers/);
    expect(() => encodeReplay({ ...base, mode: 'daily', dateKey: '2026-02-31' })).toThrow(/date/);
  });
});

describe('re-simulation reproduces runs bit-for-bit', () => {
  it('property: many seeds, random input streams and legal modifiers', () => {
    const rng = new Rng(99);
    for (let i = 0; i < 60; i++) {
      const mods = i % 3 === 0 ? { ...IDENTITY_MODIFIERS } : randomLegalModifiers(rng);
      const { s, replay } = playRandom(rng.int(0xffffffff), rng.int(1e9), mods, 0.005 + rng.next() * 0.08);
      const decoded = decodeReplay(encodeReplay(replay));
      const sum = simulateReplay(decoded);
      expect(sum).toMatchObject({ score: Math.floor(s.score), depth: s.depth, gems: s.gems, bestCombo: s.bestCombo, ticks: s.tick, gameOver: s.gameOver });
      expect(sum.gameOver).toBe(true);
    }
  });

  it('differs when the inputs, seed or modifiers are changed', () => {
    const { replay } = playRandom(31337, 4, { ...IDENTITY_MODIFIERS }, 0.02);
    const base = simulateReplay(replay);
    const fewer = simulateReplay({ ...replay, events: replay.events.filter((_, i) => i % 2 === 0), ticks: REPLAY_LIMITS.maxTicks });
    const otherSeed = simulateReplay({ ...replay, seed: replay.seed + 1, ticks: REPLAY_LIMITS.maxTicks });
    const shielded = simulateReplay({ ...replay, modifiers: makeModifiers({ startShield: true, shieldDurationBonus: 15 }), ticks: REPLAY_LIMITS.maxTicks });
    for (const other of [fewer, otherSeed, shielded]) {
      expect([other.score, other.ticks, other.depth]).not.toEqual([base.score, base.ticks, base.depth]);
    }
  });
});

describe('recording through session.ts', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.unstubAllGlobals();
  });

  async function playSessionRun(mode: 'normal' | 'daily', seed: number, inputSeed: number, save?: Partial<SaveData>) {
    const data = mockStorage(save ? { [SAVE_KEY]: JSON.stringify({ ...defaultSave(), ...save }) } : {});
    const session = await import('../../session');
    const { useGameStore } = await import('../../useGameStore');
    const { sim } = await import('../../sim/simulation');
    const net = await import('..');
    session.startRun({ mode, seed, now: new Date('2026-11-30T12:00:00Z') });
    useGameStore.getState().startGame();
    const rng = new Rng(inputSeed);
    let ended = false;
    for (let frame = 0; frame < 200_000 && !ended; frame++) {
      // Irregular frame times (incl. frames with no step and frames with several) exercise the input latch.
      const dt = rng.chance(0.1) ? rng.range(0.03, 0.08) : rng.range(0.002, 0.02);
      ended = session.advanceSim(dt, { moveLeft: rng.chance(0.04), moveRight: rng.chance(0.04), dash: rng.chance(0.015) });
    }
    expect(ended).toBe(true);
    const summary = session.finishRun();
    expect(summary).not.toBeNull();
    const pending = JSON.parse(data.get(net.PENDING_KEY)!);
    expect(pending).toHaveLength(1);
    expect(net.useNetStore.getState().status).toBe('needs-name');
    return { sim, summary: summary!, replay: decodeReplay(pending[0].replay), claimed: pending[0].claimed };
  }

  it('normal run with upgrades: encode -> decode -> simulate gives identical results', async () => {
    for (const [seed, inputSeed] of [[1, 1], [2024, 7], [77, 3]]) {
      const upgrades = { ...defaultSave().upgrades, magnetDuration: 3, shieldDuration: 5, headStart: 1, revive: 1, luckyDig: 2, dashCooldown: 4 };
      const { sim, summary, replay, claimed } = await playSessionRun('normal', seed, inputSeed, { upgrades });
      expect(replay.mode).toBe('normal');
      expect(replay.modifiers).toEqual(sim.modifiers);
      expect(replay.modifiers.revives).toBe(1);
      const out = simulateReplay(replay);
      expect(out).toMatchObject({ score: summary.score, depth: summary.depth, bestCombo: summary.bestCombo, gems: sim.gems, ticks: sim.tick, gameOver: true });
      expect(claimed).toEqual({ score: summary.score, depth: summary.depth });
      vi.resetModules();
    }
  });

  it('daily run records the date key, daily seed and identity modifiers', async () => {
    const { sim, summary, replay } = await playSessionRun('daily', 0, 9, { upgrades: { ...defaultSave().upgrades, revive: 1 } });
    expect(replay).toMatchObject({ mode: 'daily', dateKey: '2026-11-30', seed: dailySeed('2026-11-30'), modifiers: { ...IDENTITY_MODIFIERS } });
    expect(simulateReplay(replay)).toMatchObject({ score: summary.score, depth: summary.depth, ticks: sim.tick });
  });
});
