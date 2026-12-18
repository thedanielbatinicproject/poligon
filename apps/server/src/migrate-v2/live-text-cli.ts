/**
 * After a migration: compare documents with the text the v2 editor left in LevelDB.
 *
 *   V2_YJS_DIR=<v2 socket>/yjs-data node --env-file=.env dist/migrate-v2/live-text-cli.js
 *   ... --apply    (with the server stopped) take the LevelDB text; the old text becomes a version
 */
import { loadConfig } from '../config/env.js';
import { createDatabase } from '../db/client.js';
import { openLiveText } from './leveldb.js';
import { restoreLiveText } from './live-text.js';

async function main(): Promise<void> {
  const apply = process.argv.includes('--apply');
  const dir = process.env.V2_YJS_DIR;
  if (!dir) throw new Error('Postavi V2_YJS_DIR (direktorij yjs-data starog socket servera).');
  const config = loadConfig();

  if (apply) {
    const running = await fetch(`http://127.0.0.1:${config.port}/api/health`, {
      signal: AbortSignal.timeout(2000),
    }).then(
      () => true,
      () => false,
    );
    if (running) {
      throw new Error(
        'Server radi. Zaustavi ga (systemctl stop poligon), pokreni ovo, pa ga pokreni.',
      );
    }
  }

  const live = await openLiveText(dir);
  const target = createDatabase(config.databaseUrl);
  try {
    const diffs = await restoreLiveText({ db: target.db, liveText: live.liveText, apply });
    if (!diffs.length) {
      console.log('Svi dokumenti već imaju tekst iz v2 editora. Nema ništa za napraviti.');
      return;
    }
    console.log(apply ? 'Vraćen tekst iz v2 editora:' : 'Razlikuju se (ništa nije promijenjeno):');
    for (const d of diffs) {
      console.log(
        `  - dokument ${d.documentId} "${d.title}": sada ${d.currentLength} znakova, u v2 editoru ${d.liveLength}` +
          (d.editedInV3 ? ' (UREĐIVAN u v3 nakon migracije)' : ''),
      );
    }
    if (apply) console.log('\nDosadašnji tekst svakog dokumenta spremljen je kao verzija.');
    else console.log('\nZa vraćanje: zaustavi server i pokreni isto s --apply.');
  } finally {
    await live.close();
    await target.close();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
