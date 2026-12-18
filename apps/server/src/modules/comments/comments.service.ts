import { and, asc, eq } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import {
  createCommentSchema,
  fileTextName,
  isEditableFileName,
  type CreateComment,
  type CurrentUser,
  type DocumentComment,
} from '@poligon/shared';
import type { Database } from '../../db/client.js';
import { documentComments, files, users } from '../../db/schema.js';
import { badRequest, forbidden, HttpError, notFound } from '../../http/errors.js';
import type { EventBus } from '../../realtime/events.js';
import type { AuditService } from '../audit/audit.service.js';
import type { DocumentsService } from '../documents/documents.service.js';
import { toPublicUser } from '../users/public-user.js';

/** The main text's name in the document's Y.Doc (see realtime/yjs-server.ts). */
const MAIN_TEXT = 'codemirror';

/**
 * Applies an accepted suggestion to the live text. Answers 'changed' when the anchored text is
 * no longer what the suggestion was made on (someone edited it meanwhile).
 */
export type LiveText = {
  replaceRange(
    documentId: number,
    textName: string,
    anchors: { start: string; end: string },
    expected: string,
    replacement: string,
  ): Promise<'ok' | 'changed'>;
};

type Row = typeof documentComments.$inferSelect;
type PublicRow = Parameters<typeof toPublicUser>[0];
const author = alias(users, 'author');
const resolver = alias(users, 'resolver');
const commentNotFound = () => notFound('Komentar nije pronađen', 'comment_not_found');

const userColumns = (t: typeof author | typeof resolver) => ({
  id: t.id,
  firstName: t.firstName,
  lastName: t.lastName,
  displayName: t.displayName,
  role: t.role,
  avatarUrl: t.avatarUrl,
  email: t.email,
});

export class CommentsService {
  private live: LiveText = { replaceRange: async () => 'changed' };

  constructor(
    private readonly db: Database,
    private readonly documents: DocumentsService,
    private readonly audit: AuditService,
    private readonly events: EventBus,
  ) {}

  setLiveText(live: LiveText): void {
    this.live = live;
  }

  private changed(documentId: number): void {
    this.events.publish({ type: 'document.comments_changed', documentId });
  }

  /** Every comment of a document, oldest first (the client groups them into threads). */
  async list(user: CurrentUser, documentId: number): Promise<DocumentComment[]> {
    await this.documents.access(user, documentId);
    const rows = await this.db
      .select({ c: documentComments, author: userColumns(author), resolver: userColumns(resolver) })
      .from(documentComments)
      .leftJoin(author, eq(author.id, documentComments.authorId))
      .leftJoin(resolver, eq(resolver.id, documentComments.resolvedBy))
      .where(eq(documentComments.documentId, documentId))
      .orderBy(asc(documentComments.createdAt), asc(documentComments.id));
    return rows.map((r) => ({
      id: r.c.id,
      documentId: r.c.documentId,
      fileId: r.c.fileId,
      parentId: r.c.parentId,
      author: r.author?.id ? toPublicUser(r.author as PublicRow, user.role) : null,
      body: r.c.body,
      anchorStart: r.c.anchorStart,
      anchorEnd: r.c.anchorEnd,
      quote: r.c.quote,
      suggestion: r.c.suggestion,
      state: r.c.state,
      resolvedBy: r.resolver?.id ? toPublicUser(r.resolver as PublicRow, user.role) : null,
      resolvedAt: r.c.resolvedAt?.toISOString() ?? null,
      createdAt: r.c.createdAt.toISOString(),
      updatedAt: r.c.updatedAt.toISOString(),
    }));
  }

  private async one(user: CurrentUser, documentId: number, id: number) {
    const all = await this.list(user, documentId);
    const found = all.find((c) => c.id === id);
    if (!found) throw commentNotFound();
    return found;
  }

  private async row(documentId: number, id: number): Promise<Row> {
    const [row] = await this.db
      .select()
      .from(documentComments)
      .where(and(eq(documentComments.id, id), eq(documentComments.documentId, documentId)));
    if (!row) throw commentNotFound();
    return row;
  }

  /** Start a thread on a range of the text (optionally suggesting a replacement). */
  async create(
    user: CurrentUser,
    documentId: number,
    input: CreateComment,
  ): Promise<DocumentComment> {
    await this.documents.access(user, documentId, 'comment');
    const c = createCommentSchema.parse(input);
    if (c.fileId !== null) {
      const [file] = await this.db
        .select({ name: files.originalName })
        .from(files)
        .where(and(eq(files.id, c.fileId), eq(files.documentId, documentId)));
      if (!file || !isEditableFileName(file.name)) {
        throw badRequest('Komentar se može dodati samo na tekstualnu datoteku', 'bad_file');
      }
    }
    const [row] = await this.db
      .insert(documentComments)
      .values({
        documentId,
        fileId: c.fileId,
        authorId: user.id,
        body: c.body,
        anchorStart: c.anchorStart,
        anchorEnd: c.anchorEnd,
        quote: c.quote,
        suggestion: c.suggestion,
      })
      .returning({ id: documentComments.id });
    this.changed(documentId);
    return this.one(user, documentId, row!.id);
  }

