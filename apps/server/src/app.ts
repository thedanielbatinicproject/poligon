import express, { type Express } from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import type { Logger } from 'pino';
import type { HealthResponse } from '@poligon/shared';
import type { AppConfig } from './config/env.js';
import { apiNotFound, errorHandler } from './http/errors.js';
import { createSpaRouter } from './http/spa.js';

export function createApp(config: AppConfig, logger: Logger): Express {
  const app = express();
  app.disable('x-powered-by');
  // Trust exactly the configured number of proxies, so req.ip cannot be spoofed via X-Forwarded-For.
  app.set('trust proxy', config.trustProxyHops);

  app.use(pinoHttp({ logger, autoLogging: { ignore: (req) => req.url === '/api/health' } }));
  app.use(helmet());
  app.use(express.json({ limit: '2mb' }));

  const api = express.Router();
  api.get('/health', (_req, res) => {
    const body: HealthResponse = {
      status: 'ok',
      version: config.version,
      uptimeSeconds: Math.round(process.uptime()),
    };
    res.json(body);
  });
  api.use(apiNotFound);
  app.use('/api', api);

  const spa = createSpaRouter(config.webDistDir);
  if (spa) app.use(spa);

  app.use(errorHandler);
  return app;
}
