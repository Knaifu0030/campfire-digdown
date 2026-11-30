/**
 * Express app factory: security headers, JSON body limits, the leaderboard API
 * and JSON error handling. No static/vite serving here (index.ts adds that),
 * so tests can run the API in-process on an ephemeral port.
 */
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import type { IStorage } from './storage';
import { registerApiRoutes, sendError } from './routes';
import { TokenBucketLimiter, type TokenBucketOptions } from './rateLimit';

export interface AppOptions {
  storage: IStorage;
  now?: () => Date;
  /** Express 'trust proxy' setting (e.g. 1 behind one reverse proxy). Default: TRUST_PROXY env, else false. */
  trustProxy?: boolean | number | string;
  submitRateLimit?: TokenBucketOptions;
  readRateLimit?: TokenBucketOptions;
  /** Log API requests (default true). */
  log?: boolean;
}

export function log(message: string, source = 'express') {
  const formattedTime = new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: true });
  console.log(`${formattedTime} [${source}] ${message}`);
}

function parseTrustProxy(v: string | undefined): boolean | number | string {
  if (!v) return false;
  if (v === 'true') return true;
  if (/^\d{1,2}$/.test(v)) return Number(v);
  return v;
}

/** Basic security headers (no dependency). The game page itself gets no CSP: three.js/vite need inline styles and blobs. */
function securityHeaders(req: Request, res: Response, next: NextFunction) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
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
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', opts.trustProxy ?? parseTrustProxy(process.env.TRUST_PROXY));
  app.set('query parser', 'simple');
  app.use(securityHeaders);

  if (opts.log !== false) {
    app.use((req, res, next) => {
      if (!req.path.startsWith('/api')) return next();
      const start = Date.now();
      const path = req.path; // capture now: mounted middleware rewrites req.path
      res.on('finish', () => log(`${req.method} ${path} ${res.statusCode} in ${Date.now() - start}ms`));
      next();
    });
  }

  // JSON only, small bodies. JSON.parse never pollutes prototypes ("__proto__" becomes an own key)
  // and the zod schemas copy only known fields.
  app.use('/api', express.json({ limit: '64kb', strict: true, type: 'application/json' }));

  registerApiRoutes(app, {
    storage: opts.storage,
    now: opts.now ?? (() => new Date()),
    submitLimiter: new TokenBucketLimiter(opts.submitRateLimit ?? { capacity: 8, refillPerSec: 1 / 6 }),
    readLimiter: new TokenBucketLimiter(opts.readRateLimit ?? { capacity: 60, refillPerSec: 2 }),
  });

  app.use('/api', (_req: Request, res: Response) => sendError(res, 404, 'not_found', 'no such endpoint'));
  app.use('/api', errorHandler);
  return app;
}
