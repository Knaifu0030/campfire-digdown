/**
 * Audio director: the ONE place that maps simulation events and store state to sounds and music.
 *
 *   sim events (session.addSimEventListener) -> one-shot SFX (rate-limited / musically queued)
 *   store (phase, paused, depth, heat, drillActive, combo, lastRunSummary) -> music track,
 *       loops (drill motor, heat pulse), end-of-run stings
 *   ~10 Hz ticker reading sim speed/combo -> intensity stem level
 *
 * Menu code calls `uiSfx.*` for navigation blips.
 */
import { BIOMES } from '../art/palette';
import { BASE_SPEED, BlockType, MAX_SPEED } from '../constants';
import { addSimEventListener } from '../session';
import { sim } from '../sim/simulation';
import type { SimEvent } from '../sim/events';
import { useGameStore } from '../useGameStore';
import { GEM_NOTES } from './sfx';
import type { SfxId } from './sfx';
import type { TrackId } from './music';
import { audioTime, duckMusic, playSfx, renderDeepTracks, setLoop, setLoopRate, setMusicTrack, setStemLevel, type PlayOpts } from './engine';

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

const lastPlayed = new Map<string, number>();
const nowMs = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/** Play unless the same key fired less than `minMs` ago. */
function limited(key: string, minMs: number, id: SfxId, opts?: PlayOpts): boolean {
  const t = nowMs();
  if (t - (lastPlayed.get(key) ?? -1e9) < minMs) return false;
  lastPlayed.set(key, t);
  return playSfx(id, opts);
}

type BiomeId = 'soil' | 'stone' | 'magma' | 'crystal';

const BIOME_ORDER = [...BIOMES].sort((a, b) => a.startDepth - b.startDepth);

export function biomeAtDepth(depth: number): BiomeId {
  let id: BiomeId = 'soil';
  for (const b of BIOME_ORDER) if (depth >= b.startDepth) id = b.id;
  return id;
}

const DIG_SFX: Record<BiomeId, SfxId> = { soil: 'dig_soil', stone: 'dig_stone', magma: 'dig_magma', crystal: 'dig_crystal' };
const TRACK_FOR: Record<BiomeId, TrackId> = { soil: 'soil', stone: 'stone', magma: 'magma', crystal: 'crystal' };

/* ------------------------------------------------------------------ */
/* State                                                               */
/* ------------------------------------------------------------------ */

let combo = 0;
/** Audio-clock time at which the next queued gem pluck may sound (strum spacing). */
let nextGemAt = 0;
let gemStep = 0;
const GEM_SPACING = 0.055;
const GEM_MAX_QUEUE = 0.3;

function gemPluck() {
  // Climb the pentatonic ladder with the combo; past the top, wander the top octave.
  const n = GEM_NOTES.length;
  let idx = combo + gemStep;
  if (idx >= n) idx = n - 5 + ((idx - n) % 5);
  gemStep++;
  const now = audioTime();
  const at = Math.max(now, nextGemAt);
  if (at - now > GEM_MAX_QUEUE) return; // a flood of gems: drop rather than machine-gun
  nextGemAt = at + GEM_SPACING;
  playSfx('gem', { variant: idx, delay: at - now, volume: 0.9 + Math.random() * 0.15 });
}

function currentBiome(): BiomeId {
  return biomeAtDepth(useGameStore.getState().depth);
}

/* ------------------------------------------------------------------ */
/* Sim events                                                          */
/* ------------------------------------------------------------------ */

function onSimEvent(e: SimEvent) {
  switch (e.type) {
    case 'blockBroken':
      if (e.blockType === BlockType.SOFT) {
        limited('dig', 40, DIG_SFX[currentBiome()], { rate: 0.94 + Math.random() * 0.12 });
      } else if (e.blockType === BlockType.HARD && sim.powerups.shield <= 0) {
        // drilled / invulnerable smash through rock
        limited('dig', 40, 'dig_stone', { rate: 0.8, volume: 1.1 });
      } else if (e.blockType === BlockType.LAVA) {
        limited('lava', 150, 'lava_sizzle', { volume: 0.6 });
      }
      break;
    case 'gemCollected':
      gemPluck();
      break;
    case 'comboChanged':
      combo = e.combo;
      gemStep = 0;
      break;
    case 'comboEnded':
      combo = 0;
      gemStep = 0;
      if (e.best >= 3) playSfx('combo_end');
      break;
    case 'powerupCollected': {
      const id: SfxId = e.powerup === 'shield' ? 'pu_shield' : e.powerup === 'magnet' ? 'pu_magnet' : e.powerup === 'speedBurst' ? 'pu_speed' : 'pu_drill';
      playSfx(id);
      break;
    }
    case 'powerupExpired':
      limited('powerdown', 200, 'power_down');
      break;
    case 'shieldBroken':
      playSfx('shield_break');
      break;
    case 'crackedSmashed':
      limited('cracked', 60, 'cracked_smash');
      break;
    case 'tntExploded':
      // chain reactions: one boom per ~90 ms, later ones slightly lower and quieter
      if (limited('tnt', 90, 'tnt', { rate: 0.92 + Math.random() * 0.12 })) duckMusic(0.45, 0.3, 1.0);
      break;
    case 'lavaTouched':
      limited('lava', 150, 'lava_sizzle');
      break;
    case 'nearMiss':
      limited('nearMiss', 120, 'near_miss', { rate: 0.95 + Math.random() * 0.1 });
      break;
    case 'dashStarted':
      limited('dash', 80, 'dash');
      break;
    case 'died':
      playSfx('death_rock', { rate: e.cause === 'lava' ? 0.85 : 1 });
      if (e.cause === 'lava') playSfx('lava_sizzle', { volume: 1.2 });
      duckMusic(0.3, 0.6, 1.5);
      setLoop('drill_loop', 0, 0.15);
      setLoop('heat_loop', 0, 0.3);
      break;
    case 'revived':
      playSfx('revive');
      duckMusic(0.55, 0.4, 1.0);
      break;
    case 'eventWarning':
      playSfx('event_warning');
      break;
    case 'eventStarted':
      playSfx('event_start');
      break;
    case 'gameOver':
      playSfx('game_over');
      break;
    default:
      break;
  }
}

