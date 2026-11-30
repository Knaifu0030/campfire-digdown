/**
 * Playback engine: Web Audio graph on Howler's AudioContext (so Howler's global mute/unlock keep
 * working), the persisted settings store, the SFX bank, loop voices and the music player.
 *
 *   Howler.masterGain  <- sfxBus  <- per-voice gain <- AudioBufferSource
 *                      <- duck <- musicFilter <- musicBus <- trackGain <- main / stem sources
 *
 * Buffers are rendered off the main thread (renderWorker) in priority order: UI blips, gameplay
 * SFX, menu theme, Surface Soil, then the deeper biomes. Without Worker support the same jobs run
 * on the main thread in setTimeout slices.
 */
import { Howler } from 'howler';
import { create } from 'zustand';
import { SFX_IDS, SFX_RECIPES, type SfxId, type SfxRecipe } from './sfx';
import { TRACK_IDS, type TrackId } from './music';
import { runJob, type RenderJob, type RenderResult } from './renderJobs';

/* ------------------------------------------------------------------ */
/* Settings store (persisted)                                          */
/* ------------------------------------------------------------------ */

const STORAGE_KEY = 'digdown.audio.v1';

export interface AudioSettings {
  muted: boolean;
  musicVolume: number; // 0..1
  sfxVolume: number; // 0..1
}

const DEFAULTS: AudioSettings = { muted: false, musicVolume: 0.8, sfxVolume: 0.8 };

export const clamp01 = (n: number) => (Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0);

function loadSettings(): AudioSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULTS };
    const p = JSON.parse(raw);
    return {
      muted: typeof p?.muted === 'boolean' ? p.muted : DEFAULTS.muted,
      musicVolume: typeof p?.musicVolume === 'number' ? clamp01(p.musicVolume) : DEFAULTS.musicVolume,
      sfxVolume: typeof p?.sfxVolume === 'number' ? clamp01(p.sfxVolume) : DEFAULTS.sfxVolume,
    };
  } catch {
    return { ...DEFAULTS };
  }
}

function saveSettings(s: AudioSettings) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ muted: s.muted, musicVolume: s.musicVolume, sfxVolume: s.sfxVolume }));
  } catch {
    /* storage unavailable: ignore */
  }
}

export const useAudioSettings = create<AudioSettings>(() => loadSettings());

function patch(p: Partial<AudioSettings>) {
  useAudioSettings.setState(p);
  saveSettings(useAudioSettings.getState());
  applySettings();
}

export const setMuted = (b: boolean) => patch({ muted: b });
export const toggleMuted = () => patch({ muted: !useAudioSettings.getState().muted });
export const setMusicVolume = (v: number) => patch({ musicVolume: clamp01(v) });
export const setSfxVolume = (v: number) => patch({ sfxVolume: clamp01(v) });

/* ------------------------------------------------------------------ */
/* Graph                                                               */
/* ------------------------------------------------------------------ */

/** Overall music level under the SFX (music sits ~5 dB below SFX at equal slider settings). */
const MUSIC_MASTER = 0.55;
const MODE_GAIN: Record<MusicMode, number> = { menu: 0.85, play: 1, paused: 0.5 };
const PAUSE_CUTOFF = 520;
const OPEN_CUTOFF = 16000;

export type MusicMode = 'menu' | 'play' | 'paused';

interface Graph {
  ctx: AudioContext;
  sfxBus: GainNode;
  musicBus: GainNode;
  musicFilter: BiquadFilterNode;
  duck: GainNode;
}

let graph: Graph | null = null;
let tabHidden = false;

function getGraph(): Graph | null {
  if (graph) return graph;
  try {
    Howler.volume(); // creates Howler.ctx + masterGain if needed
    const ctx = Howler.ctx;
    const master = Howler.masterGain;
    if (!ctx || !master) return null;
    const sfxBus = ctx.createGain();
    const musicBus = ctx.createGain();
    const musicFilter = ctx.createBiquadFilter();
    musicFilter.type = 'lowpass';
    musicFilter.frequency.value = OPEN_CUTOFF;
    musicFilter.Q.value = 0.5;
    const duck = ctx.createGain();
    musicBus.connect(musicFilter).connect(duck).connect(master);
    sfxBus.connect(master);
    graph = { ctx, sfxBus, musicBus, musicFilter, duck };
    applySettings();
    return graph;
  } catch {
    return null;
  }
}

