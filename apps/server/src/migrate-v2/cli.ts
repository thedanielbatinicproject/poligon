/**
 * Copy a v2 Poligon (MySQL + uploads + the socket server's LevelDB) into an empty v3 database.
 *
 *   V2_DATABASE_URL=mysql://user:pass@127.0.0.1:3306/poligon \
 *   V2_BACKEND_DIR=/path/to/v2/backend \
 *   V2_YJS_DIR=/path/to/v2/socket/yjs-data \
 *   pnpm --filter @poligon/server migrate:v2 -- --dry-run
 *
 * DATABASE_URL and STORAGE_DIR are the v3 ones, from the usual .env. Run it with the v2 socket
 * server stopped: LevelDB allows one process at a time.
 */
import fs from 'node:fs/promises';
import mysql from 'mysql2/promise';
import { loadConfig } from '../config/env.js';
import { createDatabase } from '../db/client.js';
import { FileStorage } from '../storage/storage.js';
import { resolveUnder } from './paths.js';
import { migrateV2 } from './run.js';
import { V2_TABLES, type V2Row, type V2Source, type V2Table } from './source.js';

type Closable = { close(): Promise<void> };

async function openLiveText(dir: string): Promise<{ liveText: V2Source['liveText'] } & Closable> {
  const { LeveldbPersistence } = await import('y-leveldb');
  const persistence = new LeveldbPersistence(dir);
  return {
    async liveText(documentId) {
      const doc = await persistence.getYDoc(String(documentId));
      const text = doc.getText('codemirror').toString();
      doc.destroy();
      return text.length ? text : null;
    },
    close: () => persistence.destroy(),
  };
}

async function main(): Promise<void> {
  const args = new Set(process.argv.slice(2));
  const dryRun = args.has('--dry-run');
  const v2Url = process.env.V2_DATABASE_URL;
  const backendDir = process.env.V2_BACKEND_DIR;
  if (!v2Url || !backendDir) {
    throw new Error('Postavi V2_DATABASE_URL i V2_BACKEND_DIR (vidi komentar na vrhu cli.ts).');
  }
  const yjsDir = process.env.V2_YJS_DIR;
  const timeZone = process.env.V2_TIMEZONE ?? 'Europe/Zagreb';
  new Intl.DateTimeFormat('en', { timeZone }); // throws early on an unknown zone

  const config = loadConfig();
  const mysqlConn = await mysql.createConnection({
    uri: v2Url,
    dateStrings: true,
    charset: 'utf8mb4',
  });
  const live = yjsDir ? await openLiveText(yjsDir) : null;
  const target = createDatabase(config.databaseUrl);
  const storage = new FileStorage(config.storageDir);
  await storage.init();

  const source: V2Source = {
    async rows(table: V2Table): Promise<V2Row[]> {
      if (!V2_TABLES.includes(table)) throw new Error(`Nepoznata tablica ${table}`);
      const [rows] = await mysqlConn.query(`SELECT * FROM \`${table}\``);
      return rows as V2Row[];
    },
    async readFile(relativePath) {
      const file = resolveUnder(backendDir, relativePath);
      if (!file) return null;
      return fs.readFile(file).catch(() => null);
    },
    liveText: (id) => (live ? live.liveText(id) : Promise.resolve(null)),
  };

  try {
    const report = await migrateV2({
      db: target.db,
      storage,
      source,
      timeZone,
      dryRun,
      log: (line) => console.log(line),
    });
    console.log(dryRun ? '\nPROBA (ništa nije spremljeno):' : '\nMigracija gotova:');
    for (const [table, n] of Object.entries(report.counts))
      console.log(`  ${table.padEnd(26)} ${n}`);
    if (report.notes.length) {
      console.log(`\nNapomene (${report.notes.length}):`);
      for (const note of report.notes) console.log(`  - ${note}`);
    }
    if (!yjsDir) console.log('\nV2_YJS_DIR nije zadan: tekst dokumenata uzet je samo iz MySQL-a.');
  } finally {
    await mysqlConn.end();
    await live?.close();
    await target.close();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
