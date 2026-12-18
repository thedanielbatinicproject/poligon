import http from 'node:http';
import { createApp } from './app.js';
import { attachRealtime } from './realtime/index.js';
import { ConfigError, loadConfig, type AppConfig } from './config/env.js';
import { createDatabase } from './db/client.js';
import { createLogger } from './logger.js';
import { createMailer } from './mail/mailer.js';
import { FileStorage } from './storage/storage.js';

function readConfig(): AppConfig {
  try {
    return loadConfig();
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(err.message);
      process.exit(1);
    }
    throw err;
  }
}

async function main(): Promise<void> {
  const config = readConfig();
  const logger = createLogger(config);
  const database = createDatabase(config.databaseUrl);
  await database.pool.query('select 1'); // fail fast if the database is unreachable
  const storage = new FileStorage(config.storageDir);
  await storage.init();

  const { app, sessionStore, render, playground, auth, documents, files, comments, events } =
    createApp({
      config,
      logger,
      db: database.db,
      mailer: createMailer(config.mail, logger),
      storage,
    });
  const server = http.createServer(app);
  const realtime = attachRealtime(server, {
    db: database.db,
    auth,
    sessionStore,
    documents,
    files,
    comments,
    storage,
    events,
    sessionSecret: config.session.secret,
    allowedOrigin: config.publicOrigin,
    logger,
  });
  await render.recoverInterrupted();
  void render.checkAvailability().then((ok) => {
    if (ok) logger.info({ render: render.status().engine }, 'LaTeX rendering is available');
  });

  const pruneTimer = setInterval(
    () => {
      sessionStore.pruneExpired().catch((err) => logger.error({ err }, 'Session prune failed'));
      playground.prune().catch((err) => logger.error({ err }, 'Playground quota prune failed'));
    },
    60 * 60 * 1000,
  );
  pruneTimer.unref();

  server.listen(config.port, config.host, () => {
    logger.info(`Poligon server listening on http://${config.host}:${config.port}`);
    if (!config.google) logger.info('Google login is not configured');
  });

  const shutdown = (signal: string) => {
    logger.info({ signal }, 'Shutting down');
    server.close();
    realtime
      .close()
      .catch((err: unknown) => logger.error({ err }, 'Realtime shutdown failed'))
      .then(() => render.idle())
      .finally(() => database.close().finally(() => process.exit(0)));
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
