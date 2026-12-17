import { asc, eq } from 'drizzle-orm';
import {
  documentTypeInputSchema,
  type DocumentType,
  type DocumentTypeInput,
} from '@poligon/shared';
import type { Database } from '../../db/client.js';
import { documentTypes } from '../../db/schema.js';
import { HttpError, notFound } from '../../http/errors.js';
import type { AuditService } from '../audit/audit.service.js';

function pgCode(err: unknown): string | undefined {
  for (const c of [err, (err as { cause?: unknown })?.cause]) {
    if (c && typeof c === 'object' && 'code' in c && typeof c.code === 'string') return c.code;
  }
  return undefined;
}

const nameTaken = () =>
  new HttpError(409, 'Vrsta dokumenta s tim nazivom već postoji', 'type_name_taken');

export class DocumentTypesService {
  constructor(
    private readonly db: Database,
    private readonly audit: AuditService,
  ) {}

  async list(): Promise<DocumentType[]> {
    return this.db.select().from(documentTypes).orderBy(asc(documentTypes.name));
  }

  async create(actorId: number, input: DocumentTypeInput): Promise<DocumentType> {
    const data = documentTypeInputSchema.parse(input);
    try {
      const [created] = await this.db.insert(documentTypes).values(data).returning();
      if (!created) throw new Error('Insert returned no row');
      await this.audit.record({
        userId: actorId,
        action: 'document_type.create',
        entityType: 'document_type',
        entityId: created.id,
      });
      return created;
    } catch (err) {
      if (pgCode(err) === '23505') throw nameTaken();
      throw err;
    }
  }

  async update(actorId: number, id: number, input: DocumentTypeInput): Promise<DocumentType> {
    const data = documentTypeInputSchema.parse(input);
    try {
      const [updated] = await this.db
        .update(documentTypes)
        .set(data)
        .where(eq(documentTypes.id, id))
        .returning();
      if (!updated) throw notFound('Vrsta dokumenta nije pronađena');
      await this.audit.record({
        userId: actorId,
        action: 'document_type.update',
        entityType: 'document_type',
        entityId: id,
      });
      return updated;
    } catch (err) {
      if (pgCode(err) === '23505') throw nameTaken();
      throw err;
    }
  }

  async delete(actorId: number, id: number): Promise<void> {
    try {
      const deleted = await this.db
        .delete(documentTypes)
        .where(eq(documentTypes.id, id))
        .returning();
      if (deleted.length === 0) throw notFound('Vrsta dokumenta nije pronađena');
    } catch (err) {
      if (pgCode(err) === '23503') {
        throw new HttpError(409, 'Vrsta se koristi u postojećim dokumentima', 'type_in_use');
      }
      throw err;
    }
    await this.audit.record({
      userId: actorId,
      action: 'document_type.delete',
      entityType: 'document_type',
      entityId: id,
    });
  }
}
