/**
 * Tracker-style music: authored note data (chord voicings, riffs, drum patterns) rendered offline
 * with the instrument voices into seamless mono loops.
 *
 * Every biome track is 16 bars at 120 BPM (32 s) so the director can crossfade beat-aligned
 * (the new track starts at the same song position). Every biome track also has an 8-bar
 * "intensity" stem (extra percussion + fast arp) that tiles twice under the main loop and is
 * faded in with speed/combo. The menu theme is 16 bars at 80 BPM (48 s), no stem.
 *
 * All tracks use the white-key pitch collection in different modes (C ionian menu, D dorian,
 * A aeolian, E phrygian, F lydian), so the gem-pluck pentatonic ladder (C D E G A) is consonant
 * over every track and crossfades never clash.
 *
 * Seamless loops: note tails past the loop end wrap to the start, and delay/reverb run in loop
 * mode (processed twice, second pass kept) so their tails wrap too.
 */
import { bass, bell, clap, crackle, hat, kick, lead, marimba, pad, pluck, rim, shaker, snare, tom } from './instruments';
import { Rng, activeRms, delayWet, mixInto, mtof, peak, reverbWet, rms, scale, softLimit, dbToGain, type Buf } from './synth';

export const MUSIC_SR = 22050;

export type TrackId = 'menu' | 'soil' | 'stone' | 'magma' | 'crystal';
export const TRACK_IDS: TrackId[] = ['menu', 'soil', 'stone', 'magma', 'crystal'];

/** Note: time and length in beats; m = MIDI note (drums ignore it unless pitched). */
export interface Note {
  at: number;
  m: number;
  len: number;
  vel: number;
}

type Voice = (sr: number, m: number, dur: number, seed: number) => Buf;

export interface Part {
  name: string;
  voice: Voice;
  notes: Note[];
  /**
   * Mix level: the part's active RMS (see synth.activeRms) in dB relative to the other parts.
   * Parts are auto-gained to this, so levels are authored as a mix, independent of voice loudness.
   */
  db: number;
  /** Reverb / delay send levels (linear). */
  rev?: number;
  dly?: number;
  stem?: 'main' | 'inten';
  /** Timing humanisation (seconds, +/-) and velocity jitter (fraction). */
  jitter?: number;
  velJitter?: number;
  /** Cache renders by (m, len) and reuse them (drums/plucks); variants alternate by seed. */
  cacheVariants?: number;
  /** Render the voice at half the sample rate (dark voices: pads, bass, kick, soft leads) - ~2x cheaper. */
  half?: boolean;
}

export interface TrackDef {
  id: TrackId;
  name: string;
  key: string;
  bpm: number;
  bars: number;
  /** 16th-note swing amount (0 = straight, 0.33 = triplet feel). */
  swing: number;
  /** Swing grid: 16ths or 8ths. */
  swingGrid?: 8 | 16;
  reverb: { size: number; damp: number; wet: number };
  delay?: { beats: number; feedback: number; damp: number };
  parts: Part[];
  /** Bars covered by the intensity stem (must divide `bars`). */
  stemBars?: number;
}

export interface RenderedTrack {
  id: TrackId;
  sr: number;
  bpm: number;
  bars: number;
  seconds: number;
  main: Float32Array;
  inten: Float32Array | null;
  stemSeconds: number;
  /** Dry per-part buffers (analysis only, when requested). */
  parts?: Record<string, Float32Array>;
  renderMs: number;
}

/* ------------------------------------------------------------------ */
/* Authoring helpers                                                   */
/* ------------------------------------------------------------------ */

const STEP_VEL: Record<string, number> = { X: 1.15, x: 1, o: 0.72, '-': 0.42, '.': 0 };

/** Drum pattern: one char per 16th, spaces ignored; repeated over `bars` bars starting at `fromBar`. */
function drum(pattern: string, bars: number, fromBar = 0, m = 0, len = 0.25): Note[] {
  const p = pattern.replace(/\s+/g, '');
  const steps = p.length;
  const barsInPattern = steps / 16;
  const out: Note[] = [];
  for (let b = 0; b < bars; b += barsInPattern) {
    for (let i = 0; i < steps; i++) {
      const v = STEP_VEL[p[i]] ?? 0;
      if (v > 0) out.push({ at: (fromBar + b) * 4 + i / 4, m, len, vel: v });
    }
  }
  return out;
}

/** Notes from a compact list: [beat, midi, lenBeats, vel?] with a bar offset. */
function seq(list: [number, number, number, number?][], barOffset = 0): Note[] {
  return list.map(([at, m, len, vel]) => ({ at: barOffset * 4 + at, m, len, vel: vel ?? 0.85 }));
}

/** Melody per bar: each bar is a list of [beatInBar, midi, len]. */
function melody(bars: ([number, number, number] | [number, number, number, number])[][], fromBar: number): Note[] {
  const out: Note[] = [];
  bars.forEach((bar, b) => bar.forEach(([at, m, len, vel]) => out.push({ at: (fromBar + b) * 4 + at, m, len, vel: vel ?? 0.85 })));
  return out;
}

