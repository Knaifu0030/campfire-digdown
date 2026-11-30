/**
 * Instrument voices shared by the SFX set and the music sequencer. Each function renders ONE note
 * (including its release tail) into a fresh buffer. Pure + deterministic (seeded noise).
 */
import {
  Biquad,
  FM,
  OnePole,
  Osc,
  PinkNoise,
  Rng,
  TAU,
  adsr,
  makeBuf,
  percEnv,
  saturate,
  type Buf,
} from './synth';

/* ------------------------------------------------------------------ */
/* Tonal                                                               */
/* ------------------------------------------------------------------ */

export interface PluckOpts {
  /** 0..1 brightness of the excitation / loop filter. */
  bright?: number;
  /** Seconds for the string to decay by ~60 dB. */
  decay?: number;
  seed?: number;
}

/** Karplus-Strong plucked string (fractional delay via linear interpolation). */
export function pluck(sr: number, freq: number, dur: number, vel: number, o: PluckOpts = {}): Buf {
  const bright = o.bright ?? 0.5;
  const decay = o.decay ?? 1.2;
  const len = dur + 0.08;
  const out = makeBuf(len, sr);
  const period = sr / freq;
  const n = Math.max(2, Math.floor(period));
  const frac = period - n;
  const line = new Float32Array(n + 2);
  const rng = new Rng(o.seed ?? 1);
  // Excitation: noise low-passed according to brightness, DC removed.
  const lp = new OnePole(sr, 800 + bright * 7000);
  let mean = 0;
  for (let i = 0; i < line.length; i++) {
    line[i] = lp.lp(rng.bi());
    mean += line[i];
  }
  mean /= line.length;
  let pk = 0;
  for (let i = 0; i < line.length; i++) {
    line[i] -= mean;
    pk = Math.max(pk, Math.abs(line[i]));
  }
  for (let i = 0; i < line.length; i++) line[i] /= pk || 1;
  // Per-period loss so amplitude falls 60 dB over `decay` seconds.
  const loss = Math.pow(0.001, 1 / (decay * freq));
  const s = 0.5 * (0.6 + 0.4 * bright); // loop filter blend (lower = darker)
  const L = line.length;
  let w = 0;
  let prev = 0;
  const relStart = Math.floor(dur * sr);
  const relLen = Math.max(1, out.length - relStart);
  // soften the pick: 1.5 ms attack ramp + gentle output low-pass
  const attN = Math.max(1, Math.round(0.0015 * sr));
  const tone = new OnePole(sr, 2500 + bright * 5000);
  for (let i = 0; i < out.length; i++) {
    const r1 = (w - n + L) % L;
    const r0 = (r1 + 1) % L;
    const y = line[r1] * (1 - frac) + line[r0] * frac;
    const f = (y * (1 - s) + prev * s) * loss;
    prev = y;
    line[w] = f;
    w = (w + 1) % L;
    const rel = i < relStart ? 1 : 1 - (i - relStart) / relLen;
    const att = i < attN ? i / attN : 1;
    out[i] = tone.lp(y) * vel * rel * att;
  }
  return out;
}

/** Marimba/kalimba-ish: sine fundamental + fast-decaying 3.93x and 9.2x partials + mallet tick. */
export function marimba(sr: number, freq: number, dur: number, vel: number, decay = 0.45): Buf {
  const len = Math.min(dur + 0.6, decay * 4);
  const out = makeBuf(len, sr);
  const s1 = new Osc('sine', sr);
  const s2 = new Osc('sine', sr);
  const s3 = new Osc('sine', sr);
  const k1 = Math.exp(-1 / (decay * sr));
  const k2 = Math.exp(-1 / (decay * 0.18 * sr));
  const k3 = Math.exp(-1 / (0.012 * sr));
  const att = Math.max(1, Math.round(0.002 * sr));
  const relStart = Math.round((dur + 0.15) * sr);
  const relLen = Math.round(0.12 * sr);
  const f3 = freq * 9.2 < sr * 0.45 ? 0.12 : 0;
  let e1 = 1;
  let e2 = 1;
  let e3 = 1;
  for (let i = 0; i < out.length; i++) {
    let y = s1.next(freq) * e1 + 0.35 * s2.next(freq * 3.93) * e2 + f3 * s3.next(freq * 9.2) * e3;
    if (i < att) y *= i / att;
    if (i > relStart) y *= Math.max(0, 1 - (i - relStart) / relLen);
    out[i] = y * vel * 0.8;
    e1 *= k1;
    e2 *= k2;
    e3 *= k3;
  }
  return out;
}

