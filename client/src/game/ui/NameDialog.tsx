/**
 * Leaderboard name prompt (modal dialog in the kit style).
 *
 * - live validation with checkPlayerName (shared with the server), max length PLAYER_NAME_MAX
 * - Enter / the phone keyboard's "Done" submits, Esc / "Not now" closes without saving
 * - phones: the dialog is laid out inside the *visual* viewport (visualViewport size + offset), so the
 *   on-screen keyboard never covers the input, and the field is scrolled into view when focused
 * - useFocusNav treats WASD/arrows as navigation, so it is told to stand down while the input has focus
 */
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { checkPlayerName, getPlayerName, PLAYER_NAME_MAX, setPlayerName } from '../net';
import { UI } from '../art/palette';
import { uiSfx } from '../audio';
import Icon from './icons';
import { Button, Num, UIStyles } from './kit';
import { useFocusNav } from './useFocusNav';
import { announce } from './announce';
import * as haptics from './haptics';

const CSS = `
.nd-wrap{position:fixed;left:0;top:var(--nd-top,0px);width:100%;height:var(--nd-h,100%);z-index:400;display:flex;align-items:center;justify-content:center;
 padding:max(12px,env(safe-area-inset-top)) max(12px,env(safe-area-inset-right)) max(12px,env(safe-area-inset-bottom)) max(12px,env(safe-area-inset-left));background:rgba(6,4,2,.74);overflow:hidden}
.nd-panel{width:100%;max-width:25rem;max-height:100%;overflow-y:auto;overscroll-behavior:contain;padding:1.25rem;display:flex;flex-direction:column;gap:.75rem}
.nd-input{appearance:none;width:100%;min-height:3.25rem;padding:.5rem .875rem;border-radius:.75rem;background:rgba(0,0,0,.5);border:2px solid rgba(255,214,150,.35);color:${UI.ink};
 font-family:'Inter',system-ui,sans-serif;font-weight:600;font-size:max(16px,1.25rem);letter-spacing:.01em;user-select:text;-webkit-user-select:text}
.nd-input::placeholder{color:${UI.inkDim};font-weight:500}
.nd-input:focus{outline:none;border-color:${UI.cool};box-shadow:0 0 0 4px rgba(127,216,255,.22)}
.nd-input[aria-invalid="true"]{border-color:#ff8a70}
.nd-msg{min-height:2.6em;font-size:.875rem;line-height:1.35;display:flex;gap:.5rem;align-items:flex-start}
.nd-actions{display:flex;gap:.625rem;flex-wrap:wrap}
.nd-actions>*{flex:1 1 7rem}
`;

/**
 * Keep an overlay inside the visual viewport. Returns inline CSS variables for `.nd-wrap`.
 * (Chrome/Android and iOS shrink visualViewport, not the layout viewport, when the keyboard opens.)
 */
function useVisualViewportVars(): React.CSSProperties {
  const [vars, setVars] = useState<Record<string, string>>({});
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const sync = () => setVars({ '--nd-top': `${Math.max(0, vv.offsetTop)}px`, '--nd-h': `${vv.height}px` });
    sync();
    vv.addEventListener('resize', sync);
    vv.addEventListener('scroll', sync);
    return () => { vv.removeEventListener('resize', sync); vv.removeEventListener('scroll', sync); };
  }, []);
  return vars as React.CSSProperties;
}

export interface NameDialogProps {
  /** Called when the dialog closes; `saved` is true if a valid name was stored. */
  onClose: (saved: boolean) => void;
  /** Heading + blurb (the game-over prompt and the settings editor word these differently). */
  title?: string;
  blurb?: string;
  cancelLabel?: string;
  /** Opened without a direct tap (e.g. after a run): do not pop the phone keyboard up by itself. */
  quiet?: boolean;
}

export function describeNameProblem(reason: 'invalid' | 'blocked'): string {
  return reason === 'blocked'
    ? "That name isn't allowed. Please pick another."
    : `Use 1–${PLAYER_NAME_MAX} letters, numbers, spaces, _ or -.`;
}

