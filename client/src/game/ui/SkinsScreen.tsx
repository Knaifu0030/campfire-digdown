import { useEffect, useRef, useState } from 'react';
import { useGameStore } from '../useGameStore';
import { SKINS, TRAILS, achievementProgress, isOwned, type CosmeticDef } from '../meta';
import { loadSave } from '../save';
import { UI } from '../art/palette';
import Icon from './icons';
import { Button, GemAmount, Num, Panel, ProgressBar, ScreenFrame, fmt } from './kit';
import { useFocusNav } from './useFocusNav';
import { announce } from './announce';

export default function SkinsScreen({ onBack }: { onBack: () => void }) {
  const root = useRef<HTMLDivElement>(null);
  useFocusNav({ root, onBack });
  const meta = useGameStore((s) => s.meta);
  const buyCosmetic = useGameStore((s) => s.buyCosmetic);
  const selectSkin = useGameStore((s) => s.selectSkin);
  const selectTrail = useGameStore((s) => s.selectTrail);
  const [float, setFloat] = useState<{ key: number; amount: number } | null>(null);
  const [fresh, setFresh] = useState<string | null>(null);
  // achievementProgress/isOwned take a SaveData; `meta` changes whenever the save does, so re-read then.
  const save = loadSave();
  void meta;

  useEffect(() => {
    if (!float) return;
    const t = setTimeout(() => setFloat(null), 1200);
    return () => clearTimeout(t);
  }, [float]);

  const act = (c: CosmeticDef): boolean => {
    if (!isOwned(save, c.id)) {
      const r = buyCosmetic(c.id);
      if (r.ok && c.unlock.kind === 'price') { setFloat({ key: Date.now(), amount: c.unlock.gems }); setFresh(c.id); }
      announce(r.ok ? `Bought ${c.name}.` : `Cannot buy ${c.name}.`, !r.ok);
      return r.ok;
    }
    const r = c.kind === 'skin' ? selectSkin(c.id) : selectTrail(c.id);
    if (r.ok) announce(`${c.name} equipped.`);
    return r.ok;
  };

  const card = (c: CosmeticDef, first: boolean) => {
    const owned = isOwned(save, c.id);
    const selected = c.kind === 'skin' ? meta.selectedSkin === c.id : meta.selectedTrail === c.id;
    const u = c.unlock;
    const prog = u.kind === 'achievement' ? achievementProgress(save, u) : null;
    const price = u.kind === 'price' ? u.gems : 0;
    const canBuy = !owned && u.kind === 'price' && meta.gems >= price;
    let label: React.ReactNode;
    let disabled = false;
    let variant: 'default' | 'gold' | 'primary' = 'default';
    if (selected) { label = <><Icon name="check" size={20} /> Equipped</>; disabled = true; }
    else if (owned) { label = 'Equip'; variant = 'gold'; }
    else if (u.kind === 'price') { label = canBuy ? <>Buy <GemAmount value={price} /></> : <><GemAmount value={price} /> <span style={{ fontSize: '0.875rem' }}>· need <Num>{fmt(price - meta.gems)}</Num> more</span></>; disabled = !canBuy; variant = canBuy ? 'gold' : 'default'; }
    else { label = <><Icon name="lock" size={18} /> Locked</>; disabled = true; }
    return (
      <Panel key={c.id} affordable={canBuy} className="dd-in" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10, borderColor: selected ? UI.good : undefined, position: 'relative', overflow: 'hidden' }}>
        {fresh === c.id && <div className="dd-flash dd-bought" style={{ position: 'absolute', inset: 0, borderRadius: 16, pointerEvents: 'none' }} />}
        <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
          <div style={{ width: 52, height: 52, borderRadius: c.kind === 'skin' ? 14 : 26, flex: 'none', background: `radial-gradient(circle at 35% 30%, ${c.color}, ${c.color}88 70%)`, boxShadow: `0 0 18px ${c.color}66, inset 0 -6px 10px rgba(0,0,0,.3)`, border: '2px solid rgba(255,255,255,.35)', opacity: owned ? 1 : .55, display: 'grid', placeItems: 'center', color: 'rgba(0,0,0,.6)' }}>
            {!owned && <Icon name="lock" size={22} />}
          </div>
          <div style={{ minWidth: 0 }}>
            <div className="dd-display" style={{ fontSize: '1.375rem', lineHeight: 1.1 }}>{c.name}</div>
            <div className="dd-dim" style={{ fontSize: '0.7812rem', marginTop: 3 }}>
              {u.kind === 'default' ? 'Default' : u.kind === 'price' ? (owned ? 'Owned' : 'Shop item') : owned ? 'Unlocked' : u.label}
            </div>
          </div>
        </div>
        {prog && !owned && (
          <div>
            <ProgressBar fraction={prog.current / prog.target} />
            <Num className="dd-dim" style={{ fontSize: '0.75rem', marginTop: 4, display: 'block', fontWeight: 600 }}>{fmt(Math.min(prog.current, prog.target))} / {fmt(prog.target)}</Num>
          </div>
        )}
        <Button block small variant={variant} disabled={disabled} sfx={owned ? 'select' : 'buy'} onClick={() => act(c)} navId={`${c.kind}-${c.id}`} isDefault={first}
          aria-label={`${selected ? 'Equipped' : owned ? 'Equip' : disabled ? 'Locked' : 'Buy'} ${c.name}`}
          title={disabled && !selected && !owned ? (u.kind === 'achievement' ? u.label : `Need ${fmt(price - meta.gems)} more gems`) : undefined}>
          {label}
        </Button>
      </Panel>
    );
  };

  const grid: React.CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 250px), 1fr))', gap: 12 };
  return (
    <div ref={root} className="dd-root" style={{ pointerEvents: 'auto' }}>
      <ScreenFrame title="Skins & Trails" icon="skins" onBack={onBack} bank={meta.gems} float={float}>
        <div className="dd-label" style={{ margin: '4px 0 10px', display: 'flex', gap: 6, alignItems: 'center' }}><Icon name="skins" size={14} /> Skins</div>
        <div style={grid}>{SKINS.map((c, i) => card(c, i === 0))}</div>
        <div className="dd-label" style={{ margin: '22px 0 10px', display: 'flex', gap: 6, alignItems: 'center' }}><Icon name="trail" size={14} /> Dig trails</div>
        <div style={grid}>{TRAILS.map((c) => card(c, false))}</div>
      </ScreenFrame>
    </div>
  );
}