export interface BellOpts {
  ratio?: number;
  index?: number;
  decay?: number;
}

/** FM bell / glass: inharmonic ratio, modulation index decays faster than the amplitude. */
export function bell(sr: number, freq: number, dur: number, vel: number, o: BellOpts = {}): Buf {
  const ratio = o.ratio ?? 3.5;
  const index = o.index ?? 2.2;
  const decay = o.decay ?? 1.1;
  const len = Math.max(dur, decay * 3);
  const out = makeBuf(len, sr);
  const fm = new FM(sr, ratio);
  const fm2 = new FM(sr, 1.0);
  const kA = Math.exp(-1 / (decay * sr));
  const kI = Math.exp(-1 / (decay * 0.3 * sr));
  const kB = Math.exp(-1 / (decay * 0.5 * sr));
  const att = Math.max(1, Math.round(0.003 * sr));
  const fade = Math.round(0.03 * sr);
  let eA = 1;
  let eI = index;
  let eB = 0.25;
  for (let i = 0; i < out.length; i++) {
    let y = (fm.next(freq, eI) * 0.75 + fm2.next(freq * 2.002, 0.3) * eB) * eA;
    if (i < att) y *= i / att;
    const left = out.length - i;
    if (left < fade) y *= left / fade;
    out[i] = y * vel * 0.8;
    eA *= kA;
    eI *= kI;
    eB *= kB;
  }
  return out;
}

export interface PadOpts {
  cutoff?: number;
  attack?: number;
  release?: number;
  detune?: number; // cents
  seed?: number;
  /** 0..1 mix of saw (bright) vs triangle (soft). */
  saw?: number;
}

/** Warm pad: detuned saws + triangle, low-passed, slow ADSR, gentle filter swell. */
export function pad(sr: number, freq: number, dur: number, vel: number, o: PadOpts = {}): Buf {
  const attack = o.attack ?? 0.4;
  const release = o.release ?? 0.8;
  const cutoff = o.cutoff ?? 1400;
  const det = Math.pow(2, (o.detune ?? 8) / 1200);
  const sawMix = o.saw ?? 0.5;
  const rng = new Rng(o.seed ?? 7);
  const out = makeBuf(dur + release, sr);
  const o1 = new Osc('saw', sr, rng.next());
  const o2 = new Osc('saw', sr, rng.next());
  const tri = new Osc('triangle', sr, rng.next());
  const f1 = new Biquad(sr, 'lowpass', cutoff, 0.6);
  const f2 = new OnePole(sr, cutoff * 1.4);
  const fu = freq * det;
  const fd = freq / det;
  for (let i = 0; i < out.length; i++) {
    const t = i / sr;
    const env = adsr(t, attack, attack * 1.5, 0.8, release, dur);
    if ((i & 63) === 0) f1.set(cutoff * (0.7 + 0.3 * env), 0.6);
    const x = (o1.next(fu) + o2.next(fd)) * 0.5 * sawMix + tri.next(freq) * (1 - sawMix);
    out[i] = f2.lp(f1.process(x)) * env * vel * 0.6;
  }
  return out;
}

export interface BassOpts {
  kind?: 'round' | 'saw' | 'sub';
  cutoff?: number;
  drive?: number;
  release?: number;
}

/** Bass voice: 'round' (sine+tri finger bass), 'saw' (filtered, driven), 'sub' (pure sine). */
export function bass(sr: number, freq: number, dur: number, vel: number, o: BassOpts = {}): Buf {
  const kind = o.kind ?? 'round';
  const release = o.release ?? 0.06;
  const cutoff = o.cutoff ?? 700;
  const drive = o.drive ?? 1.2;
  const out = makeBuf(dur + release, sr);
  const sine = new Osc('sine', sr);
  const tri = new Osc('triangle', sr);
  const saw = new Osc('saw', sr);
  const saw2 = new Osc('saw', sr, 0.3);
  const lp = new Biquad(sr, 'lowpass', cutoff, 0.9);
  const lp2 = new Biquad(sr, 'lowpass', cutoff * 1.5, 0.6);
  for (let i = 0; i < out.length; i++) {
    const t = i / sr;
    let y: number;
    if (kind === 'sub') {
      y = sine.next(freq) * adsr(t, 0.01, 0.2, 0.85, release, dur);
    } else if (kind === 'round') {
      const env = adsr(t, 0.004, 0.25, 0.6, release, dur);
      y = (sine.next(freq) * 0.8 + tri.next(freq * 2) * 0.12 * percEnv(t, 0.002, 0.08)) * env;
      y = saturate(y * drive, 1.2);
    } else {
      const env = adsr(t, 0.003, 0.18, 0.55, release, dur);
      if ((i & 15) === 0) lp.set(cutoff * (1 + 2.5 * percEnv(t, 0.001, 0.07)), 1.1);
      const x = (saw.next(freq) + saw2.next(freq * 1.004)) * 0.5 + sine.next(freq) * 0.6;
      y = saturate(lp2.process(lp.process(x)) * drive, 1.5) * env;
    }
    out[i] = y * vel * 0.9;
  }
  return out;
}

