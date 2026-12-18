// y-leveldb ships types its package.json "exports" does not expose; only what the migration uses.
declare module 'y-leveldb' {
  import type { Doc } from 'yjs';
  export class LeveldbPersistence {
    constructor(location: string);
    /** null when the database could not be read (y-leveldb logs the error). */
    getYDoc(docName: string): Promise<Doc | null>;
    getAllDocNames(): Promise<string[] | null>;
    storeUpdate(docName: string, update: Uint8Array): Promise<unknown>;
    destroy(): Promise<void>;
  }
}
