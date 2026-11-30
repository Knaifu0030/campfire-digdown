/**
 * zustand store: UI-facing game state (synced from the sim by session.ts) and
 * the persisted meta-progression snapshot.
 *
 * Run lifecycle (see session.ts for the entry points):
 *   session.startRun({ mode })  -> resets the sim, then calls beginRun(config) here
 *   MenuScene3D                 -> startGame() (phase 'playing') when the dig-in transition ends
 *   session.finishRun()         -> finishRun(runResult) here: banks gems, bests, missions,
 *                                  unlocks, lifetime stats, ONE save write, lastRunSummary.
 *                                  No-op once phase is 'gameover' (no double counting).
 *   endGame()                   -> legacy alias of finishRun() using the store's own score/depth/gems.
 *
 * Meta state for screens: `meta` (MetaState from meta/progression.ts) plus the
 * actions buyUpgrade / buyCosmetic / selectSkin / selectTrail / setTutorialDone,
 * each reading the current save, applying the pure rule, persisting and
 * returning { ok: true } or { ok: false, reason }.
 */
import { create } from 'zustand';
import { subscribeWithSelector } from 'zustand/middleware';
import { GameEvent } from './constants';
import { loadSave, writeSave, type SaveData } from './save';
import { purchaseUpgrade, type UpgradeId, type PurchaseFailReason } from './meta/upgrades';
import { purchaseCosmetic, selectSkin as selectSkinRule, selectTrail as selectTrailRule } from './meta/cosmetics';
import { finishRunOnSave, metaFromSave, type MetaState, type RunConfig, type RunSummary } from './meta/progression';
import { emptyRunResult, type RunMode, type RunResult } from './meta/runResult';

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
  revivesLeft: 0,
  invulnerable: false,
};

export type ActionResult<R extends string = string> = { ok: true } | { ok: false; reason: R };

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
  /** Revives left this run (revive upgrade) and whether post-revive invulnerability is active. */
  revivesLeft: number;
  invulnerable: boolean;
  /** Normal-mode records. */
  bestDepth: number;
  bestScore: number;
  /** Set when a run ends: which records the finished run broke (daily mode: vs. today's attempts). */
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

  /** Mode of the current / last run. */
  runMode: RunMode;
  /** Seed of the current / last run. */
  runSeed: number;
  /** UTC date key of the current daily run (null in normal mode). */
  runDailyDate: string | null;
  /** Gem bank multiplier for the current run (1 in daily mode). */
  runGemValueMult: number;
  /** Save-derived meta-progression snapshot (refreshed after every save write). */
  meta: MetaState;
  /** Result of the last finished run, for the game-over screen. Null until a run finishes. */
  lastRunSummary: RunSummary | null;
}

interface GameStore extends GameStoreState {
  /** Record the configuration of a run that session.startRun just reset the sim for. */
  beginRun: (config: RunConfig) => void;
  startGame: () => void;
  /**
   * Single end-of-run path. `run` normally comes from session.finishRun (sim stats);
   * without it a minimal result is built from the store's score/depth/gems/bestCombo.
   * Returns the summary, or null if the run was already finished.
   */
  finishRun: (run?: RunResult) => RunSummary | null;
  /** Legacy alias: finishRun() from store fields. */
  endGame: () => void;
  restart: () => void;
  togglePause: () => void;
  setPaused: (p: boolean) => void;
  setMenuTransition: (v: number) => void;
  buyUpgrade: (id: UpgradeId) => ActionResult<PurchaseFailReason>;
  buyCosmetic: (id: string) => ActionResult<'unknown' | 'owned' | 'notForSale' | 'insufficient'>;
  selectSkin: (id: string) => ActionResult<'unknown' | 'locked'>;
  selectTrail: (id: string) => ActionResult<'unknown' | 'locked'>;
  setTutorialDone: (done?: boolean) => void;
  /** Re-read the save (e.g. when the menu opens, to roll the daily record over midnight). */
  refreshMeta: () => void;
}

/** Store fields derived from a save. */
function fromSave(save: SaveData) {
  return {
    bestDepth: save.bestDepth,
    bestScore: save.bestScore,
    totalGems: save.totalGems,
    meta: metaFromSave(save),
  };
}

export const useGameStore = create<GameStore>()(
  subscribeWithSelector((set, get) => {
    /** Load the current save, apply `rule`, persist on success, refresh the store. */
    function mutateSave<R extends string>(
      rule: (save: SaveData) => { ok: true; save: SaveData } | { ok: false; reason: R },
    ): ActionResult<R> {
      const res = rule(loadSave());
      if (!res.ok) return { ok: false, reason: res.reason };
      set(fromSave(writeSave(res.save)));
      return { ok: true };
    }

    return {
      phase: 'menu' as const,
      paused: false,
      menuTransition: 0,
      depth: 0,
      gems: 0,
      ...RUN_DEFAULTS,
      ...fromSave(initialSave),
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
      runMode: 'normal' as RunMode,
      runSeed: 0,
      runDailyDate: null,
      runGemValueMult: 1,
      lastRunSummary: null,

      beginRun: (config) =>
        set({
          runMode: config.mode,
          runSeed: config.seed,
          runDailyDate: config.mode === 'daily' ? config.dailyDate ?? null : null,
          runGemValueMult: config.mode === 'daily' ? 1 : config.modifiers.gemValueMult,
          revivesLeft: config.modifiers.revives,
        }),

      startGame: () =>
        set({
          phase: 'playing',
          paused: false,
          depth: 0,
          gems: 0,
          ...RUN_DEFAULTS,
          revivesLeft: get().revivesLeft,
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
          lastRunSummary: null,
        }),

      finishRun: (run) => {
        const state = get();
        if (state.phase === 'gameover') return null;
        const result: RunResult = run ?? {
          ...emptyRunResult(state.runMode),
          score: Math.floor(state.score),
          depth: Math.floor(state.depth),
          gems: state.gems,
          bestCombo: state.bestCombo,
          gemValueMult: state.runGemValueMult,
          ...(state.runMode === 'daily' && state.runDailyDate ? { dailyDate: state.runDailyDate } : {}),
        };
        const { save, summary } = finishRunOnSave(loadSave(), result);
        const saved = writeSave(save);
        set({
          phase: 'gameover',
          paused: false,
          ...fromSave(saved),
          newBestDepth: summary.newBestDepth,
          newBestScore: summary.newBestScore,
          lastRunSummary: summary,
        });
        return summary;
      },

      endGame: () => {
        get().finishRun();
      },

      restart: () => set({ phase: 'menu', paused: false, menuTransition: 0 }),

      togglePause: () =>
        set((state) => {
          if (state.phase !== 'playing') return {};
          return { paused: !state.paused };
        }),

      setPaused: (p) => set({ paused: p }),

      setMenuTransition: (v) => set({ menuTransition: v }),

      buyUpgrade: (id) => mutateSave((s) => purchaseUpgrade(s, id)),
      buyCosmetic: (id) => mutateSave((s) => purchaseCosmetic(s, id)),
      selectSkin: (id) => mutateSave((s) => selectSkinRule(s, id)),
      selectTrail: (id) => mutateSave((s) => selectTrailRule(s, id)),

      setTutorialDone: (done = true) => {
        set(fromSave(writeSave({ ...loadSave(), tutorialDone: done })));
      },

      refreshMeta: () => set(fromSave(loadSave())),
    };
  }),
);
