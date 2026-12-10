import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { config } from '../config.js';
import * as schema from './schema.js';

/**
 * The raw database handle. Only the DAL (src/dal), the job worker and migrations may import this —
 * routes are blocked from it by an ESLint rule so user scoping can't be bypassed.
 */
export const pool = new pg.Pool({ connectionString: config.DATABASE_URL, max: 10 });
export const db = drizzle(pool, { schema });
export type Db = typeof db;
/** A transaction handle has the same query API as `db`. */
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
export type DbOrTx = Db | Tx;
