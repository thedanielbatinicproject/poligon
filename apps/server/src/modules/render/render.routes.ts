import { Router, type RequestHandler } from 'express';
import {
  renderRequestSchema,
  synctexForwardQuerySchema,
  synctexInverseQuerySchema,
} from '@poligon/shared';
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

  router.get('/render/synctex/forward', async (req, res) => {
    const q = parseBody(synctexForwardQuerySchema, req.query);
    const boxes = await render.syncForward(res.locals.user!, docId(req.params), {
      file: q.file ?? null,
      line: q.line,
    });
    res.json({ boxes });
  });

  router.get('/render/synctex/inverse', async (req, res) => {
    const q = parseBody(synctexInverseQuerySchema, req.query);
    res.json({ place: await render.syncInverse(res.locals.user!, docId(req.params), q) });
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

/** A file name for the downloaded PDF: the title, without characters that break headers. */
function pdfFileName(title: string): string {
  const safe = title
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9 ._-]+/g, '')
    .trim()
    .slice(0, 100);
  return `${safe || 'dokument'}.pdf`;
}

/**
 * GET /d/:token, the public link to a document's latest PDF (v2 had these). No login; the
 * token is random and the owner or a mentor can turn the link off or replace it.
 */
export function createSharedPdfHandler(render: RenderService): RequestHandler {
  return async (req, res) => {
    let pdf: Awaited<ReturnType<RenderService['openSharedPdf']>>;
    try {
      pdf = await render.openSharedPdf(String(req.params.token ?? ''));
    } catch {
      res
        .status(404)
        .type('html')
        .send(
          '<!doctype html><meta charset="utf-8"><title>Poligon</title>' +
            '<body style="font-family:system-ui;text-align:center;padding:15vh 1em">' +
            '<h1>Dokument nije dostupan</h1><p>Link nije valjan, isključen je ili PDF još nije napravljen.</p>' +
            '<p><a href="/">Poligon</a></p></body>',
        );
      return;
    }
    const name = pdfFileName(pdf.title);
    const download = req.query.download === '1';
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `${download ? 'attachment' : 'inline'}; filename="${name}"; filename*=UTF-8''${encodeURIComponent(`${pdf.title.slice(0, 100)}.pdf`)}`,
    );
    res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'");
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('X-Robots-Tag', 'noindex');
    if (pdf.renderedAt) res.setHeader('Last-Modified', pdf.renderedAt.toUTCString());
    pdf.stream.on('error', () => res.destroy());
    pdf.stream.pipe(res);
  };
}
