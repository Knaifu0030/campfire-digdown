/**
 * The DIG DOWN sound-effect set, synthesised offline. Every recipe is deterministic: variation `v`
 * seeds its own RNG. Buffers are post-processed (DC block, edge fades, peak-normalised to
 * SFX_PEAK); relative loudness in the game mix comes from `gain`.
 *
 * Tonal sounds render at 32 kHz, noise-heavy ones at 22.05 kHz (cheaper, and keeps hiss soft).
 */
import { bell, lead, marimba, pad, pluck } from './instruments';
import {
  Biquad,
  Osc,
  PinkNoise,
  Rng,
  TAU,
  adsr,
  clamp,
  dcBlock,
  distort,
  fadeEdges,
  makeBuf,
  mixInto,
  mtof,
  normalize,
  percEnv,
  reverbWet,
  saturate,
  softLimit,
  type Buf,
} from './synth';

export const SR_TONAL = 32000;
export const SR_NOISE = 22050;
export const SFX_PEAK = 0.89;

export interface SfxRecipe {
  sr: number;
  /** Number of variations (gem: one per scale step). */
  variants: number;
  /** Upper bound on the rendered length (seconds) - checked by tests. */
  maxDur: number;
  /** Mix gain at playback (0..1). */
  gain: number;
  /** Seamless loop (rendered with a crossfaded seam, played with loop=true). */
  loop?: boolean;
  /** Max simultaneous voices of this sound. */
  voices?: number;
  /** Rendered early at startup (menus need it immediately). */
  early?: boolean;
  render: (v: number, sr: number) => Buf;
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

/** Scatter short filtered-noise grains (gravel, debris, crackle) into `out`. */
function grains(
  out: Buf, sr: number, rng: Rng, count: number, t0: number, t1: number,
  fLo: number, fHi: number, amp: number, tau: number, fade = 0,
) {
  for (let k = 0; k < count; k++) {
    const u = rng.next();
    const at = t0 + (t1 - t0) * (fade > 0 ? Math.pow(u, 1 + fade) : u);
    const f = fLo * Math.pow(fHi / fLo, rng.next());
    const bp = new Biquad(sr, 'bandpass', f, 3 + rng.next() * 4);
    const g = amp * (0.3 + 0.7 * rng.next()) * (fade > 0 ? 1 - ((at - t0) / (t1 - t0)) * 0.8 : 1);
    const ta = tau * (0.5 + rng.next());
    const s = Math.floor(at * sr);
    const len = Math.floor(ta * 6 * sr);
    for (let i = 0; i < len && s + i < out.length; i++) out[s + i] += bp.process(rng.bi()) * g * Math.exp(-i / (ta * sr)) * 3;
  }
}

/** Noise through a (swept) filter with an envelope. */
function noiseLayer(
  out: Buf, sr: number, rng: Rng, type: 'lowpass' | 'highpass' | 'bandpass',
  freq: (t: number) => number, q: number, env: (t: number) => number, gain: number, pink = false,
) {
  const bq = new Biquad(sr, type, freq(0), q);
  const pn = pink ? new PinkNoise(rng) : null;
  for (let i = 0; i < out.length; i++) {
    const t = i / sr;
    if ((i & 15) === 0) bq.set(freq(t), q);
    const n = pn ? pn.next() * 5.45 : rng.bi();
    out[i] += bq.process(n) * env(t) * gain;
  }
}

/** Sine with a pitch function and envelope. */
function toneLayer(out: Buf, sr: number, wave: 'sine' | 'triangle' | 'saw' | 'square', freq: (t: number) => number, env: (t: number) => number, gain: number, cutoff = 0) {
  const o = new Osc(wave, sr);
  const lp = cutoff > 0 ? new Biquad(sr, 'lowpass', cutoff, 0.7) : null;
  for (let i = 0; i < out.length; i++) {
    const t = i / sr;
    const e = env(t);
    const y = o.next(freq(t));
    out[i] += (lp ? lp.process(y) : y) * e * gain;
  }
}

/** Add a reverb tail in place (non-looping; tail must fit in `out`). */
function addVerb(out: Buf, sr: number, wet: number, size = 0.7, damp = 0.5) {
  const w = reverbWet(out, sr, size, damp, { tail: 0 });
  for (let i = 0; i < out.length; i++) out[i] += w[i] * wet;
}

/** Crossfade the last `fade` seconds into the start; returns a seamless loop. */
export function loopify(buf: Buf, sr: number, fade: number): Buf {
  const nf = Math.round(fade * sr);
  const n = buf.length - nf;
  const out = buf.slice(0, n);
  for (let i = 0; i < nf; i++) {
    const a = i / nf; // equal-power crossfade
    out[i] = buf[i] * Math.sin((a * Math.PI) / 2) + buf[n + i] * Math.cos((a * Math.PI) / 2);
  }
  return out;
}

const env = (attack: number, tau: number, delay = 0) => (t: number) => percEnv(t - delay, attack, tau);

/** C major pentatonic from C5: the gem pluck ladder (fits every track: all are white-key modes). */
export const GEM_NOTES = [72, 74, 76, 79, 81, 84, 86, 88, 91, 93, 96, 98];

/* ------------------------------------------------------------------ */
/* Recipes                                                             */
/* ------------------------------------------------------------------ */

function digSoil(v: number, sr: number): Buf {
  const rng = new Rng(100 + v);
  const out = makeBuf(0.22, sr);
  const f0 = 120 + v * 9;
  toneLayer(out, sr, 'sine', (t) => 48 + (f0 - 48) * Math.exp(-t / 0.03), env(0.002, 0.055), 0.9);
  noiseLayer(out, sr, rng, 'lowpass', () => 700 + v * 80, 0.8, env(0.001, 0.035), 0.9, true);
  grains(out, sr, rng, 7, 0.01, 0.16, 500, 2200, 0.12, 0.006, 1.5);
  return out;
}

function digStone(v: number, sr: number): Buf {
  const rng = new Rng(200 + v);
  const out = makeBuf(0.2, sr);
  const f = 1900 + v * 260;
  noiseLayer(out, sr, rng, 'bandpass', () => f, 9, env(0.0005, 0.022), 1.4);
  noiseLayer(out, sr, rng, 'bandpass', () => f * 1.53, 12, env(0.0005, 0.014), 0.7);
  toneLayer(out, sr, 'sine', (t) => 210 * (1 + 0.3 * Math.exp(-t / 0.01)), env(0.001, 0.03), 0.6);
  grains(out, sr, rng, 5, 0.02, 0.14, 1500, 4000, 0.06, 0.004, 1);
  return out;
}

function digMagma(v: number, sr: number): Buf {
  const rng = new Rng(300 + v);
  const out = makeBuf(0.28, sr);
  noiseLayer(out, sr, rng, 'bandpass', (t) => 900 - t * 1500 + v * 60, 1.6, env(0.001, 0.05), 1.0, true);
  toneLayer(out, sr, 'sine', (t) => 45 + 60 * Math.exp(-t / 0.025), env(0.002, 0.07), 0.8);
  grains(out, sr, rng, 14, 0.0, 0.22, 800, 3500, 0.18, 0.003, 1.2);
  distort(out, 2.2, 0.7);
  // soft hiss tail
  noiseLayer(out, sr, rng, 'highpass', () => 3000, 0.7, (t) => percEnv(t - 0.03, 0.03, 0.08) * 0.5, 0.08);
  return out;
}

function digCrystal(v: number, sr: number): Buf {
  const rng = new Rng(400 + v);
  const out = makeBuf(0.42, sr);
  noiseLayer(out, sr, rng, 'highpass', () => 2600, 0.8, env(0.0003, 0.007), 0.9);
  toneLayer(out, sr, 'sine', (t) => 160 * (1 + 0.4 * Math.exp(-t / 0.01)), env(0.001, 0.025), 0.5);
  const chord = [[84, 91], [86, 93], [88, 96], [81, 88]][v % 4];
  chord.forEach((m, k) => mixInto(out, bell(sr, mtof(m), 0.1, 1, { ratio: 2.76, index: 1.2, decay: 0.09 }), 0.28, Math.round((0.004 + k * 0.012) * sr)));
  return out;
}

function gemPluck(v: number, sr: number): Buf {
  const m = GEM_NOTES[clamp(v, 0, GEM_NOTES.length - 1)];
  const f = mtof(m);
  const out = makeBuf(0.5, sr);
  mixInto(out, pluck(sr, f, 0.35, 1, { bright: 0.75, decay: 0.7, seed: 500 + v }), 0.8);
  // sparkle: octave-up sine ping, very short
  toneLayer(out, sr, 'sine', () => f * 2, env(0.001, 0.05), 0.25);
  // body: fundamental sine so the pitch reads clearly
  toneLayer(out, sr, 'sine', () => f, env(0.002, 0.16), 0.45);
  return out;
}

function deathRock(_v: number, sr: number): Buf {
  const rng = new Rng(600);
  const out = makeBuf(1.25, sr);
  toneLayer(out, sr, 'sine', (t) => 34 + 80 * Math.exp(-t / 0.06), env(0.001, 0.28), 1.0);
  noiseLayer(out, sr, rng, 'lowpass', (t) => 2600 * Math.exp(-t / 0.08) + 150, 0.9, env(0.0005, 0.09), 1.2);
  noiseLayer(out, sr, rng, 'lowpass', () => 180, 0.7, env(0.02, 0.45), 1.4, true);
  grains(out, sr, rng, 22, 0.05, 1.0, 400, 3000, 0.1, 0.006, 2);
  distort(out, 1.8, 0.6);
  return out;
}

function crackedSmash(v: number, sr: number): Buf {
  const rng = new Rng(700 + v);
  const out = makeBuf(0.75, sr);
  noiseLayer(out, sr, rng, 'highpass', () => 1800, 0.7, env(0.0003, 0.02), 1.1);
  // glassy pings
  for (let k = 0; k < 6; k++) {
    const f = 2400 + rng.next() * 3200;
    const d = k * 0.011 + rng.next() * 0.01;
    toneLayer(out, sr, 'sine', () => f, (t) => percEnv(t - d, 0.0005, 0.05 + rng.next() * 0.04), 0.13);
  }
  toneLayer(out, sr, 'sine', (t) => 55 + 40 * Math.exp(-t / 0.05), env(0.004, 0.22), 0.9);
  noiseLayer(out, sr, rng, 'lowpass', () => 220, 0.7, env(0.01, 0.25), 0.9, true);
  grains(out, sr, rng, 12, 0.03, 0.6, 1500, 6000, 0.06, 0.004, 2);
  return out;
}

function tnt(v: number, sr: number): Buf {
  const rng = new Rng(800 + v);
  const out = makeBuf(1.7, sr);
  toneLayer(out, sr, 'sine', (t) => 30 + 70 * Math.exp(-t / 0.08), env(0.001, 0.4), 1.1);
  noiseLayer(out, sr, rng, 'lowpass', (t) => 200 + 3200 * Math.exp(-t / 0.12), 0.8, env(0.0008, 0.35), 1.5, true);
  noiseLayer(out, sr, rng, 'highpass', () => 2500, 0.7, env(0.0003, 0.012), 0.6);
  grains(out, sr, rng, 40, 0.15, 1.5, 300, 4500, 0.09, 0.008, 2.5);
  distort(out, 2.5, 0.8);
  return out;
}

function lavaSizzle(v: number, sr: number): Buf {
  const rng = new Rng(900 + v);
  const out = makeBuf(0.65, sr);
  noiseLayer(out, sr, rng, 'highpass', () => 2400 + v * 300, 0.7, (t) => percEnv(t, 0.012, 0.18) * (0.6 + 0.4 * Math.sin(TAU * 31 * t)), 0.7);
  grains(out, sr, rng, 30, 0, 0.5, 2500, 7000, 0.12, 0.0015, 1);
  noiseLayer(out, sr, rng, 'lowpass', () => 500, 0.7, env(0.005, 0.06), 0.6, true);
  return out;
}

function whoosh(seed: number, sr: number, dur: number, f0: number, f1: number, rise: number): Buf {
  const rng = new Rng(seed);
  const out = makeBuf(dur, sr);
  const shape = (t: number) => {
    const x = t / dur;
    return x < rise ? Math.sin(((x / rise) * Math.PI) / 2) : Math.pow(Math.cos((((x - rise) / (1 - rise)) * Math.PI) / 2), 2);
  };
  noiseLayer(out, sr, rng, 'bandpass', (t) => f0 * Math.pow(f1 / f0, t / dur), 1.8, shape, 1, true);
  noiseLayer(out, sr, rng, 'bandpass', (t) => 1.7 * f0 * Math.pow(f1 / f0, t / dur), 3, shape, 0.35, true);
  return out;
}

const nearMiss = (v: number, sr: number) => whoosh(1000 + v, sr, 0.32, 500 + v * 70, 2600 + v * 200, 0.55);

function dash(v: number, sr: number): Buf {
  const out = whoosh(1100 + v, sr, 0.3, 2800 - v * 200, 420, 0.12);
  toneLayer(out, sr, 'sine', (t) => 70 + 140 * Math.exp(-t / 0.05), env(0.003, 0.07), 0.55);
  return out;
}

function puShield(_v: number, sr: number): Buf {
  const out = makeBuf(0.9, sr);
  [72, 76, 79, 84, 88].forEach((m, k) => mixInto(out, bell(sr, mtof(m), 0.1, 0.7 - k * 0.06, { ratio: 3.01, index: 1.4, decay: 0.25 }), 0.4, Math.round(k * 0.045 * sr)));
  toneLayer(out, sr, 'sine', (t) => 600 * Math.pow(4, Math.min(1, t / 0.5)), (t) => adsr(t, 0.05, 0.2, 0.5, 0.25, 0.4) * (0.7 + 0.3 * Math.sin(TAU * 14 * t)), 0.18);
  addVerb(out, sr, 0.6, 0.6);
  return out;
}

function puMagnet(_v: number, sr: number): Buf {
  const out = makeBuf(0.65, sr);
  const lp = new Biquad(sr, 'lowpass', 900, 3);
  const o = new Osc('saw', sr);
  const o2 = new Osc('square', sr);
  for (let i = 0; i < out.length; i++) {
    const t = i / sr;
    const wob = Math.sin(TAU * 11 * t);
    if ((i & 15) === 0) lp.set(700 + 900 * (0.5 + 0.5 * wob), 4);
    const f = 220 * (1 + 0.06 * wob) * (1 + 0.5 * Math.min(1, t / 0.4));
    out[i] = lp.process(o.next(f) * 0.6 + o2.next(f * 0.5) * 0.3) * adsr(t, 0.01, 0.1, 0.8, 0.2, 0.42);
  }
  mixInto(out, bell(sr, mtof(88), 0.1, 0.5, { ratio: 1.41, index: 1, decay: 0.15 }), 0.5, Math.round(0.02 * sr));
  return out;
}

function puSpeed(_v: number, sr: number): Buf {
  const rng = new Rng(1200);
  const out = makeBuf(0.7, sr);
  const sweep = (t: number) => 180 * Math.pow(9, Math.min(1, t / 0.5));
  const lp = new Biquad(sr, 'lowpass', 600, 2);
  const o = new Osc('saw', sr);
  const o2 = new Osc('saw', sr, 0.4);
  for (let i = 0; i < out.length; i++) {
    const t = i / sr;
    if ((i & 15) === 0) lp.set(400 + 4200 * Math.min(1, t / 0.5), 2.5);
    const f = sweep(t);
    out[i] = lp.process(o.next(f) + o2.next(f * 1.5)) * 0.45 * adsr(t, 0.02, 0.1, 0.9, 0.15, 0.52);
  }
  noiseLayer(out, sr, rng, 'bandpass', (t) => 800 * Math.pow(6, Math.min(1, t / 0.5)), 2, (t) => adsr(t, 0.4, 0.1, 0.5, 0.15, 0.5), 0.3);
  return out;
}

/** Motor at `f` Hz with grinding noise; shared by the drill pickup (rev) and the drill loop. */
function motor(out: Buf, sr: number, rng: Rng, freq: (t: number) => number, amp: (t: number) => number) {
  const lp = new Biquad(sr, 'lowpass', 1400, 1.2);
  const o = new Osc('saw', sr);
  const o2 = new Osc('square', sr, 0.25, 0.3);
  const grind = new Biquad(sr, 'bandpass', 2200, 2);
  let gPhase = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / sr;
    const f = freq(t);
    gPhase += (f * 0.5) / sr; // teeth chatter at half the motor frequency
    const teeth = 0.55 + 0.45 * Math.sin(TAU * gPhase);
    const y = lp.process(o.next(f) * 0.6 + o2.next(f * 2) * 0.25) + grind.process(rng.bi()) * 0.5 * teeth;
    out[i] += saturate(y * 1.4, 1.5) * amp(t);
  }
}

