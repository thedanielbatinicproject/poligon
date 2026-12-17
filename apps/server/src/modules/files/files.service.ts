import { and, asc, eq } from 'drizzle-orm';
import type { CurrentUser, DocumentFile } from '@poligon/shared';
import type { Database } from '../../db/client.js';
import { isUniqueViolation } from '../../db/errors.js';
import { files, users } from '../../db/schema.js';
import { HttpError, notFound } from '../../http/errors.js';
import type { FileStorage } from '../../storage/storage.js';
import type { AuditService } from '../audit/audit.service.js';
import type { DocumentsService } from '../documents/documents.service.js';
import { publicUserColumns, toPublicUser } from '../users/public-user.js';
import { checkUpload } from './file-rules.js';

type FileRow = typeof files.$inferSelect;

export type OpenedFile = { row: FileRow; stream: ReturnType<FileStorage['stream']> };

export class FilesService {
  constructor(
    private readonly db: Database,
    private readonly storage: FileStorage,
    private readonly documents: DocumentsService,
    private readonly audit: AuditService,
  ) {}

  private url(documentId: number, fileId: number): string {
    return `/api/documents/${documentId}/files/${fileId}`;
  }

  async list(user: CurrentUser, documentId: number): Promise<DocumentFile[]> {
    await this.documents.access(user, documentId);
    const rows = await this.db
      .select({ file: files, uploader: publicUserColumns })
      .from(files)
      .innerJoin(users, eq(users.id, files.uploadedBy))
      .where(eq(files.documentId, documentId))
      .orderBy(asc(files.originalName));
    return rows.map(({ file, uploader }) => ({
      id: file.id,
      name: file.originalName,
      kind: file.kind,
      mimeType: file.mimeType,
      sizeBytes: file.sizeBytes,
      uploadedBy: toPublicUser(uploader, user.role),
      createdAt: file.createdAt.toISOString(),
      url: this.url(documentId, file.id),
    }));
  }

  /**
   * Add a file to a document. A file with the same (sanitized) name is a conflict unless
   * `replace` is set, in which case it is overwritten in place and keeps its id.
   */
  async upload(
    user: CurrentUser,
    documentId: number,
    upload: { originalName: string; data: Buffer },
    replace = false,
  ): Promise<DocumentFile> {
    await this.documents.access(user, documentId, 'edit_content');
    const checked = await checkUpload(upload.originalName, upload.data);
    const key = await this.storage.save(upload.data, checked.extension);

    const [existing] = await this.db
      .select()
      .from(files)
      .where(and(eq(files.documentId, documentId), eq(files.originalName, checked.name)));
    if (existing && !replace) {
      await this.storage.remove(key);
      throw new HttpError(409, `Datoteka ${checked.name} već postoji`, 'file_exists');
    }

    let fileId: number;
    try {
      if (existing) {
        await this.db
          .update(files)
          .set({
            storageKey: key,
            mimeType: checked.mimeType,
            kind: checked.kind,
            sizeBytes: upload.data.length,
            uploadedBy: user.id,
            createdAt: new Date(),
          })
          .where(eq(files.id, existing.id));
        await this.storage.remove(existing.storageKey);
        fileId = existing.id;
      } else {
        const [row] = await this.db
          .insert(files)
          .values({
            documentId,
            uploadedBy: user.id,
            storageKey: key,
            originalName: checked.name,
            mimeType: checked.mimeType,
            kind: checked.kind,
            sizeBytes: upload.data.length,
          })
          .returning({ id: files.id });
        fileId = row!.id;
      }
    } catch (err) {
      await this.storage.remove(key);
      if (isUniqueViolation(err)) {
        throw new HttpError(409, `Datoteka ${checked.name} već postoji`, 'file_exists');
      }
      throw err;
    }

    await this.audit.record({
      userId: user.id,
      action: existing ? 'file.replace' : 'file.upload',
      entityType: 'document',
      entityId: documentId,
      metadata: { fileId, name: checked.name, size: upload.data.length },
    });
    const all = await this.list(user, documentId);
    return all.find((f) => f.id === fileId)!;
  }

  private async findFile(documentId: number, fileId: number): Promise<FileRow> {
    const [row] = await this.db
      .select()
      .from(files)
      .where(and(eq(files.id, fileId), eq(files.documentId, documentId)));
    if (!row) throw notFound('Datoteka nije pronađena');
    return row;
  }

  async open(user: CurrentUser, documentId: number, fileId: number): Promise<OpenedFile> {
    await this.documents.access(user, documentId);
    const row = await this.findFile(documentId, fileId);
    if (!(await this.storage.exists(row.storageKey))) throw notFound('Datoteka nije pronađena');
    return { row, stream: this.storage.stream(row.storageKey) };
  }

  async delete(user: CurrentUser, documentId: number, fileId: number): Promise<void> {
    await this.documents.access(user, documentId, 'edit_content');
    const row = await this.findFile(documentId, fileId);
    await this.db.delete(files).where(eq(files.id, row.id));
    await this.storage.remove(row.storageKey);
    await this.audit.record({
      userId: user.id,
      action: 'file.delete',
      entityType: 'document',
      entityId: documentId,
      metadata: { fileId, name: row.originalName },
    });
  }
}
