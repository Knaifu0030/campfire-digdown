/**
 * Offline synthesis toolkit: pure functions/classes that render Float32 sample buffers.
 *
 * No Web Audio here: everything runs in Node (tests, render scripts), in a worker, or on the
 * main thread. All randomness comes from seeded RNGs, so output is fully deterministic.
 *
 * Conventions
 *   - Buffers are mono Float32Array at an explicit sample rate `sr`.
 *   - Frequencies in Hz, times in seconds, gains linear.
 *   - Stateful processors (Osc, Biquad, OnePole...) are small classes with a `next()`/`process()`
 *     per-sample method so parameters can be modulated per sample (sweeps, envelopes).
 */

export type Buf = Float32Array;

export const TAU = Math.PI * 2;

/* ------------------------------------------------------------------ */
/* Basics                                                              */
/* ------------------------------------------------------------------ */

export function makeBuf(seconds: number, sr: number): Buf {
  return new Float32Array(Math.max(1, Math.round(seconds * sr)));
}

export const clamp = (x: number, lo: number, hi: number) => (x < lo ? lo : x > hi ? hi : x);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const dbToGain = (db: number) => Math.pow(10, db / 20);
export const gainToDb = (g: number) => 20 * Math.log10(Math.max(1e-9, g));
/** MIDI note number -> Hz (A4 = 69 = 440 Hz). */
export const mtof = (m: number) => 440 * Math.pow(2, (m - 69) / 12);

