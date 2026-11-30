import { useRef, useState, useEffect, useLayoutEffect, type CSSProperties } from 'react';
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
import { trackHudGem } from './ui/gemTarget';
import { HUD_UNIT_VAR, U } from './ui/hudUnit';
import { announce } from './ui/announce';
import * as haptics from './ui/haptics';
import { MILESTONE_EVENT, onBiomeArrival, type BiomeArrival } from './art/biomeEvents';
import { useStoreBinding } from './useStoreBinding';

/**
 * In-run HUD. Layout rule: everything lives in the two side columns (score/gems/combo/heat on the left,
 * depth/pause/powerups/status/events on the right) plus a small dash indicator at the bottom centre, so the
 * shaft's centre column (player + incoming blocks) stays clear from 360x640 to 1920x1080.
 * Numbers are <Num> (Inter, tabular); icons + text always accompany colour.
 *
 * Performance: values that change every frame or every row (score, depth, gems, bars, rings, countdowns)
 * are written straight to the DOM through useStoreBinding (transient store subscriptions); React state
 * and selectors only carry discrete changes (shown/hidden, thresholds, combo count), so steady play
 * causes no React commits per frame.
 */

/**
 * Viewport-aware unit: 1rem on phones (honours the system font size up to 20px), growing with the short side
 * of the viewport so the HUD stays legible on 1080p/4K desktops without CSS zoom. U(n) = n px at the base size.
 */
const hu = U;