/** Current audio clock (seconds), 0 without a context. */
export function audioTime(): number {
  return graph?.ctx.currentTime ?? 0;
}

function ramp(param: AudioParam, value: number, seconds: number) {
  if (!graph) return;
  const t = graph.ctx.currentTime;
  try {
    param.cancelScheduledValues(t);
    param.setValueAtTime(param.value, t);
    if (seconds <= 0) param.setValueAtTime(value, t);
    else param.setTargetAtTime(value, t, seconds / 3);
  } catch {
    param.value = value;
  }
}

function applySettings() {
  const { muted, sfxVolume } = useAudioSettings.getState();
  try {
    Howler.mute(muted);
  } catch {
    /* ignore */
  }
  if (graph) ramp(graph.sfxBus.gain, sfxVolume, 0.05);
  syncMusicLevel(0.1);
}

/* ------------------------------------------------------------------ */
/* Rendering / bank                                                    */
/* ------------------------------------------------------------------ */

const sfxBank = new Map<SfxId, AudioBuffer[]>();
interface TrackBufs {
  main: AudioBuffer;
  inten: AudioBuffer | null;
  seconds: number;
  stemSeconds: number;
  bpm: number;
}
const trackBank = new Map<TrackId, TrackBufs>();

export const renderStats = {
  startedAt: 0,
  /** Wall-clock ms from init until every job finished. */
  allDoneMs: 0,
  /** Wall-clock ms until the SFX set was ready. */
  sfxReadyMs: 0,
  /** Wall-clock ms until the startup set (all SFX + menu + Surface Soil) was ready. */
  startupReadyMs: 0,
  /** Sum of per-job synthesis time (ms) and per-job details. */
  totalRenderMs: 0,
  jobs: {} as Record<string, number>,
  mode: 'none' as 'worker' | 'main' | 'none',
  bytes: 0,
};

let jobsLeft = 0;
let renderingStarted = false;
const trackReadyListeners = new Set<(id: TrackId) => void>();

export function onTrackReady(fn: (id: TrackId) => void): () => void {
  trackReadyListeners.add(fn);
  return () => trackReadyListeners.delete(fn);
}

export function isTrackReady(id: TrackId) {
  return trackBank.has(id);
}

function toAudioBuffer(ctx: AudioContext, data: Float32Array, sr: number): AudioBuffer {
  const b = ctx.createBuffer(1, data.length, sr);
  b.copyToChannel(data, 0);
  renderStats.bytes += data.length * 4;
  return b;
}

function accept(res: RenderResult) {
  const g = getGraph();
  if (!g) return;
  renderStats.totalRenderMs += res.ms;
  renderStats.jobs[`${res.kind}:${res.id}`] = Math.round(res.ms);
  if (res.kind === 'sfx') {
    sfxBank.set(res.id, res.variants.map((v) => toAudioBuffer(g.ctx, v, res.sr)));
    if (sfxBank.size === SFX_IDS.length) renderStats.sfxReadyMs = performance.now() - renderStats.startedAt;
  } else {
    trackBank.set(res.id, {
      main: toAudioBuffer(g.ctx, res.main, res.sr),
      inten: res.inten ? toAudioBuffer(g.ctx, res.inten, res.sr) : null,
      seconds: res.seconds,
      stemSeconds: res.stemSeconds,
      bpm: res.bpm,
    });
    trackReadyListeners.forEach((l) => l(res.id));
    onMusicTrackReady(res.id);
  }
  if (!renderStats.startupReadyMs && sfxBank.size === SFX_IDS.length && trackBank.has('menu') && trackBank.has('soil')) {
    renderStats.startupReadyMs = performance.now() - renderStats.startedAt;
  }
  if (--jobsLeft === 0) renderStats.allDoneMs = performance.now() - renderStats.startedAt;
}

