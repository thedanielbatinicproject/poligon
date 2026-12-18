import express, { type Express } from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import type { Logger } from 'pino';
import type { HealthResponse } from '@poligon/shared';
import type { AppConfig } from './config/env.js';
import type { Database } from './db/client.js';
import { apiNotFound, errorHandler } from './http/errors.js';
import { requireSameOrigin } from './http/origin-check.js';
import { createRateLimits } from './http/rate-limit.js';
import { createSpaRouter } from './http/spa.js';
import type { Mailer } from './mail/mailer.js';
import { AuthService } from './modules/auth/auth.service.js';
import { createAuthRouter } from './modules/auth/auth.routes.js';
import { loadCurrentUser } from './modules/auth/middleware.js';
import {
  createGoogleOidcClient,
  GoogleAuth,
  type GoogleOidcClient,
} from './modules/auth/google.js';
import { createSessionMiddleware } from './modules/auth/session.js';
import { AuditService } from './modules/audit/audit.service.js';
import { DocumentTypesService } from './modules/documents/document-types.service.js';
import {
  createDocumentsRouter,
  createDocumentTypesRouter,
} from './modules/documents/documents.routes.js';
import { DocumentsService } from './modules/documents/documents.service.js';
import { createAdminUsersRouter } from './modules/users/admin-users.routes.js';
import { PreferencesService } from './modules/users/preferences.service.js';
import { createUsersRouter } from './modules/users/users.routes.js';
import { UsersService } from './modules/users/users.service.js';
import { createFilesRouter } from './modules/files/files.routes.js';
import { FilesService } from './modules/files/files.service.js';
import { createCommentsRouter } from './modules/comments/comments.routes.js';
import { CommentsService } from './modules/comments/comments.service.js';
import { createDocumentTasksRouter, createTasksRouter } from './modules/tasks/tasks.routes.js';
import { TasksService } from './modules/tasks/tasks.service.js';
import { AdminContentService } from './modules/admin/admin-content.js';
import { createAdminRouter } from './modules/admin/admin.routes.js';
import { AdminService } from './modules/admin/admin.service.js';
import { createPlaygroundRouter } from './modules/playground/playground.routes.js';
import { PlaygroundService } from './modules/playground/playground.service.js';
import { createRenderRouter, createSharedPdfHandler } from './modules/render/render.routes.js';
import { RenderService } from './modules/render/render.service.js';
import { RenderQueue } from './render/render-queue.js';
import { LocalTexRunner, type TexRunner } from './render/tex-runner.js';
import { createMessagesRouter } from './modules/messages/messages.routes.js';
import { MessagesService } from './modules/messages/messages.service.js';
import { EventBus } from './realtime/events.js';
import { createVersionsRouter } from './modules/versions/versions.routes.js';
import { VersionsService } from './modules/versions/versions.service.js';
import type { FileStorage } from './storage/storage.js';
import { PgSessionStore } from './modules/auth/session-store.js';

export type AppDeps = {
  config: AppConfig;
  logger: Logger;
  db: Database;
  mailer: Mailer;
  /** Where uploaded files and PDFs are kept. */
  storage: FileStorage;
  /** Overrides the real Google client (tests). */
  googleClient?: GoogleOidcClient;
  /** Defaults to true; tests turn rate limiting off. */
  rateLimits?: boolean;
  /** Overrides the real TeX runner (tests). */
  texRunner?: TexRunner;
};

export type AppContext = {
  app: Express;
  sessionStore: PgSessionStore;
  auth: AuthService;
  events: EventBus;
  render: RenderService;
  playground: PlaygroundService;
  documents: DocumentsService;
  files: FilesService;
  comments: CommentsService;
};