/** Seeded PRNG (mulberry32). */
export class Rng {
  private s: number;
  constructor(seed: number) {
    this.s = seed >>> 0 || 0x9e3779b9;
  }
  /** Uniform [0,1). */
  next(): number {
    let t = (this.s = (this.s + 0x6d2b79f5) >>> 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  /** Uniform [-1,1). */
  bi(): number {
    return this.next() * 2 - 1;
  }
  range(a: number, b: number): number {
    return a + (b - a) * this.next();
  }
  int(n: number): number {
    return Math.floor(this.next() * n);
  }
}

/* ------------------------------------------------------------------ */
/* Oscillators (PolyBLEP band-limited)                                 */
/* ------------------------------------------------------------------ */

export type Wave = 'sine' | 'saw' | 'square' | 'triangle';

/** PolyBLEP residual for a discontinuity at phase 0 (t = phase in [0,1), dt = freq/sr). */
export function polyBlep(t: number, dt: number): number {
  if (dt <= 0) return 0;
  if (t < dt) {
    const x = t / dt;
    return x + x - x * x - 1;
  }
  if (t > 1 - dt) {
    const x = (t - 1) / dt;
    return x * x + x + x + 1;
  }
  return 0;
}

/** Phase-accumulating oscillator; call next(freq) once per sample (freq may change every sample). */
export class Osc {
  phase: number;
  constructor(public wave: Wave, public sr: number, phase = 0, public pulseWidth = 0.5) {
    this.phase = phase - Math.floor(phase);
  }
  next(freq: number): number {
    const dt = Math.min(0.5, Math.abs(freq) / this.sr);
    const p = this.phase;
    let y: number;
    switch (this.wave) {
      case 'sine':
        y = Math.sin(TAU * p);
        break;
      case 'saw':
        y = 2 * p - 1 - polyBlep(p, dt);
        break;
      case 'triangle':
        // Naive triangle: harmonics fall at 12 dB/oct so aliasing is negligible at our pitches.
        y = p < 0.5 ? 4 * p - 1 : 3 - 4 * p;
        break;
      case 'square': {
        const pw = this.pulseWidth;
        y = p < pw ? 1 : -1;
        y += polyBlep(p, dt);
        let p2 = p - pw;
        if (p2 < 0) p2 += 1;
        y -= polyBlep(p2, dt);
        break;
      }
    }
    this.phase = p + freq / this.sr;
    if (this.phase >= 1) this.phase -= Math.floor(this.phase);
    else if (this.phase < 0) this.phase -= Math.floor(this.phase);
    return y;
  }
}

/** Render a whole oscillator buffer with an optional frequency function f(t). */
export function oscBuf(wave: Wave, freq: number | ((t: number) => number), seconds: number, sr: number, phase = 0): Buf {
  const out = makeBuf(seconds, sr);
  const o = new Osc(wave, sr, phase);
  const f = typeof freq === 'number' ? () => freq : freq;
  for (let i = 0; i < out.length; i++) out[i] = o.next(f(i / sr));
  return out;
}

/** Simple 2-operator FM: carrier phase modulated by a sine modulator at `ratio * freq` with `index` (radians). */
export class FM {
  private pc = 0;
  private pm = 0;
  constructor(public sr: number, public ratio = 2, public feedback = 0) {}
  private last = 0;
  next(freq: number, index: number): number {
    const m = Math.sin(TAU * this.pm + this.feedback * this.last);
    this.last = m;
    const y = Math.sin(TAU * this.pc + index * m);
    this.pc += freq / this.sr;
    this.pm += (freq * this.ratio) / this.sr;
    if (this.pc >= 1) this.pc -= 1;
    if (this.pm >= 1) this.pm -= Math.floor(this.pm);
    return y;
  }
}

/* ------------------------------------------------------------------ */
/* Noise                                                               */
/* ------------------------------------------------------------------ */

export function whiteNoise(seconds: number, sr: number, seed: number): Buf {
  const r = new Rng(seed);
  const out = makeBuf(seconds, sr);
  for (let i = 0; i < out.length; i++) out[i] = r.bi();
  return out;
}

/** Pink noise (Paul Kellet's refined filter), RMS ~0.1, peak typically < 0.8. */
export class PinkNoise {
  private b = [0, 0, 0, 0, 0, 0, 0];
  constructor(private rng: Rng) {}
  next(): number {
    const w = this.rng.bi();
    const b = this.b;
    b[0] = 0.99886 * b[0] + w * 0.0555179;
    b[1] = 0.99332 * b[1] + w * 0.0750759;
    b[2] = 0.969 * b[2] + w * 0.153852;
    b[3] = 0.8665 * b[3] + w * 0.3104856;
    b[4] = 0.55 * b[4] + w * 0.5329522;
    b[5] = -0.7616 * b[5] - w * 0.016898;
    const y = b[0] + b[1] + b[2] + b[3] + b[4] + b[5] + b[6] + w * 0.5362;
    b[6] = w * 0.115926;
    return y * 0.11;
  }
}

export function pinkNoise(seconds: number, sr: number, seed: number): Buf {
  const p = new PinkNoise(new Rng(seed));
  const out = makeBuf(seconds, sr);
  for (let i = 0; i < out.length; i++) out[i] = p.next();
  return out;
}

/* ------------------------------------------------------------------ */
/* Envelopes                                                           */
/* ------------------------------------------------------------------ */

/**
 * Linear-attack ADSR value at time t for a note held `gate` seconds.
 * Decay and release are exponential-ish (curved) which sounds natural.
 */
export function adsr(t: number, a: number, d: number, s: number, r: number, gate: number): number {
  if (t < 0) return 0;
  const tt = t < gate ? t : gate;
  let lvl: number;
  if (tt < a) lvl = a > 0 ? tt / a : 1;
  else {
    const td = tt - a;
    if (td < d) {
      const k = 1 - td / d;
      lvl = s + (1 - s) * k * k;
    } else lvl = s;
  }
  if (t < gate) return lvl;
  const tr = t - gate;
  if (tr >= r) return 0;
  const k = 1 - tr / r;
  return lvl * k * k;
}

/** Attack then exponential decay with time constant tau (seconds). */
export function percEnv(t: number, attack: number, tau: number): number {
  if (t < 0) return 0;
  if (t < attack) return t / attack;
  return Math.exp(-(t - attack) / tau);
}

/** Render an envelope function into a buffer. */
export function envBuf(seconds: number, sr: number, f: (t: number) => number): Buf {
  const out = makeBuf(seconds, sr);
  for (let i = 0; i < out.length; i++) out[i] = f(i / sr);
  return out;
}

/** Exponential pitch sweep from f0 to f1 over `dur` seconds (holds f1 afterwards). */
export function expSweep(f0: number, f1: number, dur: number): (t: number) => number {
  const ratio = f1 / f0;
  return (t) => (t >= dur ? f1 : f0 * Math.pow(ratio, t / dur));
}

/** Short fade-in/out (seconds) applied in place to avoid clicks at buffer edges. */
export function fadeEdges(buf: Buf, sr: number, fadeIn = 0.002, fadeOut = 0.01): Buf {
  const ni = Math.min(buf.length, Math.round(fadeIn * sr));
  const no = Math.min(buf.length, Math.round(fadeOut * sr));
  for (let i = 0; i < ni; i++) buf[i] *= i / ni;
  for (let i = 0; i < no; i++) buf[buf.length - 1 - i] *= i / no;
  return buf;
}

/* ------------------------------------------------------------------ */
/* Filters                                                             */
/* ------------------------------------------------------------------ */

/** One-pole low-pass (and complementary high-pass). */
export class OnePole {
  private z = 0;
  private a = 0;
  constructor(public sr: number, cutoff: number) {
    this.set(cutoff);
  }
  set(cutoff: number) {
    this.a = Math.exp((-TAU * Math.min(cutoff, this.sr * 0.49)) / this.sr);
  }
  lp(x: number): number {
    this.z = x * (1 - this.a) + this.z * this.a;
    return this.z;
  }
  hp(x: number): number {
    return x - this.lp(x);
  }
}

export type BiquadType = 'lowpass' | 'highpass' | 'bandpass' | 'notch' | 'peak' | 'lowshelf' | 'highshelf';

/** RBJ cookbook biquad (transposed direct form II). `set` can be called per sample for sweeps. */
export class Biquad {
  private b0 = 1;
  private b1 = 0;
  private b2 = 0;
  private a1 = 0;
  private a2 = 0;
  private z1 = 0;
  private z2 = 0;
  constructor(public sr: number, public type: BiquadType, freq: number, q = 0.707, gainDb = 0) {
    this.set(freq, q, gainDb);
  }
  set(freq: number, q = 0.707, gainDb = 0) {
    const f = clamp(freq, 10, this.sr * 0.49);
    const w = (TAU * f) / this.sr;
    const cw = Math.cos(w);
    const sw = Math.sin(w);
    const alpha = sw / (2 * Math.max(0.05, q));
    const A = Math.pow(10, gainDb / 40);
    let b0: number, b1: number, b2: number, a0: number, a1: number, a2: number;
    switch (this.type) {
      case 'lowpass':
        b0 = (1 - cw) / 2; b1 = 1 - cw; b2 = b0; a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha;
        break;
      case 'highpass':
        b0 = (1 + cw) / 2; b1 = -(1 + cw); b2 = b0; a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha;
        break;
      case 'bandpass':
        b0 = alpha; b1 = 0; b2 = -alpha; a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha;
        break;
      case 'notch':
        b0 = 1; b1 = -2 * cw; b2 = 1; a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha;
        break;
      case 'peak':
        b0 = 1 + alpha * A; b1 = -2 * cw; b2 = 1 - alpha * A; a0 = 1 + alpha / A; a1 = -2 * cw; a2 = 1 - alpha / A;
        break;
      case 'lowshelf': {
        const s2 = 2 * Math.sqrt(A) * alpha;
        b0 = A * (A + 1 - (A - 1) * cw + s2); b1 = 2 * A * (A - 1 - (A + 1) * cw); b2 = A * (A + 1 - (A - 1) * cw - s2);
        a0 = A + 1 + (A - 1) * cw + s2; a1 = -2 * (A - 1 + (A + 1) * cw); a2 = A + 1 + (A - 1) * cw - s2;
        break;
      }
      case 'highshelf': {
        const s2 = 2 * Math.sqrt(A) * alpha;
        b0 = A * (A + 1 + (A - 1) * cw + s2); b1 = -2 * A * (A - 1 + (A + 1) * cw); b2 = A * (A + 1 + (A - 1) * cw - s2);
        a0 = A + 1 - (A - 1) * cw + s2; a1 = 2 * (A - 1 - (A + 1) * cw); a2 = A + 1 - (A - 1) * cw - s2;
        break;
      }
    }
    this.b0 = b0 / a0; this.b1 = b1 / a0; this.b2 = b2 / a0; this.a1 = a1 / a0; this.a2 = a2 / a0;
  }
  process(x: number): number {
    const y = this.b0 * x + this.z1;
    this.z1 = this.b1 * x - this.a1 * y + this.z2;
    this.z2 = this.b2 * x - this.a2 * y;
    return y;
  }
}

/** Filter a whole buffer in place with a (possibly time-varying) biquad. `freqAt(t)` re-tunes every 16 samples. */
export function filterBuf(buf: Buf, sr: number, type: BiquadType, freq: number | ((t: number) => number), q = 0.707, gainDb = 0): Buf {
  const f = typeof freq === 'number' ? null : freq;
  const bq = new Biquad(sr, type, f ? f(0) : (freq as number), q, gainDb);
  for (let i = 0; i < buf.length; i++) {
    if (f && (i & 15) === 0) bq.set(f(i / sr), q, gainDb);
    buf[i] = bq.process(buf[i]);
  }
  return buf;
}

/** Remove DC with a gentle one-pole high-pass (in place). */
export function dcBlock(buf: Buf, sr: number, cutoff = 20): Buf {
  const R = Math.exp((-TAU * cutoff) / sr);
  let x1 = 0;
  let y1 = 0;
  for (let i = 0; i < buf.length; i++) {
    const x = buf[i];
    const y = x - x1 + R * y1;
    x1 = x;
    y1 = y;
    buf[i] = y;
  }
  return buf;
}

/* ------------------------------------------------------------------ */
/* Waveshaping                                                         */
/* ------------------------------------------------------------------ */

/** Smooth saturation: tanh(drive*x) normalised so the curve stays within [-1,1]. */
export function saturate(x: number, drive = 1): number {
  return Math.tanh(drive * x) / Math.tanh(Math.max(drive, 1e-3));
}

/** Apply waveshaping to a buffer in place. */
export function distort(buf: Buf, drive: number, mix = 1): Buf {
  const n = Math.tanh(drive);
  for (let i = 0; i < buf.length; i++) {
    const d = Math.tanh(drive * buf[i]) / n;
    buf[i] = buf[i] + (d - buf[i]) * mix;
  }
  return buf;
}

/** Reduce bit depth (crunch). */
export function bitcrush(buf: Buf, bits: number): Buf {
  const q = Math.pow(2, bits - 1);
  for (let i = 0; i < buf.length; i++) buf[i] = Math.round(buf[i] * q) / q;
  return buf;
}

/* ------------------------------------------------------------------ */
/* Delay + reverb                                                      */
/* ------------------------------------------------------------------ */

export interface EffectOpts {
  /** Treat the input as a seamless loop: the tail wraps around to the start (output length = input length). */
  loop?: boolean;
  /** Extra seconds appended for the tail when not looping. */
  tail?: number;
  /** Loop mode: seconds of the loop's end pre-rolled to reach the steady state (default 8). */
  preroll?: number;
}

/**
 * Run a per-sample processor over `input`. For loops the end of the input is pre-rolled first and
 * the full pass kept, so the effect state at the seam is the steady state (no click, tail wraps).
 * Returns the wet signal only.
 */
function runEffect(input: Buf, sr: number, opts: EffectOpts, proc: (x: number) => number): Buf {
  const n = input.length;
  if (opts.loop) {
    const pre = Math.min(n, Math.round((opts.preroll ?? 8) * sr));
    for (let i = n - pre; i < n; i++) proc(input[i]);
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) out[i] = proc(input[i]);
    return out;
  }
  const total = n + Math.round((opts.tail ?? 0) * sr);
  const out = new Float32Array(total);
  for (let i = 0; i < total; i++) out[i] = proc(i < n ? input[i] : 0);
  return out;
}

/** Feedback delay with damping in the loop. Returns the wet signal. */
export function delayWet(input: Buf, sr: number, time: number, feedback: number, damp = 3000, opts: EffectOpts = {}): Buf {
  const len = Math.max(1, Math.round(time * sr));
  const line = new Float32Array(len);
  const lp = new OnePole(sr, damp);
  let w = 0;
  return runEffect(input, sr, opts, (x) => {
    const y = line[w];
    line[w] = x + lp.lp(y) * feedback;
    w = w + 1 === len ? 0 : w + 1;
    return y;
  });
}

const COMB_TUNING = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617];
const ALLPASS_TUNING = [556, 441, 341, 225];

