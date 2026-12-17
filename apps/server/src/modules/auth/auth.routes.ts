import { Router } from 'express';
import {
  changePasswordRequestSchema,
  completeRegistrationRequestSchema,
  forgotPasswordRequestSchema,
  loginRequestSchema,
  registerRequestSchema,
  resetPasswordRequestSchema,
  type AuthProviders,
} from '@poligon/shared';
import { HttpError, notFound } from '../../http/errors.js';
import type { RateLimits } from '../../http/rate-limit.js';
import { parseBody } from '../../http/validate.js';
import type { AuthService } from './auth.service.js';
import { requireUser } from './middleware.js';
import type { GoogleAuth } from './google.js';
import { destroySession, establishSession, saveSession, SESSION_COOKIE } from './session.js';

export type AuthRouterDeps = {
  auth: AuthService;
  google: GoogleAuth | null;
  publicUrl: string;
  limits: RateLimits;
  registrationEnabled: boolean;
};

export function createAuthRouter({
  auth,
  google,
  limits,
  registrationEnabled,
  publicUrl,
}: AuthRouterDeps): Router {
  const router = Router();

  router.get('/providers', (_req, res) => {
    const body: AuthProviders = {
      local: true,
      registration: registrationEnabled,
      google: google !== null,
    };
    res.json(body);
  });

  router.get('/me', requireUser, (_req, res) => {
    res.json({ user: res.locals.user });
  });

  router.post('/login', limits.login, async (req, res) => {
    const { email, password } = parseBody(loginRequestSchema, req.body);
    const userId = await auth.login(email, password);
    await establishSession(req, userId, 'local');
    res.json({ user: await auth.currentUser(userId, 'local') });
  });

  router.post('/logout', async (req, res) => {
    if (req.session) await destroySession(req);
    res.clearCookie(SESSION_COOKIE, { path: '/' });
    res.status(204).end();
  });

  router.post('/register', limits.register, async (req, res) => {
    await auth.register(parseBody(registerRequestSchema, req.body));
    res.status(202).json({ ok: true });
  });

  router.post('/complete-registration', limits.emailAction, async (req, res) => {
    const userId = await auth.completeRegistration(
      parseBody(completeRegistrationRequestSchema, req.body),
    );
    await establishSession(req, userId, 'local');
    res.json({ user: await auth.currentUser(userId, 'local') });
  });

  router.post('/forgot-password', limits.emailAction, async (req, res) => {
    const { email } = parseBody(forgotPasswordRequestSchema, req.body);
    await auth.requestPasswordReset(email);
    res.status(202).json({ ok: true });
  });

  router.post('/reset-password', limits.emailAction, async (req, res) => {
    await auth.resetPassword(parseBody(resetPasswordRequestSchema, req.body));
    res.status(204).end();
  });

  router.post('/change-password', requireUser, async (req, res) => {
    const input = parseBody(changePasswordRequestSchema, req.body);
    await auth.changePassword(res.locals.user!.id, req.sessionID, input);
    res.status(204).end();
  });

  router.get('/google/login', async (req, res) => {
    if (!google) throw notFound('Google prijava nije konfigurirana');
    const { url, pending } = await google.start();
    req.session.googleLogin = pending;
    await saveSession(req);
    res.redirect(url.href);
  });

  // Google redirects the browser here (a top-level GET, so the SameSite=Lax cookie is sent).
  router.get('/google/callback', async (req, res) => {
    if (!google) throw notFound('Google prijava nije konfigurirana');
    const pending = req.session.googleLogin;
    delete req.session.googleLogin;
    try {
      const userId = await google.finish(new URL(req.originalUrl, publicUrl), pending);
      await establishSession(req, userId, 'google');
      res.redirect(303, '/');
    } catch (err) {
      req.log.warn({ err }, 'Google login failed');
      const code = err instanceof HttpError ? err.code : 'google_failed';
      res.redirect(303, `/login?error=${encodeURIComponent(code)}`);
    }
  });

  return router;
}
