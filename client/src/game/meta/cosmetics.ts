/**
 * Cosmetics catalogue (player skins and dig trails) and ownership logic. Pure
 * data + pure functions; the 3D models / trail rendering come later and only
 * need `save.selectedSkin` / `save.selectedTrail` and the `color` of a trail.
 *
 * Public API
 *   type CosmeticKind ('skin' | 'trail'), UnlockRule, CosmeticDef, AchievementStat
 *   SKINS, TRAILS (display order), SKIN_IDS, TRAIL_IDS, DEFAULT_SKIN ('shovel'), DEFAULT_TRAIL ('dust')
 *   cosmetic(id): CosmeticDef | undefined          looks up skins and trails (ids are globally unique)
 *   isOwned(save, id): boolean
 *   achievementProgress(save, rule): { current, target, done }  for "locked: reach 500m" displays
 *   purchaseCosmetic(save, id): { ok: true, save, cost } | { ok: false, reason }
 *       reasons: 'unknown' | 'owned' | 'notForSale' (achievement unlock) | 'insufficient'
 *   selectSkin(save, id) / selectTrail(save, id): { ok: true, save } | { ok: false, reason: 'unknown' | 'locked' }
 *   checkAchievementUnlocks(save): string[]        ids whose achievement is met but not yet owned
 *   applyAchievementUnlocks(save): { save, unlocked: string[] }
 *   sanitiseOwned(raw, ids, defaultId)             (used by save.ts)
 */
import type { SaveData } from '../save';

export type CosmeticKind = 'skin' | 'trail';

/** Save-derived numbers an achievement can test. */
export type AchievementStat =
  | 'bestDepth' | 'bestScore' | 'maxCombo' | 'lifetimeGems' | 'missionsCompleted' | 'runs' | 'crackedSmashed';

export type UnlockRule =
  | { kind: 'default' }
  | { kind: 'price'; gems: number }
  | { kind: 'achievement'; stat: AchievementStat; min: number; label: string };

export interface CosmeticDef {
  id: string;
  kind: CosmeticKind;
  name: string;
  unlock: UnlockRule;
  /** Primary colour hint for UI / rendering (hex). */
  color: string;
}

export const DEFAULT_SKIN = 'shovel';
export const DEFAULT_TRAIL = 'dust';

export const SKINS: readonly CosmeticDef[] = [
  { id: 'shovel', kind: 'skin', name: 'Trusty Shovel', unlock: { kind: 'default' }, color: '#b0773c' },
  { id: 'pickaxe', kind: 'skin', name: 'Pickaxe', unlock: { kind: 'price', gems: 300 }, color: '#8a8f99' },
  { id: 'drill', kind: 'skin', name: 'Power Drill', unlock: { kind: 'price', gems: 900 }, color: '#f2b233' },
  { id: 'golden', kind: 'skin', name: 'Golden Shovel', unlock: { kind: 'price', gems: 3000 }, color: '#ffd84a' },
  { id: 'bone', kind: 'skin', name: 'Bone Digger', unlock: { kind: 'achievement', stat: 'bestDepth', min: 500, label: 'Reach 500m' }, color: '#e8e0cc' },
  { id: 'crystal', kind: 'skin', name: 'Crystal Pick', unlock: { kind: 'achievement', stat: 'maxCombo', min: 40, label: 'Reach a x40 combo' }, color: '#7fe3ff' },
];

export const TRAILS: readonly CosmeticDef[] = [
  { id: 'dust', kind: 'trail', name: 'Dust', unlock: { kind: 'default' }, color: '#a08060' },
  { id: 'ember', kind: 'trail', name: 'Ember', unlock: { kind: 'price', gems: 200 }, color: '#ff6a1f' },
  { id: 'frost', kind: 'trail', name: 'Frost', unlock: { kind: 'price', gems: 450 }, color: '#8fd8ff' },
  { id: 'toxic', kind: 'trail', name: 'Toxic', unlock: { kind: 'price', gems: 700 }, color: '#7dff4a' },
  { id: 'royal', kind: 'trail', name: 'Royal', unlock: { kind: 'achievement', stat: 'missionsCompleted', min: 25, label: 'Complete 25 missions' }, color: '#b05cff' },
];

export const SKIN_IDS: readonly string[] = SKINS.map((c) => c.id);
export const TRAIL_IDS: readonly string[] = TRAILS.map((c) => c.id);