const HUD_CSS = `
.hud{${HUD_UNIT_VAR};pointer-events:none;color:${UI.ink}}
.hud-col{position:absolute;top:max(${U(10)},env(safe-area-inset-top));display:flex;flex-direction:column;gap:${U(8)};max-width:${U(112)}}
.hud-left{left:max(${U(10)},env(safe-area-inset-left));align-items:flex-start}
.hud-right{right:max(${U(10)},env(safe-area-inset-right));align-items:flex-end}
.hud-card{background:rgba(10,7,4,.58);border:1px solid rgba(255,214,150,.22);border-radius:${U(12)};padding:${U(5)} ${U(10)};backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px)}
.hud-score{font-size:${U(24)};font-weight:800;line-height:1;color:#fff3d0}
.hud-depth{font-size:${U(26)};font-weight:800;line-height:1;color:#fff}
.hud-biome{font-size:${U(12)};letter-spacing:.16em;text-transform:uppercase;color:${UI.inkDim}}
.hud-biome,.hud-lab{font-family:'Pirata One','Inter',sans-serif}
.hud-lab{font-size:${U(12)};letter-spacing:.18em;text-transform:uppercase;color:${UI.inkDim};line-height:1.1}
.hud-row{display:flex;align-items:center;gap:${U(6)}}
.hud-chip{display:inline-flex;align-items:center;gap:${U(6)};padding:${U(3)} ${U(10)} ${U(3)} ${U(8)};min-height:${U(28)};border-radius:999px;background:rgba(10,7,4,.62);border:1px solid rgba(255,214,150,.3);font-size:${U(13)};font-weight:700}
.hud-chip .hud-t{display:none;font-family:'Pirata One','Inter',sans-serif;font-weight:400;letter-spacing:.1em;text-transform:uppercase}
.hud-tray{display:flex;flex-direction:column;gap:${U(6)};align-items:flex-end}
.hud-pu{display:flex;align-items:center;gap:${U(6)};padding:${U(2)} ${U(8)} ${U(2)} ${U(2)};border-radius:999px;background:rgba(10,7,4,.62);border:1px solid rgba(255,214,150,.22)}
.hud-pu .hud-t{display:none;font-family:'Pirata One','Inter',sans-serif;letter-spacing:.1em;text-transform:uppercase;font-size:${U(13)}}
.hud-pu--low{animation:hud-blink .5s steps(2) infinite}
.hud-banner{max-width:${U(136)};padding:${U(6)} ${U(10)};border-radius:${U(12)};background:rgba(10,7,4,.7);border:1.5px solid var(--c);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);display:flex;flex-direction:column;gap:${U(2)}}
.hud-banner--warn{background:rgba(70,10,6,.78);animation:hud-warn .6s ease-in-out infinite}
.hud-banner-t{display:flex;align-items:center;gap:${U(6)};font-family:'Pirata One','Inter',sans-serif;letter-spacing:.08em;text-transform:uppercase;font-size:${U(15)};line-height:1.1;color:var(--c)}
.hud .dd-btn--icon{min-width:max(44px,${U(44)});min-height:max(44px,${U(44)})}
.hud-bottom{position:absolute;left:50%;bottom:max(${U(12)},env(safe-area-inset-bottom));transform:translateX(-50%);display:flex;flex-direction:column;align-items:center;gap:${U(2)}}
.hud-pop{position:relative;width:100%;height:${U(84)}}
.hud-pop-i{position:absolute;left:0;bottom:0;white-space:nowrap;display:flex;align-items:center;gap:${U(4)};font-size:${U(18)};font-weight:800;animation:hud-float 900ms ease-out forwards;text-shadow:0 1px 3px rgba(0,0,0,.95),0 0 10px rgba(0,0,0,.7)}
@media (min-width:480px){.hud-col{max-width:${U(190)}}.hud-banner{max-width:${U(190)}}.hud-pop-i{font-size:${U(22)}}}
@media (min-width:760px){
 .hud-col{top:max(${U(18)},env(safe-area-inset-top));gap:${U(10)};max-width:${U(260)}}
 .hud-left{left:max(${U(20)},env(safe-area-inset-left))}.hud-right{right:max(${U(20)},env(safe-area-inset-right))}
 .hud-banner{max-width:${U(260)}}.hud-banner-t{font-size:${U(19)}}
 .hud-chip .hud-t,.hud-pu .hud-t{display:inline}
 .hud-card{padding:${U(7)} ${U(14)}}.hud-chip{font-size:${U(15)}}
 .hud-score{font-size:${U(30)}}.hud-depth{font-size:${U(32)}}
}
/* Biome arrival banner + milestone tick (upper third, semi-transparent; animated with WAAPI so reduced motion gets a plain fade). */
.hud-biome-banner{position:absolute;left:0;right:0;top:max(10%,calc(env(safe-area-inset-top) + ${U(74)}));display:flex;flex-direction:column;align-items:center;gap:${U(2)};text-align:center;opacity:0;pointer-events:none}
.hud-biome-banner .hud-bb-k{font-family:'Pirata One','Inter',sans-serif;font-size:${U(13)};letter-spacing:.3em;text-transform:uppercase;color:#fff3d0;text-shadow:0 1px 4px rgba(0,0,0,.9)}
.hud-biome-banner .hud-bb-n{font-family:'Pirata One','Inter',sans-serif;font-size:min(${U(46)},11vw);letter-spacing:.06em;line-height:1;color:#fff3d0;-webkit-text-stroke:1px rgba(0,0,0,.55);paint-order:stroke fill;text-shadow:0 2px 0 rgba(0,0,0,.75),0 0 22px var(--c),0 0 40px rgba(0,0,0,.8)}
.hud-biome-banner .hud-bb-r{width:min(60vw,${U(260)});height:2px;background:linear-gradient(90deg,transparent,var(--c),transparent)}
@keyframes hud-pop{0%{transform:scale(1.45)}100%{transform:scale(1)}}
@keyframes hud-float{0%{opacity:0;transform:translateY(8px)}15%{opacity:1}100%{opacity:0;transform:translateY(-62px)}}
@keyframes hud-blink{0%,100%{opacity:1}50%{opacity:.45}}
@keyframes hud-warn{0%,100%{filter:brightness(1)}50%{filter:brightness(1.5)}}
@keyframes hud-edge{0%,100%{opacity:.35}50%{opacity:1}}
@keyframes hud-heat{0%,100%{box-shadow:0 0 0 rgba(255,60,30,0)}50%{box-shadow:0 0 16px rgba(255,60,30,.8)}}
/* Colour-blind mode: every status is also a label, an icon and a border/fill pattern. */
html[data-cb="1"] .hud-chip .hud-t,html[data-cb="1"] .hud-pu .hud-t{display:inline}
html[data-cb="1"] .hud-pu--shield{border:2px solid #4aa8ff}html[data-cb="1"] .hud-pu--magnet{border:2px dashed #c45cff}
html[data-cb="1"] .hud-pu--drill{border:2px dotted #ff9a2e}html[data-cb="1"] .hud-pu--speed{border:3px double #5cff7a}
html[data-cb="1"] .hud-bar-fill{background-image:repeating-linear-gradient(135deg,rgba(0,0,0,.35) 0 4px,transparent 4px 8px)!important}
html[data-cb="1"] .hud-banner--warn{border-style:dashed;border-width:2.5px}
html[data-cb="1"] .hud-banner{border-width:2.5px}
html[data-cb="1"] .hud-heat{border-style:dashed!important;border-width:2px}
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
  const activeEvent = useGameStore((s) => s.activeEvent);
  const pendingEvent = useGameStore((s) => s.pendingEvent);
  const touch = useTouchControlsActive();
  const gemRef = useRef<HTMLDivElement>(null);
  // Tell the particle layer where the gem counter really is (measured on layout / resize / orientation change).
  useLayoutEffect(() => (gemRef.current ? trackHudGem(gemRef.current) : undefined), []);

  return (
    <div className="dd-root hud" aria-live="off">
      <UIStyles />
      <style>{HUD_CSS}</style>
      <FlashOverlay />
      <EdgeAlerts />
      <BiomeBanner />

      <div className="hud-col hud-left">
        <ScoreCard />
        <div ref={gemRef} className="hud-chip" data-hud-gems="" style={{ color: UI.gold, borderColor: 'rgba(255,210,62,.5)' }}>
          <HIcon name="gem" s={16} /><Num style={{ fontSize: U(16) }}><LiveNum pick={pickGems} label="Gems" labelTarget={gemRef} /></Num><span className="hud-t">Gems</span>
        </div>
        <Combo />
        <Heat />
        <ScorePopups />
      </div>

      <div className="hud-col hud-right">
        <div className="hud-row" style={{ alignItems: 'flex-start', gap: U(8) }}>
          <DepthCard />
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

/** A number kept current by a transient store binding (no re-render); optionally mirrors it into an aria-label. */
function LiveNum({ pick, label, labelTarget }: { pick: (s: ReturnType<typeof useGameStore.getState>) => number; label?: string; labelTarget?: React.RefObject<HTMLElement> }) {
  const ref = useRef<HTMLSpanElement>(null);
  useStoreBinding(pick, (v) => {
    const el = ref.current;
    if (el) el.textContent = fmt(v);
    if (label && labelTarget?.current) labelTarget.current.setAttribute('aria-label', `${label} ${Math.floor(v)}`);
  });
  return <span ref={ref}>{fmt(pick(useGameStore.getState()))}</span>;
}
const pickScore = (s: { score: number }) => s.score;
const pickGems = (s: { gems: number }) => s.gems;
const pickDepth = (s: { depth: number }) => s.depth;

function ScoreCard() {
  const ref = useRef<HTMLDivElement>(null);
  return (
    <div ref={ref} className="hud-card">
      <div className="hud-lab">Score</div>
      <Num className="hud-score dd-ts" style={{ display: 'block', fontWeight: 800 }}><LiveNum pick={pickScore} label="Score" labelTarget={ref} /></Num>
    </div>
  );
}

/** Icon scaled by the HUD unit. */
function HIcon({ name, s, style }: { name: IconName; s: number; style?: CSSProperties }) {
  return <Icon name={name} size={s} style={{ width: hu(s), height: hu(s), ...style }} />;
}

function DepthCard() {
  const ref = useRef<HTMLDivElement>(null);
  // the biome name only changes at a boundary: the only re-render this card needs
  const biome = useGameStore((s) => biomeName(s.depth));
  useStoreBinding(pickDepth, (d) => ref.current?.setAttribute('aria-label', `Depth ${Math.floor(d)} metres, ${biomeName(d)}`));
  // Every 100 m: a soft pulse on the depth readout + a light tick (no banner, nothing over the shaft).
  useEffect(() => {
    const on = (e: Event) => {
      const el = ref.current;
      const d = (e as CustomEvent<{ depth: number }>).detail?.depth ?? 0;
      haptics.tick();
      announce(`${d} metres`);
      if (!el || typeof el.animate !== 'function') return;
      const rm = document.documentElement.dataset.rm === '1' || document.documentElement.dataset.rf === '1';
      el.animate(
        rm
          ? [{ borderColor: 'rgba(255,214,150,.22)' }, { borderColor: 'rgba(255,233,168,.95)' }, { borderColor: 'rgba(255,214,150,.22)' }]
          : [{ boxShadow: '0 0 0 0 rgba(255,233,168,0)', transform: 'scale(1)' }, { boxShadow: '0 0 0 6px rgba(255,233,168,.45)', transform: 'scale(1.06)', offset: 0.3 }, { boxShadow: '0 0 0 0 rgba(255,233,168,0)', transform: 'scale(1)' }],
        { duration: rm ? 900 : 700, easing: 'ease-out' },
      );
    };
    window.addEventListener(MILESTONE_EVENT, on);
    return () => window.removeEventListener(MILESTONE_EVENT, on);
  }, []);
  return (
    <div ref={ref} className="hud-card" style={{ textAlign: 'right' }}>
      <div className="hud-biome dd-ts" style={{ whiteSpace: 'nowrap' }}>{biome}</div>
      <Num className="hud-depth dd-ts" style={{ display: 'block', fontWeight: 800 }}><LiveNum pick={pickDepth} /><span style={{ fontSize: '.55em', marginLeft: 2, opacity: .8 }}>m</span></Num>
    </div>
  );
}

const BANNER_MS = 1800;

/** "Stone Caverns" etc. for ~1.8 s when the player first crosses into a new biome. Upper third, semi-transparent, no input. */
function BiomeBanner() {
  const ref = useRef<HTMLDivElement>(null);
  const [arrival, setArrival] = useState<(BiomeArrival & { key: number }) | null>(null);
  useEffect(() => {
    let k = 0;
    return onBiomeArrival((d) => {
      setArrival({ ...d, key: ++k });
      announce(`Entering ${d.name}`);
    });
  }, []);
  useEffect(() => {
    const el = ref.current;
    if (!arrival || !el || typeof el.animate !== 'function') return;
    const rm = document.documentElement.dataset.rm === '1';
    const frames: Keyframe[] = rm
      ? [{ opacity: 0 }, { opacity: 0.88, offset: 0.2 }, { opacity: 0.88, offset: 0.8 }, { opacity: 0 }]
      : [
          { opacity: 0, transform: 'translateY(-10px) scale(1.12)' },
          { opacity: 0.9, transform: 'none', offset: 0.18 },
          { opacity: 0.9, transform: 'none', offset: 0.75 },
          { opacity: 0, transform: 'translateY(6px)' },
        ];
    const a = el.animate(frames, { duration: BANNER_MS, easing: 'ease-out', fill: 'both' });
    // Remove when the animation really ends (a throttled/slow frame loop must not cut it short); the timer is only a backstop.
    a.finished.then(() => setArrival(null)).catch(() => { /* cancelled by a newer arrival */ });
    const t = setTimeout(() => setArrival(null), BANNER_MS + 1500);
    return () => { a.cancel(); clearTimeout(t); };
  }, [arrival]);
  if (!arrival) return null;
  const palette = BIOMES.find((b) => b.id === arrival.id);
  return (
    <div ref={ref} className="hud-biome-banner" style={{ ['--c' as string]: palette?.accent ?? '#ffd36a' }} aria-hidden="true">
      <span className="hud-bb-k">Now entering</span>
      <span className="hud-bb-n">{arrival.name}</span>
      <span className="hud-bb-r" />
    </div>
  );
}

function Combo() {
  const combo = useGameStore((s) => s.combo);
  const multiplier = useGameStore((s) => s.multiplier);
  const low = useGameStore((s) => s.comboTimerPct < 0.3);
  const bar = useRef<HTMLDivElement>(null);
  useStoreBinding((s) => s.comboTimerPct, (pct) => {
    if (bar.current) bar.current.style.width = `${pct * 100}%`;
  }, [combo > 0]);
  if (combo <= 0) return null;
  // The multiplier grows from x1 to x5: scale the text with it so a big streak is unmissable.
  const size = 20 + Math.min(4, Math.max(0, multiplier - 1)) * 6;
  const hot = multiplier >= 3;
  const color = hot ? '#ff7a4a' : UI.ember;
  return (
    <div className="hud-card" style={{ minWidth: hu(96), borderColor: low ? 'rgba(255,100,70,.8)' : hot ? 'rgba(255,138,60,.7)' : undefined, boxShadow: hot ? '0 0 18px rgba(255,138,60,.35)' : undefined }}
      role="img" aria-label={`Combo ${combo}, multiplier ${multiplier.toFixed(1)}${low ? ', running out' : ''}`}>
      <div className="hud-row" style={{ alignItems: 'baseline', gap: U(8) }}>
        <span key={combo} style={{ display: 'inline-flex', alignItems: 'center', gap: U(3), color, animation: 'hud-pop .22s ease-out', transformOrigin: 'left center' }}>
          {hot && <HIcon name="flame" s={Math.round(size * 0.8)} />}
          <Num className="dd-ts" style={{ fontSize: U(size), fontWeight: 800, lineHeight: 1 }}>x{multiplier.toFixed(1)}</Num>
        </span>
        <span className="hud-lab" style={{ whiteSpace: 'nowrap' }}>Combo <Num style={{ fontSize: U(12), color: UI.ink }}>{combo}</Num></span>
      </div>
      <div style={{ marginTop: U(5), height: U(6), borderRadius: 3, background: 'rgba(255,255,255,.14)', overflow: 'hidden' }}>
        <div ref={bar} className="hud-bar-fill" style={{ width: `${useGameStore.getState().comboTimerPct * 100}%`, height: '100%', borderRadius: 3, background: low ? 'linear-gradient(90deg,#ff4433,#ff7744)' : 'linear-gradient(90deg,#ff9a2e,#ffd36a)' }} />
      </div>
      {low && <div className="hud-lab" style={{ marginTop: U(3), color: '#ff9a86' }}>Running out</div>}
    </div>
  );
}

function Heat() {
  const on = useGameStore((s) => s.heat > 0);
  const hot = useGameStore((s) => s.heat > 0.7);
  const card = useRef<HTMLDivElement>(null);
  const num = useRef<HTMLSpanElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  useStoreBinding((s) => s.heat, (heat) => {
    const h = Math.min(1, heat);
    if (num.current) num.current.textContent = `${Math.round(h * 100)}%`;
    if (bar.current) bar.current.style.width = `${h * 100}%`;
    card.current?.setAttribute('aria-label', `Heat ${Math.round(heat * 100)} percent${heat > 0.7 ? ', overheating' : ''}`);
  }, [on]);
  if (!on) return null;
  return (
    <div ref={card} className="hud-card hud-heat" role="img"
      style={{ borderColor: hot ? 'rgba(255,60,30,.85)' : 'rgba(255,120,40,.4)', animation: hot ? 'hud-heat .5s ease-in-out infinite' : undefined }}>
      <div className="hud-row" style={{ gap: U(6) }}>
        <HIcon name={hot ? 'warning' : 'flame'} s={16} style={{ color: hot ? '#ff6a4c' : '#ffb028' }} />
        <span className="hud-lab" style={{ color: hot ? '#ff9a86' : UI.inkDim }}>{hot ? 'Overheat' : 'Heat'}</span>
        <Num style={{ fontSize: U(12), marginLeft: 'auto' }}><span ref={num} /></Num>
      </div>
      <div style={{ marginTop: U(4), width: hu(96), maxWidth: '100%', height: U(7), background: 'rgba(255,255,255,.14)', borderRadius: 4, overflow: 'hidden', position: 'relative' }}>
        <div ref={bar} className="hud-bar-fill" style={{ height: '100%', background: 'linear-gradient(90deg,#ffb028,#ff5a1f 60%,#e01818)' }} />
        {/* a fixed tick at the 70% overheat threshold: readable without colour */}
        <i style={{ position: 'absolute', left: '70%', top: 0, bottom: 0, width: 2, background: 'rgba(255,255,255,.75)' }} />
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
      {runMode === 'daily' && <span className="hud-chip" style={{ color: UI.cool, borderColor: 'rgba(127,216,255,.5)' }}><HIcon name="calendar" s={15} /><span className="hud-t">Daily</span><span className="dd-sr">Daily challenge</span></span>}
      {revivesLeft > 0 && (
        <span className="hud-chip" style={{ color: '#ff8a9a', borderColor: 'rgba(255,122,138,.5)' }} aria-label={`${revivesLeft} revive left`}>
          <HIcon name="revive" s={16} /><Num style={{ fontSize: U(13) }}>x{revivesLeft}</Num><span className="hud-t">Revive</span>
        </span>
      )}
      {invulnerable && <span className="hud-chip" style={{ color: '#ffe9a8', borderColor: 'rgba(255,233,168,.55)' }}><HIcon name="shield" s={15} /><span className="hud-t">Invulnerable</span><span className="dd-sr">Invulnerable</span></span>}
    </div>
  );
}

/* ------------------------------------------------------------------ */

type Pick = (s: ReturnType<typeof useGameStore.getState>) => number;
const pickShield: Pick = (s) => s.shieldTimer;
const pickMagnet: Pick = (s) => s.magnetTimer;
const pickDrill: Pick = (s) => s.drillTimer;
const pickSpeed: Pick = (s) => s.speedBurstTimer;

/** Power-up chip; the ring, seconds, low-time blink and aria-label follow the timer without re-rendering. */
function RadialChip({ icon, color, label, timer, id }: { icon: IconName; color: string; label: string; timer: Pick; id: string }) {
  const max = useRef(0);
  const root = useRef<HTMLDivElement>(null);
  const ring = useRef<SVGCircleElement>(null);
  const secsEl = useRef<HTMLSpanElement>(null);
  // SVG in a 40-unit box scaled by the HUD unit.
  const size = 40;
  const r = 17;
  const c = 2 * Math.PI * r;
  useStoreBinding(timer, (t) => {
    if (t > max.current) max.current = t;
    const frac = max.current > 0 ? Math.min(1, t / max.current) : 0;
    ring.current?.setAttribute('stroke-dashoffset', String(c * (1 - frac)));
    if (secsEl.current) secsEl.current.textContent = `${t >= 100 ? '99+' : String(Math.ceil(t))}s`;
    root.current?.classList.toggle('hud-pu--low', t <= 3 && max.current > 3);
    root.current?.setAttribute('aria-label', `${label} ${Math.ceil(t)} seconds left`);
  });
  return (
    <div ref={root} className={`hud-pu hud-pu--${id}`} role="img">
      <div style={{ position: 'relative', width: hu(size), height: hu(size), display: 'grid', placeItems: 'center', color }}>
        <svg viewBox={`0 0 ${size} ${size}`} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', transform: 'rotate(-90deg)' }} aria-hidden="true">
          <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgba(255,255,255,.16)" strokeWidth={4} />
          <circle ref={ring} cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth={4} strokeLinecap="round" strokeDasharray={c} />
        </svg>
        <HIcon name={icon} s={18} />
      </div>
      <span className="hud-t" style={{ color }}>{label}</span>
      <Num style={{ fontSize: U(14), minWidth: hu(20), textAlign: 'right' }} className="dd-ts"><span ref={secsEl} /></Num>
    </div>
  );
}

/** Only ACTIVE powerups are shown, each with a radial countdown ring. */
function PowerupTray() {
  const shieldOn = useGameStore((s) => s.shieldActive);
  const magnetOn = useGameStore((s) => s.magnetActive);
  const drillOn = useGameStore((s) => s.drillActive);
  const speedOn = useGameStore((s) => s.speedBurstActive);
  if (!shieldOn && !magnetOn && !drillOn && !speedOn) return null;
  return (
    <div className="hud-tray">
      {shieldOn && <RadialChip icon="shield" color={OBJECT.shield} label="Shield" id="shield" timer={pickShield} />}
      {magnetOn && <RadialChip icon="magnet" color={OBJECT.magnet} label="Magnet" id="magnet" timer={pickMagnet} />}
      {drillOn && <RadialChip icon="drill" color={OBJECT.drill} label="Drill" id="drill" timer={pickDrill} />}
      {speedOn && <RadialChip icon="bolt" color={OBJECT.speed} label="Speed" id="speed" timer={pickSpeed} />}
    </div>
  );
}

function EventBanner({ pending, active }: { pending: GameEvent; active: GameEvent }) {
  const total = useRef(0);
  const warnEl = useRef<HTMLSpanElement>(null);
  const barEl = useRef<HTMLDivElement>(null);
  const leftEl = useRef<HTMLSpanElement>(null);
  useEffect(() => addSimEventListener((e) => { if (e.type === 'eventStarted') total.current = e.duration; }), []);
  useStoreBinding((s) => s.warningLeft, (w) => {
    if (warnEl.current) warnEl.current.textContent = `${w.toFixed(1)}s`;
  }, [pending]);
  useStoreBinding((s) => s.eventTimeLeft, (timeLeft) => {
    if (timeLeft > total.current) total.current = timeLeft;
    const frac = total.current > 0 ? Math.min(1, timeLeft / total.current) : 0;
    if (barEl.current) barEl.current.style.width = `${frac * 100}%`;
    if (leftEl.current) leftEl.current.textContent = `${Math.ceil(timeLeft)}s`;
  }, [active]);
  return (
    <div className="hud-tray">
      {pending !== GameEvent.NONE && (() => {
        const i = EVENT_INFO[pending];
        return (
          <div key={pending} className="hud-banner hud-banner--warn" style={{ ['--c' as string]: i.color }} role="status">
            <div className="hud-lab" style={{ color: '#ffb0a0', display: 'flex', alignItems: 'center', gap: U(5) }}><HIcon name="warning" s={13} />Warning</div>
            <div className="hud-banner-t"><HIcon name={i.icon} s={17} />{i.label}</div>
            <div className="hud-lab" style={{ color: UI.ink }}>Incoming <Num style={{ fontSize: U(13) }}><span ref={warnEl} /></Num></div>
          </div>
        );
      })()}
      {active !== GameEvent.NONE && (() => {
        const i = EVENT_INFO[active];
        return (
          <div key={active} className="hud-banner" style={{ ['--c' as string]: i.color }}>
            <div className="hud-banner-t"><HIcon name={i.icon} s={17} />{i.label}</div>
            <div className="hud-row" style={{ gap: U(6) }}>
              <div style={{ flex: 1, height: U(5), borderRadius: 3, background: 'rgba(255,255,255,.16)', overflow: 'hidden' }}>
                <div ref={barEl} className="hud-bar-fill" style={{ height: '100%', background: i.color }} />
              </div>
              <Num style={{ fontSize: U(13) }}><span ref={leftEl} /></Num>
            </div>
          </div>
        );
      })()}
    </div>
  );
}

function DashIndicator() {
  const recharging = useGameStore((s) => s.dashCooldownPct > 0);
  const bindings = useControlsStore((s) => s.bindings);
  const key = bindings.find((b) => b.action === 'dash')?.keys[0];
  return (
    <div className="hud-bottom">
      <DashRing live size={46} stroke={4} />
      <span className="hud-lab dd-ts" style={{ fontSize: U(11), color: recharging ? UI.inkDim : UI.cool }}>{recharging ? 'Recharging' : `Dash${key ? ` · ${getKeyLabel(key)}` : ''}`}</span>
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
            {d.icon && <HIcon name={d.icon} s={16} />}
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
  const overheat = useGameStore((s) => s.heat > 0.7);
  const glow = (shadow: string, anim: string) => (
    <div className="hud-edge" style={{ position: 'absolute', inset: 0, pointerEvents: 'none', boxShadow: shadow, animation: anim }} />
  );
  return (
    <>
      {invulnerable && glow('inset 0 0 70px 10px rgba(255,235,160,.5)', 'hud-edge .5s ease-in-out infinite')}
      {pending && glow('inset 0 0 50px 4px rgba(255,74,42,.45)', 'hud-edge .6s ease-in-out infinite')}
      {overheat && glow('inset 0 0 60px 8px rgba(255,90,20,.4)', 'hud-edge .7s ease-in-out infinite')}
    </>
  );
}
