import { describe, it, expect } from 'vitest';
import { computeRulesFingerprint } from '../rulesFingerprint';
import { RULES_VERSION } from '../rulesVersion';

describe('RULES_VERSION', () => {
  it('matches the current sim rules fingerprint', () => {
    const fp = computeRulesFingerprint();
    if (fp !== RULES_VERSION) {
      throw new Error(
        `The simulation rules changed (fingerprint ${fp}, RULES_VERSION ${RULES_VERSION}).\n` +
          `If the change is intended, set RULES_VERSION = '${fp}' in client/src/game/net/rulesVersion.ts ` +
          '(replays recorded under the old rules will then be rejected by the server with rules_version_mismatch).',
      );
    }
    expect(fp).toBe(RULES_VERSION);
  });

  it('is deterministic', () => {
    expect(computeRulesFingerprint()).toBe(computeRulesFingerprint());
  });
});
