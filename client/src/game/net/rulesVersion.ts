/**
 * RULES_VERSION: identifies the simulation rules a replay was recorded under.
 * The server only verifies replays whose version equals its own.
 *
 * It is the rules fingerprint (./rulesFingerprint.ts) of the current sim. When
 * sim rules, world generation or gameplay constants change, the test
 * `client/src/game/net/__tests__/rulesVersion.test.ts` fails and prints the new
 * fingerprint: paste it here. (Bumping it invalidates any queued replays from
 * older clients, which is intended: they would not re-simulate identically.)
 */
export const RULES_VERSION = '81b0b1d89b7c';
