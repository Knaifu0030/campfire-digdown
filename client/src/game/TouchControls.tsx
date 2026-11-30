import { useRef, useEffect, useState, useCallback } from 'react';
import { queueTouchMove, triggerTouchDash, resetTouchInput, haptic } from './InputManager';
import { useGameStore } from './useGameStore';
import { useSettings } from './ui/settingsStore';
import { useTouchControlsActive } from './ui/useTouchMode';
import DashRing from './ui/DashRing';
import Icon from './ui/icons';
import { UI } from './art/palette';
import { BODY } from './ui/kit';

/**
 * On-screen controls, shown on touch devices only (see useTouchControlsActive).
 *
 *   buttons scheme: the left and right halves of the screen are lane-change zones (tap = one lane), with a big
 *                   dash button + cooldown ring at the bottom centre. Zones are separate pointers, so quick taps on
 *                   both sides in any order are all queued (InputManager.queueTouchMove).
 *   swipe scheme:   swipe left/right = lane change (keep dragging for more lanes), tap or swipe down = dash.
 *
 * Both feed InputManager (queueTouchMove / triggerTouchDash); the visuals never cover the centre column.
 */
const TOP_RESERVED = 64; // keeps the HUD's pause button / depth readout clear of the zones
const SWIPE_STEP = 34; // px of horizontal travel per lane
const SWIPE_DOWN = 46;
// Finger slop: a real thumb tap on a phone drifts several px and often lasts 150-400 ms (a stricter 320 ms / 14 px
// rule dropped the occasional deliberate tap); a lane swipe needs SWIPE_STEP px, so there is no overlap between the two.
const TAP_MAX_MS = 450;
const TAP_MAX_MOVE = 20;

export default function TouchControls() {
  const phase = useGameStore((s) => s.phase);
  const paused = useGameStore((s) => s.paused);
  const active = useTouchControlsActive();
  const scheme = useSettings((s) => s.controlScheme);
  const show = active && phase === 'playing' && !paused;

  useEffect(() => {
    if (!show) resetTouchInput();
    return () => resetTouchInput();
  }, [show]);

  if (!show) return null;
  return (
    <div data-touch-control style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 50, touchAction: 'none', fontFamily: BODY }}>
      {scheme === 'swipe' ? <SwipeLayer /> : <ButtonsLayer />}
    </div>
  );
}

function dashNow() {
  const ready = useGameStore.getState().dashCooldownPct <= 0;
  triggerTouchDash();
  haptic(ready ? 'dash' : 'tick');
}

function laneNow(dir: -1 | 1) {
  queueTouchMove(dir);
  haptic('tick');
}

const DASH_SIZES = { s: 66, m: 86, l: 110 } as const;

/** Dash button/ring placement from the settings (position, mirrored when left-handed). */
function useDashLayout() {
  const size = useSettings((s) => s.controlSize);
  const pos = useSettings((s) => s.dashPosition);
  const left = useSettings((s) => s.leftHanded);
  const opacity = useSettings((s) => s.touchOpacity);
  const side = pos === 'center' ? 'center' : left ? (pos === 'left' ? 'right' : 'left') : pos;
  const px = DASH_SIZES[size];
  const css: React.CSSProperties = { position: 'absolute', bottom: 'calc(max(18px, env(safe-area-inset-bottom)) + 4px)', opacity };
  if (side === 'center') { css.left = '50%'; }
  else css[side] = 'max(20px, env(safe-area-inset-' + side + '))';
  return { px, side, css, opacity };
}

