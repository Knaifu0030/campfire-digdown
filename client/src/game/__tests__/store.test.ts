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

  it('loads the saved high score and gem bank at startup', async () => {
    mockStorage({ [SAVE_KEY]: JSON.stringify({ version: 1, highScore: 80, totalGems: 12, runs: 4 }) });
    const { useGameStore } = await import('../useGameStore');
    expect(useGameStore.getState().highScore).toBe(80);
    expect(useGameStore.getState().totalGems).toBe(12);
  });

  it('endGame banks gems, bumps runs, saves the best depth', async () => {
    const data = mockStorage({ [SAVE_KEY]: JSON.stringify({ version: 1, highScore: 80, totalGems: 12, runs: 4 }) });
    const { useGameStore } = await import('../useGameStore');
    useGameStore.getState().startGame();
    useGameStore.setState({ depth: 100, gems: 5 });
    useGameStore.getState().endGame();
    expect(useGameStore.getState()).toMatchObject({ phase: 'gameover', highScore: 100, totalGems: 17 });
    expect(JSON.parse(data.get(SAVE_KEY)!)).toEqual({ version: 1, highScore: 100, totalGems: 17, runs: 5 });
  });

  it('a worse run keeps the high score and endGame is not double counted', async () => {
    const data = mockStorage({ [SAVE_KEY]: JSON.stringify({ version: 1, highScore: 80, totalGems: 0, runs: 0 }) });
    const { useGameStore } = await import('../useGameStore');
    useGameStore.getState().startGame();
    useGameStore.setState({ depth: 30, gems: 2 });
    useGameStore.getState().endGame();
    useGameStore.getState().endGame();
    expect(useGameStore.getState().highScore).toBe(80);
    expect(JSON.parse(data.get(SAVE_KEY)!)).toMatchObject({ highScore: 80, totalGems: 2, runs: 1 });
  });
});