function puDrill(_v: number, sr: number): Buf {
  const rng = new Rng(1300);
  const out = makeBuf(0.85, sr);
  motor(out, sr, rng, (t) => 40 + 80 * (1 - Math.exp(-t / 0.18)) + 15 * Math.sin(TAU * 3 * t) * Math.min(1, t / 0.3), (t) => adsr(t, 0.03, 0.1, 0.9, 0.25, 0.58));
  return out;
}

function powerDown(_v: number, sr: number): Buf {
  const out = makeBuf(0.55, sr);
  toneLayer(out, sr, 'triangle', (t) => mtof(79) * Math.pow(0.5, Math.min(1, t / 0.35)), (t) => adsr(t, 0.01, 0.1, 0.7, 0.15, 0.36), 0.5, 2500);
  toneLayer(out, sr, 'sine', (t) => mtof(67) * Math.pow(0.5, Math.min(1, t / 0.35)), (t) => adsr(t, 0.01, 0.1, 0.7, 0.15, 0.36), 0.35);
  return out;
}

function shieldBreak(_v: number, sr: number): Buf {
  const rng = new Rng(1400);
  const out = makeBuf(0.75, sr);
  noiseLayer(out, sr, rng, 'highpass', () => 2200, 0.7, env(0.0003, 0.03), 1.0);
  for (let k = 0; k < 9; k++) {
    const f = 1800 + rng.next() * 4000;
    const d = rng.next() * 0.08;
    toneLayer(out, sr, 'sine', () => f, (t) => percEnv(t - d, 0.0004, 0.04 + rng.next() * 0.08), 0.12);
  }
  toneLayer(out, sr, 'triangle', (t) => mtof(88) * Math.pow(0.25, Math.min(1, t / 0.5)), env(0.002, 0.18), 0.3, 3000);
  addVerb(out, sr, 0.4, 0.5);
  return out;
}

