import { and, asc, eq, isNull, lt, notInArray } from 'drizzle-orm';
import { Queue, Worker, type Job } from 'bullmq';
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

const minute = 60_000;
const demoBlockSeconds = 150;
const demoStalledInterval = 120_000;

class LowPollingWorker extends Worker {
  protected override getBlockTimeout(blockUntil: number) {
    const standardTimeout = super.getBlockTimeout(blockUntil);
    if (!blockUntil || standardTimeout <= 0) return standardTimeout;
    // Extend idle waits without sleeping past a known deadline. BullMQ still
    // wakes on queue markers and retains its blocking-connection watchdog.
    return Math.max(standardTimeout, Math.min(demoBlockSeconds, (blockUntil - Date.now()) / 1000));
  }
}

// Round deadlines up to a minute and keep past-due retries out of the current job slot.
export function nextSlaRunAt(deadline: number, now = Date.now()) {
  return Math.ceil((Math.max(deadline, now) + 1) / minute) * minute;
}

export async function startSlaWorker(redisUrl: string, db: Database, publish: Publish, reconcileMinutes = 1, lowPolling = false) {
  const url = new URL(redisUrl);
  const connection = { host: url.hostname.replace(/^\[|\]$/g, ''), family: 0, port: Number(url.port || 6379), username: url.username ? decodeURIComponent(url.username) : undefined,
    password: url.password ? decodeURIComponent(url.password) : undefined, db: Number(url.pathname.slice(1) || 0),
    tls: url.protocol === 'rediss:' ? {} : undefined, maxRetriesPerRequest: null };
  const options = { attempts: 5, backoff: { type: 'exponential', delay: 5000 }, removeOnComplete: 100, removeOnFail: 500 };
  const queue = new Queue('sla-monitor', { connection: { ...connection, maxRetriesPerRequest: 2 } });
  queue.on('error', error => reportError('SLA queue connection failed', error));
  const schedule = async (deadline: number) => {
    const now = Date.now();
    const runAt = nextSlaRunAt(deadline, now);
    await queue.add('ticket-deadline', {}, { ...options, jobId: 'deadline-' + runAt, delay: runAt - now, removeOnComplete: true });
  };
  const SlaWorker = lowPolling ? LowPollingWorker : Worker;
  const worker = new SlaWorker('sla-monitor', async (job: Job) => {
    await sweepSla(db, publish);
    if (job.name !== 'ticket-deadline') {
      await db.delete(sessions).where(lt(sessions.expiresAt, new Date()));
    }
    const [next] = await db.select({ dueAt: tickets.dueAt }).from(tickets)
      .where(and(isNull(tickets.escalatedAt), notInArray(tickets.status, terminalStatuses)))
      .orderBy(asc(tickets.dueAt)).limit(1);
    if (next) await schedule(next.dueAt.getTime());
  }, { connection, autorun: false, ...(lowPolling && { drainDelay: demoBlockSeconds, stalledInterval: demoStalledInterval }) });
  worker.on('failed', (job, error) => reportError('SLA job failed', error, { jobId: job?.id, attempts: job?.attemptsMade }));
  worker.on('error', error => reportError('SLA worker connection failed', error));
  try {
    await queue.upsertJobScheduler('resolution-deadlines', { every: reconcileMinutes * minute }, { name: 'check-deadlines', opts: options });
    await queue.add('startup-reconciliation', {}, options);
  } catch (error) {
    await Promise.allSettled([worker.close(), queue.close()]);
    throw error;
  }
  void worker.run().catch(error => reportError('SLA worker stopped', error));
  return { schedule, close: async () => { await worker.close(); await queue.close(); } };
}