/**
 * Render lanes in priority order. With 2+ spare cores, two workers run in parallel:
 * lane 0 = SFX (UI blips first), lane 1 = menu theme then Surface Soil. The deeper biome tracks
 * are deferred (renderDeepTracks) until a run starts or the menu has been idle a few seconds.
 */
function jobLanes(): RenderJob[][] {
  const early = SFX_IDS.filter((id) => (SFX_RECIPES[id] as SfxRecipe).early);
  const rest = SFX_IDS.filter((id) => !(SFX_RECIPES[id] as SfxRecipe).early);
  const sfx = [...early, ...rest].map((id) => ({ kind: 'sfx', id }) as RenderJob);
  const tracks = (['menu', 'soil'] as TrackId[]).map((id) => ({ kind: 'track', id }) as RenderJob);
  const cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 2 : 2;
  if (cores < 3) return [[...sfx, ...tracks]];
  return [sfx, tracks];
}

const DEEP_TRACKS: TrackId[] = TRACK_IDS.filter((id) => id !== 'menu' && id !== 'soil');

function missing(j: RenderJob) {
  return j.kind === 'sfx' ? !sfxBank.has(j.id) : !trackBank.has(j.id);
}

const mainQueue: RenderJob[] = [];
let mainRunning = false;

function runOnMainThread(jobs: RenderJob[]) {
  renderStats.mode = renderStats.mode === 'worker' ? 'worker' : 'main';
  mainQueue.push(...jobs);
  if (mainRunning) return;
  mainRunning = true;
  const step = () => {
    const job = mainQueue.shift();
    if (!job) {
      mainRunning = false;
      return;
    }
    if (missing(job)) accept(runJob(job));
    setTimeout(step, 16);
  };
  setTimeout(step, 50);
}

interface Lane {
  worker: Worker | null;
  owed: RenderJob[];
}
const lanes: Lane[] = [];

function post(lane: Lane, jobs: RenderJob[]) {
  lane.owed.push(...jobs);
  if (lane.worker) jobs.forEach((j) => lane.worker!.postMessage(j));
  else runOnMainThread(jobs);
}

/** Start rendering SFX + menu + Surface Soil (idempotent). */
export function startRendering() {
  if (renderingStarted || !getGraph()) return;
  renderingStarted = true;
  renderStats.startedAt = performance.now();
  const plan = jobLanes();
  jobsLeft = plan.reduce((n, l) => n + l.length, 0) + DEEP_TRACKS.length;
  renderStats.mode = typeof Worker === 'undefined' ? 'main' : 'worker';
  for (const jobs of plan) {
    const lane: Lane = { worker: null, owed: [] };
    if (typeof Worker !== 'undefined') {
      try {
        const worker = new Worker(new URL('./renderWorker.ts', import.meta.url), { type: 'module' });
        lane.worker = worker;
        worker.onmessage = (e: MessageEvent<RenderResult>) => accept(e.data);
        worker.onerror = () => {
          if (!lane.worker) return;
          lane.worker = null;
          worker.terminate();
          runOnMainThread(lane.owed.filter(missing)); // fall back for whatever this lane still owes
        };
      } catch {
        lane.worker = null;
      }
    }
    lanes.push(lane);
    post(lane, jobs);
  }
  // Deep biomes: on the first run, or after the menu has idled for a while.
  setTimeout(renderDeepTracks, 6000);
}

let deepRequested = false;

/** Queue the Stone / Molten / Crystal tracks (idempotent; called when a run starts). */
export function renderDeepTracks() {
  if (deepRequested || !renderingStarted) return;
  deepRequested = true;
  DEEP_TRACKS.forEach((id, i) => post(lanes[i % lanes.length], [{ kind: 'track', id }]));
}

/* ------------------------------------------------------------------ */
/* SFX                                                                 */
/* ------------------------------------------------------------------ */

const LEGACY: Record<string, SfxId> = { hit: 'dig_soil', success: 'gem' };

export type SfxName = SfxId | (string & {});

export interface PlayOpts {
  /** Variation index (default: random, avoiding an immediate repeat). */
  variant?: number;
  /** Playback-rate multiplier (pitch). */
  rate?: number;
  /** Gain multiplier on top of the recipe gain. */
  volume?: number;
  /** Delay in seconds from now. */
  delay?: number;
}

