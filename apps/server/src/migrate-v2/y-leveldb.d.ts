// y-leveldb ships types its package.json "exports" does not expose; only what the migration uses.
declare module 'y-leveldb' {
  import type { Doc } from 'yjs';
  export class LeveldbPersistence {
    constructor(location: string);
    getYDoc(docName: string): Promise<Doc>;
    destroy(): Promise<void>;
  }
}
