/**
 * ONE focus-navigation hook shared by every menu screen.
 *
 * Elements opt in with `data-nav` (use the <Button> in ./kit, which sets it). Native <button>
 * semantics do the activation (Enter / Space / click / tap); this hook adds:
 *   - arrows / WASD / gamepad d-pad + left stick: move focus spatially between [data-nav] elements
 *   - Escape / gamepad B: onBack()
 *   - gamepad A: click the focused element
 *   - default focus on mount (`defaultSelector`, else the first [data-nav-default], else the first [data-nav])
 *   - a "last input was keyboard/gamepad" flag on <html data-input="kbd|pointer"> so the focus ring is
 *     only drawn for non-pointer input (see kit CSS).
 *   - sound: uiSfx.move() on every focus move, uiSfx.back() on Esc / B (activation sounds live in <Button>)
 *   - sliders: an element with `data-nav-adjust` gets a "dd-adjust" CustomEvent (detail -1 / +1) on left/right
 *     instead of the focus moving (see <Slider> in ./kit)
 * Key auto-repeat of Enter/Space is swallowed so a held key cannot activate a freshly opened screen.
 */
import { useEffect, useRef, type RefObject } from 'react';
import { uiSfx } from '../audio';
import { registerBackHandler } from './native';

type Dir = 'up' | 'down' | 'left' | 'right';

const KEY_DIR: Record<string, Dir> = {
  ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
  KeyW: 'up', KeyS: 'down', KeyA: 'left', KeyD: 'right',
};

function setInput(kind: 'kbd' | 'pointer') {
  if (document.documentElement.dataset.input !== kind) document.documentElement.dataset.input = kind;
}

function navItems(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>('[data-nav]')).filter((el) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  });
}

