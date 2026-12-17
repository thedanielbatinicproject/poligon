import { Router } from 'express';
import { createVersionRequestSchema } from '@poligon/shared';
import { idParam } from '../../http/params.js';
import { parseBody } from '../../http/validate.js';
import { requireUser } from '../auth/middleware.js';
import type { VersionsService } from './versions.service.js';

/** /api/documents/:id/versions */
export function createVersionsRouter(versions: VersionsService): Router {
  const router = Router({ mergeParams: true });
  router.use(requireUser);
  const docId = (params: Record<string, unknown>) => idParam(params.id, 'id dokumenta');
  const versionId = (params: Record<string, unknown>) => idParam(params.versionId, 'id verzije');

  router.get('/', async (req, res) => {
    res.json({ items: await versions.list(res.locals.user!, docId(req.params)) });
  });

  router.post('/', async (req, res) => {
    const { label } = parseBody(createVersionRequestSchema, req.body ?? {});
    const version = await versions.create(res.locals.user!, docId(req.params), label);
    res.status(201).json({ version });
  });

  router.get('/:versionId', async (req, res) => {
    res.json({
      version: await versions.get(res.locals.user!, docId(req.params), versionId(req.params)),
    });
  });

  router.post('/:versionId/restore', async (req, res) => {
    const document = await versions.restore(
      res.locals.user!,
      docId(req.params),
      versionId(req.params),
    );
    res.json({ document });
  });

  router.get('/:versionId/pdf', async (req, res) => {
    const id = docId(req.params);
    const pdf = await versions.openPdf(res.locals.user!, id, versionId(req.params));
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `inline; filename="dokument-${id}-v${pdf.versionNumber}.pdf"`,
    );
    res.setHeader('Cache-Control', 'private, max-age=3600');
    pdf.stream.on('error', () => res.destroy());
    pdf.stream.pipe(res);
  });

  return router;
}
