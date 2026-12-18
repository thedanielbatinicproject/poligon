import { Router } from 'express';
import { adminAuditQuerySchema } from '@poligon/shared';
import { requireRole } from '../auth/middleware.js';
import type { AdminContentService } from './admin-content.js';
import type { AdminService } from './admin.service.js';

/** /api/admin — administrators only (user management lives under /api/admin/users). */
export function createAdminRouter(admin: AdminService, content: AdminContentService): Router {
  const router = Router();
  router.use(requireRole('admin'));

  router.get('/stats', async (_req, res) => {
    res.json(await admin.stats());
  });

  router.get('/system', async (_req, res) => {
    res.json(await admin.system());
  });

  router.get('/audit', async (req, res) => {
    res.json(await admin.audit(res.locals.user!, adminAuditQuerySchema.parse(req.query)));
  });

  router.get('/activity', async (req, res) => {
    const days = Math.min(Math.max(Number(req.query.days) || 30, 7), 90);
    res.json(await content.activity(days));
  });

  router.get('/documents', async (req, res) => {
    res.json(await content.documents(req.query as never));
  });

  router.get('/files', async (req, res) => {
    res.json(await content.files(req.query as never));
  });

  router.get('/versions', async (req, res) => {
    res.json(await content.versions(req.query as never));
  });

  router.get('/sessions', async (req, res) => {
    res.json({ items: await admin.sessions(res.locals.user!, req.sessionID) });
  });

  router.delete('/sessions/:handle', async (req, res) => {
    await admin.revokeSession(res.locals.user!, String(req.params.handle));
    res.status(204).end();
  });

  return router;
}
