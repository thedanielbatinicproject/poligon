import { createDatabase, runMigrations } from '../src/db/client.js';
import { TEST_DATABASE_URL } from './test-db.js';

/** Start every test run from an empty, fully migrated database. */
export default async function setup(): Promise<void> {
  const handle = createDatabase(TEST_DATABASE_URL);
  try {
    await handle.pool.query(
      'drop schema if exists public cascade; drop schema if exists drizzle cascade; create schema public;',
    );
    await runMigrations(handle.db);
  } finally {
    await handle.close();
  }
}
