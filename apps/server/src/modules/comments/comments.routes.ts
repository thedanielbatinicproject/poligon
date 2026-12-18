import { Router } from 'express';
import { replyCommentSchema, updateCommentSchema } from '@poligon/shared';
import { idParam } from '../../http/params.js';
import { parseBody } from '../../http/validate.js';
import { requireUser } from '../auth/middleware.js';
import type { CommentsService } from './comments.service.js';

/** /api/documents/:id/comments */
export function createCommentsRouter(comments: CommentsService): Router {
  const router = Router({ mergeParams: true });
  router.use(requireUser);
  const docId = (params: Record<string, unknown>) => idParam(params.id, 'id dokumenta');
  const commentId = (params: Record<string, unknown>) => idParam(params.commentId, 'id komentara');

  router.get('/', async (req, res) => {
    res.json({ items: await comments.list(res.locals.user!, docId(req.params)) });
  });

  router.post('/', async (req, res) => {
    const comment = await comments.create(res.locals.user!, docId(req.params), req.body ?? {});
    res.status(201).json({ comment });
  });

  router.post('/:commentId/replies', async (req, res) => {
    const { body } = parseBody(replyCommentSchema, req.body);
    const comment = await comments.reply(
      res.locals.user!,
      docId(req.params),
      commentId(req.params),
      body,
    );
    res.status(201).json({ comment });
  });

  router.patch('/:commentId', async (req, res) => {
    const { body } = parseBody(updateCommentSchema, req.body);
    res.json({
      comment: await comments.update(
        res.locals.user!,
        docId(req.params),
        commentId(req.params),
        body,
      ),
    });
  });

  router.delete('/:commentId', async (req, res) => {
    await comments.delete(res.locals.user!, docId(req.params), commentId(req.params));
    res.status(204).end();
  });

  for (const [path, run] of [
    ['resolve', (u, d, c) => comments.setResolved(u, d, c, true)],
    ['reopen', (u, d, c) => comments.setResolved(u, d, c, false)],
    ['accept', (u, d, c) => comments.accept(u, d, c)],
    ['reject', (u, d, c) => comments.reject(u, d, c)],
  ] as const satisfies readonly (readonly [
    string,
    (...a: Parameters<CommentsService['accept']>) => ReturnType<CommentsService['accept']>,
  ])[]) {
    router.post(`/:commentId/${path}`, async (req, res) => {
      res.json({ comment: await run(res.locals.user!, docId(req.params), commentId(req.params)) });
    });
  }

  return router;
}
