/** Circular dash-cooldown indicator: ring fills while recharging, glows when ready. Used by the HUD and the touch dash button. */
import { useRef } from 'react';
import { UI } from '../art/palette';
import { useGameStore } from '../useGameStore';
import { useStoreBinding } from '../useStoreBinding';
import Icon from './icons';

/**
 * `ready` 0..1 drives the ring from props. With `live` the ring follows the store's dash cooldown
 * directly (transient binding: the fill and aria-label update without re-rendering; the component
 * re-renders only when the dash becomes ready / starts recharging).
 */
export default function DashRing({ ready = 1, live = false, size = 48, stroke = 4, children }: { ready?: number; live?: boolean; size?: number; stroke?: number; children?: React.ReactNode }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const liveFull = useGameStore((s) => s.dashCooldownPct <= 0);
  const root = useRef<HTMLDivElement>(null);
  const ring = useRef<SVGCircleElement>(null);
  useStoreBinding(
    (s) => s.dashCooldownPct,
    (pct) => {
      if (!live) return;
      const v = Math.min(1, Math.max(0, 1 - pct));
      ring.current?.setAttribute('stroke-dashoffset', String(c * (1 - v)));
      root.current?.setAttribute('aria-label', v >= 0.999 ? 'Dash ready' : `Dash recharging ${Math.round(v * 100)} percent`);
    },
    [live, c],
  );
  const value = live ? 1 - useGameStore.getState().dashCooldownPct : ready;
  const full = live ? liveFull : value >= 0.999;
  return (
    <div ref={root} role="img" aria-label={full ? 'Dash ready' : `Dash recharging ${Math.round(value * 100)} percent`}
      style={{ position: 'relative', width: size, height: size, display: 'grid', placeItems: 'center', color: full ? UI.cool : UI.inkDim }}>
      <svg width={size} height={size} style={{ position: 'absolute', inset: 0, transform: 'rotate(-90deg)' }} aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={r} fill="rgba(10,7,4,.62)" stroke="rgba(255,255,255,.16)" strokeWidth={stroke} />
        <circle ref={ring} cx={size / 2} cy={size / 2} r={r} fill="none" stroke={full ? UI.cool : UI.ember} strokeWidth={stroke} strokeLinecap="round"
          strokeDasharray={c} strokeDashoffset={c * (1 - Math.min(1, Math.max(0, value)))}
          style={full ? { filter: 'drop-shadow(0 0 5px rgba(127,216,255,.9))' } : undefined} />
      </svg>
      {children ?? <Icon name="dash" size={Math.round(size * 0.42)} style={{ opacity: full ? 1 : 0.55 }} />}
    </div>
  );
}
