/**
 * First-run interactive tutorial. Contextual, non-blocking prompts driven by the
 * simulation (what the player is doing and what is coming up in the shaft), each
 * dismissed by the player doing the thing. Shown only while `meta.tutorialDone`
 * is false; completed by the dash lesson or after the third run.
 *
 *   1 MOVE            until the player has changed lanes twice
 *   2 DIG DIRT, GEMS  when the first gem trail is within 8 rows (dismissed by collecting a gem)
 *   3 DARK ROCK       when the first hard rock is within 6 rows (in-scene highlight)
 *   4 DASH            when the first cracked rock is within 7 rows (in-scene highlight,
 *                     0.5x slow motion for ~1 s the first time) -> marks the tutorial done
 *   5 one-liners      first time each powerup is collected; first time the combo reaches 2
 *
 * Seen steps persist in localStorage (`digdown.tutorial.v1`) so a reload does not repeat them.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { UI } from '../art/palette';
import { BlockType, LANE_COUNT } from '../constants';
import { addSimEventListener, slowMo } from '../session';
import { sim, getCurrentRow } from '../sim/simulation';
import type { SimEvent, PowerupKind } from '../sim/events';
import { useGameStore } from '../useGameStore';
import { useControlsStore } from '../useControlsStore';
import { clearTutorial, setTutorial } from './TutorialStore';
import { useSettings } from './settingsStore';
import { HUD_UNIT_VAR, U } from './hudUnit';

const SEEN_KEY = 'digdown.tutorial.v1';
const DISPLAY = "'Pirata One', 'Inter', sans-serif";
const BODY = "'Inter', system-ui, sans-serif";

type Seen = Partial<Record<'rockSeenOnce' | 'move' | 'dig' | 'rock' | 'dash' | 'dashSlow' | 'combo' | PowerupKind, boolean>>;

function loadSeen(): Seen {
  try {
    return JSON.parse(localStorage.getItem(SEEN_KEY) ?? '{}') as Seen;
  } catch {
    return {};
  }
}
function saveSeen(s: Seen) {
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify(s));
  } catch {
    /* ignore */
  }
}

interface Prompt {
  id: string;
  kind: 'move' | 'dig' | 'rock' | 'dash' | 'info';
  head: string;
  /** One short line (<= ~18 chars) for the compact portrait pill. */
  sub?: string;
  /** Fuller sentence for the landscape card (falls back to `sub`). */
  long?: string;
  accent: string;
}

const INFO: Record<PowerupKind | 'combo', { head: string; sub: string; long: string; accent: string }> = {
  shield: { head: 'SHIELD', sub: 'Blocks one hit', long: 'Blocks one hit of dark rock, then breaks.', accent: '#4aa8ff' },
  magnet: { head: 'MAGNET', sub: 'Pulls gems to you', long: 'Pulls nearby gems straight to you.', accent: '#c45cff' },
  speedBurst: { head: 'SPEED BURST', sub: 'Fall faster. Careful', long: 'You fall faster for a few seconds. Stay sharp.', accent: '#5cff7a' },
  drill: { head: 'DRILL', sub: 'Smashes rock', long: 'Smash through rock and cracked rock for a few seconds.', accent: '#ff9a2e' },
  combo: { head: 'COMBO', sub: 'Chain digs for x', long: 'Chain digs, gems and blasts to raise your score multiplier.', accent: UI.gold },
};

const ROCK_RANGE = 6;
const CRACKED_RANGE = 7;
const GEM_RANGE = 8;

