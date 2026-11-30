/**
 * Shared styling + small components for every DOM overlay (menu, settings, pause, HUD, game over).
 *
 * Typography rule: Pirata One (DISPLAY) is for titles and labels ONLY. Every number (score, depth,
 * gems, costs, timers, stats, dates) goes through <Num> / the `.dd-num` class, which uses Inter with
 * lining tabular figures (Pirata's "0" reads as "8").
 *
 * Sound is wired here once: Button plays select/back/buy/denied, useFocusNav plays move/back.
 */
import { useCallback, useEffect, useRef, useState, type ButtonHTMLAttributes, type CSSProperties, type ReactNode } from 'react';
import '@fontsource/inter/latin-400.css';
import '@fontsource/inter/latin-500.css';
import '@fontsource/inter/latin-600.css';
import '@fontsource/inter/latin-700.css';
import '@fontsource/inter/latin-800.css';
import { UI } from '../art/palette';
import { uiSfx } from '../audio';
import Icon, { type IconName } from './icons';
import * as haptics from './haptics';
import './settingsStore'; // applies persisted quality + <html data-rm> on first import

export const DISPLAY = "'Pirata One', 'Inter', sans-serif";
export const BODY = "'Inter', system-ui, sans-serif";

export const fmt = (n: number) => Math.floor(n).toLocaleString('en-US');
/** m:ss */
export const fmtClock = (sec: number) => {
  const s = Math.max(0, Math.ceil(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/** A number (or numeric string like "1,500" / "300m" / "x2.5") in the clean tabular face. */
export function Num({ children, className = '', style }: { children: ReactNode; className?: string; style?: CSSProperties }) {
  return <span className={`dd-num ${className}`} style={style}>{children}</span>;
}

const CSS = `
.dd-root{position:absolute;inset:0;font-family:${BODY};color:${UI.ink};-webkit-font-smoothing:antialiased;touch-action:manipulation}
.dd-root *{box-sizing:border-box}
.dd-display{font-family:${DISPLAY};font-weight:400;letter-spacing:.06em}
.dd-num{font-family:${BODY};font-variant-numeric:lining-nums tabular-nums;font-feature-settings:'tnum' 1,'lnum' 1;font-weight:700;letter-spacing:0}
.dd-panel{background:${UI.panel};border:1px solid ${UI.panelBorder};border-radius:16px;backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);box-shadow:0 10px 40px rgba(0,0,0,.45)}
.dd-panel--clear{background:rgba(24,16,10,.5)}
.dd-label{font-size:0.6875rem;letter-spacing:.16em;text-transform:uppercase;color:${UI.inkDim};font-weight:600}
.dd-dim{color:${UI.inkDim}}
.dd-ts{text-shadow:0 1px 2px rgba(0,0,0,.95),0 0 10px rgba(0,0,0,.7)}
.dd-scroll{overflow-y:auto;overflow-x:hidden;-webkit-overflow-scrolling:touch;overscroll-behavior:contain;scrollbar-width:thin;scrollbar-color:rgba(255,214,150,.3) transparent}
.dd-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}

.dd-btn{appearance:none;display:inline-flex;align-items:center;justify-content:center;gap:10px;min-height:48px;padding:10px 22px;border-radius:12px;
 font-family:${DISPLAY};font-size:1.25rem;letter-spacing:.1em;text-transform:uppercase;color:${UI.ink};cursor:pointer;text-align:center;
 background:rgba(255,214,150,.10);border:1px solid rgba(255,214,150,.3);transition:transform .15s,background .15s,border-color .15s,box-shadow .15s;
 text-shadow:0 1px 6px rgba(0,0,0,.6);touch-action:manipulation;-webkit-tap-highlight-color:transparent;user-select:none}
@media (hover:hover){.dd-btn:hover{background:rgba(255,214,150,.2);border-color:rgba(255,214,150,.55);transform:translateY(-1px)}}
.dd-btn:active{transform:translateY(1px) scale(.97);background:rgba(255,214,150,.3);border-color:rgba(255,214,150,.7)}
.dd-btn--primary{background:linear-gradient(180deg,#ffb04a,#e9751f);border-color:#ffd9a0;color:#2a1405;text-shadow:none;font-size:1.75rem;min-height:62px;box-shadow:0 0 28px rgba(255,138,60,.35)}
.dd-btn--primary:active,.dd-btn--primary:hover{background:linear-gradient(180deg,#ffc069,#f4832b);border-color:#fff0cf}
.dd-btn--gold{background:rgba(255,210,62,.16);border-color:rgba(255,210,62,.6);color:${UI.gold}}
.dd-btn--gold:active,.dd-btn--gold:hover{background:rgba(255,210,62,.28);border-color:${UI.gold}}
.dd-btn--danger{background:rgba(255,74,42,.16);border-color:rgba(255,110,80,.6);color:#ffb3a3}
.dd-btn--danger:active,.dd-btn--danger:hover{background:rgba(255,74,42,.3);border-color:#ff8a70}
.dd-btn--ghost{background:rgba(0,0,0,.38);border-color:rgba(255,214,150,.22)}
.dd-btn--sm{min-height:44px;padding:8px 16px;font-size:1.0625rem}
.dd-btn--icon{min-width:48px;min-height:48px;padding:8px}
.dd-btn--icon.dd-btn--sm{min-width:44px;min-height:44px}
.dd-btn--block{width:100%}
.dd-btn[aria-disabled="true"]{opacity:.78;cursor:not-allowed;background:rgba(0,0,0,.25);border-color:rgba(255,214,150,.15);color:${UI.inkDim};transform:none;box-shadow:none}
.dd-btn[aria-disabled="true"]:active,.dd-btn[aria-disabled="true"]:hover{background:rgba(0,0,0,.25);transform:none}
.dd-btn--busy{opacity:.6}
.dd-btn .dd-num{font-size:.8em;letter-spacing:.02em}
.dd-btn--primary .dd-num{font-size:.8em}

/* Focus ring: shown for keyboard / gamepad input (html[data-input="kbd"]) and for any :focus-visible. */
.dd-btn:focus,.dd-focus:focus{outline:none}
html[data-input="kbd"] .dd-btn:focus,html[data-input="kbd"] .dd-focus:focus,.dd-btn:focus-visible,.dd-focus:focus-visible{outline:3px solid ${UI.cool};outline-offset:3px;box-shadow:0 0 0 6px rgba(127,216,255,.22),0 0 24px rgba(127,216,255,.45);z-index:2;position:relative}

.dd-chip{display:inline-flex;align-items:center;gap:8px;padding:6px 14px;min-height:40px;border-radius:999px;background:rgba(10,7,4,.62);border:1px solid rgba(255,214,150,.26);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);font-family:${BODY};font-weight:700;font-size:1.1875rem;letter-spacing:0;font-variant-numeric:lining-nums tabular-nums}
.dd-chip--gem{color:${UI.gold};border-color:rgba(255,210,62,.45)}

.dd-pips{display:flex;gap:5px}
.dd-pip{width:18px;height:9px;border-radius:3px;background:rgba(255,255,255,.1);border:1px solid rgba(255,214,150,.25)}
.dd-pip--on{background:linear-gradient(180deg,#ffe27a,#ffb02e);border-color:#ffe9a8;box-shadow:0 0 8px rgba(255,200,60,.5)}

.dd-bar{height:10px;border-radius:6px;background:rgba(0,0,0,.45);border:1px solid rgba(255,214,150,.2);overflow:hidden}
.dd-bar>i{display:block;height:100%;border-radius:6px;background:linear-gradient(90deg,#ff8a3c,#ffd23e);transition:width .6s cubic-bezier(.2,.8,.2,1)}
.dd-bar--done>i{background:linear-gradient(90deg,#4ed36d,#6dff8a)}

.dd-affordable{border-color:rgba(255,210,62,.7)!important;box-shadow:0 0 0 1px rgba(255,210,62,.25),0 0 26px rgba(255,200,60,.18),0 10px 40px rgba(0,0,0,.45)!important}

/* settings widgets */
.dd-row{display:flex;align-items:center;gap:.875rem;min-height:56px;padding:6px 4px}
.dd-row+.dd-row{border-top:1px solid rgba(255,214,150,.1)}
.dd-row__label{flex:1 1 0;min-width:0;font-size:0.9375rem;font-weight:600;line-height:1.25;overflow-wrap:anywhere}
.dd-row__hint{display:block;font-size:0.7812rem;font-weight:400;color:${UI.inkDim};margin-top:2px}
.dd-slider{position:relative;flex:1 1 7.5rem;max-width:16rem;height:44px;display:flex;align-items:center;cursor:pointer;touch-action:none;border-radius:10px}
.dd-slider__track{position:relative;width:100%;height:10px;border-radius:6px;background:rgba(0,0,0,.5);border:1px solid rgba(255,214,150,.3)}
.dd-slider__fill{position:absolute;left:0;top:0;bottom:0;border-radius:6px;background:linear-gradient(90deg,#ff8a3c,#ffd23e)}
.dd-slider__thumb{position:absolute;top:50%;width:22px;height:22px;margin:-11px 0 0 -11px;border-radius:50%;background:#fff4dc;border:2px solid #e9751f;box-shadow:0 2px 8px rgba(0,0,0,.6)}
.dd-slider__val{flex:0 0 3rem;text-align:right;font-size:0.9375rem;color:${UI.ink}}
.dd-switch{appearance:none;flex:none;position:relative;width:62px;height:44px;border-radius:999px;background:rgba(0,0,0,.5);border:1px solid rgba(255,214,150,.35);cursor:pointer;transition:background .15s;-webkit-tap-highlight-color:transparent}
.dd-switch::after{content:'';position:absolute;top:8px;left:5px;width:26px;height:26px;border-radius:50%;background:${UI.inkDim};transition:transform .15s,background .15s}
.dd-switch[aria-checked="true"]{background:rgba(233,117,31,.55);border-color:#ffd9a0}
.dd-switch[aria-checked="true"]::after{transform:translateX(26px);background:#fff4dc}
.dd-switch-wrap{position:relative;flex:none;display:flex;align-items:center;gap:.5rem}
.dd-switch-wrap .dd-label{min-width:1.75rem;text-align:right}
.dd-seg{display:inline-flex;gap:4px;padding:4px;border-radius:14px;background:rgba(0,0,0,.4);border:1px solid rgba(255,214,150,.2);flex:none;flex-wrap:wrap;justify-content:flex-end}
.dd-seg .dd-btn{min-height:44px;min-width:44px;padding:6px 14px;font-size:1rem;border-color:transparent;background:transparent;border-radius:10px}
.dd-seg .dd-btn[aria-checked="true"]{background:rgba(233,117,31,.6);border-color:#ffd9a0;color:#fff4dc}
.dd-seg .dd-btn[aria-selected="true"]{background:rgba(233,117,31,.6);border-color:#ffd9a0;color:#fff4dc}
/* Narrow screens: rows holding a wide control (segmented / slider, marked "stack") put it on its own line at full width;
   switches and buttons stay beside their label so e.g. "Mute all" never wraps around its toggle. */
@media (max-width:520px){
 .dd-row--stack{flex-wrap:wrap;row-gap:.25rem}
 .dd-row--stack>.dd-row__label{flex:1 1 100%}
 .dd-row--stack>.dd-seg{flex:1 1 100%;display:flex}
 .dd-row--stack>.dd-seg .dd-btn{flex:1 1 0;padding-left:.5rem;padding-right:.5rem}
 .dd-row--stack>.dd-slider{max-width:none;flex:1 1 0}
}
.dd-key{min-width:96px}
.dd-key--wait{background:rgba(127,216,255,.22)!important;border-color:${UI.cool}!important;color:#fff}

@keyframes dd-slide{from{opacity:0;transform:translateX(22px)}to{opacity:1;transform:none}}
@keyframes dd-in{from{opacity:0;transform:translateY(14px)}to{opacity:1;transform:none}}
@keyframes dd-pop{0%{transform:scale(1)}35%{transform:scale(1.35)}100%{transform:scale(1)}}
@keyframes dd-bought{0%{box-shadow:0 0 0 0 rgba(255,210,62,.9)}100%{box-shadow:0 0 0 26px rgba(255,210,62,0)}}
@keyframes dd-flash{0%{background:rgba(255,210,62,.45)}100%{background:transparent}}
@keyframes dd-float{0%{opacity:0;transform:translateY(0)}15%{opacity:1}100%{opacity:0;transform:translateY(-34px)}}
@keyframes dd-bump{0%,100%{transform:scale(1)}40%{transform:scale(1.18)}}
@keyframes dd-glow{0%,100%{opacity:1}50%{opacity:.65}}
@keyframes dd-hud-invuln{0%,100%{opacity:.25}50%{opacity:.8}}
@keyframes dd-wait{0%,100%{opacity:1}50%{opacity:.55}}
.dd-in{animation:dd-in .45s cubic-bezier(.16,1,.3,1) both}
.dd-slide{animation:dd-slide .18s ease-out both}
.dd-pop{animation:dd-pop .55s cubic-bezier(.2,.9,.3,1.4)}
.dd-bought{animation:dd-bought .7s ease-out}
.dd-flash{animation:dd-flash .8s ease-out}
.dd-float{animation:dd-float 1.1s ease-out forwards;pointer-events:none}
.dd-bump{animation:dd-bump .4s ease-out}
.dd-glow{animation:dd-glow 1.6s ease-in-out infinite}
.dd-key--wait{animation:dd-wait 1s ease-in-out infinite}

/* Reduced motion: OS preference OR the in-game setting (<html data-rm="1">). */
@media (prefers-reduced-motion: reduce){
 .dd-root *,.dd-root *::before,.dd-root *::after{animation-duration:.001s!important;animation-iteration-count:1!important;transition-duration:.001s!important}
}
html[data-rf="1"] .dd-glow,html[data-rf="1"] .dd-key--wait{animation:none!important}
html[data-rm="1"] .dd-root *,html[data-rm="1"] .dd-root *::before,html[data-rm="1"] .dd-root *::after{animation-duration:.001s!important;animation-iteration-count:1!important;transition-duration:.001s!important}
`;

export function UIStyles() {
  return <style>{CSS}</style>;
}

export function Panel({ children, style, className = '', affordable, clear, ...aria }: { children: ReactNode; style?: CSSProperties; className?: string; affordable?: boolean; clear?: boolean } & React.HTMLAttributes<HTMLDivElement>) {
  return <div {...aria} className={`dd-panel ${clear ? 'dd-panel--clear' : ''} ${affordable ? 'dd-affordable' : ''} ${className}`} style={style}>{children}</div>;
}

export type ButtonSfx = 'select' | 'back' | 'buy' | 'none';

export interface BtnProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onClick'> {
  variant?: 'default' | 'primary' | 'gold' | 'ghost' | 'danger';
  small?: boolean;
  block?: boolean;
  /** When set the button stays focusable but inert (plays the "denied" blip; `title` is the reason). */
  disabled?: boolean;
  navId?: string;
  isDefault?: boolean;
  /** Sound on activation: select (default), back, buy ("denied" instead when onClick returns false), none. */
  sfx?: ButtonSfx;
  /** Return `false` to report a refused action (plays "denied" instead of the normal sound). */
  onClick?: () => void | boolean;
}

/** Focusable action button. Disabled buttons use aria-disabled so keyboard users can still land on them and read why. */
export function Button({ variant = 'default', small, block, disabled, navId, isDefault, sfx = 'select', onClick, className = '', children, ...rest }: BtnProps) {
  const cls = ['dd-btn', variant !== 'default' && `dd-btn--${variant}`, small && 'dd-btn--sm', block && 'dd-btn--block', className].filter(Boolean).join(' ');
  return (
    <button
      type="button"
      {...rest}
      className={cls}
      aria-disabled={disabled || undefined}
      data-nav=""
      data-nav-id={navId}
      data-nav-default={isDefault ? '' : undefined}
      onClick={() => {
        if (disabled) { if (sfx !== 'none') { uiSfx.denied(); haptics.error(); } return; }
        const r = onClick?.();
        if (sfx === 'none') return;
        if (r === false) { uiSfx.denied(); haptics.error(); }
        else if (sfx === 'buy') { uiSfx.buy(); haptics.success(); }
        else if (sfx === 'back') uiSfx.back();
        else uiSfx.select();
      }}
    >
      {children}
    </button>
  );
}

/** Square icon-only button. `label` is required (aria-label + tooltip). */
export function IconButton({ icon, label, size = 22, iconStyle, ...rest }: Omit<BtnProps, 'children' | 'aria-label'> & { icon: IconName; label: string; size?: number; iconStyle?: CSSProperties }) {
  return (
    <Button {...rest} className={`dd-btn--icon ${rest.className ?? ''}`} aria-label={label} title={rest.title ?? label}>
      <Icon name={icon} size={size} style={iconStyle} />
    </Button>
  );
}

export function GemAmount({ value, size = 18, prefix = '' }: { value: number; size?: number; prefix?: string }) {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, color: UI.gold }}>
      <Icon name="gem" size={size} /><Num>{prefix}{fmt(value)}</Num>
    </span>
  );
}

