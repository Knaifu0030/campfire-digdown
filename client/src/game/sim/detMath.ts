/**
 * Deterministic transcendental functions for the simulation.
 *
 * ECMAScript only specifies +, -, *, /, Math.sqrt, Math.fround and the
 * rounding/min/max/abs/imul family exactly; Math.exp/sin/cos/pow/log/tanh...
 * are "implementation-approximated" and DO differ in the last bits between V8,
 * SpiderMonkey and JavaScriptCore. Anything that feeds the replayed simulation
 * (sim/, sim/gen/, net/replay.ts) must therefore use these instead, so a run
 * recorded in Firefox/Safari re-simulates bit-identically on the (V8) server.
 *
 * Built only from exactly specified IEEE-754 double operations (JS never
 * contracts a*b+c into an FMA), evaluated in a fixed order: same inputs give
 * the same bits on every conforming engine. Accuracy is a few ulp (|rel err|
 * < 1e-14 over the ranges the game uses), far more than gameplay needs.
 *
 * A test (sim/__tests__/purity.test.ts) fails if a non-exact Math function or
 * a `**` operator appears under sim/ or in net/replay.ts.
 */

const LN2_HI = 6.93147180369123816490e-1; // upper bits of ln 2 (exact product with small k)
const LN2_LO = 1.90821492927058770002e-10; // ln 2 - LN2_HI
const INV_LN2 = 1.44269504088896338700e0;

/** 2^k for an integer |k| <= 600, exactly (square-and-multiply on powers of two never rounds in the normal range). */
function pow2(k: number): number {
  let r = 1;
  let b = k >= 0 ? 2 : 0.5;
  let n = k >= 0 ? k : -k;
  while (n > 0) {
    if (n & 1) r *= b;
    b *= b;
    n >>>= 1;
  }
  return r;
}

/** Deterministic e^x. */
export function detExp(x: number): number {
  if (x !== x) return NaN;
  if (x > 709.782712893384) return Infinity;
  if (x < -745.1332191019412) return 0;
  if (x === 0) return 1;
  // x = k*ln2 + r, |r| <= ln2/2
  const k = Math.round(x * INV_LN2);
  const r = x - k * LN2_HI - k * LN2_LO;
  // e^r by Taylor series to degree 14 (truncation < 1e-17 for |r| <= 0.347), Horner form.
  let p = 1 / 87178291200; // 1/14!
  p = p * r + 1 / 6227020800;
  p = p * r + 1 / 479001600;
  p = p * r + 1 / 39916800;
  p = p * r + 1 / 3628800;
  p = p * r + 1 / 362880;
  p = p * r + 1 / 40320;
  p = p * r + 1 / 5040;
  p = p * r + 1 / 720;
  p = p * r + 1 / 120;
  p = p * r + 1 / 24;
  p = p * r + 1 / 6;
  p = p * r + 0.5;
  p = p * r + 1;
  p = p * r + 1;
  if (k === 0) return p;
  // Scale in two exact halves so neither 2^k factor overflows/underflows on its own.
  const k1 = k >> 1;
  return p * pow2(k1) * pow2(k - k1);
}

const PIO2_HI = 1.57079632673412561417e0; // first 33 bits of pi/2
const PIO2_LO = 6.07710050650619224932e-11; // pi/2 - PIO2_HI
const INV_PIO2 = 6.36619772367581382433e-1;

/** sin(r) for |r| <= ~pi/4 (Taylor to degree 19). */
function sinPoly(r: number): number {
  const z = r * r;
  let p = -1 / 121645100408832000; // -1/19!
  p = p * z + 1 / 355687428096000;
  p = p * z - 1 / 1307674368000;
  p = p * z + 1 / 6227020800;
  p = p * z - 1 / 39916800;
  p = p * z + 1 / 362880;
  p = p * z - 1 / 5040;
  p = p * z + 1 / 120;
  p = p * z - 1 / 6;
  return r + r * z * p;
}

/** cos(r) for |r| <= ~pi/4 (Taylor to degree 20). */
function cosPoly(r: number): number {
  const z = r * r;
  let p = 1 / 2432902008176640000; // 1/20!
  p = p * z - 1 / 6402373705728000;
  p = p * z + 1 / 20922789888000;
  p = p * z - 1 / 87178291200;
  p = p * z + 1 / 479001600;
  p = p * z - 1 / 3628800;
  p = p * z + 1 / 40320;
  p = p * z - 1 / 720;
  p = p * z + 1 / 24;
  p = p * z - 0.5;
  return 1 + z * p;
}

/** Quadrant-reduced sin/cos core. `shift` = 0 for sin, 1 for cos. */
function sinCos(x: number, shift: number): number {
  if (x !== x || x === Infinity || x === -Infinity) return NaN;
  // Cody-Waite reduction: accurate for |x| up to ~1e9, deterministic for any x.
  const k = Math.round(x * INV_PIO2);
  const r = x - k * PIO2_HI - k * PIO2_LO;
  const q = (((k + shift) % 4) + 4) % 4;
  switch (q) {
    case 0: return sinPoly(r);
    case 1: return cosPoly(r);
    case 2: return -sinPoly(r);
    default: return -cosPoly(r);
  }
}

/** Deterministic sin(x). */
export function detSin(x: number): number {
  if (x === 0) return x; // keeps -0
  return sinCos(x, 0);
}

/** Deterministic cos(x). */
export function detCos(x: number): number {
  return sinCos(x, 1);
}
