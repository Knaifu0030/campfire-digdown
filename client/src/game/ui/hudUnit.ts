/**
 * The HUD's viewport-aware unit (shared by GameHUD and Tutorial so they line up).
 * --u is 1rem on phones (the system font size is honoured up to 20px) and grows with the short side of the
 * viewport past 640px, so type and padding scale on 1080p/4K desktops without CSS zoom.
 *   U(n)  CSS length equal to n px at the base size (needs --u in scope: set HUD_UNIT_VAR on an ancestor)
 */
export const HUD_UNIT_VAR = '--u:min(1.75rem,calc(min(1rem,20px) + max(0px,100vmin - 640px) * .02))';
export const U = (px: number): string => `calc(var(--u) * ${+(px / 16).toFixed(4)})`;