/** Arpeggiate chord voicings: `steps` = per-16th index into the voicing (null = rest), `octave` shift. */
function arp(chords: number[][], steps: (number | null)[], octave: number, vel: number, len = 0.25, fromBar = 0, accents = true): Note[] {
  const out: Note[] = [];
  const stepLen = 4 / steps.length;
  chords.forEach((ch, b) => {
    steps.forEach((idx, i) => {
      if (idx === null) return;
      const ext = [...ch, ...ch.map((n) => n + 12), ...ch.map((n) => n + 24)];
      const m = ext[idx % ext.length] + octave * 12;
      const onBeat = (i * stepLen) % 1 === 0;
      out.push({ at: (fromBar + b) * 4 + i * stepLen, m, len, vel: vel * (accents ? (onBeat ? 1 : 0.78) : 1) });
    });
  });
  return out;
}

/** Sustained chords: one per bar (or per `barsEach`). */
function chords(voicings: number[][], fromBar: number, barsEach = 1, vel = 0.7, lenScale = 1): Note[] {
  const out: Note[] = [];
  voicings.forEach((v, i) => v.forEach((m) => out.push({ at: (fromBar + i * barsEach) * 4, m, len: barsEach * 4 * lenScale, vel })));
  return out;
}

/** Repeat notes every `periodBars`, `times` times. */
function repeat(notes: Note[], periodBars: number, times: number): Note[] {
  const out: Note[] = [];
  for (let k = 0; k < times; k++) for (const n of notes) out.push({ ...n, at: n.at + k * periodBars * 4 });
  return out;
}

/* ------------------------------------------------------------------ */
/* Voices                                                              */
/* ------------------------------------------------------------------ */

const V = {
  pluckWarm: ((sr, m, d, s) => pluck(sr, mtof(m), d, 1, { bright: 0.35, decay: 2.2, seed: s })) as Voice,
  pluckBright: ((sr, m, d, s) => pluck(sr, mtof(m), d, 1, { bright: 0.6, decay: 1.4, seed: s })) as Voice,
  pluckGlass: ((sr, m, d, s) => pluck(sr, mtof(m), d, 1, { bright: 0.8, decay: 2.5, seed: s })) as Voice,
  marimba: ((sr, m, d) => marimba(sr, mtof(m), d, 1, 0.35)) as Voice,
  marimbaShort: ((sr, m, d) => marimba(sr, mtof(m), d, 1, 0.18)) as Voice,
  bellGlass: ((sr, m, d) => bell(sr, mtof(m), d, 1, { ratio: 2.0, index: 1.1, decay: 0.9 })) as Voice,
  bellShimmer: ((sr, m, d) => bell(sr, mtof(m), d, 1, { ratio: 3.01, index: 0.9, decay: 0.45 })) as Voice,
  bellDrip: ((sr, m, d) => bell(sr, mtof(m), d, 1, { ratio: 1.41, index: 1.4, decay: 0.25 })) as Voice,
  padWarm: ((sr, m, d, s) => pad(sr, mtof(m), d, 1, { cutoff: 900, attack: 1.0, release: 1.2, seed: s, saw: 0.4 })) as Voice,
  padDark: ((sr, m, d, s) => pad(sr, mtof(m), d, 1, { cutoff: 650, attack: 1.4, release: 1.5, seed: s, saw: 0.5 })) as Voice,
  padBright: ((sr, m, d, s) => pad(sr, mtof(m), d, 1, { cutoff: 2200, attack: 1.6, release: 1.8, seed: s, saw: 0.45, detune: 11 })) as Voice,
  padEmber: ((sr, m, d, s) => pad(sr, mtof(m), d, 1, { cutoff: 550, attack: 0.6, release: 0.8, seed: s, saw: 0.7 })) as Voice,
  bassRound: ((sr, m, d) => bass(sr, mtof(m), d, 1, { kind: 'round', drive: 1.3 })) as Voice,
  bassSub: ((sr, m, d) => bass(sr, mtof(m), d, 1, { kind: 'sub', release: 0.3 })) as Voice,
  bassSaw: ((sr, m, d) => bass(sr, mtof(m), d, 1, { kind: 'saw', cutoff: 420, drive: 2.2, release: 0.04 })) as Voice,
  ocarina: ((sr, m, d, s) => lead(sr, mtof(m), d, 1, { cutoff: 2200, vibrato: 0.18, square: 0.05, breath: 0.18, attack: 0.05, release: 0.25, seed: s })) as Voice,
  whistle: ((sr, m, d, s) => lead(sr, mtof(m), d, 1, { cutoff: 3000, vibrato: 0.12, square: 0.12, breath: 0.1, attack: 0.02, release: 0.12, seed: s })) as Voice,
  leadHot: ((sr, m, d, s) => lead(sr, mtof(m), d, 1, { cutoff: 1700, vibrato: 0.25, square: 0.55, breath: 0.03, attack: 0.01, release: 0.1, seed: s })) as Voice,
  glassLead: ((sr, m, d, s) => lead(sr, mtof(m), d, 1, { cutoff: 3200, vibrato: 0.1, square: 0, breath: 0.04, attack: 0.08, release: 0.5, seed: s })) as Voice,
  kick: ((sr) => kick(sr, 1)) as Voice,
  kickSoft: ((sr) => kick(sr, 1, { f0: 110, f1: 45, decay: 0.25, click: 0.05 })) as Voice,
  kickHeavy: ((sr) => kick(sr, 1, { f0: 170, f1: 42, decay: 0.2, click: 0.35 })) as Voice,
  snare: ((sr, _m, _d, s) => snare(sr, 1, s)) as Voice,
  snareHeavy: ((sr, _m, _d, s) => snare(sr, 1, s, { tone: 170, decay: 0.14, snappy: 1 })) as Voice,
  clap: ((sr, _m, _d, s) => clap(sr, 1, s)) as Voice,
  hat: ((sr, _m, _d, s) => hat(sr, 1, s)) as Voice,
  ohat: ((sr, _m, _d, s) => hat(sr, 1, s, true)) as Voice,
  shaker: ((sr, _m, _d, s) => shaker(sr, 1, s)) as Voice,
  tom: ((sr, m) => tom(sr, mtof(m), 1)) as Voice,
  rim: ((sr, m) => rim(sr, 1, m ? mtof(m) : 1700)) as Voice,
};

