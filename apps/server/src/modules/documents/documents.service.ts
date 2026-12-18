import { randomBytes } from 'node:crypto';
import { and, asc, count, desc, eq, gte, ilike, inArray, lt, or, sql, type SQL } from 'drizzle-orm';
import {
  assignableMemberRoles,
  createDocumentRequestSchema,
  documentListQuerySchema,
  documentPermissions,
  documentStatusSchema,
  statusHistoryQuerySchema,
  submitTransition,
  type AuditPage,
  type AuditQuery,
  type CreateDocumentRequest,
  type CurrentUser,
  type DocumentAction,
  type DocumentDetail,
  type DocumentListPage,
  type DocumentListQuery,
  type DocumentMember,
  type DocumentStatus,
  type DocumentSummary,
  type MemberRole,
  type Page,
  type PublicUser,
  type StatusHistoryEntry,
  type StatusHistoryQuery,
  type UpdateDocumentRequest,
} from '@poligon/shared';
import type { Database } from '../../db/client.js';
import {
  documentMembers,
  documentRenders,
  documentStatusHistory,
  documents,
  documentTypes,
  documentVersions,
  documentYjsUpdates,
  files,
  tasks,
  users,
} from '../../db/schema.js';
import { HttpError, badRequest, forbidden, notFound } from '../../http/errors.js';
import type { EventBus } from '../../realtime/events.js';
import type { FileStorage } from '../../storage/storage.js';
import { auditPage, documentAuditScope } from '../audit/audit-query.js';
import type { AuditService } from '../audit/audit.service.js';
import { publicUserColumns, toPublicUser } from '../users/public-user.js';

type DocumentRow = typeof documents.$inferSelect;
type TypeRow = typeof documentTypes.$inferSelect;

/** A document as seen by one user: the row, their role on it and what they may do. */
export type DocumentAccess = {
  doc: DocumentRow;
  memberRole: MemberRole | null;
  permissions: Set<DocumentAction>;
};

const documentNotFound = () => notFound('Dokument nije pronađen', 'document_not_found');

