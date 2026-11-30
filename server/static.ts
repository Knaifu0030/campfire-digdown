import express, { type Express } from 'express';
import fs from 'fs';
import path from 'path';

/**
 * Production static serving of the built client (dist/public). express.static
 * (send) resolves every path inside `distPath` and rejects traversal; dotfiles
 * are ignored. Unknown non-API paths fall back to index.html (SPA).
 */
export function serveStatic(app: Express) {
  const distPath = path.resolve(__dirname, 'public');
  if (!fs.existsSync(distPath)) {
    throw new Error(`Could not find the build directory: ${distPath}, make sure to build the client first`);
  }

  // Hashed build assets can be cached forever; everything else revalidates.
  app.use(
    '/assets',
    express.static(path.join(distPath, 'assets'), { immutable: true, maxAge: '1y', dotfiles: 'ignore', fallthrough: true }),
  );
  app.use(express.static(distPath, { dotfiles: 'ignore', maxAge: 0 }));

  // fall through to index.html if the file doesn't exist
  const indexHtml = path.resolve(distPath, 'index.html');
  app.use('/{*path}', (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(indexHtml);
  });
}
