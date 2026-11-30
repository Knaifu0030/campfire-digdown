import { describe, it, expect } from 'vitest';
import { encodeReplay, decodeReplay, createReplaySimulation, type Replay } from '@/game/net/replay';
import { IDENTITY_MODIFIERS, makeModifiers } from '@/game/sim/modifiers';
import { getRunModifiers, UPGRADE_IDS, UPGRADES } from '@/game/meta/upgrades';
import { defaultSave } from '@/game/save';
import { dailySeed } from '@/game/meta/daily';
import { Rng } from '@/game/sim/rng';
import { decodeAndCheck, simulateChecked, verifyReplay, canonicalLegalModifiers, VerifyError } from '../verify';
import { playRun } from './helpers';

const NOW = new Date('2026-11-30T10:00:00Z');

async function expectCode(p: Promise<unknown> | (() => unknown), code: string) {
  try {
    await (typeof p === 'function' ? p() : p);
  } catch (e) {
    expect(e).toBeInstanceOf(VerifyError);
    expect((e as VerifyError).code).toBe(code);
    return;
  }
  throw new Error(`expected ${code}`);
}

describe('server verification', () => {
  it('re-simulates and returns its own numbers', async () => {
    const run = playRun({ seed: 5, inputSeed: 5 });
    const v = await verifyReplay(run.text, NOW);
    expect(v.summary).toMatchObject({ score: run.score, depth: run.depth, gems: run.gems, ticks: run.ticks, gameOver: true });
    expect(v.board).toBe('all-time');
    expect(v.date).toBe('');
  });

  it('tampered inputs / seed / modifiers produce a different server score (or a rejection)', async () => {
    const run = playRun({ seed: 8, inputSeed: 8, pPress: 0.02 });
    const base = (await verifyReplay(run.text, NOW)).summary;
    const variants: Replay[] = [
      { ...run.replay, events: run.replay.events.slice(0, Math.floor(run.replay.events.length / 2)) },
      { ...run.replay, seed: run.replay.seed ^ 1 },
      { ...run.replay, modifiers: makeModifiers({ startShield: true, shieldDurationBonus: 15 }) },
    ];
    for (const v of variants) {
      try {
        const out = (await verifyReplay(encodeReplay(v), NOW)).summary;
        expect([out.score, out.depth, out.ticks]).not.toEqual([base.score, base.depth, base.ticks]);
      } catch (e) {
        expect(['tick_mismatch', 'run_incomplete']).toContain((e as VerifyError).code);
      }
    }
  });

  it('accepts every modifier set the upgrade table can produce, and canonicalises -0', () => {
    const rng = new Rng(3);
    for (let i = 0; i < 200; i++) {
      const upgrades = { ...defaultSave().upgrades };
      for (const id of UPGRADE_IDS) upgrades[id] = rng.int(UPGRADES[id].maxLevel + 1);
      const m = getRunModifiers({ ...defaultSave(), upgrades });
      expect(canonicalLegalModifiers(m)).toEqual(m);
    }
    const neg = canonicalLegalModifiers({ ...IDENTITY_MODIFIERS, comboWindowBonus: -0 })!;
    expect(Object.is(neg.comboWindowBonus, 0)).toBe(true);
  });

  it.each([
    ['revives 2', { revives: 2 }],
    ['shield bonus above max', { shieldDurationBonus: 16 }],
    ['speed burst bonus (no such upgrade)', { speedBurstDurationBonus: 1 }],
    ['negative magnet', { magnetDurationBonus: -1.5 }],
    ['off-grid dash reduction', { dashCooldownReduction: 0.07 }],
    ['powerup weight above max', { powerupWeightMult: 2 }],
  ])('rejects illegal modifiers: %s', async (_n, patch) => {
    const run = playRun({ seed: 9, modifiers: makeModifiers(patch) });
    await expectCode(() => decodeAndCheck(run.text, NOW), 'illegal_modifiers');
  });

  it('daily: right seed + identity modifiers + today/yesterday only', async () => {
    const today = playRun({ mode: 'daily', dateKey: '2026-11-30', inputSeed: 2 });
    const v = await verifyReplay(today.text, NOW);
    expect(v).toMatchObject({ board: 'daily', date: '2026-11-30' });
    const yesterday = playRun({ mode: 'daily', dateKey: '2026-11-29', inputSeed: 2 });
    expect((await verifyReplay(yesterday.text, NOW)).date).toBe('2026-11-29');

    const stale = playRun({ mode: 'daily', dateKey: '2026-11-28', inputSeed: 2 });
    await expectCode(() => decodeAndCheck(stale.text, NOW), 'daily_date_out_of_range');
    const future = playRun({ mode: 'daily', dateKey: '2026-12-01', inputSeed: 2 });
    await expectCode(() => decodeAndCheck(future.text, NOW), 'daily_date_out_of_range');

    const wrongSeed = encodeReplay({ ...today.replay, seed: dailySeed('2026-11-29') });
    await expectCode(() => decodeAndCheck(wrongSeed, NOW), 'daily_seed_mismatch');
    const upgraded = encodeReplay({ ...today.replay, modifiers: makeModifiers({ revives: 1 }) });
    await expectCode(() => decodeAndCheck(upgraded, NOW), 'illegal_modifiers');
  });

  it('rejects a different rules version', async () => {
    const run = playRun({ seed: 3 });
    await expectCode(() => decodeAndCheck(encodeReplay({ ...run.replay, rulesVersion: 'old-rules' }), NOW), 'rules_version_mismatch');
  });

  it('rejects runs that did not end, and runs that claim extra ticks', async () => {
    const run = playRun({ seed: 4, inputSeed: 4 });
    const cut = { ...run.replay, ticks: run.ticks - 200, events: run.replay.events.filter((e) => e.tick <= run.ticks - 200) };
    await expectCode(verifyReplay(encodeReplay(cut), NOW), 'run_incomplete');
    await expectCode(verifyReplay(encodeReplay({ ...run.replay, ticks: run.ticks + 50 }), NOW), 'tick_mismatch');
  });

  it('rejects truncated, garbage and oversize payloads', async () => {
    const run = playRun({ seed: 6 });
    await expectCode(() => decodeAndCheck(run.text.slice(0, 20), NOW), 'replay_malformed');
    await expectCode(() => decodeAndCheck('%%%%', NOW), 'replay_malformed');
    await expectCode(() => decodeAndCheck(123, NOW), 'replay_malformed');
    await expectCode(() => decodeAndCheck('A'.repeat(60_000), NOW), 'replay_too_large');
  });

  it('the replay hash ignores byte-level variants of the same run', () => {
    const run = playRun({ seed: 12 });
    const a = decodeAndCheck(run.text, NOW);
    const b = decodeAndCheck(encodeReplay({ ...run.replay, modifiers: { ...run.replay.modifiers, comboWindowBonus: -0 } }), NOW);
    expect(b.replayHash).toBe(a.replayHash);
  });

  it('no-op input changes keep the result hash (so a copied run cannot be re-claimed)', async () => {
    const run = playRun({ seed: 13, inputSeed: 13 });
    // An extra input during the death animation changes the bytes but not the run.
    const deathTick = run.ticks - 5;
    const extra = { ...run.replay, events: [...run.replay.events.filter((e) => e.tick < deathTick), { tick: deathTick, mask: 1 }] };
    const a = await verifyReplay(run.text, NOW);
    const b = await verifyReplay(encodeReplay(extra), NOW);
    expect(b.replayHash).not.toBe(a.replayHash);
    expect(b.resultHash).toBe(a.resultHash);
  });
});

