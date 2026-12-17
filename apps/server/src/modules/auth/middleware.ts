import type { RequestHandler } from 'express';
import type { UserRole } from '@poligon/shared';
import { forbidden, unauthorized } from '../../http/errors.js';
import type { AuthService } from './auth.service.js';

/**
 * Loads the logged-in user into res.locals.user for every request with a session. A session
 * whose account was deleted or disabled is ended.
 */
export function loadCurrentUser(auth: AuthService): RequestHandler {
  return async (req, res, next) => {
    const { userId, authMethod } = req.session ?? {};
    if (!userId || !authMethod) return next();
    try {
      res.locals.user = await auth.currentUser(userId, authMethod);
      next();
    } catch (err) {
      if (err instanceof Error && 'status' in err && err.status === 401) {
        return req.session.destroy(() => next());
      }
      next(err);
    }
  };
}

export const requireUser: RequestHandler = (_req, res, next) => {
  if (!res.locals.user) return next(unauthorized());
  next();
};

export function requireRole(...roles: UserRole[]): RequestHandler {
  return (_req, res, next) => {
    const user = res.locals.user;
    if (!user) return next(unauthorized());
    if (!roles.includes(user.role)) return next(forbidden());
    next();
  };
}