export default function Tutorial() {
  const done = useGameStore((s) => s.meta.tutorialDone);
  const runs = useGameStore((s) => s.meta.runs);
  const paused = useGameStore((s) => s.paused);
  const runSeed = useGameStore((s) => s.runSeed);
  const [prompt, setPrompt] = useState<Prompt | null>(null);
  const [layout, setLayout] = useState(() => readLayout());
  const cardRef = useRef<HTMLDivElement>(null);
  /** Free horizontal band (px) beside the HUD chips at the pill's height; null = nothing measured / nothing in the way. */
  const [band, setBand] = useState<{ l: number; r: number } | null>(null);
  const dashKeys = useControlsStore((s) => s.bindings.find((b) => b.action === 'dash')?.keys ?? ['Space']);

  // Third run (or later) ends the tutorial.
  useEffect(() => {
    if (!done && runs >= 3) useGameStore.getState().setTutorialDone();
  }, [done, runs]);

  useEffect(() => {
    const on = () => setLayout(readLayout());
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);

  // Portrait pill: find the gap between the HUD cards/chips on the left and right at the pill's height, so the pill never
  // lands on a chip (the combo card and revive/powerup chips grow while a run goes on).
  const showing = !done && !paused && !!prompt && layout.portrait;
  useEffect(() => {
    if (!showing) { setBand(null); return; }
    const measure = () => {
      const el = cardRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const vw = window.innerWidth;
      let l = 0;
      let rr = vw;
      document.querySelectorAll<HTMLElement>('.hud-card,.hud-chip,.hud-pu,.hud-banner').forEach((n) => {
        const b = n.getBoundingClientRect();
        if (b.width === 0 || b.bottom < r.top - 4 || b.top > r.bottom + 4) return;
        if (b.left + b.width / 2 < vw / 2) l = Math.max(l, b.right);
        else rr = Math.min(rr, b.left);
      });
      setBand((cur) => (cur && Math.abs(cur.l - l) < 2 && Math.abs(cur.r - rr) < 2 ? cur : { l, r: rr }));
    };
    measure();
    const t = setInterval(measure, 250);
    return () => clearInterval(t);
  }, [showing, prompt?.id]);

  useEffect(() => {
    if (done) {
      clearTutorial();
      return;
    }
    const seen = loadSeen();
    let moves = 0;
    let dashShown = false;
    let info: (Prompt & { until: number }) | null = null;
    let current: string | null = null;
    let lastScan = 0;

    const mark = (k: keyof Seen) => {
      if (!seen[k]) {
        seen[k] = true;
        saveSeen(seen);
      }
    };
    const showInfo = (key: PowerupKind | 'combo') => {
      const i = INFO[key];
      info = { id: `info-${key}`, kind: 'info', head: i.head, sub: i.sub, long: i.long, accent: i.accent, until: performance.now() + 4800 };
      mark(key);
    };

    const onEvent = (e: SimEvent) => {
      switch (e.type) {
        case 'moved':
          if (e.lane !== e.fromLane && ++moves >= 2) mark('move');
          break;
        case 'gemCollected':
          mark('dig');
          break;
        case 'dashStarted':
          if (dashShown) finishDash();
          break;
        case 'crackedSmashed':
          finishDash();
          break;
        case 'powerupCollected':
          if (!seen[e.powerup]) showInfo(e.powerup);
          break;
        case 'comboChanged':
          if (e.combo >= 2 && !seen.combo) showInfo('combo');
          break;
      }
    };
    const finishDash = () => {
      mark('dash');
      clearTutorial();
      setPrompt(null);
      useGameStore.getState().setTutorialDone();
    };
    const off = addSimEventListener(onEvent);

    /** First unbroken block of `type` within (cur, cur+range], preferring the player's lane. */
    const find = (types: BlockType[], cur: number, range: number) => {
      let best: { lane: number; row: number } | null = null;
      for (let row = cur + 1; row <= cur + range; row++) {
        for (let lane = 0; lane < LANE_COUNT; lane++) {
          const c = sim.grid.get(lane, row);
          if (!c || c.broken || !types.includes(c.type)) continue;
          if (!best || row < best.row || (row === best.row && Math.abs(lane - sim.player.lane) < Math.abs(best.lane - sim.player.lane))) {
            best = { lane, row };
          }
        }
        if (best) break;
      }
      return best;
    };

    let raf = 0;
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      if (now - lastScan < 90) return;
      lastScan = now;
      const store = useGameStore.getState();
      if (store.phase !== 'playing' || store.paused || !sim.player.alive) return;
      if (info && now > info.until) info = null;
      const cur = getCurrentRow();
      let next: Prompt | null = null;
      let target: { lane: number; row: number } | null = null;

      const rock = !seen.rock ? find([BlockType.HARD], cur, ROCK_RANGE) : null;
      if (!seen.rock && !rock && seen.rockSeenOnce) mark('rock');
      if (rock) {
        next = { id: 'rock', kind: 'rock', head: 'DARK ROCK', sub: 'Steer around it', long: 'Dark rock = death. Go around it.', accent: UI.danger };
        target = rock;
        seen.rockSeenOnce = true;
      }
      if (!next && !seen.dash) {
        const cracked = find([BlockType.CRACKED], cur, CRACKED_RANGE);
        if (cracked) {
          next = { id: 'dash', kind: 'dash', head: 'DASH!', accent: UI.cool };
          target = cracked;
          if (!dashShown) {
            dashShown = true;
            if (!seen.dashSlow) {
              mark('dashSlow');
              slowMo(0.5, 1.0, 10);
            }
          }
        }
      }
      if (!next && !seen.move) next = { id: 'move', kind: 'move', head: 'MOVE', accent: UI.gold };
      if (!next && !seen.dig && find([BlockType.GEM], cur, GEM_RANGE)) {
        next = { id: 'dig', kind: 'dig', head: 'GRAB GEMS', sub: 'Fall through dirt', long: 'Dig dirt, grab gems. Soft blocks break as you fall through them.', accent: UI.gold };
      }
      if (!next && info) next = info;

      setTutorial({ step: next && next.kind !== 'info' ? (next.kind === 'dig' ? 'dig' : next.kind) : null, target });
      const id = next ? next.id : null;
      if (id !== current) {
        current = id;
        setPrompt(next);
      }
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      off();
      clearTutorial();
    };
    // restart the per-run state whenever a new run begins
  }, [done, runSeed]);

  const keys = useMemo(() => dashKeys.map(prettyKey).slice(0, 1), [dashKeys]);
  const scheme = useSettings((st) => st.controlScheme);
  const dashPos = useSettings((st) => st.dashPosition);
  const leftHanded = useSettings((st) => st.leftHanded);
  const dashSize = useSettings((st) => st.controlSize);
  if (done || paused || !prompt) return null;

  const touch = layout.touch;
  const swipe = touch && scheme === 'swipe';
  // Copy per input method. Pill = two short lines; card = head + a fuller sentence.
  let sub = prompt.sub;
  let long = prompt.long ?? prompt.sub;
  if (prompt.kind === 'move') {
    sub = touch ? (swipe ? 'Swipe left / right' : 'Tap left / right') : '\u2190 \u2192 or A / D';
    long = touch ? (swipe ? 'Swipe left or right to change lanes.' : 'Tap the left or right side of the screen to change lanes.') : 'Press the arrow keys or A / D to change lanes.';
  } else if (prompt.kind === 'dash') {
    sub = touch ? (swipe ? 'Tap anywhere' : 'Tap DASH') : `Press ${keys[0] ?? 'SPACE'}`;
    long = touch ? (swipe ? 'Tap anywhere to dash through cracked rock.' : 'Tap the DASH button to smash through cracked rock.') : `Press ${keys[0] ?? 'SPACE'} to dash through cracked rock.`;
  }

  const portrait = layout.portrait;
  // Landscape card sits in the left column. On short (phone) screens it goes low, above a left-hand dash button.
  const DASH_PX = { s: 66, m: 86, l: 110 }[dashSize];
  const dashSide = dashPos === 'center' ? 'center' : leftHanded ? (dashPos === 'left' ? 'right' : 'left') : dashPos;
  const lift = touch && dashSide === 'left' ? DASH_PX + 14 : 0;
  // Portrait pill: centred in the measured gap (default: the full width minus the usual HUD column allowance).
  const vw = typeof window === 'undefined' ? 390 : window.innerWidth;
  const pad = 8;
  const gapL = band ? Math.max(band.l, 0) + pad : 0;
  const gapR = band ? Math.max(vw - band.r, 0) + pad : 0;
  const free = band ? vw - gapL - gapR : Infinity;
  const tiny = portrait && free < 112;
  const wrap: React.CSSProperties = portrait
    ? { left: band && band.l > 0 ? gapL : 0, right: band && band.r < vw ? gapR : 0, top: `calc(max(10px, env(safe-area-inset-top)) + max(${U(52)}, 44px) + ${U(10)})`, justifyContent: 'center' }
    : layout.short
      ? { left: 'max(16px, 2.5vw)', bottom: `calc(max(18px, env(safe-area-inset-bottom)) + ${lift}px + 8px)`, maxWidth: 'min(19rem, 26vw)' }
      : { left: 'max(16px, 2.5vw)', top: '50%', transform: 'translateY(-50%)', maxWidth: 'min(20rem, 24vw)' };

  return (
    <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 20 }} aria-live="polite" className="tut-root">
      <style>{CSS}</style>
      <div className={`tut-wrap ${portrait ? 'tut-wrap--pill' : 'tut-wrap--card'}`} style={{ position: 'absolute', display: 'flex', ...wrap }}>
        <div key={prompt.id} ref={cardRef} className={`tut-card ${tiny ? 'tut-card--tiny' : ''}`} style={{ ['--acc' as string]: prompt.accent }}>
          <div className="tut-panel">
            <div className="tut-head">{prompt.head}</div>
            {portrait ? (
              sub && !tiny && <div className="tut-sub">{sub}</div>
            ) : prompt.kind === 'move' && !touch ? (
              <div className="tut-keys">
                <span className="tut-key">&larr;</span>
                <span className="tut-key">&rarr;</span>
                <span className="tut-sub" style={{ marginLeft: 6 }}>or A / D</span>
              </div>
            ) : prompt.kind === 'dash' && !touch ? (
              <div className="tut-keys">
                <span className="tut-key tut-key--wide">{keys[0] ?? 'SPACE'}</span>
                <span className="tut-sub">to dash</span>
              </div>
            ) : (
              long && <div className="tut-sub">{long}</div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function prettyKey(k: string): string {
  if (k === 'Space') return 'SPACE';
  if (k.startsWith('Key')) return k.slice(3);
  return k.replace('Arrow', '').toUpperCase();
}

function readLayout() {
  const w = typeof window === 'undefined' ? 1280 : window.innerWidth;
  const h = typeof window === 'undefined' ? 720 : window.innerHeight;
  let touch = false;
  try {
    touch = window.matchMedia('(pointer: coarse)').matches;
  } catch {
    /* ignore */
  }
  return { portrait: w / Math.max(1, h) < 1.15, touch, short: h < 600 };
}

const CSS = `
.tut-root{${HUD_UNIT_VAR}}
.tut-card{animation:tut-in .28s cubic-bezier(.2,.8,.2,1) both;max-width:100%}
.tut-panel{background:${UI.panel};border:1px solid var(--acc);border-left-width:4px;border-radius:14px;padding:12px 16px 12px 14px;
 box-shadow:0 8px 30px rgba(0,0,0,.5),0 0 22px color-mix(in srgb,var(--acc) 30%,transparent);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);
 color:${UI.ink};max-width:100%;text-align:left}
.tut-head{font-family:${DISPLAY};font-size:clamp(1.375rem,2.2vw,1.875rem);letter-spacing:.07em;line-height:1.05;color:var(--acc);text-shadow:0 2px 8px rgba(0,0,0,.6)}
.tut-sub{font-family:${BODY};font-size:clamp(.8125rem,1.2vw,.9375rem);line-height:1.35;color:${UI.ink};opacity:.92;margin-top:4px}
.tut-keys{display:flex;align-items:center;gap:8px;margin-top:8px}
.tut-keys .tut-sub{margin-top:0}
.tut-key{font-family:${DISPLAY};font-size:1.5rem;min-width:46px;height:42px;padding:0 10px;display:inline-flex;align-items:center;justify-content:center;border-radius:9px;
 background:rgba(255,244,220,.12);border:1px solid rgba(255,244,220,.5);border-bottom-width:3px;color:${UI.ink};animation:tut-key 1.1s ease-in-out infinite}
.tut-key:nth-child(2){animation-delay:.25s}
.tut-key--wide{min-width:92px;letter-spacing:.1em}
/* Portrait: a compact two-line pill right under the top HUD row, narrower than the gap between the HUD columns so it
   never reaches the chips on either side and never sits over the lanes below the player. */
.tut-wrap--pill .tut-card{width:clamp(7.5rem,calc(100vw - 15.75rem),21rem);min-width:0;max-width:100%}
.tut-wrap--pill .tut-card--tiny{width:auto}
.tut-wrap--pill .tut-panel{padding:6px 10px 7px 9px;border-radius:12px;border-left-width:3px;text-align:center;box-shadow:0 4px 16px rgba(0,0,0,.5)}
.tut-wrap--pill .tut-head{font-size:clamp(1rem,4.4vw,1.375rem);white-space:nowrap}
.tut-wrap--pill .tut-sub{font-size:.75rem;margin-top:1px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
@keyframes tut-in{from{opacity:0;transform:translateY(-8px)}to{opacity:1;transform:none}}
@keyframes tut-key{0%,100%{transform:translateY(0)}50%{transform:translateY(2px);background:rgba(255,244,220,.26)}}
html[data-rm="1"] .tut-card,html[data-rm="1"] .tut-key{animation:none}
`;