/* ------------------------------------------------------------------ */
/* Tracks                                                              */
/* ------------------------------------------------------------------ */

/** Menu / campfire: C major (ionian), 80 BPM, warm fingerpicked pluck + soft pad + ocarina. */
function menuTrack(): TrackDef {
  // Fmaj7 Em7 Dm9 G6 | Fmaj7 Em7 Am9 Gsus-G  (stepwise voice leading)
  const V8 = [[53, 57, 60, 64], [52, 55, 59, 62], [53, 57, 60, 64], [55, 59, 62, 64], [53, 57, 60, 64], [52, 55, 59, 62], [55, 59, 60, 64], [55, 60, 62, 67]];
  const ROOT = [41, 40, 38, 43, 41, 40, 45, 43];
  const pick: (number | null)[] = [0, 2, 1, 3, 2, 5, 3, 1];
  const fingers = arp([...V8, ...V8], pick, 0, 0.75, 0.9);
  // bar 16: G resolution on the second half
  const bassNotes: Note[] = [];
  [...ROOT, ...ROOT].forEach((r, b) => {
    bassNotes.push({ at: b * 4, m: r, len: 2.6, vel: 0.9 });
    bassNotes.push({ at: b * 4 + 3, m: r + 7, len: 0.9, vel: 0.55 });
  });
  const tune = melody([
    [[0, 76, 1.5], [1.5, 74, 0.5], [2, 72, 2]],
    [[0, 71, 1.5], [2, 67, 2]],
    [[0, 69, 1], [1, 72, 1], [2, 74, 2]],
    [[0, 74, 3], [3, 71, 1, 0.6]],
    [[0, 76, 1], [1, 79, 1.5], [2.5, 76, 1.5]],
    [[0, 74, 2], [2, 71, 2]],
    [[0, 72, 1.5], [1.5, 71, 0.5], [2, 69, 2]],
    [[0, 67, 3.5]],
  ], 8);
  const sparkle = seq([[2, 88, 1, 0.5], [6, 86, 1, 0.4], [14, 84, 1, 0.45], [22, 91, 1, 0.35], [30, 88, 1, 0.4]]);
  const crackleVoice: Voice = (sr) => crackle(sr, (4 * 4 * 60) / 80, 2.2, 77);
  return {
    id: 'menu', name: 'Campfire', key: 'C ionian', bpm: 80, bars: 16, swing: 0.14, swingGrid: 8,
    reverb: { size: 0.82, damp: 0.55, wet: 0.32 },
    delay: { beats: 0.75, feedback: 0.3, damp: 2200 },
    parts: [
      { name: 'pluck', voice: V.pluckWarm, notes: fingers, db: -11, rev: 0.35, dly: 0.12, jitter: 0.008, velJitter: 0.12, cacheVariants: 2 },
      { name: 'pad', voice: V.padWarm, notes: chords([...V8, ...V8], 0, 1, 0.55, 1.02), db: -16, rev: 0.5, cacheVariants: 1, half: true },
      { name: 'bass', voice: V.bassSub, notes: bassNotes, db: -12, rev: 0.05, cacheVariants: 1, half: true },
      { name: 'lead', voice: V.ocarina, notes: tune, db: -10, rev: 0.45, dly: 0.25, jitter: 0.006, half: true },
      { name: 'sparkle', voice: V.bellShimmer, notes: sparkle, db: -19, rev: 0.6, dly: 0.3 },
      { name: 'crackle', voice: crackleVoice, notes: [0, 16, 32, 48].map((at) => ({ at, m: 0, len: 16, vel: 1 })), db: -27, rev: 0.05, cacheVariants: 1 },
    ],
  };
}

