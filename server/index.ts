import { createServer } from 'http';
import { createApp, errorHandler, log } from './app';
import { serveStatic } from './static';
import { createStorage } from './storage';
import { RULES_VERSION } from '@/game/net/rulesVersion';
import { computeRulesFingerprint } from '@/game/net/rulesFingerprint';

export { log };

(async () => {
  const storage = await createStorage();
  const app = createApp({ storage });
  const httpServer = createServer(app);

  // Rules drift check: a sim change without a RULES_VERSION update would let old clients'
  // replays be verified against different rules (they would just score differently, but say so loudly).
  const fingerprint = computeRulesFingerprint();
  if (fingerprint !== RULES_VERSION) {
    console.warn(
      `[rules] WARNING: sim rules fingerprint is ${fingerprint} but RULES_VERSION is ${RULES_VERSION}. ` +
        'Update client/src/game/net/rulesVersion.ts (see the rulesVersion test).',
    );
  }
  log(`leaderboard storage: ${storage.kind}, rules ${RULES_VERSION}`);

  // importantly only setup vite in development and after
  // setting up all the other routes so the catch-all route
  // doesn't interfere with the other routes
  if (process.env.NODE_ENV === 'production') {
    serveStatic(app);
  } else {
    const { setupVite } = await import('./vite');
    await setupVite(httpServer, app);
  }
  app.use(errorHandler);

  // ALWAYS serve the app on the port specified in the environment variable PORT
  // Other ports are firewalled. Default to 5000 if not specified.
  // this serves both the API and the client.
  // It is the only port that is not firewalled.
  const port = parseInt(process.env.PORT || '5000', 10);
  // No reusePort: a second server on the same port must fail loudly instead of silently
  // load-balancing requests between two processes (with two different leaderboards).
  httpServer.listen({ port, host: '0.0.0.0' }, () => {
    log(`serving on port ${port}`);
  });

  // Stop accepting connections, let in-flight requests (e.g. a verification) finish for up to 3 s,
  // then flush storage (MemStorage writes its file; Postgres closes the pool) and exit.
  let shuttingDown = false;
  const shutdown = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    const closed = new Promise<void>((resolve) => httpServer.close(() => resolve()));
    httpServer.closeIdleConnections?.();
    const grace = new Promise<void>((resolve) => setTimeout(resolve, 3000).unref());
    Promise.race([closed, grace])
      .then(() => storage.close())
      .catch((e) => console.error('[shutdown] storage close failed:', (e as Error).message))
      .finally(() => process.exit(0));
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
})();