/**
 * Freeverb-style Schroeder reverb (8 damped combs + 4 allpasses), tunings scaled to `sr`.
 * `size` 0..1 (room size / decay), `damp` 0..1 (high-frequency damping). Returns the wet signal.
 */
export function reverbWet(input: Buf, sr: number, size = 0.8, damp = 0.4, opts: EffectOpts = {}, spread = 0): Buf {
  const scale = sr / 44100;
  const fb = 0.7 + 0.28 * clamp(size, 0, 1);
  const combs = COMB_TUNING.map((t) => {
    const len = Math.max(1, Math.round((t + spread) * scale));
    return { buf: new Float32Array(len), i: 0, store: 0 };
  });
  const aps = ALLPASS_TUNING.map((t) => {
    const len = Math.max(1, Math.round((t + spread) * scale));
    return { buf: new Float32Array(len), i: 0 };
  });
  const d1 = clamp(damp, 0, 1);
  const d2 = 1 - d1;
  const inGain = 0.015;
  return runEffect(input, sr, opts, (x) => {
    const xin = x * inGain;
    let acc = 0;
    for (let c = 0; c < 8; c++) {
      const cb = combs[c];
      const y = cb.buf[cb.i];
      cb.store = y * d2 + cb.store * d1;
      cb.buf[cb.i] = xin + cb.store * fb;
      if (++cb.i >= cb.buf.length) cb.i = 0;
      acc += y;
    }
    for (let a = 0; a < 4; a++) {
      const ap = aps[a];
      const b = ap.buf[ap.i];
      ap.buf[ap.i] = acc + b * 0.5;
      acc = b - acc;
      if (++ap.i >= ap.buf.length) ap.i = 0;
    }
    return acc;
  });
}

