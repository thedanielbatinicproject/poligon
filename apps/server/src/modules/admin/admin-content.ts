import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  isNotNull,
  isNull,
  lt,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import {
  adminDocumentQuerySchema,
  adminFileQuerySchema,
  adminVersionQuerySchema,
  documentStatusSchema,
  fileKindSchema,
  type AdminActivity,
  type AdminDocument,
  type AdminDocumentPage,
  type AdminDocumentQuery,
  type AdminFilePage,
  type AdminFileQuery,
  type AdminVersion,
  type AdminVersionQuery,
  type DocumentStatus,
  type FileKind,
  type Page,
  type PublicUser,
} from '@poligon/shared';
import type { Database } from '../../db/client.js';
import {
  documentMembers,
  documentRenders,
  documentTypes,
  documents,
  documentVersions,
  files,
  users,
} from '../../db/schema.js';
import { likeEscape } from '../audit/audit-query.js';
import { publicUserColumns, toPublicUser } from '../users/public-user.js';

const ADMIN = 'admin' as const;

/** Matches "#12" or "12" as a document id. */
function idFromSearch(q: string): number | null {
  const m = /^#?(\d{1,9})$/.exec(q.trim());
  return m ? Number(m[1]) : null;
}

/** Lists across all documents for the admin panel: documents, files, versions, activity. */
export class AdminContentService {
  constructor(private readonly db: Database) {}

  async documents(input: AdminDocumentQuery): Promise<AdminDocumentPage> {
    const query = adminDocumentQuerySchema.parse(input);
    const fileBytes = sql<number>`(select coalesce(sum(f.size_bytes), 0) from files f where f.document_id = ${documents.id})::bigint`;
    const fileCount = sql<number>`(select count(*) from files f where f.document_id = ${documents.id})::int`;
    const versionCount = sql<number>`(select count(*) from document_versions v where v.document_id = ${documents.id})::int`;
    const memberCount = sql<number>`(select count(*) from document_members m where m.document_id = ${documents.id})::int`;
    const openTasks = sql<number>`(select count(*) from tasks t where t.document_id = ${documents.id} and t.status = 'open')::int`;

    const filters: SQL[] = [];
    if (query.typeId) filters.push(eq(documents.typeId, query.typeId));
    if (query.language) filters.push(eq(documents.language, query.language));
    if (query.shared === 'true') filters.push(isNotNull(documents.shareToken));
    if (query.shared === 'false') filters.push(isNull(documents.shareToken));
    if (query.graded === 'true') filters.push(isNotNull(documents.grade));
    if (query.graded === 'false') filters.push(isNull(documents.grade));
    if (query.render === 'none') filters.push(isNull(documentRenders.documentId));
    if (query.render === 'succeeded') filters.push(eq(documentRenders.state, 'succeeded'));
    if (query.render === 'failed') filters.push(eq(documentRenders.state, 'failed'));
    if (query.userId) {
      filters.push(
        sql`exists (select 1 from document_members m where m.document_id = ${documents.id} and m.user_id = ${query.userId})`,
      );
    }
    if (query.q) {
      const p = `%${likeEscape(query.q)}%`;
      const id = idFromSearch(query.q);
      filters.push(
        or(
          ilike(documents.title, p),
          ilike(documents.abstract, p),
          sql`exists (select 1 from document_members m join users u on u.id = m.user_id
                where m.document_id = ${documents.id}
                  and (u.first_name || ' ' || u.last_name ilike ${p} or u.display_name ilike ${p} or u.email ilike ${p}))`,
          ...(id ? [eq(documents.id, id)] : []),
        )!,
      );
    }
    const base = filters.length ? and(...filters) : undefined;
    const where = query.status ? and(base, eq(documents.status, query.status)) : base;

    const dir = query.order === 'asc' ? asc : desc;
    const sortColumn = {
      updated: documents.updatedAt,
      created: documents.createdAt,
      title: documents.title,
      size: fileBytes,
      files: fileCount,
      versions: versionCount,
      members: memberCount,
    }[query.sort];

    const [rows, totals, statusRows] = await Promise.all([
      this.db
        .select({
          id: documents.id,
          title: documents.title,
          status: documents.status,
          language: documents.language,
          grade: documents.grade,
          shared: sql<boolean>`${documents.shareToken} is not null`,
          contentLength: sql<number>`length(${documents.latexContent})::int`,
          createdAt: documents.createdAt,
          updatedAt: documents.updatedAt,
          type: {
            id: documentTypes.id,
            name: documentTypes.name,
            description: documentTypes.description,
          },
          fileBytes,
          fileCount,
          versionCount,
          memberCount,
          openTasks,
          renderState: documentRenders.state,
          renderEngine: documentRenders.engine,
          renderFinishedAt: documentRenders.finishedAt,
          renderDurationMs: documentRenders.durationMs,
          renderHasPdf: sql<boolean>`${documentRenders.pdfStorageKey} is not null`,
        })
        .from(documents)
        .innerJoin(documentTypes, eq(documentTypes.id, documents.typeId))
        .leftJoin(documentRenders, eq(documentRenders.documentId, documents.id))
        .where(where)
        .orderBy(dir(sortColumn), dir(documents.id))
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize),
      this.db
        .select({ n: count() })
        .from(documents)
        .leftJoin(documentRenders, eq(documentRenders.documentId, documents.id))
        .where(where),
      this.db
        .select({ status: documents.status, n: count() })
        .from(documents)
        .leftJoin(documentRenders, eq(documentRenders.documentId, documents.id))
        .where(base)
        .groupBy(documents.status),
    ]);

