/**
 * Express app factory: security headers, CORS, JSON body limits, the
 * leaderboard API and JSON error handling. No static/vite serving here
 * (index.ts adds that), so tests can run the API in-process on an ephemeral port.
 */
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import type { IStorage } from './storage';
import { registerApiRoutes, sendError } from './routes';
import { clientKey, InFlightLimiter, sendRateLimited, TokenBucketLimiter, type TokenBucketOptions } from './rateLimit';
import { corsMiddleware, parseCorsOrigins } from './cors';
import { DEFAULT_MAX_NEW_PLAYERS_PER_IP, envInt, NewPlayerLimiter } from './newPlayers';

export interface AppOptions {
  storage: IStorage;
  now?: () => Date;
  /** Express 'trust proxy' setting (e.g. 1 behind one reverse proxy). Default: TRUST_PROXY env, else false. */
  trustProxy?: boolean | number | string;
  submitRateLimit?: TokenBucketOptions;
  readRateLimit?: TokenBucketOptions;
  /** Concurrent score verifications per client (default 2). */
  maxVerificationsPerClient?: number;
  /** New player ids per client per 24 h (default: MAX_NEW_PLAYERS_PER_IP env, else 20). */
  maxNewPlayersPerClient?: number;
  /** Extra CORS origins, comma-separated (default: CORS_ORIGINS env). */
  corsOrigins?: string;
  /** Log API requests (default true). */
  log?: boolean;
  /** Warning sink (default console.warn); injectable for tests. */
  warn?: (message: string) => void;
}

/** Submit burst: matches the client's offline queue (net/index.ts MAX_PENDING = 5), then one per 6 s. */
export const DEFAULT_SUBMIT_RATE: TokenBucketOptions = { capacity: 5, refillPerSec: 1 / 6 };
export const DEFAULT_READ_RATE: TokenBucketOptions = { capacity: 60, refillPerSec: 2 };
export const DEFAULT_VERIFICATIONS_PER_CLIENT = 2;
/** HSTS for responses served over https (direct TLS, or a trusted proxy said so). No includeSubDomains/preload. */
export const HSTS_VALUE = 'max-age=15552000';

export function log(message: string, source = 'express') {
  const formattedTime = new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: true });
  console.log(`${formattedTime} [${source}] ${message}`);
}

export function parseTrustProxy(v: string | undefined): boolean | number | string {
  if (!v) return false;
  if (v === 'true') return true;
  if (v === 'false') return false;
  if (/^\d{1,2}$/.test(v)) return Number(v);
  return v;
}

/** Basic security headers (no dependency). The game page's CSP is set by static.ts on HTML responses. */
function securityHeaders(req: Request, res: Response, next: NextFunction) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  if (req.secure) res.setHeader('Strict-Transport-Security', HSTS_VALUE);
  if (req.path.startsWith('/api/')) {
    res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
    res.setHeader('X-Frame-Options', 'DENY');
  }
  next();
}

const isProduction = () => process.env.NODE_ENV === 'production';

/** Final error handler: consistent JSON shape, never leaks stack traces or internal messages. */
export function errorHandler(err: unknown, req: Request, res: Response, next: NextFunction) {
  if (res.headersSent) return next(err);
  const e = err as { type?: string; status?: number; statusCode?: number; message?: string; stack?: string };
  const status = e?.status ?? e?.statusCode ?? 500;
  if (e?.type === 'entity.too.large') return sendError(res, 413, 'payload_too_large', 'request body too large');
  if (e?.type === 'entity.parse.failed') return sendError(res, 400, 'bad_request', 'malformed JSON body');
  if (status >= 400 && status < 500) return sendError(res, status, 'bad_request', 'bad request');
  console.error(`[error] ${req.method} ${req.path}:`, isProduction() ? e?.message : e?.stack ?? err);
  return sendError(res, 500, 'internal', 'internal server error');
}

export function createApp(opts: AppOptions): Express {
  const warn = opts.warn ?? ((m: string) => console.warn(m));
  const app = express();
  app.disable('x-powered-by');
  const trustProxy = opts.trustProxy ?? parseTrustProxy(process.env.TRUST_PROXY);
  app.set('trust proxy', trustProxy);
  app.set('query parser', 'simple');

  // Behind a reverse proxy without TRUST_PROXY every client shares the proxy's address (one rate-limit
  // bucket for everyone). Trusting X-Forwarded-For without a proxy would make it spoofable, so the default
  // stays off; say so once when forwarded headers show up.
  if (trustProxy === false) {
    let warned = false;
    app.use((req, _res, next) => {
      if (!warned && (req.headers['x-forwarded-for'] !== undefined || req.headers.forwarded !== undefined)) {
        warned = true;
        warn(
          '[proxy] WARNING: requests carry X-Forwarded-For/Forwarded but TRUST_PROXY is not set, so all clients behind ' +
            'the proxy share one rate-limit bucket. Set TRUST_PROXY to the number of reverse proxies in front of this ' +
            'server (e.g. TRUST_PROXY=1). Leave it unset if clients can reach the server directly.',
        );
      }
      next();
    });
  }
  app.use(securityHeaders);

  if (opts.log !== false) {
    app.use((req, res, next) => {
      if (!req.path.startsWith('/api')) return next();
      const start = Date.now();
      // Path only: query strings carry player ids (pseudonymous secrets), bodies are never logged.
      const path = req.path; // capture now: mounted middleware rewrites req.path
      res.on('finish', () => log(`${req.method} ${path} ${res.statusCode} in ${Date.now() - start}ms`));
      next();
    });
  }

  const readLimiter = new TokenBucketLimiter(opts.readRateLimit ?? DEFAULT_READ_RATE);
  const cors = parseCorsOrigins(opts.corsOrigins ?? process.env.CORS_ORIGINS);
  if (cors.rejected.length) warn(`[cors] ignoring CORS_ORIGINS entries that are not bare origins: ${cors.rejected.join(', ')}`);
  // Before the body parser and the limiters: preflights are answered here (204), cheaply rate-limited
  // with the read bucket so they cannot be used to flood.
  app.use(
    '/api',
    corsMiddleware({
      origins: cors.origins,
      preflightGate: (req, res) => {
        const wait = readLimiter.take(clientKey(req));
        if (wait === 0) return true;
        sendRateLimited(res, wait);
        return false;
      },
    }),
  );

  // JSON only, small bodies. JSON.parse never pollutes prototypes ("__proto__" becomes an own key)
  // and the zod schemas copy only known fields. inflate: false: the client never compresses request
  // bodies, so gzip/deflate bodies (decompression-bomb / body-parser inflate DoS surface) get 415.
  app.use('/api', express.json({ limit: '64kb', strict: true, type: 'application/json', inflate: false }));

  registerApiRoutes(app, {
    storage: opts.storage,
    now: opts.now ?? (() => new Date()),
    submitLimiter: new TokenBucketLimiter(opts.submitRateLimit ?? DEFAULT_SUBMIT_RATE),
    readLimiter,
    verifyLimiter: new InFlightLimiter(opts.maxVerificationsPerClient ?? DEFAULT_VERIFICATIONS_PER_CLIENT),
    newPlayerLimiter: new NewPlayerLimiter({
      maxPerWindow: opts.maxNewPlayersPerClient ?? envInt(process.env.MAX_NEW_PLAYERS_PER_IP, DEFAULT_MAX_NEW_PLAYERS_PER_IP),
    }),
  });

  app.use('/api', (_req: Request, res: Response) => sendError(res, 404, 'not_found', 'no such endpoint'));
  app.use('/api', errorHandler);
  return app;
}