/** Surface Soil: D dorian, 120 BPM, marimba stabs, round finger bass, light swung kit, whistle lead. */
function soilTrack(): TrackDef {
  const V8 = [[57, 60, 62, 65], [57, 59, 62, 65], [57, 60, 62, 65], [57, 59, 62, 65], [57, 60, 64, 65], [55, 59, 62, 64], [57, 60, 62, 65], [55, 57, 60, 64]];
  const ROOT = [38, 43, 38, 43, 41, 40, 38, 45];
  const stab: (number | null)[] = [4, null, null, 2, null, null, 5, null, 3, null, 4, null, null, 1, null, null];
  const marim = arp([...V8, ...V8], stab, 0, 0.8, 0.25);
  const bassNotes: Note[] = [];
  const groove: [number, number, number, number][] = [[0, 0, 0.45, 1], [0.75, 0, 0.2, 0.6], [1.5, 12, 0.3, 0.75], [2.5, 7, 0.4, 0.8], [3, 0, 0.4, 0.85], [3.5, 10, 0.3, 0.6]];
  [...ROOT, ...ROOT].forEach((r, b) => groove.forEach(([at, iv, len, vel]) => bassNotes.push({ at: b * 4 + at, m: r + iv, len, vel })));
  const tune = melody([
    [[0, 74, 0.75], [0.75, 77, 0.75], [1.5, 76, 0.5], [2, 74, 1.5]],
    [[0.5, 71, 0.5], [1, 74, 0.5], [1.5, 79, 1], [3, 77, 1]],
    [[0, 76, 0.75], [0.75, 74, 0.75], [1.5, 72, 0.5], [2, 74, 2]],
    [[0, 71, 1], [1, 69, 1], [2, 71, 1], [3, 74, 1]],
    [[0, 72, 0.75], [0.75, 76, 0.75], [1.5, 77, 0.5], [2, 79, 1.5]],
    [[0, 76, 1], [1, 74, 0.5], [1.5, 71, 0.5], [2, 67, 2]],
    [[0, 69, 0.75], [0.75, 72, 0.75], [1.5, 74, 2.5]],
    [[0, 76, 0.5], [0.5, 74, 0.5], [1, 72, 1], [2, 69, 2]],
  ], 8);
  return {
    id: 'soil', name: 'Surface Soil', key: 'D dorian', bpm: 120, bars: 16, swing: 0.1, swingGrid: 16, stemBars: 8,
    reverb: { size: 0.6, damp: 0.5, wet: 0.22 },
    delay: { beats: 0.75, feedback: 0.25, damp: 2500 },
    parts: [
      { name: 'marimba', voice: V.marimba, notes: marim, db: -11, rev: 0.25, dly: 0.12, jitter: 0.005, velJitter: 0.12, cacheVariants: 1 },
      { name: 'bass', voice: V.bassRound, notes: bassNotes, db: -9, rev: 0.02, jitter: 0.003, velJitter: 0.08, cacheVariants: 1, half: true },
      { name: 'pad', voice: V.padWarm, notes: chords([...V8, ...V8], 0, 1, 0.5), db: -18, rev: 0.4, cacheVariants: 1, half: true },
      { name: 'kick', voice: V.kick, notes: drum('x.....x.x..x.... x.....x.x....o.', 16), db: -10, rev: 0.02, cacheVariants: 1, half: true },
      { name: 'clap', voice: V.clap, notes: drum('....x.......x...', 16), db: -15, rev: 0.25, jitter: 0.003, cacheVariants: 2 },
      { name: 'hat', voice: V.hat, notes: drum('-.o.-.o.-.o.-.ox', 16), db: -20, rev: 0.05, jitter: 0.003, velJitter: 0.15, cacheVariants: 3 },
      { name: 'lead', voice: V.whistle, notes: tune, db: -10, rev: 0.3, dly: 0.2, jitter: 0.006 },
      // intensity stem (8 bars, tiles x2)
      { name: 'shaker', stem: 'inten', voice: V.shaker, notes: drum('-o-x-o-x-o-x-oxo', 8), db: -17, rev: 0.08, jitter: 0.004, velJitter: 0.2, cacheVariants: 3 },
      { name: 'arp16', stem: 'inten', voice: V.marimbaShort, notes: arp(V8, [0, 1, 2, 3, 4, 3, 2, 1, 0, 1, 2, 3, 5, 4, 3, 2], 1, 0.5, 0.2), db: -14, rev: 0.25, dly: 0.1, velJitter: 0.15, cacheVariants: 1 },
      { name: 'toms', stem: 'inten', voice: V.tom, notes: seq([[29, 50, 0.25, 0.7], [29.5, 47, 0.25, 0.7], [30, 45, 0.25, 0.8], [30.5, 43, 0.25, 0.8], [31, 40, 0.5, 0.9]]), db: -13, rev: 0.15, cacheVariants: 1, half: true },
    ],
  };
}

