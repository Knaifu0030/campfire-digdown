import { useRef, useState, useEffect } from 'react';
import { useGameStore } from './useGameStore';
import { addSimEventListener } from './session';
import type { ScoreReason } from './sim/events';
import { useAudioSettings, toggleMuted } from './audio';
import { GameEvent } from './constants';
import { useControlsStore, getKeyLabel } from './useControlsStore';

const FONT = "'Pirata One', 'Inter', sans-serif";

export default function GameHUD() {
  const depth = useGameStore((s) => s.depth);
  const isMuted = useAudioSettings((s) => s.muted);
  const gems = useGameStore((s) => s.gems);
  const shieldActive = useGameStore((s) => s.shieldActive);
  const magnetActive = useGameStore((s) => s.magnetActive);
  const speedBurstActive = useGameStore((s) => s.speedBurstActive);
  const shieldTimer = useGameStore((s) => s.shieldTimer);
  const magnetTimer = useGameStore((s) => s.magnetTimer);
  const speedBurstTimer = useGameStore((s) => s.speedBurstTimer);
  const activeEvent = useGameStore((s) => s.activeEvent);
  const eventTimeLeft = useGameStore((s) => s.eventTimeLeft);
  const dashCooldownPct = useGameStore((s) => s.dashCooldownPct);
  const score = useGameStore((s) => s.score);
  const combo = useGameStore((s) => s.combo);
  const multiplier = useGameStore((s) => s.multiplier);
  const comboTimerPct = useGameStore((s) => s.comboTimerPct);
  const heat = useGameStore((s) => s.heat);
  const drillActive = useGameStore((s) => s.drillActive);
  const drillTimer = useGameStore((s) => s.drillTimer);
  const pendingEvent = useGameStore((s) => s.pendingEvent);
  const warningLeft = useGameStore((s) => s.warningLeft);

  const getLayerName = (d: number): string => {
    if (d < 100) return 'SURFACE SOIL';
    if (d < 300) return 'ROCK CAVERNS';
    if (d < 600) return 'MAGMA ZONE';
    return 'CRYSTAL ABYSS';
  };

  const getEventLabel = (e: GameEvent): string => {
    switch (e) {
      case GameEvent.GEM_RUSH: return 'GEM RUSH';
      case GameEvent.SPEED_TUNNEL: return 'SPEED TUNNEL';
      case GameEvent.LOW_GRAVITY: return 'LOW GRAVITY';
      case GameEvent.TREASURE_POCKET: return 'TREASURE POCKET';
      case GameEvent.ROCK_RAIN: return 'ROCK RAIN';
      default: return '';
    }
  };

  const getEventColor = (e: GameEvent): string => {
    switch (e) {
      case GameEvent.GEM_RUSH: return '#ffd700';
      case GameEvent.SPEED_TUNNEL: return '#33ff66';
      case GameEvent.LOW_GRAVITY: return '#88bbff';
      case GameEvent.TREASURE_POCKET: return '#ffaa33';
      case GameEvent.ROCK_RAIN: return '#ff5544';
      default: return '#fff';
    }
  };

  return (
    <div style={{
      position: 'absolute',
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      pointerEvents: 'none',
      fontFamily: FONT,
    }}>
      <div style={{
        position: 'absolute',
        top: 20,
        right: 24,
        textAlign: 'right',
      }}>
        <div style={{
          fontSize: 12,
          color: 'rgba(255,255,255,0.4)',
          letterSpacing: 3,
          textTransform: 'uppercase',
          marginBottom: 4,
          transition: 'color 0.5s ease',
        }}>
          {getLayerName(depth)}
        </div>
        <div style={{
          fontSize: 52,
          fontWeight: 800,
          color: '#fff',
          textShadow: '0 2px 20px rgba(0,0,0,0.6), 0 0 40px rgba(0,0,0,0.3)',
          lineHeight: 1,
        }}>
          {depth}m
        </div>
      </div>

      <div style={{
        position: 'absolute',
        top: 24,
        left: 24,
        display: 'flex',
        alignItems: 'center',
        gap: 10,
      }}>
        <button
          onClick={() => useGameStore.getState().togglePause()}
          style={{
            pointerEvents: 'auto',
            cursor: 'pointer',
            background: 'rgba(0,0,0,0.45)',
            border: '1px solid rgba(255,255,255,0.15)',
            borderRadius: 12,
            padding: '8px 12px',
            backdropFilter: 'blur(8px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: 'rgba(255,255,255,0.7)',
            fontSize: 18,
            fontFamily: FONT,
            letterSpacing: 2,
            transition: 'background 0.2s, border-color 0.2s',
          }}
          onPointerEnter={(e) => {
            (e.currentTarget as HTMLButtonElement).style.background = 'rgba(0,0,0,0.65)';
            (e.currentTarget as HTMLButtonElement).style.borderColor = 'rgba(255,255,255,0.3)';
          }}
          onPointerLeave={(e) => {
            (e.currentTarget as HTMLButtonElement).style.background = 'rgba(0,0,0,0.45)';
            (e.currentTarget as HTMLButtonElement).style.borderColor = 'rgba(255,255,255,0.15)';
          }}
        >
          ☰
        </button>
        <div style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          background: 'rgba(0,0,0,0.45)',
          borderRadius: 12,
          padding: '8px 16px',
          backdropFilter: 'blur(8px)',
          border: '1px solid rgba(255,215,0,0.1)',
        }}>
          <span style={{ fontSize: 18 }}>💎</span>
          <span style={{
            fontSize: 22,
            fontWeight: 700,
            color: '#ffd700',
            textShadow: '0 0 10px rgba(255,200,0,0.2)',
            minWidth: 28,
          }}>
            {gems}
          </span>
        </div>
        <button
          onClick={toggleMuted}
          style={{
            background: 'rgba(0,0,0,0.45)',
            border: '1px solid rgba(255,255,255,0.08)',
            borderRadius: 10,
            width: 38,
            height: 38,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            cursor: 'pointer',
            fontSize: 16,
            pointerEvents: 'auto',
            backdropFilter: 'blur(8px)',
            transition: 'background 0.2s',
          }}
        >
          {isMuted ? '🔇' : '🔊'}
        </button>
      </div>

      <FlashOverlay />
      <RunStatus />
      <ScorePopups />

      <div style={{
        position: 'absolute',
        top: 76,
        left: 24,
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        alignItems: 'flex-start',
      }}>
        <div style={{
          background: 'rgba(0,0,0,0.45)',
          borderRadius: 12,
          padding: '6px 16px 8px',
          backdropFilter: 'blur(8px)',
          border: '1px solid rgba(255,215,0,0.12)',
        }}>
          <div style={{ fontSize: 10, letterSpacing: 3, color: 'rgba(255,255,255,0.4)', lineHeight: 1.2 }}>SCORE</div>
          <div style={{
            fontSize: 34,
            fontWeight: 800,
            color: '#fff3d0',
            lineHeight: 1,
            fontVariantNumeric: 'tabular-nums',
            textShadow: '0 0 18px rgba(255,200,80,0.35), 0 2px 10px rgba(0,0,0,0.6)',
          }}>
            {score.toLocaleString()}
          </div>
        </div>

        {combo > 0 && (
          <div style={{
            background: 'rgba(0,0,0,0.45)',
            borderRadius: 12,
            padding: '6px 14px 8px',
            backdropFilter: 'blur(8px)',
            border: '1px solid rgba(255,150,50,0.3)',
            minWidth: 128,
          }}>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
              <div
                key={combo}
                style={{
                  fontSize: 26,
                  fontWeight: 800,
                  color: multiplier >= 3 ? '#ff6a3c' : '#ffa53c',
                  textShadow: '0 0 14px rgba(255,140,40,0.5)',
                  lineHeight: 1,
                  animation: 'comboPop 0.28s cubic-bezier(0.2, 1.6, 0.4, 1)',
                  transformOrigin: 'left center',
                  fontVariantNumeric: 'tabular-nums',
                }}
              >
                x{multiplier.toFixed(1)}
              </div>
              <div style={{ fontSize: 11, letterSpacing: 2, color: 'rgba(255,255,255,0.45)' }}>
                COMBO {combo}
              </div>
            </div>
            <div style={{
              marginTop: 5,
              height: 4,
              background: 'rgba(255,255,255,0.1)',
              borderRadius: 2,
              overflow: 'hidden',
            }}>
              <div style={{
                width: `${comboTimerPct * 100}%`,
                height: '100%',
                background: comboTimerPct < 0.3
                  ? 'linear-gradient(90deg, #ff4433, #ff7744)'
                  : 'linear-gradient(90deg, #ffa53c, #ffd36a)',
                borderRadius: 2,
              }} />
            </div>
          </div>
        )}

        {heat > 0 && (
        <div style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          background: 'rgba(0,0,0,0.45)',
          borderRadius: 10,
          padding: '6px 12px',
          backdropFilter: 'blur(6px)',
          border: `1px solid ${heat > 0.7 ? 'rgba(255,60,30,0.7)' : 'rgba(255,120,40,0.3)'}`,
          animation: heat > 0.7 ? 'heatAlarm 0.5s ease-in-out infinite' : undefined,
        }}>
          <span style={{ fontSize: 15 }}>🔥</span>
          <div style={{ width: 120, height: 7, background: 'rgba(255,255,255,0.1)', borderRadius: 4, overflow: 'hidden' }}>
            <div style={{
              width: `${Math.min(1, heat) * 100}%`,
              height: '100%',
              background: 'linear-gradient(90deg, #ffb028, #ff5a1f 60%, #e01818)',
              borderRadius: 4,
              boxShadow: '0 0 8px rgba(255,90,30,0.6)',
            }} />
          </div>
          <span style={{ fontSize: 10, letterSpacing: 2, color: heat > 0.7 ? '#ff6a4c' : 'rgba(255,170,100,0.8)' }}>HEAT</span>
        </div>
      )}
      </div>

      <div style={{
        position: 'absolute',
        bottom: 24,
        left: '50%',
        transform: 'translateX(-50%)',
        display: 'flex',
        gap: 10,
        alignItems: 'center',
        background: 'rgba(0,0,0,0.35)',
        borderRadius: 14,
        padding: '8px 18px',
        backdropFilter: 'blur(6px)',
        border: '1px solid rgba(255,255,255,0.06)',
      }}>
        <PowerupIcon
          label="SHIELD"
          icon="🛡️"
          active={shieldActive}
          timer={shieldTimer}
          color="#3388ff"
        />
        <PowerupIcon
          label="MAGNET"
          icon="🧲"
          active={magnetActive}
          timer={magnetTimer}
          color="#cc44ff"
        />
        <PowerupIcon
          label="DRILL"
          icon="⛏️"
          active={drillActive}
          timer={drillTimer}
          color="#ff9a1f"
        />
        <PowerupIcon
          label="SPEED"
          icon="⚡"
          active={speedBurstActive}
          timer={speedBurstTimer}
          color="#33ff66"
        />

        <div style={{
          width: 1,
          height: 28,
          background: 'rgba(255,255,255,0.08)',
          margin: '0 8px',
        }} />

        <div style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 4,
        }}>
          <div style={{
            width: 56,
            height: 5,
            background: 'rgba(255,255,255,0.1)',
            borderRadius: 3,
            overflow: 'hidden',
          }}>
            <div style={{
              width: `${(1 - dashCooldownPct) * 100}%`,
              height: '100%',
              background: dashCooldownPct > 0
                ? 'linear-gradient(90deg, rgba(255,255,255,0.15), rgba(255,255,255,0.25))'
                : 'linear-gradient(90deg, #33ccff, #66ddff)',
              borderRadius: 3,
              transition: dashCooldownPct === 0 ? 'background 0.3s' : 'none',
              boxShadow: dashCooldownPct === 0 ? '0 0 8px rgba(51,204,255,0.4)' : 'none',
            }} />
          </div>
          <span style={{
            fontSize: 9,
            color: dashCooldownPct > 0 ? 'rgba(255,255,255,0.25)' : 'rgba(100,200,255,0.7)',
            letterSpacing: 2,
            transition: 'color 0.3s',
          }}>
            DASH
          </span>
        </div>
      </div>

      {pendingEvent !== GameEvent.NONE && (
        <div
          key={pendingEvent}
          style={{
            position: 'absolute',
            top: 244,
            left: '50%',
            transform: 'translateX(-50%)',
            maxWidth: 'calc(100vw - 32px)',
            background: 'linear-gradient(135deg, rgba(120,15,10,0.7), rgba(40,5,5,0.7))',
            border: `1.5px solid ${getEventColor(pendingEvent)}`,
            borderRadius: 12,
            padding: '10px 26px',
            backdropFilter: 'blur(10px)',
            textAlign: 'center',
            whiteSpace: 'nowrap',
            animation: 'eventSlideIn 0.3s cubic-bezier(0.16, 1, 0.3, 1), warnPulse 0.5s ease-in-out infinite',
            boxShadow: `0 0 28px ${getEventColor(pendingEvent)}55`,
          }}
        >
          <div style={{ fontSize: 11, letterSpacing: 4, color: '#ffb0a0' }}>WARNING</div>
          <div style={{
            fontSize: 24,
            fontWeight: 800,
            color: getEventColor(pendingEvent),
            letterSpacing: 3,
            textShadow: `0 0 18px ${getEventColor(pendingEvent)}66`,
          }}>
            {getEventLabel(pendingEvent)} INCOMING
          </div>
          <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.6)', fontVariantNumeric: 'tabular-nums' }}>
            {warningLeft.toFixed(1)}s
          </div>
        </div>
      )}

      {activeEvent !== GameEvent.NONE && (
        <div style={{
          position: 'absolute',
          top: 244,
          left: '50%',
          transform: 'translateX(-50%)',
          background: `linear-gradient(135deg, ${getEventColor(activeEvent)}15, ${getEventColor(activeEvent)}08)`,
          border: `1px solid ${getEventColor(activeEvent)}40`,
          borderRadius: 10,
          padding: '8px 24px',
          backdropFilter: 'blur(10px)',
          display: 'flex',
          alignItems: 'center',
          gap: 10,
          animation: 'eventSlideIn 0.4s cubic-bezier(0.16, 1, 0.3, 1)',
        }}>
          <span style={{
            fontSize: 15,
            fontWeight: 700,
            color: getEventColor(activeEvent),
            letterSpacing: 2,
            textShadow: `0 0 15px ${getEventColor(activeEvent)}44`,
          }}>
            {getEventLabel(activeEvent)}
          </span>
          <span style={{
            fontSize: 13,
            color: 'rgba(255,255,255,0.5)',
            fontVariantNumeric: 'tabular-nums',
          }}>
            {Math.ceil(eventTimeLeft)}s
          </span>
        </div>
      )}

      <style>{`
        @keyframes comboPop {
          0% { transform: scale(1.6); }
          100% { transform: scale(1); }
        }
        @keyframes warnPulse {
          0%, 100% { filter: brightness(1); }
          50% { filter: brightness(1.5); }
        }
        @keyframes heatAlarm {
          0%, 100% { box-shadow: 0 0 0 rgba(255,60,30,0); }
          50% { box-shadow: 0 0 16px rgba(255,60,30,0.7); }
        }
        @keyframes scoreFloat {
          0% { opacity: 0; transform: translate(-50%, 10px) scale(0.7); }
          15% { opacity: 1; transform: translate(-50%, 0) scale(1.15); }
          100% { opacity: 0; transform: translate(-50%, -70px) scale(1); }
        }
        @keyframes eventSlideIn {
          from { opacity: 0; transform: translateX(-50%) translateY(-10px) scale(0.9); }
          to { opacity: 1; transform: translateX(-50%) translateY(0) scale(1); }
        }
      `}</style>
    </div>
  );
}