function revive(_v: number, sr: number): Buf {
  const out = makeBuf(1.6, sr);
  // C major add9 rising: C4 G4 C5 E5 G5 D6
  [60, 67, 72, 76, 79, 86].forEach((m, k) => mixInto(out, pad(sr, mtof(m), 0.9 - k * 0.06, 0.55, { attack: 0.08, release: 0.45, cutoff: 2600, seed: k, saw: 0.35 }), 0.45, Math.round(k * 0.07 * sr)));
  [84, 88, 91, 96].forEach((m, k) => mixInto(out, bell(sr, mtof(m), 0.1, 0.35, { ratio: 3.01, index: 1, decay: 0.3 }), 0.4, Math.round((0.3 + k * 0.08) * sr)));
  addVerb(out, sr, 0.7, 0.7);
  return out;
}

function eventWarning(_v: number, sr: number): Buf {
  const out = makeBuf(0.85, sr);
  // Two soft "wee-oo" pulses, triangle + sine, low-passed: urgent but not shrill.
  const f = (t: number) => {
    const ph = (t % 0.4) / 0.4;
    return 620 + 300 * Math.sin(Math.PI * Math.min(1, ph * 1.15));
  };
  const e = (t: number) => (t < 0.8 ? adsr(t % 0.4, 0.02, 0.08, 0.8, 0.08, 0.3) : 0);
  toneLayer(out, sr, 'triangle', f, e, 0.5, 2200);
  toneLayer(out, sr, 'sine', (t) => f(t) * 0.5, e, 0.3);
  return out;
}