/* ------------------------------------------------------------------ */
/* Mixing / analysis                                                   */
/* ------------------------------------------------------------------ */

/**
 * Add `src * gain` into `dst` starting at sample `offset`. With `wrap`, samples past the end wrap
 * to the start (for seamless loops); otherwise they are dropped.
 */
export function mixInto(dst: Buf, src: Buf, gain = 1, offset = 0, wrap = false): Buf {
  const n = dst.length;
  let i = 0;
  if (offset < 0) i = -offset;
  const end1 = Math.min(src.length, n - offset);
  for (; i < end1; i++) dst[offset + i] += src[i] * gain;
  if (!wrap) return dst;
  // wrap the remainder (may wrap several times for very long sources)
  while (i < src.length) {
    const j0 = (offset + i) % n;
    const end = Math.min(src.length, i + (n - j0));
    for (let k = i; k < end; k++) dst[j0 + k - i] += src[k] * gain;
    i = end;
  }
  return dst;
}

export function scale(buf: Buf, gain: number): Buf {
  for (let i = 0; i < buf.length; i++) buf[i] *= gain;
  return buf;
}

export function peak(buf: Buf): number {
  let p = 0;
  for (let i = 0; i < buf.length; i++) {
    const a = Math.abs(buf[i]);
    if (a > p) p = a;
  }
  return p;
}

