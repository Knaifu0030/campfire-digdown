import { describe, it, expect } from 'vitest';
import { Rng, createRng, seedFromString, deriveSeed } from '../rng';

describe('Rng', () => {
  it('same seed gives the same sequence; different seeds differ', () => {
    const a = createRng(123), b = createRng(123), c = createRng(124);
    const sa = Array.from({ length: 50 }, () => a.next());
    const sb = Array.from({ length: 50 }, () => b.next());
    const sc = Array.from({ length: 50 }, () => c.next());
    expect(sa).toEqual(sb);
    expect(sa).not.toEqual(sc);
  });

  it('next() stays in [0,1) and is roughly uniform', () => {
    const r = new Rng(7);
    let sum = 0;
    const N = 20000;
    for (let i = 0; i < N; i++) {
      const v = r.next();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
      sum += v;
    }
    expect(sum / N).toBeGreaterThan(0.48);
    expect(sum / N).toBeLessThan(0.52);
  });

  it('range() and int() respect their bounds', () => {
    const r = new Rng(99);
    const seen = new Set<number>();
    for (let i = 0; i < 5000; i++) {
      const f = r.range(-3, 5);
      expect(f).toBeGreaterThanOrEqual(-3);
      expect(f).toBeLessThan(5);
      const n = r.int(7);
      expect(Number.isInteger(n)).toBe(true);
      expect(n).toBeGreaterThanOrEqual(0);
      expect(n).toBeLessThan(7);
      seen.add(n);
    }
    expect(seen.size).toBe(7);
  });

  it('chance() extremes and pick() membership', () => {
    const r = new Rng(5);
    for (let i = 0; i < 200; i++) {
      expect(r.chance(0)).toBe(false);
      expect(r.chance(1)).toBe(true);
    }
    const arr = ['a', 'b', 'c'] as const;
    for (let i = 0; i < 100; i++) expect(arr).toContain(r.pick(arr));
  });

  it('reset() restarts the sequence; state can be restored', () => {
    const r = new Rng(42);
    const first = [r.next(), r.next(), r.next()];
    r.reset();
    expect([r.next(), r.next(), r.next()]).toEqual(first);
    r.reset();
    r.next();
    const saved = r.state;
    const expected = r.next();
    r.state = saved;
    expect(r.next()).toBe(expected);
  });

  it('seed is normalised to unsigned 32-bit', () => {
    expect(new Rng(-1).seed).toBe(0xffffffff);
    expect(new Rng(-1).next()).toBe(new Rng(0xffffffff).next());
  });

  it('seedFromString / deriveSeed are stable and distinguish inputs', () => {
    expect(seedFromString('abc')).toBe(seedFromString('abc'));
    expect(seedFromString('abc')).not.toBe(seedFromString('abd'));
    expect(seedFromString('x')).toBeGreaterThanOrEqual(0);
    expect(deriveSeed(1, 'world')).not.toBe(deriveSeed(1, 'events'));
    expect(deriveSeed(1, 'world')).not.toBe(deriveSeed(2, 'world'));
    expect(deriveSeed(1, 'world')).toBe(deriveSeed(1, 'world'));
  });
});
