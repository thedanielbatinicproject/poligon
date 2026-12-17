import { Router } from 'express';
import { adminAuditQuerySchema } from '@poligon/shared';
import { requireRole } from '../auth/middleware.js';
import type { AdminService } from './admin.service.js';

/** /api/admin — administrators only (user management lives under /api/admin/users). */
export function createAdminRouter(admin: AdminService): Router {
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

  router.get('/sessions', async (req, res) => {
    res.json({ items: await admin.sessions(res.locals.user!, req.sessionID) });
  });

  router.delete('/sessions/:handle', async (req, res) => {
    await admin.revokeSession(res.locals.user!, String(req.params.handle));
    res.status(204).end();
  });

  return router;
}
