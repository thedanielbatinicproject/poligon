import { eq } from 'drizzle-orm';
import {
  documentViewStateSchema,
  MAX_REMEMBERED_DOCUMENTS,
  type DocumentViewState,
  type UpdatePreferencesRequest,
  type UserPreferences,
} from '@poligon/shared';
import type { Database } from '../../db/client.js';
import { documents, userPreferences } from '../../db/schema.js';

type StoredView = DocumentViewState & { at: number };
type StoredEditorState = { documents?: Record<string, unknown> };

/** Remembered positions as stored; anything malformed is dropped rather than trusted. */
function storedDocuments(editorState: unknown): Record<string, StoredView> {
  const raw = (editorState as StoredEditorState | null)?.documents;
  const out: Record<string, StoredView> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [id, value] of Object.entries(raw)) {
    const parsed = documentViewStateSchema.safeParse(value);
    if (!/^\d+$/.test(id) || !parsed.success) continue;
    const at = (value as { at?: unknown }).at;
    out[id] = { ...parsed.data, at: typeof at === 'number' ? at : 0 };
  }
  return out;
}

/** UI state per user (last page, last document, cursor per document), shared across devices. */
export class PreferencesService {
  constructor(private readonly db: Database) {}

  async get(userId: number): Promise<UserPreferences> {
    const [row] = await this.db
      .select()
      .from(userPreferences)
      .where(eq(userPreferences.userId, userId));
    const docs: Record<string, DocumentViewState> = {};
    for (const [id, { at: _at, ...state }] of Object.entries(storedDocuments(row?.editorState))) {
      docs[id] = state;
    }
    return {
      lastRoute: row?.lastRoute ?? null,
      lastDocumentId: row?.lastDocumentId ?? null,
      documents: docs,
    };
  }

  async update(userId: number, input: UpdatePreferencesRequest): Promise<void> {
    if (Object.keys(input).length === 0) return;
    await this.db.transaction(async (tx) => {
      await tx.insert(userPreferences).values({ userId }).onConflictDoNothing();
      const [row] = await tx
        .select()
        .from(userPreferences)
        .where(eq(userPreferences.userId, userId))
        .for('update');
      const set: Partial<typeof userPreferences.$inferInsert> = {};
      if (input.lastRoute !== undefined) set.lastRoute = input.lastRoute;
      if (input.lastDocumentId !== undefined) {
        let id = input.lastDocumentId;
        if (id !== null) {
          const [doc] = await tx
            .select({ id: documents.id })
            .from(documents)
            .where(eq(documents.id, id));
          id = doc ? id : null;
        }
        set.lastDocumentId = id;
      }
      if (input.document) {
        const key = String(input.document.documentId);
        const { [key]: _old, ...others } = storedDocuments(row?.editorState);
        // The document just saved always stays; the oldest of the rest are dropped.
        const kept = Object.entries(others)
          .sort(([, a], [, b]) => b.at - a.at)
          .slice(0, MAX_REMEMBERED_DOCUMENTS - 1);
        const current: StoredView = { ...input.document.state, at: Date.now() };
        set.editorState = { documents: Object.fromEntries([[key, current], ...kept]) };
      }
      await tx.update(userPreferences).set(set).where(eq(userPreferences.userId, userId));
    });
  }
}