interface ActiveVoice {
  src: AudioBufferSourceNode;
  gain: GainNode;
  started: number;
}

const active = new Map<SfxId, ActiveVoice[]>();
const lastVariant = new Map<SfxId, number>();
/** Debug counters: requests per sfx name (counted even when muted / not yet rendered). */
export const sfxCounts: Record<string, number> = {};
export const sfxPlayed: Record<string, number> = {};

function pickVariant(id: SfxId, n: number): number {
  if (n <= 1) return 0;
  const last = lastVariant.get(id) ?? -1;
  let v = Math.floor(Math.random() * (n - 1));
  if (v >= last) v++;
  return v;
}

export function playSfx(name: SfxName, opts: PlayOpts = {}): boolean {
  const id = (LEGACY[name] ?? name) as SfxId;
  const recipe = SFX_RECIPES[id] as SfxRecipe | undefined;
  if (!recipe) return false;
  sfxCounts[id] = (sfxCounts[id] ?? 0) + 1;
  const { muted, sfxVolume } = useAudioSettings.getState();
  if (muted || sfxVolume <= 0 || tabHidden) return false;
  const g = getGraph();
  const bufs = sfxBank.get(id);
  if (!g || !bufs) return false;
  try {
    const v = opts.variant !== undefined ? Math.max(0, Math.min(bufs.length - 1, opts.variant)) : pickVariant(id, bufs.length);
    lastVariant.set(id, v);
    const src = g.ctx.createBufferSource();
    src.buffer = bufs[v];
    src.playbackRate.value = opts.rate ?? 1;
    const gain = g.ctx.createGain();
    gain.gain.value = recipe.gain * (opts.volume ?? 1);
    src.connect(gain).connect(g.sfxBus);
    const when = g.ctx.currentTime + Math.max(0, opts.delay ?? 0);
    // voice limit: steal the oldest
    const list = active.get(id) ?? [];
    while (list.length >= (recipe.voices ?? 4)) {
      const old = list.shift()!;
      try {
        old.gain.gain.setTargetAtTime(0, g.ctx.currentTime, 0.01);
        old.src.stop(g.ctx.currentTime + 0.05);
      } catch {
        /* ignore */
      }
    }
    const voice: ActiveVoice = { src, gain, started: when };
    list.push(voice);
    active.set(id, list);
    src.onended = () => {
      const l = active.get(id);
      if (l) {
        const i = l.indexOf(voice);
        if (i >= 0) l.splice(i, 1);
      }
      src.disconnect();
      gain.disconnect();
    };
    src.start(when);
    sfxPlayed[id] = (sfxPlayed[id] ?? 0) + 1;
    return true;
  } catch {
    return false;
  }
}

/* ------------------------------------------------------------------ */
/* Loops (drill motor, heat pulse)                                     */
/* ------------------------------------------------------------------ */

interface LoopVoice {
  src: AudioBufferSourceNode;
  gain: GainNode;
  level: number;
}
const loops = new Map<SfxId, LoopVoice>();

/** Start (or keep) a looping SFX at `level` (0..1 of its recipe gain), fading in. */
export function setLoop(id: SfxId, level: number, fade = 0.25) {
  const g = getGraph();
  const recipe = SFX_RECIPES[id] as SfxRecipe;
  let lv = loops.get(id);
  if (level <= 0.001) {
    if (lv) {
      const v = lv;
      loops.delete(id);
      ramp(v.gain.gain, 0, fade);
      try {
        v.src.stop(g!.ctx.currentTime + fade + 0.1);
      } catch {
        /* ignore */
      }
    }
    return;
  }
  if (!g) return;
  if (!lv) {
    const bufs = sfxBank.get(id);
    if (!bufs) return;
    const src = g.ctx.createBufferSource();
    src.buffer = bufs[0];
    src.loop = true;
    const gain = g.ctx.createGain();
    gain.gain.value = 0;
    src.connect(gain).connect(g.sfxBus);
    src.start();
    lv = { src, gain, level: 0 };
    loops.set(id, lv);
    sfxCounts[id] = (sfxCounts[id] ?? 0) + 1;
  }
  if (Math.abs(lv.level - level) > 0.01) {
    lv.level = level;
    ramp(lv.gain.gain, recipe.gain * level, fade);
  }
}

