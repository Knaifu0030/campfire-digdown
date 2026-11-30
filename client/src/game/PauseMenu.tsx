import { useState, useRef, useCallback } from 'react';
import { useGameStore } from './useGameStore';
import { useAudioSettings, toggleMuted } from './audio';
import { resetGameState } from './session';
import { UI } from './art/palette';
import Icon from './ui/icons';
import { Button, IconButton, Num, Panel, UIStyles, fmt } from './ui/kit';
import { useFocusNav } from './ui/useFocusNav';
import SettingsScreen from './ui/SettingsScreen';

/** Pause overlay in the shared kit: Resume / Settings / Exit, with a mute shortcut and the run's stats. */
export default function PauseMenu() {
  const [view, setView] = useState<'main' | 'settings'>('main');
  const [visitedSettings, setVisited] = useState(false);
  const setPaused = useGameStore((s) => s.setPaused);
  const restart = useGameStore((s) => s.restart);
  const score = useGameStore((s) => s.score);
  const depth = useGameStore((s) => s.depth);
  const muted = useAudioSettings((s) => s.muted);
  const root = useRef<HTMLDivElement>(null);

  const resume = useCallback(() => setPaused(false), [setPaused]);
  const exit = () => {
    resetGameState();
    restart();
  };

  useFocusNav({ root, enabled: view === 'main', onBack: resume, defaultSelector: visitedSettings ? '[data-nav-id="settings"]' : '[data-nav-id="resume"]' });

  return (
    <div style={{ position: 'absolute', inset: 0, zIndex: 200 }}>
      <UIStyles />
      <div ref={root} className="dd-root" style={{ background: 'rgba(8,5,3,.8)', backdropFilter: 'blur(8px)', WebkitBackdropFilter: 'blur(8px)', display: view === 'main' ? 'flex' : 'none', alignItems: 'center', justifyContent: 'center', padding: 'max(16px, env(safe-area-inset-top)) 16px', pointerEvents: 'auto' }}>
        <Panel className="dd-slide" role="dialog" aria-modal="true" aria-labelledby="pause-title" style={{ width: '100%', maxWidth: 380, padding: 22, display: 'flex', flexDirection: 'column', gap: 12, alignItems: 'stretch' }}>
          <h2 id="pause-title" className="dd-display" style={{ margin: 0, fontSize: '3rem', textAlign: 'center', lineHeight: 1 }}>Paused</h2>
          <div style={{ display: 'flex', justifyContent: 'center', gap: 22, fontSize: '0.9375rem' }} className="dd-dim">
            <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}><Icon name="star" size={16} style={{ color: UI.gold }} /><Num style={{ color: UI.ink }}>{fmt(score)}</Num></span>
            <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}><Icon name="depth" size={16} style={{ color: UI.cool }} /><Num style={{ color: UI.ink }}>{fmt(depth)}m</Num></span>
          </div>
          <Button variant="primary" block navId="resume" isDefault sfx="back" onClick={resume}><Icon name="play" size={22} /> Resume</Button>
          <div style={{ display: 'flex', gap: 10 }}>
            <Button block navId="settings" onClick={() => { setVisited(true); setView('settings'); }} style={{ flex: 1 }}><Icon name="settings" size={20} /> Settings</Button>
            <IconButton icon={muted ? 'soundOff' : 'sound'} label={muted ? 'Unmute sound' : 'Mute sound'} aria-pressed={muted} onClick={toggleMuted} navId="mute" sfx="none" variant="ghost" size={24} />
          </div>
          <Button block variant="danger" navId="exit" onClick={exit}><Icon name="menu" size={20} /> Exit to menu</Button>
          <div className="dd-label" style={{ textAlign: 'center', opacity: .85 }}>Esc / B resume</div>
        </Panel>
      </div>
      {view === 'settings' && <SettingsScreen inGame onBack={() => setView('main')} />}
    </div>
  );
}
