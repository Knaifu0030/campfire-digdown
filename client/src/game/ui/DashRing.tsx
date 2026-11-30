/** Circular dash-cooldown indicator: ring fills while recharging, glows when ready. Used by the HUD and the touch dash button. */
import { UI } from '../art/palette';
import Icon from './icons';

export default function DashRing({ ready, size = 48, stroke = 4, children }: { ready: number; size?: number; stroke?: number; children?: React.ReactNode }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const full = ready >= 0.999;
  return (
    <div role="img" aria-label={full ? 'Dash ready' : `Dash recharging ${Math.round(ready * 100)} percent`}
      style={{ position: 'relative', width: size, height: size, display: 'grid', placeItems: 'center', color: full ? UI.cool : UI.inkDim }}>
      <svg width={size} height={size} style={{ position: 'absolute', inset: 0, transform: 'rotate(-90deg)' }} aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={r} fill="rgba(10,7,4,.62)" stroke="rgba(255,255,255,.16)" strokeWidth={stroke} />
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={full ? UI.cool : UI.ember} strokeWidth={stroke} strokeLinecap="round"
          strokeDasharray={c} strokeDashoffset={c * (1 - Math.min(1, Math.max(0, ready)))}
          style={full ? { filter: 'drop-shadow(0 0 5px rgba(127,216,255,.9))' } : undefined} />
      </svg>
      {children ?? <Icon name="dash" size={Math.round(size * 0.42)} style={{ opacity: full ? 1 : 0.55 }} />}
    </div>
  );
}
