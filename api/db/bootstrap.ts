import { z } from 'zod';
import { hashPassword } from '../auth';
import { connect } from './index';
import { reportError } from '../http';
import { audit, users } from './schema';

const env = z.object({ DATABASE_URL: z.url(), ADMIN_EMAIL: z.email().max(254), ADMIN_NAME: z.string().trim().min(2).max(100),
  ADMIN_PASSWORD: z.string().min(12).max(128) }).parse(process.env);
const { db, pool } = connect(env.DATABASE_URL);
try {
  const passwordHash = await hashPassword(env.ADMIN_PASSWORD);
  const created = await db.transaction(async tx => {
    const [user] = await tx.insert(users).values({ role: 'admin', email: env.ADMIN_EMAIL.toLowerCase(),
      name: env.ADMIN_NAME, passwordHash }).onConflictDoNothing({ target: users.email }).returning({ id: users.id });
    if (!user) return false;
    await tx.insert(audit).values({ actorId: user.id, action: 'user.bootstrapped', internal: true });
    return true;
  });
  if (created) console.log('Administrator created.');
  else {
    console.error('This email is already registered.');
    process.exitCode = 1;
  }
} catch (error) {
  reportError('Administrator setup failed', error);
  process.exitCode = 1;
} finally {
  await pool.end();
}
