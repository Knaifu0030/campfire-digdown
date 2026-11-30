import { describe, expect, it } from 'vitest';
import { GEM_NOTES, SFX_IDS, SFX_PEAK, SFX_RECIPES, renderSfx, type SfxId } from '../sfx';
import { MUSIC_SR, TRACK_IDS, TRACKS, renderTrack, type RenderedTrack } from '../music';
import { dominantFrequency, energyAbove, mtof, peak, rms, windowedRms } from '../synth';

function finite(b: Float32Array) {
  for (let i = 0; i < b.length; i++) if (!Number.isFinite(b[i])) return false;
  return true;
}

/** 99.9th percentile of |x[i] - x[i-1]|. */
function stepP999(b: Float32Array) {
  const d = new Float32Array(b.length - 1);
  for (let i = 1; i < b.length; i++) d[i - 1] = Math.abs(b[i] - b[i - 1]);
  d.sort();
  return d[Math.floor(d.length * 0.999)];
}

describe('sfx set', () => {
  it.each(SFX_IDS)('%s renders every variant: non-silent, unclipped, bounded duration', (id) => {
    const r = SFX_RECIPES[id];
    for (let v = 0; v < r.variants; v++) {
      const b = renderSfx(id, v);
      expect(finite(b)).toBe(true);
      expect(peak(b)).toBeGreaterThan(0.5);
      expect(peak(b)).toBeLessThanOrEqual(SFX_PEAK + 1e-6);
      expect(b.length / r.sr).toBeLessThanOrEqual(r.maxDur + 1e-6);
      expect(b.length / r.sr).toBeGreaterThan(0.03);
      expect(rms(b)).toBeGreaterThan(0.01);
    }
  });

  it('is deterministic', () => {
    for (const id of ['dig_soil', 'gem', 'tnt', 'revive'] as SfxId[]) {
      expect(Array.from(renderSfx(id, 1))).toEqual(Array.from(renderSfx(id, 1)));
    }
  });

  it('variations differ', () => {
    for (const id of SFX_IDS.filter((i) => SFX_RECIPES[i].variants > 1)) {
      const a = renderSfx(id, 0);
      const b = renderSfx(id, 1);
      const same = a.length === b.length && a.every((x, i) => x === b[i]);
      expect(same, id).toBe(false);
    }
  });

  it('mix loudness (windowed RMS x gain) stays within a sane band', () => {
    const loud: Record<string, number> = {};
    for (const id of SFX_IDS) {
      const r = SFX_RECIPES[id];
      loud[id] = 20 * Math.log10(windowedRms(renderSfx(id, 0), r.sr) * r.gain);
    }
    const vals = Object.values(loud);
    expect(Math.max(...vals) - Math.min(...vals)).toBeLessThan(18);
    // repeated dig sounds stay within 6 dB of each other across biomes
    const digs = [loud.dig_soil, loud.dig_stone, loud.dig_magma, loud.dig_crystal];
    expect(Math.max(...digs) - Math.min(...digs)).toBeLessThan(6);
    // big impacts are the loudest things; UI blips are among the quietest
    expect(loud.tnt).toBeGreaterThan(loud.dig_soil + 6);
    expect(loud.death_rock).toBeGreaterThan(loud.gem + 6);
    expect(loud.ui_move).toBeLessThan(loud.gem);
  });

  it('gem pluck fundamentals match the pentatonic ladder', () => {
    GEM_NOTES.forEach((m, v) => {
      const f = dominantFrequency(renderSfx('gem', v), SFX_RECIPES.gem.sr, 0, 8192);
      expect(Math.abs(1200 * Math.log2(f / mtof(m)))).toBeLessThan(10);
    });
  });

  it('no harsh top end: < 25% of energy above 10 kHz for any 32 kHz sound', () => {
    for (const id of SFX_IDS.filter((i) => SFX_RECIPES[i].sr > 20000)) {
      expect(energyAbove(renderSfx(id, 0), SFX_RECIPES[id].sr, 10000, 1024), id).toBeLessThan(0.25);
    }
  });

  it('looping sounds are seamless', () => {
    for (const id of SFX_IDS.filter((i) => (SFX_RECIPES[i] as { loop?: boolean }).loop)) {
      const b = renderSfx(id, 0);
      expect(Math.abs(b[b.length - 1] - b[0]), id).toBeLessThanOrEqual(stepP999(b) + 1e-6);
    }
  });
});

describe('music', () => {
  const tracks = new Map<string, RenderedTrack>();
  const get = (id: (typeof TRACK_IDS)[number]) => {
    if (!tracks.has(id)) tracks.set(id, renderTrack(id));
    return tracks.get(id)!;
  };

  it.each(TRACK_IDS)('%s renders a valid, seamless loop', (id) => {
    const t = get(id);
    const def = TRACKS[id]();
    expect(t.sr).toBe(MUSIC_SR);
    expect(t.seconds).toBeCloseTo((def.bars * 4 * 60) / def.bpm, 2);
    expect(t.seconds).toBeGreaterThanOrEqual(30);
    expect(t.seconds).toBeLessThanOrEqual(60);
    for (const b of [t.main, t.inten].filter(Boolean) as Float32Array[]) {
      expect(finite(b)).toBe(true);
      expect(peak(b)).toBeLessThan(0.96);
      // seam: the jump from the last sample back to the first is no bigger than a typical step
      expect(Math.abs(b[b.length - 1] - b[0])).toBeLessThanOrEqual(stepP999(b));
      // no DC jump across the seam: the change in 20 ms window means across the seam is no
      // bigger than between neighbouring windows anywhere else in the loop
      const k = Math.round(0.02 * t.sr);
      const means: number[] = [];
      for (let s = 0; s + k <= b.length; s += k) means.push(b.subarray(s, s + k).reduce((a, x) => a + x, 0) / k);
      const diffs = means.slice(1).map((m, i) => Math.abs(m - means[i])).sort((x, y) => x - y);
      const seamJump = Math.abs(means[0] - means[means.length - 1]);
      expect(seamJump).toBeLessThanOrEqual(diffs[diffs.length - 1]);
      // and no overall DC offset
      expect(Math.abs(b.reduce((a, x) => a + x, 0) / b.length)).toBeLessThan(0.01);
    }
    expect(rms(t.main)).toBeGreaterThan(0.05);
  }, 30000);

  it('biome tracks share tempo + length (beat-aligned crossfades) and stems tile the loop', () => {
    const biomes = TRACK_IDS.filter((i) => i !== 'menu').map(get);
    for (const t of biomes) {
      expect(t.bpm).toBe(biomes[0].bpm);
      expect(t.main.length).toBe(biomes[0].main.length);
      expect(t.inten).not.toBeNull();
      expect(t.main.length % t.inten!.length).toBe(0);
      // the intensity stem is audible but well under the main mix
      const rel = 20 * Math.log10(rms(t.inten!) / rms(t.main));
      expect(rel).toBeGreaterThan(-14);
      expect(rel).toBeLessThan(-3);
    }
  }, 60000);

  it('is deterministic', () => {
    const a = renderTrack('magma');
    expect(Array.from(a.main.subarray(1000, 3000))).toEqual(Array.from(get('magma').main.subarray(1000, 3000)));
  }, 30000);
});
