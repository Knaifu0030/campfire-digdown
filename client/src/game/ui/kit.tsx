/** Shared styling + small components for the menu screens (panel, button, chips, pips, bars). */
import type { ButtonHTMLAttributes, CSSProperties, ReactNode } from 'react';
import { UI } from '../art/palette';
import Icon from './icons';

export const DISPLAY = "'Pirata One', 'Inter', sans-serif";
export const BODY = "'Inter', system-ui, sans-serif";

export const fmt = (n: number) => Math.floor(n).toLocaleString('en-US');

const CSS = `
.dd-root{position:absolute;inset:0;font-family:${BODY};color:${UI.ink};-webkit-font-smoothing:antialiased;touch-action:manipulation}
.dd-root *{box-sizing:border-box}
.dd-display{font-family:${DISPLAY};font-weight:400;letter-spacing:.06em}
.dd-panel{background:${UI.panel};border:1px solid ${UI.panelBorder};border-radius:16px;backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);box-shadow:0 10px 40px rgba(0,0,0,.45)}
.dd-label{font-size:11px;letter-spacing:.16em;text-transform:uppercase;color:${UI.inkDim};font-weight:600}
.dd-dim{color:${UI.inkDim}}
.dd-scroll{overflow-y:auto;overflow-x:hidden;-webkit-overflow-scrolling:touch;overscroll-behavior:contain;scrollbar-width:thin;scrollbar-color:rgba(255,214,150,.3) transparent}

.dd-btn{appearance:none;display:inline-flex;align-items:center;justify-content:center;gap:10px;min-height:48px;padding:10px 22px;border-radius:12px;
 font-family:${DISPLAY};font-size:20px;letter-spacing:.1em;text-transform:uppercase;color:${UI.ink};cursor:pointer;text-align:center;
 background:rgba(255,214,150,.10);border:1px solid rgba(255,214,150,.3);transition:transform .15s,background .15s,border-color .15s,box-shadow .15s;
 text-shadow:0 1px 6px rgba(0,0,0,.6);touch-action:manipulation;-webkit-tap-highlight-color:transparent;user-select:none}
.dd-btn:hover{background:rgba(255,214,150,.2);border-color:rgba(255,214,150,.55);transform:translateY(-1px)}
.dd-btn:active{transform:translateY(1px) scale(.985)}
.dd-btn--primary{background:linear-gradient(180deg,#ffb04a,#e9751f);border-color:#ffd9a0;color:#2a1405;text-shadow:none;font-size:28px;min-height:62px;box-shadow:0 0 28px rgba(255,138,60,.35)}
.dd-btn--primary:hover{background:linear-gradient(180deg,#ffc069,#f4832b);border-color:#fff0cf}
.dd-btn--gold{background:rgba(255,210,62,.16);border-color:rgba(255,210,62,.6);color:${UI.gold}}
.dd-btn--gold:hover{background:rgba(255,210,62,.28);border-color:${UI.gold}}
.dd-btn--ghost{background:rgba(0,0,0,.3);border-color:rgba(255,214,150,.18)}
.dd-btn--sm{min-height:44px;padding:8px 16px;font-size:17px}
.dd-btn--block{width:100%}
.dd-btn[aria-disabled="true"]{opacity:.5;cursor:not-allowed;background:rgba(0,0,0,.25);border-color:rgba(255,214,150,.15);color:${UI.inkDim};transform:none;box-shadow:none}
.dd-btn[aria-disabled="true"]:hover{background:rgba(0,0,0,.25);transform:none}
.dd-btn--busy{opacity:.6}

/* Focus ring: only for keyboard / gamepad input (html[data-input="kbd"]). */
.dd-btn:focus{outline:none}
html[data-input="kbd"] .dd-btn:focus,html[data-input="kbd"] .dd-focus:focus{outline:3px solid ${UI.cool};outline-offset:3px;box-shadow:0 0 0 6px rgba(127,216,255,.22),0 0 24px rgba(127,216,255,.45);z-index:2;position:relative}

.dd-chip{display:inline-flex;align-items:center;gap:8px;padding:6px 14px;min-height:40px;border-radius:999px;background:rgba(0,0,0,.45);border:1px solid rgba(255,214,150,.22);backdrop-filter:blur(8px);font-family:${DISPLAY};font-size:22px;letter-spacing:.04em}
.dd-chip--gem{color:${UI.gold};border-color:rgba(255,210,62,.4)}

.dd-pips{display:flex;gap:5px}
.dd-pip{width:18px;height:9px;border-radius:3px;background:rgba(255,255,255,.1);border:1px solid rgba(255,214,150,.25)}
.dd-pip--on{background:linear-gradient(180deg,#ffe27a,#ffb02e);border-color:#ffe9a8;box-shadow:0 0 8px rgba(255,200,60,.5)}

.dd-bar{height:10px;border-radius:6px;background:rgba(0,0,0,.45);border:1px solid rgba(255,214,150,.2);overflow:hidden}
.dd-bar>i{display:block;height:100%;border-radius:6px;background:linear-gradient(90deg,#ff8a3c,#ffd23e);transition:width .6s cubic-bezier(.2,.8,.2,1)}
.dd-bar--done>i{background:linear-gradient(90deg,#4ed36d,#6dff8a)}

.dd-affordable{border-color:rgba(255,210,62,.7)!important;box-shadow:0 0 0 1px rgba(255,210,62,.25),0 0 26px rgba(255,200,60,.18),0 10px 40px rgba(0,0,0,.45)!important}

@keyframes dd-in{from{opacity:0;transform:translateY(14px)}to{opacity:1;transform:none}}
@keyframes dd-pop{0%{transform:scale(1)}35%{transform:scale(1.35)}100%{transform:scale(1)}}
@keyframes dd-bought{0%{box-shadow:0 0 0 0 rgba(255,210,62,.9)}100%{box-shadow:0 0 0 26px rgba(255,210,62,0)}}
@keyframes dd-flash{0%{background:rgba(255,210,62,.45)}100%{background:transparent}}
@keyframes dd-float{0%{opacity:0;transform:translateY(0)}15%{opacity:1}100%{opacity:0;transform:translateY(-34px)}}
@keyframes dd-bump{0%,100%{transform:scale(1)}40%{transform:scale(1.18)}}
@keyframes dd-glow{0%,100%{opacity:1}50%{opacity:.65}}
@keyframes dd-hud-invuln{0%,100%{opacity:.25}50%{opacity:.8}}
.dd-in{animation:dd-in .45s cubic-bezier(.16,1,.3,1) both}
.dd-pop{animation:dd-pop .55s cubic-bezier(.2,.9,.3,1.4)}
.dd-bought{animation:dd-bought .7s ease-out}
.dd-flash{animation:dd-flash .8s ease-out}
.dd-float{animation:dd-float 1.1s ease-out forwards;pointer-events:none}
.dd-bump{animation:dd-bump .4s ease-out}
.dd-glow{animation:dd-glow 1.6s ease-in-out infinite}

@media (prefers-reduced-motion: reduce){
 .dd-root *,.dd-root *::before,.dd-root *::after{animation-duration:.001s!important;animation-iteration-count:1!important;transition-duration:.001s!important}
}
`;

