import { useRef, useState, useEffect } from 'react';
import { useGameStore } from './useGameStore';
import { addSimEventListener } from './session';
import type { ScoreReason } from './sim/events';
import { GameEvent } from './constants';
import { useControlsStore, getKeyLabel } from './useControlsStore';
import { BIOMES, OBJECT, UI } from './art/palette';
import Icon, { type IconName } from './ui/icons';
import { IconButton, Num, UIStyles, fmt } from './ui/kit';
import DashRing from './ui/DashRing';
import { useTouchControlsActive } from './ui/useTouchMode';

/**
 * In-run HUD. Layout rule: everything lives in the two side columns (score/gems/combo/heat on the left,
 * depth/pause/powerups/status/events on the right) plus a small dash indicator at the bottom centre, so the
 * shaft's centre column (player + incoming blocks) stays clear from 360x640 to 1920x1080.
 * Numbers are <Num> (Inter, tabular); icons + text always accompany colour.
 */

const HUD_CSS = `
.hud{pointer-events:none;color:${UI.ink}}
.hud-col{position:absolute;top:max(10px,env(safe-area-inset-top));display:flex;flex-direction:column;gap:8px;max-width:112px}
.hud-left{left:max(10px,env(safe-area-inset-left));align-items:flex-start}
.hud-right{right:max(10px,env(safe-area-inset-right));align-items:flex-end}
.hud-card{background:rgba(10,7,4,.58);border:1px solid rgba(255,214,150,.22);border-radius:12px;padding:5px 10px;backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px)}
.hud-score{font-size:clamp(24px,2.4vw + 14px,46px);font-weight:800;line-height:1;color:#fff3d0}
.hud-depth{font-size:clamp(26px,2.4vw + 14px,48px);font-weight:800;line-height:1;color:#fff}
.hud-biome{font-size:0.75rem;letter-spacing:.16em;text-transform:uppercase;color:${UI.inkDim}}
.hud-biome,.hud-lab{font-family:'Pirata One','Inter',sans-serif}
.hud-lab{font-size:0.75rem;letter-spacing:.18em;text-transform:uppercase;color:${UI.inkDim};line-height:1.1}
.hud-row{display:flex;align-items:center;gap:6px}
.hud-chip{display:inline-flex;align-items:center;gap:6px;padding:3px 10px 3px 8px;min-height:28px;border-radius:999px;background:rgba(10,7,4,.62);border:1px solid rgba(255,214,150,.3);font-size:0.8125rem;font-weight:700}
.hud-chip .hud-t{display:none;font-family:'Pirata One','Inter',sans-serif;font-weight:400;letter-spacing:.1em;text-transform:uppercase}
.hud-tray{display:flex;flex-direction:column;gap:6px;align-items:flex-end}
.hud-pu{display:flex;align-items:center;gap:6px;padding:2px 8px 2px 2px;border-radius:999px;background:rgba(10,7,4,.62);border:1px solid rgba(255,214,150,.22)}
.hud-pu .hud-t{display:none;font-family:'Pirata One','Inter',sans-serif;letter-spacing:.1em;text-transform:uppercase;font-size:0.8125rem}
.hud-pu--low{animation:hud-blink .5s steps(2) infinite}
.hud-banner{max-width:136px;padding:6px 10px;border-radius:12px;background:rgba(10,7,4,.7);border:1.5px solid var(--c);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);display:flex;flex-direction:column;gap:2px}
.hud-banner--warn{background:rgba(70,10,6,.78);animation:hud-warn .6s ease-in-out infinite}
.hud-banner-t{display:flex;align-items:center;gap:6px;font-family:'Pirata One','Inter',sans-serif;letter-spacing:.08em;text-transform:uppercase;font-size:0.9375rem;line-height:1.1;color:var(--c)}
.hud-bottom{position:absolute;left:50%;bottom:max(12px,env(safe-area-inset-bottom));transform:translateX(-50%);display:flex;flex-direction:column;align-items:center;gap:2px}
.hud-pop{position:relative;width:100%;height:84px}
.hud-pop-i{position:absolute;left:0;bottom:0;white-space:nowrap;display:flex;align-items:center;gap:4px;font-size:1.125rem;font-weight:800;animation:hud-float 900ms ease-out forwards;text-shadow:0 1px 3px rgba(0,0,0,.95),0 0 10px rgba(0,0,0,.7)}
@media (min-width:480px){.hud-col{max-width:190px}.hud-banner{max-width:190px}.hud-pop-i{font-size:1.375rem}}
@media (min-width:760px){
 .hud-col{top:max(18px,env(safe-area-inset-top));gap:10px;max-width:260px}
 .hud-left{left:max(20px,env(safe-area-inset-left))}.hud-right{right:max(20px,env(safe-area-inset-right))}
 .hud-banner{max-width:260px}.hud-banner-t{font-size:1.1875rem}
 .hud-chip .hud-t,.hud-pu .hud-t{display:inline}
 .hud-card{padding:7px 14px}.hud-chip{font-size:0.9375rem}
}
@media (min-width:1500px){.hud-col{zoom:1.3}}
@keyframes hud-pop{0%{transform:scale(1.45)}100%{transform:scale(1)}}
@keyframes hud-float{0%{opacity:0;transform:translateY(8px)}15%{opacity:1}100%{opacity:0;transform:translateY(-62px)}}
@keyframes hud-blink{0%,100%{opacity:1}50%{opacity:.45}}
@keyframes hud-warn{0%,100%{filter:brightness(1)}50%{filter:brightness(1.5)}}
@keyframes hud-edge{0%,100%{opacity:.35}50%{opacity:1}}
@keyframes hud-heat{0%,100%{box-shadow:0 0 0 rgba(255,60,30,0)}50%{box-shadow:0 0 16px rgba(255,60,30,.8)}}
html[data-cb="1"] .hud-chip .hud-t,html[data-cb="1"] .hud-pu .hud-t{display:inline}
html[data-cb="1"] .hud-pu--shield{border:2px solid #4aa8ff}html[data-cb="1"] .hud-pu--magnet{border:2px dashed #c45cff}
html[data-cb="1"] .hud-pu--drill{border:2px dotted #ff9a2e}html[data-cb="1"] .hud-pu--speed{border:3px double #5cff7a}
html[data-cb="1"] .hud-bar-fill{background-image:repeating-linear-gradient(135deg,rgba(0,0,0,.35) 0 4px,transparent 4px 8px)!important}
html[data-cb="1"] .hud-banner--warn{border-style:dashed}
html[data-rf="1"] .hud *,html[data-rf="1"] .hud-edge{animation:none!important}
html[data-rf="1"] .hud-edge{display:none}
html[data-rm="1"] .hud *,html[data-rm="1"] .hud-edge{animation:none!important}
@media (prefers-reduced-motion: reduce){.hud *,.hud-edge{animation:none!important}}
`;

