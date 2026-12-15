import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { eq, sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { makeApp } from '../api/app';
import { authenticate, hashPassword, sessionCookie } from '../api/auth';
import { connect } from '../api/db';
import { notifications, tickets, users } from '../api/db/schema';
import { startSlaWorker, sweepSla } from '../api/sla';

const url = process.env.TEST_DATABASE_URL;
const redisTestUrl = process.env.TEST_REDIS_URL;
const appUrl = process.env.DATABASE_URL;
if (url && appUrl && decodeURIComponent(new URL(url).pathname) === decodeURIComponent(new URL(appUrl).pathname)) {
  throw new Error('Use a disposable integration database with a different name from the application database.');
}
const secret = randomBytes(48).toString('hex');
const password = randomBytes(20).toString('hex');
const origin = 'http://localhost:3000';
const testDb = url ? connect(url) : null;
const app = makeApp(testDb?.db ?? ({} as ReturnType<typeof connect>['db']), { secret, origin, secure: false });
const email = (role: string) => 'integration-' + role + '@resolvedesk.test';

it('reports liveness and requires an authenticated session for protected routes', async () => {
  await request(app).get('/api/health').expect(200, { status: 'ok' });
  await request(app).get('/api/docs').expect(200).expect(/ResolveDesk API/);
  await request(app).get('/api/docs/swagger-ui.css').expect(200);
  await request(app).get('/api/tickets').expect(401);
});
it('rejects requests from a mismatched browser origin before authentication', async () => {
  await request(app).post('/api/auth/login').set('Origin', 'https://other.example').send({}).expect(403);
});

describe.skipIf(!testDb)('PostgreSQL backed service desk', () => {
  const db = testDb?.db ?? ({} as ReturnType<typeof connect>['db']);
  const employee = request.agent(app);
  const outsider = request.agent(app);
  const engineer = request.agent(app);
  const admin = request.agent(app);
  let engineerId: string;

  beforeAll(async () => {
    await migrate(db, { migrationsFolder: 'drizzle' });
    await db.execute(sql`truncate table audit_events, notifications, comments, attachments, articles, sessions, tickets, settings, users restart identity`);
    const passwordHash = await hashPassword(password);
    await db.insert(users).values([
      { email: email('employee'), name: 'Employee Tester', role: 'employee', passwordHash },
      { email: email('outsider'), name: 'Other Employee', role: 'employee', passwordHash },
      { email: email('engineer'), name: 'Engineer Tester', role: 'engineer', passwordHash },
      { email: email('admin'), name: 'Admin Tester', role: 'admin', passwordHash },
    ]);
    for (const [agent, role] of [[employee, 'employee'], [outsider, 'outsider'], [engineer, 'engineer'], [admin, 'admin']] as const) {
      const response = await agent.post('/api/auth/login').send({ email: email(role), password }).expect(200);
      expect(response.headers['set-cookie'][0]).toMatch(/HttpOnly; SameSite=Lax/i);
      if (role === 'engineer') engineerId = response.body.id;
    }
  });
  afterAll(async () => { await testDb!.pool.end(); });

  it('enforces the ticket lifecycle and protects private conversations and files', async () => {
    const { body: created } = await employee.post('/api/tickets').send({
      title: 'Payroll application access', description: 'My new team needs access for reconciliation.', category: 'Access', priority: 'medium',
    }).expect(201);
    const path = '/api/tickets/' + created.id;
    await outsider.get(path).expect(404);
    await employee.patch(path).send({ status: 'resolved' }).expect(403);
    await engineer.patch(path).send({ status: 'closed' }).expect(409);
    await engineer.patch(path).send({ status: 'in_progress', assigneeId: engineerId }).expect(200);
    await engineer.post(path + '/comments').send({ body: 'Check approval in the directory', internal: true }).expect(201);
    await employee.post(path + '/comments').send({ body: 'Approval is ready', internal: true }).expect(403);
    await employee.post(path + '/comments').send({ body: 'Approval is ready' }).expect(201);
    const { body: file } = await employee.post(path + '/attachments').attach('file', Buffer.from('Reference 123'), 'reference.txt').expect(201);
    await outsider.get(path + '/attachments/' + file.id).expect(404);
    const download = await employee.get(path + '/attachments/' + file.id).expect(200);
    expect(download.headers['content-disposition']).toContain('attachment');
    expect(download.body.toString()).toBe('Reference 123');
    await employee.post(path + '/attachments').attach('file', Buffer.from([0, 254, 0]), 'invalid.pdf').expect(415);
    await engineer.patch(path).send({ status: 'resolved' }).expect(400);
    await engineer.patch(path).send({ status: 'resolved', resolution: 'Verified approval and granted access.' }).expect(200);
    const { body: detail } = await employee.get(path).expect(200);
    expect(detail.status).toBe('resolved');
    expect(detail.comments.map((comment: { body: string }) => comment.body)).toEqual(['Approval is ready']);
    expect(detail.activity.some((item: { action: string }) => item.action === 'ticket.note_added')).toBe(false);
    const { body: filtered } = await employee.get('/api/tickets?status=resolved&q=payroll').expect(200);
    expect(filtered.total).toBe(1);
    const { body: notOverdue } = await employee.get('/api/tickets?overdue=false').expect(200);
    expect(notOverdue.items.map((item: { id: number }) => item.id)).toContain(created.id);
    const { body: analytics } = await employee.get('/api/analytics?days=7').expect(200);
    expect(analytics).toMatchObject({ resolved: 1, met: 1, engineers: [] });
  });

  it('escalates an overdue ticket once and keeps alerts scoped and persistent', async () => {
    const { body: created } = await employee.post('/api/tickets').send({
      title: 'Overdue monitor replacement', description: 'The display no longer powers on.', category: 'Hardware', priority: 'critical',
    }).expect(201);
    await engineer.patch('/api/tickets/' + created.id).send({ assigneeId: engineerId }).expect(200);
    await db.update(tickets).set({ dueAt: new Date(Date.now() - 120_000) }).where(eq(tickets.id, created.id));
    expect(await sweepSla(db, () => {})).toBe(1);
    expect(await sweepSla(db, () => {})).toBe(0);
    const sent = await db.select().from(notifications).where(eq(notifications.ticketId, created.id));
    expect(sent.filter(item => item.message === 'Resolution SLA breached')).toHaveLength(2);
    const { body: inbox } = await admin.get('/api/notifications').expect(200);
    expect(inbox.items.some((item: { message: string }) => item.message === 'Resolution SLA breached')).toBe(true);
    await admin.patch('/api/notifications/read').send({}).expect(204);
    expect((await admin.get('/api/notifications')).body.unread).toBe(0);
  });

  it('publishes knowledge to employees and protects administration', async () => {
    const { body: draft } = await engineer.post('/api/articles').send({ title: 'Replace expired certificates', category: 'Security', body: 'Follow the managed renewal workflow.' }).expect(201);
    await employee.get('/api/articles/' + draft.id).expect(404);
    await engineer.patch('/api/articles/' + draft.id).send({ published: true }).expect(200);
    await employee.get('/api/articles/' + draft.id).expect(200);
    await engineer.get('/api/audit').expect(403);
    await employee.get('/api/users').expect(403);
    await admin.get('/api/audit?q=article').expect(200);
    await engineer.delete('/api/articles/' + draft.id).send({}).expect(204);
    await employee.get('/api/articles/' + draft.id).expect(404);
    await employee.post('/api/auth/logout').expect(204);
    await employee.get('/api/auth/me').expect(401);
  });
  it('applies SLA settings and revokes sessions when administrators change access', async () => {
    const newEmail = 'managed-user@resolvedesk.test';
    const managed = request.agent(app);
    const { body: account } = await admin.post('/api/users').send({
      name: 'Managed User', email: newEmail, password, role: 'employee',
    }).expect(201);
    await admin.post('/api/users').send({ name: 'Duplicate User', email: newEmail, password, role: 'employee' }).expect(409);
    await managed.post('/api/auth/login').send({ email: newEmail, password }).expect(200);
    const policy = { workspace: 'Integration Desk', slaMinutes: { critical: 45, high: 480, medium: 1440, low: 4320 } };
    await managed.patch('/api/settings').send(policy).expect(403);
    await admin.patch('/api/settings').send(policy).expect(200);
    const { body: ticket } = await managed.post('/api/tickets').send({
      title: 'Verify configured resolution deadline', description: 'New tickets use the saved SLA policy.',
      priority: 'critical', category: 'Other',
    }).expect(201);
    expect(Date.parse(ticket.dueAt) - Date.parse(ticket.createdAt)).toBe(45 * 60000);
    await admin.patch('/api/users/' + account.id).send({ role: 'engineer' }).expect(200);
    await managed.get('/api/auth/me').expect(401);
    await managed.post('/api/auth/login').send({ email: newEmail, password }).expect(200);
    await managed.patch('/api/tickets/' + ticket.id).send({ assigneeId: account.id }).expect(200);
    await admin.post('/api/tickets/' + ticket.id + '/comments').send({ body: 'Private assignment update', internal: true }).expect(201);
    const { body: unrelated } = await admin.post('/api/tickets').send({
      title: 'Confirm notification access after a role change', description: 'This request is restricted to staff.',
      category: 'Access',
    }).expect(201);
    await admin.patch('/api/tickets/' + unrelated.id).send({ assigneeId: account.id }).expect(200);
    const { body: staffInbox } = await managed.get('/api/notifications').expect(200);
    expect(staffInbox.unread).toBe(2);
    await admin.patch('/api/users/' + account.id).send({ role: 'employee' }).expect(200);
    await managed.get('/api/auth/me').expect(401);
    await managed.post('/api/auth/login').send({ email: newEmail, password }).expect(200);
    await managed.get('/api/notifications').expect(200, { items: [], unread: 0 });
    await admin.patch('/api/users/' + account.id).send({ active: false }).expect(200);
    await managed.get('/api/auth/me').expect(401);
    const { body: detail } = await admin.get('/api/tickets/' + ticket.id).expect(200);
    expect(detail.assigneeId).toBeNull();
    const { body: log } = await admin.get('/api/audit?q=user.updated').expect(200);
    expect(log.total).toBe(3);
  });
  it('limits the hosted demo to public seed data and issues a scoped realtime credential', async () => {
    const publicEmail = 'employee@resolvedesk.test';
    const { body: user } = await admin.post('/api/users').send({
      name: 'Demo Visitor', email: publicEmail, password, role: 'employee',
    }).expect(201);
    const regular = request.agent(app);
    await regular.post('/api/auth/login').send({ email: publicEmail, password }).expect(200);
    const { body: ticket } = await regular.post('/api/tickets').send({
      title: 'Seeded demo ticket', description: 'A fictional example for the public viewer.', category: 'Other',
    }).expect(201);
    const path = '/api/tickets/' + ticket.id;
    const { body: file } = await regular.post(path + '/attachments')
      .attach('file', Buffer.from('Private attachment'), 'private.txt').expect(201);
    await admin.post(path + '/comments').send({ body: 'Private support note', internal: true }).expect(201);
    await request(app).post('/api/auth/demo').send({}).expect(404);

    const hosted = makeApp(db, { secret, origin, secure: true, publicDemo: true });
    await request(hosted).post('/api/auth/demo').set('Origin', 'https://example.org').send({}).expect(403);
    const login = await request(hosted).post('/api/auth/demo').set('Origin', origin).send({}).expect(200);
    expect(login.body).toMatchObject({ id: user.id, role: 'employee', readOnly: true });
    const cookieHeader = login.headers['set-cookie'][0];
    expect(cookieHeader).toMatch(/Max-Age=1800.*HttpOnly; Secure; SameSite=Lax/i);
    const cookie = cookieHeader.split(';')[0];
    const { body: detail } = await request(hosted).get(path).set('Cookie', cookie).expect(200);
    expect(detail.comments).toEqual([]);
    expect(detail.attachments).toEqual([]);
    await request(hosted).get(path + '/attachments/' + file.id).set('Cookie', cookie).expect(404);
    await request(hosted).get('/api/users').set('Cookie', cookie).expect(403);
    await request(hosted).post(path + '/comments').set('Cookie', cookie).send({ body: 'Public edit' }).expect(403);
    await request(hosted).get('/api/auth/me').set('Cookie', cookie).expect(200);
    await request(app).get('/api/auth/me').set('Cookie', cookie).expect(401);

    const issued = await request(hosted).get('/api/auth/realtime').set('Cookie', cookie).expect(200);
    expect(issued.headers['cache-control']).toBe('no-store');
    const socketToken = issued.body.token;
    await request(hosted).get('/api/auth/me').set('Cookie', sessionCookie + '=' + socketToken).expect(401);
    expect(await authenticate(db, socketToken, { secret, publicDemo: true }, 'realtime')).toMatchObject({ id: user.id, readOnly: true });
    await request(hosted).post('/api/auth/logout').set('Cookie', cookie).expect(204);
    expect(await authenticate(db, socketToken, { secret, publicDemo: true }, 'realtime')).toBeNull();
  });

  it.skipIf(!redisTestUrl).each([false, true])('reconciles overdue deadlines on startup (low polling: %s)', async lowPolling => {
    const { body: ticket } = await admin.post('/api/tickets').send({
      title: 'Overdue incident for background worker', description: 'Created by the integration run.', category: 'Network',
    }).expect(201);
    await db.update(tickets).set({ dueAt: new Date(Date.now() - 5000) }).where(eq(tickets.id, ticket.id));
    const worker = await startSlaWorker(redisTestUrl!, db, () => {}, 30, lowPolling);
    try {
      await expect.poll(async () => (await db.select({ escalatedAt: tickets.escalatedAt })
        .from(tickets).where(eq(tickets.id, ticket.id)))[0].escalatedAt, { timeout: 8000 }).toBeInstanceOf(Date);
    } finally {
      await worker.close();
    }
  });
});
