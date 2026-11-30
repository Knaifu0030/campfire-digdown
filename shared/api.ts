/**
 * Leaderboard HTTP API contract (types + constants only, no runtime deps, so
 * the client can import it without pulling zod/drizzle into the bundle).
 *
 *   POST /api/scores                 body ScoreSubmission      -> 200 ScoreSubmissionResponse
 *   GET  /api/leaderboard?board=all-time|daily&date=YYYY-MM-DD&limit=50&offset=0&player=<uuid>
 *                                                              -> 200 LeaderboardResponse
 *   GET  /api/health                                           -> 200 HealthResponse
 *   Every error: { error: { code: ApiErrorCode, message } } with a 4xx/5xx status.
 */
export type Board = 'all-time' | 'daily';

export interface ScoreSubmission {
  /** Anonymous player id: random UUID kept by the client (pseudonymous key, not auth). */
  playerId: string;
  /** Display name, 1-16 chars after sanitising. */
  name: string;
  /** encodeReplay(...) output (base64url). */
  replay: string;
  /** Optional: what the client computed. Ignored for storage, only compared for diagnostics. */
  claimed?: { score?: number; depth?: number };
}

export interface LeaderboardEntry {
  rank: number;
  name: string;
  score: number;
  depth: number;
  bestCombo: number;
  /** ISO timestamp of when this best was set. */
  createdAt: string;
}

export interface PlayerEntry extends LeaderboardEntry {
  /** True when the entry is also inside `entries`. */
  inTop: boolean;
}

export interface ScoreSubmissionResponse {
  board: Board;
  /** Daily board date (null for all-time). */
  date: string | null;
  /** The numbers the SERVER computed by re-simulating the replay. */
  verified: { score: number; depth: number; gems: number; bestCombo: number; ticks: number };
  /** 'inserted' = first entry on this board, 'improved' = new personal best, 'kept' = lower than the stored best, 'duplicate' = this exact replay was already accepted for this player. */
  outcome: 'inserted' | 'improved' | 'kept' | 'duplicate';
  /** The player's (best) entry on the board after this submission. */
  entry: LeaderboardEntry;
  /** Whether `claimed` (if sent) matched the server's numbers. */
  claimMatched: boolean | null;
}

export interface LeaderboardResponse {
  board: Board;
  date: string | null;
  /** Number of players on the board. */
  total: number;
  limit: number;
  offset: number;
  entries: LeaderboardEntry[];
  /** The requesting player's entry (when `player` was given and they are on the board). */
  me: PlayerEntry | null;
}

export interface HealthResponse {
  ok: true;
  rulesVersion: string;
  storage: 'memory' | 'postgres';
  time: string;
}

export type ApiErrorCode =
  | 'bad_request'
  | 'invalid_name'
  | 'name_rejected'
  | 'invalid_player_id'
  | 'replay_malformed'
  | 'replay_too_large'
  | 'replay_invalid'
  | 'rules_version_mismatch'
  | 'illegal_modifiers'
  | 'daily_seed_mismatch'
  | 'daily_date_out_of_range'
  | 'run_incomplete'
  | 'tick_mismatch'
  | 'replay_already_claimed'
  | 'payload_too_large'
  | 'rate_limited'
  | 'server_busy'
  | 'not_found'
  | 'internal';

export interface ApiError {
  error: { code: ApiErrorCode; message: string };
}

export const LEADERBOARD_MAX_LIMIT = 100;
export const LEADERBOARD_DEFAULT_LIMIT = 50;
