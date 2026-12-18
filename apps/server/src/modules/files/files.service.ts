import { and, asc, eq } from 'drizzle-orm';
import { isEditableFileName, type CurrentUser, type DocumentFile } from '@poligon/shared';
import type { Database } from '../../db/client.js';
import { isUniqueViolation } from '../../db/errors.js';
import { files, users } from '../../db/schema.js';
import { HttpError, notFound } from '../../http/errors.js';
import type { EventBus } from '../../realtime/events.js';
import type { FileStorage } from '../../storage/storage.js';
import type { AuditService } from '../audit/audit.service.js';
import type { DocumentsService } from '../documents/documents.service.js';
import { publicUserColumns, toPublicUser } from '../users/public-user.js';
import { checkUpload, fileRule, sanitizeFilePath } from './file-rules.js';

type FileRow = typeof files.$inferSelect;

export type OpenedFile = { row: FileRow; stream: ReturnType<FileStorage['stream']> };

/**
 * Text files are edited live (see realtime/yjs-server.ts). When their content changes through
 * the API, the open editors must get it too.
 */
export type LiveFiles = {
  setText(documentId: number, fileId: number, text: string): Promise<void>;
  /** Write files edited live to storage now (before reading them). */
  flush(documentId: number): Promise<void>;
};

export class FilesService {
  constructor(
    private readonly db: Database,
    private readonly storage: FileStorage,
    private readonly documents: DocumentsService,
    private readonly audit: AuditService,
    private readonly events: EventBus,
  ) {}

  private changed(documentId: number): void {
    this.events.publish({ type: 'document.files_changed', documentId });
  }

  private live: LiveFiles = { setText: async () => {}, flush: async () => {} };

  setLiveFiles(live: LiveFiles): void {
    this.live = live;
  }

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
      editable: isEditableFileName(file.originalName),
    }));
  }

  /**
   * Add a file to a document. A file with the same (sanitized) name is a conflict unless
   * `replace` is set, in which case it is overwritten in place and keeps its id.
   */
  async upload(
    user: CurrentUser,
    documentId: number,
    upload: { originalName: string; data: Buffer; folder?: string; path?: boolean },
    replace = false,
  ): Promise<DocumentFile> {
    await this.documents.access(user, documentId, 'edit_content');
    const checked = await checkUpload(upload.originalName, upload.data, {
      folder: upload.folder,
      path: upload.path,
      allowEmpty: upload.path,
    });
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

    if (isEditableFileName(checked.name)) {
      await this.live.setText(documentId, fileId, upload.data.toString('utf8'));
    }
    await this.audit.record({
      userId: user.id,
      action: upload.path && !existing ? 'file.create' : existing ? 'file.replace' : 'file.upload',
      entityType: 'document',
      entityId: documentId,
      metadata: { fileId, name: checked.name, size: upload.data.length },
    });
    this.changed(documentId);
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

  /** A new text file (empty unless `content` is given), e.g. "poglavlja/uvod.tex". */
  createText(
    user: CurrentUser,
    documentId: number,
    name: string,
    content = '',
  ): Promise<DocumentFile> {
    if (!isEditableFileName(name)) {
      throw new HttpError(400, 'Nova datoteka mora biti tekstualna (.tex, .bib, …)', 'not_text');
    }
    return this.upload(user, documentId, {
      originalName: name,
      data: Buffer.from(content, 'utf8'),
      path: true,
    });
  }

  /** Rename or move a file. The type stays the same kind (a picture stays that picture). */
  async rename(
    user: CurrentUser,
    documentId: number,
    fileId: number,
    newName: string,
  ): Promise<DocumentFile> {
    await this.documents.access(user, documentId, 'edit_content');
    const row = await this.findFile(documentId, fileId);
    const name = sanitizeFilePath(newName);
    const rule = fileRule(name);
    const old = fileRule(row.originalName);
    if (!rule || !old || rule.binary !== old.binary || (rule.binary && rule.mime !== old.mime)) {
      throw new HttpError(400, 'Preimenovanje ne smije promijeniti vrstu datoteke', 'kind_change');
    }
    if (name !== row.originalName) {
      try {
        await this.db
          .update(files)
          .set({ originalName: name, kind: rule.kind, mimeType: rule.mime })
          .where(eq(files.id, row.id));
      } catch (err) {
        if (isUniqueViolation(err)) {
          throw new HttpError(409, `Datoteka ${name} već postoji`, 'file_exists');
        }
        throw err;
      }
      await this.audit.record({
        userId: user.id,
        action: 'file.rename',
        entityType: 'document',
        entityId: documentId,
        metadata: { fileId, from: row.originalName, name },
      });
      this.changed(documentId);
    }
    const all = await this.list(user, documentId);
    return all.find((f) => f.id === fileId)!;
  }

  async open(user: CurrentUser, documentId: number, fileId: number): Promise<OpenedFile> {
    await this.documents.access(user, documentId);
    await this.live.flush(documentId);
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
    this.changed(documentId);
  }
}
