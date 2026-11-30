/** Settings: audio, graphics, motion, touch, key rebinding, reset progress, credits. Used by the menu hub and the pause menu. */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useAudioSettings, setMusicVolume, setSfxVolume, toggleMuted } from '../audio';
import { useControlsStore, getKeyLabel } from '../useControlsStore';
import { useGameStore } from '../useGameStore';
import { defaultSave, writeSave } from '../save';
import { UI } from '../art/palette';
import Icon, { type IconName } from './icons';
import { Button, Num, Panel, Row, ScreenFrame, Segmented, Slider, Toggle } from './kit';
import { useSettings } from './settingsStore';
import { announce } from './announce';
import { useFocusNav } from './useFocusNav';
import NameDialog from './NameDialog';
import { isNetEnabled, useNetStore } from '../net';

function Section({ title, icon, children }: { title: string; icon: IconName; children: ReactNode }) {
  return (
    <Panel clear style={{ padding: '12px 16px 8px' }}>
      <div className="dd-label" style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '2px 0 4px' }}>
        <Icon name={icon} size={15} style={{ color: UI.ember }} />{title}
      </div>
      {children}
    </Panel>
  );
}

export default function SettingsScreen({ onBack, inGame }: { onBack: () => void; inGame?: boolean }) {
  const root = useRef<HTMLDivElement>(null);
  const capturing = useRef(false);
  const rebindingAction = useControlsStore((s) => s.rebindingAction);
  capturing.current = rebindingAction !== null;
  const [nameOpen, setNameOpen] = useState(false);
  const playerName = useNetStore((s) => s.playerName);
  useFocusNav({ root, onBack, enabled: !nameOpen, isCapturing: () => capturing.current });
  const closeName = () => {
    setNameOpen(false);
    // useFocusNav re-focuses its default item when it re-enables: put focus back on the button that opened the dialog.
    setTimeout(() => root.current?.querySelector<HTMLElement>('[data-nav-id="name-edit"]')?.focus({ preventScroll: true }), 30);
  };

  const muted = useAudioSettings((s) => s.muted);
  const music = useAudioSettings((s) => s.musicVolume);
  const sfx = useAudioSettings((s) => s.sfxVolume);
  const st = useSettings();
  const bindings = useControlsStore((s) => s.bindings);
  const notice = useControlsStore((s) => s.notice);
  const setRebinding = useControlsStore((s) => s.setRebinding);
  const updateBinding = useControlsStore((s) => s.updateBinding);
  const resetDefaults = useControlsStore((s) => s.resetDefaults);
  const [qualityChanged, setQualityChanged] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [didReset, setDidReset] = useState(false);

  // Key capture: the next key press becomes the binding; Esc cancels.
  useEffect(() => {
    if (!rebindingAction) return;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.repeat) return;
      if (e.code === 'Escape') { setRebinding(null); return; }
      updateBinding(rebindingAction, e.code);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [rebindingAction, setRebinding, updateBinding]);

  // Leaving the screen mid-capture must not leave the store waiting.
  useEffect(() => () => setRebinding(null), [setRebinding]);

  // Keep keyboard focus on a live control when the reset confirm opens/closes.
  const firstRender = useRef(true);
  useEffect(() => {
    if (firstRender.current) { firstRender.current = false; return; }
    const sel = confirmReset ? '[data-nav-id="reset-cancel"]' : '[data-nav-id="reset"]';
    root.current?.querySelector<HTMLElement>(sel)?.focus({ preventScroll: false });
  }, [confirmReset]);

  const doReset = () => {
    writeSave(defaultSave());
    useGameStore.getState().refreshMeta();
    announce('Progress erased.');
    setConfirmReset(false);
    setDidReset(true);
  };

  return (
    <div ref={root} className="dd-root" style={{ pointerEvents: 'auto', zIndex: 5 }}>
      <ScreenFrame title="Settings" icon="settings" onBack={onBack}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14, maxWidth: 720, margin: '0 auto' }}>
          <Section title="Audio" icon="music">
            <Row stack label="Music volume"><Slider label="Music volume" value={music} onChange={setMusicVolume} /></Row>
            <Row stack label="Effects volume"><Slider label="Effects volume" value={sfx} onChange={setSfxVolume} /></Row>
            <Row label="Mute all" hint="Shortcut: M"><Toggle label="Mute all audio" value={muted} onChange={() => toggleMuted()} /></Row>
          </Section>

          <Section title="Display" icon="settings">
            <Row stack label="Graphics quality" hint={qualityChanged ? 'Saved. Some effects apply fully on the next run or after a reload.' : 'Auto adjusts detail to keep the game smooth. Low always uses the lightest settings.'}>
              <Segmented label="Graphics quality" value={st.quality} onChange={(v) => { st.set({ quality: v }); setQualityChanged(true); }}
                options={[{ value: 'high', label: 'Auto' }, { value: 'low', label: 'Low' }]} />
            </Row>
            {qualityChanged && !inGame && (
              <div style={{ padding: '0 4px 8px', display: 'flex', justifyContent: 'flex-end' }}>
                <Button small onClick={() => window.location.reload()}><Icon name="refresh" size={18} />Reload now</Button>
              </div>
            )}
            <Row label="Reduced motion" hint="Calmer menus, no pulsing, shake off.">
              <Toggle label="Reduced motion" value={st.reducedMotion} onChange={(v) => st.set({ reducedMotion: v })} />
            </Row>
            <Row stack label="Screen shake" hint={st.reducedMotion ? 'Off while reduced motion is on.' : undefined}>
              <Slider label="Screen shake" value={st.screenShake} onChange={(v) => st.set({ screenShake: v })} />
            </Row>
          </Section>

          <Section title="Touch" icon="touch">
            <Row stack label="Touch controls" hint="Auto shows them only on touch devices.">
              <Segmented label="Show touch controls" value={st.showTouchControls} onChange={(v) => st.set({ showTouchControls: v })}
                options={[{ value: 'auto', label: 'Auto' }, { value: 'on', label: 'On' }, { value: 'off', label: 'Off' }]} />
            </Row>
            <Row stack label="Control scheme" hint={st.controlScheme === 'swipe' ? 'Swipe left or right to change lane. Tap or swipe down to dash.' : 'Tap the left or right side to change lane. Dash button at the bottom.'}>
              <Segmented label="Touch control scheme" value={st.controlScheme} onChange={(v) => st.set({ controlScheme: v })}
                options={[{ value: 'buttons', label: 'Buttons', icon: 'touch' }, { value: 'swipe', label: 'Swipe', icon: 'swipe' }]} />
            </Row>
            <Row stack label="Control size">
              <Segmented label="Touch control size" value={st.controlSize} onChange={(v) => st.set({ controlSize: v })}
                options={[{ value: 's', label: 'S' }, { value: 'm', label: 'M' }, { value: 'l', label: 'L' }]} />
            </Row>
            <Row stack label="Dash button position" hint="Buttons scheme only.">
              <Segmented label="Dash button position" value={st.dashPosition} onChange={(v) => st.set({ dashPosition: v })}
                options={[{ value: 'left', label: 'Left' }, { value: 'center', label: 'Centre' }, { value: 'right', label: 'Right' }]} />
            </Row>
            <Row label="Left-handed layout" hint="Mirrors the dash button to the other side.">
              <Toggle label="Left-handed layout" value={st.leftHanded} onChange={(v) => st.set({ leftHanded: v })} />
            </Row>
            <Row stack label="Control opacity">
              <Slider label="Touch control opacity" value={(st.touchOpacity - 0.3) / 0.7} onChange={(v) => st.set({ touchOpacity: 0.3 + v * 0.7 })}
                format={() => `${Math.round(st.touchOpacity * 100)}%`} />
            </Row>
            <Row label="Vibration" hint="A short tick on lane change, stronger on dash (where supported).">
              <Toggle label="Vibration feedback" value={st.haptics} onChange={(v) => st.set({ haptics: v })} />
            </Row>
          </Section>

          <Section title="Accessibility" icon="sparkle">
            <Row label="Colour-blind friendly HUD" hint="Always shows labels and adds patterns to powerups, heat and warnings.">
              <Toggle label="Colour-blind friendly HUD" value={st.colorblind} onChange={(v) => st.set({ colorblind: v })} />
            </Row>
            <Row label="Reduce flashing" hint="Removes screen flashes and blinking alerts.">
              <Toggle label="Reduce flashing effects" value={st.reduceFlashes} onChange={(v) => st.set({ reduceFlashes: v })} />
            </Row>
            <Row label="Slower game assist (80%)" hint="Saved as an assist option; applied once game-speed support is enabled.">
              <Toggle label="Slower game assist" value={st.assistSlowMode} onChange={(v) => st.set({ assistSlowMode: v })} />
            </Row>
          </Section>

          {isNetEnabled() && (
            <Section title="Leaderboards" icon="trophy">
              <Row label="Player name" hint={playerName ? <>Shown as <b style={{ color: UI.ink }}>{playerName}</b></> : 'Not set yet. You can add one after a run.'}>
                <Button small navId="name-edit" onClick={() => setNameOpen(true)}><Icon name="skins" size={18} />{playerName ? 'Change' : 'Set name'}</Button>
              </Row>
            </Section>
          )}

          <Section title="Keyboard" icon="keyboard">
            {bindings.map((b) => {
              const waiting = rebindingAction === b.action;
              return (
                <Row key={b.action} label={b.label}>
                  <Button small className={`dd-key ${waiting ? 'dd-key--wait' : ''}`} onClick={() => setRebinding(waiting ? null : b.action)}
                    aria-label={waiting ? `Press a key for ${b.label}, Escape to cancel` : `${b.label}: ${b.keys.map(getKeyLabel).join(' or ')}. Activate to rebind`}>
                    {waiting ? <span>Press a key</span> : <span>{b.keys.map(getKeyLabel).join(' / ')}</span>}
                  </Button>
                </Row>
              );
            })}
            <div role="status" aria-live="polite" className="dd-dim" style={{ fontSize: '0.8125rem', minHeight: 20, padding: '2px 4px 6px', color: notice ? UI.gold : undefined }}>
              {rebindingAction ? 'Press the new key now. Esc cancels.' : notice ?? 'Select a key, then press the one you want.'}
            </div>
            <div style={{ padding: '0 4px 10px' }}>
              <Button small onClick={resetDefaults}><Icon name="refresh" size={18} />Reset keys to defaults</Button>
            </div>
          </Section>

          <Section title="Progress" icon="trash">
            {inGame ? (
              <div className="dd-dim" style={{ fontSize: '0.8438rem', padding: '8px 4px 12px' }}>Progress can be reset from the main menu settings.</div>
            ) : confirmReset ? (
              <div role="alertdialog" aria-label="Confirm reset" style={{ padding: '8px 4px 12px', display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ fontSize: '0.9062rem', lineHeight: 1.4, color: '#ffb3a3', display: 'flex', gap: 8 }}>
                  <Icon name="warning" size={20} style={{ marginTop: 1 }} />
                  <span>This erases your gems, upgrades, skins, missions and records. It cannot be undone.</span>
                </div>
                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                  <Button variant="danger" small onClick={doReset} navId="reset-confirm"><Icon name="trash" size={18} />Yes, erase everything</Button>
                  <Button small sfx="back" onClick={() => setConfirmReset(false)} navId="reset-cancel" isDefault>Keep my progress</Button>
                </div>
              </div>
            ) : (
              <Row label="Reset progress" hint={didReset ? 'Progress erased.' : 'Erase all saved progress and start over.'}>
                <Button small variant="danger" onClick={() => setConfirmReset(true)} navId="reset"><Icon name="trash" size={18} />Reset</Button>
              </Row>
            )}
          </Section>

          <div className="dd-dim" style={{ textAlign: 'center', fontSize: '0.7812rem', lineHeight: 1.6, padding: '4px 8px 12px' }}>
            <span className="dd-display" style={{ fontSize: '1.125rem', color: UI.ink }}>DIG DOWN</span> <Num style={{ fontWeight: 500 }}>v1</Num>
            <br />Built with React, three.js and zustand. Every sound and tune is synthesised in code.
          </div>
        </div>
      </ScreenFrame>
      {nameOpen && <NameDialog onClose={closeName} title="Your name" blurb="Shown next to your score on the leaderboards." />}
    </div>
  );
}
