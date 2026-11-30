/**
 * Run modifiers: the numeric knobs that meta-progression (upgrades) applies to
 * a single run. Pure data, no imports from the meta layer, so the sim can
 * depend on it without knowing about saves or upgrades.
 *
 * The simulation stores a copy on `SimState.modifiers` at reset. Every field's
 * identity value (IDENTITY_MODIFIERS) reproduces the unmodified game exactly,
 * so a sim created without modifiers is bit-identical to one created with
 * `IDENTITY_MODIFIERS`.
 *
 * Who reads what:
 *   - sim/simulation.ts: the duration bonuses, dashCooldownReduction,
 *     comboWindowBonus, startShield, revives.
 *   - level generator (via sim/simulation.ts generateAhead): powerupWeightMult.
 *   - run end / banking (meta layer): gemValueMult. The sim never applies it.
 */
export interface RunModifiers {
  /** Seconds added to every magnet pickup. */
  magnetDurationBonus: number;
  /** Seconds added to every shield pickup (not to the head-start shield, which is HEAD_START_SHIELD_DURATION). */
  shieldDurationBonus: number;
  /** Seconds added to every drill pickup. */
  drillDurationBonus: number;
  /** Seconds added to every speed-burst pickup. */
  speedBurstDurationBonus: number;
  /** Seconds subtracted from the dash cooldown (clamped so the cooldown stays >= the dash itself). */
  dashCooldownReduction: number;
  /** Seconds added to the combo window. */
  comboWindowBonus: number;
  /** Start the run with an active shield lasting HEAD_START_SHIELD_DURATION seconds. */
  startShield: boolean;
  /** Automatic revives available this run. */
  revives: number;
  /** Multiplier on powerup spawn weight, for the level generator (1 = unchanged). */
  powerupWeightMult: number;
  /** Multiplier on gems banked at the end of the run (1 = unchanged). Applied by the meta layer, not the sim. */
  gemValueMult: number;
}

export const IDENTITY_MODIFIERS: Readonly<RunModifiers> = Object.freeze({
  magnetDurationBonus: 0,
  shieldDurationBonus: 0,
  drillDurationBonus: 0,
  speedBurstDurationBonus: 0,
  dashCooldownReduction: 0,
  comboWindowBonus: 0,
  startShield: false,
  revives: 0,
  powerupWeightMult: 1,
  gemValueMult: 1,
});

/** A fresh mutable copy of the identity modifiers, optionally overridden. */
export function makeModifiers(overrides: Partial<RunModifiers> = {}): RunModifiers {
  return { ...IDENTITY_MODIFIERS, ...overrides };
}
