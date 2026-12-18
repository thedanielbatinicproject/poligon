import { and, asc, count, desc, eq, gte, ilike, inArray, lt, or, sql, type SQL } from 'drizzle-orm';
import {
  auditQuerySchema,
  type AuditPage,
  type AuditQuery,
  type CurrentUser,
} from '@poligon/shared';
import type { Database } from '../../db/client.js';
import { auditLog, users } from '../../db/schema.js';
import { canSeeEmails, publicUserColumns, toPublicUser } from '../users/public-user.js';

export const likeEscape = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

/** Entries that belong to one document: its own, and those of its tasks, files and versions. */
export function documentAuditScope(documentId: number): SQL {
  return or(
    and(eq(auditLog.entityType, 'document'), eq(auditLog.entityId, documentId)),
    sql`${auditLog.metadata}->>'documentId' = ${String(documentId)}`,
  )!;
}

/**
 * One page of the audit log, filtered and sorted, plus the actions that occur within `scope`
 * (for the action filter). Free text searches the action, the object, the details and the
 * user's name (and email, for viewers who may see emails).
 */
export async function auditPage(
  db: Database,
  viewer: CurrentUser,
  rawQuery: AuditQuery,
  scope?: SQL,
): Promise<AuditPage> {
  const query = auditQuerySchema.parse(rawQuery);
  const filters: SQL[] = scope ? [scope] : [];
  if (query.userId) filters.push(eq(auditLog.userId, query.userId));
  if (query.entityType) filters.push(eq(auditLog.entityType, query.entityType));
  if (query.entityId) filters.push(eq(auditLog.entityId, query.entityId));
  if (query.action) {
    filters.push(
      or(
        eq(auditLog.action, query.action),
        ilike(auditLog.action, `${likeEscape(query.action)}%`),
      )!,
    );
  }
  if (query.from) filters.push(gte(auditLog.createdAt, new Date(query.from)));
  if (query.to) filters.push(lt(auditLog.createdAt, new Date(query.to)));
  if (query.q) {
    const pattern = `%${likeEscape(query.q)}%`;
    const fields: SQL[] = [
      ilike(auditLog.action, pattern),
      ilike(auditLog.entityType, pattern),
      sql`${auditLog.metadata}::text ilike ${pattern}`,
      ilike(users.firstName, pattern),
      ilike(users.lastName, pattern),
      ilike(users.displayName, pattern),
      sql`(${users.firstName} || ' ' || ${users.lastName}) ilike ${pattern}`,
    ];
    if (canSeeEmails(viewer.role)) fields.push(ilike(users.email, pattern));
    const asNumber = Number(query.q.replace(/^#/, ''));
    if (Number.isInteger(asNumber) && asNumber > 0) fields.push(eq(auditLog.entityId, asNumber));
    filters.push(or(...fields)!);
  }
  const where = filters.length ? and(...filters) : undefined;
  const order =
    query.sort === 'oldest'
      ? [asc(auditLog.createdAt), asc(auditLog.id)]
      : [desc(auditLog.createdAt), desc(auditLog.id)];
  const [rows, totals, actions] = await Promise.all([
    db
      .select({ entry: auditLog, user: publicUserColumns })
      .from(auditLog)
      .leftJoin(users, eq(users.id, auditLog.userId))
      .where(where)
      .orderBy(...order)
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize),
    db
      .select({ total: count() })
      .from(auditLog)
      .leftJoin(users, eq(users.id, auditLog.userId))
      .where(where),
    db
      .selectDistinct({ action: auditLog.action })
      .from(auditLog)
      .where(scope)
      .orderBy(asc(auditLog.action)),
  ]);
  const mentioned = new Set<number>();
  for (const r of rows) {
    const m = r.entry.metadata as Record<string, unknown> | null;
    for (const key of ['userId', 'assignedTo']) {
      const v = m?.[key];
      if (typeof v === 'number' && Number.isInteger(v)) mentioned.add(v);
    }
  }
  const named = mentioned.size
    ? await db
        .select(publicUserColumns)
        .from(users)
        .where(inArray(users.id, [...mentioned]))
    : [];
  return {
    userNames: Object.fromEntries(
      named.map((u) => [String(u.id), toPublicUser(u, viewer.role).displayName]),
    ),
    items: rows.map((r) => ({
      id: r.entry.id,
      action: r.entry.action,
      entityType: r.entry.entityType,
      entityId: r.entry.entityId,
      metadata: (r.entry.metadata as Record<string, unknown> | null) ?? null,
      createdAt: r.entry.createdAt.toISOString(),
      user: r.user?.id ? toPublicUser(r.user, viewer.role) : null,
    })),
    total: totals[0]?.total ?? 0,
    page: query.page,
    pageSize: query.pageSize,
    actions: actions.map((a) => a.action),
  };
}
