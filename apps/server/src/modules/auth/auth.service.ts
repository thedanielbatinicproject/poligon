import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import type { Logger } from 'pino';
import type {
  AuthMethod,
  ChangePasswordRequest,
  CompleteRegistrationRequest,
  CurrentUser,
  RegisterRequest,
  ResetPasswordRequest,
} from '@poligon/shared';
import type { AppConfig } from '../../config/env.js';
import type { Database } from '../../db/client.js';
import { authTokens, localCredentials, users } from '../../db/schema.js';
import { HttpError, unauthorized } from '../../http/errors.js';
import type { Mailer } from '../../mail/mailer.js';
import {
  alreadyRegisteredEmail,
  inviteEmail,
  passwordResetEmail,
  verificationEmail,
} from './emails.js';
import { hashPassword, verifyPassword } from './passwords.js';
import type { PgSessionStore } from './session-store.js';
import { createToken, hashToken } from './tokens.js';

const HOUR_MS = 60 * 60 * 1000;
const VERIFICATION_TTL_MS = 48 * HOUR_MS;
const RESET_TTL_MS = 1 * HOUR_MS;
const INVITE_TTL_MS = 72 * HOUR_MS;

type UserRow = typeof users.$inferSelect;
type TokenPurpose = (typeof authTokens.$inferSelect)['purpose'];

const invalidCredentials = () =>
  new HttpError(401, 'Neispravan email ili lozinka', 'invalid_credentials');
const invalidToken = () =>
  new HttpError(400, 'Poveznica je neispravna ili je istekla', 'invalid_token');

export type AuthServiceDeps = {
  db: Database;
  mailer: Mailer;
  sessionStore: PgSessionStore;
  config: AppConfig;
  logger: Logger;
};

export class AuthService {
  constructor(private readonly deps: AuthServiceDeps) {}

  private get db() {
    return this.deps.db;
  }

  private link(path: string, token: string): string {
    return `${this.deps.config.publicUrl}${path}?token=${encodeURIComponent(token)}`;
  }

  async findUserByEmail(email: string): Promise<UserRow | undefined> {
    const rows = await this.db
      .select()
      .from(users)
      .where(sql`lower(${users.email}) = ${email.toLowerCase()}`)
      .limit(1);
    return rows[0];
  }

  private async issueToken(userId: number, purpose: TokenPurpose, ttlMs: number): Promise<string> {
    const { token, hash } = createToken();
    // Only the newest token of each purpose stays valid.
    await this.db
      .delete(authTokens)
      .where(and(eq(authTokens.userId, userId), eq(authTokens.purpose, purpose)));
    await this.db.insert(authTokens).values({
      userId,
      purpose,
      tokenHash: hash,
      expiresAt: new Date(Date.now() + ttlMs),
    });
    return token;
  }

  /** Marks a valid token as used and returns its user id; throws when invalid, used or expired. */
  private async consumeToken(token: string, purpose: TokenPurpose): Promise<number> {
    const rows = await this.db
      .update(authTokens)
      .set({ usedAt: new Date() })
      .where(
        and(
          eq(authTokens.tokenHash, hashToken(token)),
          eq(authTokens.purpose, purpose),
          isNull(authTokens.usedAt),
          gt(authTokens.expiresAt, new Date()),
        ),
      )
      .returning({ userId: authTokens.userId });
    const row = rows[0];
    if (!row) throw invalidToken();
    return row.userId;
  }

  /**
   * Start registering a local account. No password is taken here: it is set from the emailed
   * link, so nobody can pre-register someone else's address with a password they know.
   * The response is the same whether or not the email is taken (no account discovery); the
   * owner of an existing account gets an email with a password reset link instead.
   */
  async register(input: RegisterRequest): Promise<void> {
    if (!this.deps.config.localRegistrationEnabled) {
      throw new HttpError(403, 'Registracija nije omogućena', 'registration_disabled');
    }
    const existing = await this.findUserByEmail(input.email);
    if (existing) {
      const token = await this.issueToken(existing.id, 'password_reset', RESET_TTL_MS);
      await this.deps.mailer.send(
        alreadyRegisteredEmail(
          existing.email,
          existing.firstName,
          this.link('/reset-password', token),
        ),
      );
      return;
    }

    const [user] = await this.db
      .insert(users)
      .values({ email: input.email, firstName: input.firstName, lastName: input.lastName })
      .returning();
    if (!user) throw new Error('User insert returned no row');

    const token = await this.issueToken(user.id, 'email_verification', VERIFICATION_TTL_MS);
    await this.deps.mailer.send(
      verificationEmail(user.email, user.firstName, this.link('/complete-registration', token)),
    );
  }

  /** Verify the email from the registration link and set the account's first password. */
  async completeRegistration(input: CompleteRegistrationRequest): Promise<number> {
    const userId = await this.consumeToken(input.token, 'email_verification');
    await this.setPassword(userId, input.password);
    return userId;
  }

