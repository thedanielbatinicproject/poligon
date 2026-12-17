import bcrypt from 'bcrypt';
import type { UserRole } from '@poligon/shared';
import { documentTypes, localCredentials, users } from '../src/db/schema.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pino } from 'pino';
import request from 'supertest';
import { afterAll, beforeEach } from 'vitest';
import { createApp } from '../src/app.js';
import type { TexRunner } from '../src/render/tex-runner.js';
import { loadConfig, type AppConfig } from '../src/config/env.js';
import { createDatabase } from '../src/db/client.js';
import { MemoryMailer } from '../src/mail/mailer.js';
import { FileStorage } from '../src/storage/storage.js';
import type { GoogleOidcClient } from '../src/modules/auth/google.js';
import { TEST_DATABASE_URL } from './test-db.js';

export const ORIGIN = 'http://localhost:5173';

/**
 * A fresh app per test file against the shared test database. Tables are emptied before each
 * test. Call at the top level of a test file.
 */
export function setupTestApp(
  env: Record<string, string> = {},
  extra: { googleClient?: GoogleOidcClient; texRunner?: TexRunner } = {},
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
  const storageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'poligon-storage-'));
  const storage = new FileStorage(storageDir);
  const logger = pino({ level: 'silent' });
  const ctx = createApp({
    config,
    logger,
    db: database.db,
    mailer,
    storage,
    rateLimits: false,
    ...extra,
  });

  beforeEach(async () => {
    mailer.sent.length = 0;
    for (const entry of fs.readdirSync(storageDir)) {
      fs.rmSync(path.join(storageDir, entry), { recursive: true, force: true });
    }
    await database.pool.query(`
      do $$ declare t text; begin
        select string_agg(format('%I', tablename), ', ') into t from pg_tables where schemaname = 'public';
        if t is not null then execute 'truncate ' || t || ' restart identity cascade'; end if;
      end $$;`);
  });

  afterAll(async () => {
    await database.close();
    fs.rmSync(distDir, { recursive: true, force: true });
    fs.rmSync(storageDir, { recursive: true, force: true });
  });

  return {
    ...ctx,
    config,
    logger,
    db: database.db,
    pool: database.pool,
    mailer,
    storage,
    storageDir,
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

/* ------------------------------------------------------------- fixtures */

export const TEST_PASSWORD = 'test password 123';
// Low bcrypt cost keeps tests fast; verification works with any cost.
const TEST_HASH = bcrypt.hashSync(TEST_PASSWORD, 4);

type TestContext = ReturnType<typeof setupTestApp>;
let userCounter = 0;

/** Create a verified user with a password and return them with a logged-in agent. */
export async function createUser(
  t: TestContext,
  role: UserRole = 'student',
  overrides: Partial<typeof users.$inferInsert> = {},
) {
  userCounter += 1;
  const [user] = await t.db
    .insert(users)
    .values({
      email: `user${userCounter}@test.hr`,
      firstName: `Ime${userCounter}`,
      lastName: `Prezime${userCounter}`,
      role,
      emailVerifiedAt: new Date(),
      ...overrides,
    })
    .returning();
  await t.db.insert(localCredentials).values({ userId: user!.id, passwordHash: TEST_HASH });
  const agent = t.agent();
  const login = await agent
    .post('/api/auth/login')
    .send({ email: user!.email, password: TEST_PASSWORD })
    .expect(200);
  const setCookie = login.headers['set-cookie'] as unknown as string[];
  /** "poligon.sid=…" for clients that are not supertest (WebSocket, Socket.IO). */
  const cookie = setCookie[0]!.split(';')[0]!;
  return { user: user!, agent, cookie };
}

export async function createDocumentType(t: TestContext, name = 'Završni rad') {
  const [type] = await t.db.insert(documentTypes).values({ name }).returning();
  return type!;
}