/* ------------------------------------------------------------------ */
/* Store-driven state                                                  */
/* ------------------------------------------------------------------ */

let heatOn = false;
const pendingTimers: ReturnType<typeof setTimeout>[] = [];

function clearPending() {
  while (pendingTimers.length) clearTimeout(pendingTimers.pop()!);
}

function syncTrack() {
  const s = useGameStore.getState();
  if (s.phase === 'menu') setMusicTrack('menu', 2);
  else if (s.phase === 'playing') setMusicTrack(TRACK_FOR[biomeAtDepth(s.depth)], 3);
}

function syncLoops() {
  const s = useGameStore.getState();
  const live = s.phase === 'playing' && !s.paused && sim.player.alive;
  // drill motor while the drill powerup runs
  setLoop('drill_loop', live && s.drillActive ? 1 : 0, live ? 0.15 : 0.1);
  // heat pulse above 0.5 heat (hysteresis), louder + faster as heat rises
  if (s.heat > 0.5) heatOn = true;
  else if (s.heat < 0.44) heatOn = false;
  const lvl = live && heatOn ? Math.min(1, 0.55 + (s.heat - 0.5) * 1.6) : 0;
  setLoop('heat_loop', lvl, 0.3);
  if (lvl > 0) setLoopRate('heat_loop', 1 + Math.max(0, s.heat - 0.5) * 0.6);
}

function onStore(s: ReturnType<typeof useGameStore.getState>, prev: ReturnType<typeof useGameStore.getState>) {
  if (s.phase !== prev.phase) {
    clearPending();
    if (s.phase === 'playing') {
      renderDeepTracks();
      combo = 0;
      gemStep = 0;
      nextGemAt = 0;
    }
  }
  if (s.phase !== prev.phase || (s.phase === 'playing' && biomeAtDepth(s.depth) !== biomeAtDepth(prev.depth))) syncTrack();
  if (s.phase !== prev.phase || s.paused !== prev.paused || s.heat !== prev.heat || s.drillActive !== prev.drillActive) syncLoops();
  if (s.lastRunSummary && s.lastRunSummary !== prev.lastRunSummary) {
    const sum = s.lastRunSummary;
    let delay = 1300;
    if (sum.newBestScore || sum.newBestDepth) {
      pendingTimers.push(setTimeout(() => playSfx('new_best'), delay));
      delay += 1700;
    }
    if (sum.missionsCompleted.length > 0) pendingTimers.push(setTimeout(() => playSfx('mission_complete'), delay));
  }
}

/** Intensity stem from fall speed + combo + boosts (~10 Hz). */
function tick() {
  const s = useGameStore.getState();
  if (s.phase !== 'playing') {
    setStemLevel(0);
    return;
  }
  const speedN = Math.max(0, Math.min(1, (sim.player.speed - BASE_SPEED) / (MAX_SPEED - BASE_SPEED)));
  const comboN = Math.min(1, combo / 12);
  const boost = sim.powerups.speedBurst > 0 || sim.powerups.drill > 0 || sim.player.dashActive ? 0.25 : 0;
  setStemLevel(Math.min(1, speedN * 0.75 + comboN * 0.55 + boost));
}

/* ------------------------------------------------------------------ */
/* Public                                                              */
/* ------------------------------------------------------------------ */

let started = false;

export function startDirector() {
  if (started) return;
  started = true;
  addSimEventListener(onSimEvent);
  useGameStore.subscribe(onStore);
  syncTrack();
  if (typeof window !== 'undefined') window.setInterval(tick, 100);
}

/** Dev/test hook: feed a synthetic sim event through the same mapping as the live sim. */
export function debugSimEvent(e: SimEvent) {
  onSimEvent(e);
}

let moveFlip = 0;

/** UI navigation sounds for menus (move/select/back/buy/denied). */
export const uiSfx = {
  move: () => limited('ui_move', 30, 'ui_move', { variant: (moveFlip ^= 1) }),
  select: () => limited('ui_select', 50, 'ui_select'),
  back: () => limited('ui_back', 50, 'ui_back'),
  buy: () => limited('ui_buy', 80, 'ui_buy'),
  denied: () => limited('ui_denied', 120, 'ui_denied'),
};
