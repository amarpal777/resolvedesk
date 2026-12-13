import 'dotenv/config';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import * as schema from './schema';
import { reportError } from '../http';

export function connect(url: string) {
  const pool = new pg.Pool({ connectionString: url, max: 10, statement_timeout: 10000, connectionTimeoutMillis: 5000 });
  pool.on('error', error => reportError('PostgreSQL idle connection error', error));
  return { pool, db: drizzle(pool, { schema }) };
}
export type Database = ReturnType<typeof connect>['db'];
export type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