function likePattern(q: string): string {
  return `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

/** Only mentors and admins can manage documents as owners or supervise them as mentors. */
function canHoldMemberRole(globalRole: CurrentUser['role'], memberRole: MemberRole): boolean {
  if (memberRole === 'owner' || memberRole === 'mentor') {
    return globalRole === 'mentor' || globalRole === 'admin';
  }
  return true;
}

export class DocumentsService {
  constructor(
    private readonly db: Database,
    private readonly audit: AuditService,
    private readonly storage: FileStorage,
    private readonly events: EventBus,
  ) {}

  /**
   * The live editor keeps the text in memory and writes it to the table with a short delay.
   * Anything that reads latex_content to act on it (compile, save a version) flushes first, so
   * the last keystrokes are never left out.
   */
  private liveContentFlusher: (documentId: number) => Promise<void> = async () => {};

  setLiveContentFlusher(flush: (documentId: number) => Promise<void>): void {
    this.liveContentFlusher = flush;
  }

  async flushLiveContent(documentId: number): Promise<void> {
    await this.liveContentFlusher(documentId);
  }

  /* ------------------------------------------------------------- access */

  /**
   * Load a document for a user. Someone who may not even view it gets a 404, so document ids
   * cannot be probed. Pass `action` to also require a specific permission (403 if missing).
   */
  async access(
    user: CurrentUser,
    documentId: number,
    action?: DocumentAction,
  ): Promise<DocumentAccess> {
    const [row] = await this.db
      .select({ doc: documents, memberRole: documentMembers.role })
      .from(documents)
      .leftJoin(
        documentMembers,
        and(eq(documentMembers.documentId, documents.id), eq(documentMembers.userId, user.id)),
      )
      .where(eq(documents.id, documentId));
    if (!row) throw documentNotFound();
    const memberRole = row.memberRole ?? null;
    const permissions = documentPermissions({ role: user.role, memberRole }, row.doc.status);
    if (!permissions.has('view')) throw documentNotFound();
    if (action && !permissions.has(action)) throw forbidden();
    return { doc: row.doc, memberRole, permissions };
  }

  /* --------------------------------------------------------------- reads */

  private async typesById(ids: number[]): Promise<Map<number, TypeRow>> {
    if (ids.length === 0) return new Map();
    const rows = await this.db.select().from(documentTypes).where(inArray(documentTypes.id, ids));
    return new Map(rows.map((t) => [t.id, t]));
  }

  private async membersOf(
    viewer: CurrentUser,
    documentIds: number[],
  ): Promise<Map<number, DocumentMember[]>> {
    const result = new Map<number, DocumentMember[]>();
    if (documentIds.length === 0) return result;
    const rows = await this.db
      .select({
        documentId: documentMembers.documentId,
        role: documentMembers.role,
        addedAt: documentMembers.addedAt,
        user: publicUserColumns,
      })
      .from(documentMembers)
      .innerJoin(users, eq(users.id, documentMembers.userId))
      .where(inArray(documentMembers.documentId, documentIds))
      .orderBy(asc(users.lastName), asc(users.firstName));
    for (const r of rows) {
      const list = result.get(r.documentId) ?? [];
      list.push({
        user: toPublicUser(r.user, viewer.role),
        role: r.role,
        addedAt: r.addedAt.toISOString(),
      });
      result.set(r.documentId, list);
    }
    return result;
  }

  private summary(
    access: DocumentAccess,
    type: TypeRow | undefined,
    members: DocumentMember[],
  ): DocumentSummary {
    const { doc } = access;
    const usersWith = (role: MemberRole): PublicUser[] =>
      members.filter((m) => m.role === role).map((m) => m.user);
    return {
      id: doc.id,
      title: doc.title,
      abstract: doc.abstract,
      status: doc.status,
      language: doc.language,
      grade: doc.grade,
      type: { id: doc.typeId, name: type?.name ?? '', description: type?.description ?? null },
      createdBy: doc.createdBy,
      createdAt: doc.createdAt.toISOString(),
      updatedAt: doc.updatedAt.toISOString(),
      myRole: access.memberRole,
      permissions: [...access.permissions],
      mentors: usersWith('mentor'),
      owners: usersWith('owner'),
      editors: usersWith('editor'),
    };
  }

  async list(user: CurrentUser, rawQuery: DocumentListQuery): Promise<DocumentListPage> {
    const query = documentListQuerySchema.parse(rawQuery);
    const all = query.scope === 'all' && user.role === 'admin';
    const myMembership = and(
      eq(documentMembers.documentId, documents.id),
      eq(documentMembers.userId, user.id),
    );

    const filters: SQL[] = [];
    if (!all) filters.push(sql`${documentMembers.userId} is not null`);
    if (query.role) filters.push(eq(documentMembers.role, query.role));
    if (query.typeId) filters.push(eq(documents.typeId, query.typeId));
    if (query.q) {
      const id = Number(query.q.replace(/^#/, ''));
      filters.push(
        or(
          ilike(documents.title, likePattern(query.q)),
          ilike(documents.abstract, likePattern(query.q)),
          ...(Number.isInteger(id) && id > 0 ? [eq(documents.id, id)] : []),
        )!,
      );
    }
    // Counted before the status filter: how many there are in each status.
    const counted = filters.length ? and(...filters) : undefined;
    if (query.status) filters.push(eq(documents.status, query.status));
    const where = filters.length ? and(...filters) : undefined;
    const order = {
      updated: [desc(documents.updatedAt), desc(documents.id)],
      created: [desc(documents.createdAt), desc(documents.id)],
      title: [asc(documents.title), asc(documents.id)],
      status: [asc(documents.status), desc(documents.updatedAt)],
    }[query.sort];

    const [rows, totals, byStatus] = await Promise.all([
      this.db
        .select({ doc: documents, memberRole: documentMembers.role })
        .from(documents)
        .leftJoin(documentMembers, myMembership)
        .where(where)
        .orderBy(...order)
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize),
      this.db
        .select({ total: count() })
        .from(documents)
        .leftJoin(documentMembers, myMembership)
        .where(where),
      this.db
        .select({ status: documents.status, n: count() })
        .from(documents)
        .leftJoin(documentMembers, myMembership)
        .where(counted)
        .groupBy(documents.status),
    ]);
    const statusCounts = Object.fromEntries(
      documentStatusSchema.options.map((s) => [s, 0]),
    ) as Record<DocumentStatus, number>;
    for (const r of byStatus) statusCounts[r.status] = r.n;

    const ids = rows.map((r) => r.doc.id);
    const [types, members] = await Promise.all([
      this.typesById([...new Set(rows.map((r) => r.doc.typeId))]),
      this.membersOf(user, ids),
    ]);
    const items = rows.map((r) => {
      const memberRole = r.memberRole ?? null;
      const access: DocumentAccess = {
        doc: r.doc,
        memberRole,
        permissions: documentPermissions({ role: user.role, memberRole }, r.doc.status),
      };
      return this.summary(access, types.get(r.doc.typeId), members.get(r.doc.id) ?? []);
    });
    return {
      items,
      total: totals[0]?.total ?? 0,
      page: query.page,
      pageSize: query.pageSize,
      statusCounts,
    };
  }

  async get(user: CurrentUser, documentId: number): Promise<DocumentDetail> {
    return this.detail(user, await this.access(user, documentId));
  }

  private async detail(user: CurrentUser, access: DocumentAccess): Promise<DocumentDetail> {
    const [types, members] = await Promise.all([
      this.typesById([access.doc.typeId]),
      this.membersOf(user, [access.doc.id]),
    ]);
    const docMembers = members.get(access.doc.id) ?? [];
    return {
      ...this.summary(access, types.get(access.doc.typeId), docMembers),
      latexContent: access.doc.latexContent,
      members: docMembers,
    };
  }

  /* -------------------------------------------------------------- writes */

  private async assertTypeExists(typeId: number): Promise<void> {
    const [type] = await this.db
      .select({ id: documentTypes.id })
      .from(documentTypes)
      .where(eq(documentTypes.id, typeId));
    if (!type) throw badRequest('Nepoznata vrsta dokumenta', 'unknown_document_type');
  }

  /** Mentors and admins create documents and become their owner. */
  async create(user: CurrentUser, input: CreateDocumentRequest): Promise<DocumentDetail> {
    if (user.role !== 'mentor' && user.role !== 'admin') {
      throw forbidden('Dokumente mogu stvarati samo mentori i administratori');
    }
    const data = createDocumentRequestSchema.parse(input);
    await this.assertTypeExists(data.typeId);

    const documentId = await this.db.transaction(async (tx) => {
      const [doc] = await tx
        .insert(documents)
        .values({
          title: data.title,
          typeId: data.typeId,
          abstract: data.abstract,
          language: data.language,
          latexContent: data.latexContent ?? '',
          createdBy: user.id,
        })
        .returning({ id: documents.id });
      if (!doc) throw new Error('Document insert returned no row');
      await tx
        .insert(documentMembers)
        .values({ documentId: doc.id, userId: user.id, role: 'owner', addedBy: user.id });
      await tx
        .insert(documentStatusHistory)
        .values({ documentId: doc.id, status: 'draft', changedBy: user.id });
      return doc.id;
    });

    await this.audit.record({
      userId: user.id,
      action: 'document.create',
      entityType: 'document',
      entityId: documentId,
    });
    return this.get(user, documentId);
  }

  async update(
    user: CurrentUser,
    documentId: number,
    input: UpdateDocumentRequest,
  ): Promise<DocumentDetail> {
    const access = await this.access(user, documentId);
    const { abstract, ...details } = input;
    if (Object.keys(details).length > 0 && !access.permissions.has('edit_details'))
      throw forbidden();
    if (abstract !== undefined && !access.permissions.has('edit_abstract')) throw forbidden();
    if (details.typeId !== undefined) await this.assertTypeExists(details.typeId);
    if (Object.keys(input).length > 0) {
      await this.db.update(documents).set(input).where(eq(documents.id, documentId));
      await this.audit.record({
        userId: user.id,
        action: 'document.update',
        entityType: 'document',
        entityId: documentId,
        metadata: { fields: Object.keys(input) },
      });
    }
    return this.get(user, documentId);
  }

  async updateContent(user: CurrentUser, documentId: number, latexContent: string): Promise<void> {
    await this.access(user, documentId, 'edit_content');
    await this.replaceContent(documentId, latexContent);
  }

  /**
   * Replace the whole text outside the live editor (REST save, restoring a version). The stored
   * collaborative history no longer matches, so it is dropped; an open editing session takes
   * the new text over through the `document.content_replaced` event.
   */
  async replaceContent(documentId: number, latexContent: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx.update(documents).set({ latexContent }).where(eq(documents.id, documentId));
      await tx.delete(documentYjsUpdates).where(eq(documentYjsUpdates.documentId, documentId));
    });
    this.events.publish({ type: 'document.content_replaced', documentId, latexContent });
  }

  /**
   * Change the workflow status. Mentors, owners and admins may set any status; writers may only
   * submit a draft or withdraw their submission.
   */
  async changeStatus(
    user: CurrentUser,
    documentId: number,
    status: DocumentStatus,
  ): Promise<DocumentDetail> {
    const access = await this.access(user, documentId);
    const current = access.doc.status;
    if (status === current) return this.detail(user, access);
    const allowed =
      access.permissions.has('change_status') ||
      (access.permissions.has('submit') && submitTransition(current) === status);
    if (!allowed) throw forbidden();

    await this.db.transaction(async (tx) => {
      await tx.update(documents).set({ status }).where(eq(documents.id, documentId));
      await tx.insert(documentStatusHistory).values({ documentId, status, changedBy: user.id });
    });
    await this.audit.record({
      userId: user.id,
      action: 'document.status',
      entityType: 'document',
      entityId: documentId,
      metadata: { from: current, to: status },
    });
    this.events.publish({ type: 'document.access_changed', documentId });
    return this.get(user, documentId);
  }

  async grade(
    user: CurrentUser,
    documentId: number,
    grade: number | null,
  ): Promise<DocumentDetail> {
    await this.access(user, documentId, 'grade');
    await this.db.update(documents).set({ grade }).where(eq(documents.id, documentId));
    await this.audit.record({
      userId: user.id,
      action: 'document.grade',
      entityType: 'document',
      entityId: documentId,
      metadata: { grade },
    });
    return this.get(user, documentId);
  }

  /** The public link token, if sharing is on. */
  async shareToken(user: CurrentUser, documentId: number): Promise<string | null> {
    const { doc } = await this.access(user, documentId, 'share');
    return doc.shareToken;
  }

  /**
   * Turn on the public link to the latest PDF, or replace it: the old link stops working.
   * The token is random (not derived from the id), so links cannot be guessed.
   */
  async enableShare(user: CurrentUser, documentId: number): Promise<string> {
    const { doc } = await this.access(user, documentId, 'share');
    const token = randomBytes(18).toString('base64url');
    await this.db.update(documents).set({ shareToken: token }).where(eq(documents.id, documentId));
    await this.audit.record({
      userId: user.id,
      action: 'document.share',
      entityType: 'document',
      entityId: documentId,
      metadata: { renewed: doc.shareToken !== null },
    });
    return token;
  }

  async disableShare(user: CurrentUser, documentId: number): Promise<void> {
    const { doc } = await this.access(user, documentId, 'share');
    if (doc.shareToken === null) return;
    await this.db.update(documents).set({ shareToken: null }).where(eq(documents.id, documentId));
    await this.audit.record({
      userId: user.id,
      action: 'document.unshare',
      entityType: 'document',
      entityId: documentId,
    });
  }

  /** The document a public link points to; null for unknown or malformed tokens. */
  async sharedDocument(token: string): Promise<{ id: number; title: string } | null> {
    if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) return null;
    const [row] = await this.db
      .select({ id: documents.id, title: documents.title })
      .from(documents)
      .where(eq(documents.shareToken, token));
    return row ?? null;
  }

  async delete(user: CurrentUser, documentId: number): Promise<void> {
    const { doc } = await this.access(user, documentId, 'delete');
    const [fileRows, versionRows, renderRows] = await Promise.all([
      this.db.select({ key: files.storageKey }).from(files).where(eq(files.documentId, documentId)),
      this.db
        .select({ key: documentVersions.pdfStorageKey })
        .from(documentVersions)
        .where(eq(documentVersions.documentId, documentId)),
      this.db
        .select({ key: documentRenders.pdfStorageKey, synctex: documentRenders.synctexStorageKey })
        .from(documentRenders)
        .where(eq(documentRenders.documentId, documentId)),
    ]);
    await this.db.delete(documents).where(eq(documents.id, documentId));
    // Rows are gone (cascade); now remove the bytes they pointed to.
    await this.storage.remove(
      ...fileRows.map((r) => r.key),
      ...versionRows.map((r) => r.key),
      ...renderRows.flatMap((r) => [r.key, r.synctex]),
    );
    await this.audit.record({
      userId: user.id,
      action: 'document.delete',
      entityType: 'document',
      entityId: documentId,
      metadata: { title: doc.title },
    });
    this.events.publish({ type: 'document.deleted', documentId });
  }

  /* ------------------------------------------------------------- members */

  async members(user: CurrentUser, documentId: number): Promise<DocumentMember[]> {
    await this.access(user, documentId);
    return (await this.membersOf(user, [documentId])).get(documentId) ?? [];
  }

  private async memberRoleOf(documentId: number, userId: number): Promise<MemberRole | null> {
    const [row] = await this.db
      .select({ role: documentMembers.role })
      .from(documentMembers)
      .where(and(eq(documentMembers.documentId, documentId), eq(documentMembers.userId, userId)));
    return row?.role ?? null;
  }

  private async assertOwnersRemain(documentId: number, leavingUserId: number): Promise<void> {
    const [row] = await this.db
      .select({ n: count() })
      .from(documentMembers)
      .where(
        and(
          eq(documentMembers.documentId, documentId),
          eq(documentMembers.role, 'owner'),
          sql`${documentMembers.userId} <> ${leavingUserId}`,
        ),
      );
    if ((row?.n ?? 0) === 0) {
      throw new HttpError(409, 'Dokument mora imati barem jednog vlasnika', 'last_owner');
    }
  }

  /** Checks that `user` may give someone `role` on the document. */
  private assertCanAssign(user: CurrentUser, access: DocumentAccess, role: MemberRole): void {
    const assignable = assignableMemberRoles({ role: user.role, memberRole: access.memberRole });
    if (!assignable.includes(role)) {
      throw forbidden('Ne možete dodijeliti ili mijenjati tu ulogu na dokumentu');
    }
  }

  async addMember(
    user: CurrentUser,
    documentId: number,
    targetUserId: number,
    role: MemberRole,
  ): Promise<DocumentMember[]> {
    const access = await this.access(user, documentId, 'manage_members');
    this.assertCanAssign(user, access, role);

    const [target] = await this.db
      .select({ role: users.role, disabledAt: users.disabledAt })
      .from(users)
      .where(eq(users.id, targetUserId));
    if (!target || target.disabledAt)
      throw badRequest('Korisnik ne postoji ili je onemogućen', 'unknown_user');
    if (!canHoldMemberRole(target.role, role)) {
      throw badRequest(
        'Tu ulogu na dokumentu mogu imati samo mentori i administratori',
        'role_not_allowed',
      );
    }
    if ((await this.memberRoleOf(documentId, targetUserId)) !== null) {
      throw new HttpError(409, 'Korisnik je već član dokumenta', 'already_member');
    }

    await this.db
      .insert(documentMembers)
      .values({ documentId, userId: targetUserId, role, addedBy: user.id });
    await this.audit.record({
      userId: user.id,
      action: 'document.member_add',
      entityType: 'document',
      entityId: documentId,
      metadata: { userId: targetUserId, role },
    });
    this.events.publish({ type: 'document.access_changed', documentId });
    return this.members(user, documentId);
  }

  async changeMemberRole(
    user: CurrentUser,
    documentId: number,
    targetUserId: number,
    role: MemberRole,
  ): Promise<DocumentMember[]> {
    const access = await this.access(user, documentId, 'manage_members');
    const current = await this.memberRoleOf(documentId, targetUserId);
    if (current === null) throw notFound('Korisnik nije član dokumenta');
    if (current === role) return this.members(user, documentId);
    this.assertCanAssign(user, access, current);
    this.assertCanAssign(user, access, role);

    const [target] = await this.db
      .select({ role: users.role })
      .from(users)
      .where(eq(users.id, targetUserId));
    if (!target || !canHoldMemberRole(target.role, role)) {
      throw badRequest(
        'Tu ulogu na dokumentu mogu imati samo mentori i administratori',
        'role_not_allowed',
      );
    }
    if (current === 'owner') await this.assertOwnersRemain(documentId, targetUserId);

    await this.db
      .update(documentMembers)
      .set({ role })
      .where(
        and(eq(documentMembers.documentId, documentId), eq(documentMembers.userId, targetUserId)),
      );
    await this.audit.record({
      userId: user.id,
      action: 'document.member_role',
      entityType: 'document',
      entityId: documentId,
      metadata: { userId: targetUserId, from: current, to: role },
    });
    this.events.publish({ type: 'document.access_changed', documentId });
    return this.members(user, documentId);
  }

  /** Remove a member. Any member may also leave a document themselves (except its last owner). */
  async removeMember(user: CurrentUser, documentId: number, targetUserId: number): Promise<void> {
    const access = await this.access(user, documentId);
    const current = await this.memberRoleOf(documentId, targetUserId);
    if (current === null) throw notFound('Korisnik nije član dokumenta');

    const leavingSelf = targetUserId === user.id;
    if (!leavingSelf) {
      if (!access.permissions.has('manage_members')) throw forbidden();
      this.assertCanAssign(user, access, current);
    }
    if (current === 'owner') await this.assertOwnersRemain(documentId, targetUserId);

    await this.db.transaction(async (tx) => {
      await tx
        .delete(documentMembers)
        .where(
          and(eq(documentMembers.documentId, documentId), eq(documentMembers.userId, targetUserId)),
        );
      // Their tasks on this document go back to unassigned rather than pointing at an outsider.
      await tx
        .update(tasks)
        .set({ assignedTo: null })
        .where(and(eq(tasks.documentId, documentId), eq(tasks.assignedTo, targetUserId)));
    });
    await this.audit.record({
      userId: user.id,
      action: 'document.member_remove',
      entityType: 'document',
      entityId: documentId,
      metadata: { userId: targetUserId, role: current },
    });
    this.events.publish({ type: 'document.access_changed', documentId });
  }

  /* ------------------------------------------------------------- history */

  async statusHistory(
    user: CurrentUser,
    documentId: number,
    rawQuery: StatusHistoryQuery = {},
  ): Promise<Page<StatusHistoryEntry>> {
    await this.access(user, documentId);
    const query = statusHistoryQuerySchema.parse(rawQuery);
    const filters: SQL[] = [eq(documentStatusHistory.documentId, documentId)];
    if (query.status) filters.push(eq(documentStatusHistory.status, query.status));
    if (query.userId) filters.push(eq(documentStatusHistory.changedBy, query.userId));
    if (query.from) filters.push(gte(documentStatusHistory.changedAt, new Date(query.from)));
    if (query.to) filters.push(lt(documentStatusHistory.changedAt, new Date(query.to)));
    const where = and(...filters);
    const order =
      query.sort === 'oldest'
        ? [asc(documentStatusHistory.changedAt), asc(documentStatusHistory.id)]
        : [desc(documentStatusHistory.changedAt), desc(documentStatusHistory.id)];
    const [rows, totals] = await Promise.all([
      this.db
        .select({
          id: documentStatusHistory.id,
          status: documentStatusHistory.status,
          changedAt: documentStatusHistory.changedAt,
          user: publicUserColumns,
        })
        .from(documentStatusHistory)
        .innerJoin(users, eq(users.id, documentStatusHistory.changedBy))
        .where(where)
        .orderBy(...order)
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize),
      this.db.select({ total: count() }).from(documentStatusHistory).where(where),
    ]);
    return {
      items: rows.map((r) => ({
        id: r.id,
        status: r.status,
        changedAt: r.changedAt.toISOString(),
        changedBy: toPublicUser(r.user, user.role),
      })),
      total: totals[0]?.total ?? 0,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** The document's audit log, with the entries of its tasks, files and versions. */
  async auditLog(
    user: CurrentUser,
    documentId: number,
    query: AuditQuery = {},
  ): Promise<AuditPage> {
    await this.access(user, documentId, 'view_audit');
    return auditPage(this.db, user, query, documentAuditScope(documentId));
  }
}
