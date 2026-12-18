import { asc, eq, sql } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import { auditLog, documentVersions, documentYjsUpdates, documents } from '../db/schema.js';

export type LiveTextDifference = {
  documentId: number;
  title: string;
  currentLength: number;
  liveLength: number;
  /** The document was edited in v3 after the migration (it has Yjs updates). */
  editedInV3: boolean;
};

/**
 * Compare each document with the text the v2 editor left in LevelDB and, with `apply`, take the
 * LevelDB text. The text being replaced is first saved as a version, so nothing is lost. The
 * server must be stopped while applying: an open editor room would write its text back.
 */
export async function restoreLiveText(opts: {
  db: Database;
  liveText: (documentId: number) => Promise<string | null>;
  apply: boolean;
}): Promise<LiveTextDifference[]> {
  const { db } = opts;
  const rows = await db
    .select({
      id: documents.id,
      title: documents.title,
      text: documents.latexContent,
      createdBy: documents.createdBy,
      updates: sql<number>`(select count(*)::int from ${documentYjsUpdates} where ${documentYjsUpdates.documentId} = ${documents.id})`,
    })
    .from(documents)
    .orderBy(asc(documents.id));

  const differences: LiveTextDifference[] = [];
  for (const row of rows) {
    const live = await opts.liveText(row.id);
    if (live === null || live === row.text) continue;
    differences.push({
      documentId: row.id,
      title: row.title,
      currentLength: row.text.length,
      liveLength: live.length,
      editedInV3: row.updates > 0,
    });
    if (!opts.apply) continue;

    await db.transaction(async (tx) => {
      const [{ next }] = (
        await tx.execute(
          sql`select coalesce(max(version_number), 0) + 1 as next from document_versions where document_id = ${row.id}`,
        )
      ).rows as [{ next: number }];
      await tx.insert(documentVersions).values({
        documentId: row.id,
        versionNumber: Number(next),
        createdBy: row.createdBy,
        latexSnapshot: row.text,
        label: 'Prije vraćanja teksta iz v2 editora',
      });
      await tx
        .update(documents)
        .set({ latexContent: live, updatedAt: new Date() })
        .where(eq(documents.id, row.id));
      // The editor room loads from these first; without them it starts from latex_content.
      await tx.delete(documentYjsUpdates).where(eq(documentYjsUpdates.documentId, row.id));
      await tx.insert(auditLog).values({
        action: 'system.restore_v2_text',
        entityType: 'document',
        entityId: row.id,
        metadata: { previousLength: row.text.length, newLength: live.length },
      });
    });
  }
  return differences;
}