function ButtonsLayer() {
  const [pressed, setPressed] = useState<{ l: number; r: number; d: number }>({ l: 0, r: 0, d: 0 });
  const [hint, setHint] = useState(true);
  const recharging = useGameStore((s) => s.dashCooldownPct > 0); // live ring: DashRing binds the fill itself
  const lay = useDashLayout();
  useEffect(() => { const t = setTimeout(() => setHint(false), 4500); return () => clearTimeout(t); }, []);
  const press = (k: 'l' | 'r' | 'd') => {
    setPressed((p) => ({ ...p, [k]: p[k] + 1 }));
    setTimeout(() => setPressed((p) => ({ ...p, [k]: Math.max(0, p[k] - 1) })), 160);
  };
  const zone = (dir: -1 | 1): React.CSSProperties => ({
    position: 'absolute', top: `calc(${TOP_RESERVED}px + env(safe-area-inset-top))`, bottom: 0, width: '50%',
    [dir === -1 ? 'left' : 'right']: 0, pointerEvents: 'auto', touchAction: 'none', WebkitTapHighlightColor: 'transparent', userSelect: 'none',
  });
  // Faint edge strip: visible for the first seconds of a run as a hint, and as a quick flash when tapped.
  const edge = (dir: -1 | 1, on: boolean): React.CSSProperties => ({
    position: 'absolute', top: '25%', bottom: '8%', width: 56, [dir === -1 ? 'left' : 'right']: 0, pointerEvents: 'none',
    background: `linear-gradient(${dir === -1 ? 90 : 270}deg, rgba(255,214,150,${on ? 0.4 : hint ? 0.2 : 0}), transparent)`,
    display: 'flex', alignItems: 'center', justifyContent: dir === -1 ? 'flex-start' : 'flex-end', padding: '0 6px',
    color: UI.ink, opacity: on || hint ? 1 : 0, transition: 'opacity .5s, background .1s',
  });
  return (
    <>
      <div data-touch-control aria-hidden="true" style={zone(-1)} onPointerDown={() => { laneNow(-1); press('l'); }}>
        <div style={edge(-1, pressed.l > 0)}><Icon name="back" size={30} /></div>
      </div>
      <div data-touch-control aria-hidden="true" style={zone(1)} onPointerDown={() => { laneNow(1); press('r'); }}>
        <div style={edge(1, pressed.r > 0)}><Icon name="back" size={30} style={{ transform: 'scaleX(-1)' }} /></div>
      </div>
      <button
        type="button" data-touch-control aria-label="Dash"
        onPointerDown={(e) => { e.stopPropagation(); e.preventDefault(); dashNow(); press('d'); }}
        style={{
          ...lay.css, transform: `${lay.side === 'center' ? 'translateX(-50%) ' : ''}scale(${pressed.d > 0 ? 0.92 : 1})`,
          width: lay.px, height: lay.px, padding: 0, border: 0, borderRadius: '50%', background: 'transparent', pointerEvents: 'auto', touchAction: 'none',
          transition: 'transform .08s', WebkitTapHighlightColor: 'transparent', cursor: 'pointer',
        }}
      >
        <DashRing live size={lay.px} stroke={6}><Icon name="dash" size={Math.round(lay.px * 0.45)} style={{ opacity: recharging ? 0.55 : 1, color: recharging ? UI.inkDim : UI.cool }} /></DashRing>
      </button>
    </>
  );
}

interface Gesture { x: number; y: number; lastX: number; t0: number; dashed: boolean; moved: boolean }

function SwipeLayer() {
  const gestures = useRef(new Map<number, Gesture>());
  const recharging = useGameStore((s) => s.dashCooldownPct > 0); // live ring: DashRing binds the fill itself
  const [hint, setHint] = useState(true);
  const lay = useDashLayout();
  useEffect(() => { const t = setTimeout(() => setHint(false), 5000); return () => clearTimeout(t); }, []);

  const down = useCallback((e: React.PointerEvent) => {
    gestures.current.set(e.pointerId, { x: e.clientX, y: e.clientY, lastX: e.clientX, t0: performance.now(), dashed: false, moved: false });
    try { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); } catch { /* ignore */ }
  }, []);
  const move = useCallback((e: React.PointerEvent) => {
    const g = gestures.current.get(e.pointerId);
    if (!g) return;
    const dx = e.clientX - g.lastX;
    const totalDy = e.clientY - g.y;
    if (Math.abs(e.clientX - g.x) > TAP_MAX_MOVE || Math.abs(totalDy) > TAP_MAX_MOVE) g.moved = true;
    if (Math.abs(dx) >= SWIPE_STEP && Math.abs(dx) > Math.abs(e.clientY - g.y) * 0.6) {
      const steps = Math.min(3, Math.floor(Math.abs(dx) / SWIPE_STEP));
      for (let i = 0; i < steps; i++) laneNow(dx < 0 ? -1 : 1);
      g.lastX += Math.sign(dx) * steps * SWIPE_STEP;
    } else if (!g.dashed && totalDy >= SWIPE_DOWN && totalDy > Math.abs(e.clientX - g.x) * 1.4) {
      g.dashed = true;
      dashNow();
    }
  }, []);
  const up = useCallback((e: React.PointerEvent) => {
    const g = gestures.current.get(e.pointerId);
    gestures.current.delete(e.pointerId);
    if (g && !g.moved && !g.dashed && performance.now() - g.t0 <= TAP_MAX_MS) dashNow();
  }, []);
  const cancel = useCallback((e: React.PointerEvent) => { gestures.current.delete(e.pointerId); }, []);

  return (
    <>
      <div
        data-touch-control aria-label="Swipe left or right to change lane, tap or swipe down to dash"
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={cancel}
        style={{ position: 'absolute', left: 0, right: 0, bottom: 0, top: `calc(${TOP_RESERVED}px + env(safe-area-inset-top))`, pointerEvents: 'auto', touchAction: 'none', userSelect: 'none' }}
      />
      <div style={{ ...lay.css, transform: lay.side === 'center' ? 'translateX(-50%)' : undefined, pointerEvents: 'none', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6 }}>
        {hint && (
          <div style={{ textShadow: '0 1px 2px rgba(0,0,0,.95)', fontSize: '0.8125rem', fontWeight: 600, color: UI.ink, background: 'rgba(10,7,4,.6)', padding: '4px 12px', borderRadius: 999, border: '1px solid rgba(255,214,150,.25)', whiteSpace: 'nowrap' }}>
            Swipe to steer · tap to dash
          </div>
        )}
        <DashRing live size={Math.round(lay.px * 0.7)} stroke={5}><Icon name="dash" size={Math.round(lay.px * 0.3)} style={{ opacity: recharging ? 0.55 : 1, color: recharging ? UI.inkDim : UI.cool }} /></DashRing>
      </div>
    </>
  );
}
