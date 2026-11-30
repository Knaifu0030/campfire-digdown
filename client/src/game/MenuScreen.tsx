import { useState, useEffect, useRef, useCallback } from 'react';
import { useGameStore } from './useGameStore';
import { startRun } from './session';
import { startMusic, toggleMuted, useAudioSettings } from './audio';
import { enterImmersive } from './ui/native';
import { dailyDateKey, describeMission, missionProgress, type RunMode } from './meta';
import { UI } from './art/palette';
import Logo from './art/logo';
import Icon, { type IconName } from './ui/icons';
import { Button, IconButton, Num, UIStyles, fmt } from './ui/kit';
import { useFocusNav } from './ui/useFocusNav';
import UpgradesScreen from './ui/UpgradesScreen';
import MissionsScreen from './ui/MissionsPanel';
import SkinsScreen from './ui/SkinsScreen';
import SettingsScreen from './ui/SettingsScreen';
import LeaderboardScreen from './ui/LeaderboardScreen';
import MissionsSheet from './ui/MissionsSheet';
import UpdateToast, { useUpdateAvailable } from './ui/UpdateToast';

type View = 'hub' | 'upgrades' | 'missions' | 'skins' | 'settings' | 'leaderboard';

const HUB_CSS = `
.hub-mid{flex:1;min-height:0;width:100%;display:flex;overflow-y:auto;overflow-x:hidden;padding:.5rem .75rem 4.25rem;overscroll-behavior:contain}
.hub-col{margin:auto;width:min(92vw,340px);display:flex;flex-direction:column;gap:10px;padding:14px;border-radius:20px;background:rgba(14,9,5,.5);border:1px solid rgba(255,214,150,.18);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);box-shadow:0 8px 40px rgba(0,0,0,.4)}
.hub-icons{display:grid;grid-template-columns:repeat(auto-fit,minmax(3.25rem,1fr));gap:.4rem}
.hub-icons .dd-btn{flex-direction:column;gap:2px;padding:.375rem .125rem;min-height:3.5rem;font-size:0.75rem;letter-spacing:.06em}
.hub-hint{display:none}
@media (hover:hover) and (pointer:fine){.hub-hint{display:block}}
@media (max-height:560px){.hub-col{gap:8px;padding:10px}.hub-col .dd-btn--primary{min-height:52px;font-size:1.5rem}}
`;

