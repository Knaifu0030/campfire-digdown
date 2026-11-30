import { useRef } from 'react';
import { useGameStore } from '../useGameStore';
import { describeMission, missionProgress, type MissionState } from '../meta';
import { UI } from '../art/palette';
import Icon from './icons';
import { GemAmount, Num, Panel, ProgressBar, ScreenFrame, fmt } from './kit';
import { useFocusNav } from './useFocusNav';

export function MissionRow({ m, compact }: { m: MissionState; compact?: boolean }) {
  const p = missionProgress(m);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: compact ? 5 : 8 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'baseline' }}>
        <span style={{ fontSize: compact ? '0.8438rem' : '1rem', fontWeight: 600, lineHeight: 1.3 }}>{describeMission(m)}</span>
        <span style={{ fontSize: compact ? '0.8125rem' : '0.9375rem', flex: 'none' }}><GemAmount value={m.reward} size={compact ? 14 : 16} prefix="+" /></span>
      </div>
      <ProgressBar fraction={p.fraction} done={p.done} />
      <Num className="dd-dim" style={{ fontSize: '0.75rem', fontWeight: 600 }}>{fmt(Math.min(p.current, p.target))} / {fmt(p.target)}</Num>
    </div>
  );
}

/** Compact list for the hub. */
export function MissionsCompact({ missions }: { missions: MissionState[] }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {missions.map((m) => <MissionRow key={m.id} m={m} compact />)}
    </div>
  );
}

export default function MissionsScreen({ onBack }: { onBack: () => void }) {
  const root = useRef<HTMLDivElement>(null);
  useFocusNav({ root, onBack });
  const meta = useGameStore((s) => s.meta);
  return (
    <div ref={root} className="dd-root" style={{ pointerEvents: 'auto' }}>
      <ScreenFrame title="Missions" icon="missions" onBack={onBack} bank={meta.gems}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14, maxWidth: 680, margin: '0 auto' }}>
          {meta.missions.map((m, i) => (
            <Panel key={m.id} className="dd-in" style={{ padding: 18, animationDelay: `${i * 60}ms` }}>
              <div className="dd-label" style={{ marginBottom: 8, display: 'flex', alignItems: 'center', gap: 6 }}>
                <Icon name="target" size={14} style={{ color: UI.ember }} /> Mission <Num>{i + 1}</Num> · Tier <Num>{m.tier + 1}</Num>
              </div>
              <MissionRow m={m} />
            </Panel>
          ))}
          <div className="dd-dim" style={{ fontSize: '0.8125rem', textAlign: 'center', lineHeight: 1.5 }}>
            Missions are checked when a run ends. Completed missions pay gems and are replaced by a new one.
            <br />Completed so far: <Num style={{ color: UI.ink }}>{fmt(meta.missionsCompleted)}</Num>
          </div>
        </div>
      </ScreenFrame>
    </div>
  );
}