    const ids = rows.map((r) => r.id);
    const members = ids.length
      ? await this.db
          .select({
            documentId: documentMembers.documentId,
            memberRole: documentMembers.role,
            ...publicUserColumns,
          })
          .from(documentMembers)
          .innerJoin(users, eq(users.id, documentMembers.userId))
          .where(inArray(documentMembers.documentId, ids))
          .orderBy(asc(users.lastName), asc(users.firstName))
      : [];
    const byDoc = new Map<
      number,
      { owner: PublicUser[]; mentor: PublicUser[]; editor: PublicUser[] }
    >();
    for (const m of members) {
      let entry = byDoc.get(m.documentId);
      if (!entry) byDoc.set(m.documentId, (entry = { owner: [], mentor: [], editor: [] }));
      if (m.memberRole !== 'viewer') entry[m.memberRole].push(toPublicUser(m, ADMIN));
    }

    const statusCounts = Object.fromEntries(
      documentStatusSchema.options.map((s) => [s, 0]),
    ) as Record<DocumentStatus, number>;
    for (const s of statusRows) statusCounts[s.status] = s.n;

    const items: AdminDocument[] = rows.map((r) => {
      const people = byDoc.get(r.id);
      return {
        id: r.id,
        title: r.title,
        status: r.status,
        type: r.type,
        language: r.language,
        grade: r.grade,
        owners: people?.owner ?? [],
        mentors: people?.mentor ?? [],
        editors: people?.editor ?? [],
        memberCount: r.memberCount,
        fileCount: r.fileCount,
        fileBytes: Number(r.fileBytes),
        versionCount: r.versionCount,
        openTasks: r.openTasks,
        contentLength: r.contentLength,
        shared: r.shared,
        render: r.renderState
          ? {
              state: r.renderState,
              engine: r.renderEngine ?? 'pdflatex',
              finishedAt: r.renderFinishedAt?.toISOString() ?? null,
              durationMs: r.renderDurationMs,
              hasPdf: r.renderHasPdf,
            }
          : null,
        createdAt: r.createdAt.toISOString(),
        updatedAt: r.updatedAt.toISOString(),
      };
    });
    return {
      items,
      total: totals[0]?.n ?? 0,
      page: query.page,
      pageSize: query.pageSize,
      statusCounts,
    };
  }

  async files(input: AdminFileQuery): Promise<AdminFilePage> {
    const query = adminFileQuerySchema.parse(input);
    const filters: SQL[] = [];
    if (query.documentId) filters.push(eq(files.documentId, query.documentId));
    if (query.userId) filters.push(eq(files.uploadedBy, query.userId));
    if (query.minBytes) filters.push(gte(files.sizeBytes, query.minBytes));
    if (query.q) {
      const p = `%${likeEscape(query.q)}%`;
      filters.push(or(ilike(files.originalName, p), ilike(documents.title, p))!);
    }
    const base = filters.length ? and(...filters) : undefined;
    const where = query.kind ? and(base, eq(files.kind, query.kind)) : base;
    const order = {
      newest: [desc(files.createdAt), desc(files.id)],
      oldest: [asc(files.createdAt), asc(files.id)],
      largest: [desc(files.sizeBytes), desc(files.id)],
      smallest: [asc(files.sizeBytes), asc(files.id)],
      name: [asc(files.originalName), asc(files.id)],
    }[query.sort];

    const [rows, totals, kindRows] = await Promise.all([
      this.db
        .select({
          id: files.id,
          originalName: files.originalName,
          mimeType: files.mimeType,
          kind: files.kind,
          sizeBytes: files.sizeBytes,
          createdAt: files.createdAt,
          documentId: documents.id,
          documentTitle: documents.title,
          uploader: publicUserColumns,
        })
        .from(files)
        .innerJoin(documents, eq(documents.id, files.documentId))
        .innerJoin(users, eq(users.id, files.uploadedBy))
        .where(where)
        .orderBy(...order)
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize),
      this.db
        .select({ n: count(), bytes: sql<string>`coalesce(sum(${files.sizeBytes}), 0)::text` })
        .from(files)
        .innerJoin(documents, eq(documents.id, files.documentId))
        .where(where),
      this.db
        .select({
          kind: files.kind,
          n: count(),
          bytes: sql<string>`coalesce(sum(${files.sizeBytes}), 0)::text`,
        })
        .from(files)
        .innerJoin(documents, eq(documents.id, files.documentId))
        .where(base)
        .groupBy(files.kind),
    ]);
    const kinds = Object.fromEntries(
      fileKindSchema.options.map((k) => [k, { count: 0, bytes: 0 }]),
    ) as Record<FileKind, { count: number; bytes: number }>;
    for (const k of kindRows) kinds[k.kind] = { count: k.n, bytes: Number(k.bytes) };
    return {
      items: rows.map((r) => ({
        id: r.id,
        originalName: r.originalName,
        mimeType: r.mimeType,
        kind: r.kind,
        sizeBytes: r.sizeBytes,
        document: { id: r.documentId, title: r.documentTitle },
        uploadedBy: toPublicUser(r.uploader, ADMIN),
        createdAt: r.createdAt.toISOString(),
      })),
      total: totals[0]?.n ?? 0,
      totalBytes: Number(totals[0]?.bytes ?? 0),
      page: query.page,
      pageSize: query.pageSize,
      kinds,
    };
  }

  async versions(input: AdminVersionQuery): Promise<Page<AdminVersion>> {
    const query = adminVersionQuerySchema.parse(input);
    const filters: SQL[] = [];
    if (query.documentId) filters.push(eq(documentVersions.documentId, query.documentId));
    if (query.userId) filters.push(eq(documentVersions.createdBy, query.userId));
    if (query.hasPdf === 'true') filters.push(isNotNull(documentVersions.pdfStorageKey));
    if (query.hasPdf === 'false') filters.push(isNull(documentVersions.pdfStorageKey));
    if (query.from) filters.push(gte(documentVersions.createdAt, new Date(query.from)));
    if (query.to) filters.push(lt(documentVersions.createdAt, new Date(query.to)));
    if (query.q) {
      const p = `%${likeEscape(query.q)}%`;
      filters.push(or(ilike(documentVersions.label, p), ilike(documents.title, p))!);
    }
    const where = filters.length ? and(...filters) : undefined;
    const dir = query.sort === 'oldest' ? asc : desc;
    const [rows, totals] = await Promise.all([
      this.db
        .select({
          id: documentVersions.id,
          versionNumber: documentVersions.versionNumber,
          label: documentVersions.label,
          hasPdf: sql<boolean>`${documentVersions.pdfStorageKey} is not null`,
          contentLength: sql<number>`length(${documentVersions.latexSnapshot})::int`,
          createdAt: documentVersions.createdAt,
          documentId: documents.id,
          documentTitle: documents.title,
          author: publicUserColumns,
        })
        .from(documentVersions)
        .innerJoin(documents, eq(documents.id, documentVersions.documentId))
        .innerJoin(users, eq(users.id, documentVersions.createdBy))
        .where(where)
        .orderBy(dir(documentVersions.createdAt), dir(documentVersions.id))
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize),
      this.db
        .select({ n: count() })
        .from(documentVersions)
        .innerJoin(documents, eq(documents.id, documentVersions.documentId))
        .where(where),
    ]);
    return {
      items: rows.map((r) => ({
        id: r.id,
        versionNumber: r.versionNumber,
        label: r.label,
        document: { id: r.documentId, title: r.documentTitle },
        createdBy: toPublicUser(r.author, ADMIN),
        hasPdf: r.hasPdf,
        contentLength: r.contentLength,
        createdAt: r.createdAt.toISOString(),
      })),
      total: totals[0]?.n ?? 0,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** The last `days` days (UTC), oldest first, plus render and storage figures. */
  async activity(days = 30): Promise<AdminActivity> {
    const since = new Date();
    since.setUTCHours(0, 0, 0, 0);
    since.setUTCDate(since.getUTCDate() - (days - 1));
    const perDay = (column: SQL, table: SQL) =>
      sql`select to_char(date_trunc('day', ${column} at time zone 'UTC'), 'YYYY-MM-DD') as day, count(*)::int as n
        from ${table} where ${column} >= ${since} group by 1`;

    const [newUsers, newDocs, versions, uploads, msgs, events, renderRows, largest] =
      await Promise.all([
        this.db.execute<{ day: string; n: number }>(perDay(sql`created_at`, sql`users`)),
        this.db.execute<{ day: string; n: number }>(perDay(sql`created_at`, sql`documents`)),
        this.db.execute<{ day: string; n: number }>(
          perDay(sql`created_at`, sql`document_versions`),
        ),
        this.db.execute<{ day: string; n: number }>(perDay(sql`created_at`, sql`files`)),
        this.db.execute<{ day: string; n: number }>(perDay(sql`sent_at`, sql`messages`)),
        this.db.execute<{ day: string; n: number }>(perDay(sql`created_at`, sql`audit_log`)),
        this.db
          .select({
            state: documentRenders.state,
            n: count(),
            avg: sql<string | null>`avg(${documentRenders.durationMs})::text`,
          })
          .from(documentRenders)
          .groupBy(documentRenders.state),
        this.db
          .select({
            id: documents.id,
            title: documents.title,
            bytes: sql<string>`coalesce(sum(${files.sizeBytes}), 0)::text`,
          })
          .from(documents)
          .innerJoin(files, eq(files.documentId, documents.id))
          .groupBy(documents.id)
          .orderBy(desc(sql`sum(${files.sizeBytes})`))
          .limit(5),
      ]);

    const index = (rows: { rows: { day: string; n: number }[] }) =>
      new Map(rows.rows.map((r) => [r.day, Number(r.n)]));
    const maps = {
      newUsers: index(newUsers),
      newDocuments: index(newDocs),
      versions: index(versions),
      uploads: index(uploads),
      messages: index(msgs),
      events: index(events),
    };
    const out: AdminActivity['days'] = [];
    for (let i = 0; i < days; i++) {
      const d = new Date(since);
      d.setUTCDate(since.getUTCDate() + i);
      const day = d.toISOString().slice(0, 10);
      out.push({
        day,
        newUsers: maps.newUsers.get(day) ?? 0,
        newDocuments: maps.newDocuments.get(day) ?? 0,
        versions: maps.versions.get(day) ?? 0,
        uploads: maps.uploads.get(day) ?? 0,
        messages: maps.messages.get(day) ?? 0,
        events: maps.events.get(day) ?? 0,
      });
    }

    const state = (s: string) => renderRows.find((r) => r.state === s)?.n ?? 0;
    const finished = renderRows.filter((r) => r.state === 'succeeded' && r.avg !== null);
    return {
      days: out,
      renders: {
        queued: state('queued'),
        running: state('running'),
        succeeded: state('succeeded'),
        failed: state('failed'),
        avgDurationMs: finished[0]?.avg ? Math.round(Number(finished[0].avg)) : null,
      },
      largestDocuments: largest.map((r) => ({ id: r.id, title: r.title, bytes: Number(r.bytes) })),
    };
  }
}
