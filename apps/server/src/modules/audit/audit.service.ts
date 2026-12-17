import type { Database } from '../../db/client.js';
import { auditLog } from '../../db/schema.js';

export type AuditEvent = {
  userId: number | null;
  action: string;
  entityType: 'document' | 'user' | 'document_type' | 'file' | 'task';
  entityId: number | null;
  metadata?: Record<string, unknown>;
};

export class AuditService {
  constructor(private readonly db: Database) {}

  async record(event: AuditEvent): Promise<void> {
    await this.db.insert(auditLog).values({ ...event, metadata: event.metadata ?? null });
  }
}
