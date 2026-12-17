import { and, desc, eq, sql } from 'drizzle-orm';
import type {
  CurrentUser,
  DocumentDetail,
  DocumentVersion,
  DocumentVersionDetail,
} from '@poligon/shared';
import type { Database } from '../../db/client.js';
import { documents, documentVersions, users } from '../../db/schema.js';
import { notFound } from '../../http/errors.js';
import type { FileStorage } from '../../storage/storage.js';
import type { AuditService } from '../audit/audit.service.js';
import type { DocumentsService } from '../documents/documents.service.js';
import { publicUserColumns, toPublicUser } from '../users/public-user.js';

type VersionRow = typeof documentVersions.$inferSelect;

export class VersionsService {
  constructor(
    private readonly db: Database,
    private readonly storage: FileStorage,
    private readonly documents: DocumentsService,
    private readonly audit: AuditService,
  ) {}

  private select() {
    return this.db
      .select({ version: documentVersions, author: publicUserColumns })
      .from(documentVersions)
      .innerJoin(users, eq(users.id, documentVersions.createdBy));
  }

  private toVersion(
    viewer: CurrentUser,
    row: { version: VersionRow; author: Parameters<typeof toPublicUser>[0] },
  ): DocumentVersion {
    const v = row.version;
    return {
      id: v.id,
      versionNumber: v.versionNumber,
      label: v.label,
      createdBy: toPublicUser(row.author, viewer.role),
      createdAt: v.createdAt.toISOString(),
      hasPdf: v.pdfStorageKey !== null,
    };
  }

  async list(user: CurrentUser, documentId: number): Promise<DocumentVersion[]> {
    await this.documents.access(user, documentId);
    const rows = await this.select()
      .where(eq(documentVersions.documentId, documentId))
      .orderBy(desc(documentVersions.versionNumber));
    return rows.map((r) => this.toVersion(user, r));
  }

  private async findRow(documentId: number, versionId: number) {
    const [row] = await this.select().where(
      and(eq(documentVersions.id, versionId), eq(documentVersions.documentId, documentId)),
    );
    if (!row) throw notFound('Verzija nije pronađena');
    return row;
  }

  async get(
    user: CurrentUser,
    documentId: number,
    versionId: number,
  ): Promise<DocumentVersionDetail> {
    await this.documents.access(user, documentId);
    const row = await this.findRow(documentId, versionId);
    return { ...this.toVersion(user, row), latexSnapshot: row.version.latexSnapshot };
  }

  /**
   * Save the document's current text as the next numbered version. `pdf`, when given, is the
   * compiled output of exactly that text (attached by the render service in phase 5).
   */
  async create(
    user: CurrentUser,
    documentId: number,
    label: string | null,
    pdf?: Buffer,
  ): Promise<DocumentVersion> {
    await this.documents.access(user, documentId, 'create_version');
    const pdfKey = pdf ? await this.storage.save(pdf, '.pdf') : null;
    try {
      const versionId = await this.db.transaction(async (tx) => {
        // Lock the document row so concurrent saves get distinct version numbers.
        const [doc] = await tx
          .select({ latexContent: documents.latexContent })
          .from(documents)
          .where(eq(documents.id, documentId))
          .for('update');
        if (!doc) throw notFound('Dokument nije pronađen');
        const [max] = await tx
          .select({ n: sql<number>`coalesce(max(${documentVersions.versionNumber}), 0)::int` })
          .from(documentVersions)
          .where(eq(documentVersions.documentId, documentId));
        const [created] = await tx
          .insert(documentVersions)
          .values({
            documentId,
            versionNumber: (max?.n ?? 0) + 1,
            createdBy: user.id,
            latexSnapshot: doc.latexContent,
            label,
            pdfStorageKey: pdfKey,
          })
          .returning({ id: documentVersions.id });
        return created!.id;
      });
      await this.audit.record({
        userId: user.id,
        action: 'document.version',
        entityType: 'document',
        entityId: documentId,
        metadata: { versionId, label },
      });
      return this.toVersion(user, await this.findRow(documentId, versionId));
    } catch (err) {
      await this.storage.remove(pdfKey);
      throw err;
    }
  }

  /** Put a version's text back as the document's current text. */
  async restore(user: CurrentUser, documentId: number, versionId: number): Promise<DocumentDetail> {
    await this.documents.access(user, documentId, 'edit_content');
    const row = await this.findRow(documentId, versionId);
    await this.db
      .update(documents)
      .set({ latexContent: row.version.latexSnapshot })
      .where(eq(documents.id, documentId));
    await this.audit.record({
      userId: user.id,
      action: 'document.restore_version',
      entityType: 'document',
      entityId: documentId,
      metadata: { versionId, versionNumber: row.version.versionNumber },
    });
    return this.documents.get(user, documentId);
  }

  async openPdf(user: CurrentUser, documentId: number, versionId: number) {
    await this.documents.access(user, documentId);
    const row = await this.findRow(documentId, versionId);
    const key = row.version.pdfStorageKey;
    if (!key || !(await this.storage.exists(key))) throw notFound('Ova verzija nema PDF');
    return { versionNumber: row.version.versionNumber, stream: this.storage.stream(key) };
  }
}
