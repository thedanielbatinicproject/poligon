/** Rows as v2's MySQL returns them (dates as "YYYY-MM-DD HH:MM:SS" strings). */
export type V2Row = Record<string, unknown>;

export const V2_TABLES = [
  'users',
  'local_users',
  'document_types',
  'documents',
  'document_editors',
  'document_versions',
  'workflow_history',
  'file_uploads',
  'tasks',
  'messages',
  'audit_log',
] as const;
export type V2Table = (typeof V2_TABLES)[number];

/** Where the migration reads v2 data from; the CLI backs it with MySQL and the v2 folders. */
export interface V2Source {
  rows(table: V2Table): Promise<V2Row[]>;
  /** A file under the v2 backend directory (uploads, compiled PDFs); null if it is missing. */
  readFile(relativePath: string): Promise<Buffer | null>;
  /** The live editor text from the v2 socket server's LevelDB, if it was given. */
  liveText(documentId: number): Promise<string | null>;
}