  /** Create or replace the password login and mark the email verified (the caller proved it). */
  private async setPassword(userId: number, password: string): Promise<void> {
    const passwordHash = await hashPassword(password);
    const now = new Date();
    await this.db
      .insert(localCredentials)
      .values({ userId, passwordHash, passwordChangedAt: now })
      .onConflictDoUpdate({
        target: localCredentials.userId,
        set: { passwordHash, passwordChangedAt: now },
      });
    await this.db
      .update(users)
      .set({ emailVerifiedAt: sql`coalesce(${users.emailVerifiedAt}, now())` })
      .where(eq(users.id, userId));
  }

  /** Email an admin-created account a link to set its password (also used to resend it). */
  async sendInvite(user: { id: number; email: string; firstName: string }): Promise<void> {
    const token = await this.issueToken(user.id, 'password_reset', INVITE_TTL_MS);
    await this.deps.mailer.send(
      inviteEmail(user.email, user.firstName, this.link('/reset-password', token)),
    );
  }

  /** Returns the user id on success. */
  async login(email: string, password: string): Promise<number> {
    const rows = await this.db
      .select({ user: users, passwordHash: localCredentials.passwordHash })
      .from(users)
      .leftJoin(localCredentials, eq(localCredentials.userId, users.id))
      .where(sql`lower(${users.email}) = ${email.toLowerCase()}`)
      .limit(1);
    const row = rows[0];
    const ok = await verifyPassword(password, row?.passwordHash);
    if (!row || !ok) throw invalidCredentials();
    if (row.user.disabledAt) throw new HttpError(403, 'Račun je onemogućen', 'account_disabled');
    if (!row.user.emailVerifiedAt) {
      throw new HttpError(403, 'Email adresa još nije potvrđena', 'email_not_verified');
    }
    await this.db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, row.user.id));
    return row.user.id;
  }

  /** Always succeeds from the caller's point of view (no account discovery). */
  async requestPasswordReset(email: string): Promise<void> {
    const user = await this.findUserByEmail(email);
    if (!user || user.disabledAt) return;
    const token = await this.issueToken(user.id, 'password_reset', RESET_TTL_MS);
    await this.deps.mailer.send(
      passwordResetEmail(user.email, user.firstName, this.link('/reset-password', token)),
    );
  }

  /**
   * Set a new password from an emailed token. Also works for Google-only accounts, which then gain
   * a password login. Proves ownership of the email, so it also marks the email as verified.
   * Every existing session of the user is ended.
   */
  async resetPassword(input: ResetPasswordRequest): Promise<number> {
    const userId = await this.consumeToken(input.token, 'password_reset');
    await this.setPassword(userId, input.password);
    await this.deps.sessionStore.destroyUserSessions(userId);
    return userId;
  }

  /** Change password while logged in; other sessions of the user are ended. */
  async changePassword(
    userId: number,
    currentSid: string,
    input: ChangePasswordRequest,
  ): Promise<void> {
    const rows = await this.db
      .select({ hash: localCredentials.passwordHash })
      .from(localCredentials)
      .where(eq(localCredentials.userId, userId));
    const hash = rows[0]?.hash;
    if (!hash) {
      throw new HttpError(400, 'Ovaj račun nema lozinku za prijavu', 'no_local_password');
    }
    if (!(await verifyPassword(input.currentPassword, hash))) {
      throw new HttpError(400, 'Trenutna lozinka nije ispravna', 'wrong_password');
    }
    await this.db
      .update(localCredentials)
      .set({ passwordHash: await hashPassword(input.newPassword), passwordChangedAt: new Date() })
      .where(eq(localCredentials.userId, userId));
    await this.deps.sessionStore.destroyUserSessions(userId, currentSid);
  }

  /** The logged-in user, or an error if the account no longer exists or is disabled. */
  async currentUser(userId: number, authMethod: AuthMethod): Promise<CurrentUser> {
    const rows = await this.db
      .select({ user: users, hasLocal: sql<boolean>`${localCredentials.userId} is not null` })
      .from(users)
      .leftJoin(localCredentials, eq(localCredentials.userId, users.id))
      .where(eq(users.id, userId))
      .limit(1);
    const row = rows[0];
    if (!row || row.user.disabledAt) throw unauthorized();
    const u = row.user;
    return {
      id: u.id,
      email: u.email,
      firstName: u.firstName,
      lastName: u.lastName,
      displayName: u.displayName ?? `${u.firstName} ${u.lastName}`,
      role: u.role,
      preferredLanguage: u.preferredLanguage,
      hasLocalPassword: row.hasLocal,
      avatarUrl: u.avatarUrl,
      authMethod,
    };
  }
}
