/**
 * Visual quality flag. Default 'high'. A persisted setting is wired in later
 * (call setQuality from the settings loader); art code reads it through
 * getQuality() and scales prop density, debris count and shadows.
 */
export type Quality = 'low' | 'high';

let current: Quality = 'high';

export function getQuality(): Quality {
  return current;
}

export function setQuality(q: Quality): void {
  current = q;
}