const EVENT_INFO: Record<Exclude<GameEvent, GameEvent.NONE>, { label: string; icon: IconName; color: string }> = {
  [GameEvent.GEM_RUSH]: { label: 'Gem rush', icon: 'gem', color: '#ffd700' },
  [GameEvent.SPEED_TUNNEL]: { label: 'Speed tunnel', icon: 'bolt', color: '#5cff7a' },
  [GameEvent.LOW_GRAVITY]: { label: 'Low gravity', icon: 'up', color: '#88bbff' },
  [GameEvent.TREASURE_POCKET]: { label: 'Treasure pocket', icon: 'chest', color: '#ffaa33' },
  [GameEvent.ROCK_RAIN]: { label: 'Rock rain', icon: 'rock', color: '#ff7a66' },
};

function biomeName(depth: number): string {
  let name = BIOMES[0].name;
  for (const b of BIOMES) if (depth >= b.startDepth) name = b.name;
  return name;
}

export default function GameHUD() {
  const depth = useGameStore((s) => s.depth);
  const gems = useGameStore((s) => s.gems);
  const score = useGameStore((s) => s.score);
  const activeEvent = useGameStore((s) => s.activeEvent);
  const pendingEvent = useGameStore((s) => s.pendingEvent);
  const touch = useTouchControlsActive();

  return (
    <div className="dd-root hud" aria-live="off">
      <UIStyles />
      <style>{HUD_CSS}</style>
      <FlashOverlay />
      <EdgeAlerts />

      <div className="hud-col hud-left">
        <div className="hud-card" aria-label={`Score ${Math.floor(score)}`}>
          <div className="hud-lab">Score</div>
          <Num className="hud-score dd-ts" style={{ display: 'block', fontWeight: 800 }}>{fmt(score)}</Num>
        </div>
        <div className="hud-chip" style={{ color: UI.gold, borderColor: 'rgba(255,210,62,.5)' }} aria-label={`Gems ${gems}`}>
          <Icon name="gem" size={16} /><Num style={{ fontSize: 16 }}>{fmt(gems)}</Num><span className="hud-t">Gems</span>
        </div>
        <Combo />
        <Heat />
        <ScorePopups />
      </div>

      <div className="hud-col hud-right">
        <div className="hud-row" style={{ alignItems: 'flex-start', gap: 8 }}>
          <div className="hud-card" style={{ textAlign: 'right' }} aria-label={`Depth ${Math.floor(depth)} metres, ${biomeName(depth)}`}>
            <div className="hud-biome dd-ts" style={{ whiteSpace: 'nowrap' }}>{biomeName(depth)}</div>
            <Num className="hud-depth dd-ts" style={{ display: 'block', fontWeight: 800 }}>{fmt(depth)}<span style={{ fontSize: '.55em', marginLeft: 2, opacity: .8 }}>m</span></Num>
          </div>
          <div style={{ pointerEvents: 'auto' }}>
            <IconButton small variant="ghost" icon="pause" label="Pause (Esc)" tabIndex={-1} onClick={() => useGameStore.getState().togglePause()} />
          </div>
        </div>
        <RunChips />
        <PowerupTray />
        <EventBanner pending={pendingEvent} active={activeEvent} />
      </div>

      {!touch && <DashIndicator />}
    </div>
  );
}

