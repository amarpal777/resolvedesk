import { Router } from 'express';
import { and, count, desc, eq, exists, gte, ilike, isNotNull, lte, ne, or, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { categories, defaultSla, priorities, roles } from '../shared/domain';
import { hashPassword, publicUser } from './auth';
import type { Database } from './db';
import { articles, audit, notifications, sessions, settings, tickets, users } from './db/schema';
import { admin, contains, HttpError, longText, pagination, search, staff, title, uuid, type Actor } from './http';

const articleInput = z.object({ title, category: z.enum(categories), body: longText, published: z.boolean().default(false) });
const userInput = z.object({ name: z.string().trim().min(2).max(100), email: z.email().max(254).transform(email => email.toLowerCase()),
  role: z.enum(roles), password: z.string().min(12).max(128) });
const policy = z.record(z.enum(priorities), z.number().int().min(5).max(43200));
const defaultSettings = { id: 1, workspace: 'ResolveDesk', slaMinutes: defaultSla };
const active = sql`${tickets.status} not in ('resolved', 'closed')`;
const overdue = sql`${active} and ${tickets.dueAt} < now()`;
const met = lte(tickets.resolvedAt, tickets.dueAt);

async function analytics(db: Database, scope: SQL | undefined, days: number) {
  const firstDay = new Date();
  firstDay.setUTCHours(0, 0, 0, 0);
  firstDay.setUTCDate(firstDay.getUTCDate() - days + 1);
  const recentResolutions = gte(tickets.resolvedAt, firstDay);
  const [queueResult, resolutionResult, status, intake, resolved, engineers] = await Promise.all([
    db.select({ open: count(sql`case when ${active} then 1 end`),
      overdue: count(sql`case when ${overdue} then 1 end`),
      unassigned: count(sql`case when ${active} and ${tickets.assigneeId} is null then 1 end`) }).from(tickets).where(scope),
    db.select({ resolved: count(), met: count(sql`case when ${met} then 1 end`),
      avgHours: sql<number>`coalesce(avg(extract(epoch from (${tickets.resolvedAt} - ${tickets.createdAt})) / 3600), 0)::float8` })
      .from(tickets).where(and(scope, recentResolutions)),
    db.select({ name: tickets.status, value: count() }).from(tickets).where(scope).groupBy(tickets.status),
    db.select({ day: sql<string>`to_char(${tickets.createdAt} at time zone 'UTC', 'YYYY-MM-DD')`, value: count() })
      .from(tickets).where(and(scope, gte(tickets.createdAt, firstDay))).groupBy(sql`1`),
    db.select({ day: sql<string>`to_char(${tickets.resolvedAt} at time zone 'UTC', 'YYYY-MM-DD')`, value: count() })
      .from(tickets).where(and(scope, recentResolutions)).groupBy(sql`1`),
    scope ? Promise.resolve([]) : db.select({ id: users.id, name: users.name, resolved: count(),
      met: count(sql`case when ${met} then 1 end`),
      avgHours: sql<number>`avg(extract(epoch from (${tickets.resolvedAt} - ${tickets.createdAt})) / 3600)::float8` })
      .from(tickets).innerJoin(users, eq(sql`coalesce(${tickets.resolvedById}, ${tickets.assigneeId})`, users.id)).where(recentResolutions).groupBy(users.id).orderBy(desc(count())),
  ]);
  const volume = Array.from({ length: days }, (_, offset) => {
    const date = new Date(firstDay.getTime() + offset * 86400000).toISOString().slice(0, 10);
    return { date, created: intake.find(row => row.day === date)?.value ?? 0, resolved: resolved.find(row => row.day === date)?.value ?? 0 };
  });
  return { ...queueResult[0], ...resolutionResult[0], status, volume, engineers };
}

function visibleNotifications(db: Database, actor: Actor) {
  return and(eq(notifications.userId, actor.id), actor.role === 'employee' ? and(
    eq(notifications.internal, false),
    exists(db.select({ id: tickets.id }).from(tickets)
      .where(and(eq(tickets.id, notifications.ticketId), eq(tickets.requesterId, actor.id)))),
  ) : undefined);
}

export function operationRoutes(db: Database, revoke: (userId: string) => void) {
  const router = Router();
  router.get('/analytics', async (req, res) => {
    const days = z.coerce.number().int().refine(value => [7, 14, 30, 90].includes(value)).default(14).parse(req.query.days);
    const scope = req.actor.role === 'employee' ? eq(tickets.requesterId, req.actor.id) : undefined;
    res.json(await analytics(db, scope, days));
  });
  router.get('/notifications', async (req, res) => {
    const [items, [unread]] = await Promise.all([
      db.select().from(notifications).where(visibleNotifications(db, req.actor)).orderBy(desc(notifications.createdAt)).limit(50),
      db.select({ value: count() }).from(notifications).where(and(visibleNotifications(db, req.actor), sql`${notifications.readAt} is null`)),
    ]);
    res.json({ items, unread: unread.value });
  });
  router.patch('/notifications/read', async (req, res) => {
    const { id } = z.object({ id: uuid.optional() }).parse(req.body);
    await db.update(notifications).set({ readAt: new Date() }).where(and(visibleNotifications(db, req.actor),
      sql`${notifications.readAt} is null`, id ? eq(notifications.id, id) : undefined));
    res.status(204).end();
  });
  router.get('/articles', async (req, res) => {
    const input = z.object({ ...pagination, q: search, category: z.enum(categories).optional() }).parse(req.query);
    const where = and(req.actor.role === 'employee' ? eq(articles.published, true) : undefined,
      input.q ? or(ilike(articles.title, contains(input.q)), ilike(articles.body, contains(input.q))) : undefined,
      input.category ? eq(articles.category, input.category) : undefined);
    const [items, [total]] = await Promise.all([
      db.select({ id: articles.id, title: articles.title, category: articles.category,
        excerpt: sql<string>`left(${articles.body}, 160)`, published: articles.published, updatedAt: articles.updatedAt })
        .from(articles).where(where).orderBy(desc(articles.updatedAt), articles.id).limit(input.limit).offset((input.page - 1) * input.limit),
      db.select({ value: count() }).from(articles).where(where),
    ]);
    res.json({ items, total: total.value, page: input.page, limit: input.limit });
  });
  router.get('/articles/:id', async (req, res) => {
    const [article] = await db.select().from(articles).where(and(eq(articles.id, uuid.parse(req.params.id)),
      req.actor.role === 'employee' ? eq(articles.published, true) : undefined));
    if (!article) throw new HttpError(404, 'Article not found');
    res.json(article);
  });
  router.post('/articles', staff, async (req, res) => {
    const input = articleInput.parse(req.body);
    const article = await db.transaction(async tx => {
      const [item] = await tx.insert(articles).values({ ...input, authorId: req.actor.id }).returning();
      await tx.insert(audit).values({ actorId: req.actor.id, action: 'article.created', details: { articleId: item.id }, internal: true });
      return item;
    });
    res.status(201).json(article);
  });
  router.patch('/articles/:id', staff, async (req, res) => {
    const input = articleInput.partial().refine(input => Object.keys(input).length > 0, 'Provide at least one change').parse(req.body);
    const id = uuid.parse(req.params.id);
    const article = await db.transaction(async tx => {
      const [item] = await tx.update(articles).set({ ...input, updatedAt: new Date() }).where(eq(articles.id, id)).returning();
      if (!item) throw new HttpError(404, 'Article not found');
      await tx.insert(audit).values({ actorId: req.actor.id, action: 'article.updated', details: { articleId: item.id }, internal: true });
      return item;
    });
    res.json(article);
  });
  router.delete('/articles/:id', staff, async (req, res) => {
    const id = uuid.parse(req.params.id);
    await db.transaction(async tx => {
      const [item] = await tx.delete(articles).where(eq(articles.id, id)).returning({ id: articles.id });
      if (!item) throw new HttpError(404, 'Article not found');
      await tx.insert(audit).values({ actorId: req.actor.id, action: 'article.deleted', details: { articleId: id }, internal: true });
    });
    res.status(204).end();
  });
  router.get('/assignees', staff, async (_req, res) => {
    res.json(await db.select({ id: users.id, name: users.name }).from(users).where(and(eq(users.active, true),
      or(eq(users.role, 'admin'), eq(users.role, 'engineer')))).orderBy(users.name));
  });
  router.get('/users', admin, async (req, res) => {
    const f = z.object({ ...pagination, q: search }).parse(req.query);
    const where = f.q ? or(ilike(users.name, contains(f.q)), ilike(users.email, contains(f.q))) : undefined;
    const [items, [total]] = await Promise.all([
      db.select({ ...publicUser, active: users.active }).from(users).where(where).orderBy(users.name, users.id).limit(f.limit).offset((f.page - 1) * f.limit),
      db.select({ value: count() }).from(users).where(where),
    ]);
    res.json({ items, total: total.value, page: f.page, limit: f.limit });
  });
  router.post('/users', admin, async (req, res) => {
    const { password, ...input } = userInput.parse(req.body);
    const passwordHash = await hashPassword(password);
    const item = await db.transaction(async tx => {
      const [user] = await tx.insert(users).values({ ...input, passwordHash }).onConflictDoNothing({ target: users.email })
        .returning({ ...publicUser, active: users.active });
      if (!user) throw new HttpError(409, 'This email is already registered');
      await tx.insert(audit).values({ actorId: req.actor.id, action: 'user.created', details: { userId: user.id, role: user.role }, internal: true });
      return user;
    });
    res.status(201).json(item);
  });
  router.patch('/users/:id', admin, async (req, res) => {
    const id = uuid.parse(req.params.id);
    const input = z.object({ role: z.enum(roles).optional(), active: z.boolean().optional(), name: userInput.shape.name.optional(),
      password: userInput.shape.password.optional() }).refine(input => Object.keys(input).length > 0, 'Provide at least one change').parse(req.body);
    if (id === req.actor.id && (input.role !== undefined || input.active !== undefined)) throw new HttpError(409, 'Another administrator must change your role or activation');
    const { password, ...fields } = input;
    const passwordHash = password ? await hashPassword(password) : undefined;
    const reset = input.role !== undefined || input.active === false || Boolean(password);
    const item = await db.transaction(async tx => {
      if (input.role !== undefined || input.active !== undefined) {
        await tx.execute(sql`select pg_advisory_xact_lock(741020)`);
        const [account] = await tx.select({ role: users.role, active: users.active }).from(users).where(eq(users.id, id));
        if (account?.active && account.role === 'admin' && (input.active === false || (input.role && input.role !== 'admin'))) {
          const [remaining] = await tx.select({ value: count() }).from(users)
            .where(and(ne(users.id, id), eq(users.role, 'admin'), eq(users.active, true)));
          if (!remaining.value) throw new HttpError(409, 'The workspace requires an active administrator');
        }
      }
      const [user] = await tx.update(users).set({ ...fields, passwordHash }).where(eq(users.id, id)).returning({ ...publicUser, active: users.active });
      if (!user) throw new HttpError(404, 'User not found');
      if (reset) await tx.delete(sessions).where(eq(sessions.userId, id));
      if (user.role === 'employee' || !user.active) {
        const affected = await tx.update(tickets).set({ assigneeId: null, updatedAt: new Date() })
          .where(and(eq(tickets.assigneeId, id), active)).returning({ id: tickets.id });
        if (affected.length) await tx.insert(audit).values(affected.map(ticket => ({
          ticketId: ticket.id, actorId: req.actor.id, action: 'ticket.assignment_cleared', internal: true,
        })));
      }
      await tx.insert(audit).values({ actorId: req.actor.id, action: 'user.updated',
        details: { userId: id, fields: Object.keys(input).map(key => key === 'password' ? 'password_reset' : key) }, internal: true });
      return user;
    });
    if (reset) revoke(id);
    res.json(item);
  });
  router.get('/settings', async (_req, res) => {
    const [row] = await db.select().from(settings).where(eq(settings.id, defaultSettings.id));
    res.json(row ?? defaultSettings);
  });
  router.patch('/settings', admin, async (req, res) => {
    const input = z.object({ workspace: z.string().trim().min(2).max(60), slaMinutes: policy }).parse(req.body);
    const item = await db.transaction(async tx => {
      const [row] = await tx.insert(settings).values({ id: 1, ...input }).onConflictDoUpdate({ target: settings.id, set: input }).returning();
      await tx.insert(audit).values({ actorId: req.actor.id, action: 'settings.updated', details: input, internal: true });
      return row;
    });
    res.json(item);
  });
  router.get('/audit', admin, async (req, res) => {
    const f = z.object({ ...pagination, q: search, ticketOnly: z.enum(['true', 'false']).optional() }).parse(req.query);
    const where = and(f.q ? ilike(audit.action, contains(f.q)) : undefined, f.ticketOnly === 'true' ? isNotNull(audit.ticketId) : undefined);
    const [items, [total]] = await Promise.all([
      db.select({ id: audit.id, actor: users.name, ticketId: audit.ticketId, action: audit.action, details: audit.details, createdAt: audit.createdAt })
        .from(audit).leftJoin(users, eq(audit.actorId, users.id)).where(where).orderBy(desc(audit.id)).limit(f.limit).offset((f.page - 1) * f.limit),
      db.select({ value: count() }).from(audit).where(where),
    ]);
    res.json({ items, total: total.value, page: f.page, limit: f.limit });
  });
  return router;
}
