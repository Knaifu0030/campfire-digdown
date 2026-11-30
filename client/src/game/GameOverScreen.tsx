import { useState, useEffect, useRef, useCallback } from 'react';
import { useGameStore } from './useGameStore';
import { startRun } from './session';
import { startMusic } from './audio';
import { describeMission } from './meta';
import { UI } from './art/palette';
import Icon from './ui/icons';
import { Button, GemAmount, Panel, UIStyles, DISPLAY, fmt } from './ui/kit';
import { useFocusNav } from './ui/useFocusNav';

/** Count up from 0 to `target` (instant with reduced motion). */
function useCountUp(target: number, run: boolean, ms = 900) {
  const [v, setV] = useState(0);
  useEffect(() => {
    if (!run) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) { setV(target); return; }
    let raf = 0;
    const t0 = performance.now();
    const step = (t: number) => {
      const p = Math.min(1, (t - t0) / ms);
      setV(Math.round(target * (1 - (1 - p) ** 3)));
      if (p < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target, run, ms]);
  return v;
}

export default function GameOverScreen() {
  const [stage, setStage] = useState<'flash' | 'in' | 'ready'>('flash');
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
  const doneRef = useRef(false);

  useEffect(() => {
    const t1 = setTimeout(() => setStage('in'), 100);
    const t2 = setTimeout(() => setStage('ready'), 800);
    return () => { clearTimeout(t1); clearTimeout(t2); };
  }, []);
  const ready = stage === 'ready';

  const mode = summary?.mode ?? 'normal';
  const daily = mode === 'daily';
  const score = summary?.score ?? Math.floor(fallback.score);
  const depth = summary?.depth ?? Math.floor(fallback.depth);
  const bestCombo = summary?.bestCombo ?? fallback.bestCombo;
  const shownScore = useCountUp(score, ready);

  const playAgain = useCallback(() => {
    if (doneRef.current || !ready) return;
    doneRef.current = true;
    startRun({ mode });
    startMusic();
    restart();
    setMenuTransition(1); // same dig-in cinematic as the menu's PLAY
  }, [ready, mode, restart, setMenuTransition]);

  const toMenu = useCallback(() => {
    if (doneRef.current || !ready) return;
    doneRef.current = true;
    restart();
  }, [ready, restart]);

  useFocusNav({ root, enabled: ready, onBack: toMenu });

  const badges: string[] = [];
  if (summary?.newBestScore) badges.push(daily ? "New best score today" : 'New best score');
  if (summary?.newBestDepth) badges.push(daily ? "New best depth today" : 'New best depth');
  const missions = summary?.missionsCompleted ?? [];
  const unlocks = summary?.newUnlocks ?? [];
  let delay = 0;
  const next = () => (delay += 140);

  return (
    <>
      <UIStyles />
      <div style={{ position: 'absolute', inset: 0, background: 'rgba(180,30,10,0.3)', opacity: stage === 'flash' ? 1 : 0, transition: 'opacity 0.4s ease-out', pointerEvents: 'none', zIndex: 99 }} />
      <div ref={root} className="dd-root" style={{ zIndex: 100, background: 'rgba(10,6,4,0.82)', backdropFilter: 'blur(8px)', opacity: stage !== 'flash' ? 1 : 0, transition: 'opacity 0.8s ease', display: 'flex', flexDirection: 'column', alignItems: 'center', pointerEvents: ready ? 'auto' : 'none' }}>
        <div className="dd-scroll" style={{ flex: 1, minHeight: 0, width: '100%', display: 'flex', padding: '16px 16px 8px' }}>
          <div style={{ margin: 'auto', width: '100%', maxWidth: 560, display: 'flex', flexDirection: 'column', gap: 14, alignItems: 'center' }}>
            <div style={{ textAlign: 'center' }}>
              {daily ? (
                <div className="dd-label" style={{ color: UI.cool, display: 'inline-flex', gap: 8, alignItems: 'center' }}><Icon name="calendar" size={14} /> Daily challenge · {summary?.dailyDate}</div>
              ) : (
                <div className="dd-label" style={{ color: 'rgba(255,120,100,.85)' }}>You dug too deep</div>
              )}
              <div className="dd-display" style={{ fontSize: 'clamp(56px, 16vw, 88px)', lineHeight: 1, marginTop: 6, textShadow: '0 0 40px rgba(255,90,40,.35)', fontVariantNumeric: 'tabular-nums' }} data-testid="final-score">{fmt(shownScore)}</div>
              <div className="dd-label">Score</div>
              {badges.length > 0 && (
                <div style={{ display: 'flex', gap: 8, justifyContent: 'center', flexWrap: 'wrap', marginTop: 10 }}>
                  {badges.map((b) => (
                    <span key={b} className="dd-chip dd-chip--gem dd-glow" style={{ fontSize: 15, minHeight: 32 }}><Icon name="star" size={16} />{b}</span>
                  ))}
                </div>
              )}
            </div>

            <Panel style={{ width: '100%', padding: 16 }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 8, textAlign: 'center' }}>
                <Stat label="Depth" value={`${fmt(depth)}m`} />
                <Stat label="Best combo" value={`x${fmt(bestCombo)}`} color={UI.ember} />
                <Stat label="Gems" value={fmt(summary?.gemsEarned ?? fallback.gems)} color={UI.gold} />
              </div>
              {summary && (
                <div style={{ marginTop: 14, paddingTop: 12, borderTop: `1px solid ${UI.panelBorder}`, display: 'flex', flexDirection: 'column', gap: 6, fontSize: 14 }}>
                  <Line label="Gems collected" value={<GemAmount value={summary.gemsCollected} size={15} />} />
                  {summary.gemBonus > 0 && <Line label="Gem Polish bonus" value={<GemAmount value={summary.gemBonus} size={15} prefix="+" />} />}
                  {summary.missionRewardGems > 0 && <Line label="Mission rewards" value={<GemAmount value={summary.missionRewardGems} size={15} prefix="+" />} />}
                  <Line label="Gem bank" value={<GemAmount value={summary.totalGems} size={15} />} strong />
                </div>
              )}
            </Panel>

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
              <div className="dd-dim" style={{ fontSize: 13 }}>Best: {fmt(meta.bestScore)} points · {fmt(meta.bestDepth)}m</div>
            )}

            {missions.length > 0 && (
              <Panel style={{ width: '100%', padding: 14, borderColor: 'rgba(109,255,138,.5)' }}>
                <div className="dd-label" style={{ color: UI.good, marginBottom: 8 }}>Missions completed</div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {missions.map((m) => (
                    <div key={m.id} className="dd-in" style={{ display: 'flex', alignItems: 'center', gap: 10, animationDelay: `${600 + next()}ms` }}>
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
                  <div key={u.id} className="dd-in" style={{ display: 'flex', alignItems: 'center', gap: 10, animationDelay: `${600 + next()}ms`, fontSize: 15 }}>
                    <Icon name="sparkle" size={18} style={{ color: UI.gold }} />
                    <span className="dd-display" style={{ fontSize: 20 }}>{u.name}</span>
                    <span className="dd-dim" style={{ fontSize: 12 }}>{u.kind === 'skin' ? 'skin' : 'trail'}</span>
                  </div>
                ))}
              </Panel>
            )}

            <div style={{ display: 'flex', gap: 12, width: '100%', flexWrap: 'wrap', justifyContent: 'center', paddingTop: 4 }}>
              <Button variant="primary" navId="again" isDefault onClick={playAgain} style={{ flex: '2 1 150px', whiteSpace: 'nowrap' }}><Icon name="refresh" size={22} /> Play again</Button>
              <Button navId="menu" onClick={toMenu} style={{ flex: '1 1 120px', minHeight: 62 }}><Icon name="menu" size={20} /> Menu</Button>
            </div>
          </div>
        </div>
        <div className="dd-label" style={{ padding: '0 12px 10px', opacity: .6, fontFamily: DISPLAY }}>Enter play again · Esc menu</div>
      </div>
    </>
  );
}

function Stat({ label, value, color, small }: { label: string; value: string; color?: string; small?: boolean }) {
  return (
    <div>
      <div className="dd-label" style={{ fontSize: 10.5, marginBottom: 4 }}>{label}</div>
      <div className="dd-display" style={{ fontSize: small ? 24 : 32, color: color ?? UI.ink, fontVariantNumeric: 'tabular-nums', lineHeight: 1.1 }}>{value}</div>
    </div>
  );
}

function Line({ label, value, strong }: { label: string; value: React.ReactNode; strong?: boolean }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontWeight: strong ? 700 : 500 }}>
      <span className="dd-dim">{label}</span>{value}
    </div>
  );
}
