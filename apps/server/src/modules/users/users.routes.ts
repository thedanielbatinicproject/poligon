import { Router } from 'express';
import {
  updatePreferencesRequestSchema,
  updateProfileRequestSchema,
  userDirectoryQuerySchema,
} from '@poligon/shared';
import { idParam } from '../../http/params.js';
import { parseBody } from '../../http/validate.js';
import type { AuthService } from '../auth/auth.service.js';
import { requireUser } from '../auth/middleware.js';
import type { PreferencesService } from './preferences.service.js';
import type { UsersService } from './users.service.js';

/** /api/users — for every logged-in user. */
export function createUsersRouter(
  usersService: UsersService,
  auth: AuthService,
  preferences: PreferencesService,
): Router {
  const router = Router();
  router.use(requireUser);

  router.get('/directory', async (req, res) => {
    const query = userDirectoryQuerySchema.parse(req.query);
    res.json({ items: await usersService.directory(res.locals.user!, query) });
  });

  router.patch('/me', async (req, res) => {
    const user = res.locals.user!;
    await usersService.updateProfile(user.id, parseBody(updateProfileRequestSchema, req.body));
    res.json({ user: await auth.currentUser(user.id, user.authMethod) });
  });

  /** Remembered UI state: last page, last document, cursor per document. */
  router.get('/me/preferences', async (_req, res) => {
    res.json({ preferences: await preferences.get(res.locals.user!.id) });
  });

  router.patch('/me/preferences', async (req, res) => {
    const input = parseBody(updatePreferencesRequestSchema, req.body);
    await preferences.update(res.locals.user!.id, input);
    res.status(204).end();
  });

  router.get('/me/sessions', async (req, res) => {
    res.json({ items: await usersService.listSessions(res.locals.user!.id, req.sessionID) });
  });

  /** Log out every other device. */
  router.delete('/me/sessions', async (req, res) => {
    await usersService.revokeAllSessions(res.locals.user!.id, req.sessionID);
    res.status(204).end();
  });

  router.delete('/me/sessions/:handle', async (req, res) => {
    await usersService.revokeSession(res.locals.user!.id, req.params.handle);
    res.status(204).end();
  });

  router.get('/:id', async (req, res) => {
    res.json({ user: await usersService.getPublic(res.locals.user!, idParam(req.params.id)) });
  });

  return router;
}
