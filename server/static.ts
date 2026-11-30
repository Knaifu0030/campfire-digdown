import express, { type Express, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { buildGameCsp, parseFrameAncestors } from './csp';

export interface StaticOptions {
  /** Built client directory (default: dist/public next to the server bundle). */
  distPath?: string;
  /** FRAME_ANCESTORS value (default: process.env.FRAME_ANCESTORS). */
  frameAncestors?: string;
}

/**
 * Production static serving of the built client (dist/public). express.static
 * (send) resolves every path inside `distPath` and rejects traversal; dotfiles
 * are ignored. Unknown non-API paths fall back to index.html (SPA).
 *
 * HTML responses carry the game's Content-Security-Policy (see csp.ts); other
 * files (scripts, the service worker, assets) do not need one.
 */
export function serveStatic(app: Express, opts: StaticOptions = {}) {
  const distPath = opts.distPath ?? path.resolve(__dirname, 'public');
  if (!fs.existsSync(distPath)) {
    throw new Error(`Could not find the build directory: ${distPath}, make sure to build the client first`);
  }
  const frame = parseFrameAncestors(opts.frameAncestors ?? process.env.FRAME_ANCESTORS);
  if (frame.rejected.length) console.warn(`[csp] ignoring FRAME_ANCESTORS entries that are not origins: ${frame.rejected.join(', ')}`);
  const csp = buildGameCsp(frame.value);
  const setHtmlHeaders = (res: Response) => {
    res.setHeader('Content-Security-Policy', csp);
  };

  // Hashed build assets can be cached forever; everything else revalidates.
  app.use(
    '/assets',
    express.static(path.join(distPath, 'assets'), { immutable: true, maxAge: '1y', dotfiles: 'ignore', fallthrough: true }),
  );
  app.use(
    express.static(distPath, {
      dotfiles: 'ignore',
      maxAge: 0,
      setHeaders: (res, file) => {
        if (file.endsWith('.html')) setHtmlHeaders(res);
      },
    }),
  );

  // fall through to index.html if the file doesn't exist
  const indexHtml = path.resolve(distPath, 'index.html');
  app.use('/{*path}', (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache');
    setHtmlHeaders(res);
    res.sendFile(indexHtml);
  });
}
