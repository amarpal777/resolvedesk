import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { connect } from './index';
import { reportError } from '../http';

const databaseUrl = process.env.DATABASE_MIGRATION_URL || process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_MIGRATION_URL or DATABASE_URL is required');
const { db, pool } = connect(databaseUrl);
try {
  await migrate(db, { migrationsFolder: 'drizzle' });
} catch (error) {
  reportError('Database command failed', error);
  process.exitCode = 1;
} finally {
  await pool.end();
}
