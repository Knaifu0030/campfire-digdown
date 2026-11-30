import { useEffect, useRef, useState } from 'react';
import { useGameStore } from '../useGameStore';
import { UPGRADES, UPGRADE_IDS, type UpgradeId } from '../meta';
import { UI } from '../art/palette';
import Icon, { type IconName } from './icons';
import { Button, GemAmount, Num, Panel, Pips, ScreenFrame, fmt } from './kit';
import { useFocusNav } from './useFocusNav';
import { announce } from './announce';

const ICONS: Record<UpgradeId, IconName> = {
  magnetDuration: 'magnet', shieldDuration: 'shield', drillDuration: 'drill', dashCooldown: 'bolt',
  comboWindow: 'flame', gemValue: 'gem', luckyDig: 'clover', headStart: 'boot', revive: 'heart',
};

export default function UpgradesScreen({ onBack }: { onBack: () => void }) {
  const root = useRef<HTMLDivElement>(null);
  useFocusNav({ root, onBack });
  const meta = useGameStore((s) => s.meta);
  const buyUpgrade = useGameStore((s) => s.buyUpgrade);
  const [float, setFloat] = useState<{ key: number; amount: number } | null>(null);
  const [boughtId, setBoughtId] = useState<{ id: UpgradeId; n: number } | null>(null);

  useEffect(() => {
    if (!float) return;
    const t = setTimeout(() => setFloat(null), 1200);
    return () => clearTimeout(t);
  }, [float]);

  const buy = (id: UpgradeId, cost: number): boolean => {
    const r = buyUpgrade(id);
    if (r.ok) {
      setFloat({ key: Date.now(), amount: cost });
      setBoughtId({ id, n: Date.now() });
    }
    announce(r.ok ? `Bought ${UPGRADES[id].name} for ${cost} gems.` : `Cannot buy ${UPGRADES[id].name}: not enough gems.`, !r.ok);
    return r.ok;
  };

  return (
    <div ref={root} className="dd-root" style={{ pointerEvents: 'auto' }}>
      <ScreenFrame title="Upgrades" icon="upgrades" onBack={onBack} bank={meta.gems} float={float}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 310px), 1fr))', gap: 14 }}>
          {UPGRADE_IDS.map((id, i) => {
            const d = UPGRADES[id];
            const level = meta.upgrades[id] ?? 0;
            const cost = d.cost(level);
            const maxed = cost === null;
            const can = !maxed && meta.gems >= cost;
            const missing = !maxed && !can ? cost - meta.gems : 0;
            const just = boughtId?.id === id ? boughtId.n : 0;
            return (
              <Panel key={id} affordable={can} className="dd-in" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10, animationDelay: `${i * 30}ms`, position: 'relative', overflow: 'hidden' }}>
                {just > 0 && <div key={just} className="dd-flash dd-bought" style={{ position: 'absolute', inset: 0, borderRadius: 16, pointerEvents: 'none' }} />}
                <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
                  <div style={{ width: 46, height: 46, borderRadius: 12, display: 'grid', placeItems: 'center', background: 'rgba(255,138,60,.14)', border: '1px solid rgba(255,138,60,.35)', color: UI.ember, flex: 'none' }}>
                    <Icon name={ICONS[id]} size={26} />
                  </div>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div className="dd-display" style={{ fontSize: '1.5rem', lineHeight: 1.1 }}>{d.name}</div>
                    <div style={{ marginTop: 6 }}>
                      <span key={`${id}-${level}`} className={just ? 'dd-pop' : ''} style={{ display: 'inline-block' }}><Pips level={level} max={d.maxLevel} /></span>
                    </div>
                  </div>
                </div>
                <div style={{ fontSize: '0.8438rem', lineHeight: 1.4, color: UI.inkDim }}>{d.description}</div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '1rem', flexWrap: 'wrap' }}>
                  <Num>{d.formatEffect(level)}</Num>
                  {maxed ? (
                    <span style={{ color: UI.good, fontSize: '0.875rem', letterSpacing: '.14em' }} className="dd-label">MAX</span>
                  ) : (
                    <>
                      <span className="dd-dim">→</span>
                      <Num style={{ color: UI.gold }}>{d.formatEffect(level + 1)}</Num>
                    </>
                  )}
                </div>
                <Button
                  block variant={can ? 'gold' : 'default'} disabled={!can}
                  sfx="buy" onClick={() => cost !== null ? buy(id, cost) : false}
                  navId={`buy-${id}`} isDefault={i === 0}
                  title={maxed ? 'Fully upgraded' : missing ? `Need ${fmt(missing)} more gems` : undefined}
                  aria-label={maxed ? `${d.name} maxed` : `Buy ${d.name} level ${level + 1} for ${cost} gems`}
                >
                  {maxed ? (<><Icon name="check" size={20} /> Maxed</>) : can ? (<>Buy <GemAmount value={cost} /></>) : (<><GemAmount value={cost} /> <span style={{ fontSize: '0.875rem' }}>· need <Num>{fmt(missing)}</Num> more</span></>)}
                </Button>
              </Panel>
            );
          })}
        </div>
      </ScreenFrame>
    </div>
  );
}
