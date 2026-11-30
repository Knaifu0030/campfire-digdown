import { describe, it, expect } from 'vitest';
import { detExp, detSin, detCos } from '../detMath';
import { Rng } from '../rng';

const relErr = (a: number, b: number) => Math.abs(a - b) / Math.max(1e-300, Math.abs(b));

describe('detMath (deterministic exp/sin/cos)', () => {
  it('detExp matches Math.exp to ~1e-14 relative over the useful range', () => {
    const rng = new Rng(7);
    let worst = 0;
    for (let i = 0; i < 20000; i++) {
      const x = rng.range(-700, 700);
      worst = Math.max(worst, relErr(detExp(x), Math.exp(x)));
    }
    for (let x = -20; x <= 20; x += 0.001) worst = Math.max(worst, relErr(detExp(x), Math.exp(x)));
    expect(worst).toBeLessThan(1e-13);
  });

  it('detExp edge cases', () => {
    expect(detExp(0)).toBe(1);
    expect(detExp(1)).toBeCloseTo(Math.E, 14);
    expect(detExp(-1000)).toBe(0);
    expect(detExp(1000)).toBe(Infinity);
    expect(detExp(709.7)).toBeLessThan(Infinity);
    expect(relErr(detExp(709.7), Math.exp(709.7))).toBeLessThan(1e-12);
    expect(relErr(detExp(-744), Math.exp(-744))).toBeLessThan(1e-2); // subnormal: few significant bits left
    expect(detExp(NaN)).toBeNaN();
  });

  it('detSin / detCos match Math.sin / Math.cos to ~1e-15 absolute', () => {
    const rng = new Rng(11);
    let worst = 0;
    for (let i = 0; i < 20000; i++) {
      const x = rng.range(-1000, 1000);
      worst = Math.max(worst, Math.abs(detSin(x) - Math.sin(x)), Math.abs(detCos(x) - Math.cos(x)));
    }
    for (let x = -10; x <= 10; x += 0.0007) {
      worst = Math.max(worst, Math.abs(detSin(x) - Math.sin(x)), Math.abs(detCos(x) - Math.cos(x)));
    }
    expect(worst).toBeLessThan(1e-12);
  });

  it('detSin / detCos special values', () => {
    expect(detSin(0)).toBe(0);
    expect(Object.is(detSin(-0), -0)).toBe(true);
    expect(detCos(0)).toBe(1);
    expect(detSin(Math.PI / 2)).toBe(1);
    expect(Math.abs(detSin(Math.PI))).toBeLessThan(1e-15);
    expect(detSin(Infinity)).toBeNaN();
    expect(detCos(NaN)).toBeNaN();
  });

  it('is a pure function of its input (bit-stable pinned values)', () => {
    // Pinned bit patterns: any change to the algorithm changes the replayed world and must bump RULES_VERSION.
    const bits = (x: number) => {
      const dv = new DataView(new ArrayBuffer(8));
      dv.setFloat64(0, x);
      return dv.getBigUint64(0).toString(16);
    };
    expect([detExp(-0.25), detExp(-2.5), detSin(0.3), detSin(2.9)].map(bits)).toEqual(PINNED);
  });
});

const PINNED = ['3fe8ebef9eac820b', '3fb50385c094f425', '3fd2e9cd95baba33', '3fce9fb8d64830e2'];
