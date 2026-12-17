import path from 'node:path';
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

    SAML_ENTRY_POINT: optionalString,
    SAML_ISSUER: optionalString,
    SAML_IDP_CERT: optionalString,
    SAML_SP_PRIVATE_KEY: optionalString,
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
  });

type Env = z.infer<typeof envSchema>;

export type SamlConfig = {
  entryPoint: string;
  issuer: string;
  idpCert: string;
  callbackUrl: string;
  privateKey: string | undefined;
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
  publicUrl: string;
  /** Origin (scheme + host + port) the browser app is served from. */
  publicOrigin: string;
  databaseUrl: string;
  session: { secret: string; ttlDays: number; secureCookie: boolean };
  localRegistrationEnabled: boolean;
  mail: { from: string; smtp: MailConfig | null };
  /** null when SAML (AAI@EduHr) is not configured. */
  saml: SamlConfig | null;
  version: string;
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

  const samlValues = [env.SAML_ENTRY_POINT, env.SAML_ISSUER, env.SAML_IDP_CERT];
  if (samlValues.some(Boolean) && !samlValues.every(Boolean)) {
    throw new ConfigError(
      'Invalid environment configuration:\n  - SAML_*: set all of SAML_ENTRY_POINT, SAML_ISSUER and SAML_IDP_CERT, or none',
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
    saml:
      env.SAML_ENTRY_POINT && env.SAML_ISSUER && env.SAML_IDP_CERT
        ? {
            entryPoint: env.SAML_ENTRY_POINT,
            issuer: env.SAML_ISSUER,
            idpCert: env.SAML_IDP_CERT,
            callbackUrl: `${publicUrl}/api/auth/saml/callback`,
            privateKey: env.SAML_SP_PRIVATE_KEY,
          }
        : null,
    version: source.npm_package_version ?? '3.0.0-dev',
  };
}
