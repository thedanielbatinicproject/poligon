import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const DEV_SESSION_SECRET = 'development-only-session-secret-change-me-0000';

const optionalString = z
  .string()
  .optional()
  .transform((value) => (value && value.trim() !== '' ? value : undefined));

const booleanString = (fallback: boolean) =>
  z
    .enum(['true', 'false', '1', '0'])
    .optional()
    .transform((value) => (value === undefined ? fallback : value === 'true' || value === '1'));

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    HOST: z.string().min(1).default('127.0.0.1'),
    PORT: z.coerce.number().int().min(1).max(65535).default(5000),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).default(1),
    WEB_DIST_DIR: z.string().default('../web/dist'),
    STORAGE_DIR: z.string().default('./storage'),
    MAX_UPLOAD_MB: z.coerce.number().min(1).max(200).default(10),

    PUBLIC_URL: z.url().default('http://localhost:5173'),
    DATABASE_URL: z
      .string()
      .min(1)
      .default('postgres://poligon:poligon_dev@127.0.0.1:5432/poligon_dev'),

    SESSION_SECRET: optionalString,
    SESSION_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(14),

    LOCAL_REGISTRATION_ENABLED: booleanString(true),

    MAIL_HOST: optionalString,
    MAIL_PORT: z.coerce.number().int().min(1).max(65535).default(587),
    MAIL_SECURE: booleanString(false),
    MAIL_USER: optionalString,
    MAIL_PASS: optionalString,
    MAIL_FROM: z.string().default('Poligon <no-reply@poligon.live>'),

    GOOGLE_CLIENT_ID: optionalString,
    GOOGLE_CLIENT_SECRET: optionalString,

    /**
     * How TeX is isolated. bwrap (recommended in production): unprivileged namespaces, no
     * network, read-only system, plus resource limits. docker: same idea, but the app user
     * must be allowed to use docker. prlimit: resource limits only. none: development.
     */
    RENDER_SANDBOX: z.enum(['bwrap', 'docker', 'prlimit', 'none']).default('prlimit'),
    /** Directory with the TeX binaries (e.g. <texlive>/bin/x86_64-linux); default: from PATH. */
    RENDER_TEX_BIN_DIR: optionalString,
    /** docker sandbox: image to run in and the TeX Live installation mounted read-only into it. */
    RENDER_DOCKER_IMAGE: z.string().default('debian:bookworm-slim'),
    RENDER_TEXLIVE_DIR: optionalString,
    RENDER_TIMEOUT_SECONDS: z.coerce.number().int().min(5).max(600).default(90),
    RENDER_MEMORY_MB: z.coerce.number().int().min(128).max(8192).default(1024),
    RENDER_CONCURRENCY: z.coerce.number().int().min(1).max(16).default(2),
    /** Playground compiles a day for visitors who are not signed in (per IP). */
    PLAYGROUND_DAILY_LIMIT: z.coerce.number().int().min(0).max(10_000).default(15),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV !== 'production') return;
    if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32) {
      ctx.addIssue({
        code: 'custom',
        path: ['SESSION_SECRET'],
        message: 'required in production and must be at least 32 characters',
      });
    }
    if (!env.PUBLIC_URL.startsWith('https://')) {
      ctx.addIssue({
        code: 'custom',
        path: ['PUBLIC_URL'],
        message: 'must use https in production',
      });
    }
    if (!env.MAIL_HOST) {
      ctx.addIssue({ code: 'custom', path: ['MAIL_HOST'], message: 'required in production' });
    }
  })
  .superRefine((env, ctx) => {
    if (env.RENDER_SANDBOX === 'docker' && !(env.RENDER_TEXLIVE_DIR && env.RENDER_TEX_BIN_DIR)) {
      ctx.addIssue({
        code: 'custom',
        path: ['RENDER_TEXLIVE_DIR'],
        message: 'the docker sandbox needs RENDER_TEXLIVE_DIR and RENDER_TEX_BIN_DIR',
      });
    }
  });

type Env = z.infer<typeof envSchema>;

export type GoogleConfig = {
  clientId: string;
  clientSecret: string;
  /** Must be registered as an authorized redirect URI in Google Cloud Console. */
  redirectUri: string;
};

export type MailConfig = {
  host: string;
  port: number;
  secure: boolean;
  user: string | undefined;
  pass: string | undefined;
};