/** Stone Caverns: A aeolian, 120 BPM half-time, sparse glassy plucks into long reverb + dotted delay. */
function stoneTrack(): TrackDef {
  const V4 = [[57, 59, 60, 64], [57, 59, 60, 64], [57, 60, 64, 65], [55, 59, 62, 64]];
  const ROOT = [33, 29, 38, 40];
  const arpSteps: (number | null)[] = [4, null, null, 6, null, null, 5, null, null, null, 7, null, null, 6, null, null];
  const plucks = arp([...V4, ...V4, ...V4, ...V4].flatMap((v) => [v, v]).slice(0, 16), arpSteps, 0, 0.7, 0.5);
  const bassNotes: Note[] = [];
  // 2 bars per chord: chord index = floor(bar/2) % 4
  for (let b = 0; b < 16; b += 2) {
    const r = ROOT[(b / 2) % 4];
    bassNotes.push({ at: b * 4, m: r, len: 6.5, vel: 0.95 });
    bassNotes.push({ at: b * 4 + 7, m: r + 7, len: 0.9, vel: 0.5 });
  }
  const padNotes = chords(Array.from({ length: 8 }, (_, i) => V4[i % 4]), 0, 2, 0.5);
  const drips = (() => {
    const r = new Rng(4242);
    const pent = [81, 84, 86, 88, 91, 93];
    const out: Note[] = [];
    for (let b = 0; b < 16; b++) {
      if (r.next() < 0.6) out.push({ at: b * 4 + Math.floor(r.next() * 16) / 4, m: pent[r.int(pent.length)], len: 0.25, vel: 0.35 + r.next() * 0.35 });
    }
    return out;
  })();
  const tune = melody([
    [[0, 76, 3], [3, 74, 1]],
    [[0, 72, 2], [2, 71, 2]],
    [[0, 72, 3], [3, 76, 1]],
    [[0, 77, 4]],
    [[0, 76, 2], [2, 72, 2]],
    [[0, 74, 3], [3, 71, 1]],
    [[0, 71, 2], [2, 74, 2]],
    [[0, 76, 4]],
  ], 8);
  return {
    id: 'stone', name: 'Stone Caverns', key: 'A aeolian', bpm: 120, bars: 16, swing: 0, stemBars: 8,
    reverb: { size: 0.93, damp: 0.35, wet: 0.45 },
    delay: { beats: 0.75, feedback: 0.45, damp: 1800 },
    parts: [
      { name: 'pluck', voice: V.pluckGlass, notes: plucks, db: -12, rev: 0.6, dly: 0.35, jitter: 0.006, velJitter: 0.15, cacheVariants: 2 },
      { name: 'pad', voice: V.padDark, notes: padNotes, db: -15, rev: 0.6, cacheVariants: 1, half: true },
      { name: 'bass', voice: V.bassSub, notes: bassNotes, db: -11, rev: 0.05, cacheVariants: 1, half: true },
      { name: 'kick', voice: V.kickSoft, notes: drum('x.........x..... x...............', 16), db: -12, rev: 0.1, cacheVariants: 1, half: true },
      { name: 'snare', voice: V.clap, notes: drum('........x.......', 16), db: -15, rev: 0.7, cacheVariants: 2 },
      { name: 'hat', voice: V.hat, notes: drum('..-...-...-...o.', 16), db: -22, rev: 0.3, velJitter: 0.2, cacheVariants: 2 },
      { name: 'drips', voice: V.bellDrip, notes: drips, db: -18, rev: 0.8, dly: 0.4 },
      { name: 'lead', voice: V.glassLead, notes: tune, db: -11, rev: 0.6, dly: 0.25, jitter: 0.005 },
      // intensity stem
      { name: 'arp16', stem: 'inten', voice: V.pluckBright, notes: arp([V4[0], V4[0], V4[1], V4[1], V4[2], V4[2], V4[3], V4[3]], [0, 2, 1, 3, 2, 4, 3, 5, 4, 2, 3, 1, 2, 0, 1, 3], 0, 0.45, 0.25), db: -14, rev: 0.4, dly: 0.15, velJitter: 0.15, cacheVariants: 2 },
      { name: 'shaker', stem: 'inten', voice: V.shaker, notes: drum('-o-o-o-o-o-o-oxo', 8), db: -18, rev: 0.25, velJitter: 0.2, cacheVariants: 3 },
      { name: 'rim', stem: 'inten', voice: V.rim, notes: drum('......x.....x..x', 8), db: -19, rev: 0.4, cacheVariants: 1 },
    ],
  };
}

