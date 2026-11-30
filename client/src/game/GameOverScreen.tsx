import { useState, useEffect, useRef, useCallback, type CSSProperties, type ReactNode } from 'react';
import { useGameStore } from './useGameStore';
import { startRun } from './session';
import { startMusic } from './audio';
import { enterImmersive } from './ui/native';
import { describeMission } from './meta';
import { UI } from './art/palette';
import Icon from './ui/icons';
import { Button, GemAmount, Num, Panel, UIStyles, fmt, useFlash } from './ui/kit';
import { useFocusNav } from './ui/useFocusNav';
import { useSettings } from './ui/settingsStore';
import { announce } from './ui/announce';
import * as haptics from './ui/haptics';

/** Count up from 0 to `target` (instant with reduced motion). */
function useCountUp(target: number, run: boolean, instant: boolean, ms = 900) {
  const [v, setV] = useState(0);
  useEffect(() => {
    if (!run) return;
    if (instant) { setV(target); return; }
    let raf = 0;
    const t0 = performance.now();
    const step = (t: number) => {
      const p = Math.min(1, (t - t0) / ms);
      setV(Math.round(target * (1 - (1 - p) ** 3)));
      if (p < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target, run, instant, ms]);
  return v;
}

/** Copy text to the clipboard (async API with a textarea/execCommand fallback). Resolves to success. */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch { /* fall through to the legacy path */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0;pointer-events:none';
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

const GUARD_MS = 800;
/** Reveal timeline (ms after mount): score count-up, then stats + badges, then rewards + buttons. */
const T_SCORE = 100;
const T_STATS = 1100;
const T_REWARDS = 1750;

export default function GameOverScreen() {
  const [stage, setStage] = useState<'flash' | 'in' | 'ready'>('flash');
  const [step, setStep] = useState(0); // 0 nothing, 1 score, 2 stats/badges, 3 rewards + actions (done)
  const root = useRef<HTMLDivElement>(null);
  const summary = useGameStore((s) => s.lastRunSummary);
  const fbScore = useGameStore((s) => s.score);
  const fbDepth = useGameStore((s) => s.depth);
  const fbGems = useGameStore((s) => s.gems);
  const fbCombo = useGameStore((s) => s.bestCombo);
  const fallback = { score: fbScore, depth: fbDepth, gems: fbGems, bestCombo: fbCombo };
  const meta = useGameStore((s) => s.meta);
  const restart = useGameStore((s) => s.restart);
  const setMenuTransition = useGameStore((s) => s.setMenuTransition);
  const reduced = useSettings((s) => s.reducedMotion);
  const doneRef = useRef(false);
  const [copied, flashCopied] = useFlash();
  const [copyFailed, setCopyFailed] = useState(false);

  useEffect(() => {
    const t1 = setTimeout(() => setStage('in'), 100);
    const t2 = setTimeout(() => setStage('ready'), GUARD_MS);
    return () => { clearTimeout(t1); clearTimeout(t2); };
  }, []);
  const ready = stage === 'ready';

  // Staged reveal timers.
  useEffect(() => {
    if (reduced) { setStep(3); return; }
    const ts = [setTimeout(() => setStep((s) => Math.max(s, 1)), T_SCORE), setTimeout(() => setStep((s) => Math.max(s, 2)), T_STATS), setTimeout(() => setStep(3), T_REWARDS)];
    return () => ts.forEach(clearTimeout);
  }, [reduced]);

  // Any press after the guard skips the remaining reveal (and is swallowed so it cannot also activate a button).
  useEffect(() => {
    if (!ready || step >= 3) return;
    const skip = (e: Event) => { e.preventDefault(); e.stopPropagation(); setStep(3); };
    let raf = 0;
    let armed = false; // wait for gamepad buttons to be released first
    const poll = () => {
      const gp = Array.from(navigator.getGamepads?.() ?? []).find((g) => !!g);
      const down = !!gp?.buttons.some((b) => b.pressed);
      if (down && armed) { setStep(3); return; }
      if (!down) armed = true;
      raf = requestAnimationFrame(poll);
    };
    raf = requestAnimationFrame(poll);
    window.addEventListener('keydown', skip, true);
    window.addEventListener('pointerdown', skip, true);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('keydown', skip, true);
      window.removeEventListener('pointerdown', skip, true);
    };
  }, [ready, step]);

  const done = step >= 3;
  useEffect(() => {
    if (!done) return;
    const bits = [`Game over. Score ${fmt(summary?.score ?? Math.floor(fbScore))}.`];
    if (summary?.newBestScore) bits.push('New best.');
    for (const m of summary?.missionsCompleted ?? []) bits.push(`Mission complete: ${describeMission(m)}.`);
    announce(bits.join(' '));
    if (summary?.newBestScore || (summary?.missionsCompleted.length ?? 0) > 0) haptics.success();
  }, [done]); // eslint-disable-line react-hooks/exhaustive-deps
  const interactive = ready && done;

  const mode = summary?.mode ?? 'normal';
  const daily = mode === 'daily';
  const score = summary?.score ?? Math.floor(fallback.score);
  const depth = summary?.depth ?? Math.floor(fallback.depth);
  const bestCombo = summary?.bestCombo ?? fallback.bestCombo;
  const gemsEarned = summary?.gemsEarned ?? fallback.gems;
  const counted = useCountUp(score, step >= 1, reduced);
  const shownScore = done ? score : counted;

  const playAgain = useCallback(() => {
    if (doneRef.current || !interactive) return;
    doneRef.current = true;
    enterImmersive();
    startRun({ mode });
    startMusic();
    restart();
    setMenuTransition(1); // same dig-in cinematic as the menu's PLAY
  }, [interactive, mode, restart, setMenuTransition]);

  const toMenu = useCallback(() => {
    if (doneRef.current || !interactive) return;
    doneRef.current = true;
    restart();
  }, [interactive, restart]);

  useFocusNav({ root, enabled: interactive, onBack: toMenu });

  const share = async () => {
    const lines = [
      `DIG DOWN: ${fmt(score)} points, ${fmt(depth)}m deep${bestCombo > 1 ? `, best combo x${fmt(bestCombo)}` : ''}`,
      daily && summary?.dailyDate ? `Daily challenge ${summary.dailyDate}` : '',
    ].filter(Boolean);
    const ok = await copyText(lines.join('\n'));
    setCopyFailed(!ok);
    flashCopied();
  };

  const badges: string[] = [];
  if (summary?.newBestScore) badges.push(daily ? 'New best score today' : 'New best score');
  if (summary?.newBestDepth) badges.push(daily ? 'New best depth today' : 'New best depth');
  const missions = summary?.missionsCompleted ?? [];
  const unlocks = summary?.newUnlocks ?? [];
  const reveal = (n: number): CSSProperties => ({ opacity: step >= n ? 1 : 0, transform: step >= n ? 'none' : 'translateY(12px)', transition: 'opacity .45s ease, transform .45s cubic-bezier(.16,1,.3,1)' });

  return (
    <>
      <UIStyles />
      <div style={{ position: 'absolute', inset: 0, background: 'rgba(180,30,10,0.3)', opacity: stage === 'flash' ? 1 : 0, transition: 'opacity 0.4s ease-out', pointerEvents: 'none', zIndex: 99 }} />
      <div ref={root} className="dd-root" role="dialog" aria-modal="true" aria-label="Game over" style={{ zIndex: 100, background: 'rgba(10,6,4,0.84)', backdropFilter: 'blur(8px)', WebkitBackdropFilter: 'blur(8px)', opacity: stage !== 'flash' ? 1 : 0, transition: 'opacity 0.8s ease', display: 'flex', flexDirection: 'column', alignItems: 'center', pointerEvents: ready ? 'auto' : 'none' }}>
        <div className="dd-scroll" style={{ flex: 1, minHeight: 0, width: '100%', display: 'flex', padding: 'max(16px, env(safe-area-inset-top)) 16px 8px' }}>
          <div style={{ margin: 'auto', width: '100%', maxWidth: 560, display: 'flex', flexDirection: 'column', gap: 14, alignItems: 'center' }}>
            <div style={{ textAlign: 'center' }}>
              <h2 className="dd-sr">Game over</h2>
              {daily ? (
                <div className="dd-label" style={{ color: UI.cool, display: 'inline-flex', gap: 8, alignItems: 'center' }}><Icon name="calendar" size={14} /> Daily challenge · <Num style={{ fontWeight: 600 }}>{summary?.dailyDate}</Num></div>
              ) : (
                <div className="dd-label" style={{ color: '#ff9a86' }}>You dug too deep</div>
              )}
              <Num className="dd-ts" style={{ display: 'block', fontSize: 'clamp(54px, 15vw, 88px)', fontWeight: 800, lineHeight: 1, marginTop: 6, textShadow: '0 0 40px rgba(255,90,40,.35), 0 2px 6px rgba(0,0,0,.8)' }}><span data-testid="final-score">{fmt(shownScore)}</span></Num>
              <div className="dd-label">Score</div>
              <div style={{ minHeight: badges.length ? 44 : 0, ...reveal(2) }}>
                {badges.length > 0 && (
                  <div style={{ display: 'flex', gap: 8, justifyContent: 'center', flexWrap: 'wrap', marginTop: 10 }}>
                    {badges.map((b) => (
                      <span key={b} className="dd-chip dd-chip--gem dd-glow" style={{ fontSize: 14, minHeight: 32 }}><Icon name="star" size={16} />{b}</span>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <Panel style={{ width: '100%', padding: 16, ...reveal(2) }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 8, textAlign: 'center' }}>
                <Stat label="Depth" value={`${fmt(depth)}m`} />
                <Stat label="Best combo" value={`x${fmt(bestCombo)}`} color={UI.ember} />
                <Stat label="Gems" value={fmt(gemsEarned)} color={UI.gold} />
              </div>
              {summary && (
                <div style={{ marginTop: 14, paddingTop: 12, borderTop: `1px solid ${UI.panelBorder}`, display: 'flex', flexDirection: 'column', gap: 6, fontSize: 14, ...reveal(3) }}>
                  <Line label="Gems collected" value={<GemAmount value={summary.gemsCollected} size={15} />} />
                  {summary.gemBonus > 0 && <Line label="Gem Polish bonus" value={<GemAmount value={summary.gemBonus} size={15} prefix="+" />} />}
                  {summary.missionRewardGems > 0 && <Line label="Mission rewards" value={<GemAmount value={summary.missionRewardGems} size={15} prefix="+" />} />}
                  <Line label="Gem bank" value={<GemAmount value={summary.totalGems} size={15} />} strong />
                </div>
              )}
            </Panel>

            <div style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: 14, alignItems: 'center', ...reveal(3) }}>
              {daily ? (
                <Panel style={{ width: '100%', padding: 14 }}>
                  <div className="dd-label" style={{ marginBottom: 8 }}>Today's daily</div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 8, textAlign: 'center' }}>
                    <Stat label="Best score" value={fmt(summary?.daily?.bestScore ?? meta.daily.bestScore)} small />
                    <Stat label="Best depth" value={`${fmt(summary?.daily?.bestDepth ?? meta.daily.bestDepth)}m`} small />
                    <Stat label="Attempts" value={fmt(summary?.daily?.attempts ?? meta.daily.attempts)} small />
                  </div>
                </Panel>
              ) : (
                <div className="dd-dim" style={{ fontSize: 13 }}>Best: <Num style={{ color: UI.ink }}>{fmt(meta.bestScore)}</Num> points · <Num style={{ color: UI.ink }}>{fmt(meta.bestDepth)}m</Num></div>
              )}

              {missions.length > 0 && (
                <Panel style={{ width: '100%', padding: 14, borderColor: 'rgba(109,255,138,.5)' }}>
                  <div className="dd-label" style={{ color: UI.good, marginBottom: 8 }}>Missions completed</div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {missions.map((m) => (
                      <div key={m.id} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                        <Icon name="check" size={18} style={{ color: UI.good }} />
                        <span style={{ flex: 1, fontSize: 14, fontWeight: 600 }}>{describeMission(m)}</span>
                        <GemAmount value={m.reward} size={15} prefix="+" />
                      </div>
                    ))}
                  </div>
                </Panel>
              )}

              {unlocks.length > 0 && (
                <Panel style={{ width: '100%', padding: 14, borderColor: 'rgba(255,210,62,.6)' }}>
                  <div className="dd-label" style={{ color: UI.gold, marginBottom: 8 }}>New unlock{unlocks.length > 1 ? 's' : ''}</div>
                  {unlocks.map((u) => (
                    <div key={u.id} style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 15 }}>
                      <Icon name="sparkle" size={18} style={{ color: UI.gold }} />
                      <span className="dd-display" style={{ fontSize: 20 }}>{u.name}</span>
                      <span className="dd-dim" style={{ fontSize: 12 }}>{u.kind === 'skin' ? 'skin' : 'trail'}</span>
                    </div>
                  ))}
                </Panel>
              )}
            </div>

            <div style={{ display: 'flex', gap: 12, width: '100%', flexWrap: 'wrap', justifyContent: 'center', paddingTop: 4, ...reveal(3), pointerEvents: interactive ? 'auto' : 'none' }}>
              <Button variant="primary" navId="again" isDefault onClick={playAgain} style={{ flex: '2 1 150px', whiteSpace: 'nowrap' }}><Icon name="refresh" size={22} /> Play again</Button>
              <Button navId="menu" sfx="back" onClick={toMenu} style={{ flex: '1 1 110px', minHeight: 62 }}><Icon name="menu" size={20} /> Menu</Button>
              <Button navId="share" block small variant="ghost" onClick={() => { void share(); }} aria-label="Copy result to clipboard">
                <Icon name={copied && !copyFailed ? 'check' : 'share'} size={18} /> {copied ? (copyFailed ? 'Copy failed' : 'Copied') : 'Share result'}
              </Button>
              <span role="status" aria-live="polite" className="dd-sr">{copied ? (copyFailed ? 'Copy failed' : 'Result copied to clipboard') : ''}</span>
            </div>
          </div>
        </div>
        <div className="dd-label" style={{ padding: '0 12px 10px', opacity: .8 }}>{done ? 'Enter play again · Esc menu' : 'Press any key to skip'}</div>
      </div>
    </>
  );
}

function Stat({ label, value, color, small }: { label: string; value: string; color?: string; small?: boolean }) {
  return (
    <div>
      <div className="dd-label" style={{ fontSize: 10.5, marginBottom: 4 }}>{label}</div>
      <Num style={{ display: 'block', fontSize: small ? 22 : 30, color: color ?? UI.ink, lineHeight: 1.1, fontWeight: 800 }}>{value}</Num>
    </div>
  );
}

function Line({ label, value, strong }: { label: string; value: ReactNode; strong?: boolean }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontWeight: strong ? 700 : 500 }}>
      <span className="dd-dim">{label}</span>{value}
    </div>
  );
}
