import { terminalStatuses } from '../shared/domain';
import { inArray } from 'drizzle-orm';
import type { Transaction } from './db';
import { audit, notifications, users } from './db/schema';
import type { tickets } from './db/schema';

type Ticket = typeof tickets.$inferSelect;
export type TicketEvent = { ticketId: number; requesterId: string; internal: boolean; recipients: string[]; deadline?: number };
export type Publish = (event: TicketEvent) => void;

export async function recordTicketEvent(tx: Transaction, ticket: Ticket, event: {
  action: string; actorId?: string; details?: Record<string, unknown>; message: string;
  internal?: boolean; additionalRecipients?: string[];
}): Promise<TicketEvent> {
  await tx.insert(audit).values({ ticketId: ticket.id, action: event.action, actorId: event.actorId, details: event.details, internal: event.internal });
  const ids = new Set([ticket.assigneeId, ...(event.additionalRecipients ?? []), ...(event.internal ? [] : [ticket.requesterId])]);
  const candidates = [...ids].filter((id): id is string => Boolean(id) && id !== event.actorId);
  const recipients = candidates.length
    ? (await tx.select({ id: users.id, role: users.role, active: users.active }).from(users).where(inArray(users.id, candidates)))
      .filter(user => user.active && (!event.internal || user.role !== 'employee')).map(user => user.id)
    : [];
  if (recipients.length) await tx.insert(notifications).values(recipients.map(userId => ({ userId, ticketId: ticket.id, message: event.message, internal: event.internal })));
  const schedulesDeadline = (event.action === 'ticket.created' || event.action === 'ticket.updated')
    && !ticket.escalatedAt && !terminalStatuses.includes(ticket.status);
  return { ticketId: ticket.id, requesterId: ticket.requesterId, internal: event.internal ?? false, recipients,
    deadline: schedulesDeadline ? ticket.dueAt.getTime() : undefined };
}
