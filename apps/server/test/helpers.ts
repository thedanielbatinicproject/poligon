import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pino } from 'pino';
import request from 'supertest';
import { afterAll, beforeEach } from 'vitest';
import { createApp } from '../src/app.js';
import { loadConfig, type AppConfig } from '../src/config/env.js';
import { createDatabase } from '../src/db/client.js';
import { MemoryMailer } from '../src/mail/mailer.js';
import type { GoogleOidcClient } from '../src/modules/auth/google.js';
import { TEST_DATABASE_URL } from './test-db.js';

export const ORIGIN = 'http://localhost:5173';

/**
 * A fresh app per test file against the shared test database. Tables are emptied before each
 * test. Call at the top level of a test file.
 */
export function setupTestApp(
  env: Record<string, string> = {},
  extra: { googleClient?: GoogleOidcClient } = {},
) {
  const distDir = fs.mkdtempSync(path.join(os.tmpdir(), 'poligon-web-'));
  fs.writeFileSync(path.join(distDir, 'index.html'), '<!doctype html><title>Poligon</title>');

  const config: AppConfig = loadConfig({
    NODE_ENV: 'test',
    WEB_DIST_DIR: distDir,
    DATABASE_URL: TEST_DATABASE_URL,
    PUBLIC_URL: ORIGIN,
    ...env,
  });
  const database = createDatabase(TEST_DATABASE_URL);
  const mailer = new MemoryMailer();
  const ctx = createApp({
    config,
    logger: pino({ level: 'silent' }),
    db: database.db,
    mailer,
    rateLimits: false,
    ...extra,
  });

  beforeEach(async () => {
    mailer.sent.length = 0;
    await database.pool.query(`
      do $$ declare t text; begin
        select string_agg(format('%I', tablename), ', ') into t from pg_tables where schemaname = 'public';
        if t is not null then execute 'truncate ' || t || ' restart identity cascade'; end if;
      end $$;`);
  });

  afterAll(async () => {
    await database.close();
    fs.rmSync(distDir, { recursive: true, force: true });
  });

  return {
    ...ctx,
    config,
    db: database.db,
    pool: database.pool,
    mailer,
    /** A cookie-keeping client that sends the app's Origin, like a browser would. */
    agent: () => {
      const agent = request.agent(ctx.app);
      agent.set('Origin', ORIGIN);
      return agent;
    },
  };
}

/** Pull the token out of the last link the app emailed. */
export function tokenFromMail(text: string | undefined): string {
  const match = text?.match(/token=([A-Za-z0-9_-]+)/);
  if (!match?.[1]) throw new Error(`No token link in email:\n${text}`);
  return match[1];
}