export function rms(buf: Buf, start = 0, end = buf.length): number {
  let s = 0;
  for (let i = start; i < end; i++) s += buf[i] * buf[i];
  return Math.sqrt(s / Math.max(1, end - start));
}

/** RMS of the loudest `win`-second window (a rough "perceived loudness" for short sounds). */
export function windowedRms(buf: Buf, sr: number, win = 0.1): number {
  const w = Math.max(1, Math.min(buf.length, Math.round(win * sr)));
  let s = 0;
  for (let i = 0; i < w; i++) s += buf[i] * buf[i];
  let best = s;
  for (let i = w; i < buf.length; i++) {
    s += buf[i] * buf[i] - buf[i - w] * buf[i - w];
    if (s > best) best = s;
  }
  return Math.sqrt(Math.max(0, best) / w);
}

/**
 * "Active" RMS: power averaged only over `win`-second windows within `floorDb` of the loudest
 * window, so sparse parts (fills, one-shots) are measured by how loud they are when they play.
 */
export function activeRms(buf: Buf, sr: number, win = 0.1, floorDb = -30): number {
  const w = Math.max(1, Math.round(win * sr));
  const pw: number[] = [];
  for (let s = 0; s + w <= buf.length; s += w) {
    let e = 0;
    for (let i = s; i < s + w; i++) e += buf[i] * buf[i];
    pw.push(e / w);
  }
  if (!pw.length) return rms(buf);
  const mx = Math.max(...pw);
  const th = mx * Math.pow(10, floorDb / 10);
  let sum = 0;
  let n = 0;
  for (const p of pw) if (p >= th) {
    sum += p;
    n++;
  }
  return Math.sqrt(sum / Math.max(1, n));
}

