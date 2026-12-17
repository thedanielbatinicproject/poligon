import fs from 'node:fs';
import path from 'node:path';
import express, { type Router } from 'express';

/**
 * Serve the built frontend. Hashed assets are cached long-term; every other GET that is
 * not an API/realtime path falls back to index.html so client-side routing works.
 * Returns null when no build exists (e.g. during development, where Vite serves the frontend).
 */
export function createSpaRouter(distDir: string): Router | null {
  const indexFile = path.join(distDir, 'index.html');
  if (!fs.existsSync(indexFile)) return null;

  const router = express.Router();
  router.use(
    '/assets',
    express.static(path.join(distDir, 'assets'), { immutable: true, maxAge: '1y', index: false }),
  );
  router.use(express.static(distDir, { index: false, maxAge: '1h' }));
  router.get(/^(?!\/(api|yjs|socket\.io)(\/|$)).*/, (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(indexFile);
  });
  return router;
}
