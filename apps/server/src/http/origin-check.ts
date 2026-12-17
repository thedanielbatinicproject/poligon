import type { RequestHandler } from 'express';
import { forbidden } from './errors.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * CSRF defence in addition to SameSite=Lax cookies: a state-changing request that carries an
 * Origin header must come from the app's own origin. Requests without Origin (curl, server-to-server)
 * carry no browser cookies by accident, so they are allowed through to normal auth checks.
 */
export function requireSameOrigin(
  allowedOrigin: string,
  exemptPaths: string[] = [],
): RequestHandler {
  return (req, _res, next) => {
    if (SAFE_METHODS.has(req.method) || exemptPaths.includes(req.path)) return next();
    const origin = req.get('origin');
    if (origin && origin !== allowedOrigin) {
      return next(forbidden('Zahtjev s nedopuštenog izvora', 'bad_origin'));
    }
    next();
  };
}