  async reply(
    user: CurrentUser,
    documentId: number,
    parentId: number,
    body: string,
  ): Promise<DocumentComment> {
    await this.documents.access(user, documentId, 'comment');
    const parent = await this.row(documentId, parentId);
    if (parent.parentId !== null) throw badRequest('Odgovara se na prvi komentar niti');
    const [row] = await this.db
      .insert(documentComments)
      .values({ documentId, fileId: parent.fileId, parentId, authorId: user.id, body })
      .returning({ id: documentComments.id });
    this.changed(documentId);
    return this.one(user, documentId, row!.id);
  }

  /** Only the author changes the wording of a comment. */
  async update(
    user: CurrentUser,
    documentId: number,
    id: number,
    body: string,
  ): Promise<DocumentComment> {
    await this.documents.access(user, documentId, 'comment');
    const row = await this.row(documentId, id);
    if (row.authorId !== user.id) throw forbidden('Možete mijenjati samo svoje komentare');
    if (row.suggestion !== null && row.state !== 'open') {
      throw badRequest('Riješen prijedlog se više ne mijenja');
    }
    await this.db.update(documentComments).set({ body }).where(eq(documentComments.id, id));
    this.changed(documentId);
    return this.one(user, documentId, id);
  }

  /** The author deletes their own comment; owners, mentors and admins delete any. */
  async delete(user: CurrentUser, documentId: number, id: number): Promise<void> {
    const access = await this.documents.access(user, documentId);
    const row = await this.row(documentId, id);
    const own = row.authorId === user.id && access.permissions.has('comment');
    if (!own && !access.permissions.has('moderate_comments')) {
      throw forbidden('Možete brisati samo svoje komentare');
    }
    await this.db.delete(documentComments).where(eq(documentComments.id, id));
    if (!own) {
      await this.audit.record({
        userId: user.id,
        action: 'comment.delete',
        entityType: 'document',
        entityId: documentId,
        metadata: { commentId: id },
      });
    }
    this.changed(documentId);
  }

  /** Close or reopen a thread: whoever started it, or anyone who may edit the text. */
  async setResolved(
    user: CurrentUser,
    documentId: number,
    id: number,
    resolved: boolean,
  ): Promise<DocumentComment> {
    const access = await this.documents.access(user, documentId);
    const row = await this.row(documentId, id);
    if (row.parentId !== null) throw badRequest('Rješava se cijela nit, ne odgovor');
    const allowed =
      access.permissions.has('edit_content') ||
      access.permissions.has('moderate_comments') ||
      (row.authorId === user.id && access.permissions.has('comment'));
    if (!allowed) throw forbidden();
    if (row.suggestion !== null && row.state !== 'open' && row.state !== 'resolved') {
      throw badRequest('Prijedlog je već prihvaćen ili odbijen');
    }
    await this.db
      .update(documentComments)
      .set(
        resolved
          ? { state: 'resolved', resolvedBy: user.id, resolvedAt: new Date() }
          : { state: 'open', resolvedBy: null, resolvedAt: null },
      )
      .where(eq(documentComments.id, id));
    this.changed(documentId);
    return this.one(user, documentId, id);
  }

  /** Accept a suggested change: the quoted text is replaced in the live document. */
  async accept(user: CurrentUser, documentId: number, id: number): Promise<DocumentComment> {
    await this.documents.access(user, documentId, 'edit_content');
    const row = await this.openSuggestion(documentId, id);
    const textName = row.fileId === null ? MAIN_TEXT : fileTextName(row.fileId);
    const result = await this.live.replaceRange(
      documentId,
      textName,
      { start: row.anchorStart!, end: row.anchorEnd! },
      row.quote ?? '',
      row.suggestion!,
    );
    if (result !== 'ok') {
      throw new HttpError(
        409,
        'Tekst se u međuvremenu promijenio, pa se prijedlog ne može primijeniti sam. Prepišite ga ručno ili ga odbijte.',
        'suggestion_stale',
      );
    }
    return this.finish(user, documentId, row, 'accepted');
  }

  /** Reject a suggestion (anyone who may edit the text, or its author withdrawing it). */
  async reject(user: CurrentUser, documentId: number, id: number): Promise<DocumentComment> {
    const access = await this.documents.access(user, documentId);
    const row = await this.openSuggestion(documentId, id);
    const allowed =
      access.permissions.has('edit_content') ||
      access.permissions.has('moderate_comments') ||
      row.authorId === user.id;
    if (!allowed) throw forbidden();
    return this.finish(user, documentId, row, 'rejected');
  }

  private async openSuggestion(documentId: number, id: number): Promise<Row> {
    const row = await this.row(documentId, id);
    if (row.suggestion === null || !row.anchorStart || !row.anchorEnd) {
      throw badRequest('Ovo nije prijedlog izmjene', 'not_suggestion');
    }
    if (row.state !== 'open') throw badRequest('Prijedlog je već riješen', 'already_resolved');
    return row;
  }

  private async finish(
    user: CurrentUser,
    documentId: number,
    row: Row,
    state: 'accepted' | 'rejected',
  ): Promise<DocumentComment> {
    await this.db
      .update(documentComments)
      .set({ state, resolvedBy: user.id, resolvedAt: new Date() })
      .where(eq(documentComments.id, row.id));
    await this.audit.record({
      userId: user.id,
      action: state === 'accepted' ? 'comment.accept' : 'comment.reject',
      entityType: 'document',
      entityId: documentId,
      metadata: {
        commentId: row.id,
        quote: (row.quote ?? '').slice(0, 200),
        suggestion: (row.suggestion ?? '').slice(0, 200),
      },
    });
    this.changed(documentId);
    return this.one(user, documentId, row.id);
  }
}