export interface LeadOpts {
  cutoff?: number;
  vibrato?: number; // semitones depth
  attack?: number;
  release?: number;
  square?: number; // 0..1 square mix (rest triangle)
  breath?: number; // 0..1 noise breath
  seed?: number;
}

/** Soft lead: triangle/square blend, low-passed, delayed vibrato, optional breath noise (flute/ocarina). */
export function lead(sr: number, freq: number, dur: number, vel: number, o: LeadOpts = {}): Buf {
  const release = o.release ?? 0.15;
  const attack = o.attack ?? 0.03;
  const vib = o.vibrato ?? 0.15;
  const sq = o.square ?? 0.25;
  const breath = o.breath ?? 0.08;
  const out = makeBuf(dur + release, sr);
  const tri = new Osc('triangle', sr);
  const sqr = new Osc('square', sr, 0, 0.35);
  const lp = new Biquad(sr, 'lowpass', o.cutoff ?? 2400, 0.7);
  const bp = new Biquad(sr, 'bandpass', freq * 2, 2);
  const noise = new Rng(o.seed ?? 3);
  const dc = new OnePole(sr, 25);
  for (let i = 0; i < out.length; i++) {
    const t = i / sr;
    const vibAmt = vib * Math.min(1, Math.max(0, (t - 0.18) / 0.25));
    const f = freq * (1 + 0.0578 * vibAmt * Math.sin(TAU * 5.3 * t));
    const env = adsr(t, attack, 0.15, 0.75, release, dur);
    const x = tri.next(f) * (1 - sq) + sqr.next(f) * sq * 0.6 + bp.process(noise.bi()) * breath;
    out[i] = dc.hp(lp.process(x)) * env * vel * 0.7;
  }
  return out;
}