/** Molten Depths: E phrygian, 120 BPM four-on-the-floor, driven saw bass, 16th hats, hot lead riff. */
function magmaTrack(): TrackDef {
  const V8 = [[52, 55, 59, 64], [53, 57, 60, 64], [52, 55, 59, 64], [53, 57, 62, 64], [52, 57, 60, 64], [55, 59, 62, 67], [53, 57, 60, 65], [52, 55, 59, 64]];
  const ROOT = [28, 29, 28, 28, 33, 31, 29, 28];
  const bassNotes: Note[] = [];
  const pat = [0, 0, 12, 0, 0, 12, 0, 10]; // 8ths, octave pops
  [...ROOT, ...ROOT].forEach((r, b) => pat.forEach((iv, i) => bassNotes.push({ at: b * 4 + i * 0.5, m: r + iv, len: 0.42, vel: i % 2 === 0 ? 1 : 0.75 })));
  const riff = melody([
    [[0, 76, 0.5], [0.5, 77, 0.5], [1, 76, 0.5], [1.5, 74, 0.5], [2, 76, 1.5]],
    [[0, 77, 0.5], [0.5, 79, 0.5], [1, 77, 0.5], [1.5, 76, 0.5], [2, 72, 1.5]],
    [[0, 71, 0.5], [0.5, 72, 0.5], [1, 71, 0.5], [1.5, 69, 0.5], [2, 71, 1.5]],
    [[0, 74, 0.5], [0.5, 72, 0.5], [1, 71, 0.5], [1.5, 69, 0.5], [2, 64, 2]],
    [[0, 72, 0.75], [0.75, 71, 0.75], [1.5, 69, 0.5], [2, 72, 1], [3, 76, 1]],
    [[0, 74, 0.75], [0.75, 71, 0.75], [1.5, 67, 0.5], [2, 71, 2]],
    [[0, 77, 0.5], [0.5, 76, 0.5], [1, 72, 0.5], [1.5, 69, 0.5], [2, 77, 1.5]],
    [[0, 76, 3], [3, 77, 0.5, 0.6], [3.5, 76, 0.5, 0.6]],
  ], 8);
  return {
    id: 'magma', name: 'Molten Depths', key: 'E phrygian', bpm: 120, bars: 16, swing: 0, stemBars: 8,
    reverb: { size: 0.55, damp: 0.6, wet: 0.18 },
    delay: { beats: 0.5, feedback: 0.25, damp: 1800 },
    parts: [
      { name: 'bass', voice: V.bassSaw, notes: bassNotes, db: -8, rev: 0.02, jitter: 0.002, velJitter: 0.06, cacheVariants: 1, half: true },
      { name: 'pad', voice: V.padEmber, notes: chords([...V8, ...V8].map((v) => [v[0], v[2]]), 0, 1, 0.55), db: -18, rev: 0.4, cacheVariants: 1, half: true },
      { name: 'kick', voice: V.kickHeavy, notes: drum('x...x...x...x...', 16), db: -9, rev: 0.03, cacheVariants: 1, half: true },
      { name: 'snare', voice: V.snareHeavy, notes: drum('....x.......x...', 16), db: -13, rev: 0.25, jitter: 0.002, cacheVariants: 2 },
      { name: 'hat', voice: V.hat, notes: drum('-o-x-o-x-o-x-o-o', 16), db: -20, rev: 0.05, velJitter: 0.15, jitter: 0.002, cacheVariants: 4 },
      { name: 'ohat', voice: V.ohat, notes: drum('..............x. ..............x. ..............x. ...........x..x.', 16), db: -23, rev: 0.1, cacheVariants: 1 },
      { name: 'lead', voice: V.leadHot, notes: riff, db: -10, rev: 0.25, dly: 0.18, jitter: 0.003, half: true },
      // intensity stem
      { name: 'toms', stem: 'inten', voice: V.tom, notes: [
        ...drum('..x...x...x...x.', 8, 0, 45),
        ...drum('...o...o...o...o', 8, 0, 40),
      ], db: -13, rev: 0.12, velJitter: 0.15, cacheVariants: 1 },
      { name: 'arp16', stem: 'inten', voice: V.pluckBright, notes: arp(V8, [0, 3, 1, 3, 2, 3, 1, 3, 0, 3, 1, 3, 2, 4, 3, 1], 0, 0.45, 0.22), db: -15, rev: 0.15, dly: 0.1, velJitter: 0.12, cacheVariants: 2 },
      { name: 'shaker', stem: 'inten', voice: V.shaker, notes: drum('xoxoxoxoxoxoxoxo', 8), db: -20, rev: 0.05, velJitter: 0.2, cacheVariants: 3 },
    ],
  };
}