export function loopLevel(id: SfxId): number {
  return loops.get(id)?.level ?? 0;
}

export function setLoopRate(id: SfxId, rate: number) {
  const lv = loops.get(id);
  if (lv && graph) lv.src.playbackRate.setTargetAtTime(rate, graph.ctx.currentTime, 0.1);
}

/* ------------------------------------------------------------------ */
/* Music player                                                        */
/* ------------------------------------------------------------------ */

interface Playing {
  id: TrackId;
  main: AudioBufferSourceNode;
  inten: AudioBufferSourceNode | null;
  gain: GainNode;
  stemGain: GainNode;
  /** ctx time at which the loop's position 0 played. */
  origin: number;
  seconds: number;
}

let current: Playing | null = null;
const fading: Playing[] = [];
let wantedTrack: TrackId = 'menu';
let musicWanted = false;
let musicMode: MusicMode = 'menu';
let stemLevel = 0;
let stopTimer: ReturnType<typeof setTimeout> | null = null;
let crossfadeSeconds = 3;

function syncMusicLevel(fade = 0.4) {
  if (!graph) return;
  const { musicVolume } = useAudioSettings.getState();
  ramp(graph.musicBus.gain, musicVolume * MUSIC_MASTER * MODE_GAIN[musicMode], fade);
  ramp(graph.musicFilter.frequency, musicMode === 'paused' ? PAUSE_CUTOFF : OPEN_CUTOFF, musicMode === 'paused' ? 0.25 : 0.6);
}

function stopPlaying(p: Playing, fade: number) {
  if (!graph) return;
  ramp(p.gain.gain, 0, fade);
  const t = graph.ctx.currentTime + fade + 0.2;
  try {
    p.main.stop(t);
    p.inten?.stop(t);
  } catch {
    /* ignore */
  }
  fading.push(p);
  p.main.onended = () => {
    const i = fading.indexOf(p);
    if (i >= 0) fading.splice(i, 1);
    p.main.disconnect();
    p.inten?.disconnect();
    p.gain.disconnect();
    p.stemGain.disconnect();
  };
}

function startTrack(id: TrackId, fade: number) {
  const g = getGraph();
  const bufs = trackBank.get(id);
  if (!g || !bufs) return;
  const now = g.ctx.currentTime;
  // Beat-aligned crossfade: biome loops share tempo + length, so continue at the same song position.
  let offset = 0;
  if (current && current.seconds === bufs.seconds && current.id !== 'menu' && id !== 'menu') {
    offset = (now - current.origin) % bufs.seconds;
  }
  const gain = g.ctx.createGain();
  gain.gain.value = 0;
  gain.connect(g.musicBus);
  const main = g.ctx.createBufferSource();
  main.buffer = bufs.main;
  main.loop = true;
  main.connect(gain);
  const stemGain = g.ctx.createGain();
  stemGain.gain.value = stemLevel;
  stemGain.connect(gain);
  let inten: AudioBufferSourceNode | null = null;
  if (bufs.inten) {
    inten = g.ctx.createBufferSource();
    inten.buffer = bufs.inten;
    inten.loop = true;
    inten.connect(stemGain);
  }
  const t0 = now + 0.02;
  main.start(t0, offset);
  inten?.start(t0, offset % (bufs.stemSeconds || 1));
  if (current) stopPlaying(current, fade);
  current = { id, main, inten, gain, stemGain, origin: t0 - offset, seconds: bufs.seconds };
  ramp(gain.gain, 1, fade);
}

function syncMusic(fade = crossfadeSeconds) {
  const shouldPlay = musicWanted;
  if (!shouldPlay) return;
  if (!current || current.id !== wantedTrack) {
    if (trackBank.has(wantedTrack)) startTrack(wantedTrack, current ? fade : 1.2);
  }
}

function onMusicTrackReady(id: TrackId) {
  if (id === wantedTrack) syncMusic();
}

