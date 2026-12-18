import type { V2Source } from './source.js';

type Closable = { close(): Promise<void> };

/**
 * The v2 editor wrote to the Y.Text "latex"; the v2 socket server seeded "codemirror" when it
 * loaded a document from MySQL. The editor's text wins.
 */
export async function openLiveText(
  dir: string,
): Promise<{ liveText: V2Source['liveText'] } & Closable> {
  const { LeveldbPersistence } = await import('y-leveldb');
  const persistence = new LeveldbPersistence(dir);
  // y-leveldb logs a failed open and returns null instead of throwing; check once up front.
  if ((await persistence.getAllDocNames()) === null) {
    await persistence.destroy().catch(() => {});
    throw new Error(
      `LevelDB u ${dir} se ne može otvoriti (greška je ispisana iznad). Najčešće ga drži stari socket server: provjeri s "fuser -v ${dir}/LOCK".`,
    );
  }
  return {
    async liveText(documentId) {
      const doc = await persistence.getYDoc(String(documentId));
      if (!doc) throw new Error(`LevelDB: dokument ${documentId} se ne može pročitati`);
      const text = doc.getText('latex').toString() || doc.getText('codemirror').toString();
      doc.destroy();
      return text.length ? text : null;
    },
    close: () => persistence.destroy(),
  };
}