/* ------------------------------------------------------------------ */

function Combo() {
  const combo = useGameStore((s) => s.combo);
  const multiplier = useGameStore((s) => s.multiplier);
  const pct = useGameStore((s) => s.comboTimerPct);
  if (combo <= 0) return null;
  // The multiplier grows from x1 to x5: scale the text with it so a big streak is unmissable.
  const size = 20 + Math.min(4, Math.max(0, multiplier - 1)) * 6;
  const hot = multiplier >= 3;
  const low = pct < 0.3;
  const color = hot ? '#ff7a4a' : UI.ember;
  return (
    <div className="hud-card" style={{ minWidth: 96, borderColor: low ? 'rgba(255,100,70,.8)' : hot ? 'rgba(255,138,60,.7)' : undefined, boxShadow: hot ? '0 0 18px rgba(255,138,60,.35)' : undefined }}
      role="img" aria-label={`Combo ${combo}, multiplier ${multiplier.toFixed(1)}${low ? ', running out' : ''}`}>
      <div className="hud-row" style={{ alignItems: 'baseline', gap: 8 }}>
        <span key={combo} style={{ display: 'inline-flex', alignItems: 'center', gap: 3, color, animation: 'hud-pop .22s ease-out', transformOrigin: 'left center' }}>
          {hot && <Icon name="flame" size={Math.round(size * 0.8)} />}
          <Num className="dd-ts" style={{ fontSize: size, fontWeight: 800, lineHeight: 1 }}>x{multiplier.toFixed(1)}</Num>
        </span>
        <span className="hud-lab" style={{ whiteSpace: 'nowrap' }}>Combo <Num style={{ fontSize: 12, color: UI.ink }}>{combo}</Num></span>
      </div>
      <div style={{ marginTop: 5, height: 6, borderRadius: 3, background: 'rgba(255,255,255,.14)', overflow: 'hidden' }}>
        <div className="hud-bar-fill" style={{ width: `${pct * 100}%`, height: '100%', borderRadius: 3, background: low ? 'linear-gradient(90deg,#ff4433,#ff7744)' : 'linear-gradient(90deg,#ff9a2e,#ffd36a)' }} />
      </div>
      {low && <div className="hud-lab" style={{ marginTop: 3, color: '#ff9a86' }}>Running out</div>}
    </div>
  );
}