/** Scale so the absolute peak equals `target` (no-op on silence). */
export function normalize(buf: Buf, target = 0.9): Buf {
  const p = peak(buf);
  if (p > 1e-9) scale(buf, target / p);
  return buf;
}

/**
 * Soft limiter: linear below `threshold`, then a smooth knee asymptotic to `ceiling`.
 * Output is guaranteed within [-ceiling, ceiling].
 */
export function softLimit(buf: Buf, threshold = 0.8, ceiling = 0.98): Buf {
  const range = ceiling - threshold;
  for (let i = 0; i < buf.length; i++) {
    const x = buf[i];
    const a = Math.abs(x);
    if (a > threshold) {
      const y = threshold + range * Math.tanh((a - threshold) / range);
      buf[i] = x < 0 ? -y : y;
    }
  }
  return buf;
}

/** Concatenate buffers. */
export function concat(...bufs: Buf[]): Buf {
  const out = new Float32Array(bufs.reduce((n, b) => n + b.length, 0));
  let o = 0;
  for (const b of bufs) {
    out.set(b, o);
    o += b.length;
  }
  return out;
}

/** Trim trailing near-silence (keeps a short release), returns a subarray copy. */
export function trimTail(buf: Buf, sr: number, thresholdDb = -60, keep = 0.01): Buf {
  const th = dbToGain(thresholdDb);
  let end = buf.length;
  while (end > 1 && Math.abs(buf[end - 1]) < th) end--;
  end = Math.min(buf.length, end + Math.round(keep * sr));
  return buf.slice(0, end);
}

/** Naive DFT magnitude at one frequency (Goertzel) over a window - cheap spectral checks in tests. */
export function goertzel(buf: Buf, sr: number, freq: number, start = 0, len = buf.length - start): number {
  const k = (TAU * freq) / sr;
  const c = 2 * Math.cos(k);
  let s1 = 0;
  let s2 = 0;
  for (let i = 0; i < len; i++) {
    // Hann window
    const w = 0.5 - 0.5 * Math.cos((TAU * i) / Math.max(1, len - 1));
    const s0 = buf[start + i] * w + c * s1 - s2;
    s2 = s1;
    s1 = s0;
  }
  return Math.sqrt(Math.max(0, s1 * s1 + s2 * s2 - c * s1 * s2)) / (len / 4);
}

/** In-place radix-2 FFT magnitude spectrum of the first 2^k samples from `start` (Hann windowed). */
export function magnitudeSpectrum(buf: Buf, start: number, size: number): Float32Array {
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  for (let i = 0; i < size; i++) {
    const x = start + i < buf.length ? buf[start + i] : 0;
    re[i] = x * (0.5 - 0.5 * Math.cos((TAU * i) / (size - 1)));
  }
  for (let i = 1, j = 0; i < size; i++) {
    let bit = size >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= size; len <<= 1) {
    const ang = -TAU / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < size; i += len) {
      let cr = 1;
      let ci = 0;
      for (let j = 0; j < len / 2; j++) {
        const ar = re[i + j + len / 2] * cr - im[i + j + len / 2] * ci;
        const ai = re[i + j + len / 2] * ci + im[i + j + len / 2] * cr;
        re[i + j + len / 2] = re[i + j] - ar;
        im[i + j + len / 2] = im[i + j] - ai;
        re[i + j] += ar;
        im[i + j] += ai;
        const ncr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = ncr;
      }
    }
  }
  const mag = new Float32Array(size / 2);
  for (let i = 0; i < size / 2; i++) mag[i] = Math.hypot(re[i], im[i]);
  return mag;
}