function eventStart(_v: number, sr: number): Buf {
  const rng = new Rng(1500);
  const out = makeBuf(0.9, sr);
  // Stab: Am7(add11) voicing A3 E4 G4 C5 D5, filtered saw "brass", fast filter fall.
  for (const m of [57, 64, 67, 72, 74]) {
    const o = new Osc('saw', sr, rng.next());
    const lp = new Biquad(sr, 'lowpass', 3000, 1);
    for (let i = 0; i < out.length; i++) {
      const t = i / sr;
      if ((i & 15) === 0) lp.set(500 + 3500 * Math.exp(-t / 0.12), 1.2);
      out[i] += lp.process(o.next(mtof(m))) * adsr(t, 0.008, 0.2, 0.3, 0.25, 0.3) * 0.22;
    }
  }
  toneLayer(out, sr, 'sine', (t) => 50 + 90 * Math.exp(-t / 0.04), env(0.001, 0.15), 0.7);
  noiseLayer(out, sr, rng, 'highpass', () => 5000, 0.7, env(0.002, 0.25), 0.2);
  addVerb(out, sr, 0.3, 0.6);
  return out;
}

function comboEnd(_v: number, sr: number): Buf {
  const out = makeBuf(0.16, sr);
  toneLayer(out, sr, 'sine', (t) => 1300 * Math.pow(0.6, t / 0.05), env(0.0005, 0.018), 0.8);
  toneLayer(out, sr, 'sine', () => 420, env(0.0008, 0.03), 0.3);
  return out;
}