/** Crystal Abyss: F lydian, 120 BPM, FM glass bells, bright slow pad, shimmering arps, airy lead. */
function crystalTrack(): TrackDef {
  const V8 = [[57, 60, 64, 71], [55, 59, 62, 67], [57, 60, 64, 69], [55, 59, 62, 67], [57, 60, 64, 67], [55, 59, 62, 64], [57, 60, 64, 65], [57, 59, 62, 67]];
  const ROOT = [41, 41, 41, 41, 45, 40, 38, 43];
  const bassNotes: Note[] = [];
  [...ROOT, ...ROOT].forEach((r, b) => {
    bassNotes.push({ at: b * 4, m: r, len: 3.5, vel: 0.9 });
  });
  const bells = arp([...V8, ...V8], [0, null, 2, null, 1, null, 3, null, 4, null, 3, null, 2, null, 5, null], 1, 0.55, 0.5);
  const tune = melody([
    [[0, 84, 2], [2, 83, 2]],
    [[0, 79, 3], [3, 81, 1]],
    [[0, 84, 1.5], [1.5, 88, 0.5], [2, 86, 2]],
    [[0, 83, 4]],
    [[0, 81, 2], [2, 84, 2]],
    [[0, 83, 2], [2, 79, 2]],
    [[0, 77, 2], [2, 81, 2]],
    [[0, 79, 2], [2, 83, 2]],
  ], 8);
  return {
    id: 'crystal', name: 'Crystal Abyss', key: 'F lydian', bpm: 120, bars: 16, swing: 0.06, swingGrid: 16, stemBars: 8,
    reverb: { size: 0.9, damp: 0.25, wet: 0.42 },
    delay: { beats: 0.75, feedback: 0.4, damp: 4000 },
    parts: [
      { name: 'bells', voice: V.bellGlass, notes: bells, db: -11, rev: 0.5, dly: 0.3, jitter: 0.004, velJitter: 0.12, cacheVariants: 1 },
      { name: 'pad', voice: V.padBright, notes: chords([...V8, ...V8], 0, 1, 0.5, 1.05), db: -15, rev: 0.6, cacheVariants: 1, half: true },
      { name: 'bass', voice: V.bassSub, notes: bassNotes, db: -12, rev: 0.05, cacheVariants: 1, half: true },
      { name: 'kick', voice: V.kickSoft, notes: drum('x.......x.....-.', 16), db: -13, rev: 0.1, cacheVariants: 1, half: true },
      { name: 'clap', voice: V.clap, notes: drum('....x.......x...', 16), db: -17, rev: 0.6, cacheVariants: 2 },
      { name: 'hat', voice: V.shaker, notes: drum('..-...-...-...-.', 16), db: -21, rev: 0.3, velJitter: 0.2, cacheVariants: 2 },
      { name: 'lead', voice: V.glassLead, notes: tune, db: -10, rev: 0.55, dly: 0.3, jitter: 0.004 },
      // intensity stem
      { name: 'arp16', stem: 'inten', voice: V.bellShimmer, notes: arp(V8, [0, 1, 2, 3, 4, 5, 6, 7, 8, 7, 6, 5, 4, 3, 2, 1], 1, 0.4, 0.2), db: -13, rev: 0.45, dly: 0.2, velJitter: 0.15, cacheVariants: 1 },
      { name: 'shaker', stem: 'inten', voice: V.shaker, notes: drum('-o-x-o-x-o-x-o-o', 8), db: -19, rev: 0.2, velJitter: 0.2, cacheVariants: 3 },
      { name: 'rim', stem: 'inten', voice: V.rim, notes: drum('..x.....x.x....x', 8, 0, 96), db: -20, rev: 0.5, cacheVariants: 1 },
    ],
  };
}

export const TRACKS: Record<TrackId, () => TrackDef> = {
  menu: menuTrack,
  soil: soilTrack,
  stone: stoneTrack,
  magma: magmaTrack,
  crystal: crystalTrack,
};

/* ------------------------------------------------------------------ */
/* Renderer                                                            */
/* ------------------------------------------------------------------ */

/** Target loudness of the main loop (RMS, dBFS) before limiting. */
export const MUSIC_TARGET_RMS_DB = -19;

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