/** Fraction of spectral energy above `freq` (averaged over frames) - for "harshness" checks. */
export function energyAbove(buf: Buf, sr: number, freq: number, size = 2048): number {
  let hi = 0;
  let tot = 0;
  const bin = Math.floor((freq / sr) * size);
  for (let s = 0; s + size <= buf.length || s === 0; s += size) {
    const mag = magnitudeSpectrum(buf, s, size);
    for (let i = 1; i < mag.length; i++) {
      const e = mag[i] * mag[i];
      tot += e;
      if (i >= bin) hi += e;
    }
    if (s + size > buf.length) break;
  }
  return tot > 0 ? hi / tot : 0;
}

/** Fraction of spectral energy below `freq`. */
export function energyBelow(buf: Buf, sr: number, freq: number, size = 2048): number {
  return 1 - energyAbove(buf, sr, freq, size);
}

/** Frequency (Hz) of the strongest spectral bin in a window. */
export function dominantFrequency(buf: Buf, sr: number, start = 0, size = 8192): number {
  const mag = magnitudeSpectrum(buf, start, size);
  let best = 1;
  for (let i = 2; i < mag.length; i++) if (mag[i] > mag[best]) best = i;
  // parabolic interpolation
  const a = mag[best - 1] ?? 0;
  const b = mag[best];
  const c = mag[best + 1] ?? 0;
  const d = a - 2 * b + c;
  const off = d !== 0 ? (0.5 * (a - c)) / d : 0;
  return ((best + off) * sr) / size;
}

/* ------------------------------------------------------------------ */
/* WAV encoding                                                        */
/* ------------------------------------------------------------------ */

/** Encode 16-bit PCM WAV. `channels` are equal-length mono buffers (1 = mono, 2 = stereo). */
export function encodeWav(channels: Buf[], sr: number): Uint8Array {
  const nch = channels.length;
  const n = channels[0]?.length ?? 0;
  const dataBytes = n * nch * 2;
  const buf = new ArrayBuffer(44 + dataBytes);
  const v = new DataView(buf);
  const str = (o: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i));
  };
  str(0, 'RIFF');
  v.setUint32(4, 36 + dataBytes, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, nch, true);
  v.setUint32(24, sr, true);
  v.setUint32(28, sr * nch * 2, true);
  v.setUint16(32, nch * 2, true);
  v.setUint16(34, 16, true);
  str(36, 'data');
  v.setUint32(40, dataBytes, true);
  let o = 44;
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < nch; c++) {
      const s = clamp(channels[c][i], -1, 1);
      v.setInt16(o, s < 0 ? Math.round(s * 32768) : Math.round(s * 32767), true);
      o += 2;
    }
  }
  return new Uint8Array(buf);
}

function toBase64(bytes: Uint8Array): string {
  const g = globalThis as unknown as { Buffer?: { from(b: Uint8Array): { toString(enc: string): string } } };
  if (g.Buffer) return g.Buffer.from(bytes).toString('base64');
  let bin = '';
  const CH = 0x8000;
  for (let i = 0; i < bytes.length; i += CH) bin += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + CH)));
  return btoa(bin);
}

export function wavDataUri(channels: Buf[], sr: number): string {
  return 'data:audio/wav;base64,' + toBase64(encodeWav(channels, sr));
}

/** Blob URL for a WAV (browser only). */
export function wavBlobUrl(channels: Buf[], sr: number): string {
  const bytes = encodeWav(channels, sr);
  return URL.createObjectURL(new Blob([bytes.buffer as ArrayBuffer], { type: 'audio/wav' }));
}