export function createApp({
  config,
  logger,
  db,
  mailer,
  storage,
  googleClient,
  rateLimits = true,
  texRunner,
}: AppDeps): AppContext {
  const app = express();
  app.disable('x-powered-by');
  // Trust exactly the configured number of proxies, so req.ip cannot be spoofed via X-Forwarded-For.
  app.set('trust proxy', config.trustProxyHops);

  // The public site is HTTPS and this process listens only on loopback behind its proxy. Some
  // proxies (aaPanel's "Proxy" sites) do not send X-Forwarded-Proto; then every request would
  // look like plain HTTP and the secure session cookie would never be set (login "works" but
  // nobody stays signed in). A request from loopback without the header is taken as HTTPS.
  if (config.session.secureCookie) {
    app.use((req, _res, next) => {
      if (!req.headers['x-forwarded-proto'] && isLoopback(req.socket.remoteAddress)) {
        req.headers['x-forwarded-proto'] = 'https';
      }
      next();
    });
  }

  const sessionStore = new PgSessionStore(db, config.session.ttlDays * 24 * 60 * 60 * 1000);
  const auth = new AuthService({ db, mailer, sessionStore, config, logger });
  const googleOidc = googleClient ?? (config.google ? createGoogleOidcClient(config.google) : null);
  const google = googleOidc ? new GoogleAuth(googleOidc, db) : null;
  const limits = createRateLimits(rateLimits);
  const audit = new AuditService(db);
  const usersService = new UsersService({ db, auth, audit, sessionStore });
  const events = new EventBus();
  const documentsService = new DocumentsService(db, audit, storage, events);
  const filesService = new FilesService(db, storage, documentsService, audit, events);
  const commentsService = new CommentsService(db, documentsService, audit, events);
  const versionsService = new VersionsService(db, storage, documentsService, audit);
  const tasksService = new TasksService(db, documentsService, audit);
  const documentTypesService = new DocumentTypesService(db, audit);
  const messagesService = new MessagesService(db, events);
  const renderService = new RenderService({
    db,
    storage,
    documents: documentsService,
    events,
    runner: texRunner ?? new LocalTexRunner(config.render),
    queue: new RenderQueue(config.render.concurrency, (err, key) =>
      logger.error({ err, key }, 'render job failed'),
    ),
    timeoutMs: config.render.timeoutMs,
    logger,
  });
  const playgroundService = new PlaygroundService(
    db,
    renderService,
    config.playgroundDailyLimit,
    config.render.timeoutMs,
  );
  const adminService = new AdminService({
    db,
    audit,
    storageDir: storage.root,
    version: config.version,
    renderStatus: () => renderService.status(),
  });

  app.use(pinoHttp({ logger, autoLogging: { ignore: (req) => req.url === '/api/health' } }));
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          // PDFs are fetched and shown from blob: URLs; Google profile pictures are remote.
          'frame-src': ["'self'", 'blob:'],
          'img-src': ["'self'", 'data:', 'blob:', 'https://*.googleusercontent.com'],
          'worker-src': ["'self'", 'blob:'],
        },
      },
    }),
  );

  const api = express.Router();
  // API answers are per user (and may carry a session cookie): no proxy or browser may keep
  // them unless a route says otherwise (files, PDFs).
  api.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'private, no-store');
    next();
  });
  api.use(limits.api);
  api.use(requireSameOrigin(config.publicOrigin));
  api.use(express.json({ limit: '2mb' }));
  api.use(createSessionMiddleware(config, sessionStore));
  api.use(loadCurrentUser(auth));

  api.get('/health', (_req, res) => {
    const body: HealthResponse = {
      status: 'ok',
      version: config.version,
      revision: config.revision,
      uptimeSeconds: Math.round(process.uptime()),
    };
    res.json(body);
  });
  api.use(
    '/auth',
    createAuthRouter({
      auth,
      google,
      publicUrl: config.publicUrl,
      limits,
      registrationEnabled: config.localRegistrationEnabled,
    }),
  );
  api.use('/users', createUsersRouter(usersService, auth, new PreferencesService(db)));
  api.use('/admin/users', createAdminUsersRouter(usersService));
  api.use('/admin', createAdminRouter(adminService, new AdminContentService(db)));
  api.use('/documents/:id/files', createFilesRouter(filesService, config.maxUploadBytes));
  api.use('/documents/:id/comments', createCommentsRouter(commentsService));
  api.use('/documents/:id/versions', createVersionsRouter(versionsService, renderService));
  api.use('/documents/:id', createRenderRouter(renderService, limits.render));
  api.use('/documents/:id/tasks', createDocumentTasksRouter(tasksService));
  api.use('/tasks', createTasksRouter(tasksService));
  api.use('/playground', createPlaygroundRouter(playgroundService, limits.playground));
  api.use('/messages', createMessagesRouter(messagesService, limits.sendMessage));
  api.use('/documents', createDocumentsRouter(documentsService));
  api.use('/document-types', createDocumentTypesRouter(documentTypesService));
  api.use(apiNotFound);
  app.use('/api', api);
  app.get('/d/:token', createSharedPdfHandler(renderService));

  const spa = createSpaRouter(config.webDistDir);
  if (spa) app.use(spa);

  app.use(errorHandler);
  return {
    app,
    sessionStore,
    auth,
    events,
    render: renderService,
    playground: playgroundService,
    documents: documentsService,
    files: filesService,
    comments: commentsService,
  };
}

function isLoopback(address: string | undefined): boolean {
  return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1';
}