function focusEl(el: HTMLElement) {
  el.focus({ preventScroll: true });
  el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

export function moveFocus(root: HTMLElement, dir: Dir): boolean {
  const items = navItems(root);
  if (items.length === 0) return false;
  const cur = document.activeElement as HTMLElement | null;
  if (!cur || !root.contains(cur) || !items.includes(cur)) {
    focusEl(items[0]);
    return true;
  }
  const a = cur.getBoundingClientRect();
  const ax = a.left + a.width / 2;
  const ay = a.top + a.height / 2;
  // Nearest row/column first (so wide, differently aligned controls are never skipped), then the closest in line.
  const cands: { el: HTMLElement; primary: number; lateral: number }[] = [];
  for (const el of items) {
    if (el === cur) continue;
    const r = el.getBoundingClientRect();
    const dx = r.left + r.width / 2 - ax;
    const dy = r.top + r.height / 2 - ay;
    const primary = dir === 'up' ? -dy : dir === 'down' ? dy : dir === 'left' ? -dx : dx;
    const lateral = dir === 'up' || dir === 'down' ? Math.abs(dx) : Math.abs(dy);
    if (primary <= 4) continue;
    cands.push({ el, primary, lateral });
  }
  let best: HTMLElement | null = null;
  if (cands.length) {
    const near = Math.min(...cands.map((c) => c.primary));
    const band = cands.filter((c) => c.primary <= near + 24);
    band.sort((x, y) => x.lateral - y.lateral);
    best = band[0].el;
  }
  if (best) { focusEl(best); uiSfx.move(); return true; }
  return false;
}

/** If the focused element is a slider, nudge it instead of moving focus. */
function adjustFocused(root: HTMLElement | null, dir: Dir): boolean {
  if (dir !== 'left' && dir !== 'right') return false;
  const el = document.activeElement as HTMLElement | null;
  if (!el || !root?.contains(el) || !el.hasAttribute('data-nav-adjust')) return false;
  el.dispatchEvent(new CustomEvent('dd-adjust', { detail: dir === 'left' ? -1 : 1 }));
  return true;
}

export interface FocusNavOptions {
  root: RefObject<HTMLElement>;
  enabled?: boolean;
  onBack?: () => void;
  /** CSS selector (inside root) of the element to focus on mount. */
  defaultSelector?: string;
  /** While this returns true the hook ignores the keyboard (e.g. a key-capture prompt is open). */
  isCapturing?: () => boolean;
}

export function useFocusNav({ root, enabled = true, onBack, defaultSelector, isCapturing }: FocusNavOptions) {
  const backRef = useRef(onBack);
  backRef.current = onBack;
  const capRef = useRef(isCapturing);
  capRef.current = isCapturing;
  const hasBack = !!onBack;

  // Back handler for the native wrapper / browser back (top-most enabled screen wins).
  useEffect(() => {
    if (!enabled || !hasBack) return;
    return registerBackHandler(() => backRef.current?.());
  }, [enabled, hasBack]);

  // Modal behaviour: remember what had focus and give it back when this screen goes away.
  useEffect(() => {
    if (!enabled) return;
    const prev = document.activeElement as HTMLElement | null;
    return () => { if (prev && prev !== document.body && document.body.contains(prev)) prev.focus({ preventScroll: true }); };
  }, [enabled]);

  // Default focus.
  useEffect(() => {
    if (!enabled) return;
    if (!document.documentElement.dataset.input) setInput(window.matchMedia?.('(hover: hover)').matches ? 'kbd' : 'pointer');
    const el = root.current;
    if (!el) return;
    const target =
      (defaultSelector && el.querySelector<HTMLElement>(defaultSelector)) ||
      el.querySelector<HTMLElement>('[data-nav-default]') ||
      navItems(el)[0];
    if (target) focusEl(target);
  }, [enabled]); // eslint-disable-line react-hooks/exhaustive-deps

  // Keyboard.
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (capRef.current?.()) return;
      if ((e.code === 'Enter' || e.code === 'Space') && e.repeat) {
        e.preventDefault();
        return;
      }
      if (e.code === 'Tab' && root.current) {
        // Trap Tab inside this screen.
        const items = navItems(root.current);
        if (items.length) {
          const first = items[0];
          const last = items[items.length - 1];
          const cur = document.activeElement as HTMLElement | null;
          if (!e.shiftKey && cur === last) { e.preventDefault(); focusEl(first); }
          else if (e.shiftKey && cur === first) { e.preventDefault(); focusEl(last); }
          else if (!cur || !root.current.contains(cur)) { e.preventDefault(); focusEl(e.shiftKey ? last : first); }
        }
      }
      if (e.code === 'Escape') {
        if (e.repeat || !backRef.current) return;
        e.preventDefault();
        e.stopPropagation(); // keep the app-level Esc (pause toggle) from also firing
        setInput('kbd');
        uiSfx.back();
        backRef.current();
        return;
      }
      const dir = KEY_DIR[e.code];
      if (dir && root.current) {
        e.preventDefault();
        setInput('kbd');
        if (!adjustFocused(root.current, dir)) moveFocus(root.current, dir);
        return;
      }
      if (e.code === 'Tab' || e.code === 'Enter' || e.code === 'Space') {
        setInput('kbd');
        // If nothing is focused, Enter/Space would do nothing: bring focus back to the default item.
        const el = root.current;
        if (el && !el.contains(document.activeElement) && e.code !== 'Tab') {
          const t = el.querySelector<HTMLElement>('[data-nav-default]') ?? navItems(el)[0];
          if (t) { e.preventDefault(); focusEl(t); }
        }
      }
    };
    const onPointer = () => setInput('pointer');
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('pointerdown', onPointer, true);
    window.addEventListener('pointermove', onPointer, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('pointerdown', onPointer, true);
      window.removeEventListener('pointermove', onPointer, true);
    };
  }, [enabled, root]);

  // Gamepad.
  useEffect(() => {
    if (!enabled) return;
    let raf = 0;
    let prevA = true; // treat as held until released, so the press that opened this screen is ignored
    let prevB = true;
    let heldDir: Dir | null = null;
    let nextRepeat = 0;
    const poll = (now: number) => {
      const gp = Array.from(navigator.getGamepads?.() ?? []).find((g) => !!g);
      if (gp) {
        const b = (i: number) => gp.buttons[i]?.pressed ?? false;
        const ax = gp.axes[0] ?? 0;
        const ay = gp.axes[1] ?? 0;
        let dir: Dir | null = null;
        if (b(12) || ay < -0.6) dir = 'up';
        else if (b(13) || ay > 0.6) dir = 'down';
        else if (b(14) || ax < -0.6) dir = 'left';
        else if (b(15) || ax > 0.6) dir = 'right';
        if (dir && (dir !== heldDir || now >= nextRepeat)) {
          nextRepeat = now + (dir === heldDir ? 140 : 380);
          setInput('kbd');
          if (root.current && !adjustFocused(root.current, dir)) moveFocus(root.current, dir);
        }
        heldDir = dir;
        const a = b(0);
        const bb = b(1);
        if (a && !prevA) {
          setInput('kbd');
          const el = document.activeElement as HTMLElement | null;
          if (el && root.current?.contains(el) && el.hasAttribute('data-nav')) el.click();
          else if (root.current) moveFocus(root.current, 'down');
        }
        if (bb && !prevB && backRef.current) { uiSfx.back(); backRef.current(); }
        prevA = a;
        prevB = bb;
      }
      raf = requestAnimationFrame(poll);
    };
    raf = requestAnimationFrame(poll);
    return () => cancelAnimationFrame(raf);
  }, [enabled, root]);
}