describe('verification timing', () => {
  it('reports ms to verify 1, 5 and 10 minute replays', async () => {
    // A legal random run dies within seconds, so time the same chunked re-simulation
    // path with an immortal run (huge revive count, bypassing the legality check).
    const lines: string[] = [];
    for (const minutes of [1, 5, 10]) {
      const ticks = minutes * 60 * 120;
      const replay: Replay = {
        ...playRun({ seed: 1 }).replay,
        modifiers: makeModifiers({ revives: 1e5 }),
        ticks,
        events: Array.from({ length: Math.floor(ticks / 40) }, (_, i) => ({ tick: 1 + i * 40, mask: 1 + (i % 7) })),
      };
      decodeReplay(encodeReplay(replay));
      const checked = { replay, board: 'all-time' as const, date: '', replayHash: 'x' };
      // Measure only the simulation part: simulateChecked expects a game over, which an immortal run never reaches.
      const t0 = performance.now();
      const sim = createReplaySimulation(replay);
      let chunks = 0;
      let longest = 0;
      for (;;) {
        const c0 = performance.now();
        const done = sim.step(4000);
        longest = Math.max(longest, performance.now() - c0);
        chunks++;
        if (done) break;
        await new Promise((r) => setImmediate(r));
      }
      const ms = performance.now() - t0;
      expect(sim.finish().ticks).toBe(ticks);
      lines.push(`${minutes} min (${ticks} ticks): ${ms.toFixed(0)} ms total, ${chunks} chunks, longest chunk ${longest.toFixed(1)} ms`);
      await expect(simulateChecked(checked)).rejects.toMatchObject({ code: 'run_incomplete' });
    }
    console.log(`[verify timing]\n  ${lines.join('\n  ')}`);
  }, 60_000);
});
