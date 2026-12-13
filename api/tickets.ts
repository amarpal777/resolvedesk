import { basename } from 'node:path';
import { Router } from 'express';
import { alias } from 'drizzle-orm/pg-core';
import { and, asc, count, desc, eq, ilike, isNull, lt, not, notInArray, or, sql } from 'drizzle-orm';
import multer from 'multer';
import { z } from 'zod';
import { canReadTicket, categories, defaultSla, priorities, slaDue, statuses, terminalStatuses, transitions } from '../shared/domain';
import type { Database, Transaction } from './db';
import { attachments, audit, comments, settings, tickets, users } from './db/schema';
import { contains, HttpError, longText, pagination, search, staff, ticketId, title, uuid, type Actor } from './http';
import { recordTicketEvent, type Publish } from './ticket-events';

const requester = alias(users, 'requester');
const assignee = alias(users, 'assignee');
const createInput = z.object({ title, description: longText, category: z.enum(categories), priority: z.enum(priorities).default('medium') });
const patchInput = createInput.partial().extend({ status: z.enum(statuses).optional(), assigneeId: uuid.nullable().optional(), resolution: longText.optional() })
  .refine(input => Object.keys(input).length > 0, 'Provide at least one change');
const filters = z.object({ ...pagination, q: search, status: z.enum(statuses).optional(), priority: z.enum(priorities).optional(),
  category: z.enum(categories).optional(), assignment: z.enum(['mine', 'unassigned']).optional(),
  overdue: z.enum(['true', 'false']).optional(), sort: z.enum(['updated', 'newest', 'oldest', 'priority', 'sla']).default('updated') });
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 0, parts: 2 } });
const fileMetadata = { id: attachments.id, name: attachments.name, size: attachments.size, mimeType: attachments.mimeType, createdAt: attachments.createdAt };

async function readable(db: Database | Transaction, id: number, actor: Actor, lock = false) {
  const query = db.select().from(tickets).where(eq(tickets.id, id));
  const [ticket] = lock ? await query.for('update') : await query;
  if (!ticket || !canReadTicket(actor.role, actor.id, ticket.requesterId)) throw new HttpError(404, 'Ticket not found');
  return ticket;
}

function fileType(buffer: Buffer) {
  if (buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png';
  if (buffer.subarray(0, 3).equals(Buffer.from([255, 216, 255]))) return 'image/jpeg';
  if (buffer.subarray(0, 5).toString('ascii') === '%PDF-') return 'application/pdf';
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    // Reject binary control characters without materialising each character of the upload.
    if (text && !/[^\P{Cc}\t\r\n]/u.test(text)) return 'text/plain';
  } catch { /* Rejected below. */ }
  throw new HttpError(415, 'Use a PNG, JPEG, PDF or UTF-8 text file');
}