export function Pips({ level, max }: { level: number; max: number }) {
  return (
    <div className="dd-pips" role="img" aria-label={`Level ${level} of ${max}`}>
      {Array.from({ length: max }, (_, i) => <span key={i} className={`dd-pip ${i < level ? 'dd-pip--on' : ''}`} />)}
    </div>
  );
}

export function ProgressBar({ fraction, done }: { fraction: number; done?: boolean }) {
  return <div className={`dd-bar ${done ? 'dd-bar--done' : ''}`}><i style={{ width: `${Math.round(Math.max(0, Math.min(1, fraction)) * 100)}%` }} /></div>;
}

/** Gem bank chip; bumps when the value changes. `float` renders a transient "-N" above it. */
export function GemBank({ value, float }: { value: number; float?: { key: number; amount: number } | null }) {
  return (
    <div style={{ position: 'relative' }}>
      <div key={value} className="dd-chip dd-chip--gem dd-bump" aria-label={`Gem bank ${value}`} data-testid="gem-bank">
        <Icon name="gem" size={22} />
        <Num>{fmt(value)}</Num>
      </div>
      {float && (
        <span key={float.key} className="dd-float dd-num" style={{ position: 'absolute', right: 8, top: -6, color: UI.ember, fontSize: '1.375rem' }}>
          -{fmt(float.amount)}
        </span>
      )}
    </div>
  );
}

