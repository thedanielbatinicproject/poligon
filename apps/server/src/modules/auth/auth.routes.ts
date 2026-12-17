import express, { Router } from 'express';
import {
  changePasswordRequestSchema,
  completeRegistrationRequestSchema,
  forgotPasswordRequestSchema,
  loginRequestSchema,
  registerRequestSchema,
  resetPasswordRequestSchema,
  type AuthProviders,
} from '@poligon/shared';
import { notFound } from '../../http/errors.js';
import type { RateLimits } from '../../http/rate-limit.js';
import { parseBody } from '../../http/validate.js';
import type { AuthService } from './auth.service.js';
import { requireUser } from './middleware.js';
import type { SamlProvider } from './saml.js';
import { destroySession, establishSession, SESSION_COOKIE } from './session.js';

export type AuthRouterDeps = {
  auth: AuthService;
  saml: SamlProvider | null;
  limits: RateLimits;
  registrationEnabled: boolean;
};

export function createAuthRouter({
  auth,
  saml,
  limits,
  registrationEnabled,
}: AuthRouterDeps): Router {
  const router = Router();

  router.get('/providers', (_req, res) => {
    const body: AuthProviders = {
      local: true,
      registration: registrationEnabled,
      saml: saml !== null,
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

  router.get('/saml/login', async (_req, res) => {
    if (!saml) throw notFound('AAI@EduHr prijava nije konfigurirana');
    res.redirect(await saml.loginUrl());
  });

  router.get('/saml/metadata', (_req, res) => {
    if (!saml) throw notFound('AAI@EduHr prijava nije konfigurirana');
    res.type('application/xml').send(saml.metadata());
  });

  router.post(
    '/saml/callback',
    express.urlencoded({ extended: false, limit: '512kb' }),
    async (req, res) => {
      if (!saml) throw notFound('AAI@EduHr prijava nije konfigurirana');
      try {
        const userId = await saml.handleCallback(req.body as Record<string, string>);
        await establishSession(req, userId, 'saml');
        res.redirect(303, '/');
      } catch (err) {
        req.log.warn({ err }, 'SAML login failed');
        res.redirect(303, '/login?error=saml');
      }
    },
  );

  return router;
}