function brass(sr: number, m: number, dur: number, vel: number, seed: number): Buf {
  const out = makeBuf(dur + 0.3, sr);
  const o = new Osc('saw', sr, seed * 0.13);
  const o2 = new Osc('saw', sr, seed * 0.37);
  const lp = new Biquad(sr, 'lowpass', 1000, 0.9);
  const f = mtof(m);
  for (let i = 0; i < out.length; i++) {
    const t = i / sr;
    const e = adsr(t, 0.025, 0.15, 0.75, 0.25, dur);
    if ((i & 15) === 0) lp.set(600 + 2600 * e * (0.8 + 0.2 * Math.exp(-t / 0.1)), 0.9);
    const vib = 1 + 0.004 * Math.sin(TAU * 5.5 * t) * Math.min(1, t / 0.3);
    out[i] = lp.process(o.next(f * vib) + o2.next(f * vib * 1.003)) * e * vel * 0.5;
  }
  return out;
}

function newBest(_v: number, sr: number): Buf {
  const out = makeBuf(2.0, sr);
  const b = 0.11; // triplet unit
  // G4 G4 G4 | C5 (long) with harmony; then sparkle.
  const notes: [number, number, number][] = [
    [0, 67, b * 0.8], [b, 67, b * 0.8], [2 * b, 67, b * 0.8], [3 * b, 72, 0.75],
  ];
  for (const [t, m, d] of notes) {
    mixInto(out, brass(sr, m, d, 0.9, m), 0.5, Math.round(t * sr));
    mixInto(out, brass(sr, m - (m === 72 ? 8 : 3), d, 0.6, m + 1), 0.35, Math.round(t * sr));
  }
  mixInto(out, brass(sr, 76, 0.75, 0.6, 3), 0.35, Math.round(3 * b * sr));
  [84, 88, 91, 96].forEach((m, k) => mixInto(out, bell(sr, mtof(m), 0.1, 0.35, { ratio: 3.01, index: 1, decay: 0.3 }), 0.35, Math.round((3 * b + 0.1 + k * 0.07) * sr)));
  addVerb(out, sr, 0.45, 0.65);
  return out;
}

