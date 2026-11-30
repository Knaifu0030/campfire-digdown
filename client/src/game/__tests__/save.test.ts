import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { loadSave, updateSave, defaultSave, SAVE_KEY } from '../save';

function mockStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  const storage = {
    getItem: vi.fn((k: string) => (data.has(k) ? data.get(k)! : null)),
    setItem: vi.fn((k: string, v: string) => { data.set(k, v); }),
    removeItem: vi.fn((k: string) => { data.delete(k); }),
  };
  vi.stubGlobal('localStorage', storage);
  return { data, storage };
}

afterEach(() => vi.unstubAllGlobals());

describe('save', () => {
  it('uses the documented key', () => {
    expect(SAVE_KEY).toBe('digdown.save.v1');
  });

  describe('with working storage', () => {
    beforeEach(() => { mockStorage(); });

    it('returns defaults when nothing is saved', () => {
      expect(loadSave()).toEqual({ version: 2, bestDepth: 0, bestScore: 0, totalGems: 0, runs: 0 });
    });

    it('updateSave persists and merges patches', () => {
      updateSave({ bestDepth: 120, bestScore: 900 });
      updateSave({ totalGems: 7, runs: 1 });
      expect(loadSave()).toEqual({ version: 2, bestDepth: 120, bestScore: 900, totalGems: 7, runs: 1 });
    });

    it('updateSave returns the new save and stores JSON under the key', () => {
      const { data } = mockStorage();
      const r = updateSave({ runs: 2 });
      expect(r.runs).toBe(2);
      expect(JSON.parse(data.get(SAVE_KEY)!)).toEqual(r);
    });
  });

  it('falls back to defaults on corrupt JSON', () => {
    mockStorage({ [SAVE_KEY]: '{not json' });
    expect(loadSave()).toEqual(defaultSave());
  });

  it('recovers from corrupt JSON on the next update', () => {
    const { data } = mockStorage({ [SAVE_KEY]: '}}}' });
    updateSave({ bestDepth: 5 });
    expect(JSON.parse(data.get(SAVE_KEY)!).bestDepth).toBe(5);
  });

  it.each([['null'], ['42'], ['"str"'], ['[1,2]']])('rejects non-object JSON %s', (json) => {
    mockStorage({ [SAVE_KEY]: json });
    expect(loadSave()).toEqual(defaultSave());
  });

  it('sanitises bad field types and values', () => {
    mockStorage({ [SAVE_KEY]: JSON.stringify({ version: 99, bestDepth: 'x', bestScore: -4, totalGems: -5, runs: 3.9 }) });
    expect(loadSave()).toEqual({ version: 2, bestDepth: 0, bestScore: 0, totalGems: 0, runs: 3 });
  });

  it('keeps valid fields when others are missing', () => {
    mockStorage({ [SAVE_KEY]: JSON.stringify({ bestScore: 50 }) });
    expect(loadSave()).toEqual({ version: 2, bestDepth: 0, bestScore: 50, totalGems: 0, runs: 0 });
  });

  it('migrates a v1 save: highScore becomes bestDepth, score starts at 0', () => {
    mockStorage({ [SAVE_KEY]: JSON.stringify({ version: 1, highScore: 321, totalGems: 9, runs: 4 }) });
    expect(loadSave()).toEqual({ version: 2, bestDepth: 321, bestScore: 0, totalGems: 9, runs: 4 });
  });

  it('a migrated save is rewritten in the v2 shape on the next update', () => {
    const { data } = mockStorage({ [SAVE_KEY]: JSON.stringify({ version: 1, highScore: 40, totalGems: 1, runs: 1 }) });
    updateSave({ bestScore: 10 });
    const stored = JSON.parse(data.get(SAVE_KEY)!);
    expect(stored).toEqual({ version: 2, bestDepth: 40, bestScore: 10, totalGems: 1, runs: 1 });
    expect(stored).not.toHaveProperty('highScore');
  });

  it('prefers bestDepth over a stale highScore when both exist', () => {
    mockStorage({ [SAVE_KEY]: JSON.stringify({ highScore: 10, bestDepth: 20 }) });
    expect(loadSave().bestDepth).toBe(20);
  });

  it('never throws when storage methods throw', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => { throw new Error('denied'); },
      setItem: () => { throw new Error('quota'); },
    });
    expect(loadSave()).toEqual(defaultSave());
    expect(updateSave({ bestDepth: 9 }).bestDepth).toBe(9);
  });

  it('never throws when localStorage is missing or its getter throws', () => {
    vi.stubGlobal('localStorage', undefined);
    expect(loadSave()).toEqual(defaultSave());
    expect(updateSave({ runs: 1 }).runs).toBe(1);
    vi.unstubAllGlobals();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() { throw new Error('SecurityError'); },
    });
    try {
      expect(loadSave()).toEqual(defaultSave());
      expect(() => updateSave({ runs: 1 })).not.toThrow();
    } finally {
      delete (globalThis as { localStorage?: unknown }).localStorage;
    }
  });
});
