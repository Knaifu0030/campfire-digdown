/**
 * Online leaderboards: client API for the screens.
 *
 *   useNetStore                          zustand: { status, lastSubmission, lastError, pendingCount, playerName }
 *   getPlayerId(): string                anonymous UUID (localStorage)
 *   getPlayerName(): string | null
 *   setPlayerName(name): NameCheck       validate + store the name, then submit any pending runs
 *   checkPlayerName(raw) / PLAYER_NAME_MAX   live validation for a name input
 *   submitRun(replay, name?)             submit one run now (Replay object or encoded string);
 *                                        resolves to ApiResult<ScoreSubmissionResponse>, never throws
 *   fetchLeaderboard({ board, date?, limit?, offset?, player? })
 *                                        -> ApiResult<LeaderboardResponse>, includes `me` for the local player
 *   flushPending()                       retry queued runs (also runs automatically ~1.5 s after launch)
 *   onRunFinished(replay, claimed, opts) called by session.finishRun(): queue the run and auto-submit if a
 *                                        name is set (else status 'needs-name'); assisted runs (opts.assist)
 *                                        are skipped with status 'assist-run'; without an API (native app
 *                                        built without VITE_API_BASE) status 'disabled' and nothing is sent
 *
 * Failure tolerance: nothing here throws or blocks the game. Runs that could not
 * be sent (network down, server busy, 5xx) stay in localStorage (newest
 * MAX_PENDING) and are retried on the next launch / next finished run / name
 * change. Runs the server rejects for good (4xx) are dropped from the queue.
 */
import type { LeaderboardResponse, ScoreSubmissionResponse } from '@shared/api';
import { checkPlayerName, PLAYER_NAME_MAX, type NameCheck } from '@shared/playerName';
import { encodeReplay, type Replay } from './replay';
import { getLeaderboard, isNetEnabled, isRetryable, postScore, type ApiResult, type LeaderboardQuery, type NetError } from './api';
import { getPlayerId, getPlayerName, savePlayerName } from './identity';
import { useNetStore, type LastSubmission } from './useNetStore';

export { useNetStore, getPlayerId, getPlayerName, checkPlayerName, PLAYER_NAME_MAX };
export type { NetStatus, LastSubmission, NetStoreState } from './useNetStore';
export type { ApiResult, NetError, LeaderboardQuery } from './api';
export { setApiBase, getApiBase, isNetEnabled } from './api';
export type { Replay } from './replay';
export type { Board, LeaderboardEntry, LeaderboardResponse, PlayerEntry, ScoreSubmissionResponse } from '@shared/api';

export const PENDING_KEY = 'digdown.net.pending';
export const MAX_PENDING = 5;

export interface PendingRun {
  replay: string;
  claimed?: { score: number; depth: number };
  /** ms epoch when the run finished. */
  at: number;
}

function readPending(): PendingRun[] {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(PENDING_KEY) : null;
    if (!raw) return [];
    const arr: unknown = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    return arr
      .filter((p): p is PendingRun => !!p && typeof p === 'object' && typeof (p as PendingRun).replay === 'string' && (p as PendingRun).replay.length < 64_000)
      .map((p) => ({
        replay: p.replay,
        at: typeof p.at === 'number' ? p.at : 0,
        ...(p.claimed && typeof p.claimed.score === 'number' && typeof p.claimed.depth === 'number'
          ? { claimed: { score: p.claimed.score, depth: p.claimed.depth } }
          : {}),
      }))
      .slice(-MAX_PENDING);
  } catch {
    return [];
  }
}

function writePending(list: PendingRun[]) {
  const trimmed = list.slice(-MAX_PENDING);
  try {
    if (typeof localStorage !== 'undefined') {
      if (trimmed.length === 0) localStorage.removeItem(PENDING_KEY);
      else localStorage.setItem(PENDING_KEY, JSON.stringify(trimmed));
    }
  } catch {
    /* storage full/unavailable: the run is only lost for the leaderboard */
  }
  useNetStore.setState({ pendingCount: trimmed.length });
}

function toLastSubmission(r: ScoreSubmissionResponse): LastSubmission {
  return {
    board: r.board,
    date: r.date,
    rank: r.entry.rank,
    score: r.verified.score,
    depth: r.verified.depth,
    outcome: r.outcome,
    entry: r.entry,
    isBest: r.outcome === 'inserted' || r.outcome === 'improved' || (r.outcome === 'duplicate' && r.entry.score === r.verified.score),
    matchedLocal: r.claimMatched,
  };
}

