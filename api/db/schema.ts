import { bigint, boolean, customType, index, integer, jsonb, pgEnum, pgTable, serial, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { priorities, roles, statuses, type Priority } from '../../shared/domain';

const bytes = customType<{ data: Buffer }>({ dataType: () => 'bytea' });
const time = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });
export const roleEnum = pgEnum('role', roles);
export const statusEnum = pgEnum('ticket_status', statuses);
export const priorityEnum = pgEnum('ticket_priority', priorities);

export const users = pgTable('users', {
  id: uuid().primaryKey().defaultRandom(),
  email: text().notNull().unique(),
  name: text().notNull(),
  passwordHash: text('password_hash').notNull(),
  role: roleEnum().notNull().default('employee'),
  active: boolean().notNull().default(true),
  createdAt: time('created_at').notNull().defaultNow(),
});

export const sessions = pgTable('sessions', {
  id: uuid().primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id),
  expiresAt: time('expires_at').notNull(),
}, t => [index('sessions_user_idx').on(t.userId), index('sessions_expiry_idx').on(t.expiresAt)]);

export const tickets = pgTable('tickets', {
  id: serial().primaryKey(),
  title: text().notNull(),
  description: text().notNull(),
  category: text().notNull(),
  priority: priorityEnum().notNull(),
  status: statusEnum().notNull().default('open'),
  requesterId: uuid('requester_id').notNull().references(() => users.id),
  assigneeId: uuid('assignee_id').references(() => users.id),
  resolution: text(),
  dueAt: time('due_at').notNull(),
  resolvedAt: time('resolved_at'),
  resolvedById: uuid('resolved_by_id').references(() => users.id),
  escalatedAt: time('escalated_at'),
  createdAt: time('created_at').notNull().defaultNow(),
  updatedAt: time('updated_at').notNull().defaultNow(),
}, t => [
  index('tickets_requester_idx').on(t.requesterId, t.createdAt), index('tickets_assignee_idx').on(t.assigneeId),
  index('tickets_queue_idx').on(t.status, t.priority, t.updatedAt), index('tickets_due_idx').on(t.dueAt),
  index('tickets_created_idx').on(t.createdAt), index('tickets_resolved_idx').on(t.resolvedAt),
]);

export const comments = pgTable('comments', {
  id: uuid().primaryKey().defaultRandom(),
  ticketId: integer('ticket_id').notNull().references(() => tickets.id),
  authorId: uuid('author_id').notNull().references(() => users.id),
  body: text().notNull(),
  internal: boolean().notNull().default(false),
  createdAt: time('created_at').notNull().defaultNow(),
}, t => [index('comments_ticket_idx').on(t.ticketId, t.createdAt)]);

export const attachments = pgTable('attachments', {
  id: uuid().primaryKey().defaultRandom(),
  ticketId: integer('ticket_id').notNull().references(() => tickets.id),
  uploaderId: uuid('uploader_id').notNull().references(() => users.id),
  name: text().notNull(),
  mimeType: text('mime_type').notNull(),
  size: integer().notNull(),
  content: bytes().notNull(),
  createdAt: time('created_at').notNull().defaultNow(),
}, t => [index('attachments_ticket_idx').on(t.ticketId)]);

export const articles = pgTable('articles', {
  id: uuid().primaryKey().defaultRandom(),
  authorId: uuid('author_id').notNull().references(() => users.id),
  title: text().notNull(),
  category: text().notNull(),
  body: text().notNull(),
  published: boolean().notNull().default(false),
  updatedAt: time('updated_at').notNull().defaultNow(),
}, t => [index('articles_public_idx').on(t.published, t.updatedAt)]);

export const audit = pgTable('audit_events', {
  id: bigint({ mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  actorId: uuid('actor_id').references(() => users.id),
  ticketId: integer('ticket_id').references(() => tickets.id),
  action: text().notNull(),
  details: jsonb().$type<Record<string, unknown>>().notNull().default({}),
  internal: boolean().notNull().default(false),
  createdAt: time('created_at').notNull().defaultNow(),
}, t => [index('audit_ticket_idx').on(t.ticketId, t.createdAt), index('audit_recent_idx').on(t.createdAt)]);

export const notifications = pgTable('notifications', {
  id: uuid().primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id),
  ticketId: integer('ticket_id').notNull().references(() => tickets.id),
  message: text().notNull(),
  internal: boolean().notNull().default(false),
  readAt: time('read_at'),
  createdAt: time('created_at').notNull().defaultNow(),
}, t => [index('notifications_user_idx').on(t.userId, t.createdAt)]);

export const settings = pgTable('settings', {
  id: integer().primaryKey(),
  workspace: text().notNull(),
  slaMinutes: jsonb('sla_minutes').$type<Record<Priority, number>>().notNull(),
});
