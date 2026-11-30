import { describe, expect, it } from 'vitest';
import {
  Biquad, Osc, Rng, adsr, dominantFrequency, encodeWav, makeBuf, mixInto, peak, percEnv, pinkNoise,
  reverbWet, delayWet, rms, softLimit, whiteNoise, wavDataUri, energyBelow, magnitudeSpectrum,
} from '../synth';

const SR = 22050;

function hasNaN(b: Float32Array) {
  for (let i = 0; i < b.length; i++) if (!Number.isFinite(b[i])) return true;
  return false;
}

describe('synth toolkit', () => {
  it('seeded noise is deterministic and in range', () => {
    const a = whiteNoise(0.2, SR, 42);
    const b = whiteNoise(0.2, SR, 42);
    const c = whiteNoise(0.2, SR, 43);
    expect(Array.from(a)).toEqual(Array.from(b));
    expect(Array.from(a)).not.toEqual(Array.from(c));
    expect(peak(a)).toBeLessThanOrEqual(1);
    const p = pinkNoise(1, SR, 7);
    expect(Array.from(p)).toEqual(Array.from(pinkNoise(1, SR, 7)));
    expect(peak(p)).toBeLessThan(1);
    expect(hasNaN(p)).toBe(false);
    // pink: more low than high energy than white
    expect(energyBelow(p, SR, 1000)).toBeGreaterThan(energyBelow(a, SR, 1000) + 0.1);
  });

  it('Rng is uniform-ish in [0,1)', () => {
    const r = new Rng(1);
    let mn = 1, mx = 0, sum = 0;
    for (let i = 0; i < 10000; i++) {
      const x = r.next();
      mn = Math.min(mn, x);
      mx = Math.max(mx, x);
      sum += x;
    }
    expect(mn).toBeGreaterThanOrEqual(0);
    expect(mx).toBeLessThan(1);
    expect(sum / 10000).toBeCloseTo(0.5, 1);
  });

  it('oscillators stay bounded, have the right pitch and no NaN', () => {
    for (const w of ['sine', 'saw', 'square', 'triangle'] as const) {
      const o = new Osc(w, SR);
      const b = makeBuf(0.5, SR);
      for (let i = 0; i < b.length; i++) b[i] = o.next(440);
      expect(hasNaN(b)).toBe(false);
      expect(peak(b)).toBeLessThanOrEqual(1.25); // PolyBLEP may overshoot slightly
      expect(Math.abs(dominantFrequency(b, SR, 0, 8192) - 440)).toBeLessThan(3);
    }
  });

  it('PolyBLEP saw has less aliasing than a naive saw', () => {
    const f = 3730; // high note: naive saw aliases heavily
    const o = new Osc('saw', SR);
    const bl = makeBuf(0.5, SR);
    const nv = makeBuf(0.5, SR);
    let ph = 0;
    for (let i = 0; i < bl.length; i++) {
      bl[i] = o.next(f);
      nv[i] = 2 * ph - 1;
      ph = (ph + f / SR) % 1;
    }
    // energy in spectrum bins away from the true harmonics of f = aliasing
    const bandAlias = (b: Float32Array) => {
      const size = 8192;
      const mag = magnitudeSpectrum(b, 0, size);
      let e = 0;
      for (let i = 1; i < mag.length; i++) {
        const hz = (i * SR) / size;
        const h = hz / f;
        if (Math.abs(h - Math.round(h)) * f > 40) e += mag[i] * mag[i];
      }
      return e;
    };
    expect(bandAlias(bl)).toBeLessThan(bandAlias(nv) * 0.25);
  });

  it('ADSR envelope shape', () => {
    const a = 0.1, d = 0.2, s = 0.5, r = 0.3, gate = 1;
    expect(adsr(0, a, d, s, r, gate)).toBe(0);
    expect(adsr(a / 2, a, d, s, r, gate)).toBeCloseTo(0.5, 5);
    expect(adsr(a, a, d, s, r, gate)).toBeCloseTo(1, 5);
    expect(adsr(a + d + 0.01, a, d, s, r, gate)).toBeCloseTo(s, 5);
    expect(adsr(gate + r + 0.01, a, d, s, r, gate)).toBe(0);
    expect(adsr(-1, a, d, s, r, gate)).toBe(0);
    // monotonic attack, monotonic decay, monotonic release
    let prev = -1;
    for (let t = 0; t <= a; t += 0.005) {
      const v = adsr(t, a, d, s, r, gate);
      expect(v).toBeGreaterThanOrEqual(prev);
      prev = v;
    }
    prev = 2;
    for (let t = a; t <= gate + r; t += 0.005) {
      const v = adsr(t, a, d, s, r, gate);
      expect(v).toBeLessThanOrEqual(prev + 1e-9);
      prev = v;
    }
    // released before the attack completed: starts from the reached level
    expect(adsr(0.05, 0.1, d, s, r, 0.05)).toBeCloseTo(0.5, 5);
    expect(percEnv(0, 0.01, 0.1)).toBe(0);
    expect(percEnv(0.01, 0.01, 0.1)).toBeCloseTo(1, 5);
    expect(percEnv(0.11, 0.01, 0.1)).toBeCloseTo(Math.exp(-1), 5);
  });

  it('biquad low-pass passes lows and cuts highs', () => {
    const tone = (f: number) => {
      const o = new Osc('sine', SR);
      const lp = new Biquad(SR, 'lowpass', 500, 0.707);
      const b = makeBuf(0.5, SR);
      for (let i = 0; i < b.length; i++) b[i] = lp.process(o.next(f));
      return rms(b, SR * 0.1);
    };
    expect(tone(100)).toBeGreaterThan(0.65);
    expect(tone(5000)).toBeLessThan(0.02);
  });

  it('soft limiter keeps output within the ceiling and is transparent below threshold', () => {
    const b = new Float32Array([0, 0.5, -0.5, 0.79, 1.5, -3, 10, -10]);
    softLimit(b, 0.8, 0.95);
    expect(b[1]).toBe(0.5);
    expect(b[3]).toBeCloseTo(0.79, 6);
    expect(peak(b)).toBeLessThanOrEqual(0.95);
    expect(b[6]).toBeGreaterThan(b[4]);
  });

  it('mixInto wraps tails for loops', () => {
    const dst = new Float32Array(10);
    mixInto(dst, new Float32Array([1, 1, 1, 1]), 0.5, 8, true);
    expect(Array.from(dst)).toEqual([0.5, 0.5, 0, 0, 0, 0, 0, 0, 0.5, 0.5]);
    const d2 = new Float32Array(4);
    mixInto(d2, new Float32Array([1, 1, 1, 1, 1, 1, 1, 1, 1]), 1, 1, true); // wraps twice
    expect(Array.from(d2)).toEqual([2, 3, 2, 2]);
    const d3 = new Float32Array(4);
    mixInto(d3, new Float32Array([1, 1, 1]), 1, 2, false);
    expect(Array.from(d3)).toEqual([0, 0, 1, 1]);
  });

  it('loop-mode reverb/delay are cyclic (tail wraps across the seam)', () => {
    const n = SR; // 1 s loop with an impulse near the end
    const x = new Float32Array(n);
    x[n - 100] = 1;
    const w = reverbWet(x, SR, 0.8, 0.4, { loop: true });
    expect(w.length).toBe(n);
    expect(hasNaN(w)).toBe(false);
    // the tail of the late impulse must appear at the start
    expect(rms(w, 0, 2000)).toBeGreaterThan(1e-4);
    const dly = delayWet(x, SR, 0.25, 0.5, 3000, { loop: true });
    expect(Math.abs(dly[Math.round(SR * 0.25) - 100])).toBeGreaterThan(0.1); // echo wrapped to 0.25s - 100
    const nl = reverbWet(x, SR, 0.8, 0.4, { tail: 0.5 });
    expect(nl.length).toBe(n + SR * 0.5);
  });

  it('WAV encoding writes a correct header (mono + stereo) and clamps samples', () => {
    const b = new Float32Array([0, 1, -1, 2, -2, 0.5]);
    const w = encodeWav([b], 22050);
    const v = new DataView(w.buffer);
    const str = (o: number, n: number) => String.fromCharCode(...Array.from(w.subarray(o, o + n)));
    expect(str(0, 4)).toBe('RIFF');
    expect(v.getUint32(4, true)).toBe(36 + 12);
    expect(str(8, 4)).toBe('WAVE');
    expect(str(12, 4)).toBe('fmt ');
    expect(v.getUint32(16, true)).toBe(16);
    expect(v.getUint16(20, true)).toBe(1);
    expect(v.getUint16(22, true)).toBe(1);
    expect(v.getUint32(24, true)).toBe(22050);
    expect(v.getUint32(28, true)).toBe(44100);
    expect(v.getUint16(32, true)).toBe(2);
    expect(v.getUint16(34, true)).toBe(16);
    expect(str(36, 4)).toBe('data');
    expect(v.getUint32(40, true)).toBe(12);
    expect(w.length).toBe(56);
    expect(v.getInt16(46, true)).toBe(32767);
    expect(v.getInt16(48, true)).toBe(-32768);
    expect(v.getInt16(50, true)).toBe(32767); // clamped
    const st = encodeWav([b, b], 44100);
    const sv = new DataView(st.buffer);
    expect(sv.getUint16(22, true)).toBe(2);
    expect(sv.getUint32(28, true)).toBe(44100 * 4);
    expect(sv.getUint16(32, true)).toBe(4);
    expect(sv.getUint32(40, true)).toBe(24);
    expect(wavDataUri([b], 22050).startsWith('data:audio/wav;base64,UklGR')).toBe(true);
  });
});