function PowerupIcon({
  label,
  icon,
  active,
  timer,
  color,
}: {
  label: string;
  icon: string;
  active: boolean;
  timer: number;
  color: string;
}) {
  return (
    <div style={{
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'center',
      opacity: active ? 1 : 0.25,
      transition: 'opacity 0.3s, transform 0.3s',
      transform: active ? 'scale(1.1)' : 'scale(1)',
    }}>
      <div style={{
        width: 38,
        height: 38,
        borderRadius: 10,
        background: active ? `${color}20` : 'rgba(255,255,255,0.04)',
        border: `1.5px solid ${active ? `${color}80` : 'rgba(255,255,255,0.08)'}`,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        fontSize: 17,
        boxShadow: active ? `0 0 16px ${color}33, inset 0 0 8px ${color}11` : 'none',
        transition: 'all 0.3s',
      }}>
        {icon}
      </div>
      {active && timer > 0 && (
        <span style={{
          fontSize: 9,
          color,
          fontWeight: 600,
          marginTop: 3,
          textShadow: `0 0 6px ${color}44`,
        }}>
          {Math.ceil(timer)}s
        </span>
      )}
    </div>
  );
}

const POPUP_COLORS: Record<ScoreReason, string> = {
  soft: '#d9b27c',
  gem: '#ffd700',
  cracked: '#8fd0ff',
  tnt: '#ff7a3c',
  powerup: '#9affb0',
  nearMiss: '#ffffff',
};
const MAX_POPUPS = 8;
const POPUP_LIFETIME_MS = 900;