export function UIStyles() {
  return <style>{CSS}</style>;
}

export function Panel({ children, style, className = '', affordable }: { children: ReactNode; style?: CSSProperties; className?: string; affordable?: boolean }) {
  return <div className={`dd-panel ${affordable ? 'dd-affordable' : ''} ${className}`} style={style}>{children}</div>;
}

export interface BtnProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onClick'> {
  variant?: 'default' | 'primary' | 'gold' | 'ghost';
  small?: boolean;
  block?: boolean;
  /** When set the button stays focusable but inert (shows `title` as the reason). */
  disabled?: boolean;
  navId?: string;
  isDefault?: boolean;
  onClick?: () => void;
}

/** Focusable action button. Disabled buttons use aria-disabled so keyboard users can still land on them and read why. */
export function Button({ variant = 'default', small, block, disabled, navId, isDefault, onClick, className = '', children, ...rest }: BtnProps) {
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
      onClick={() => { if (!disabled) onClick?.(); }}
    >
      {children}
    </button>
  );
}

export function GemAmount({ value, size = 18, prefix = '' }: { value: number; size?: number; prefix?: string }) {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, color: UI.gold, fontVariantNumeric: 'tabular-nums' }}>
      <Icon name="gem" size={size} />{prefix}{fmt(value)}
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
        <span style={{ fontVariantNumeric: 'tabular-nums' }}>{fmt(value)}</span>
      </div>
      {float && (
        <span key={float.key} className="dd-float dd-display" style={{ position: 'absolute', right: 8, top: -6, color: UI.ember, fontSize: 22 }}>
          -{fmt(float.amount)}
        </span>
      )}
    </div>
  );
}

/** Standard sub-screen frame: header with back + title + bank, scrollable body. */
export function ScreenFrame({ title, icon, onBack, bank, float, children }: {
  title: string; icon: Parameters<typeof Icon>[0]['name']; onBack: () => void; bank: number; float?: { key: number; amount: number } | null; children: ReactNode;
}) {
  return (
    <div className="dd-in" style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', padding: 'max(12px, env(safe-area-inset-top)) 16px 12px', background: 'linear-gradient(180deg, rgba(10,8,6,.78), rgba(10,8,6,.55))' }}>
      <div style={{ width: '100%', maxWidth: 1040, display: 'flex', alignItems: 'center', gap: 12, marginBottom: 12 }}>
        <Button small onClick={onBack} aria-label="Back to menu" navId="back"><Icon name="back" size={20} /><span>Back</span></Button>
        <h2 className="dd-display" style={{ margin: 0, fontSize: 'clamp(26px, 5vw, 40px)', display: 'flex', alignItems: 'center', gap: 10, flex: 1, minWidth: 0, lineHeight: 1 }}>
          <Icon name={icon} size={28} style={{ color: UI.ember }} />{title}
        </h2>
        <GemBank value={bank} float={float} />
      </div>
      <div className="dd-scroll" style={{ width: '100%', maxWidth: 1040, flex: 1, minHeight: 0, padding: '4px 4px 16px' }}>{children}</div>
      <div className="dd-label" style={{ paddingTop: 6, textAlign: 'center', opacity: .7 }}>Esc / B back</div>
    </div>
  );
}
