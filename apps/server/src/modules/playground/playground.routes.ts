import { Router, type RequestHandler } from 'express';
import { playgroundCompileRequestSchema, type PlaygroundCompileError } from '@poligon/shared';
import { parseBody } from '../../http/validate.js';
import type { PlaygroundService } from './playground.service.js';

/** /api/playground — open to visitors; guests have a daily limit per IP. */
export function createPlaygroundRouter(
  playground: PlaygroundService,
  limit: RequestHandler,
): Router {
  const router = Router();

  router.get('/quota', async (req, res) => {
    res.json(await playground.quota(res.locals.user, req.ip));
  });

  router.post('/compile', limit, async (req, res) => {
    const { content, engine } = parseBody(playgroundCompileRequestSchema, req.body ?? {});
    const result = await playground.compile(res.locals.user, req.ip, content, engine);
    if (!result.pdf) {
      const body: PlaygroundCompileError = {
        error: { code: 'compile_failed', message: result.error ?? 'Kompajliranje nije uspjelo' },
        diagnostics: result.diagnostics,
      };
      res.status(422).json(body);
      return;
    }
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'inline; filename="playground.pdf"');
    res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'");
    res.setHeader('Cache-Control', 'no-store');
    res.send(result.pdf);
  });

  return router;
}
