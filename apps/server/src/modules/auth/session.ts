import type { Request, RequestHandler } from 'express';
import session from 'express-session';
import type { AuthMethod } from '@poligon/shared';
import type { AppConfig } from '../../config/env.js';
import type { PendingGoogleLogin } from './google.js';
import type { PgSessionStore } from './session-store.js';

declare module 'express-session' {
  interface SessionData {
    userId: number;
    authMethod: AuthMethod;
    client: { ip: string | undefined; userAgent: string | undefined };
    /** Set between the redirect to Google and its callback. */
    googleLogin: PendingGoogleLogin;
  }
}

export const SESSION_COOKIE = 'poligon.sid';

export function createSessionMiddleware(config: AppConfig, store: PgSessionStore): RequestHandler {
  return session({
    name: SESSION_COOKIE,
    secret: config.session.secret,
    store,
    resave: false,
    saveUninitialized: false,
    rolling: true,
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      secure: config.session.secureCookie,
      maxAge: config.session.ttlDays * 24 * 60 * 60 * 1000,
      path: '/',
    },
  });
}

/**
 * Start an authenticated session. The session id is regenerated first, so an id an attacker
 * planted before login (session fixation) is never promoted to a logged-in session.
 */
export function establishSession(
  req: Request,
  userId: number,
  authMethod: AuthMethod,
): Promise<void> {
  return new Promise((resolve, reject) => {
    req.session.regenerate((regenErr) => {
      if (regenErr) return reject(regenErr);
      req.session.userId = userId;
      req.session.authMethod = authMethod;
      req.session.client = { ip: req.ip, userAgent: req.get('user-agent')?.slice(0, 500) };
      req.session.save((saveErr) => (saveErr ? reject(saveErr) : resolve()));
    });
  });
}

export function saveSession(req: Request): Promise<void> {
  return new Promise((resolve, reject) => {
    req.session.save((err) => (err ? reject(err) : resolve()));
  });
}

export function destroySession(req: Request): Promise<void> {
  return new Promise((resolve, reject) => {
    req.session.destroy((err) => (err ? reject(err) : resolve()));
  });
}
