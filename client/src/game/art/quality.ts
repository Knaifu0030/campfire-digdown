/**
 * Visual quality.
 *
 *   setting  'high' | 'low'   persisted choice (ui/settingsStore.ts mirrors it here via setQuality).
 *            'high' means "auto, starting at the top tier": the frame-time governor (../perfGovernor.ts)
 *            may step down the tier ladder on a struggling device and back up when it recovers.
 *            'low' pins the bottom tier (no governor).
 *   tier     0 (full) .. LOW_TIER; the parameters each art system reads live from getTierParams().
 *
 * Ladder, cheapest knob first (each step keeps everything from the previous one):
 *   0  full: DPR <= 2, MSAA 8 (devices clamp to their max, phones 4), bloom 8 mip levels @ 1/2 res,
 *      chromatic aberration pass while dashing, full particles/debris, full wall props, shadows
 *   1  DPR <= 1.5, MSAA 4
 *   2  bloom 5 levels @ 0.35 res, no chromatic aberration
 *   3  particle + debris counts halved, speed lines halved
 *   4  wall prop density low
 *   5  shadows off, MSAA 0                                   (= 'low')
 */
export type Quality = 'low' | 'high';

export interface TierParams {
  /** Upper bound for the canvas device pixel ratio. */
  dprMax: number;
  /** Composer MSAA samples (three clamps to the device maximum). */
  msaa: number;
  bloomLevels: number;
  bloomScale: number;
  /** Dash chromatic aberration pass. */
  chroma: boolean;
  /** Particle / debris / speed-line counts: 1 or 0.5. */
  fxScale: number;
  /** Wall prop density. */
  denseProps: boolean;
  shadows: boolean;
}

export const TIERS: readonly TierParams[] = [
  { dprMax: 2, msaa: 8, bloomLevels: 8, bloomScale: 0.5, chroma: true, fxScale: 1, denseProps: true, shadows: true },
  { dprMax: 1.5, msaa: 4, bloomLevels: 8, bloomScale: 0.5, chroma: true, fxScale: 1, denseProps: true, shadows: true },
  { dprMax: 1.5, msaa: 4, bloomLevels: 5, bloomScale: 0.35, chroma: false, fxScale: 1, denseProps: true, shadows: true },
  { dprMax: 1.5, msaa: 4, bloomLevels: 5, bloomScale: 0.35, chroma: false, fxScale: 0.5, denseProps: true, shadows: true },
  { dprMax: 1.5, msaa: 4, bloomLevels: 5, bloomScale: 0.35, chroma: false, fxScale: 0.5, denseProps: false, shadows: true },
  { dprMax: 1.5, msaa: 0, bloomLevels: 5, bloomScale: 0.35, chroma: false, fxScale: 0.5, denseProps: false, shadows: false },
];
export const LOW_TIER = TIERS.length - 1;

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
let tier = current === 'low' ? LOW_TIER : 0;
const listeners = new Set<(tier: number) => void>();

/** The persisted setting ('high' = auto from the top tier, 'low' = pinned bottom tier). */
export function getQuality(): Quality {
  return current;
}

export function setQuality(q: Quality): void {
  if (q === current) return;
  current = q;
  setTier(q === 'low' ? LOW_TIER : 0);
}

export function getTier(): number {
  return tier;
}

export function getTierParams(): TierParams {
  return TIERS[tier];
}

/** Change the live tier (governor / setting). Listeners run synchronously. */
export function setTier(t: number): void {
  const next = Math.max(0, Math.min(LOW_TIER, Math.round(t)));
  if (next === tier) return;
  tier = next;
  listeners.forEach((l) => l(tier));
}

export function onTierChange(fn: (tier: number) => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