function Heat() {
  const heat = useGameStore((s) => s.heat);
  if (heat <= 0) return null;
  const hot = heat > 0.7;
  return (
    <div className="hud-card" role="img" aria-label={`Heat ${Math.round(heat * 100)} percent${hot ? ', overheating' : ''}`}
      style={{ borderColor: hot ? 'rgba(255,60,30,.85)' : 'rgba(255,120,40,.4)', animation: hot ? 'hud-heat .5s ease-in-out infinite' : undefined }}>
      <div className="hud-row" style={{ gap: 6 }}>
        <Icon name="flame" size={16} style={{ color: hot ? '#ff6a4c' : '#ffb028' }} />
        <span className="hud-lab" style={{ color: hot ? '#ff9a86' : UI.inkDim }}>{hot ? 'Overheat' : 'Heat'}</span>
        <Num style={{ fontSize: 12, marginLeft: 'auto' }}>{Math.round(Math.min(1, heat) * 100)}%</Num>
      </div>
      <div style={{ marginTop: 4, width: 96, maxWidth: '100%', height: 7, background: 'rgba(255,255,255,.14)', borderRadius: 4, overflow: 'hidden' }}>
        <div className="hud-bar-fill" style={{ width: `${Math.min(1, heat) * 100}%`, height: '100%', background: 'linear-gradient(90deg,#ffb028,#ff5a1f 60%,#e01818)' }} />
      </div>
    </div>
  );
}

function RunChips() {
  const runMode = useGameStore((s) => s.runMode);
  const revivesLeft = useGameStore((s) => s.revivesLeft);
  const invulnerable = useGameStore((s) => s.invulnerable);
  if (runMode !== 'daily' && revivesLeft <= 0 && !invulnerable) return null;
  return (
    <div className="hud-tray">
      {runMode === 'daily' && <span className="hud-chip" style={{ color: UI.cool, borderColor: 'rgba(127,216,255,.5)' }}><Icon name="calendar" size={15} /><span className="hud-t">Daily</span><span className="dd-sr">Daily challenge</span></span>}
      {revivesLeft > 0 && (
        <span className="hud-chip" style={{ color: '#ff8a9a', borderColor: 'rgba(255,122,138,.5)' }} aria-label={`${revivesLeft} revive left`}>
          <Icon name="revive" size={16} /><Num style={{ fontSize: 13 }}>x{revivesLeft}</Num><span className="hud-t">Revive</span>
        </span>
      )}
      {invulnerable && <span className="hud-chip" style={{ color: '#ffe9a8', borderColor: 'rgba(255,233,168,.55)' }}><Icon name="shield" size={15} /><span className="hud-t">Invulnerable</span><span className="dd-sr">Invulnerable</span></span>}
    </div>
  );
}

/* ------------------------------------------------------------------ */

function RadialChip({ icon, color, label, timer, id }: { icon: IconName; color: string; label: string; timer: number; id: string }) {
  const max = useRef(0);
  if (timer > max.current) max.current = timer;
  const frac = max.current > 0 ? Math.min(1, timer / max.current) : 0;
  const size = 40;
  const r = 17;
  const c = 2 * Math.PI * r;
  const low = timer <= 3 && max.current > 3;
  const secs = timer >= 100 ? '99+' : String(Math.ceil(timer));
  return (
    <div className={`hud-pu hud-pu--${id} ${low ? 'hud-pu--low' : ''}`} role="img" aria-label={`${label} ${Math.ceil(timer)} seconds left`}>
      <div style={{ position: 'relative', width: size, height: size, display: 'grid', placeItems: 'center', color }}>
        <svg width={size} height={size} style={{ position: 'absolute', inset: 0, transform: 'rotate(-90deg)' }} aria-hidden="true">
          <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgba(255,255,255,.16)" strokeWidth={4} />
          <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth={4} strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - frac)} />
        </svg>
        <Icon name={icon} size={18} />
      </div>
      <span className="hud-t" style={{ color }}>{label}</span>
      <Num style={{ fontSize: 14, minWidth: 20, textAlign: 'right' }} className="dd-ts">{secs}s</Num>
    </div>
  );
}