function missionComplete(_v: number, sr: number): Buf {
  const out = makeBuf(1.1, sr);
  [72, 76, 79, 84].forEach((m, k) => mixInto(out, marimba(sr, mtof(m), 0.1, 0.8, 0.35), 0.55, Math.round(k * 0.075 * sr)));
  mixInto(out, bell(sr, mtof(88), 0.1, 0.4, { ratio: 3.01, index: 1.2, decay: 0.3 }), 0.4, Math.round(0.3 * sr));
  addVerb(out, sr, 0.35, 0.5);
  return out;
}

function uiMove(v: number, sr: number): Buf {
  const out = makeBuf(0.06, sr);
  toneLayer(out, sr, 'sine', () => (v ? 1480 : 1320), env(0.0008, 0.012), 0.8);
  return out;
}

function uiSelect(_v: number, sr: number): Buf {
  const out = makeBuf(0.18, sr);
  toneLayer(out, sr, 'triangle', () => mtof(88), env(0.001, 0.025), 0.6, 5000);
  toneLayer(out, sr, 'triangle', () => mtof(93), (t) => percEnv(t - 0.05, 0.001, 0.04), 0.6, 5000);
  return out;
}

function uiBack(_v: number, sr: number): Buf {
  const out = makeBuf(0.16, sr);
  toneLayer(out, sr, 'triangle', () => mtof(81), env(0.001, 0.025), 0.5, 4000);
  toneLayer(out, sr, 'triangle', () => mtof(76), (t) => percEnv(t - 0.045, 0.001, 0.035), 0.5, 4000);
  return out;
}

