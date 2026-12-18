import { Router } from 'express';
import {
  addMemberRequestSchema,
  auditQuerySchema,
  changeMemberRoleRequestSchema,
  changeStatusRequestSchema,
  createDocumentRequestSchema,
  documentListQuerySchema,
  documentTypeInputSchema,
  gradeRequestSchema,
  statusHistoryQuerySchema,
  updateContentRequestSchema,
  updateDocumentRequestSchema,
} from '@poligon/shared';
import { idParam } from '../../http/params.js';
import { parseBody } from '../../http/validate.js';
import { requireRole, requireUser } from '../auth/middleware.js';
import type { DocumentTypesService } from './document-types.service.js';
import type { DocumentsService } from './documents.service.js';

/** /api/documents */
export function createDocumentsRouter(docs: DocumentsService): Router {
  const router = Router();
  router.use(requireUser);
  const user = (res: { locals: { user?: Express.Locals['user'] } }) => res.locals.user!;
  const docId = (params: Record<string, unknown>) => idParam(params.id, 'id dokumenta');

  router.get('/', async (req, res) => {
    res.json(await docs.list(user(res), documentListQuerySchema.parse(req.query)));
  });

  router.post('/', async (req, res) => {
    const document = await docs.create(user(res), parseBody(createDocumentRequestSchema, req.body));
    res.status(201).json({ document });
  });

  router.get('/:id', async (req, res) => {
    res.json({ document: await docs.get(user(res), docId(req.params)) });
  });

  router.patch('/:id', async (req, res) => {
    const input = parseBody(updateDocumentRequestSchema, req.body);
    res.json({ document: await docs.update(user(res), docId(req.params), input) });
  });

  router.put('/:id/content', async (req, res) => {
    const { latexContent } = parseBody(updateContentRequestSchema, req.body);
    await docs.updateContent(user(res), docId(req.params), latexContent);
    res.status(204).end();
  });

  router.put('/:id/status', async (req, res) => {
    const { status } = parseBody(changeStatusRequestSchema, req.body);
    res.json({ document: await docs.changeStatus(user(res), docId(req.params), status) });
  });

  router.put('/:id/grade', async (req, res) => {
    const { grade } = parseBody(gradeRequestSchema, req.body);
    res.json({ document: await docs.grade(user(res), docId(req.params), grade) });
  });

  router.delete('/:id', async (req, res) => {
    await docs.delete(user(res), docId(req.params));
    res.status(204).end();
  });

  router.get('/:id/members', async (req, res) => {
    res.json({ items: await docs.members(user(res), docId(req.params)) });
  });

  router.post('/:id/members', async (req, res) => {
    const { userId, role } = parseBody(addMemberRequestSchema, req.body);
    res
      .status(201)
      .json({ items: await docs.addMember(user(res), docId(req.params), userId, role) });
  });

  router.put('/:id/members/:userId', async (req, res) => {
    const { role } = parseBody(changeMemberRoleRequestSchema, req.body);
    const target = idParam(req.params.userId, 'id korisnika');
    res.json({ items: await docs.changeMemberRole(user(res), docId(req.params), target, role) });
  });

  router.delete('/:id/members/:userId', async (req, res) => {
    await docs.removeMember(
      user(res),
      docId(req.params),
      idParam(req.params.userId, 'id korisnika'),
    );
    res.status(204).end();
  });

  router.get('/:id/status-history', async (req, res) => {
    res.json(
      await docs.statusHistory(
        user(res),
        docId(req.params),
        statusHistoryQuerySchema.parse(req.query),
      ),
    );
  });

  router.get('/:id/share', async (req, res) => {
    res.json({ token: await docs.shareToken(user(res), docId(req.params)) });
  });

  router.post('/:id/share', async (req, res) => {
    res.json({ token: await docs.enableShare(user(res), docId(req.params)) });
  });

  router.delete('/:id/share', async (req, res) => {
    await docs.disableShare(user(res), docId(req.params));
    res.status(204).end();
  });

  router.get('/:id/audit-log', async (req, res) => {
    res.json(await docs.auditLog(user(res), docId(req.params), auditQuerySchema.parse(req.query)));
  });

  return router;
}

/** /api/document-types: everyone reads, admins edit. */
export function createDocumentTypesRouter(types: DocumentTypesService): Router {
  const router = Router();
  router.use(requireUser);
  const admin = requireRole('admin');

  router.get('/', async (_req, res) => {
    res.json({ items: await types.list() });
  });

  router.post('/', admin, async (req, res) => {
    const type = await types.create(
      res.locals.user!.id,
      parseBody(documentTypeInputSchema, req.body),
    );
    res.status(201).json({ type });
  });

  router.put('/:id', admin, async (req, res) => {
    const input = parseBody(documentTypeInputSchema, req.body);
    res.json({ type: await types.update(res.locals.user!.id, idParam(req.params.id), input) });
  });

  router.delete('/:id', admin, async (req, res) => {
    await types.delete(res.locals.user!.id, idParam(req.params.id));
    res.status(204).end();
  });

  return router;
}
