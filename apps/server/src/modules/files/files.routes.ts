import { Router, type RequestHandler } from 'express';
import { createTextFileSchema, renameFileSchema } from '@poligon/shared';
import multer from 'multer';
import { HttpError, badRequest } from '../../http/errors.js';
import { idParam } from '../../http/params.js';
import { parseBody } from '../../http/validate.js';
import { requireUser } from '../auth/middleware.js';
import type { FilesService } from './files.service.js';

/** Inline display only for formats a browser renders safely; everything else downloads. */
const INLINE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'application/pdf']);

function contentDisposition(type: 'inline' | 'attachment', name: string): string {
  const ascii = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return `${type}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

/** /api/documents/:id/files */
export function createFilesRouter(filesService: FilesService, maxUploadBytes: number): Router {
  const router = Router({ mergeParams: true });
  router.use(requireUser);

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: maxUploadBytes, files: 1, fields: 5 },
  }).single('file');

  const receiveFile: RequestHandler = (req, res, next) => {
    upload(req, res, (err: unknown) => {
      if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          const mb = Math.round(maxUploadBytes / 1024 / 1024);
          return next(new HttpError(413, `Datoteka je veća od ${mb} MB`, 'file_too_large'));
        }
        return next(badRequest('Neispravan upload', 'invalid_upload'));
      }
      next(err);
    });
  };

  const docId = (params: Record<string, unknown>) => idParam(params.id, 'id dokumenta');

  router.get('/', async (req, res) => {
    res.json({ items: await filesService.list(res.locals.user!, docId(req.params)) });
  });

  router.post('/', receiveFile, async (req, res) => {
    if (!req.file) throw badRequest('Nedostaje datoteka (polje "file")', 'missing_file');
    // multer decodes the multipart filename as latin1; browsers send UTF-8.
    const originalName = Buffer.from(req.file.originalname, 'latin1').toString('utf8');
    const file = await filesService.upload(
      res.locals.user!,
      docId(req.params),
      {
        originalName,
        data: req.file.buffer,
        folder: typeof req.query.folder === 'string' ? req.query.folder : undefined,
      },
      req.query.replace === 'true',
    );
    res.status(201).json({ file });
  });

  router.post('/text', async (req, res) => {
    const body = parseBody(createTextFileSchema, req.body);
    const file = await filesService.createText(
      res.locals.user!,
      docId(req.params),
      body.name,
      body.content,
    );
    res.status(201).json({ file });
  });

  router.patch('/:fileId', async (req, res) => {
    const body = parseBody(renameFileSchema, req.body);
    const file = await filesService.rename(
      res.locals.user!,
      docId(req.params),
      idParam(req.params.fileId, 'id datoteke'),
      body.name,
    );
    res.json({ file });
  });

  router.get('/:fileId', async (req, res) => {
    const { row, stream } = await filesService.open(
      res.locals.user!,
      docId(req.params),
      idParam(req.params.fileId, 'id datoteke'),
    );
    const inline = INLINE_TYPES.has(row.mimeType);
    res.setHeader('Content-Type', row.mimeType);
    res.setHeader('Content-Length', String(row.sizeBytes));
    res.setHeader(
      'Content-Disposition',
      contentDisposition(inline ? 'inline' : 'attachment', row.originalName),
    );
    // Even if a file were crafted to look like HTML, it cannot run scripts from our origin.
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
    );
    res.setHeader('Cache-Control', 'private, max-age=300');
    stream.on('error', () => res.destroy());
    stream.pipe(res);
  });

  router.delete('/:fileId', async (req, res) => {
    await filesService.delete(
      res.locals.user!,
      docId(req.params),
      idParam(req.params.fileId, 'id datoteke'),
    );
    res.status(204).end();
  });

  return router;
}