function renderParts(def: TrackDef, parts: Part[], bars: number, sr: number, keepParts: Record<string, Float32Array> | null) {
  const beatSec = 60 / def.bpm;
  const n = Math.round(bars * 4 * beatSec * sr);
  const dry = new Float32Array(n);
  const revSend = new Float32Array(n);
  const dlySend = new Float32Array(n);
  const rng = new Rng(def.id.length * 7919 + bars);
  for (const p of parts) {
    const buf = new Float32Array(n);
    const cache = new Map<string, Buf>();
    p.notes.forEach((note, idx) => {
      let at = note.at;
      // swing: delay off-grid notes
      if (def.swing > 0) {
        const grid = def.swingGrid === 8 ? 0.5 : 0.25;
        const pos = at / grid;
        if (Math.abs(pos - Math.round(pos)) < 1e-6 && Math.round(pos) % 2 === 1) at += def.swing * grid;
      }
      let t = at * beatSec;
      if (p.jitter) t += rng.bi() * p.jitter;
      const vel = note.vel * (1 + (p.velJitter ? rng.bi() * p.velJitter : 0));
      const dur = note.len * beatSec;
      const variant = p.cacheVariants ? idx % p.cacheVariants : idx;
      const key = `${note.m}|${note.len}|${variant}`;
      let s = p.cacheVariants ? cache.get(key) : undefined;
      if (!s) {
        const seed = 1000 + variant * 31 + (p.cacheVariants ? 0 : note.m);
        s = p.half ? upsample2(p.voice(sr / 2, note.m, dur, seed)) : p.voice(sr, note.m, dur, seed);
        if (p.cacheVariants) cache.set(key, s);
      }
      const off = Math.round(t * sr);
      mixInto(buf, s, vel, ((off % n) + n) % n, true);
    });
    removeMean(buf); // cyclic DC removal (seamless, unlike a high-pass with a cold start)
    const g = dbToGain(p.db) / Math.max(1e-6, activeRms(buf, sr));
    if (keepParts) keepParts[p.name] = scale(buf.slice(), g);
    addScaled(dry, buf, g);
    if (p.rev) addScaled(revSend, buf, g * p.rev);
    if (p.dly) addScaled(dlySend, buf, g * p.dly);
  }
  // Effects in loop mode: tails wrap around the seam.
  if (def.delay) {
    const d = delayWet(dlySend, sr, def.delay.beats * beatSec, def.delay.feedback, def.delay.damp, { loop: true });
    for (let i = 0; i < n; i++) {
      dry[i] += d[i];
      revSend[i] += d[i] * 0.5;
    }
  }
  removeMean(revSend);
  // Reverb runs at half rate (its damped tail has little energy above ~5 kHz): ~2x cheaper.
  const half = new Float32Array(Math.ceil(n / 2));
  for (let i = 0; i < half.length; i++) half[i] = 0.5 * (revSend[2 * i] + (revSend[2 * i + 1] ?? revSend[0]));
  const wet = reverbWet(half, sr / 2, def.reverb.size, def.reverb.damp, { loop: true });
  const wg = def.reverb.wet * 3; // reverbWet is quiet at unity send
  const m = wet.length;
  for (let i = 0; i < n; i++) {
    const j = i >> 1;
    const w = i & 1 ? 0.5 * (wet[j] + wet[(j + 1) % m]) : wet[j];
    dry[i] += w * wg;
  }
  removeMean(dry);
  return dry;
}

/** 2x linear-interpolation upsample (for voices rendered at half rate; they are low-passed well below Nyquist). */
function upsample2(b: Float32Array): Float32Array {
  const out = new Float32Array(b.length * 2);
  for (let i = 0; i < b.length; i++) {
    const a = b[i];
    out[2 * i] = a;
    out[2 * i + 1] = i + 1 < b.length ? 0.5 * (a + b[i + 1]) : a * 0.5;
  }
  return out;
}

function removeMean(b: Float32Array) {
  let m = 0;
  for (let i = 0; i < b.length; i++) m += b[i];
  m /= b.length;
  for (let i = 0; i < b.length; i++) b[i] -= m;
}

function addScaled(dst: Float32Array, src: Float32Array, g: number) {
  const n = dst.length;
  for (let i = 0; i < n; i++) dst[i] += src[i] * g;
}

/** Render a track's main loop (and intensity stem) as mono Float32 at `sr`. */
export function renderTrack(id: TrackId, sr = MUSIC_SR, opts: { keepParts?: boolean } = {}): RenderedTrack {
  const t0 = now();
  const def = TRACKS[id]();
  const keep = opts.keepParts ? ({} as Record<string, Float32Array>) : null;
  const main = renderParts(def, def.parts.filter((p) => (p.stem ?? 'main') === 'main'), def.bars, sr, keep);
  const stemParts = def.parts.filter((p) => p.stem === 'inten');
  const stemBars = def.stemBars ?? def.bars;
  const inten = stemParts.length ? renderParts(def, stemParts, stemBars, sr, keep) : null;
  // Loudness: scale main to the target RMS, apply the same factor to the stem, then soft-limit both.
  const g = dbToGain(MUSIC_TARGET_RMS_DB) / Math.max(1e-6, rms(main));
  scale(main, g);
  softLimit(main, 0.7, 0.95);
  if (inten) {
    scale(inten, g);
    softLimit(inten, 0.6, 0.9);
  }
  if (keep) for (const k in keep) scale(keep[k], g);
  return {
    id, sr, bpm: def.bpm, bars: def.bars,
    seconds: main.length / sr,
    main, inten,
    stemSeconds: inten ? inten.length / sr : 0,
    parts: keep ?? undefined,
    renderMs: now() - t0,
  };
}

/** Peak/RMS summary used by the analysis script. */
export function trackStats(t: RenderedTrack) {
  return { seconds: t.seconds, peak: peak(t.main), rms: rms(t.main), stemPeak: t.inten ? peak(t.inten) : 0, stemRms: t.inten ? rms(t.inten) : 0 };
}
