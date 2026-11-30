import { useState, useEffect, useRef, useCallback } from 'react';
import { useGameStore } from './useGameStore';
import { startRun } from './session';
import { startMusic, toggleMuted, useAudioSettings } from './audio';
import { dailyDateKey, type RunMode } from './meta';
import { UI } from './art/palette';
import Icon from './ui/icons';
import { Button, Panel, UIStyles, DISPLAY, fmt } from './ui/kit';
import { useFocusNav } from './ui/useFocusNav';
import UpgradesScreen from './ui/UpgradesScreen';
import MissionsScreen, { MissionsCompact } from './ui/MissionsPanel';
import SkinsScreen from './ui/SkinsScreen';

type View = 'hub' | 'upgrades' | 'missions' | 'skins';

export default function MenuScreen() {
  const [view, setView] = useState<View>('hub');
  const [lastView, setLastView] = useState<View>('hub');
  const [visible, setVisible] = useState(false);
  const menuTransition = useGameStore((s) => s.menuTransition);
  const setMenuTransition = useGameStore((s) => s.setMenuTransition);
  const refreshMeta = useGameStore((s) => s.refreshMeta);
  const startedRef = useRef(false);

  useEffect(() => {
    refreshMeta();
    const t = setTimeout(() => setVisible(true), 100);
    return () => clearTimeout(t);
  }, [refreshMeta]);

  const handleStart = useCallback((mode: RunMode) => {
    if (startedRef.current) return;
    startedRef.current = true;
    startRun({ mode });
    startMusic();
    setMenuTransition(1);
  }, [setMenuTransition]);

  const go = (v: View) => { setLastView(v); setView(v); };
  const back = useCallback(() => setView('hub'), []);
  const fade = menuTransition > 0 ? 0 : 1;

  return (
    <div style={{ position: 'absolute', inset: 0, zIndex: 100, opacity: visible ? fade : 0, transition: 'opacity 0.5s ease', pointerEvents: 'none' }}>
      <UIStyles />
      <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', background: 'linear-gradient(180deg, rgba(10,8,6,0.75) 0%, rgba(10,8,6,0.25) 38%, rgba(10,8,6,0.45) 70%, rgba(10,8,6,0.85) 100%)' }} />
      {view === 'hub' && <Hub onStart={handleStart} onGo={go} focusId={lastView} locked={menuTransition > 0} />}
      {view === 'upgrades' && <UpgradesScreen onBack={back} />}
      {view === 'missions' && <MissionsScreen onBack={back} />}
      {view === 'skins' && <SkinsScreen onBack={back} />}
    </div>
  );
}

