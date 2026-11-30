/**
 * Visual quality flag. Default 'high'. The persisted setting (ui/settingsStore.ts)
 * is read at load and applied via setQuality; art code reads it through
 * getQuality() and scales prop density, debris count and shadows.
 */
export type Quality = 'low' | 'high';

/** Persisted choice from ui/settingsStore.ts (same localStorage key); read directly to avoid an import cycle. */
function readPersisted(): Quality | null {
  try {
    const q = JSON.parse(localStorage.getItem('digdown.settings.v1') ?? 'null')?.quality;
    return q === 'low' || q === 'high' ? q : null;
  } catch {
    return null;
  }
}

let current: Quality = readPersisted() ?? 'high';

export function getQuality(): Quality {
  return current;
}

export function setQuality(q: Quality): void {
  current = q;
}
