/**
 * Biome arrival notification for the DOM layer.
 *
 *   window event  'digdown:biome'  -> CustomEvent<BiomeArrival>
 *     detail = { id: 'stone' | 'magma' | 'crystal', name: 'Stone Caverns', index: 1..3, depth: row }
 *
 * Fired once when the player first crosses a biome's startDepth in a run
 * (the surface soil biome is the default and never announced).
 */
import type { BiomePalette } from './palette';

export const BIOME_EVENT = 'digdown:biome';
/** Fired every 100 m: CustomEvent<{ depth: number }>. */
export const MILESTONE_EVENT = 'digdown:milestone';

export interface BiomeArrival {
  id: BiomePalette['id'];
  name: string;
  index: number;
  depth: number;
}

export function dispatchBiomeArrival(d: BiomeArrival): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent<BiomeArrival>(BIOME_EVENT, { detail: d }));
}

/** Subscribe to biome arrivals; returns an unsubscribe function. */
export function onBiomeArrival(fn: (d: BiomeArrival) => void): () => void {
  const h = (e: Event) => fn((e as CustomEvent<BiomeArrival>).detail);
  window.addEventListener(BIOME_EVENT, h);
  return () => window.removeEventListener(BIOME_EVENT, h);
}
