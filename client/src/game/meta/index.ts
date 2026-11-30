/**
 * Meta-progression layer (pure, no React / storage). Barrel export for screens.
 *
 *   upgrades.ts     permanent upgrades, costs, getRunModifiers
 *   missions.ts     three active missions, progress, rewards, deterministic replacement
 *   daily.ts        daily challenge date key / seed / record + history
 *   cosmetics.ts    skins + trails catalogue, purchase / select / achievement unlocks
 *   runResult.ts    RunResult (what a finished or live run reports)
 *   progression.ts  planRun, finishRunOnSave (banking + bests + stats + missions + unlocks), metaFromSave
 *
 * Persistence lives in ../save.ts; the store actions (buyUpgrade, buyCosmetic,
 * selectSkin, selectTrail, ...) in ../useGameStore.ts; startRun / finishRun in ../session.ts.
 */
export * from './upgrades';
export * from './missions';
export * from './daily';
export * from './cosmetics';
export * from './runResult';
export * from './progression';
export { IDENTITY_MODIFIERS, makeModifiers } from '../sim/modifiers';