interface Popup {
  id: number;
  text: string;
  color: string;
  dx: number;
}

/** Floating "+25" style score awards near the screen centre. Capped at MAX_POPUPS. */
function ScorePopups() {
  const [popups, setPopups] = useState<Popup[]>([]);
  const nextId = useRef(0);

  useEffect(() => {
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const off = addSimEventListener((e) => {
      if (e.type !== 'scoreAwarded' || e.reason === 'soft') return;
      const id = nextId.current++;
      const text = e.reason === 'nearMiss' ? `NEAR MISS +${e.points}` : `+${e.points}`;
      const popup: Popup = { id, text, color: POPUP_COLORS[e.reason], dx: ((id % 5) - 2) * 26 };
      setPopups((cur) => [...(cur.length >= MAX_POPUPS ? cur.slice(1) : cur), popup]);
      const t = setTimeout(() => {
        timers.delete(t);
        setPopups((cur) => cur.filter((p) => p.id !== id));
      }, POPUP_LIFETIME_MS);
      timers.add(t);
    });
    return () => {
      off();
      timers.forEach(clearTimeout);
    };
  }, []);

  return (
    <div style={{ position: 'absolute', left: '50%', top: '38%', width: 0, height: 0 }}>
      {popups.map((p) => (
        <div
          key={p.id}
          style={{
            position: 'absolute',
            left: p.dx,
            top: 0,
            transform: 'translate(-50%, 0)',
            whiteSpace: 'nowrap',
            fontSize: 24,
            fontWeight: 800,
            color: p.color,
            textShadow: '0 2px 10px rgba(0,0,0,0.8), 0 0 14px ' + p.color + '66',
            animation: `scoreFloat ${POPUP_LIFETIME_MS}ms ease-out forwards`,
          }}
        >
          {p.text}
        </div>
      ))}
    </div>
  );
}

