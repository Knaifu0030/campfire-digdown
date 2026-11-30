/**
 * Thin fetch wrappers for the leaderboard API (contract: shared/api.ts).
 * Never throw: every call resolves to { ok: true, data } or { ok: false, error }.
 * Network failures / timeouts map to error.code 'network' (retryable).
 */
import type {
  ApiErrorCode,
  Board,
  LeaderboardResponse,
  ScoreSubmission,
  ScoreSubmissionResponse,
} from '@shared/api';

import { API_BASE, isNativeApp } from '../native/config';

/** 'disabled': no leaderboard server configured (native build without VITE_API_BASE); nothing was sent. */
export type ClientErrorCode = ApiErrorCode | 'network' | 'no_name' | 'disabled';

export interface NetError {
  code: ClientErrorCode;
  message: string;
  /** HTTP status (0 for network errors). */
  status: number;
}

export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: NetError };

const TIMEOUT_MS = 10_000;

/**
 * API base URL ('' = same origin). Defaults to API_BASE (VITE_API_BASE at build
 * time, '' on the web). Overridable with setApiBase (tests, debugging).
 */
let apiBase = API_BASE;
let apiBaseSet = false;
export function setApiBase(base: string) {
  apiBase = base.replace(/\/+$/, '');
  apiBaseSet = true;
}

export function getApiBase(): string {
  return apiBase;
}

/**
 * Whether there is a leaderboard server to talk to: an explicit base URL, or
 * the page's own origin on the web. Inside the native app (origin
 * https://localhost) without a configured base there is none: the net layer
 * stays quiet (status 'disabled', no fetches).
 */
export function isNetEnabled(): boolean {
  if (apiBase !== '' || apiBaseSet) return true;
  return !isNativeApp();
}

const DISABLED: NetError = { code: 'disabled', message: 'online leaderboards are not configured in this build', status: 0 };

async function request<T>(path: string, init?: RequestInit): Promise<ApiResult<T>> {
  if (!isNetEnabled()) return { ok: false, error: DISABLED };
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), TIMEOUT_MS) : null;
  try {
    const res = await fetch(apiBase + path, { ...init, signal: ctrl?.signal });
    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }
    if (res.ok && body && typeof body === 'object') return { ok: true, data: body as T };
    const err = (body as { error?: { code?: string; message?: string } } | null)?.error;
    return {
      ok: false,
      error: {
        code: (typeof err?.code === 'string' ? err.code : res.status >= 500 ? 'internal' : 'bad_request') as ClientErrorCode,
        message: typeof err?.message === 'string' ? err.message : `HTTP ${res.status}`,
        status: res.status,
      },
    };
  } catch (e) {
    return { ok: false, error: { code: 'network', message: (e as Error)?.message || 'network error', status: 0 } };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function postScore(body: ScoreSubmission): Promise<ApiResult<ScoreSubmissionResponse>> {
  return request<ScoreSubmissionResponse>('/api/scores', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export interface LeaderboardQuery {
  board: Board;
  /** Daily board date 'YYYY-MM-DD' (default: today UTC on the server). */
  date?: string;
  limit?: number;
  offset?: number;
  /** Include this player's own entry (default: the local player id). Pass null to omit. */
  player?: string | null;
}

export function getLeaderboard(q: LeaderboardQuery, defaultPlayer: string | null): Promise<ApiResult<LeaderboardResponse>> {
  const p = new URLSearchParams({ board: q.board });
  if (q.date) p.set('date', q.date);
  if (q.limit !== undefined) p.set('limit', String(q.limit));
  if (q.offset !== undefined) p.set('offset', String(q.offset));
  const player = q.player === undefined ? defaultPlayer : q.player;
  if (player) p.set('player', player);
  return request<LeaderboardResponse>(`/api/leaderboard?${p.toString()}`);
}

/** Errors worth retrying later (server unreachable / overloaded). Everything else is final. */
export function isRetryable(e: NetError): boolean {
  return e.code === 'network' || e.code === 'rate_limited' || e.code === 'server_busy' || e.code === 'internal' || e.status >= 500;
}