export default function NameDialog({ onClose, title = 'Your name', blurb = 'Shown next to your score on the leaderboards.', cancelLabel = 'Cancel', quiet }: NameDialogProps) {
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState(() => getPlayerName() ?? '');
  const [touched, setTouched] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const vars = useVisualViewportVars();
  const titleId = useId();
  const msgId = useId();

  const check = checkPlayerName(value);
  const empty = value.trim().length === 0;
  const showProblem = !check.ok && (touched || submitError !== null) && !empty;
  const message = submitError ?? (showProblem && !check.ok ? describeNameProblem(check.reason) : null);

  const close = useCallback((saved: boolean) => onClose(saved), [onClose]);
  const cancel = useCallback(() => close(false), [close]);

  const submit = () => {
    setTouched(true);
    const c = checkPlayerName(value);
    if (!c.ok) {
      setSubmitError(empty ? 'Type a name first.' : describeNameProblem(c.reason));
      uiSfx.denied();
      haptics.error();
      input.current?.focus();
      return false;
    }
    const r = setPlayerName(c.name);
    if (!r.ok) { setSubmitError(describeNameProblem(r.reason)); return false; }
    announce(`Name saved as ${r.name}.`);
    uiSfx.buy();
    haptics.success();
    close(true);
    return true;
  };

  useFocusNav({
    root, onBack: cancel,
    defaultSelector: quiet && window.matchMedia?.('(pointer: coarse)').matches ? '[data-nav-id="name-save"]' : '#nd-input',
    isCapturing: () => document.activeElement === input.current,
  });

  // Keep the field visible when the keyboard opens (the visual viewport shrinks) or the viewport rotates.
  useEffect(() => {
    const el = input.current;
    const vv = window.visualViewport;
    if (!el) return;
    const reveal = () => { if (document.activeElement === el) el.scrollIntoView({ block: 'center', behavior: 'auto' }); };
    el.addEventListener('focus', () => setTimeout(reveal, 250));
    vv?.addEventListener('resize', reveal);
    return () => vv?.removeEventListener('resize', reveal);
  }, []);

  // Tab stays inside the dialog (useFocusNav steps aside while typing).
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); uiSfx.back(); cancel(); return; }
    if (e.key !== 'Tab' || !root.current) return;
    const f = Array.from(root.current.querySelectorAll<HTMLElement>('input,button,[data-nav]')).filter((x) => x.offsetParent !== null);
    if (!f.length) return;
    const first = f[0];
    const last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  };

  const ok = check.ok;
  return (
    <div className="nd-wrap" style={vars} onKeyDown={onKeyDown}>
      <UIStyles />
      <style>{CSS}</style>
      <div ref={root} className="dd-root" style={{ position: 'static', display: 'contents' }}>
        <form className="dd-panel nd-panel dd-in" role="dialog" aria-modal="true" aria-labelledby={titleId}
          onSubmit={(e) => { e.preventDefault(); submit(); }}>
          <h2 id={titleId} className="dd-display" style={{ margin: 0, fontSize: '1.875rem', lineHeight: 1.05, display: 'flex', gap: '.625rem', alignItems: 'center' }}>
            <Icon name="trophy" size={26} style={{ color: UI.gold }} />{title}
          </h2>
          <p className="dd-dim" style={{ margin: 0, fontSize: '.9375rem', lineHeight: 1.4 }}>{blurb}</p>
          <div>
            <label htmlFor="nd-input" className="dd-label" style={{ display: 'block', marginBottom: '.375rem' }}>Player name</label>
            <input
              id="nd-input" ref={input} className="nd-input dd-focus" data-nav="" type="text" value={value} maxLength={PLAYER_NAME_MAX}
              placeholder="e.g. DeepDigger" autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false} enterKeyHint="done" inputMode="text"
              aria-invalid={showProblem && !ok ? true : undefined} aria-describedby={msgId}
              onChange={(e) => { setValue(e.target.value); setTouched(true); setSubmitError(null); }}
            />
            <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '.25rem' }} className="dd-dim">
              <span className="dd-label" style={{ letterSpacing: '.04em', textTransform: 'none' }}>Letters, numbers, space, _ and -</span>
              <Num style={{ fontSize: '.75rem', color: value.length >= PLAYER_NAME_MAX ? UI.gold : UI.inkDim }} aria-label={`${value.length} of ${PLAYER_NAME_MAX} characters`}>{value.length}/{PLAYER_NAME_MAX}</Num>
            </div>
          </div>
          <div id={msgId} className="nd-msg" role="status" aria-live="polite">
            {message ? (
              <><Icon name="warning" size={18} style={{ color: '#ff9a86', marginTop: 1 }} /><span style={{ color: '#ffb3a3' }}>{message}</span></>
            ) : ok && !empty ? (
              <><Icon name="check" size={18} style={{ color: UI.good, marginTop: 1 }} /><span style={{ color: UI.good }}>
                {value.trim() === check.name ? 'Looks good.' : <>Will appear as <b>{check.name}</b>.</>}
              </span></>
            ) : <span className="dd-dim">Pick something short. You can change it later in Settings.</span>}
          </div>
          <div className="nd-actions">
            <Button variant="primary" navId="name-save" sfx="none" style={{ fontSize: '1.375rem', minHeight: '3.25rem' }}
              onClick={() => { submit(); }}>
              <Icon name="check" size={22} /> Save
            </Button>
            <Button navId="name-cancel" sfx="back" onClick={cancel} style={{ minHeight: '3.25rem' }}>{cancelLabel}</Button>
          </div>
        </form>
      </div>
    </div>
  );
}
