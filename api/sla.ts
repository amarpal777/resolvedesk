import { and, asc, eq, isNull, lt, notInArray } from 'drizzle-orm';
import { Queue, Worker } from 'bullmq';
import { terminalStatuses } from '../shared/domain';
import type { Database } from './db';
import { sessions, tickets, users } from './db/schema';
import { reportError } from './http';
import { recordTicketEvent, type Publish } from './ticket-events';

export async function sweepSla(db: Database, publish: Publish, now = new Date()) {
  const events = await db.transaction(async tx => {
    const candidates = await tx.select().from(tickets).where(and(lt(tickets.dueAt, now),
      isNull(tickets.escalatedAt), notInArray(tickets.status, terminalStatuses)))
      .orderBy(asc(tickets.dueAt)).limit(100).for('update', { skipLocked: true });
    if (!candidates.length) return [];
    const admins = await tx.select({ id: users.id }).from(users).where(and(eq(users.role, 'admin'), eq(users.active, true)));
    const events = [];
    for (const ticket of candidates) {
      await tx.update(tickets).set({ escalatedAt: now, updatedAt: now }).where(eq(tickets.id, ticket.id));
      events.push(await recordTicketEvent(tx, ticket, {
        action: 'sla.escalated', internal: true, message: 'Resolution SLA breached',
        details: { dueAt: ticket.dueAt.toISOString() }, additionalRecipients: admins.map(admin => admin.id),
      }));
    }
    return events;
  });
  for (const event of events) publish(event);
  return events.length;
}

export async function startSlaWorker(redisUrl: string, db: Database, publish: Publish) {
  const url = new URL(redisUrl);
  const connection = { host: url.hostname, port: Number(url.port || 6379), username: url.username ? decodeURIComponent(url.username) : undefined,
    password: url.password ? decodeURIComponent(url.password) : undefined, db: Number(url.pathname.slice(1) || 0),
    tls: url.protocol === 'rediss:' ? {} : undefined, maxRetriesPerRequest: null };
  const options = { attempts: 5, backoff: { type: 'exponential', delay: 5000 }, removeOnComplete: 100, removeOnFail: 500 };
  const queue = new Queue('sla-monitor', { connection: { ...connection, maxRetriesPerRequest: 2 } });
  queue.on('error', error => reportError('SLA queue connection failed', error));
  const worker = new Worker('sla-monitor', async () => {
    await sweepSla(db, publish);
    await db.delete(sessions).where(lt(sessions.expiresAt, new Date()));
  }, { connection, autorun: false });
  worker.on('failed', (job, error) => reportError('SLA job failed', error, { jobId: job?.id, attempts: job?.attemptsMade }));
  worker.on('error', error => reportError('SLA worker connection failed', error));
  try {
    await queue.upsertJobScheduler('resolution-deadlines', { every: 60_000 }, { name: 'check-deadlines', opts: options });
  } catch (error) {
    await Promise.allSettled([worker.close(), queue.close()]);
    throw error;
  }
  void worker.run().catch(error => reportError('SLA worker stopped', error));
  return async () => { await worker.close(); await queue.close(); };
}