export type AppConfig = {
  env: Env['NODE_ENV'];
  host: string;
  port: number;
  logLevel: Env['LOG_LEVEL'];
  trustProxyHops: number;
  webDistDir: string;
  storageDir: string;
  maxUploadBytes: number;
  publicUrl: string;
  /** Origin (scheme + host + port) the browser app is served from. */
  publicOrigin: string;
  databaseUrl: string;
  session: { secret: string; ttlDays: number; secureCookie: boolean };
  localRegistrationEnabled: boolean;
  mail: { from: string; smtp: MailConfig | null };
  /** null when Google login is not configured. */
  google: GoogleConfig | null;
  render: RenderConfig;
  playgroundDailyLimit: number;
  version: string;
  /** Commit of the running release (APP_REVISION, or the REVISION file a deploy writes). */
  revision: string | null;
};

export type RenderConfig = {
  sandbox: 'bwrap' | 'docker' | 'prlimit' | 'none';
  texBinDir: string | null;
  dockerImage: string;
  texliveDir: string | null;
  timeoutMs: number;
  memoryBytes: number;
  concurrency: number;
  /** Where luaotfload's font names database is built once and kept (null: never). */
  fontCacheDir: string | null;
};

export class ConfigError extends Error {
  override name = 'ConfigError';
}

/** Parse and validate environment variables. Throws ConfigError listing every invalid variable. */
export function loadConfig(source: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `  - ${issue.path.join('.')}: ${issue.message}`)
      .join('\n');
    throw new ConfigError(`Invalid environment configuration:\n${issues}`);
  }
  const env = parsed.data;
  const publicUrl = env.PUBLIC_URL.replace(/\/+$/, '');

  if (Boolean(env.GOOGLE_CLIENT_ID) !== Boolean(env.GOOGLE_CLIENT_SECRET)) {
    throw new ConfigError(
      'Invalid environment configuration:\n  - GOOGLE_*: set both GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET, or neither',
    );
  }

  return {
    env: env.NODE_ENV,
    host: env.HOST,
    port: env.PORT,
    logLevel: env.LOG_LEVEL,
    trustProxyHops: env.TRUST_PROXY_HOPS,
    webDistDir: path.resolve(process.cwd(), env.WEB_DIST_DIR),
    storageDir: path.resolve(process.cwd(), env.STORAGE_DIR),
    maxUploadBytes: Math.round(env.MAX_UPLOAD_MB * 1024 * 1024),
    publicUrl,
    publicOrigin: new URL(publicUrl).origin,
    databaseUrl: env.DATABASE_URL,
    session: {
      secret: env.SESSION_SECRET ?? DEV_SESSION_SECRET,
      ttlDays: env.SESSION_TTL_DAYS,
      secureCookie: publicUrl.startsWith('https://'),
    },
    localRegistrationEnabled: env.LOCAL_REGISTRATION_ENABLED,
    mail: {
      from: env.MAIL_FROM,
      smtp: env.MAIL_HOST
        ? {
            host: env.MAIL_HOST,
            port: env.MAIL_PORT,
            secure: env.MAIL_SECURE,
            user: env.MAIL_USER,
            pass: env.MAIL_PASS,
          }
        : null,
    },
    google:
      env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
        ? {
            clientId: env.GOOGLE_CLIENT_ID,
            clientSecret: env.GOOGLE_CLIENT_SECRET,
            redirectUri: `${publicUrl}/api/auth/google/callback`,
          }
        : null,
    render: {
      sandbox: env.RENDER_SANDBOX,
      texBinDir: env.RENDER_TEX_BIN_DIR ?? null,
      dockerImage: env.RENDER_DOCKER_IMAGE,
      texliveDir: env.RENDER_TEXLIVE_DIR ?? null,
      timeoutMs: env.RENDER_TIMEOUT_SECONDS * 1000,
      memoryBytes: env.RENDER_MEMORY_MB * 1024 * 1024,
      concurrency: env.RENDER_CONCURRENCY,
      fontCacheDir: path.join(path.resolve(process.cwd(), env.STORAGE_DIR), 'cache', 'luaotfload'),
    },
    playgroundDailyLimit: env.PLAYGROUND_DAILY_LIMIT,
    version: source.npm_package_version ?? '3.0.0-dev',
    revision: source.APP_REVISION?.trim() || readRevisionFile(),
  };
}

/** deploy.sh writes REVISION at the repository root of each release. */
function readRevisionFile(): string | null {
  // src/config and dist/config are both three levels below the repository root.
  const file = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../REVISION');
  try {
    return fs.readFileSync(file, 'utf8').trim() || null;
  } catch {
    return null;
  }
}
