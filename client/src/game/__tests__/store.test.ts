import { describe, it, expect, beforeEach, vi } from 'vitest';
import { SAVE_KEY } from '../save';

function mockStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => (data.has(k) ? data.get(k)! : null),
    setItem: (k: string, v: string) => { data.set(k, v); },
  });
  return data;
}

describe('game store persistence', () => {
  beforeEach(() => { vi.resetModules(); vi.unstubAllGlobals(); });

  it('loads the saved bests and gem bank at startup', async () => {
    mockStorage({ [SAVE_KEY]: JSON.stringify({ version: 2, bestDepth: 80, bestScore: 700, totalGems: 12, runs: 4 }) });
    const { useGameStore } = await import('../useGameStore');
    expect(useGameStore.getState()).toMatchObject({ bestDepth: 80, bestScore: 700, totalGems: 12 });
  });

  it('treats a legacy highScore as the best depth', async () => {
    mockStorage({ [SAVE_KEY]: JSON.stringify({ version: 1, highScore: 80, totalGems: 0, runs: 0 }) });
    const { useGameStore } = await import('../useGameStore');
    expect(useGameStore.getState()).toMatchObject({ bestDepth: 80, bestScore: 0 });
  });

  it('endGame banks gems, bumps runs, saves both bests and flags new records', async () => {
    const data = mockStorage({ [SAVE_KEY]: JSON.stringify({ version: 2, bestDepth: 80, bestScore: 700, totalGems: 12, runs: 4 }) });
    const { useGameStore } = await import('../useGameStore');
    useGameStore.getState().startGame();
    useGameStore.setState({ depth: 100, score: 650, gems: 5 });
    useGameStore.getState().endGame();
    expect(useGameStore.getState()).toMatchObject({
      phase: 'gameover', bestDepth: 100, bestScore: 700, totalGems: 17, newBestDepth: true, newBestScore: false,
    });
    expect(JSON.parse(data.get(SAVE_KEY)!)).toMatchObject({ version: 3, bestDepth: 100, bestScore: 700, totalGems: 17, lifetimeGems: 17, runs: 5 });
  });

  it('a better score alone sets only newBestScore; endGame is not double counted', async () => {
    const data = mockStorage({ [SAVE_KEY]: JSON.stringify({ version: 2, bestDepth: 80, bestScore: 100, totalGems: 0, runs: 0 }) });
    const { useGameStore } = await import('../useGameStore');
    useGameStore.getState().startGame();
    useGameStore.setState({ depth: 30, score: 500, gems: 2 });
    useGameStore.getState().endGame();
    useGameStore.getState().endGame();
    expect(useGameStore.getState()).toMatchObject({ bestDepth: 80, bestScore: 500, newBestDepth: false, newBestScore: true });
    expect(JSON.parse(data.get(SAVE_KEY)!)).toMatchObject({ bestDepth: 80, bestScore: 500, totalGems: 2, runs: 1 });
  });

  it('startGame clears the per-run score/combo/heat fields and record flags', async () => {
    mockStorage();
    const { useGameStore } = await import('../useGameStore');
    useGameStore.setState({ score: 99, combo: 4, heat: 0.5, newBestScore: true });
    useGameStore.getState().startGame();
    expect(useGameStore.getState()).toMatchObject({ score: 0, combo: 0, multiplier: 1, heat: 0, newBestScore: false });
  });
});
