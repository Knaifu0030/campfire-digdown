/**
 * Leaderboard display names. Pure, shared by the client (live preview in the
 * name prompt) and the server (authoritative check).
 *
 *   sanitizePlayerName(raw): string | null
 *     NFKC-normalise, drop control/format characters, keep only letters,
 *     digits, space, '_' and '-', collapse whitespace, trim, then require
 *     1..PLAYER_NAME_MAX characters. null when nothing usable is left.
 *   isNameBlocked(name): boolean   tiny profanity blocklist hook (extend NAME_BLOCKLIST)
 *   checkPlayerName(raw): { ok: true, name } | { ok: false, reason: 'invalid' | 'blocked' }
 *
 * All regexes are single character classes (no nested quantifiers), and input
 * is capped before processing, so there is no ReDoS surface.
 */
export const PLAYER_NAME_MAX = 16;
/** Raw input longer than this is rejected before any processing. */
const RAW_MAX = 64;

/**
 * Substrings (after lowercasing, leetspeak folding and removing separators)
 * that make a name unacceptable. Keep it short; extend as needed.
 */
export const NAME_BLOCKLIST: readonly string[] = ['fuck', 'shit', 'cunt', 'nigger', 'faggot', 'whore', 'rape', 'nazi', 'hitler'];

const LEET: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '8': 'b', '9': 'g', '$': 's', '@': 'a', '!': 'i' };

// (RegExp constructor: the tsconfig has no ES target, so `u` literals do not type-check.)
const CONTROL = new RegExp('[\\p{Cc}\\p{Cf}\\p{Cs}\\p{Co}\\p{Cn}]', 'gu');
const NOT_ALLOWED = new RegExp('[^\\p{L}\\p{N} _-]', 'gu');
const SPACES = /\s+/g;

export function sanitizePlayerName(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > RAW_MAX) return null;
  let s = raw.normalize('NFKC').replace(CONTROL, '').replace(SPACES, ' ').replace(NOT_ALLOWED, '').replace(SPACES, ' ').trim();
  // Count code points, not UTF-16 units.
  const chars = Array.from(s);
  if (chars.length === 0) return null;
  if (chars.length > PLAYER_NAME_MAX) s = chars.slice(0, PLAYER_NAME_MAX).join('').trim();
  return s.length > 0 ? s : null;
}

function foldForBlocklist(name: string): string {
  let out = '';
  for (const ch of name.toLowerCase()) {
    if (ch === ' ' || ch === '_' || ch === '-') continue;
    out += LEET[ch] ?? ch;
  }
  return out;
}

export function isNameBlocked(name: string): boolean {
  const folded = foldForBlocklist(name);
  return NAME_BLOCKLIST.some((w) => folded.includes(w));
}

export type NameCheck = { ok: true; name: string } | { ok: false; reason: 'invalid' | 'blocked' };

export function checkPlayerName(raw: unknown): NameCheck {
  const name = sanitizePlayerName(raw);
  if (name === null) return { ok: false, reason: 'invalid' };
  if (isNameBlocked(name)) return { ok: false, reason: 'blocked' };
  return { ok: true, name };
}
