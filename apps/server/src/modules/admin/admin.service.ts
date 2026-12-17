import type { Dirent } from 'node:fs';
import fs from 'node:fs/promises';
import { and, count, desc, eq, gt, like, or, sql, type SQL } from 'drizzle-orm';
import {
  adminAuditQuerySchema,
  documentStatusSchema,
  userRoleSchema,
  type AdminAuditQuery,
  type AdminSession,
  type AdminStats,
  type AuditEntry,
  type CurrentUser,
  type Page,
  type RenderStatus,
  type SystemStatus,
} from '@poligon/shared';
import type { Database } from '../../db/client.js';
import {
  auditLog,
  documents,
  documentVersions,
  files,
  messages,
  sessions,
  tasks,
  users,
} from '../../db/schema.js';
import { notFound } from '../../http/errors.js';
import type { AuditService } from '../audit/audit.service.js';
import { publicUserColumns, toPublicUser } from '../users/public-user.js';
import { sessionHandle } from '../users/users.service.js';

export type AdminDeps = {
  db: Database;
  audit: AuditService;
  storageDir: string;
  version: string;
  /** Filled in by the render service (phase 5). */
  renderStatus?: () => RenderStatus | null;
};

const likeEscape = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

export class AdminService {
  constructor(private readonly deps: AdminDeps) {}

  private get db() {
    return this.deps.db;
  }

  async stats(): Promise<AdminStats> {
    const db = this.db;
    const now = new Date();
    const [roles, userTotals, statuses, taskRows, msg, sess, fileRows, versionPdfs] =
      await Promise.all([
        db.select({ role: users.role, n: count() }).from(users).groupBy(users.role),
        db
          .select({
            total: count(),
            disabled: sql<number>`count(*) filter (where ${users.disabledAt} is not null)::int`,
            active: sql<number>`count(*) filter (where ${users.lastLoginAt} > now() - interval '30 days')::int`,
          })
          .from(users),
        db
          .select({ status: documents.status, n: count() })
          .from(documents)
          .groupBy(documents.status),
        db
          .select({
            open: sql<number>`count(*) filter (where ${tasks.status} = 'open')::int`,
            closed: sql<number>`count(*) filter (where ${tasks.status} = 'closed')::int`,
            overdue: sql<number>`count(*) filter (where ${tasks.status} = 'open' and ${tasks.dueAt} < ${now})::int`,
          })
          .from(tasks),
        db
          .select({ n: count() })
          .from(messages)
          .where(sql`${messages.sentAt} > now() - interval '7 days'`),
        db
          .select({ n: count() })
          .from(sessions)
          .where(and(gt(sessions.expiresAt, now), sql`${sessions.userId} is not null`)),
        db
          .select({ n: count(), bytes: sql<string>`coalesce(sum(${files.sizeBytes}), 0)::text` })
          .from(files),
        db
          .select({ n: count() })
          .from(documentVersions)
          .where(sql`${documentVersions.pdfStorageKey} is not null`),
      ]);

    const byRole = Object.fromEntries(userRoleSchema.options.map((r) => [r, 0])) as Record<
      (typeof userRoleSchema.options)[number],
      number
    >;
    for (const r of roles) byRole[r.role] = r.n;
    const byStatus = Object.fromEntries(documentStatusSchema.options.map((s) => [s, 0])) as Record<
      (typeof documentStatusSchema.options)[number],
      number
    >;
    for (const s of statuses) byStatus[s.status] = s.n;

    return {
      users: {
        total: userTotals[0]?.total ?? 0,
        disabled: userTotals[0]?.disabled ?? 0,
        byRole,
        activeLast30Days: userTotals[0]?.active ?? 0,
      },
      documents: { total: statuses.reduce((a, s) => a + s.n, 0), byStatus },
      tasks: {
        open: taskRows[0]?.open ?? 0,
        closed: taskRows[0]?.closed ?? 0,
        overdue: taskRows[0]?.overdue ?? 0,
      },
      messagesLast7Days: msg[0]?.n ?? 0,
      activeSessions: sess[0]?.n ?? 0,
      files: {
        count: (fileRows[0]?.n ?? 0) + (versionPdfs[0]?.n ?? 0),
        bytes: Number(fileRows[0]?.bytes ?? 0),
      },
    };
  }