function uiBuy(_v: number, sr: number): Buf {
  const out = makeBuf(0.45, sr);
  toneLayer(out, sr, 'square', () => mtof(83), (t) => (t < 0.06 ? percEnv(t, 0.001, 0.2) : 0), 0.3, 3500);
  toneLayer(out, sr, 'square', () => mtof(88), (t) => percEnv(t - 0.06, 0.001, 0.12), 0.3, 3500);
  mixInto(out, bell(sr, mtof(100), 0.05, 0.25, { ratio: 3.01, index: 0.8, decay: 0.08 }), 0.4, Math.round(0.06 * sr));
  return out;
}

function uiDenied(_v: number, sr: number): Buf {
  const out = makeBuf(0.26, sr);
  const e = (t: number) => (t < 0.09 ? adsr(t, 0.003, 0.02, 0.8, 0.02, 0.07) : adsr(t - 0.11, 0.003, 0.02, 0.8, 0.03, 0.08));
  toneLayer(out, sr, 'square', () => 147, e, 0.4, 900);
  toneLayer(out, sr, 'square', () => 155, e, 0.3, 900);
  return out;
}

function gameOver(_v: number, sr: number): Buf {
  const out = makeBuf(2.4, sr);
  // E4 -> C4 -> A3 falling over an Am pad with low D/F colour: "the lantern goes out".
  [[0, 76], [0.32, 72], [0.64, 69]].forEach(([t, m]) => mixInto(out, marimba(sr, mtof(m), 0.25, 0.85, 0.6), 0.5, Math.round(t * sr)));
  [45, 52, 60, 64].forEach((m, k) => mixInto(out, pad(sr, mtof(m), 1.3, 0.5, { attack: 0.3, release: 0.6, cutoff: 1100, seed: 40 + k, saw: 0.3 }), 0.4, Math.round(0.6 * sr)));
  mixInto(out, lead(sr, mtof(64), 0.9, 0.35, { vibrato: 0.2, cutoff: 1800 }), 0.4, Math.round(0.9 * sr));
  addVerb(out, sr, 0.5, 0.8);
  return out;
}

function drillLoop(_v: number, sr: number): Buf {
  const rng = new Rng(1600);
  const out = makeBuf(1.1, sr);
  // Motor at 110 Hz with an 8 Hz load wobble; seam crossfaded over 0.1 s.
  motor(out, sr, rng, (t) => 110 + 6 * Math.sin(TAU * 8 * t), () => 0.8);
  return loopify(out, sr, 0.1);
}

function heatLoop(_v: number, sr: number): Buf {
  const rng = new Rng(1700);
  const out = makeBuf(0.8, sr);
  // Heartbeat-like low "thump-thump" at 75 bpm + muffled breath; envelope returns to 0 before the end.
  const thump = (d: number, g: number) => toneLayer(out, sr, 'sine', (t) => 48 + 30 * Math.exp(-(t - d) / 0.03), (t) => percEnv(t - d, 0.006, 0.09) * g, 1);
  thump(0, 1);
  thump(0.22, 0.65);
  noiseLayer(out, sr, rng, 'lowpass', () => 350, 0.7, (t) => Math.sin(Math.PI * t / 0.8) ** 2 * 0.25, 0.6, true);
  return out;
}

/* ------------------------------------------------------------------ */
/* Registry                                                            */
/* ------------------------------------------------------------------ */

const T = SR_TONAL;
const N = SR_NOISE;

