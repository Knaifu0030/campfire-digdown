import { create } from 'zustand';
import { subscribeWithSelector } from 'zustand/middleware';
import { GameEvent } from './constants';
import { loadSave, updateSave } from './save';

const initialSave = loadSave();

/** Per-run UI fields reset at the start of every run. */
const RUN_DEFAULTS = {
  score: 0,
  combo: 0,
  multiplier: 1,
  comboTimerPct: 0,
  bestCombo: 0,
  heat: 0,
  drillActive: false,
  drillTimer: 0,
  pendingEvent: GameEvent.NONE,
  warningLeft: 0,
};

export interface GameStoreState {
  phase: 'menu' | 'playing' | 'gameover';
  paused: boolean;
  menuTransition: number;
  depth: number;
  gems: number;
  score: number;
  combo: number;
  /** Combo score multiplier (1..5), quantised to 0.1. */
  multiplier: number;
  /** Fraction (0..1) of the combo window left. */
  comboTimerPct: number;
  bestCombo: number;
  /** Lava heat 0..1, quantised to 0.02. */
  heat: number;
  drillActive: boolean;
  drillTimer: number;
  /** Announced world event that has not started yet, and seconds until it does. */
  pendingEvent: GameEvent;
  warningLeft: number;
  bestDepth: number;
  bestScore: number;
  /** Set when a run ends: which records the finished run broke. */
  newBestDepth: boolean;
  newBestScore: boolean;
  /** Persistent gem bank across runs (includes the finished run once the game is over). */
  totalGems: number;
  shieldActive: boolean;
  magnetActive: boolean;
  speedBurstActive: boolean;
  shieldTimer: number;
  magnetTimer: number;
  speedBurstTimer: number;
  activeEvent: GameEvent;
  eventTimeLeft: number;
  dashCooldownPct: number;
}

interface GameStore extends GameStoreState {
  startGame: () => void;
  endGame: () => void;
  restart: () => void;
  togglePause: () => void;
  setPaused: (p: boolean) => void;
  setMenuTransition: (v: number) => void;
}

export const useGameStore = create<GameStore>()(
  subscribeWithSelector((set) => ({
    phase: 'menu' as const,
    paused: false,
    menuTransition: 0,
    depth: 0,
    gems: 0,
    ...RUN_DEFAULTS,
    bestDepth: initialSave.bestDepth,
    bestScore: initialSave.bestScore,
    newBestDepth: false,
    newBestScore: false,
    totalGems: initialSave.totalGems,
    shieldActive: false,
    magnetActive: false,
    speedBurstActive: false,
    shieldTimer: 0,
    magnetTimer: 0,
    speedBurstTimer: 0,
    activeEvent: GameEvent.NONE,
    eventTimeLeft: 0,
    dashCooldownPct: 0,

    startGame: () =>
      set({
        phase: 'playing',
        paused: false,
        depth: 0,
        gems: 0,
        ...RUN_DEFAULTS,
        newBestDepth: false,
        newBestScore: false,
        shieldActive: false,
        magnetActive: false,
        speedBurstActive: false,
        shieldTimer: 0,
        magnetTimer: 0,
        speedBurstTimer: 0,
        activeEvent: GameEvent.NONE,
        eventTimeLeft: 0,
        dashCooldownPct: 0,
      }),

    endGame: () =>
      set((state) => {
        if (state.phase === 'gameover') return {};
        const depth = Math.floor(state.depth);
        const score = Math.floor(state.score);
        const prev = loadSave();
        const bestDepth = Math.max(prev.bestDepth, depth);
        const bestScore = Math.max(prev.bestScore, score);
        const saved = updateSave({
          bestDepth,
          bestScore,
          totalGems: prev.totalGems + state.gems,
          runs: prev.runs + 1,
        });
        return {
          phase: 'gameover',
          paused: false,
          bestDepth: saved.bestDepth,
          bestScore: saved.bestScore,
          newBestDepth: depth > prev.bestDepth,
          newBestScore: score > prev.bestScore,
          totalGems: saved.totalGems,
        };
      }),

    restart: () => set({ phase: 'menu', paused: false, menuTransition: 0 }),

    togglePause: () =>
      set((state) => {
        if (state.phase !== 'playing') return {};
        return { paused: !state.paused };
      }),

    setPaused: (p) => set({ paused: p }),

    setMenuTransition: (v) => set({ menuTransition: v }),
  })),
);
