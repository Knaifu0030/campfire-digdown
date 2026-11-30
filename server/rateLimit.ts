/**
 * Minimal in-memory token-bucket rate limiter (per key, e.g. client IP).
 * No dependency. Buckets idle long enough to be full again are pruned.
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

export function rateLimit(limiter: TokenBucketLimiter): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    const key = req.ip || req.socket.remoteAddress || 'unknown';
    const wait = limiter.take(key);
    if (wait === 0) return next();
    res.setHeader('Retry-After', String(wait));
    res.status(429).json({ error: { code: 'rate_limited', message: `too many requests, retry in ${wait}s` } });
  };
}
