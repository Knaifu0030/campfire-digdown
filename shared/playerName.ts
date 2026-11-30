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
 * Blocklist entries (lowercase, already leet-folded spelling).
 *   mode 'substring': unambiguous words, blocked anywhere in the name after
 *     lowercasing, leetspeak folding and removing separators ("xXfuckXx", "f_u_c_k").
 *   mode 'token': short/ambiguous words that occur inside innocent words
 *     (rape: Grape, Draper, Scraper, Therapist; cunt: Scunthorpe; nazi: Ashkenazi):
 *     blocked only as a whole token, i.e. a part of the name delimited by
 *     space/'_'/'-' or by a digit/letter boundary ("rape", "r4pe", "rape99", "Nazi_Bob").
 * Keep it short; extend as needed.
 */
export interface BlockedWord {
  word: string;
  mode: 'substring' | 'token';
}

export const NAME_BLOCKLIST: readonly BlockedWord[] = [
  { word: 'fuck', mode: 'substring' },
  { word: 'shit', mode: 'substring' },
  { word: 'nigger', mode: 'substring' },
  { word: 'faggot', mode: 'substring' },
  { word: 'whore', mode: 'substring' },
  { word: 'hitler', mode: 'substring' },
  { word: 'cunt', mode: 'token' },
  { word: 'cunts', mode: 'token' },
  { word: 'rape', mode: 'token' },
  { word: 'rapes', mode: 'token' },
  { word: 'raped', mode: 'token' },
  { word: 'rapist', mode: 'token' },
  { word: 'nazi', mode: 'token' },
  { word: 'nazis', mode: 'token' },
];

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

const SEPARATORS = /[ _-]+/;
/** Boundaries between a run of digits and a run of non-digits. */
const DIGIT_RUNS = /\d+|\D+/g;

const leetFold = (s: string) => Array.from(s, (ch) => LEET[ch] ?? ch).join('');

/** Lowercased, leet-folded, separators removed (for substring entries). */
function foldForBlocklist(name: string): string {
  return leetFold(name.toLowerCase().split(SEPARATORS).join(''));
}

/**
 * Candidate tokens for token entries: each separator-delimited part, leet-folded
 * as a whole ("r4pe" -> "rape") and also split at digit/letter boundaries before
 * folding ("rape99" -> "rape", "99").
 */
function blocklistTokens(name: string): Set<string> {
  const out = new Set<string>();
  for (const part of name.toLowerCase().split(SEPARATORS)) {
    if (!part) continue;
    out.add(leetFold(part));
    for (const run of part.match(DIGIT_RUNS) ?? []) out.add(leetFold(run));
  }
  return out;
}

export function isNameBlocked(name: string): boolean {
  const folded = foldForBlocklist(name);
  let tokens: Set<string> | null = null;
  return NAME_BLOCKLIST.some(({ word, mode }) => {
    if (mode === 'substring') return folded.includes(word);
    tokens ??= blocklistTokens(name);
    return tokens.has(word);
  });
}

export type NameCheck = { ok: true; name: string } | { ok: false; reason: 'invalid' | 'blocked' };

export function checkPlayerName(raw: unknown): NameCheck {
  const name = sanitizePlayerName(raw);
  if (name === null) return { ok: false, reason: 'invalid' };
  if (isNameBlocked(name)) return { ok: false, reason: 'blocked' };
  return { ok: true, name };
}
