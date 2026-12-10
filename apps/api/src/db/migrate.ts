import { fileURLToPath } from 'node:url';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { db, pool } from './client.js';
import { logger } from '../lib/logger.js';

const migrationsFolder = fileURLToPath(new URL('../../drizzle', import.meta.url));

/** Runs on every API start: idempotent, and the app never serves requests against an old schema. */
export async function runMigrations() {
  const started = Date.now();
  // Extensions must exist before the generated migrations reference vector/citext types.
  await pool.query('CREATE EXTENSION IF NOT EXISTS vector; CREATE EXTENSION IF NOT EXISTS citext;');
  await migrate(db, { migrationsFolder });
  logger.info({ ms: Date.now() - started }, 'migrations applied');
}
