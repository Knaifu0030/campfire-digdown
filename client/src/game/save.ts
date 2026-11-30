/**
 * Versioned persistent save (localStorage). No React/zustand imports so it can
 * grow (upgrades, missions) with migrations. Never throws: missing, corrupt or
 * unavailable storage falls back to defaults.
 */

export const SAVE_KEY = 'digdown.save.v1';
export const SAVE_VERSION = 1;

export interface SaveData {
  version: 1;
  highScore: number;
  totalGems: number;
  runs: number;
}

export function defaultSave(): SaveData {
  return { version: SAVE_VERSION, highScore: 0, totalGems: 0, runs: 0 };
}

function getStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

function count(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0;
}

/** Validate/migrate arbitrary parsed JSON into a SaveData. Add version migrations here. */
function normalise(raw: unknown): SaveData {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return defaultSave();
  const r = raw as Record<string, unknown>;
  return {
    version: SAVE_VERSION,
    highScore: count(r.highScore),
    totalGems: count(r.totalGems),
    runs: count(r.runs),
  };
}

export function loadSave(): SaveData {
  const storage = getStorage();
  if (!storage) return defaultSave();
  try {
    const text = storage.getItem(SAVE_KEY);
    if (!text) return defaultSave();
    return normalise(JSON.parse(text));
  } catch {
    return defaultSave();
  }
}

/** Merge `patch` into the stored save and persist it. Returns the resulting save (even if persisting failed). */
export function updateSave(patch: Partial<Omit<SaveData, 'version'>>): SaveData {
  const next = normalise({ ...loadSave(), ...patch });
  const storage = getStorage();
  if (storage) {
    try {
      storage.setItem(SAVE_KEY, JSON.stringify(next));
    } catch {
      /* quota / private mode: ignore */
    }
  }
  return next;
}
