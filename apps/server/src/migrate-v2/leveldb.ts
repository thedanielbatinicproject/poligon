import { cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { V2Source } from './source.js';

type Closable = { close(): Promise<void> };

/**
 * The v2 LevelDB is read from a temporary copy: opening it in place needs write access (LevelDB
 * creates LOCK and log files) and would fail while anything else holds it. The copy needs only
 * read access and leaves the v2 data untouched.
 */
async function copyLevelDb(dir: string): Promise<string> {
  const copy = await mkdtemp(path.join(tmpdir(), 'poligon-v2-leveldb-'));
  try {
    await cp(dir, copy, {
      recursive: true,
      filter: (src) => path.basename(src) !== 'LOCK',
    });
    return copy;
  } catch (err) {
    await rm(copy, { recursive: true, force: true });
    const code = (err as NodeJS.ErrnoException).code ?? String(err);
    throw new Error(
      code === 'ENOENT'
        ? `LevelDB direktorij ${dir} ne postoji`
        : `LevelDB u ${dir} se ne može pročitati (${code}). Pokrenite naredbu kao korisnik koji smije čitati taj direktorij (npr. root).`,
    );
  }
}

/**
 * The v2 editor wrote to the Y.Text "latex"; the v2 socket server seeded "codemirror" when it
 * loaded a document from MySQL. The editor's text wins.
 */
export async function openLiveText(
  dir: string,
): Promise<{ liveText: V2Source['liveText'] } & Closable> {
  const copy = await copyLevelDb(dir);
  const { LeveldbPersistence } = await import('y-leveldb');
  const persistence = new LeveldbPersistence(copy);
  const close = async () => {
    await persistence.destroy().catch(() => {});
    await rm(copy, { recursive: true, force: true });
  };
  // y-leveldb logs a failed open and returns null instead of throwing; check once up front.
  if ((await persistence.getAllDocNames()) === null) {
    await close();
    throw new Error(`LevelDB u ${dir} se ne može otvoriti (greška je ispisana iznad).`);
  }
  return {
    async liveText(documentId) {
      const doc = await persistence.getYDoc(String(documentId));
      if (!doc) throw new Error(`LevelDB: dokument ${documentId} se ne može pročitati`);
      const text = doc.getText('latex').toString() || doc.getText('codemirror').toString();
      doc.destroy();
      return text.length ? text : null;
    },
    close,
  };
}