export const SFX_RECIPES = {
  dig_soil: { sr: N, variants: 4, maxDur: 0.25, gain: 0.45, voices: 4, render: digSoil },
  dig_stone: { sr: N, variants: 4, maxDur: 0.25, gain: 0.5, voices: 4, render: digStone },
  dig_magma: { sr: N, variants: 4, maxDur: 0.3, gain: 0.34, voices: 4, render: digMagma },
  dig_crystal: { sr: T, variants: 4, maxDur: 0.45, gain: 0.6, voices: 4, render: digCrystal },
  gem: { sr: T, variants: GEM_NOTES.length, maxDur: 0.55, gain: 0.42, voices: 6, render: gemPluck },
  death_rock: { sr: N, variants: 1, maxDur: 1.3, gain: 0.85, voices: 1, render: deathRock },
  cracked_smash: { sr: T, variants: 3, maxDur: 0.8, gain: 0.6, voices: 3, render: crackedSmash },
  tnt: { sr: N, variants: 2, maxDur: 1.8, gain: 0.8, voices: 3, render: tnt },
  lava_sizzle: { sr: N, variants: 3, maxDur: 0.7, gain: 0.45, voices: 2, render: lavaSizzle },
  near_miss: { sr: N, variants: 3, maxDur: 0.35, gain: 0.4, voices: 2, render: nearMiss },
  dash: { sr: N, variants: 3, maxDur: 0.35, gain: 0.45, voices: 2, render: dash },
  pu_shield: { sr: T, variants: 1, maxDur: 0.95, gain: 0.55, voices: 1, render: puShield },
  pu_magnet: { sr: T, variants: 1, maxDur: 0.7, gain: 0.5, voices: 1, render: puMagnet },
  pu_speed: { sr: T, variants: 1, maxDur: 0.75, gain: 0.5, voices: 1, render: puSpeed },
  pu_drill: { sr: N, variants: 1, maxDur: 0.9, gain: 0.36, voices: 1, render: puDrill },
  power_down: { sr: T, variants: 1, maxDur: 0.6, gain: 0.35, voices: 2, render: powerDown },
  shield_break: { sr: T, variants: 1, maxDur: 0.8, gain: 0.6, voices: 1, render: shieldBreak },
  revive: { sr: T, variants: 1, maxDur: 1.7, gain: 0.6, voices: 1, render: revive },
  event_warning: { sr: T, variants: 1, maxDur: 0.9, gain: 0.4, voices: 1, render: eventWarning },
  event_start: { sr: T, variants: 1, maxDur: 0.95, gain: 0.5, voices: 1, render: eventStart },
  combo_end: { sr: T, variants: 1, maxDur: 0.2, gain: 0.45, voices: 1, render: comboEnd },
  new_best: { sr: T, variants: 1, maxDur: 2.1, gain: 0.6, voices: 1, render: newBest },
  mission_complete: { sr: T, variants: 1, maxDur: 1.2, gain: 0.55, voices: 1, render: missionComplete },
  ui_move: { sr: T, variants: 2, maxDur: 0.08, gain: 0.3, voices: 2, early: true, render: uiMove },
  ui_select: { sr: T, variants: 1, maxDur: 0.2, gain: 0.35, voices: 2, early: true, render: uiSelect },
  ui_back: { sr: T, variants: 1, maxDur: 0.2, gain: 0.3, voices: 2, early: true, render: uiBack },
  ui_buy: { sr: T, variants: 1, maxDur: 0.5, gain: 0.26, voices: 2, early: true, render: uiBuy },
  ui_denied: { sr: T, variants: 1, maxDur: 0.3, gain: 0.35, voices: 1, early: true, render: uiDenied },
  game_over: { sr: T, variants: 1, maxDur: 2.5, gain: 0.45, voices: 1, render: gameOver },
  drill_loop: { sr: N, variants: 1, maxDur: 1.1, gain: 0.22, voices: 1, loop: true, render: drillLoop },
  heat_loop: { sr: N, variants: 1, maxDur: 0.85, gain: 0.32, voices: 1, loop: true, render: heatLoop },
} satisfies Record<string, SfxRecipe>;

export type SfxId = keyof typeof SFX_RECIPES;
export const SFX_IDS = Object.keys(SFX_RECIPES) as SfxId[];

/** Render one variation of an SFX, post-processed (DC block, fades, soft limit, peak-normalise). */
export function renderSfx(id: SfxId, variant = 0): Buf {
  const r: SfxRecipe = SFX_RECIPES[id];
  const v = clamp(Math.floor(variant), 0, r.variants - 1);
  const buf = r.render(v, r.sr);
  if (!r.loop) {
    dcBlock(buf, r.sr, 25);
    fadeEdges(buf, r.sr, 0.0005, 0.015);
  }
  normalize(buf, 1);
  softLimit(buf, 0.85, 1);
  return normalize(buf, SFX_PEAK);
}