export function ticketRoutes(db: Database, publish: Publish) {
  const router = Router();
  router.get('/', async (req, res) => {
    const f = filters.parse(req.query);
    const number = f.q?.match(/^(?:RD-)?(\d{1,10})$/i)?.[1];
    const candidate = number ? ticketId.safeParse(number) : undefined;
    const overdue = sql`(${lt(tickets.dueAt, new Date())} and ${notInArray(tickets.status, terminalStatuses)})`;
    const where = and(
      req.actor.role === 'employee' ? eq(tickets.requesterId, req.actor.id) : undefined,
      f.status ? eq(tickets.status, f.status) : undefined,
      f.category ? eq(tickets.category, f.category) : undefined,
      f.priority ? eq(tickets.priority, f.priority) : undefined,
      f.assignment === 'mine' ? eq(req.actor.role === 'employee' ? tickets.requesterId : tickets.assigneeId, req.actor.id) : undefined,
      f.assignment === 'unassigned' ? isNull(tickets.assigneeId) : undefined,
      f.overdue === undefined ? undefined : f.overdue === 'true' ? overdue : not(overdue),
      f.q ? or(ilike(tickets.title, contains(f.q)), ilike(tickets.description, contains(f.q)), candidate?.success ? eq(tickets.id, candidate.data) : undefined) : undefined,
    );
    const order = { updated: desc(tickets.updatedAt), newest: desc(tickets.createdAt), oldest: asc(tickets.createdAt), priority: asc(tickets.priority), sla: asc(tickets.dueAt) };
    const [items, [total]] = await Promise.all([
      db.select({ id: tickets.id, title: tickets.title, category: tickets.category, status: tickets.status, priority: tickets.priority,
        requesterName: requester.name, assigneeName: assignee.name, dueAt: tickets.dueAt, createdAt: tickets.createdAt, updatedAt: tickets.updatedAt })
        .from(tickets).innerJoin(requester, eq(tickets.requesterId, requester.id)).leftJoin(assignee, eq(tickets.assigneeId, assignee.id))
        .where(where).orderBy(order[f.sort], desc(tickets.id)).limit(f.limit).offset((f.page - 1) * f.limit),
      db.select({ value: count() }).from(tickets).where(where),
    ]);
    res.json({ items, total: total.value, page: f.page, limit: f.limit });
  });
  router.post('/', async (req, res) => {
    const input = createInput.parse(req.body);
    const { ticket, event } = await db.transaction(async tx => {
      const [settingsRow] = await tx.select().from(settings).where(eq(settings.id, 1));
      const now = new Date();
      const [ticket] = await tx.insert(tickets).values({ ...input, requesterId: req.actor.id, createdAt: now,
        dueAt: slaDue(now, (settingsRow?.slaMinutes ?? defaultSla)[input.priority]) }).returning();
      const event = await recordTicketEvent(tx, ticket, { action: 'ticket.created', actorId: req.actor.id, message: 'New ticket created' });
      return { ticket, event };
    });
    publish(event);
    res.status(201).json(ticket);
  });
  router.get('/:id', async (req, res) => {
    const ticket = await readable(db, ticketId.parse(req.params.id), req.actor);
    const employee = req.actor.role === 'employee';
    const [people, thread, files, activity] = await Promise.all([
      db.select({ id: users.id, name: users.name }).from(users).where(or(eq(users.id, ticket.requesterId), ticket.assigneeId ? eq(users.id, ticket.assigneeId) : undefined)),
      db.select({ id: comments.id, body: comments.body, internal: comments.internal, createdAt: comments.createdAt, author: users.name })
        .from(comments).innerJoin(users, eq(comments.authorId, users.id)).where(and(eq(comments.ticketId, ticket.id), employee ? eq(comments.internal, false) : undefined)).orderBy(asc(comments.createdAt)),
      req.actor.readOnly ? Promise.resolve([]) : db.select(fileMetadata).from(attachments).where(eq(attachments.ticketId, ticket.id)).orderBy(asc(attachments.createdAt)),
      db.select({ id: audit.id, action: audit.action, details: audit.details, createdAt: audit.createdAt, actor: users.name })
        .from(audit).leftJoin(users, eq(audit.actorId, users.id)).where(and(eq(audit.ticketId, ticket.id), employee ? eq(audit.internal, false) : undefined)).orderBy(desc(audit.id)),
    ]);
    res.json({ ...ticket, slaLate: (ticket.resolvedAt ?? new Date()).getTime() > ticket.dueAt.getTime(), requesterName: people.find(person => person.id === ticket.requesterId)?.name,
      assigneeName: people.find(person => person.id === ticket.assigneeId)?.name ?? null, comments: thread, attachments: files, activity });
  });
  router.patch('/:id', staff, async (req, res) => {
    const id = ticketId.parse(req.params.id);
    const { status, priority, resolution, ...input } = patchInput.parse(req.body);
    const { ticket, event } = await db.transaction(async tx => {
      if (input.assigneeId) {
        const [candidate] = await tx.select({ role: users.role, active: users.active }).from(users).where(eq(users.id, input.assigneeId)).for('share');
        if (!candidate?.active || candidate.role === 'employee') throw new HttpError(400, 'Choose an active staff member');
      }
      const previous = await readable(tx, id, req.actor, true);
      if (status && status !== previous.status && !transitions[previous.status].includes(status)) throw new HttpError(409, 'That status transition is not available');
      if (status === 'resolved' && !resolution && !previous.resolution) throw new HttpError(400, 'A resolution summary is required');
      const now = new Date();
      const patch: Partial<typeof tickets.$inferInsert> = { ...input, priority, status, resolution, updatedAt: now };
      const reopening = status === 'open' && previous.status === 'resolved';
      if (reopening || (priority && priority !== previous.priority && !terminalStatuses.includes(previous.status))) {
        const [row] = await tx.select().from(settings).where(eq(settings.id, 1));
        patch.dueAt = slaDue(previous.createdAt, (row?.slaMinutes ?? defaultSla)[priority ?? previous.priority]);
      }
      if (status === 'resolved' && previous.status !== 'resolved') {
        patch.resolvedAt = now;
        patch.resolvedById = req.actor.id;
      }
      if (reopening) {
        patch.resolvedAt = null;
        patch.resolvedById = null;
        patch.resolution = null;
      }
      const [ticket] = await tx.update(tickets).set(patch).where(eq(tickets.id, id)).returning();
      const changes = Object.keys({ ...input, status, priority, resolution }).filter(key => {
        const field = key as keyof typeof ticket;
        return ticket[field] !== previous[field];
      });
      const message = ticket.assigneeId !== previous.assigneeId ? 'Ticket assignment changed' : 'Ticket updated';
      const event = await recordTicketEvent(tx, ticket, { action: 'ticket.updated', actorId: req.actor.id, details: { fields: changes }, message });
      return { ticket, event };
    });
    publish(event);
    res.json(ticket);
  });
  router.post('/:id/comments', async (req, res) => {
    const input = z.object({ body: longText, internal: z.boolean().default(false) }).parse(req.body);
    if (input.internal && req.actor.role === 'employee') throw new HttpError(403, 'Internal notes require staff access');
    const { comment, event } = await db.transaction(async tx => {
      const ticket = await readable(tx, ticketId.parse(req.params.id), req.actor, true);
      const [comment] = await tx.insert(comments).values({ ...input, ticketId: ticket.id, authorId: req.actor.id }).returning();
      if (!input.internal) await tx.update(tickets).set({ updatedAt: new Date() }).where(eq(tickets.id, ticket.id));
      const event = await recordTicketEvent(tx, ticket, { action: input.internal ? 'ticket.note_added' : 'ticket.comment_added',
        actorId: req.actor.id, internal: input.internal, message: input.internal ? 'New internal ticket note' : 'New ticket comment' });
      return { comment, event };
    });
    publish(event);
    res.status(201).json(comment);
  });
  router.post('/:id/attachments', async (req, _res, next) => {
    await readable(db, ticketId.parse(req.params.id), req.actor);
    next();
  }, upload.single('file'), async (req, res) => {
    const file = req.file;
    if (!file) throw new HttpError(400, 'Choose a file to upload');
    const mimeType = fileType(file.buffer);
    const name = basename(file.originalname.replace(/\\/g, '/')).replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 180) || 'attachment';
    const { item, event } = await db.transaction(async tx => {
      const ticket = await readable(tx, ticketId.parse(req.params.id), req.actor, true);
      const [quantity] = await tx.select({ value: count() }).from(attachments).where(eq(attachments.ticketId, ticket.id));
      if (quantity.value >= 20) throw new HttpError(409, 'This ticket reached its 20-file limit');
      const [item] = await tx.insert(attachments).values({ ticketId: ticket.id, uploaderId: req.actor.id,
        name, mimeType, size: file.size, content: file.buffer }).returning(fileMetadata);
      const event = await recordTicketEvent(tx, ticket, { action: 'ticket.attachment_added', actorId: req.actor.id, message: 'New ticket attachment' });
      return { item, event };
    });
    publish(event);
    res.status(201).json(item);
  });
  router.get('/:id/attachments/:attachmentId', async (req, res) => {
    if (req.actor.readOnly) throw new HttpError(404, 'Attachment not found');
    const ticket = await readable(db, ticketId.parse(req.params.id), req.actor);
    const [file] = await db.select().from(attachments).where(and(eq(attachments.ticketId, ticket.id), eq(attachments.id, uuid.parse(req.params.attachmentId))));
    if (!file) throw new HttpError(404, 'Attachment not found');
    res.attachment(file.name).type('application/octet-stream').send(file.content);
  });
  return router;
}
