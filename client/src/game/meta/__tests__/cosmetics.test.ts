import { describe, it, expect } from 'vitest';
import {
  SKINS, TRAILS, SKIN_IDS, TRAIL_IDS, DEFAULT_SKIN, DEFAULT_TRAIL, cosmetic, isOwned, purchaseCosmetic,
  selectSkin, selectTrail, checkAchievementUnlocks, applyAchievementUnlocks, achievementProgress,
} from '../cosmetics';
import { defaultSave, migrateSave, type SaveData } from '../../save';

const gems = (n: number): SaveData => ({ ...defaultSave(), totalGems: n, lifetimeGems: n });

describe('catalogue', () => {
  it('has the specified skins and trails with globally unique ids', () => {
    expect(SKIN_IDS).toEqual(['shovel', 'pickaxe', 'drill', 'golden', 'bone', 'crystal']);
    expect(TRAIL_IDS).toHaveLength(5);
    expect(new Set([...SKIN_IDS, ...TRAIL_IDS]).size).toBe(SKIN_IDS.length + TRAIL_IDS.length);
    expect(cosmetic(DEFAULT_SKIN)!.unlock.kind).toBe('default');
    expect(cosmetic(DEFAULT_TRAIL)!.unlock.kind).toBe('default');
    for (const c of [...SKINS, ...TRAILS]) expect(c.color).toMatch(/^#[0-9a-f]{6}$/i);
    expect(cosmetic('bone')!.unlock).toMatchObject({ kind: 'achievement', stat: 'bestDepth', min: 500 });
  });

  it('defaults are owned and selected in a new save', () => {
    const s = defaultSave();
    expect(isOwned(s, 'shovel')).toBe(true);
    expect(isOwned(s, 'dust')).toBe(true);
    expect(isOwned(s, 'golden')).toBe(false);
  });
});

describe('purchaseCosmetic', () => {
  it('buys a priced skin, deducting gems and keeping lifetime gems', () => {
    const r = purchaseCosmetic(gems(1000), 'pickaxe');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.cost).toBe(300);
    expect(r.save.totalGems).toBe(700);
    expect(r.save.lifetimeGems).toBe(1000);
    expect(r.save.unlockedSkins).toEqual(['shovel', 'pickaxe']);
    expect(migrateSave(r.save).unlockedSkins).toEqual(['shovel', 'pickaxe']);
  });

  it('buys a trail', () => {
    const r = purchaseCosmetic(gems(1000), 'ember');
    expect(r.ok && r.save.unlockedTrails).toEqual(['dust', 'ember']);
  });

  it.each([
    ['unknown', 'laser', 1e6],
    ['owned', 'shovel', 1e6],
    ['notForSale', 'bone', 1e6],
    ['insufficient', 'golden', 10],
  ])('fails with %s', (reason, id, bank) => {
    expect(purchaseCosmetic(gems(bank as number), id as string)).toEqual({ ok: false, reason });
  });

  it('cannot buy the same thing twice', () => {
    const r = purchaseCosmetic(gems(1000), 'pickaxe');
    if (!r.ok) throw new Error('setup');
    expect(purchaseCosmetic(r.save, 'pickaxe')).toEqual({ ok: false, reason: 'owned' });
  });
});

describe('select', () => {
  it('selects owned items only, of the right kind', () => {
    const bought = purchaseCosmetic(gems(1000), 'pickaxe');
    if (!bought.ok) throw new Error('setup');
    const r = selectSkin(bought.save, 'pickaxe');
    expect(r.ok && r.save.selectedSkin).toBe('pickaxe');
    expect(selectSkin(defaultSave(), 'golden')).toEqual({ ok: false, reason: 'locked' });
    expect(selectSkin(defaultSave(), 'ember')).toEqual({ ok: false, reason: 'unknown' });
    expect(selectTrail(defaultSave(), 'pickaxe')).toEqual({ ok: false, reason: 'unknown' });
    const t = selectTrail(defaultSave(), 'dust');
    expect(t.ok && t.save.selectedTrail).toBe('dust');
  });
});

describe('achievement unlocks', () => {
  it('nothing for a new save', () => {
    expect(checkAchievementUnlocks(defaultSave())).toEqual([]);
  });

  it('bone unlocks at bestDepth >= 500 (normal or lifetime deepest)', () => {
    const s = { ...defaultSave(), bestDepth: 499 };
    expect(checkAchievementUnlocks(s)).toEqual([]);
    expect(achievementProgress(s, cosmetic('bone')!.unlock)).toEqual({ current: 499, target: 500, done: false });
    expect(checkAchievementUnlocks({ ...s, bestDepth: 500 })).toEqual(['bone']);
    const viaDaily = { ...defaultSave(), lifetime: { ...defaultSave().lifetime, deepest: 600 } };
    expect(checkAchievementUnlocks(viaDaily)).toEqual(['bone']);
  });

  it('crystal (combo) and royal (missions) unlock; apply adds them once', () => {
    const base = defaultSave();
    const s: SaveData = {
      ...base,
      lifetime: { ...base.lifetime, maxCombo: 40 },
      missions: { ...base.missions, completedCount: 25 },
    };
    expect(checkAchievementUnlocks(s).sort()).toEqual(['crystal', 'royal']);
    const a = applyAchievementUnlocks(s);
    expect(a.unlocked.sort()).toEqual(['crystal', 'royal']);
    expect(a.save.unlockedSkins).toContain('crystal');
    expect(a.save.unlockedTrails).toContain('royal');
    expect(checkAchievementUnlocks(a.save)).toEqual([]);
    expect(applyAchievementUnlocks(a.save).save).toBe(a.save);
  });
});
