import { and, eq, sql } from 'drizzle-orm';
import * as oidc from 'openid-client';
import type { GoogleConfig } from '../../config/env.js';
import type { Database } from '../../db/client.js';
import { oauthAccounts, users } from '../../db/schema.js';
import { HttpError } from '../../http/errors.js';

export type GoogleIdentity = {
  /** Google's stable account id (OIDC `sub`). */
  subject: string;
  email: string;
  emailVerified: boolean;
  firstName: string;
  lastName: string;
  displayName: string | null;
  avatarUrl: string | null;
};

/** Values kept in the session between the redirect to Google and the callback. */
export type PendingGoogleLogin = {
  state: string;
  nonce: string;
  codeVerifier: string;
  createdAt: number;
};

/** The OpenID Connect exchange with Google; replaced by a fake in tests. */
export interface GoogleOidcClient {
  authorizationUrl(params: { state: string; nonce: string; codeChallenge: string }): Promise<URL>;
  /** Exchange the callback URL's code and return the verified identity from the ID token. */
  exchange(callbackUrl: URL, pending: PendingGoogleLogin): Promise<GoogleIdentity>;
}

const GOOGLE_ISSUER = new URL('https://accounts.google.com');
export const PENDING_LOGIN_TTL_MS = 10 * 60 * 1000;

const loginFailed = () => new HttpError(401, 'Prijava putem Googlea nije uspjela', 'google_failed');

export function createGoogleOidcClient(config: GoogleConfig): GoogleOidcClient {
  // Discovery is done once, lazily, and retried if it failed.
  let discovered: Promise<oidc.Configuration> | null = null;
  const configuration = () => {
    discovered ??= oidc
      .discovery(GOOGLE_ISSUER, config.clientId, config.clientSecret)
      .catch((err) => {
        discovered = null;
        throw err;
      });
    return discovered;
  };

  return {
    async authorizationUrl({ state, nonce, codeChallenge }) {
      return oidc.buildAuthorizationUrl(await configuration(), {
        redirect_uri: config.redirectUri,
        scope: 'openid email profile',
        response_type: 'code',
        state,
        nonce,
        code_challenge: codeChallenge,
        code_challenge_method: 'S256',
        prompt: 'select_account',
      });
    },

    async exchange(callbackUrl, pending) {
      const tokens = await oidc.authorizationCodeGrant(await configuration(), callbackUrl, {
        pkceCodeVerifier: pending.codeVerifier,
        expectedState: pending.state,
        expectedNonce: pending.nonce,
        idTokenExpected: true,
      });
      const claims = tokens.claims();
      if (!claims || typeof claims.email !== 'string') throw loginFailed();
      const str = (value: unknown) =>
        typeof value === 'string' && value.trim() ? value.trim() : null;
      return {
        subject: claims.sub,
        email: claims.email.toLowerCase(),
        emailVerified: claims.email_verified === true,
        firstName: str(claims.given_name) ?? str(claims.name) ?? claims.email.split('@')[0]!,
        lastName: str(claims.family_name) ?? '',
        displayName: str(claims.name),
        avatarUrl: str(claims.picture),
      };
    },
  };
}

export class GoogleAuth {
  constructor(
    private readonly client: GoogleOidcClient,
    private readonly db: Database,
  ) {}

  /** Begin a login: returns the Google URL and the values to keep in the session. */
  async start(): Promise<{ url: URL; pending: PendingGoogleLogin }> {
    const pending: PendingGoogleLogin = {
      state: oidc.randomState(),
      nonce: oidc.randomNonce(),
      codeVerifier: oidc.randomPKCECodeVerifier(),
      createdAt: Date.now(),
    };
    const url = await this.client.authorizationUrl({
      state: pending.state,
      nonce: pending.nonce,
      codeChallenge: await oidc.calculatePKCECodeChallenge(pending.codeVerifier),
    });
    return { url, pending };
  }

  /** Finish a login from Google's redirect; returns the local user id. */
  async finish(callbackUrl: URL, pending: PendingGoogleLogin | undefined): Promise<number> {
    if (!pending || Date.now() - pending.createdAt > PENDING_LOGIN_TTL_MS) throw loginFailed();
    let identity: GoogleIdentity;
    try {
      identity = await this.client.exchange(callbackUrl, pending);
    } catch {
      throw loginFailed();
    }
    return this.upsertUser(identity);
  }

  /**
   * Find or create the local account for a Google identity:
   * 1. an account already linked to this Google id;
   * 2. otherwise an existing account with the same email, which gets linked — only when Google
   *    says the email is verified, since that is what proves ownership;
   * 3. otherwise a new account with the role 'user' (an admin assigns the academic role).
   */
  async upsertUser(identity: GoogleIdentity): Promise<number> {
    return this.db.transaction(async (tx) => {
      const linked = await tx
        .select({ userId: oauthAccounts.userId, disabledAt: users.disabledAt })
        .from(oauthAccounts)
        .innerJoin(users, eq(users.id, oauthAccounts.userId))
        .where(
          and(
            eq(oauthAccounts.provider, 'google'),
            eq(oauthAccounts.providerUserId, identity.subject),
          ),
        )
        .limit(1);

      let userId = linked[0]?.userId;
      if (linked[0]?.disabledAt)
        throw new HttpError(403, 'Račun je onemogućen', 'account_disabled');

      if (userId === undefined) {
        if (!identity.emailVerified) {
          throw new HttpError(
            403,
            'Google račun nema potvrđenu email adresu',
            'google_email_unverified',
          );
        }
        const byEmail = await tx
          .select({ id: users.id, disabledAt: users.disabledAt })
          .from(users)
          .where(sql`lower(${users.email}) = ${identity.email}`)
          .limit(1);
        if (byEmail[0]?.disabledAt)
          throw new HttpError(403, 'Račun je onemogućen', 'account_disabled');
        userId = byEmail[0]?.id;

        if (userId === undefined) {
          const [created] = await tx
            .insert(users)
            .values({
              email: identity.email,
              firstName: identity.firstName,
              lastName: identity.lastName,
              displayName: identity.displayName,
              avatarUrl: identity.avatarUrl,
              emailVerifiedAt: new Date(),
            })
            .returning({ id: users.id });
          if (!created) throw new Error('User insert returned no row');
          userId = created.id;
        }

        await tx.insert(oauthAccounts).values({
          provider: 'google',
          providerUserId: identity.subject,
          userId,
          email: identity.email,
        });
      } else {
        await tx
          .update(oauthAccounts)
          .set({ email: identity.email, lastUsedAt: new Date() })
          .where(
            and(
              eq(oauthAccounts.provider, 'google'),
              eq(oauthAccounts.providerUserId, identity.subject),
            ),
          );
      }

      await tx
        .update(users)
        .set({
          lastLoginAt: new Date(),
          avatarUrl: sql`coalesce(${identity.avatarUrl}, ${users.avatarUrl})`,
          emailVerifiedAt: sql`coalesce(${users.emailVerifiedAt}, now())`,
        })
        .where(eq(users.id, userId));
      return userId;
    });
  }
}
