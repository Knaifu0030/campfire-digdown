/**
 * Leaderboard API routes (see shared/api.ts for the contract).
 */
import type { Express, Request, Response } from 'express';
import { z } from 'zod';
import { checkPlayerName } from '@shared/playerName';
import {
  LEADERBOARD_DEFAULT_LIMIT,
  LEADERBOARD_MAX_LIMIT,
  type ApiErrorCode,
  type Board,
  type HealthResponse,
  type LeaderboardEntry,
  type LeaderboardResponse,
  type ScoreSubmissionResponse,
} from '@shared/api';
import { REPLAY_LIMITS } from '@/game/net/replay';
import { RULES_VERSION } from '@/game/net/rulesVersion';
import { dailyDateKey, isDateKey } from '@/game/meta/daily';
import type { IStorage, RankedEntry } from './storage';
import { decodeAndCheck, simulateChecked, VerifyError } from './verify';
import { clientKey, InFlightLimiter, rateLimit, sendRateLimited, TokenBucketLimiter } from './rateLimit';
import type { NewPlayerLimiter } from './newPlayers';

export interface RouteDeps {
  storage: IStorage;
  now: () => Date;
  submitLimiter: TokenBucketLimiter;
  readLimiter: TokenBucketLimiter;
  /** Concurrent verifications per client (the global cap in verify.ts protects the server, this one fairness). */
  verifyLimiter: InFlightLimiter;
  /** New player ids per client per window. */
  newPlayerLimiter: NewPlayerLimiter;
}

