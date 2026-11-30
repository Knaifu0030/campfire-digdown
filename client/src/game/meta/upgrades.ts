/**
 * Permanent upgrades bought with banked gems. Pure: no storage, no React.
 *
 * Public API
 *   type UpgradeId, UpgradeLevels (= Record<UpgradeId, number>)
 *   UPGRADE_IDS                         display order
 *   UPGRADES[id]: UpgradeDef            { id, name, description, maxLevel, cost(level), effect(level), formatEffect(level) }
 *     cost(level)   = gems to buy level+1 when currently at `level` (0-based), null at maxLevel
 *     effect(level) = total effect at `level` in the unit of the upgrade (seconds, fraction, count, 0/1)
 *   upgradeLevel(save, id): number
 *   nextUpgradeCost(save, id): number | null      null = maxed (or unknown id)
 *   canPurchaseUpgrade(save, id): PurchaseCheck
 *   purchaseUpgrade(save, id): PurchaseResult     returns a NEW save on success (input untouched)
 *   getRunModifiers(save): RunModifiers           plain numbers/booleans for the sim (normal runs)
 *   totalUpgradeCost(): number                    gems needed for the whole tree
 *   sanitiseUpgradeLevels(raw): UpgradeLevels     used by save.ts
 *
 * Costs: cost(level) = round5(base * UPGRADE_COST_SCALE * growth^level); Second
 * Wind is a flat 8000. See UPGRADE_COST_SCALE for the targets.
 */
import type { SaveData } from '../save';
import { makeModifiers, type RunModifiers } from '../sim/modifiers';

export type { RunModifiers } from '../sim/modifiers';

export type UpgradeId =
  | 'magnetDuration'
  | 'shieldDuration'
  | 'drillDuration'
  | 'dashCooldown'
  | 'comboWindow'
  | 'gemValue'
  | 'headStart'
  | 'luckyDig'
  | 'revive';

export type UpgradeLevels = Record<UpgradeId, number>;

export interface UpgradeDef {
  id: UpgradeId;
  name: string;
  description: string;
  maxLevel: number;
  /** Gems to go from `level` to `level + 1`; null when `level >= maxLevel`. */
  cost(level: number): number | null;
  /** Total effect at `level` (unit depends on the upgrade). */
  effect(level: number): number;
  /** Human-readable total effect at `level`, e.g. "+3.0s", "-0.10s", "+20%", "On". */
  formatEffect(level: number): string;
}

export const UPGRADE_IDS: readonly UpgradeId[] = [
  'magnetDuration', 'shieldDuration', 'drillDuration', 'dashCooldown', 'comboWindow',
  'gemValue', 'luckyDig', 'headStart', 'revive',
];

const round5 = (n: number) => Math.max(5, Math.round(n / 5) * 5);

function def(
  id: UpgradeId,
  name: string,
  description: string,
  maxLevel: number,
  base: number,
  growth: number,
  perLevel: number,
  format: (total: number) => string,
): UpgradeDef {
  const clampLevel = (l: number) => Math.max(0, Math.min(maxLevel, Math.floor(l)));
  return {
    id,
    name,
    description,
    maxLevel,
    cost: (level) => (level >= maxLevel || level < 0 ? null : round5(base * growth ** Math.floor(level))),
    effect: (level) => Math.round(clampLevel(level) * perLevel * 1000) / 1000,
    formatEffect(level) {
      return format(this.effect(level));
    },
  };
}

const secs = (sign: string) => (t: number) => `${sign}${Math.abs(t).toFixed(Math.abs(t) < 1 && t !== 0 ? 2 : 1)}s`;
const pct = (f: number) => `+${Math.round(f * 100)}%`;
const onOff = (v: number) => (v > 0 ? 'On' : 'Off');

/**
 * Economy scale applied to every upgrade's base cost (except Second Wind, priced
 * on its own). Tuned with `npm run balance` (economy replay): first upgrade after
 * ~2-3 average runs, whole tree in ~6-10 h of play.
 */
export const UPGRADE_COST_SCALE = 5.5;
const sc = (base: number) => base * UPGRADE_COST_SCALE;