/** Plain sine with a soft envelope (glass / sub / UI). */
export function sineTone(sr: number, freq: number | ((t: number) => number), dur: number, vel: number, attack = 0.005, release = 0.1): Buf {
  const out = makeBuf(dur + release, sr);
  const o = new Osc('sine', sr);
  const f = typeof freq === 'number' ? () => freq : freq;
  for (let i = 0; i < out.length; i++) {
    const t = i / sr;
    out[i] = o.next(f(t)) * adsr(t, attack, 0.05, 0.85, release, dur) * vel;
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Percussion                                                          */
/* ------------------------------------------------------------------ */

export function kick(sr: number, vel: number, o: { f0?: number; f1?: number; decay?: number; click?: number } = {}): Buf {
  const f0 = o.f0 ?? 150;
  const f1 = o.f1 ?? 48;
  const decay = o.decay ?? 0.22;
  const out = makeBuf(decay * 4, sr);
  const osc = new Osc('sine', sr);
  const click = o.click ?? 0.25;
  const rng = new Rng(11);
  const lp = new OnePole(sr, 3000);
  for (let i = 0; i < out.length; i++) {
    const t = i / sr;
    const f = f1 + (f0 - f1) * Math.exp(-t / 0.035);
    const body = osc.next(f) * percEnv(t, 0.001, decay);
    const c = lp.lp(rng.bi()) * percEnv(t, 0.0003, 0.004) * click;
    out[i] = saturate((body + c) * 1.2, 1.3) * vel;
  }
  return out;
}

export function snare(sr: number, vel: number, seed = 5, o: { tone?: number; decay?: number; snappy?: number } = {}): Buf {
  const decay = o.decay ?? 0.11;
  const out = makeBuf(decay * 5, sr);
  const rng = new Rng(seed);
  const osc = new Osc('triangle', sr);
  const hp = new Biquad(sr, 'highpass', 900, 0.7);
  const lp = new Biquad(sr, 'lowpass', 6500, 0.7);
  const tone = o.tone ?? 190;
  const snappy = o.snappy ?? 0.8;
  for (let i = 0; i < out.length; i++) {
    const t = i / sr;
    const body = osc.next(tone * (1 + 0.4 * Math.exp(-t / 0.01))) * percEnv(t, 0.001, 0.045) * 0.7;
    const n = lp.process(hp.process(rng.bi())) * percEnv(t, 0.001, decay) * snappy;
    out[i] = (body + n) * vel;
  }
  return out;
}

/** Hand clap / rimshot-ish crack (bandpassed noise with 3 quick re-triggers). */
export function clap(sr: number, vel: number, seed = 9): Buf {
  const out = makeBuf(0.35, sr);
  const rng = new Rng(seed);
  const bp = new Biquad(sr, 'bandpass', 1300, 1.4);
  for (let i = 0; i < out.length; i++) {
    const t = i / sr;
    let env = percEnv(t - 0.02, 0.001, 0.09);
    for (const o of [0, 0.009, 0.018]) env = Math.max(env, t >= o && t < 0.02 ? percEnv(t - o, 0.0005, 0.006) : 0);
    out[i] = bp.process(rng.bi()) * env * vel * 1.6;
  }
  return out;
}

export function hat(sr: number, vel: number, seed = 3, open = false): Buf {
  const decay = open ? 0.16 : 0.028;
  const out = makeBuf(decay * 5 + 0.01, sr);
  const rng = new Rng(seed);
  const hp = new Biquad(sr, 'highpass', Math.min(7000, sr * 0.3), 0.8);
  const bp = new Biquad(sr, 'peak', Math.min(9000, sr * 0.4), 1.5, 4);
  for (let i = 0; i < out.length; i++) {
    const t = i / sr;
    out[i] = bp.process(hp.process(rng.bi())) * percEnv(t, 0.0008, decay) * vel * 0.55;
  }
  return out;
}

export function shaker(sr: number, vel: number, seed = 4): Buf {
  const out = makeBuf(0.12, sr);
  const rng = new Rng(seed);
  const bp = new Biquad(sr, 'bandpass', Math.min(5200, sr * 0.35), 1.2);
  for (let i = 0; i < out.length; i++) {
    const t = i / sr;
    const env = t < 0.012 ? t / 0.012 : Math.exp(-(t - 0.012) / 0.03);
    out[i] = bp.process(rng.bi()) * env * vel * 0.9;
  }
  return out;
}

export function tom(sr: number, freq: number, vel: number, decay = 0.2): Buf {
  const out = makeBuf(decay * 4, sr);
  const osc = new Osc('sine', sr);
  const rng = new Rng(17);
  const lp = new OnePole(sr, 1800);
  for (let i = 0; i < out.length; i++) {
    const t = i / sr;
    const f = freq * (1 + 0.5 * Math.exp(-t / 0.03));
    out[i] = (osc.next(f) * percEnv(t, 0.001, decay) + lp.lp(rng.bi()) * percEnv(t, 0.001, 0.015) * 0.3) * vel;
  }
  return out;
}

/** Wooden rim / block click. */
export function rim(sr: number, vel: number, freq = 1700): Buf {
  const out = makeBuf(0.08, sr);
  const a = new Osc('sine', sr);
  const b = new Osc('sine', sr);
  for (let i = 0; i < out.length; i++) {
    const t = i / sr;
    out[i] = (a.next(freq) * percEnv(t, 0.0003, 0.012) + b.next(freq * 0.31) * percEnv(t, 0.0005, 0.02) * 0.7) * vel * 0.7;
  }
  return out;
}

/** Campfire crackle: sparse random pops (deterministic). Length in seconds. */
export function crackle(sr: number, seconds: number, density: number, seed = 21): Buf {
  const out = makeBuf(seconds, sr);
  const rng = new Rng(seed);
  const hp = new Biquad(sr, 'highpass', 1200, 0.7);
  const n = Math.round(seconds * density);
  for (let k = 0; k < n; k++) {
    const at = Math.floor(rng.next() * out.length);
    const amp = 0.2 + 0.8 * Math.pow(rng.next(), 2);
    const tau = 0.0008 + rng.next() * 0.003;
    const len = Math.floor(tau * 6 * sr);
    for (let i = 0; i < len && at + i < out.length; i++) out[at + i] += rng.bi() * amp * Math.exp(-i / (tau * sr));
  }
  // soft hiss bed
  const pink = new PinkNoise(rng);
  const lp = new OnePole(sr, 2500);
  const popLp = new OnePole(sr, 4500);
  for (let i = 0; i < out.length; i++) out[i] = popLp.lp(hp.process(out[i])) + lp.lp(pink.next()) * 0.09;
  return out;
}