/** Standard sub-screen frame: header with back + title + bank, scrollable body. */
export function ScreenFrame({ title, icon, onBack, bank, float, children }: {
  title: string; icon: IconName; onBack: () => void; bank?: number; float?: { key: number; amount: number } | null; children: ReactNode;
}) {
  return (
    <div className="dd-slide" role="dialog" aria-modal="true" aria-label={title} style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', padding: 'max(12px, env(safe-area-inset-top)) max(16px, env(safe-area-inset-right)) max(12px, env(safe-area-inset-bottom)) max(16px, env(safe-area-inset-left))', background: 'linear-gradient(180deg, rgba(10,8,6,.84), rgba(10,8,6,.66))' }}>
      <div style={{ width: '100%', maxWidth: 1040, display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '8px 12px', marginBottom: 12 }}>
        <Button small sfx="back" onClick={onBack} aria-label="Back" navId="back"><Icon name="back" size={20} /><span>Back</span></Button>
        {/* wraps onto its own line at large system font sizes instead of truncating */}
        <h2 className="dd-display" style={{ margin: 0, fontSize: 'clamp(1.625rem, 5vw, 2.5rem)', display: 'flex', alignItems: 'center', gap: 10, flex: '1 1 9rem', minWidth: 0, lineHeight: 1 }}>
          <Icon name={icon} size={28} style={{ color: UI.ember, flex: 'none' }} /><span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{title}</span>
        </h2>
        {bank !== undefined && <GemBank value={bank} float={float} />}
      </div>
      <main className="dd-scroll" style={{ width: '100%', maxWidth: 1040, flex: 1, minHeight: 0, padding: '4px 4px 16px' }}>{children}</main>
      <div className="dd-label" style={{ paddingTop: 6, textAlign: 'center', opacity: .8 }}>Esc / B back</div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Settings widgets                                                    */
/* ------------------------------------------------------------------ */

export function Row({ label, hint, children, htmlFor, stack }: { label: ReactNode; hint?: ReactNode; children: ReactNode; htmlFor?: string; stack?: boolean }) {
  return (
    <div className={`dd-row ${stack ? 'dd-row--stack' : ''}`}>
      <div className="dd-row__label" id={htmlFor}>{label}{hint && <span className="dd-row__hint">{hint}</span>}</div>
      {children}
    </div>
  );
}

/**
 * Focusable slider (role=slider). Left/Right (or A/D, gamepad d-pad via useFocusNav "dd-adjust") step it;
 * pointer drag/tap sets it. Value range 0..1.
 */
export function Slider({ value, onChange, label, step = 0.1, format }: { value: number; onChange: (v: number) => void; label: string; step?: number; format?: (v: number) => string }) {
  const ref = useRef<HTMLDivElement>(null);
  const valRef = useRef(value);
  valRef.current = value;
  const cb = useRef(onChange);
  cb.current = onChange;
  const set = useCallback((v: number) => {
    const q = Math.round(Math.min(1, Math.max(0, v)) / step) * step;
    const nv = Math.round(q * 1000) / 1000;
    if (nv !== valRef.current) { valRef.current = nv; cb.current(nv); }
  }, [step]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const adj = (e: Event) => { set(valRef.current + (e as CustomEvent<number>).detail * step); uiSfx.move(); };
    el.addEventListener('dd-adjust', adj);
    return () => el.removeEventListener('dd-adjust', adj);
  }, [set, step]);

  const fromPointer = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    set((e.clientX - r.left) / r.width);
  };
  const shown = format ? format(value) : `${Math.round(value * 100)}%`;
  return (
    <>
      <div
        ref={ref} role="slider" tabIndex={0} className="dd-slider dd-focus" data-nav="" data-nav-adjust=""
        aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value * 100)} aria-valuetext={shown}
        onPointerDown={(e) => { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); fromPointer(e); }}
        onPointerMove={(e) => { if (e.buttons) fromPointer(e); }}
        onPointerUp={() => uiSfx.select()}
      >
        <div className="dd-slider__track">
          <div className="dd-slider__fill" style={{ width: `${value * 100}%` }} />
          <div className="dd-slider__thumb" style={{ left: `${value * 100}%` }} />
        </div>
      </div>
      <Num className="dd-slider__val">{shown}</Num>
    </>
  );
}

/** On/off switch (role=switch). */
export function Toggle({ value, onChange, label, onLabel = 'On', offLabel = 'Off' }: { value: boolean; onChange: (v: boolean) => void; label: string; onLabel?: string; offLabel?: string }) {
  return (
    <div className="dd-switch-wrap">
      <span className="dd-label" aria-hidden="true">{value ? onLabel : offLabel}</span>
      <button type="button" role="switch" aria-checked={value} aria-label={label} className="dd-switch dd-focus" data-nav="" onClick={() => { onChange(!value); uiSfx.select(); }} />
    </div>
  );
}

/** Radio-style segmented control. */
export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: { value: T; label: string; icon?: IconName }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="dd-seg" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <Button key={o.value} small role="radio" aria-checked={value === o.value} onClick={() => onChange(o.value)}>
          {o.icon && <Icon name={o.icon} size={18} />}{o.label}
        </Button>
      ))}
    </div>
  );
}

/** Small hook: transient "Copied"-style flag. */
export function useFlash(ms = 1600): [boolean, () => void] {
  const [on, setOn] = useState(false);
  const t = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(t.current), []);
  return [on, () => { setOn(true); clearTimeout(t.current); t.current = setTimeout(() => setOn(false), ms); }];
}
