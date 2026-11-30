import { Howl, Howler } from 'howler';
import { create } from 'zustand';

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

const clamp01 = (n: number) => (Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0);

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
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ muted: s.muted, musicVolume: s.musicVolume, sfxVolume: s.sfxVolume }),
    );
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

/* ------------------------------------------------------------------ */
/* SFX registry: name -> definition. Add sounds here only.             */
/* `src` is a URL, or a function returning a URL / data URI (use       */
/* synthWav() for procedurally generated sounds; built lazily once).   */
/* ------------------------------------------------------------------ */

export interface SfxDef {
  src: string | (() => string);
  volume?: number; // base gain 0..1 (default 1)
  rateJitter?: number; // +/- random playback-rate variation (default 0)
}

export const SFX: Record<string, SfxDef> = {
  hit: { src: '/sounds/hit.mp3', volume: 0.3, rateJitter: 0.08 },
  success: { src: '/sounds/success.mp3', volume: 0.6, rateJitter: 0.03 },
};

export type SfxName = keyof typeof SFX | (string & {});

/** Build a 16-bit mono WAV data URI from a sample function f(t seconds) -> [-1,1]. */
export function synthWav(duration: number, f: (t: number) => number, sampleRate = 22050): string {
  const n = Math.floor(duration * sampleRate);
  const buf = new ArrayBuffer(44 + n * 2);
  const v = new DataView(buf);
  const str = (o: number, s: string) => Array.from(s).forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF');
  v.setUint32(4, 36 + n * 2, true);
  str(8, 'WAVEfmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  str(36, 'data');
  v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) {
    const s = Math.max(-1, Math.min(1, f(i / sampleRate)));
    v.setInt16(44 + i * 2, s * 32767, true);
  }
  let bin = '';
  const bytes = new Uint8Array(buf);
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return 'data:audio/wav;base64,' + btoa(bin);
}

const howls = new Map<string, Howl>();

function getHowl(name: string): Howl | null {
  let h = howls.get(name);
  if (h) return h;
  const def = SFX[name];
  if (!def) return null;
  try {
    const src = typeof def.src === 'function' ? def.src() : def.src;
    h = new Howl({ src: [src], preload: true });
    howls.set(name, h);
    return h;
  } catch {
    return null;
  }
}

export function playSfx(name: SfxName, opts?: { volume?: number; rate?: number }) {
  const { muted, sfxVolume } = useAudioSettings.getState();
  if (muted || sfxVolume <= 0) return;
  const def = SFX[name];
  const h = getHowl(name);
  if (!def || !h) return;
  try {
    const id = h.play(); // each play() is a new overlapping voice
    const jitter = def.rateJitter ? (Math.random() * 2 - 1) * def.rateJitter : 0;
    h.rate((opts?.rate ?? 1) * (1 + jitter), id);
    h.volume(clamp01((def.volume ?? 1) * (opts?.volume ?? 1) * sfxVolume), id);
  } catch {
    /* ignore */
  }
}

/* ------------------------------------------------------------------ */
/* Music                                                               */
/* ------------------------------------------------------------------ */

export type MusicMode = 'menu' | 'play' | 'paused';

const MODE_GAIN: Record<MusicMode, number> = { menu: 0.4, play: 1, paused: 0 };
const MUSIC_FADE_MS = 400;

let music: Howl | null = null;
let musicWanted = false;
let musicMode: MusicMode = 'menu';
let intensity = 0;
let tabHidden = false;
let initialised = false;
let stopTimer: ReturnType<typeof setTimeout> | null = null;

function getMusic(): Howl {
  if (!music) {
    music = new Howl({ src: ['/sounds/background.mp3'], loop: true, volume: 0, preload: true });
  }
  return music;
}

/** Target music gain: user volume x mode x depth curve (0.3 shallow -> 0.15 deep, normalised). */
function musicTarget(): number {
  const { musicVolume } = useAudioSettings.getState();
  const depthCurve = (0.3 - intensity * 0.15) / 0.3;
  return clamp01(musicVolume * MODE_GAIN[musicMode] * depthCurve * 0.3);
}

function shouldPlay() {
  return musicWanted && !tabHidden && musicMode !== 'paused';
}

function syncMusic(fadeMs = 0) {
  if (!music) return;
  try {
    const target = musicTarget();
    music.rate(Math.max(0.85, 1 - intensity * 0.15));
    if (shouldPlay()) {
      if (!music.playing()) {
        music.volume(0);
        music.play();
        fadeMs = fadeMs || MUSIC_FADE_MS;
      }
      if (fadeMs > 0) music.fade(music.volume(), target, fadeMs);
      else music.volume(target);
    } else if (music.playing()) {
      music.pause();
    }
  } catch {
    /* ignore */
  }
}

function applySettings() {
  const { muted } = useAudioSettings.getState();
  try {
    Howler.mute(muted);
  } catch {
    /* ignore */
  }
  syncMusic();
}

export function startMusic() {
  if (stopTimer) {
    clearTimeout(stopTimer);
    stopTimer = null;
  }
  musicWanted = true;
  getMusic();
  syncMusic();
}

export function stopMusic(fadeMs = 0) {
  musicWanted = false;
  if (!music) return;
  if (fadeMs > 0 && music.playing()) {
    try {
      music.fade(music.volume(), 0, fadeMs);
    } catch {
      /* ignore */
    }
    stopTimer = setTimeout(() => {
      stopTimer = null;
      if (!musicWanted) music?.stop();
    }, fadeMs + 50);
  } else {
    music.stop();
  }
}

/** menu: quiet, play: full (depth-scaled), paused: music paused. */
export function setMusicMode(mode: MusicMode) {
  if (mode === musicMode) return;
  musicMode = mode;
  syncMusic(MUSIC_FADE_MS);
}

/** 0 (surface) .. 1 (deepest): lowers volume and slows music slightly. */
export function setMusicIntensity(v: number) {
  const next = clamp01(v);
  if (Math.abs(next - intensity) < 0.002) return;
  intensity = next;
  syncMusic();
}

/* ------------------------------------------------------------------ */
/* Controls                                                            */
/* ------------------------------------------------------------------ */

export const setMuted = (b: boolean) => patch({ muted: b });
export const toggleMuted = () => patch({ muted: !useAudioSettings.getState().muted });
export const setMusicVolume = (v: number) => patch({ musicVolume: clamp01(v) });
export const setSfxVolume = (v: number) => patch({ sfxVolume: clamp01(v) });

export function initAudio() {
  if (initialised || typeof window === 'undefined') return;
  initialised = true;
  Howler.autoUnlock = true;
  applySettings();

  document.addEventListener('visibilitychange', () => {
    tabHidden = document.hidden;
    syncMusic();
    try {
      const ctx = Howler.ctx;
      if (ctx) void (tabHidden ? ctx.suspend() : ctx.resume());
    } catch {
      /* ignore */
    }
  });

  window.addEventListener('keydown', (e) => {
    if (e.code !== 'KeyM' || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
    toggleMuted();
  });

  // Debug/testing hook.
  (window as unknown as { __audioDebug?: () => unknown }).__audioDebug = () => ({
    ...useAudioSettings.getState(),
    howlerMuted: (Howler as unknown as { _muted: boolean })._muted,
    musicPlaying: !!music?.playing(),
    howlVolume: music?.volume(),
    musicMode,
    musicWanted,
  });
}