/** Choose the track to play (crossfades if music is running). */
export function setMusicTrack(id: TrackId, fadeSeconds = 3) {
  wantedTrack = id;
  crossfadeSeconds = fadeSeconds;
  syncMusic(fadeSeconds);
}

export function startMusic() {
  if (stopTimer) {
    clearTimeout(stopTimer);
    stopTimer = null;
  }
  musicWanted = true;
  getGraph();
  syncMusicLevel();
  syncMusic();
}

export function stopMusic(fadeMs = 0) {
  musicWanted = false;
  if (current) {
    stopPlaying(current, Math.max(0.02, fadeMs / 1000));
    current = null;
  }
}

/** menu: slightly quieter; play: full; paused: low-passed and thinned (keeps playing). */
export function setMusicMode(mode: MusicMode) {
  if (mode === musicMode) return;
  musicMode = mode;
  syncMusicLevel();
}

/** Intensity stem level 0..1 (smoothed). */
export function setStemLevel(v: number) {
  const next = clamp01(v);
  if (Math.abs(next - stemLevel) < 0.02) return;
  stemLevel = next;
  if (current) ramp(current.stemGain.gain, next, 1.5);
}

/** Legacy API (World.tsx calls it with depth/800). Music intensity is now driven by the director. */
export function setMusicIntensity(_v: number) {
  /* no-op: see director.ts (speed/combo-driven intensity stem) */
}

/** Briefly dip the music under a big SFX. */
export function duckMusic(amount = 0.5, hold = 0.35, release = 0.9) {
  if (!graph) return;
  const p = graph.duck.gain;
  const t = graph.ctx.currentTime;
  try {
    p.cancelScheduledValues(t);
    p.setValueAtTime(p.value, t);
    p.linearRampToValueAtTime(amount, t + 0.03);
    p.setValueAtTime(amount, t + 0.03 + hold);
    p.setTargetAtTime(1, t + 0.03 + hold, release / 3);
  } catch {
    /* ignore */
  }
}

/* ------------------------------------------------------------------ */
/* Lifecycle                                                           */
/* ------------------------------------------------------------------ */

let lifecycleInstalled = false;

/** Visibility pause + autoplay unlock. */
export function installLifecycle() {
  if (lifecycleInstalled || typeof window === 'undefined') return;
  lifecycleInstalled = true;
  Howler.autoUnlock = true;
  Howler.autoSuspend = false; // we play through raw Web Audio nodes, not Howls
  document.addEventListener('visibilitychange', () => {
    tabHidden = document.hidden;
    const ctx = graph?.ctx;
    try {
      if (ctx) void (tabHidden ? ctx.suspend() : ctx.resume());
    } catch {
      /* ignore */
    }
  });
  const unlock = () => {
    const ctx = getGraph()?.ctx;
    if (ctx && ctx.state !== 'running' && !tabHidden) void ctx.resume().catch(() => undefined);
  };
  for (const ev of ['pointerdown', 'keydown', 'touchend', 'mousedown']) window.addEventListener(ev, unlock, { capture: true, passive: true });
}

export function debugState() {
  return {
    ...useAudioSettings.getState(),
    howlerMuted: (Howler as unknown as { _muted: boolean })._muted,
    ctxState: graph?.ctx.state ?? 'none',
    musicPlaying: !!current && musicWanted && graph?.ctx.state === 'running',
    musicTrack: current?.id ?? null,
    wantedTrack,
    musicWanted,
    musicMode,
    musicBusGain: graph?.musicBus.gain.value,
    musicCutoff: graph?.musicFilter.frequency.value,
    duck: graph?.duck.gain.value,
    trackGain: current?.gain.gain.value,
    stemLevel,
    stemGain: current?.stemGain.gain.value,
    fadingTracks: fading.map((f) => f.id),
    loops: Object.fromEntries(Array.from(loops.entries()).map(([k, v]) => [k, v.level])),
    tracksReady: Array.from(trackBank.keys()),
    sfxReady: sfxBank.size,
    sfxCounts: { ...sfxCounts },
    sfxPlayed: { ...sfxPlayed },
    render: { ...renderStats, memoryMB: +(renderStats.bytes / 1048576).toFixed(2) },
  };
}