/** Only ACTIVE powerups are shown, each with a radial countdown ring. */
function PowerupTray() {
  const shield = useGameStore((s) => s.shieldTimer);
  const magnet = useGameStore((s) => s.magnetTimer);
  const drill = useGameStore((s) => s.drillTimer);
  const speed = useGameStore((s) => s.speedBurstTimer);
  const shieldOn = useGameStore((s) => s.shieldActive);
  const magnetOn = useGameStore((s) => s.magnetActive);
  const drillOn = useGameStore((s) => s.drillActive);
  const speedOn = useGameStore((s) => s.speedBurstActive);
  if (!shieldOn && !magnetOn && !drillOn && !speedOn) return null;
  return (
    <div className="hud-tray">
      {shieldOn && <RadialChip icon="shield" color={OBJECT.shield} label="Shield" id="shield" timer={shield} />}
      {magnetOn && <RadialChip icon="magnet" color={OBJECT.magnet} label="Magnet" id="magnet" timer={magnet} />}
      {drillOn && <RadialChip icon="drill" color={OBJECT.drill} label="Drill" id="drill" timer={drill} />}
      {speedOn && <RadialChip icon="bolt" color={OBJECT.speed} label="Speed" id="speed" timer={speed} />}
    </div>
  );
}

function EventBanner({ pending, active }: { pending: GameEvent; active: GameEvent }) {
  const warningLeft = useGameStore((s) => s.warningLeft);
  const timeLeft = useGameStore((s) => s.eventTimeLeft);
  const total = useRef(0);
  useEffect(() => addSimEventListener((e) => { if (e.type === 'eventStarted') total.current = e.duration; }), []);
  if (timeLeft > total.current) total.current = timeLeft;
  return (
    <div className="hud-tray">
      {pending !== GameEvent.NONE && (() => {
        const i = EVENT_INFO[pending];
        return (
          <div key={pending} className="hud-banner hud-banner--warn" style={{ ['--c' as string]: i.color }} role="status">
            <div className="hud-lab" style={{ color: '#ffb0a0', display: 'flex', alignItems: 'center', gap: 5 }}><Icon name="warning" size={13} />Warning</div>
            <div className="hud-banner-t"><Icon name={i.icon} size={17} />{i.label}</div>
            <div className="hud-lab" style={{ color: UI.ink }}>Incoming <Num style={{ fontSize: 13 }}>{warningLeft.toFixed(1)}s</Num></div>
          </div>
        );
      })()}
      {active !== GameEvent.NONE && (() => {
        const i = EVENT_INFO[active];
        const frac = total.current > 0 ? Math.min(1, timeLeft / total.current) : 0;
        return (
          <div key={active} className="hud-banner" style={{ ['--c' as string]: i.color }}>
            <div className="hud-banner-t"><Icon name={i.icon} size={17} />{i.label}</div>
            <div className="hud-row" style={{ gap: 6 }}>
              <div style={{ flex: 1, height: 5, borderRadius: 3, background: 'rgba(255,255,255,.16)', overflow: 'hidden' }}>
                <div style={{ width: `${frac * 100}%`, height: '100%', background: i.color }} />
              </div>
              <Num style={{ fontSize: 13 }}>{Math.ceil(timeLeft)}s</Num>
            </div>
          </div>
        );
      })()}
    </div>
  );
}

function DashIndicator() {
  const pct = useGameStore((s) => s.dashCooldownPct);
  const bindings = useControlsStore((s) => s.bindings);
  const key = bindings.find((b) => b.action === 'dash')?.keys[0];
  return (
    <div className="hud-bottom">
      <DashRing ready={1 - pct} size={46} stroke={4} />
      <span className="hud-lab dd-ts" style={{ fontSize: 11, color: pct > 0 ? UI.inkDim : UI.cool }}>{pct > 0 ? 'Recharging' : `Dash${key ? ` · ${getKeyLabel(key)}` : ''}`}</span>
    </div>
  );
}