export function sendError(res: Response, status: number, code: ApiErrorCode, message: string) {
  res.status(status).json({ error: { code, message } });
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const playerIdSchema = z
  .string()
  .max(36)
  .transform((s) => s.toLowerCase())
  .refine((s) => UUID_RE.test(s), 'playerId must be a UUID');

const submissionSchema = z.object({
  playerId: playerIdSchema,
  name: z.string().max(64),
  replay: z.string().min(1).max(REPLAY_LIMITS.maxEncodedLength),
  claimed: z
    .object({ score: z.number().int().nonnegative().optional(), depth: z.number().int().nonnegative().optional() })
    .optional(),
});

const leaderboardQuerySchema = z.object({
  board: z.enum(['all-time', 'daily']).default('all-time'),
  date: z.string().max(10).refine(isDateKey, 'date must be YYYY-MM-DD').optional(),
  limit: z.coerce.number().int().min(1).max(LEADERBOARD_MAX_LIMIT).default(LEADERBOARD_DEFAULT_LIMIT),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
  player: playerIdSchema.optional(),
});

function zodMessage(e: z.ZodError): string {
  return e.issues
    .slice(0, 3)
    .map((i) => `${i.path.join('.') || 'body'}: ${i.message}`)
    .join('; ');
}

const publicEntry = (e: RankedEntry): LeaderboardEntry => ({
  rank: e.rank,
  name: e.name,
  score: e.score,
  depth: e.depth,
  bestCombo: e.bestCombo,
  createdAt: e.createdAt.toISOString(),
});

export function registerApiRoutes(app: Express, deps: RouteDeps): void {
  const { storage, now } = deps;

  app.get('/api/health', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const body: HealthResponse = { ok: true, rulesVersion: RULES_VERSION, storage: storage.kind, time: now().toISOString() };
    res.json(body);
  });

  app.post('/api/scores', rateLimit(deps.submitLimiter), async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const parsed = submissionSchema.safeParse(req.body);
    if (!parsed.success) {
      const field = parsed.error.issues[0]?.path[0];
      const present = (k: string) => typeof req.body === 'object' && req.body !== null && (req.body as Record<string, unknown>)[k] !== undefined;
      if (field === 'playerId' && present('playerId')) return sendError(res, 400, 'invalid_player_id', zodMessage(parsed.error));
      if (field === 'name' && present('name')) return sendError(res, 400, 'invalid_name', 'name must be 1-16 letters, digits, spaces, _ or -');
      if (field === 'replay' && parsed.error.issues[0]?.code === 'too_big') return sendError(res, 413, 'replay_too_large', 'replay too large');
      return sendError(res, 400, 'bad_request', zodMessage(parsed.error));
    }
    const body = parsed.data;
    const name = checkPlayerName(body.name);
    if (!name.ok) {
      return name.reason === 'blocked'
        ? sendError(res, 422, 'name_rejected', 'please choose a different name')
        : sendError(res, 400, 'invalid_name', 'name must be 1-16 letters, digits, spaces, _ or -');
    }

    // One client may not occupy every global verification slot with maximum-length replays.
    const ipKey = clientKey(req);
    if (!deps.verifyLimiter.tryAcquire(ipKey)) return sendRateLimited(res, 1, 'another submission from you is still being verified, retry in 1s');
    let reservedNewPlayer = false;
    let accepted = false;
    try {
      const at = now();
      const checked = decodeAndCheck(body.replay, at);

      // Exact replay seen before: answer without re-simulating.
      const known = await storage.findRunByReplayHash(checked.replayHash);
      if (known) {
        if (known.playerId !== body.playerId) return sendError(res, 409, 'replay_already_claimed', 'this run was already submitted by another player');
        const entry = await storage.getPlayerEntry(checked.board, checked.date, body.playerId);
        if (entry) {
          const resp: ScoreSubmissionResponse = {
            board: checked.board,
            date: checked.date || null,
            verified: { score: known.score, depth: known.depth, gems: known.gems, bestCombo: known.bestCombo, ticks: known.ticks },
            outcome: 'duplicate',
            entry: publicEntry(entry),
            claimMatched: claimMatches(body.claimed, known),
          };
          accepted = true;
          return res.json(resp);
        }
      }

      // Cap on new player ids per client: ids this server already stores (a returning player, possibly on
      // a new network) are never counted; only ids that would create a brand-new player are.
      const limiter = deps.newPlayerLimiter;
      if (!limiter.knows(ipKey, body.playerId) && !(await storage.hasPlayer(body.playerId))) {
        if (!limiter.reserve(ipKey, body.playerId)) {
          const wait = limiter.retryAfterSec(ipKey);
          return sendRateLimited(res, wait, `too many new players from your network today (max ${limiter.maxPerWindow}); keep using your existing player`);
        }
        reservedNewPlayer = true;
      }

      const run = await simulateChecked(checked);
      const s = run.summary;
      const result = await storage.submitScore(
        {
          board: run.board, date: run.date, playerId: body.playerId, name: name.name,
          score: s.score, depth: s.depth, gems: s.gems, bestCombo: s.bestCombo, ticks: s.ticks,
          seed: run.replay.seed, rulesVersion: run.replay.rulesVersion, replayHash: run.replayHash, resultHash: run.resultHash,
          replay: body.replay,
        },
        at,
      );
      if (result.outcome === 'claimed') return sendError(res, 409, 'replay_already_claimed', 'this run was already submitted by another player');
      accepted = true;
      const claimMatched = claimMatches(body.claimed, s);
      if (claimMatched === false) {
        console.warn(`[scores] client claim differs from re-simulation: claimed=${JSON.stringify(body.claimed)} verified=${s.score}/${s.depth}`);
      }
      const resp: ScoreSubmissionResponse = {
        board: run.board,
        date: run.date || null,
        verified: { score: s.score, depth: s.depth, gems: s.gems, bestCombo: s.bestCombo, ticks: s.ticks },
        outcome: result.outcome,
        entry: publicEntry(result.entry),
        claimMatched,
      };
      res.json(resp);
    } catch (e) {
      if (e instanceof VerifyError) return sendError(res, e.status, e.code, e.message);
      throw e;
    } finally {
      deps.verifyLimiter.release(ipKey);
      if (reservedNewPlayer && !accepted) deps.newPlayerLimiter.release(ipKey, body.playerId);
    }
  });

  app.get('/api/leaderboard', rateLimit(deps.readLimiter), async (req: Request, res: Response) => {
    const parsed = leaderboardQuerySchema.safeParse(req.query);
    if (!parsed.success) return sendError(res, 400, 'bad_request', zodMessage(parsed.error));
    const q = parsed.data;
    const today = dailyDateKey(now());
    const board: Board = q.board;
    let date = '';
    if (board === 'daily') {
      date = q.date ?? today;
      const tomorrow = dailyDateKey(new Date(now().getTime() + 86_400_000));
      if (date > tomorrow) return sendError(res, 400, 'bad_request', 'date is in the future');
    }
    const [page, me] = await Promise.all([
      storage.getLeaderboard(board, date, q.limit, q.offset),
      q.player ? storage.getPlayerEntry(board, date, q.player) : Promise.resolve(null),
    ]);
    const yesterday = dailyDateKey(new Date(now().getTime() - 86_400_000));
    const settled = board === 'daily' && date < yesterday; // no more submissions possible
    // A response for ?player= contains that player's own entry: never cacheable by a shared cache.
    // Public pages vary by Origin (set by the CORS middleware) so a cache cannot mix up CORS headers.
    res.setHeader(
      'Cache-Control',
      q.player ? 'private, no-store' : settled ? 'public, max-age=3600' : 'public, max-age=10, stale-while-revalidate=30',
    );
    const body: LeaderboardResponse = {
      board,
      date: board === 'daily' ? date : null,
      total: page.total,
      limit: q.limit,
      offset: q.offset,
      entries: page.entries.map(publicEntry),
      me: me ? { ...publicEntry(me), inTop: page.entries.some((e) => e.playerId === me.playerId) } : null,
    };
    res.json(body);
  });
}

function claimMatches(claimed: { score?: number; depth?: number } | undefined, actual: { score: number; depth: number }): boolean | null {
  if (!claimed || (claimed.score === undefined && claimed.depth === undefined)) return null;
  return (claimed.score === undefined || claimed.score === actual.score) && (claimed.depth === undefined || claimed.depth === actual.depth);
}
