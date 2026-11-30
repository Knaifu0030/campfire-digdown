/**
 * Aspect-aware camera framing shared by the in-game FollowCamera and the menu
 * dive (MenuScene3D lands on exactly this pose).
 *
 * The camera looks down the shaft at a fixed pitch. For a given viewport aspect
 * it picks the distance so that
 *   - all 7 lanes plus a sliver of wall fit horizontally (portrait phones), and
 *   - at least MIN_HALF_H world units of half-height are visible (landscape:
 *     ~10 rows below the player),
 * and the pitch so the player sits at NDC y = ndcY (upper third).
 */
export const BASE_FOV = 50;
/** Horizontal world half-extent that must stay visible at the block plane (lanes reach 4.45, wall face 4.68). */
export const HALF_W_NEEDED = 5.3;
/** Minimum visible half-height at the block plane (landscape). */
export const MIN_HALF_H = 7.3;
/** Camera height above the player as a fraction of the distance. */
const OFF_Y_FRAC = 0.3;

export interface Framing {
  fov: number;
  dist: number;
  /** Camera y above the player. */
  offY: number;
  /** Downward pitch in radians. */
  pitch: number;
  /** Where the player sits on screen (NDC y, +1 = top). */
  ndcY: number;
  /** Horizontal half-extent visible at the block plane with this distance. */
  halfW: number;
  /** Fraction of the player's x the camera may follow without losing the walls. */
  followX: number;
}

const rad = (d: number) => (d * Math.PI) / 180;
const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export function computeFraming(aspect: number, out: Framing = {} as Framing): Framing {
  const a = Math.max(0.3, aspect);
  const fov = BASE_FOV;
  const tanH = Math.tan(rad(fov / 2));
  const dW = (HALF_W_NEEDED * 1.03) / (tanH * a) + 0.5;
  const dH = MIN_HALF_H / tanH;
  const dist = Math.max(dW, dH);
  const portrait = smooth(1.15, 0.65, a);
  const ndcY = 0.42 + portrait * 0.08;
  const offY = dist * OFF_Y_FRAC;
  const alpha = Math.atan(offY / dist);
  out.fov = fov;
  out.dist = dist;
  out.offY = offY;
  out.ndcY = ndcY;
  out.pitch = alpha + Math.atan(ndcY * tanH);
  out.halfW = (dist - 0.5) * tanH * a;
  out.followX = Math.min(0.25, Math.max(0, (out.halfW - HALF_W_NEEDED) / 3.9));
  return out;
}
