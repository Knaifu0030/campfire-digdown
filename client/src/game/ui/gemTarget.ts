/**
 * Where the HUD gem counter really is on screen, for the gem-shard particles to fly to.
 * GameHUD calls trackHudGem(el) on its gem chip (measured on layout, resize and size changes);
 * Particles.tsx reads getHudGemPx() every frame. Plain module state: no React in the render loop.
 */
export interface Px { x: number; y: number }

/** Fallback until the HUD has measured itself (top-left column, roughly under the score card). */
const FALLBACK: Px = { x: 44, y: 96 };
const pos: Px = { ...FALLBACK };

export function getHudGemPx(): Readonly<Px> {
  return pos;
}

function measure(el: HTMLElement) {
  const r = el.getBoundingClientRect();
  if (r.width <= 0 || r.height <= 0) return;
  // The gem icon sits at the left end of the chip.
  pos.x = r.left + Math.min(r.width / 2, 22);
  pos.y = r.top + r.height / 2;
}

/** Start tracking `el` (the gem chip); returns a stop function. */
export function trackHudGem(el: HTMLElement): () => void {
  const run = () => measure(el);
  run();
  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(run) : null;
  ro?.observe(el);
  ro?.observe(document.documentElement);
  window.addEventListener('resize', run);
  window.addEventListener('orientationchange', run);
  // Layout can settle a frame later (fonts, safe-area insets): re-measure once.
  const raf = requestAnimationFrame(run);
  return () => {
    cancelAnimationFrame(raf);
    ro?.disconnect();
    window.removeEventListener('resize', run);
    window.removeEventListener('orientationchange', run);
  };
}
