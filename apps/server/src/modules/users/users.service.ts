import {
  and,
  asc,
  count,
  desc,
  eq,
  ilike,
  inArray,
  isNotNull,
  isNull,
  ne,
  notInArray,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import type {
  AdminCreateUserRequest,
  AdminUpdateUserRequest,
  AdminUser,
  AdminUserListQuery,
  CurrentUser,
  Page,
  PublicUser,
  UpdateProfileRequest,
  UserDirectoryQuery,
  UserRole,
  UserSession,
} from '@poligon/shared';
import { adminCreateUserRequestSchema } from '@poligon/shared';
import type { Database } from '../../db/client.js';
import { isReferenceViolation, isUniqueViolation } from '../../db/errors.js';
import { localCredentials, oauthAccounts, sessions, users } from '../../db/schema.js';
import { HttpError, badRequest, notFound } from '../../http/errors.js';
import type { AuditService } from '../audit/audit.service.js';
import type { AuthService } from '../auth/auth.service.js';
import type { PgSessionStore } from '../auth/session-store.js';
import { canSeeEmails, publicUserColumns, toPublicUser } from './public-user.js';

const emailTaken = () =>
  new HttpError(409, 'Korisnik s tom email adresom već postoji', 'email_taken');

/** A stable, non-secret identifier for a session (the sid itself would let an admin hijack it). */
export const sessionHandle = sql<string>`substr(encode(sha256(convert_to(${sessions.sid}, 'UTF8')), 'hex'), 1, 24)`;

/** Escape LIKE wildcards in user input. */
const GOOGLE_EXISTS = sql<boolean>`exists (select 1 from ${oauthAccounts} where ${oauthAccounts.userId} = ${users.id} and ${oauthAccounts.provider} = 'google')`;
const DOCUMENT_COUNT = sql<number>`(select count(*) from document_members m where m.user_id = ${users.id})::int`;

function likePattern(q: string): string {
  return `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

export type UsersServiceDeps = {
  db: Database;
  auth: AuthService;
  audit: AuditService;
  sessionStore: PgSessionStore;
};

export class UsersService {
  constructor(private readonly deps: UsersServiceDeps) {}

  private get db() {
    return this.deps.db;
  }

  /* ------------------------------------------------------- any logged-in user */

  /** Search active users, e.g. to add a document member or start a chat. */
  async directory(viewer: CurrentUser, query: UserDirectoryQuery): Promise<PublicUser[]> {
    const filters: SQL[] = [isNull(users.disabledAt)];
    if (query.role) filters.push(eq(users.role, query.role));
    if (query.q) {
      const p = likePattern(query.q);
      const fields: SQL[] = [
        ilike(users.firstName, p),
        ilike(users.lastName, p),
        ilike(users.displayName, p),
        ilike(sql`${users.firstName} || ' ' || ${users.lastName}`, p),
      ];
      // Searching by email would reveal addresses to users who may not see them.
      if (canSeeEmails(viewer.role)) fields.push(ilike(users.email, p));
      filters.push(or(...fields)!);
    }
    const rows = await this.db
      .select(publicUserColumns)
      .from(users)
      .where(and(...filters))
      .orderBy(asc(users.lastName), asc(users.firstName))
      .limit(query.limit);
    return rows.map((r) => toPublicUser(r, viewer.role));
  }

  /** Any user's public profile; never an error for "you may not see this" (issue #5). */
  async getPublic(viewer: CurrentUser, id: number): Promise<PublicUser> {
    const [row] = await this.db.select(publicUserColumns).from(users).where(eq(users.id, id));
    if (!row) throw notFound('Korisnik nije pronađen');
    return toPublicUser(row, viewer.role);
  }

  async updateProfile(userId: number, input: UpdateProfileRequest): Promise<void> {
    if (Object.keys(input).length === 0) return;
    await this.db.update(users).set(input).where(eq(users.id, userId));
  }

  /* ---------------------------------------------------------------- admin */

  private adminSelect() {
    return this.db
      .select({
        user: users,
        hasLocalPassword: sql<boolean>`${localCredentials.userId} is not null`,
        hasGoogle: GOOGLE_EXISTS,
        documentCount: DOCUMENT_COUNT,
        activeSessions: sql<number>`(select count(*) from sessions s where s.user_id = ${users.id} and s.expires_at > now())::int`,
      })
      .from(users)
      .leftJoin(localCredentials, eq(localCredentials.userId, users.id));
  }

  private toAdminUser(row: {
    user: typeof users.$inferSelect;
    hasLocalPassword: boolean;
    hasGoogle: boolean;
    documentCount: number;
    activeSessions: number;
  }): AdminUser {
    const u = row.user;
    return {
      id: u.id,
      email: u.email,
      firstName: u.firstName,
      lastName: u.lastName,
      displayName: u.displayName,
      role: u.role,
      preferredLanguage: u.preferredLanguage,
      emailVerified: u.emailVerifiedAt !== null,
      disabled: u.disabledAt !== null,
      hasLocalPassword: row.hasLocalPassword,
      hasGoogle: row.hasGoogle,
      createdAt: u.createdAt.toISOString(),
      lastLoginAt: u.lastLoginAt?.toISOString() ?? null,
      documentCount: row.documentCount,
      activeSessions: row.activeSessions,
    };
  }

  async adminGet(id: number): Promise<AdminUser> {
    const [row] = await this.adminSelect().where(eq(users.id, id));
    if (!row) throw notFound('Korisnik nije pronađen');
    return this.toAdminUser(row);
  }

  async adminList(query: AdminUserListQuery): Promise<Page<AdminUser>> {
    const filters: SQL[] = [];
    if (query.role) filters.push(eq(users.role, query.role));
    if (query.disabled === 'true') filters.push(isNotNull(users.disabledAt));
    if (query.disabled === 'false') filters.push(isNull(users.disabledAt));
    if (query.verified === 'true') filters.push(isNotNull(users.emailVerifiedAt));
    if (query.verified === 'false') filters.push(isNull(users.emailVerifiedAt));
    if (query.language) filters.push(eq(users.preferredLanguage, query.language));
    if (query.login === 'password') filters.push(isNotNull(localCredentials.userId));
    if (query.login === 'google') filters.push(GOOGLE_EXISTS);
    if (query.login === 'none') {
      filters.push(and(isNull(localCredentials.userId), sql`not ${GOOGLE_EXISTS}`)!);
    }
    if (query.activity === 'never') filters.push(isNull(users.lastLoginAt));
    if (query.activity === 'active') {
      filters.push(sql`${users.lastLoginAt} > now() - interval '30 days'`);
    }
    if (query.activity === 'inactive') {
      filters.push(sql`${users.lastLoginAt} <= now() - interval '30 days'`);
    }
    if (query.q) {
      const p = likePattern(query.q);
      filters.push(
        or(
          ilike(users.email, p),
          ilike(users.firstName, p),
          ilike(users.lastName, p),
          ilike(sql`${users.firstName} || ' ' || ${users.lastName}`, p),
        )!,
      );
    }
    const where = filters.length ? and(...filters) : undefined;
    const order = {
      newest: [desc(users.createdAt), desc(users.id)],
      oldest: [asc(users.createdAt), asc(users.id)],
      name: [asc(users.lastName), asc(users.firstName), asc(users.id)],
      email: [asc(users.email)],
      lastLogin: [sql`${users.lastLoginAt} desc nulls last`, desc(users.id)],
      documents: [desc(DOCUMENT_COUNT), desc(users.id)],
    }[query.sort ?? 'newest'];
    const [rows, totals] = await Promise.all([
      this.adminSelect()
        .where(where)
        .orderBy(...order)
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize),
      this.db
        .select({ total: count() })
        .from(users)
        .leftJoin(localCredentials, eq(localCredentials.userId, users.id))
        .where(where),
    ]);
    return {
      items: rows.map((r) => this.toAdminUser(r)),
      total: totals[0]?.total ?? 0,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async adminCreate(actorId: number, input: AdminCreateUserRequest): Promise<AdminUser> {
    const data = adminCreateUserRequestSchema.parse(input);
    let created;
    try {
      [created] = await this.db
        .insert(users)
        .values({
          email: data.email,
          firstName: data.firstName,
          lastName: data.lastName,
          role: data.role,
        })
        .returning();
    } catch (err) {
      if (isUniqueViolation(err)) throw emailTaken();
      throw err;
    }
    if (!created) throw new Error('User insert returned no row');
    if (data.sendInvite) await this.deps.auth.sendInvite(created);
    await this.deps.audit.record({
      userId: actorId,
      action: 'user.create',
      entityType: 'user',
      entityId: created.id,
      metadata: { role: data.role },
    });
    return this.adminGet(created.id);
  }

  /** Refuse changes that would leave the system without an active admin. */
  private async assertAdminsRemain(removingIds: number[]): Promise<void> {
    const [row] = await this.db
      .select({ n: count() })
      .from(users)
      .where(
        and(eq(users.role, 'admin'), isNull(users.disabledAt), notInArray(users.id, removingIds)),
      );
    if ((row?.n ?? 0) === 0) {
      throw new HttpError(409, 'Mora ostati barem jedan aktivni administrator', 'last_admin');
    }
  }

  async adminUpdate(
    actorId: number,
    id: number,
    input: AdminUpdateUserRequest,
  ): Promise<AdminUser> {
    const [target] = await this.db.select().from(users).where(eq(users.id, id));
    if (!target) throw notFound('Korisnik nije pronađen');

    const losesAdmin =
      target.role === 'admin' &&
      ((input.role !== undefined && input.role !== 'admin') || input.disabled === true);
    if (id === actorId && (losesAdmin || input.disabled === true)) {
      throw badRequest(
        'Ne možete sami sebi oduzeti administratorska prava ni onemogućiti račun',
        'self_lockout',
      );
    }
    if (losesAdmin) await this.assertAdminsRemain([id]);

    const { disabled, ...fields } = input;
    const values: Partial<typeof users.$inferInsert> = { ...fields };
    if (disabled !== undefined)
      values.disabledAt = disabled ? (target.disabledAt ?? new Date()) : null;
    if (input.email !== undefined && input.email !== target.email.toLowerCase()) {
      // An admin-entered address has not been proven by the user.
      values.emailVerifiedAt = null;
    }

    if (Object.keys(values).length > 0) {
      try {
        await this.db.update(users).set(values).where(eq(users.id, id));
      } catch (err) {
        if (isUniqueViolation(err)) throw emailTaken();
        throw err;
      }
    }
    if (disabled === true) await this.deps.sessionStore.destroyUserSessions(id);

    await this.deps.audit.record({
      userId: actorId,
      action: 'user.update',
      entityType: 'user',
      entityId: id,
      metadata: { fields: Object.keys(input) },
    });
    return this.adminGet(id);
  }

  async adminBulkRole(actorId: number, userIds: number[], role: UserRole): Promise<number> {
    const ids = [...new Set(userIds)];
    if (ids.includes(actorId) && role !== 'admin') {
      throw badRequest('Ne možete sami sebi promijeniti ulogu', 'self_lockout');
    }
    if (role !== 'admin') await this.assertAdminsRemain(ids);
    const updated = await this.db
      .update(users)
      .set({ role })
      .where(and(inArray(users.id, ids), ne(users.role, role)))
      .returning({ id: users.id });
    await this.deps.audit.record({
      userId: actorId,
      action: 'user.bulk_role',
      entityType: 'user',
      entityId: null,
      metadata: { role, userIds: updated.map((u) => u.id) },
    });
    return updated.length;
  }

  /**
   * Permanently delete a user. Accounts that authored documents, versions or tasks cannot be
   * deleted (that history must stay attributable); disable them instead.
   */
  async adminDelete(actorId: number, id: number): Promise<void> {
    if (id === actorId) throw badRequest('Ne možete obrisati vlastiti račun', 'self_lockout');
    const [target] = await this.db.select({ role: users.role }).from(users).where(eq(users.id, id));
    if (!target) throw notFound('Korisnik nije pronađen');
    if (target.role === 'admin') await this.assertAdminsRemain([id]);
    try {
      await this.db.delete(users).where(eq(users.id, id));
    } catch (err) {
      if (isReferenceViolation(err)) {
        throw new HttpError(
          409,
          'Korisnik je autor dokumenata ili zadataka; umjesto brisanja onemogućite račun',
          'user_has_content',
        );
      }
      throw err;
    }
    await this.deps.audit.record({
      userId: actorId,
      action: 'user.delete',
      entityType: 'user',
      entityId: id,
    });
  }

  async adminSendPasswordLink(id: number): Promise<void> {
    const [user] = await this.db.select().from(users).where(eq(users.id, id));
    if (!user) throw notFound('Korisnik nije pronađen');
    if (user.disabledAt) throw badRequest('Račun je onemogućen', 'account_disabled');
    await this.deps.auth.sendInvite(user);
  }

  /* -------------------------------------------------------------- sessions */

  async listSessions(userId: number, currentSid?: string): Promise<UserSession[]> {
    const rows = await this.db
      .select({
        id: sessionHandle,
        sid: sessions.sid,
        ipAddress: sessions.ipAddress,
        userAgent: sessions.userAgent,
        createdAt: sessions.createdAt,
        lastSeenAt: sessions.lastSeenAt,
        expiresAt: sessions.expiresAt,
      })
      .from(sessions)
      .where(and(eq(sessions.userId, userId), sql`${sessions.expiresAt} > now()`))
      .orderBy(desc(sessions.lastSeenAt));
    return rows.map(({ sid, ...r }) => ({
      ...r,
      createdAt: r.createdAt.toISOString(),
      lastSeenAt: r.lastSeenAt.toISOString(),
      expiresAt: r.expiresAt.toISOString(),
      current: sid === currentSid,
    }));
  }

  /** End one session of a user, identified by its handle from listSessions. */
  async revokeSession(userId: number, handle: string): Promise<void> {
    const deleted = await this.db
      .delete(sessions)
      .where(and(eq(sessions.userId, userId), sql`${sessionHandle} = ${handle}`))
      .returning({ sid: sessions.sid });
    if (deleted.length === 0) throw notFound('Sesija nije pronađena');
  }

  async revokeAllSessions(userId: number, exceptSid?: string): Promise<void> {
    await this.deps.sessionStore.destroyUserSessions(userId, exceptSid);
  }
}
