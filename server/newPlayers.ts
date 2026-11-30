/**
 * Per-client cap on NEW player ids (F2a). A playerId is a client-generated
 * UUID, so without a cap one address could create a leaderboard row with every
 * submission. Each client key (normalised IP, see rateLimit.clientKey) may
 * introduce at most `maxPerWindow` player ids the server has never stored, per
 * window (24 h from the first new id it introduced). Returning players (ids
 * already stored, on any board) are never counted, so a player on a new
 * network is not blocked; that check is the caller's (it needs storage).
 *
 * Slots are reserved before the (expensive) verification and released again
 * if the submission is not accepted, so failed attempts do not burn the quota
 * and concurrent submissions cannot overshoot it.
 *
 * Memory-bounded like the token bucket: at `maxKeys` client keys, expired
 * windows are pruned, then the oldest half is dropped.
 */
export interface NewPlayerLimiterOptions {
  maxPerWindow: number;
  windowMs?: number;
  maxKeys?: number;
  now?: () => number;
}

interface Window {
  start: number;
  ids: Set<string>;
}

export const DEFAULT_MAX_NEW_PLAYERS_PER_IP = 20;

export class NewPlayerLimiter {
  private windows = new Map<string, Window>();
  readonly maxPerWindow: number;
  private readonly windowMs: number;
  private readonly maxKeys: number;
  private readonly now: () => number;

  constructor(opts: NewPlayerLimiterOptions) {
    this.maxPerWindow = opts.maxPerWindow;
    this.windowMs = opts.windowMs ?? 24 * 3600_000;
    this.maxKeys = opts.maxKeys ?? 50_000;
    this.now = opts.now ?? Date.now;
  }

  private window(key: string, create: boolean): Window | null {
    const now = this.now();
    let w = this.windows.get(key);
    if (w && now - w.start >= this.windowMs) {
      this.windows.delete(key);
      w = undefined;
    }
    if (!w && create) {
      if (this.windows.size >= this.maxKeys) this.prune(now);
      w = { start: now, ids: new Set() };
      this.windows.set(key, w);
    }
    return w ?? null;
  }

  /** This client already introduced (or reserved) this id in the current window. */
  knows(key: string, playerId: string): boolean {
    return this.window(key, false)?.ids.has(playerId) ?? false;
  }

  /** Reserve a slot for a new id. False when the client's quota is used up. Idempotent for a known id. */
  reserve(key: string, playerId: string): boolean {
    const w = this.window(key, true)!;
    if (w.ids.has(playerId)) return true;
    if (w.ids.size >= this.maxPerWindow) return false;
    w.ids.add(playerId);
    return true;
  }

  /** Give a reserved slot back (the submission was not accepted). */
  release(key: string, playerId: string): void {
    const w = this.window(key, false);
    if (!w) return;
    w.ids.delete(playerId);
    if (w.ids.size === 0) this.windows.delete(key);
  }

  /** Seconds until this client's window ends (for Retry-After). */
  retryAfterSec(key: string): number {
    const w = this.window(key, false);
    return w ? Math.max(1, Math.ceil((w.start + this.windowMs - this.now()) / 1000)) : 1;
  }

  private prune(now: number) {
    this.windows.forEach((w, k) => {
      if (now - w.start >= this.windowMs) this.windows.delete(k);
    });
    if (this.windows.size >= this.maxKeys) {
      const keys = Array.from(this.windows.keys());
      for (let i = 0; i < keys.length / 2; i++) this.windows.delete(keys[i]);
    }
  }

  get size() {
    return this.windows.size;
  }
}

/** Positive integer env value, else the default. */
export function envInt(v: string | undefined, def: number, min = 1): number {
  if (v === undefined || v.trim() === '') return def;
  const n = Number(v);
  return Number.isSafeInteger(n) && n >= min ? n : def;
}
