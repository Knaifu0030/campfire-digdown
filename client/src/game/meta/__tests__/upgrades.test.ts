import { describe, it, expect } from 'vitest';
import {
  UPGRADES, UPGRADE_IDS, UPGRADE_COST_SCALE, purchaseUpgrade, canPurchaseUpgrade, nextUpgradeCost, getRunModifiers, totalUpgradeCost,
  type UpgradeId,
} from '../upgrades';
import { defaultSave, type SaveData } from '../../save';
import { IDENTITY_MODIFIERS } from '../../sim/modifiers';
import { createSim, effectiveDashCooldown, powerupDuration } from '../../sim/simulation';
import { DASH_COOLDOWN, MAGNET_DURATION } from '../../constants';

const rich = (gems = 1e9): SaveData => ({ ...defaultSave(), totalGems: gems, lifetimeGems: gems });

function maxOut(save: SaveData, id: UpgradeId): SaveData {
  let s = save;
  for (;;) {
    const r = purchaseUpgrade(s, id);
    if (!r.ok) return s;
    s = r.save;
  }
}

describe('upgrade table', () => {
  it('has the proposed set with the specified max levels', () => {
    expect(Object.fromEntries(UPGRADE_IDS.map((id) => [id, UPGRADES[id].maxLevel]))).toEqual({
      magnetDuration: 5, shieldDuration: 5, drillDuration: 4, dashCooldown: 4, comboWindow: 4,
      gemValue: 5, luckyDig: 3, headStart: 1, revive: 1,
    });
    for (const id of UPGRADE_IDS) {
      expect(UPGRADES[id].id).toBe(id);
      expect(UPGRADES[id].name.length).toBeGreaterThan(0);
      expect(UPGRADES[id].description.length).toBeGreaterThan(0);
    }
  });

  it.each(UPGRADE_IDS)('%s: cost curve is positive, integer, non-decreasing and null at max', (id) => {
    const d = UPGRADES[id];
    let prev = 0;
    for (let l = 0; l < d.maxLevel; l++) {
      const c = d.cost(l)!;
      expect(Number.isInteger(c) && c > 0).toBe(true);
      expect(c).toBeGreaterThanOrEqual(prev);
      prev = c;
    }
    expect(d.cost(d.maxLevel)).toBeNull();
  });

  it.each(UPGRADE_IDS)('%s: effect is 0 at level 0 and increases monotonically', (id) => {
    const d = UPGRADES[id];
    expect(d.effect(0)).toBe(0);
    for (let l = 1; l <= d.maxLevel; l++) expect(d.effect(l)).toBeGreaterThan(d.effect(l - 1));
    expect(d.effect(d.maxLevel + 3)).toBe(d.effect(d.maxLevel));
    expect(typeof d.formatEffect(1)).toBe('string');
  });

  it('per-level effects match the design', () => {
    expect(UPGRADES.magnetDuration.effect(2)).toBe(3);
    expect(UPGRADES.shieldDuration.effect(1)).toBe(3);
    expect(UPGRADES.drillDuration.effect(4)).toBe(2);
    expect(UPGRADES.dashCooldown.effect(4)).toBe(0.2);
    expect(UPGRADES.comboWindow.effect(4)).toBe(1);
    expect(UPGRADES.gemValue.effect(5)).toBe(0.5);
    expect(UPGRADES.luckyDig.effect(3)).toBe(0.3);
  });

  it('economy: costs are the base table times UPGRADE_COST_SCALE (round to 5), Second Wind is 8000', () => {
    const cheapest = Math.min(...UPGRADE_IDS.map((id) => UPGRADES[id].cost(0)!));
    expect(cheapest).toBe(Math.round((80 * UPGRADE_COST_SCALE) / 5) * 5);
    expect(UPGRADES.magnetDuration.cost(1)).toBe(Math.max(5, Math.round((80 * UPGRADE_COST_SCALE * 1.6) / 5) * 5));
    expect(UPGRADES.headStart.cost(0)).toBe(400 * UPGRADE_COST_SCALE);
    expect(UPGRADES.revive.cost(0)).toBe(8000);
    expect(totalUpgradeCost()).toBeGreaterThan(30000);
  });
});

describe('purchaseUpgrade', () => {
  it('deducts the cost, bumps the level and does not mutate the input', () => {
    const s = rich(500);
    const before = JSON.stringify(s);
    const r = purchaseUpgrade(s, 'magnetDuration');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.cost).toBe(UPGRADES.magnetDuration.cost(0));
    expect(r.level).toBe(1);
    expect(r.save.totalGems).toBe(500 - r.cost);
    expect(r.save.lifetimeGems).toBe(500);
    expect(r.save.upgrades.magnetDuration).toBe(1);
    expect(JSON.stringify(s)).toBe(before);
  });

  it('fails with insufficient gems', () => {
    const s = rich(UPGRADES.shieldDuration.cost(0)! - 1);
    expect(purchaseUpgrade(s, 'shieldDuration')).toEqual({ ok: false, reason: 'insufficient' });
    expect(canPurchaseUpgrade(s, 'shieldDuration')).toEqual({ ok: false, reason: 'insufficient', cost: UPGRADES.shieldDuration.cost(0) });
  });

  it('exact cost is enough', () => {
    expect(purchaseUpgrade(rich(UPGRADES.revive.cost(0)!), 'revive').ok).toBe(true);
  });

  it('fails at max level', () => {
    const s = maxOut(rich(), 'headStart');
    expect(s.upgrades.headStart).toBe(1);
    expect(purchaseUpgrade(s, 'headStart')).toEqual({ ok: false, reason: 'maxed' });
    expect(nextUpgradeCost(s, 'headStart')).toBeNull();
  });

  it('fails for unknown ids', () => {
    expect(purchaseUpgrade(rich(), 'laser' as UpgradeId)).toEqual({ ok: false, reason: 'unknown' });
  });

  it('buying a whole line costs the sum of its curve', () => {
    const s = maxOut(rich(10000), 'magnetDuration');
    const sum = [0, 1, 2, 3, 4].reduce((a, l) => a + UPGRADES.magnetDuration.cost(l)!, 0);
    expect(s.totalGems).toBe(10000 - sum);
    expect(s.upgrades.magnetDuration).toBe(5);
  });
});

describe('getRunModifiers', () => {
  it('no upgrades => identity modifiers', () => {
    expect(getRunModifiers(defaultSave())).toEqual(IDENTITY_MODIFIERS);
  });

  it('maps every upgrade onto the modifiers', () => {
    let s = rich();
    for (const id of UPGRADE_IDS) s = maxOut(s, id);
    expect(getRunModifiers(s)).toEqual({
      magnetDurationBonus: 7.5, shieldDurationBonus: 15, drillDurationBonus: 2, speedBurstDurationBonus: 0,
      dashCooldownReduction: 0.2, comboWindowBonus: 1, startShield: true, revives: 1,
      powerupWeightMult: 1.3, gemValueMult: 1.5,
    });
  });

  it('modifiers feed the sim', () => {
    let s = rich();
    s = maxOut(s, 'magnetDuration');
    s = maxOut(s, 'dashCooldown');
    const sim = createSim(1, { pregenerate: false, modifiers: getRunModifiers(s) });
    expect(powerupDuration(sim, 'magnet')).toBe(MAGNET_DURATION + 7.5);
    expect(effectiveDashCooldown(sim)).toBeCloseTo(DASH_COOLDOWN - 0.2, 9);
  });
});