/** Submit one run now. Does not touch the offline queue. */
export async function submitRun(
  replay: Replay | string,
  name?: string,
  claimed?: { score: number; depth: number },
): Promise<ApiResult<ScoreSubmissionResponse>> {
  let encoded: string;
  try {
    encoded = typeof replay === 'string' ? replay : encodeReplay(replay);
  } catch (e) {
    return { ok: false, error: { code: 'replay_invalid', message: (e as Error).message, status: 0 } };
  }
  if (!isNetEnabled()) {
    useNetStore.setState({ status: 'disabled' });
    return { ok: false, error: { code: 'disabled', message: 'online leaderboards are not configured in this build', status: 0 } };
  }
  const n = name ?? getPlayerName();
  if (!n) return { ok: false, error: { code: 'no_name', message: 'set a player name first', status: 0 } };
  useNetStore.setState({ status: 'submitting' });
  const res = await postScore({ playerId: getPlayerId(), name: n, replay: encoded, ...(claimed ? { claimed } : {}) });
  if (res.ok) {
    useNetStore.setState({ status: 'submitted', lastSubmission: toLastSubmission(res.data), lastError: null });
  } else {
    useNetStore.setState({ status: isRetryable(res.error) ? 'queued' : 'error', lastError: res.error });
  }
  return res;
}

let flushing: Promise<void> | null = null;

/** Submit queued runs, oldest first. Stops at the first retryable failure. */
export function flushPending(): Promise<void> {
  if (flushing) return flushing;
  const run = (async () => {
    // Yield first: if the body finished synchronously, a `finally` clearing `flushing`
    // would run before the assignment below and leave a settled promise in the lock forever.
    await Promise.resolve();
    try {
      let list = readPending();
      useNetStore.setState({ pendingCount: list.length, playerName: getPlayerName() });
      if (!isNetEnabled()) {
        useNetStore.setState({ status: 'disabled' });
        return;
      }
      if (list.length === 0) return;
      const name = getPlayerName();
      if (!name) {
        useNetStore.setState({ status: 'needs-name' });
        return;
      }
      while (list.length > 0) {
        const item = list[0];
        const res = await submitRun(item.replay, name, item.claimed);
        if (!res.ok && isRetryable(res.error)) {
          useNetStore.setState({ status: 'queued' });
          return;
        }
        if (!res.ok && (res.error.code === 'invalid_name' || res.error.code === 'name_rejected')) {
          // The run is fine, the name is not: keep it queued until a new name is set.
          useNetStore.setState({ status: 'needs-name' });
          return;
        }
        // Accepted, or rejected for good: either way it leaves the queue.
        list = readPending().filter((p) => p.replay !== item.replay);
        writePending(list);
      }
    } catch {
      /* never break the game */
    }
  })();
  const p: Promise<void> = run.finally(() => {
    if (flushing === p) flushing = null;
  });
  flushing = p;
  return p;
}

/** Store the display name and submit anything that was waiting for it. */
export function setPlayerName(raw: string): NameCheck {
  const c = savePlayerName(raw);
  if (c.ok) {
    useNetStore.setState({ playerName: c.name });
    void flushPending();
  }
  return c;
}

export interface RunFinishedOptions {
  /** The run was played with assist slow mode: it is never submitted (status 'assist-run'). */
  assist?: boolean;
}

/** Called once per finished run by session.finishRun(). `replay` is null for runs that cannot be verified. */
export function onRunFinished(replay: Replay | null, claimed?: { score: number; depth: number }, opts?: RunFinishedOptions): void {
  try {
    if (opts?.assist) {
      // Same replay, easier run (slower wall clock): keep it off the leaderboards.
      useNetStore.setState({ status: 'assist-run', lastSubmission: null, lastError: null });
      return;
    }
    if (!isNetEnabled()) {
      useNetStore.setState({ status: 'disabled', lastSubmission: null, lastError: null });
      return;
    }
    if (!replay) {
      // Nothing to submit: don't leave the previous run's submitted/error state on the next game-over screen.
      useNetStore.setState({ status: 'idle', lastSubmission: null, lastError: null });
      return;
    }
    let encoded: string;
    try {
      encoded = encodeReplay(replay);
    } catch {
      return;
    }
    const list = readPending().filter((p) => p.replay !== encoded);
    list.push({ replay: encoded, at: Date.now(), ...(claimed ? { claimed } : {}) });
    writePending(list);
    useNetStore.setState({ lastSubmission: null, lastError: null });
    if (!getPlayerName()) {
      useNetStore.setState({ status: 'needs-name' });
      return;
    }
    void flushPending();
  } catch {
    /* never break the game */
  }
}

/** Fetch a leaderboard page (with the local player's own entry in `me`). */
export function fetchLeaderboard(q: LeaderboardQuery): Promise<ApiResult<LeaderboardResponse>> {
  return getLeaderboard(q, getPlayerId());
}

export type { NetError as LeaderboardError };

// Retry queued runs shortly after launch (browser only).
if (typeof window !== 'undefined') {
  setTimeout(() => void flushPending(), 1500);
}
