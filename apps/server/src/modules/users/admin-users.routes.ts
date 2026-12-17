import { Router } from 'express';
import {
  adminCreateUserRequestSchema,
  adminUpdateUserRequestSchema,
  adminUserListQuerySchema,
  bulkRoleRequestSchema,
} from '@poligon/shared';
import { idParam } from '../../http/params.js';
import { parseBody } from '../../http/validate.js';
import { requireRole } from '../auth/middleware.js';
import type { UsersService } from './users.service.js';

/** /api/admin/users — administrators only. */
export function createAdminUsersRouter(usersService: UsersService): Router {
  const router = Router();
  router.use(requireRole('admin'));
  const actor = (res: { locals: { user?: { id: number } } }) => res.locals.user!.id;

  router.get('/', async (req, res) => {
    res.json(await usersService.adminList(adminUserListQuerySchema.parse(req.query)));
  });

  router.post('/', async (req, res) => {
    const user = await usersService.adminCreate(
      actor(res),
      parseBody(adminCreateUserRequestSchema, req.body),
    );
    res.status(201).json({ user });
  });

  router.post('/bulk-role', async (req, res) => {
    const { userIds, role } = parseBody(bulkRoleRequestSchema, req.body);
    res.json({ updated: await usersService.adminBulkRole(actor(res), userIds, role) });
  });

  router.get('/:id', async (req, res) => {
    res.json({ user: await usersService.adminGet(idParam(req.params.id)) });
  });

  router.patch('/:id', async (req, res) => {
    const input = parseBody(adminUpdateUserRequestSchema, req.body);
    res.json({ user: await usersService.adminUpdate(actor(res), idParam(req.params.id), input) });
  });

  router.delete('/:id', async (req, res) => {
    await usersService.adminDelete(actor(res), idParam(req.params.id));
    res.status(204).end();
  });

  router.post('/:id/password-link', async (req, res) => {
    await usersService.adminSendPasswordLink(idParam(req.params.id));
    res.status(202).json({ ok: true });
  });

  router.get('/:id/sessions', async (req, res) => {
    res.json({ items: await usersService.listSessions(idParam(req.params.id), req.sessionID) });
  });

  router.delete('/:id/sessions', async (req, res) => {
    await usersService.revokeAllSessions(idParam(req.params.id));
    res.status(204).end();
  });

  router.delete('/:id/sessions/:handle', async (req, res) => {
    await usersService.revokeSession(idParam(req.params.id), req.params.handle);
    res.status(204).end();
  });

  return router;
}
