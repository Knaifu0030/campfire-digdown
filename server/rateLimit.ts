/**
 * Minimal in-memory per-client limiters (no dependency):
 *   - TokenBucketLimiter: request rate per key (burst + steady refill);
 *   - InFlightLimiter: concurrent expensive operations per key;
 *   - clientKey(): the key a request is counted under (normalised client IP).
 * Every map is memory-bounded: idle keys are pruned, and under a many-keys
 * attack the oldest half is dropped (fail-open for those keys, never OOM).
 */
import type { Request, Response, NextFunction, RequestHandler } from 'express';

export interface TokenBucketOptions {
  /** Burst size. */
  capacity: number;
  /** Tokens added per second. */
  refillPerSec: number;
  /** Max number of tracked keys before a prune pass (memory bound). */
  maxKeys?: number;
  now?: () => number;
}

interface Bucket {
  tokens: number;
  at: number;
}

export class TokenBucketLimiter {
  private buckets = new Map<string, Bucket>();
  private readonly maxKeys: number;
  private readonly now: () => number;

  constructor(private readonly opts: TokenBucketOptions) {
    this.maxKeys = opts.maxKeys ?? 50_000;
    this.now = opts.now ?? Date.now;
  }

  /** Take one token. Returns 0 when allowed, else seconds until a token is available. */
  take(key: string): number {
    const now = this.now();
    let b = this.buckets.get(key);
    if (!b) {
      if (this.buckets.size >= this.maxKeys) this.prune(now);
      b = { tokens: this.opts.capacity, at: now };
      this.buckets.set(key, b);
    } else {
      b.tokens = Math.min(this.opts.capacity, b.tokens + ((now - b.at) / 1000) * this.opts.refillPerSec);
      b.at = now;
    }
    if (b.tokens >= 1) {
      b.tokens -= 1;
      return 0;
    }
    return Math.ceil((1 - b.tokens) / this.opts.refillPerSec);
  }

  private prune(now: number) {
    const fullAfterMs = (this.opts.capacity / this.opts.refillPerSec) * 1000;
    this.buckets.forEach((b, k) => {
      if (now - b.at >= fullAfterMs) this.buckets.delete(k);
    });
    // Still too many (an attack with many keys): drop the oldest half.
    if (this.buckets.size >= this.maxKeys) {
      const keys = Array.from(this.buckets.keys());
      for (let i = 0; i < keys.length / 2; i++) this.buckets.delete(keys[i]);
    }
  }

  get size() {
    return this.buckets.size;
  }
}

/** Concurrent operations per key (e.g. replay re-simulations per client). Keys at 0 are removed. */
export class InFlightLimiter {
  private counts = new Map<string, number>();
  constructor(readonly maxPerKey: number) {}

  /** Returns true (and counts it) when the key is below its cap; the caller must release() exactly once. */
  tryAcquire(key: string): boolean {
    const n = this.counts.get(key) ?? 0;
    if (n >= this.maxPerKey) return false;
    this.counts.set(key, n + 1);
    return true;
  }

  release(key: string): void {
    const n = (this.counts.get(key) ?? 0) - 1;
    if (n > 0) this.counts.set(key, n);
    else this.counts.delete(key);
  }

  get size() {
    return this.counts.size;
  }
}

// ---------------------------------------------------------------------------
// Client key
// ---------------------------------------------------------------------------

const IPV4_RE = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

/** Expand an IPv6 address (optionally with a trailing dotted IPv4) to 8 lowercase 16-bit groups, or null. */
function ipv6Groups(ip: string): number[] | null {
  let s = ip.toLowerCase();
  const zone = s.indexOf('%');
  if (zone >= 0) s = s.slice(0, zone);
  // Trailing IPv4 part (e.g. ::ffff:1.2.3.4) -> two hex groups.
  const lastColon = s.lastIndexOf(':');
  const tail = s.slice(lastColon + 1);
  const v4 = IPV4_RE.exec(tail);
  if (v4) {
    const b = v4.slice(1).map(Number);
    if (b.some((x) => x > 255)) return null;
    s = `${s.slice(0, lastColon + 1)}${((b[0] << 8) | b[1]).toString(16)}:${((b[2] << 8) | b[3]).toString(16)}`;
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const parse = (part: string) => (part === '' ? [] : part.split(':'));
  const head = parse(halves[0]);
  const rest = halves.length === 2 ? parse(halves[1]) : [];
  const missing = 8 - head.length - rest.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) return null;
  const all = [...head, ...Array(halves.length === 2 ? missing : 0).fill('0'), ...rest];
  const groups: number[] = [];
  for (const g of all) {
    if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
    groups.push(parseInt(g, 16));
  }
  return groups;
}

/**
 * The rate-limit key for a client address:
 *   - IPv4 as is; IPv4-mapped IPv6 (::ffff:1.2.3.4, what a dual-stack socket reports) folds to the same IPv4;
 *   - other IPv6 by /64 prefix: one subscriber typically controls a whole /64, so per-address keys
 *     would let a single client rotate through 2^64 buckets.
 * Unparseable input is used verbatim (still a stable key).
 */
export function normalizeIpKey(ip: string | undefined | null): string {
  if (!ip) return 'unknown';
  if (IPV4_RE.test(ip)) return ip;
  const g = ipv6Groups(ip);
  if (!g) return ip;
  if (g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0xffff) {
    return `${g[6] >> 8}.${g[6] & 255}.${g[7] >> 8}.${g[7] & 255}`;
  }
  return `${g.slice(0, 4).map((x) => x.toString(16)).join(':')}::/64`;
}

/** Normalised key of the request's client (req.ip honours the app's 'trust proxy' setting). */
export function clientKey(req: Request): string {
  return normalizeIpKey(req.ip || req.socket.remoteAddress);
}

export function sendRateLimited(res: Response, wait: number, message = `too many requests, retry in ${wait}s`) {
  res.setHeader('Retry-After', String(wait));
  res.status(429).json({ error: { code: 'rate_limited', message } });
}

export function rateLimit(limiter: TokenBucketLimiter): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    const wait = limiter.take(clientKey(req));
    if (wait === 0) return next();
    sendRateLimited(res, wait);
  };
}