const ALL = new Map<string, CosmeticDef>([...SKINS, ...TRAILS].map((c) => [c.id, c]));

export function cosmetic(id: string): CosmeticDef | undefined {
  return ALL.get(id);
}

function ownedList(save: SaveData, kind: CosmeticKind): string[] {
  return kind === 'skin' ? save.unlockedSkins : save.unlockedTrails;
}

export function isOwned(save: SaveData, id: string): boolean {
  const c = cosmetic(id);
  return !!c && (c.unlock.kind === 'default' || ownedList(save, c.kind).includes(id));
}

function statValue(save: SaveData, stat: AchievementStat): number {
  switch (stat) {
    case 'bestDepth': return Math.max(save.bestDepth, save.lifetime.deepest);
    case 'bestScore': return Math.max(save.bestScore, save.lifetime.highestScore);
    case 'maxCombo': return save.lifetime.maxCombo;
    case 'lifetimeGems': return save.lifetimeGems;
    case 'missionsCompleted': return save.missions.completedCount;
    case 'runs': return save.runs;
    case 'crackedSmashed': return save.lifetime.crackedSmashed;
  }
}

export function achievementProgress(save: SaveData, rule: UnlockRule): { current: number; target: number; done: boolean } {
  if (rule.kind !== 'achievement') return { current: 0, target: 0, done: rule.kind === 'default' };
  const current = statValue(save, rule.stat);
  return { current, target: rule.min, done: current >= rule.min };
}

function withOwned(save: SaveData, c: CosmeticDef): SaveData {
  return c.kind === 'skin'
    ? { ...save, unlockedSkins: [...save.unlockedSkins, c.id] }
    : { ...save, unlockedTrails: [...save.unlockedTrails, c.id] };
}

export type CosmeticPurchaseResult =
  | { ok: true; save: SaveData; cost: number }
  | { ok: false; reason: 'unknown' | 'owned' | 'notForSale' | 'insufficient' };

export function purchaseCosmetic(save: SaveData, id: string): CosmeticPurchaseResult {
  const c = cosmetic(id);
  if (!c) return { ok: false, reason: 'unknown' };
  if (isOwned(save, id)) return { ok: false, reason: 'owned' };
  if (c.unlock.kind !== 'price') return { ok: false, reason: 'notForSale' };
  const cost = c.unlock.gems;
  if (save.totalGems < cost) return { ok: false, reason: 'insufficient' };
  return { ok: true, cost, save: { ...withOwned(save, c), totalGems: save.totalGems - cost } };
}

export type SelectResult = { ok: true; save: SaveData } | { ok: false; reason: 'unknown' | 'locked' };

function select(save: SaveData, id: string, kind: CosmeticKind): SelectResult {
  const c = cosmetic(id);
  if (!c || c.kind !== kind) return { ok: false, reason: 'unknown' };
  if (!isOwned(save, id)) return { ok: false, reason: 'locked' };
  return { ok: true, save: kind === 'skin' ? { ...save, selectedSkin: id } : { ...save, selectedTrail: id } };
}

export function selectSkin(save: SaveData, id: string): SelectResult {
  return select(save, id, 'skin');
}

export function selectTrail(save: SaveData, id: string): SelectResult {
  return select(save, id, 'trail');
}

export function checkAchievementUnlocks(save: SaveData): string[] {
  const out: string[] = [];
  for (const c of [...SKINS, ...TRAILS]) {
    if (c.unlock.kind === 'achievement' && !isOwned(save, c.id) && achievementProgress(save, c.unlock).done) out.push(c.id);
  }
  return out;
}

export function applyAchievementUnlocks(save: SaveData): { save: SaveData; unlocked: string[] } {
  const unlocked = checkAchievementUnlocks(save);
  let next = save;
  for (const id of unlocked) next = withOwned(next, cosmetic(id)!);
  return { save: next, unlocked };
}

/** Known ids only, deduped, default first. */
export function sanitiseOwned(raw: unknown, ids: readonly string[], defaultId: string): string[] {
  const out = [defaultId];
  if (Array.isArray(raw)) {
    for (const v of raw) if (typeof v === 'string' && ids.includes(v) && !out.includes(v)) out.push(v);
  }
  return out;
}