export default function MenuScreen() {
  const [view, setView] = useState<View>('hub');
  const [lastView, setLastView] = useState<View>('hub');
  const [visible, setVisible] = useState(false);
  const menuTransition = useGameStore((s) => s.menuTransition);
  const setMenuTransition = useGameStore((s) => s.setMenuTransition);
  const refreshMeta = useGameStore((s) => s.refreshMeta);
  const startedRef = useRef(false);
  const applyUpdate = useUpdateAvailable();

  useEffect(() => {
    refreshMeta();
    const t = setTimeout(() => setVisible(true), 100);
    return () => clearTimeout(t);
  }, [refreshMeta]);

  const handleStart = useCallback((mode: RunMode) => {
    if (startedRef.current) return;
    startedRef.current = true;
    enterImmersive();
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
      <style>{HUB_CSS}</style>
      <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', background: 'linear-gradient(180deg, rgba(10,8,6,0.72) 0%, rgba(10,8,6,0.12) 34%, rgba(10,8,6,0.1) 66%, rgba(10,8,6,0.7) 100%)' }} />
      {view === 'hub' && <Hub onStart={handleStart} onGo={go} focusId={lastView} locked={menuTransition > 0} applyUpdate={applyUpdate} />}
      {view === 'upgrades' && <UpgradesScreen onBack={back} />}
      {view === 'missions' && <MissionsScreen onBack={back} />}
      {view === 'skins' && <SkinsScreen onBack={back} />}
      {view === 'settings' && <SettingsScreen onBack={back} />}
      {view === 'leaderboard' && <LeaderboardScreen onBack={back} />}
    </div>
  );
}

const ICON_ROW: { id: Exclude<View, 'hub'>; icon: IconName; label: string }[] = [
  { id: 'upgrades', icon: 'upgrades', label: 'Upgrades' },
  { id: 'missions', icon: 'missions', label: 'Missions' },
  { id: 'skins', icon: 'skins', label: 'Skins' },
  { id: 'leaderboard', icon: 'trophy', label: 'Ranks' },
  { id: 'settings', icon: 'settings', label: 'Settings' },
];

function Hub({ onStart, onGo, focusId, locked, applyUpdate }: { onStart: (m: RunMode) => void; onGo: (v: View) => void; focusId: View; locked: boolean; applyUpdate: (() => void) | null }) {
  const root = useRef<HTMLDivElement>(null);
  const meta = useGameStore((s) => s.meta);
  const muted = useAudioSettings((s) => s.muted);
  const [sheet, setSheet] = useState(false);
  useFocusNav({ root, enabled: !locked && !sheet, defaultSelector: focusId === 'hub' ? '[data-nav-id="play"]' : `[data-nav-id="${focusId}"]` });
  const today = dailyDateKey(new Date());
  const d = meta.daily.date === today ? meta.daily : { attempts: 0, bestScore: 0, bestDepth: 0 };

  return (
    <main ref={root} className="dd-root" aria-label="Main menu" style={{ pointerEvents: locked ? 'none' : 'auto', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
      <h1 className="dd-sr">Dig Down</h1>
      <div style={{ position: 'absolute', top: 'max(10px, env(safe-area-inset-top))', left: 'max(12px, env(safe-area-inset-left))', zIndex: 3 }}>
        <span className="dd-chip dd-chip--gem" data-testid="gem-bank" aria-label={`Gem bank ${meta.gems}`} style={{ fontSize: 'min(1.1875rem, 24px)' }}><Icon name="gem" size={20} /><Num>{fmt(meta.gems)}</Num></span>
      </div>
      <div style={{ position: 'absolute', top: 'max(10px, env(safe-area-inset-top))', right: 'max(12px, env(safe-area-inset-right))', zIndex: 3 }}>
        <IconButton small variant="ghost" icon={muted ? 'soundOff' : 'sound'} label={muted ? 'Unmute sound' : 'Mute sound'} aria-pressed={muted} onClick={toggleMuted} navId="mute" sfx="none" />
      </div>

      <div style={{ flex: 'none', textAlign: 'center', padding: 'max(10px, env(safe-area-inset-top)) 16px 0', marginTop: 'clamp(6px, 2.5vh, 26px)' }}>
        <Logo width="min(84vw, clamp(260px, 38vh, 440px))" title="Dig Down" style={{ display: 'block', margin: '0 auto', filter: 'drop-shadow(0 6px 24px rgba(0,0,0,.7))' }} />
        <div className="dd-ts" style={{ display: 'flex', gap: 14, justifyContent: 'center', alignItems: 'center', marginTop: 2, fontSize: '0.875rem', color: UI.inkDim }}>
          <span title="Best score" aria-label={`Best score ${meta.bestScore}`} style={{ display: 'inline-flex', gap: 5, alignItems: 'center' }}><Icon name="trophy" size={16} style={{ color: UI.gold }} /><Num style={{ color: UI.ink }}>{fmt(meta.bestScore)}</Num></span>
          <span title="Best depth" aria-label={`Best depth ${meta.bestDepth} metres`} style={{ display: 'inline-flex', gap: 5, alignItems: 'center' }}><Icon name="depth" size={16} style={{ color: UI.cool }} /><Num style={{ color: UI.ink }}>{fmt(meta.bestDepth)}m</Num></span>
        </div>
      </div>

      <div className="hub-mid dd-scroll">
        <div className="hub-col">
          <Button variant="primary" block navId="play" isDefault onClick={() => onStart('normal')}><Icon name="play" size={24} /> Play</Button>
          <Button block navId="daily" onClick={() => onStart('daily')} style={{ flexDirection: 'column', gap: 2, padding: '8px 12px', minHeight: 56 }}>
            <span style={{ display: 'inline-flex', gap: 8, alignItems: 'center', fontSize: '1.1875rem' }}><Icon name="calendar" size={19} style={{ color: UI.cool }} /> Daily Challenge</span>
            <span style={{ fontFamily: "'Inter',sans-serif", fontSize: '0.75rem', letterSpacing: '.02em', textTransform: 'none', color: UI.inkDim, fontWeight: 500 }}>
              <Num style={{ fontWeight: 500, fontSize: '0.75rem' }}>{today}</Num> · {d.attempts === 0 ? 'Not played yet' : <><Num style={{ fontWeight: 600, fontSize: '0.75rem' }}>{d.attempts}</Num>{` attempt${d.attempts === 1 ? '' : 's'} · best `}<Num style={{ fontWeight: 600, fontSize: '0.75rem' }}>{fmt(d.bestScore)}</Num></>}
            </span>
          </Button>
          <div className="hub-icons">
            {ICON_ROW.map((b) => (
              <Button key={b.id} small block navId={b.id} onClick={() => onGo(b.id)} aria-label={b.label} title={b.label}>
                <Icon name={b.icon} size={22} /><span>{b.label}</span>
              </Button>
            ))}
          </div>
        </div>
      </div>

      {applyUpdate && <UpdateToast apply={applyUpdate} />}
      <MissionStrip missions={meta.missions} onOpen={() => setSheet(true)} />
      {sheet && <MissionsSheet missions={meta.missions} onClose={() => setSheet(false)} onAll={() => { setSheet(false); onGo('missions'); }} />}
      <div className="dd-label hub-hint dd-ts" style={{ position: 'absolute', bottom: 6, left: 0, right: 0, textAlign: 'center', opacity: .8, fontSize: '0.625rem', pointerEvents: 'none' }}>
        Arrows / WASD move focus · Enter select · Esc back
      </div>
    </main>
  );
}

/** Slim missions summary at the bottom edge (keeps the campfire + tool diorama unobstructed); opens the missions sheet. */
function MissionStrip({ missions, onOpen }: { missions: ReturnType<typeof useGameStore.getState>['meta']['missions']; onOpen: () => void }) {
  const next = missions.reduce((best, m) => (missionProgress(m).fraction > missionProgress(best).fraction ? m : best), missions[0]);
  if (!next) return null;
  const p = missionProgress(next);
  return (
    <div style={{ position: 'absolute', bottom: 'calc(max(8px, env(safe-area-inset-bottom)) + 14px)', left: '50%', transform: 'translateX(-50%)', width: 'min(92vw, 440px)', zIndex: 4 }}>
      <Button small block variant="ghost" navId="strip" aria-haspopup="dialog" sfx="select" onClick={onOpen}
        style={{ justifyContent: 'flex-start', gap: 8, minHeight: 44, padding: '6px 12px', textTransform: 'none', letterSpacing: 0, fontFamily: "'Inter',sans-serif", fontSize: '0.8125rem', fontWeight: 600, background: 'rgba(14,9,5,.62)' }}>
        <Icon name="target" size={16} style={{ color: UI.ember }} />
        <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textAlign: 'left' }}>{describeMission(next)}</span>
        <Num style={{ fontSize: '0.8125rem', color: UI.inkDim }}>{fmt(Math.min(p.current, p.target))}/{fmt(p.target)}</Num>
        <Icon name="chevronUp" size={18} />
      </Button>
    </div>
  );
}
