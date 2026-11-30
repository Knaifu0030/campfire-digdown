import { create } from 'zustand';

export interface ControlBinding {
  action: string;
  label: string;
  keys: string[];
}

const STORAGE_KEY = 'digdown.controls.v1';

/** Keys that can never be bound (cancel, mute, menu confirm). */
export const RESERVED_KEYS = ['Escape', 'KeyM', 'Enter', 'Tab'];

interface ControlsStore {
  bindings: ControlBinding[];
  rebindingAction: string | null;
  /** Set when the last capture was refused (reserved key) or stole a key from another action. */
  notice: string | null;
  setRebinding: (action: string | null) => void;
  updateBinding: (action: string, newKey: string) => void;
  resetDefaults: () => void;
}

const DEFAULT_BINDINGS: ControlBinding[] = [
  { action: 'left', label: 'Move Left', keys: ['ArrowLeft', 'KeyA'] },
  { action: 'right', label: 'Move Right', keys: ['ArrowRight', 'KeyD'] },
  { action: 'dash', label: 'Dash', keys: ['Space'] },
];

function cloneBindings(b: ControlBinding[]): ControlBinding[] {
  return b.map((x) => ({ ...x, keys: [...x.keys] }));
}

function loadBindings(): ControlBinding[] {
  const base = cloneBindings(DEFAULT_BINDINGS);
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null');
    if (!Array.isArray(raw)) return base;
    for (const b of base) {
      const saved = raw.find((r: { action?: unknown }) => r?.action === b.action);
      if (saved && Array.isArray(saved.keys) && saved.keys.length > 0 && saved.keys.every((k: unknown) => typeof k === 'string')) b.keys = saved.keys.slice(0, 3);
    }
  } catch { /* ignore */ }
  return base;
}

function persist(bindings: ControlBinding[]) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(bindings.map(({ action, keys }) => ({ action, keys }))));
  } catch { /* ignore */ }
}

export const useControlsStore = create<ControlsStore>((set) => ({
  bindings: loadBindings(),
  rebindingAction: null,
  notice: null,

  setRebinding: (action) => set({ rebindingAction: action, notice: null }),

  updateBinding: (action, newKey) =>
    set((state) => {
      if (RESERVED_KEYS.includes(newKey)) {
        return { notice: `${getKeyLabel(newKey)} is reserved. Pick another key.` };
      }
      const next = cloneBindings(state.bindings);
      const binding = next.find((b) => b.action === action);
      if (!binding) return { rebindingAction: null };
      const oldKeys = binding.keys;
      binding.keys = [newKey];
      let notice: string | null = null;
      // A key can only drive one action: take it from the others (they fall back to the key we replaced).
      for (const o of next) {
        if (o === binding || !o.keys.includes(newKey)) continue;
        o.keys = o.keys.filter((k) => k !== newKey);
        if (o.keys.length === 0) o.keys = [oldKeys[0]];
        notice = `${getKeyLabel(newKey)} moved from ${o.label}; it now uses ${o.keys.map(getKeyLabel).join(' / ')}.`;
      }
      persist(next);
      return { bindings: next, rebindingAction: null, notice };
    }),

  resetDefaults: () => {
    const b = cloneBindings(DEFAULT_BINDINGS);
    persist(b);
    set({ bindings: b, rebindingAction: null, notice: null });
  },
}));

export function getKeyLabel(code: string): string {
  if (code.startsWith('Key')) return code.slice(3);
  if (code === 'Space') return 'SPACE';
  if (code === 'ArrowLeft') return '\u2190';
  if (code === 'ArrowRight') return '\u2192';
  if (code === 'ArrowUp') return '\u2191';
  if (code === 'ArrowDown') return '\u2193';
  if (code.startsWith('Digit')) return code.slice(5);
  if (code === 'ShiftLeft' || code === 'ShiftRight') return 'SHIFT';
  if (code === 'ControlLeft' || code === 'ControlRight') return 'CTRL';
  return code.replace('Key', '');
}
