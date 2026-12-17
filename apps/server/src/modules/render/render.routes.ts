import { Router, type RequestHandler } from 'express';
import { renderRequestSchema } from '@poligon/shared';
import { idParam } from '../../http/params.js';
import { parseBody } from '../../http/validate.js';
import { requireUser } from '../auth/middleware.js';
import type { RenderService } from './render.service.js';

/** /api/documents/:id/render and /api/documents/:id/pdf */
export function createRenderRouter(render: RenderService, renderLimit: RequestHandler): Router {
  const router = Router({ mergeParams: true });
  router.use(requireUser);
  const docId = (params: Record<string, unknown>) => idParam(params.id, 'id dokumenta');

  router.get('/render', async (req, res) => {
    res.json({ render: await render.get(res.locals.user!, docId(req.params)) });
  });

  router.post('/render', renderLimit, async (req, res) => {
    const { engine } = parseBody(renderRequestSchema, req.body ?? {});
    const result = await render.request(res.locals.user!, docId(req.params), engine);
    res.status(202).json({ render: result });
  });

  router.get('/render/log', async (req, res) => {
    const log = await render.log(res.locals.user!, docId(req.params));
    res.type('text/plain; charset=utf-8').send(log);
  });

  router.get('/pdf', async (req, res) => {
    const id = docId(req.params);
    const pdf = await render.openPdf(res.locals.user!, id);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="dokument-${id}.pdf"`);
    res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'");
    res.setHeader('Cache-Control', 'private, no-cache');
    if (pdf.renderedAt) res.setHeader('Last-Modified', pdf.renderedAt.toUTCString());
    pdf.stream.on('error', () => res.destroy());
    pdf.stream.pipe(res);
  });

  return router;
}
