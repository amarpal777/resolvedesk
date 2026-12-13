import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { connect } from './index';
import { reportError } from '../http';

if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
const { db, pool } = connect(process.env.DATABASE_URL);
try {
  await migrate(db, { migrationsFolder: 'drizzle' });
} catch (error) {
  reportError('Database command failed', error);
  process.exitCode = 1;
} finally {
  await pool.end();
}