/* ------------------------------------------------------------------ */

const POPUP: Record<ScoreReason, { color: string; icon?: IconName; label?: string }> = {
  soft: { color: '#d9b27c' },
  gem: { color: '#ffd700', icon: 'gem' },
  cracked: { color: '#8fd0ff', icon: 'rock' },
  tnt: { color: '#ff9a5c', icon: 'flame' },
  powerup: { color: '#9affb0', icon: 'bolt' },
  nearMiss: { color: '#ffffff', label: 'Near miss' },
};
const MAX_POPUPS = 4;
const POPUP_MS = 900;
interface Popup { id: number; points: number; reason: ScoreReason }

/** Floating "+25" awards stacked under the score column (never over the shaft). */
function ScorePopups() {
  const [popups, setPopups] = useState<Popup[]>([]);
  const nextId = useRef(0);
  useEffect(() => {
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const off = addSimEventListener((e) => {
      if (e.type !== 'scoreAwarded' || e.reason === 'soft') return;
      const id = nextId.current++;
      setPopups((cur) => [...(cur.length >= MAX_POPUPS ? cur.slice(1) : cur), { id, points: e.points, reason: e.reason }]);
      const t = setTimeout(() => { timers.delete(t); setPopups((cur) => cur.filter((p) => p.id !== id)); }, POPUP_MS);
      timers.add(t);
    });
    return () => { off(); timers.forEach(clearTimeout); };
  }, []);
  return (
    <div className="hud-pop" aria-hidden="true">
      {popups.map((p) => {
        const d = POPUP[p.reason];
        return (
          <div key={p.id} className="hud-pop-i" style={{ color: d.color, marginLeft: (p.id % 3) * 10 }}>
            {d.icon && <Icon name={d.icon} size={16} />}
            {d.label && <span style={{ fontFamily: "'Pirata One','Inter',sans-serif", fontWeight: 400, fontSize: '.8em', letterSpacing: '.08em', textTransform: 'uppercase' }}>{d.label}</span>}
            <Num style={{ fontWeight: 800 }}>+{p.points}</Num>
          </div>
        );
      })}
    </div>
  );
}

/** Full-screen colour flashes for lava contact and TNT blasts (Web Animations, no React state). Skipped under reduced motion. */
function FlashOverlay() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    return addSimEventListener((e) => {
      const el = ref.current;
      if (!el || typeof el.animate !== 'function') return;
      if (document.documentElement.dataset.rm === '1' || document.documentElement.dataset.rf === '1') return;
      if (e.type === 'lavaTouched') {
        el.style.background = 'radial-gradient(ellipse at center, rgba(255,90,20,0.15) 30%, rgba(255,60,10,0.6) 100%)';
        el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 450, easing: 'ease-out' });
      } else if (e.type === 'tntExploded') {
        el.style.background = 'rgba(255,200,120,0.4)';
        el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 250, easing: 'ease-out' });
      }
    });
  }, []);
  return <div ref={ref} style={{ position: 'absolute', inset: 0, opacity: 0, pointerEvents: 'none' }} />;
}

/** Screen-edge glows (outer edges only): invulnerability, incoming event warning, overheating. */
function EdgeAlerts() {
  const invulnerable = useGameStore((s) => s.invulnerable);
  const pending = useGameStore((s) => s.pendingEvent) !== GameEvent.NONE;
  const heat = useGameStore((s) => s.heat);
  const glow = (shadow: string, anim: string) => (
    <div className="hud-edge" style={{ position: 'absolute', inset: 0, pointerEvents: 'none', boxShadow: shadow, animation: anim }} />
  );
  return (
    <>
      {invulnerable && glow('inset 0 0 70px 10px rgba(255,235,160,.5)', 'hud-edge .5s ease-in-out infinite')}
      {pending && glow('inset 0 0 50px 4px rgba(255,74,42,.45)', 'hud-edge .6s ease-in-out infinite')}
      {heat > 0.7 && glow('inset 0 0 60px 8px rgba(255,90,20,.4)', 'hud-edge .7s ease-in-out infinite')}
    </>
  );
}
