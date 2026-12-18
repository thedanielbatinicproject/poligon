import { and, asc, count, eq, gte, isNull, lte, or, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import {
  createTaskRequestSchema,
  documentPermissions,
  myTaskListQuerySchema,
  taskListQuerySchema,
  type CreateTaskRequest,
  type CurrentUser,
  type DocumentAction,
  type DocumentStatus,
  type MemberRole,
  type MyTaskListQuery,
  type Page,
  type Task,
  type TaskListQuery,
  type UpdateTaskRequest,
} from '@poligon/shared';
import type { Database } from '../../db/client.js';
import { documentMembers, documents, tasks, users } from '../../db/schema.js';
import { badRequest, forbidden, notFound } from '../../http/errors.js';
import type { AuditService } from '../audit/audit.service.js';
import type { DocumentsService } from '../documents/documents.service.js';
import { toPublicUser } from '../users/public-user.js';

const creator = alias(users, 'creator');
const assignee = alias(users, 'assignee');

type TaskRow = typeof tasks.$inferSelect;
type UserRow = Parameters<typeof toPublicUser>[0];
type SelectedRow = {
  task: TaskRow;
  creator: UserRow;
  assignee: UserRow | null;
  docTitle: string | null;
  docStatus: DocumentStatus | null;
  memberRole: MemberRole | null;
};

const taskNotFound = () => notFound('Zadatak nije pronađen', 'task_not_found');

export class TasksService {
  constructor(
    private readonly db: Database,
    private readonly documents: DocumentsService,
    private readonly audit: AuditService,
  ) {}

  /* ------------------------------------------------------------- reading */

  /** One query for every list: the task, both people, the document and my role on it. */
  private select(viewer: CurrentUser) {
    return this.db
      .select({
        task: tasks,
        creator: {
          id: creator.id,
          firstName: creator.firstName,
          lastName: creator.lastName,
          displayName: creator.displayName,
          role: creator.role,
          avatarUrl: creator.avatarUrl,
          email: creator.email,
        },
        assignee: {
          id: assignee.id,
          firstName: assignee.firstName,
          lastName: assignee.lastName,
          displayName: assignee.displayName,
          role: assignee.role,
          avatarUrl: assignee.avatarUrl,
          email: assignee.email,
        },
        docTitle: documents.title,
        docStatus: documents.status,
        memberRole: documentMembers.role,
      })
      .from(tasks)
      .innerJoin(creator, eq(creator.id, tasks.createdBy))
      .leftJoin(assignee, eq(assignee.id, tasks.assignedTo))
      .leftJoin(documents, eq(documents.id, tasks.documentId))
      .leftJoin(
        documentMembers,
        and(
          eq(documentMembers.documentId, tasks.documentId),
          eq(documentMembers.userId, viewer.id),
        ),
      );
  }

  private toTask(viewer: CurrentUser, row: SelectedRow): Task {
    const t = row.task;
    return {
      id: t.id,
      title: t.title,
      description: t.description,
      status: t.status,
      startsAt: t.startsAt.toISOString(),
      dueAt: t.dueAt?.toISOString() ?? null,
      closedAt: t.closedAt?.toISOString() ?? null,
      document:
        t.documentId !== null && row.docTitle !== null
          ? { id: t.documentId, title: row.docTitle }
          : null,
      createdBy: toPublicUser(row.creator, viewer.role),
      assignedTo: row.assignee ? toPublicUser(row.assignee, viewer.role) : null,
      createdAt: t.createdAt.toISOString(),
      updatedAt: t.updatedAt.toISOString(),
      permissions: this.permissions(viewer, t, this.docPermissions(viewer, row)),
    };
  }

  private rows(viewer: CurrentUser, where: SQL | undefined, limit: number, offset = 0) {
    return this.select(viewer)
      .where(where)
      .orderBy(
        asc(tasks.status),
        sql`${tasks.dueAt} asc nulls last`,
        asc(tasks.startsAt),
        asc(tasks.id),
      )
      .limit(limit)
      .offset(offset);
  }

  private docPermissions(
    viewer: CurrentUser,
    row: { docStatus: DocumentStatus | null; memberRole: MemberRole | null },
  ): Set<DocumentAction> | null {
    if (row.docStatus === null) return null;
    return documentPermissions({ role: viewer.role, memberRole: row.memberRole }, row.docStatus);
  }

  /**
   * - document task: owners, mentors and admins (manage_tasks) edit any task; others edit the
   *   tasks they created while they can still add tasks; the assignee may open and close it
   * - personal task: only its creator edits it; the assignee may open and close it
   */
  private permissions(
    viewer: CurrentUser,
    task: TaskRow,
    docPerms: Set<DocumentAction> | null,
  ): Task['permissions'] {
    const mine = task.createdBy === viewer.id;
    const edit = docPerms
      ? docPerms.has('manage_tasks') || (mine && docPerms.has('create_task'))
      : mine;
    const setStatus = edit || task.assignedTo === viewer.id;
    return { edit, setStatus, delete: edit };
  }

  /** Tasks a user can see: on documents they can view, or personal ones they made or got. */
  private visibleTo(viewer: CurrentUser): SQL {
    const personal = and(
      isNull(tasks.documentId),
      or(eq(tasks.createdBy, viewer.id), eq(tasks.assignedTo, viewer.id)),
    )!;
    if (viewer.role === 'admin') return or(personal, sql`${tasks.documentId} is not null`)!;
    return or(personal, sql`${documentMembers.userId} is not null`)!;
  }

  private rangeFilters(query: { status?: Task['status']; from?: string; to?: string }): SQL[] {
    const filters: SQL[] = [];
    if (query.status) filters.push(eq(tasks.status, query.status));
    if (query.to) filters.push(lte(tasks.startsAt, new Date(query.to)));
    if (query.from) {
      filters.push(gte(sql`coalesce(${tasks.dueAt}, ${tasks.startsAt})`, new Date(query.from)));
    }
    return filters;
  }

  private async page(
    viewer: CurrentUser,
    where: SQL | undefined,
    query: { page: number; pageSize: number },
  ): Promise<Page<Task>> {
    const [rows, totals] = await Promise.all([
      this.rows(viewer, where, query.pageSize, (query.page - 1) * query.pageSize),
      this.db
        .select({ total: count() })
        .from(tasks)
        .leftJoin(
          documentMembers,
          and(
            eq(documentMembers.documentId, tasks.documentId),
            eq(documentMembers.userId, viewer.id),
          ),
        )
        .where(where),
    ]);
    return {
      items: rows.map((r) => this.toTask(viewer, r)),
      total: totals[0]?.total ?? 0,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** Every task on a document, for anyone who can view the document. */
  async listForDocument(
    viewer: CurrentUser,
    documentId: number,
    rawQuery: TaskListQuery,
  ): Promise<Page<Task>> {
    const query = taskListQuerySchema.parse(rawQuery);
    await this.documents.access(viewer, documentId);
    const where = and(eq(tasks.documentId, documentId), ...this.rangeFilters(query));
    return this.page(viewer, where, query);
  }

  /** My tasks across all documents plus personal ones (the dashboard and the calendar). */
  async listMine(viewer: CurrentUser, rawQuery: MyTaskListQuery): Promise<Page<Task>> {
    const query = myTaskListQuerySchema.parse(rawQuery);
    const mine =
      query.scope === 'assigned'
        ? eq(tasks.assignedTo, viewer.id)
        : query.scope === 'created'
          ? eq(tasks.createdBy, viewer.id)
          : or(eq(tasks.assignedTo, viewer.id), eq(tasks.createdBy, viewer.id))!;
    const where = and(mine, this.visibleTo(viewer), ...this.rangeFilters(query));
    return this.page(viewer, where, query);
  }

  private async findRow(viewer: CurrentUser, taskId: number) {
    const [row] = await this.rows(viewer, and(eq(tasks.id, taskId), this.visibleTo(viewer)), 1);
    if (!row) throw taskNotFound();
    return row;
  }

  async get(viewer: CurrentUser, taskId: number): Promise<Task> {
    return this.toTask(viewer, await this.findRow(viewer, taskId));
  }

  /* ------------------------------------------------------------- writing */

  private async assertAssignable(
    actor: CurrentUser,
    documentId: number | null,
    assigneeId: number | null,
  ): Promise<void> {
    if (assigneeId === null) return;
    const invalid = () =>
      badRequest('Zadatak se ne može dodijeliti tom korisniku', 'invalid_assignee');
    const [target] = await this.db
      .select({ disabledAt: users.disabledAt })
      .from(users)
      .where(eq(users.id, assigneeId));
    if (!target || target.disabledAt) throw invalid();
    if (documentId !== null) {
      const [member] = await this.db
        .select({ role: documentMembers.role })
        .from(documentMembers)
        .where(
          and(eq(documentMembers.documentId, documentId), eq(documentMembers.userId, assigneeId)),
        );
      if (!member) throw invalid();
    } else if (assigneeId !== actor.id && actor.role !== 'mentor' && actor.role !== 'admin') {
      // Only mentors and admins hand out personal tasks to other people.
      throw invalid();
    }
  }

  private static assertDates(startsAt: Date, dueAt: Date | null): void {
    if (dueAt && dueAt < startsAt) {
      throw badRequest('Rok ne može biti prije početka', 'due_before_start');
    }
  }

  async create(
    actor: CurrentUser,
    documentId: number | null,
    raw: CreateTaskRequest,
  ): Promise<Task> {
    const input = createTaskRequestSchema.parse(raw);
    if (documentId !== null) await this.documents.access(actor, documentId, 'create_task');
    await this.assertAssignable(actor, documentId, input.assignedTo);
    const startsAt = input.startsAt ? new Date(input.startsAt) : new Date();
    const dueAt = input.dueAt ? new Date(input.dueAt) : null;
    TasksService.assertDates(startsAt, dueAt);

    const [created] = await this.db
      .insert(tasks)
      .values({
        createdBy: actor.id,
        documentId,
        assignedTo: input.assignedTo,
        title: input.title,
        description: input.description,
        startsAt,
        dueAt,
      })
      .returning({ id: tasks.id });
    await this.audit.record({
      userId: actor.id,
      action: 'task.create',
      entityType: 'task',
      entityId: created!.id,
      metadata: { documentId, title: input.title, assignedTo: input.assignedTo },
    });
    return this.get(actor, created!.id);
  }

  async update(actor: CurrentUser, taskId: number, input: UpdateTaskRequest): Promise<Task> {
    const row = await this.findRow(actor, taskId);
    const task = row.task;
    const perms = this.permissions(actor, task, this.docPermissions(actor, row));
    const keys = Object.keys(input) as (keyof UpdateTaskRequest)[];
    if (keys.length === 0) return this.toTask(actor, row);
    const onlyStatus = keys.every((k) => k === 'status');
    if (!perms.edit && !(onlyStatus && perms.setStatus)) throw forbidden();

    if (input.assignedTo !== undefined && input.assignedTo !== task.assignedTo) {
      await this.assertAssignable(actor, task.documentId, input.assignedTo);
    }
    const startsAt = input.startsAt ? new Date(input.startsAt) : task.startsAt;
    const dueAt =
      input.dueAt === undefined ? task.dueAt : input.dueAt === null ? null : new Date(input.dueAt);
    TasksService.assertDates(startsAt, dueAt);

    const changes: Partial<typeof tasks.$inferInsert> = {};
    if (input.title !== undefined) changes.title = input.title;
    if (input.description !== undefined) changes.description = input.description;
    if (input.assignedTo !== undefined) changes.assignedTo = input.assignedTo;
    if (input.startsAt !== undefined) changes.startsAt = startsAt;
    if (input.dueAt !== undefined) changes.dueAt = dueAt;
    if (input.status !== undefined && input.status !== task.status) {
      changes.status = input.status;
      changes.closedAt = input.status === 'closed' ? new Date() : null;
    }
    if (Object.keys(changes).length > 0) {
      await this.db.update(tasks).set(changes).where(eq(tasks.id, taskId));
      await this.audit.record({
        userId: actor.id,
        action: onlyStatus
          ? `task.${input.status === 'closed' ? 'close' : 'reopen'}`
          : 'task.update',
        entityType: 'task',
        entityId: taskId,
        metadata: { documentId: task.documentId, fields: keys },
      });
    }
    return this.get(actor, taskId);
  }

  async delete(actor: CurrentUser, taskId: number): Promise<void> {
    const row = await this.findRow(actor, taskId);
    if (!this.permissions(actor, row.task, this.docPermissions(actor, row)).delete) {
      throw forbidden();
    }
    await this.db.delete(tasks).where(eq(tasks.id, taskId));
    await this.audit.record({
      userId: actor.id,
      action: 'task.delete',
      entityType: 'task',
      entityId: taskId,
      metadata: { documentId: row.task.documentId, title: row.task.title },
    });
  }
}