function Hub({ onStart, onGo, focusId, locked }: { onStart: (m: RunMode) => void; onGo: (v: View) => void; focusId: View; locked: boolean }) {
  const root = useRef<HTMLDivElement>(null);
  const meta = useGameStore((s) => s.meta);
  const muted = useAudioSettings((s) => s.muted);
  useFocusNav({ root, enabled: !locked, defaultSelector: focusId === 'hub' ? '[data-nav-id="play"]' : `[data-nav-id="${focusId}"]` });
  const today = dailyDateKey(new Date());
  const d = meta.daily.date === today ? meta.daily : { attempts: 0, bestScore: 0, bestDepth: 0 };

  return (
    <div ref={root} className="dd-root" style={{ pointerEvents: locked ? 'none' : 'auto', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
      <div style={{ position: 'absolute', top: 12, right: 12, zIndex: 3 }}>
        <Button small variant="ghost" onClick={toggleMuted} navId="mute" aria-label={muted ? 'Unmute sound' : 'Mute sound'} aria-pressed={muted} style={{ minWidth: 44, padding: '8px 12px' }}>
          <Icon name={muted ? 'soundOff' : 'sound'} size={22} />
        </Button>
      </div>

      <div style={{ textAlign: 'center', paddingTop: 'clamp(14px, 4vh, 44px)', flex: 'none', padding: '0 16px' }}>
        <div className="dd-label" style={{ color: 'rgba(255,180,80,.75)', letterSpacing: '.45em', marginTop: 'clamp(8px,3vh,32px)', textShadow: '0 0 20px rgba(255,150,50,.4)' }}>Beneath the Surface</div>
        <h1 className="dd-display" style={{ fontSize: 'clamp(46px, 11vw, 84px)', margin: '6px 0 0', lineHeight: 1, letterSpacing: '.08em', textShadow: '0 0 60px rgba(255,170,80,.45), 0 4px 20px rgba(0,0,0,.8)' }}>DIG DOWN</h1>
        <div style={{ display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap', marginTop: 14 }}>
          <span className="dd-chip dd-chip--gem" data-testid="gem-bank" aria-label={`Gem bank ${meta.gems}`}><Icon name="gem" size={20} />{fmt(meta.gems)}</span>
          <span className="dd-chip" style={{ fontSize: 17 }} title="Best score"><Icon name="trophy" size={18} style={{ color: UI.gold }} />{fmt(meta.bestScore)}</span>
          <span className="dd-chip" style={{ fontSize: 17 }} title="Best depth"><Icon name="depth" size={18} style={{ color: UI.cool }} />{fmt(meta.bestDepth)}m</span>
        </div>
      </div>

      <div className="dd-scroll" style={{ flex: 1, minHeight: 0, width: '100%', display: 'flex', justifyContent: 'center', padding: '16px 16px 28px' }}>
        <div style={{ width: '100%', maxWidth: 860, margin: 'auto 0', display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'stretch', justifyContent: 'center' }}>
          <div style={{ flex: '1 1 320px', maxWidth: 420, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <Button variant="primary" block navId="play" isDefault onClick={() => onStart('normal')}><Icon name="play" size={24} /> Play</Button>
            <Button block navId="daily" onClick={() => onStart('daily')} style={{ flexDirection: 'column', gap: 2, padding: '10px 16px' }}>
              <span style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}><Icon name="calendar" size={20} style={{ color: UI.cool }} /> Daily Challenge</span>
              <span style={{ fontFamily: "'Inter',sans-serif", fontSize: 12, letterSpacing: '.04em', textTransform: 'none', color: UI.inkDim }}>
                {today} · {d.attempts === 0 ? 'Not played yet' : `${d.attempts} attempt${d.attempts === 1 ? '' : 's'} · best ${fmt(d.bestScore)}`}
              </span>
            </Button>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10 }}>
              <Button small block navId="upgrades" onClick={() => onGo('upgrades')} style={{ flexDirection: 'column', gap: 2, padding: '8px 4px', fontSize: 15 }}><Icon name="upgrades" size={22} />Upgrades</Button>
              <Button small block navId="missions" onClick={() => onGo('missions')} style={{ flexDirection: 'column', gap: 2, padding: '8px 4px', fontSize: 15 }}><Icon name="missions" size={22} />Missions</Button>
              <Button small block navId="skins" onClick={() => onGo('skins')} style={{ flexDirection: 'column', gap: 2, padding: '8px 4px', fontSize: 15 }}><Icon name="skins" size={22} />Skins</Button>
            </div>
          </div>
          <Panel style={{ flex: '1 1 300px', maxWidth: 420, padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className="dd-label" style={{ display: 'flex', alignItems: 'center', gap: 6 }}><Icon name="target" size={14} style={{ color: UI.ember }} /> Active missions</div>
            <MissionsCompact missions={meta.missions} />
          </Panel>
        </div>
      </div>
      <div className="dd-dim" style={{ fontSize: 11, letterSpacing: '.12em', padding: '0 12px 10px', textAlign: 'center', fontFamily: DISPLAY, opacity: .75 }}>
        ARROWS / WASD MOVE FOCUS · ENTER SELECT · ESC BACK
      </div>
    </div>
  );
}
