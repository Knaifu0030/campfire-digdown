/**
 * Small seeded PRNG (mulberry32). Deterministic across runs and platforms.
 * The simulation must only ever use this for randomness (never Math.random).
 */
export class Rng {
  /** Seed this generator was created with (unsigned 32-bit). */
  readonly seed: number;
  /** Internal 32-bit state; can be saved/restored for replays. */
  state: number;

  constructor(seed: number) {
    this.seed = seed >>> 0;
    this.state = this.seed;
  }

  /** Float in [0, 1). */
  next(): number {
    let t = (this.state = (this.state + 0x6d2b79f5) | 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** Float in [a, b). */
  range(a: number, b: number): number {
    return a + (b - a) * this.next();
  }

  /** Integer in [0, n). */
  int(n: number): number {
    return Math.floor(this.next() * n);
  }

  /** True with probability p. */
  chance(p: number): boolean {
    return this.next() < p;
  }

  /** Uniformly pick an element of a non-empty array. */
  pick<T>(arr: readonly T[]): T {
    return arr[this.int(arr.length)];
  }

  /** Restart the sequence from the original seed. */
  reset(): void {
    this.state = this.seed;
  }
}

export function createRng(seed: number): Rng {
  return new Rng(seed);
}

/** Hash a string into an unsigned 32-bit seed (FNV-1a + avalanche). */
export function seedFromString(str: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/** Derive an independent sub-stream seed from a base seed and a salt. */
export function deriveSeed(seed: number, salt: string): number {
  return seedFromString(`${seed >>> 0}:${salt}`);
}

/**
 * A fresh non-deterministic seed (for starting a new run). Uses crypto when
 * available (browser + Node 19+), otherwise the clock. Never used inside a step.
 */
export function randomSeed(): number {
  const c = (globalThis as { crypto?: { getRandomValues?: (a: Uint32Array) => Uint32Array } }).crypto;
  if (c?.getRandomValues) {
    const buf = new Uint32Array(1);
    c.getRandomValues(buf);
    return buf[0] >>> 0;
  }
  return seedFromString(`${Date.now()}`);
}
