import { loadConfig } from '../config/env.js';
import { createDatabase, runMigrations } from './client.js';

const config = loadConfig();
const handle = createDatabase(config.databaseUrl);
try {
  await runMigrations(handle.db);
  console.log('Database migrations applied.');
} finally {
  await handle.close();
}
