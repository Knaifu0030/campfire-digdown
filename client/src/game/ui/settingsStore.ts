/**
 * Persisted player settings (localStorage `digdown.settings.v1`).
 *
 *   quality              'high' | 'low'   graphics quality ('high' = Auto: frame-time governor starting at the top tier; 'low' = pinned lowest tier; shown as Auto / Low) (also mirrored into art/quality.ts)
 *   reducedMotion        boolean          default from prefers-reduced-motion; mirrored to <html data-rm="1">
 *   screenShake          0..1             camera/FX shake multiplier (other code reads it)
 *   showTouchControls    'auto'|'on'|'off'  auto = only on touch devices
 *   controlScheme        'buttons'|'swipe'  touch scheme
 *   haptics              boolean          vibration feedback (ui/haptics.ts)
 *   controlSize 's'|'m'|'l', leftHanded, dashPosition 'center'|'left'|'right', touchOpacity 0.3..1  touch layout
 *   colorblind, reduceFlashes (mirrored to <html data-cb / data-rf>), assistSlowMode (stored flag only)
 *
 * Read outside React with `useSettings.getState()`; the helpers below cover the common cases.
 * Audio volumes/mute live in audio/engine.ts (useAudioSettings) and key bindings in useControlsStore.
 */
import { create } from 'zustand';
import { getQuality, setQuality as applyQuality, type Quality } from '../art/quality';

export const SETTINGS_KEY = 'digdown.settings.v1';

export type ShowTouchControls = 'auto' | 'on' | 'off';
export type ControlScheme = 'buttons' | 'swipe';
export type ControlSize = 's' | 'm' | 'l';
export type DashPosition = 'center' | 'left' | 'right';

export interface Settings {
  quality: Quality;
  reducedMotion: boolean;
  screenShake: number;
  showTouchControls: ShowTouchControls;
  controlScheme: ControlScheme;
  haptics: boolean;
  /** Touch button size (dash button + hints). */
  controlSize: ControlSize;
  /** Mirror the touch layout (dash button side). */
  leftHanded: boolean;
  dashPosition: DashPosition;
  /** 0.3..1 opacity of the touch controls. */
  touchOpacity: number;
  /** Colour-blind-safe HUD: always-visible labels + patterns in addition to colour. Mirrored to <html data-cb="1">. */
  colorblind: boolean;
  /** Stored flag only: game-speed assist (80%). Not implemented by the UI layer. */
  assistSlowMode: boolean;
  /** Disable flashing / strobing effects (screen flashes, blinking alerts). Mirrored to <html data-rf="1">. */
  reduceFlashes: boolean;
}

interface SettingsStore extends Settings {
  set: (patch: Partial<Settings>) => void;
  reset: () => void;
}

function prefersReducedMotion(): boolean {
  try {
    return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

function defaults(): Settings {
  return {
    quality: getQuality(),
    reducedMotion: prefersReducedMotion(),
    screenShake: 1,
    showTouchControls: 'auto',
    controlScheme: 'buttons',
    haptics: true,
    controlSize: 'm',
    leftHanded: false,
    dashPosition: 'center',
    touchOpacity: 0.85,
    colorblind: false,
    assistSlowMode: false,
    reduceFlashes: false,
  };
}

const clamp01 = (n: number) => (Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 1);

/** Sanitise an unknown blob into valid settings (missing/invalid fields fall back to `base`). */
export function sanitizeSettings(raw: unknown, base: Settings): Settings {
  const p = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    quality: p.quality === 'low' || p.quality === 'high' ? p.quality : base.quality,
    reducedMotion: typeof p.reducedMotion === 'boolean' ? p.reducedMotion : base.reducedMotion,
    screenShake: typeof p.screenShake === 'number' ? clamp01(p.screenShake) : base.screenShake,
    showTouchControls: p.showTouchControls === 'on' || p.showTouchControls === 'off' || p.showTouchControls === 'auto' ? p.showTouchControls : base.showTouchControls,
    controlScheme: p.controlScheme === 'swipe' || p.controlScheme === 'buttons' ? p.controlScheme : base.controlScheme,
    haptics: typeof p.haptics === 'boolean' ? p.haptics : base.haptics,
    controlSize: p.controlSize === 's' || p.controlSize === 'm' || p.controlSize === 'l' ? p.controlSize : base.controlSize,
    leftHanded: typeof p.leftHanded === 'boolean' ? p.leftHanded : base.leftHanded,
    dashPosition: p.dashPosition === 'left' || p.dashPosition === 'right' || p.dashPosition === 'center' ? p.dashPosition : base.dashPosition,
    touchOpacity: typeof p.touchOpacity === 'number' && Number.isFinite(p.touchOpacity) ? Math.min(1, Math.max(0.3, p.touchOpacity)) : base.touchOpacity,
    colorblind: typeof p.colorblind === 'boolean' ? p.colorblind : base.colorblind,
    assistSlowMode: typeof p.assistSlowMode === 'boolean' ? p.assistSlowMode : base.assistSlowMode,
    reduceFlashes: typeof p.reduceFlashes === 'boolean' ? p.reduceFlashes : base.reduceFlashes,
  };
}

function load(): Settings {
  const base = defaults();
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    return raw ? sanitizeSettings(JSON.parse(raw), base) : base;
  } catch {
    return base;
  }
}

function persist(s: Settings) {
  try {
    const { set: _s, reset: _r, ...data } = s as Settings & { set?: unknown; reset?: unknown };
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(data));
  } catch {
    /* storage unavailable: settings last for this session only */
  }
}

function applySideEffects(s: Settings) {
  applyQuality(s.quality);
  if (typeof document !== 'undefined') {
    const d = document.documentElement.dataset;
    d.rm = s.reducedMotion ? '1' : '0';
    d.cb = s.colorblind ? '1' : '0';
    d.rf = s.reduceFlashes ? '1' : '0';
  }
}

export const useSettings = create<SettingsStore>((set, get) => ({
  ...load(),
  set: (patch) => {
    const cur = get();
    const next = sanitizeSettings({ ...cur, ...patch }, cur);
    set(next);
    applySideEffects(next);
    persist(next);
  },
  reset: () => {
    const next = { ...defaults(), quality: 'high' as Quality };
    set(next);
    applySideEffects(next);
    persist(next);
  },
}));

applySideEffects(useSettings.getState());

export const getSettings = (): Settings => useSettings.getState();
export const useReducedMotion = () => useSettings((s) => s.reducedMotion);
/** Screen-shake multiplier 0..1 (0 when reduced motion is on). */
export const getShakeScale = () => {
  const s = useSettings.getState();
  return s.reducedMotion ? 0 : s.screenShake;
};
