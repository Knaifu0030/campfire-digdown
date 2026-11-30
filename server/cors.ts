/**
 * Dependency-free CORS for /api (F1).
 *
 * The packaged apps load the game from a fixed WebView origin and call this
 * server cross-origin at VITE_API_BASE. POST with Content-Type: application/json
 * is not a "simple" request, so the browser first sends an OPTIONS preflight.
 *
 * Allowed origins = DEFAULT_CORS_ORIGINS + CORS_ORIGINS (comma-separated exact
 * origins). For an allowed Origin the response echoes it in
 * Access-Control-Allow-Origin (never '*', never credentials: the API uses no
 * cookies). A disallowed Origin gets no CORS headers, so the browser blocks the
 * response from that page; the request itself is otherwise handled normally
 * (same-origin requests and non-browser clients send no Origin, or one the
 * browser does not enforce). `Vary: Origin` is set on every API response so a
 * shared cache never serves one origin's ACAO header to another.
 */
import type { NextFunction, Request, Response } from 'express';

/**
 * Fixed WebView origins of the packaged app, not arbitrary sites:
 *   https://localhost    Capacitor Android (androidScheme: 'https', capacitor.config.ts)
 *   capacitor://localhost Capacitor iOS (default iosScheme)
 *   http://localhost     Capacitor Android with androidScheme 'http' (older Capacitor default)
 * A page on a developer's own http://localhost could also call the API; that is
 * harmless (the API is public, unauthenticated and uses no credentials).
 */
export const DEFAULT_CORS_ORIGINS: readonly string[] = ['https://localhost', 'capacitor://localhost', 'http://localhost'];

/** scheme://host[:port] with nothing after it (no path, query, userinfo, wildcard). */
const BARE_ORIGIN_RE = /^[a-z][a-z0-9+.-]*:\/\/(\[[0-9a-f:.]+\]|[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*)(:\d{1,5})?$/;

export function isBareOrigin(s: string): boolean {
  return BARE_ORIGIN_RE.test(s);
}

export interface ParsedOrigins {
  origins: Set<string>;
  /** Entries that are not bare origins (ignored; reported once at startup). */
  rejected: string[];
}

/** Parse CORS_ORIGINS: comma-separated, trimmed, empty entries ignored, lowercased, non-origins rejected. */
export function parseCorsOrigins(env: string | undefined, defaults: readonly string[] = DEFAULT_CORS_ORIGINS): ParsedOrigins {
  const origins = new Set(defaults);
  const rejected: string[] = [];
  for (const raw of (env ?? '').split(',')) {
    const s = raw.trim();
    if (!s) continue;
    const lower = s.toLowerCase().replace(/\/$/, '');
    if (isBareOrigin(lower)) origins.add(lower);
    else rejected.push(s);
  }
  return { origins, rejected };
}

export const CORS_MAX_AGE_S = 600;

export interface CorsOptions {
  origins: Set<string>;
  /** Called for OPTIONS preflights before answering; return false when it already answered (e.g. 429). */
  preflightGate?: (req: Request, res: Response) => boolean;
}

/** Mount on /api, before the body parser and the rate limiters. */
export function corsMiddleware(opts: CorsOptions) {
  return (req: Request, res: Response, next: NextFunction) => {
    res.vary('Origin');
    const origin = req.headers.origin;
    const allowed = typeof origin === 'string' && opts.origins.has(origin.toLowerCase());
    if (allowed) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      // The security-headers default is same-origin; an allowed cross-origin caller must be able to read it.
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    }
    if (req.method !== 'OPTIONS') return next();

    if (opts.preflightGate && !opts.preflightGate(req, res)) return;
    res.setHeader('Allow', 'GET, POST, OPTIONS');
    if (allowed) {
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      res.setHeader('Access-Control-Max-Age', String(CORS_MAX_AGE_S));
      res.vary('Access-Control-Request-Headers');
    }
    res.setHeader('Cache-Control', 'no-store');
    res.status(204).end();
  };
}