/** Brief full-screen colour flashes for lava contact and TNT blasts (Web Animations, no React state). */
function FlashOverlay() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    return addSimEventListener((e) => {
      const el = ref.current;
      if (!el || typeof el.animate !== 'function') return;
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

/** Daily tag, revive indicator and the post-revive invulnerability flash. */
function RunStatus() {
  const runMode = useGameStore((s) => s.runMode);
  const revivesLeft = useGameStore((s) => s.revivesLeft);
  const invulnerable = useGameStore((s) => s.invulnerable);
  const chip: React.CSSProperties = {
    display: 'inline-flex', alignItems: 'center', gap: 6, padding: '4px 12px', borderRadius: 999,
    background: 'rgba(0,0,0,0.45)', backdropFilter: 'blur(8px)', fontSize: 15, letterSpacing: 2, textTransform: 'uppercase',
  };
  return (
    <>
      <style>{`@keyframes dd-hud-invuln{0%,100%{opacity:.25}50%{opacity:.85}}@media (prefers-reduced-motion: reduce){.dd-hud-invuln{animation:none!important;opacity:.6!important}}`}</style>
      {invulnerable && (
        <div className="dd-hud-invuln" style={{
          position: 'absolute', inset: 0, pointerEvents: 'none',
          boxShadow: 'inset 0 0 90px 12px rgba(255,235,160,0.55)', animation: 'dd-hud-invuln 0.5s ease-in-out infinite',
        }} />
      )}
      <div style={{ position: 'absolute', top: 96, right: 24, display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 6 }}>
        {runMode === 'daily' && (
          <span style={{ ...chip, color: '#7fd8ff', border: '1px solid rgba(127,216,255,0.45)' }}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 6h16v14H4V6Zm0 5h16M8 3v5m8-5v5" /></svg>
            Daily
          </span>
        )}
        {revivesLeft > 0 && (
          <span style={{ ...chip, color: '#ff7a8a', border: '1px solid rgba(255,122,138,0.45)' }} aria-label={`${revivesLeft} revive left`}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 20S4 14.5 4 9a4.200 4.200 0 0 1 8-1.800A4.200 4.200 0 0 1 20 9c0 5.500-8 11-8 11Z" /></svg>
            Revive{revivesLeft > 1 ? ` x${revivesLeft}` : ''}
          </span>
        )}
        {invulnerable && <span style={{ ...chip, color: '#ffe9a8', border: '1px solid rgba(255,233,168,0.5)' }}>Invulnerable</span>}
      </div>
    </>
  );
}
