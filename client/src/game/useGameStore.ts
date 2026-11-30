import { create } from 'zustand';
import { subscribeWithSelector } from 'zustand/middleware';
import { GameEvent } from './constants';
import { loadSave, updateSave } from './save';

const initialSave = loadSave();

export interface GameStoreState {
  phase: 'menu' | 'playing' | 'gameover';
  paused: boolean;
  menuTransition: number;
  depth: number;
  gems: number;
  highScore: number;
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
    highScore: initialSave.highScore,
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
        const highScore = Math.max(state.highScore, Math.floor(state.depth));
        const saved = updateSave({
          highScore,
          totalGems: loadSave().totalGems + state.gems,
          runs: loadSave().runs + 1,
        });
        return { phase: 'gameover', paused: false, highScore, totalGems: saved.totalGems };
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