  private async directorySize(dir: string): Promise<number> {
    let total = 0;
    let entries: Dirent[];
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return 0;
    }
    for (const entry of entries) {
      const full = `${dir}/${entry.name}`;
      if (entry.isDirectory()) total += await this.directorySize(full);
      else if (entry.isFile()) total += (await fs.stat(full)).size;
    }
    return total;
  }

  async system(): Promise<SystemStatus> {
    const [dbInfo, usedBytes, disk] = await Promise.all([
      this.db.execute<{ size: string; version: string }>(
        sql`select pg_database_size(current_database())::text as size, current_setting('server_version') as version`,
      ),
      this.directorySize(this.deps.storageDir),
      fs.statfs(this.deps.storageDir),
    ]);
    return {
      version: this.deps.version,
      nodeVersion: process.version,
      uptimeSeconds: Math.round(process.uptime()),
      memoryRssBytes: process.memoryUsage().rss,
      database: {
        sizeBytes: Number(dbInfo.rows[0]?.size ?? 0),
        serverVersion: dbInfo.rows[0]?.version ?? 'unknown',
      },
      storage: {
        usedBytes,
        diskTotalBytes: disk.blocks * disk.bsize,
        diskFreeBytes: disk.bavail * disk.bsize,
      },
      render: this.deps.renderStatus?.() ?? null,
    };
  }

  async audit(viewer: CurrentUser, rawQuery: AdminAuditQuery): Promise<Page<AuditEntry>> {
    const query = adminAuditQuerySchema.parse(rawQuery);
    const filters: SQL[] = [];
    if (query.userId) filters.push(eq(auditLog.userId, query.userId));
    if (query.entityType) filters.push(eq(auditLog.entityType, query.entityType));
    if (query.entityId) filters.push(eq(auditLog.entityId, query.entityId));
    if (query.action) {
      filters.push(
        or(
          eq(auditLog.action, query.action),
          like(auditLog.action, `${likeEscape(query.action)}%`),
        )!,
      );
    }
    const where = filters.length ? and(...filters) : undefined;
    const [rows, totals] = await Promise.all([
      this.db
        .select({ entry: auditLog, user: publicUserColumns })
        .from(auditLog)
        .leftJoin(users, eq(users.id, auditLog.userId))
        .where(where)
        .orderBy(desc(auditLog.id))
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize),
      this.db.select({ total: count() }).from(auditLog).where(where),
    ]);
    return {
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
    };
  }

  /** Every signed-in session that has not expired, most recently used first. */
  async sessions(viewer: CurrentUser, currentSid: string | undefined): Promise<AdminSession[]> {
    const rows = await this.db
      .select({
        id: sessionHandle,
        sid: sessions.sid,
        user: publicUserColumns,
        ipAddress: sessions.ipAddress,
        userAgent: sessions.userAgent,
        createdAt: sessions.createdAt,
        lastSeenAt: sessions.lastSeenAt,
        expiresAt: sessions.expiresAt,
      })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .where(gt(sessions.expiresAt, new Date()))
      .orderBy(desc(sessions.lastSeenAt))
      .limit(1000);
    return rows.map(({ sid, user, ...r }) => ({
      ...r,
      user: toPublicUser(user, viewer.role),
      createdAt: r.createdAt.toISOString(),
      lastSeenAt: r.lastSeenAt.toISOString(),
      expiresAt: r.expiresAt.toISOString(),
      current: sid === currentSid,
    }));
  }

  async revokeSession(viewer: CurrentUser, handle: string): Promise<void> {
    if (!/^[0-9a-f]{24}$/.test(handle)) throw notFound('Sesija nije pronađena');
    const deleted = await this.db
      .delete(sessions)
      .where(sql`${sessionHandle} = ${handle}`)
      .returning({ userId: sessions.userId });
    if (deleted.length === 0) throw notFound('Sesija nije pronađena');
    await this.deps.audit.record({
      userId: viewer.id,
      action: 'admin.session_revoke',
      entityType: 'user',
      entityId: deleted[0]!.userId,
    });
  }
}