export const UPGRADES: Readonly<Record<UpgradeId, UpgradeDef>> = {
  magnetDuration: def('magnetDuration', 'Strong Magnet', 'Magnet lasts 1.5s longer per level.', 5, sc(80), 1.6, 1.5, secs('+')),
  shieldDuration: def('shieldDuration', 'Sturdy Shield', 'Shield lasts 3s longer per level.', 5, sc(100), 1.6, 3, secs('+')),
  drillDuration: def('drillDuration', 'Long Drill', 'Drill lasts 0.5s longer per level.', 4, sc(120), 1.7, 0.5, secs('+')),
  dashCooldown: def('dashCooldown', 'Quick Dash', 'Dash recharges 0.05s faster per level.', 4, sc(150), 1.8, 0.05, secs('-')),
  comboWindow: def('comboWindow', 'Combo Keeper', 'Combo window is 0.25s longer per level.', 4, sc(120), 1.7, 0.25, secs('+')),
  gemValue: def('gemValue', 'Gem Polish', 'Bank 10% more gems at the end of each run per level.', 5, sc(200), 1.75, 0.1, pct),
  luckyDig: def('luckyDig', 'Lucky Dig', 'Powerups appear 10% more often per level.', 3, sc(150), 2, 0.1, pct),
  headStart: def('headStart', 'Head Start', 'Start every run with a 90s shield.', 1, sc(400), 1, 1, onOff),
  revive: def('revive', 'Second Wind', 'Once per run, survive a fatal hit and blast a way through.', 1, 8000, 1, 1, onOff),
};

export function isUpgradeId(id: unknown): id is UpgradeId {
  return typeof id === 'string' && Object.prototype.hasOwnProperty.call(UPGRADES, id);
}

export function sanitiseUpgradeLevels(raw: unknown): UpgradeLevels {
  const out = {} as UpgradeLevels;
  const r = typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  for (const id of UPGRADE_IDS) {
    const v = r[id];
    out[id] = typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(UPGRADES[id].maxLevel, Math.floor(v))) : 0;
  }
  return out;
}

export function upgradeLevel(save: SaveData, id: UpgradeId): number {
  return save.upgrades[id] ?? 0;
}

export function nextUpgradeCost(save: SaveData, id: UpgradeId): number | null {
  if (!isUpgradeId(id)) return null;
  return UPGRADES[id].cost(upgradeLevel(save, id));
}

export type PurchaseFailReason = 'unknown' | 'maxed' | 'insufficient';
export type PurchaseCheck = { ok: true; cost: number } | { ok: false; reason: PurchaseFailReason; cost?: number };
export type PurchaseResult =
  | { ok: true; save: SaveData; cost: number; level: number }
  | { ok: false; reason: PurchaseFailReason };

export function canPurchaseUpgrade(save: SaveData, id: UpgradeId): PurchaseCheck {
  if (!isUpgradeId(id)) return { ok: false, reason: 'unknown' };
  const cost = nextUpgradeCost(save, id);
  if (cost === null) return { ok: false, reason: 'maxed' };
  if (save.totalGems < cost) return { ok: false, reason: 'insufficient', cost };
  return { ok: true, cost };
}

/** Buy the next level of `id`. Pure: returns a new save on success. */
export function purchaseUpgrade(save: SaveData, id: UpgradeId): PurchaseResult {
  const check = canPurchaseUpgrade(save, id);
  if (!check.ok) return { ok: false, reason: check.reason };
  const level = upgradeLevel(save, id) + 1;
  return {
    ok: true,
    cost: check.cost,
    level,
    save: { ...save, totalGems: save.totalGems - check.cost, upgrades: { ...save.upgrades, [id]: level } },
  };
}

/** Modifiers for a NORMAL run from the purchased upgrades. (Daily runs use IDENTITY_MODIFIERS.) */
export function getRunModifiers(save: SaveData): RunModifiers {
  const lv = (id: UpgradeId) => upgradeLevel(save, id);
  const fx = (id: UpgradeId) => UPGRADES[id].effect(lv(id));
  return makeModifiers({
    magnetDurationBonus: fx('magnetDuration'),
    shieldDurationBonus: fx('shieldDuration'),
    drillDurationBonus: fx('drillDuration'),
    dashCooldownReduction: fx('dashCooldown'),
    comboWindowBonus: fx('comboWindow'),
    gemValueMult: Math.round((1 + fx('gemValue')) * 1000) / 1000,
    powerupWeightMult: Math.round((1 + fx('luckyDig')) * 1000) / 1000,
    startShield: lv('headStart') > 0,
    revives: fx('revive'),
  });
}

export function totalUpgradeCost(): number {
  let total = 0;
  for (const id of UPGRADE_IDS) {
    const d = UPGRADES[id];
    for (let l = 0; l < d.maxLevel; l++) total += d.cost(l) ?? 0;
  }
  return total;
}
