import 'dotenv/config';
import { createServer } from 'node:http';
import { Server } from 'socket.io';
import { z } from 'zod';
import { makeApp } from './app';
import { authenticate, socketToken } from './auth';
import { connect } from './db';
import { reportError } from './http';
import { startSlaWorker } from './sla';
import type { Publish } from './ticket-events';

const config = z.object({
  DATABASE_URL: z.url(), REDIS_URL: z.url(), JWT_SECRET: z.string().min(32), WEB_ORIGIN: z.url().refine(value => /^https?:/.test(value) && new URL(value).origin === value, 'Use an exact HTTP(S) origin without a trailing slash'),
  API_HOST: z.string().min(1).default('127.0.0.1'),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  PUBLIC_DEMO_MODE: z.enum(['true', 'false']).default('false'),
  SLA_RECONCILE_MINUTES: z.coerce.number().int().min(1).max(60).default(1),
  SLA_REDIS_LOW_POLLING: z.enum(['true', 'false']).default('false'),
  COOKIE_SECURE: z.enum(['true', 'false']).default('true'),
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),
}).parse({ ...process.env, API_PORT: process.env.API_PORT ?? process.env.PORT });

if (config.WEB_ORIGIN.startsWith('https:') && config.COOKIE_SECURE !== 'true') {
  throw new Error('Secure cookies are required for an HTTPS web origin');
}

const identity = { secret: config.JWT_SECRET, publicDemo: config.PUBLIC_DEMO_MODE === 'true' };
async function start() {
  const { db, pool } = connect(config.DATABASE_URL);
  await pool.query('select 1');
  let socketWindow = 0;
  let socketAttempts = 0;
  const io = new Server({ addTrailingSlash: false, cors: { origin: config.WEB_ORIGIN, credentials: true },
    allowRequest: (req, accept) => {
      if (req.headers.origin && req.headers.origin !== config.WEB_ORIGIN) return accept(null, false);
      if (!identity.publicDemo) return accept(null, true);
      const window = Math.floor(Date.now() / 60_000);
      if (window !== socketWindow) {
        socketWindow = window;
        socketAttempts = 0;
      }
      if (socketAttempts >= 120 || io.engine.clientsCount >= 64) return accept('The public demo is busy', false);
      socketAttempts += 1;
      return accept(null, true);
    } });
  const publish: Publish = event => {
    const rooms = ['staff'];
    if (!event.internal) rooms.push('user:' + event.requesterId);
    io.to(rooms).emit('ticket:updated', { id: event.ticketId });
    if (event.recipients.length) io.to(event.recipients.map(id => 'user:' + id)).emit('notifications:updated');
    if (event.deadline !== undefined) {
      void sla.schedule(event.deadline).catch(error => reportError('SLA deadline scheduling failed', error));
    }
  };
  const revoke = (id: string, sessionId?: string) => io.in(sessionId ? 'session:' + sessionId : 'user:' + id).disconnectSockets(true);
  io.use(async (socket, next) => {
    try {
      const token: unknown = socket.handshake.auth.token;
      const actor = token === undefined
        ? await authenticate(db, socketToken(socket.handshake.headers.cookie), identity)
        : await authenticate(db, token, identity, 'realtime');
      if (!actor) return next(new Error('Authentication required'));
      socket.data.actor = actor;
      next();
    } catch (error) {
      reportError('Socket authentication failed', error);
      next(new Error('Authentication unavailable'));
    }
  });
  io.on('connection', socket => {
    const actor = socket.data.actor;
    void socket.join(['user:' + actor.id, 'session:' + actor.sessionId]);
    if (actor.role !== 'employee') void socket.join('staff');
    const expiry = setTimeout(() => socket.disconnect(true), actor.expiresAt.getTime() - Date.now());
    socket.on('disconnect', () => clearTimeout(expiry));
  });
  const app = makeApp(db, { ...identity, origin: config.WEB_ORIGIN, secure: config.COOKIE_SECURE === 'true', trustProxy: config.TRUST_PROXY_HOPS }, publish, revoke);
  const server = createServer(app);
  io.attach(server);
  const sla = await startSlaWorker(config.REDIS_URL, db, publish, config.SLA_RECONCILE_MINUTES, config.SLA_REDIS_LOW_POLLING === 'true');
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(config.API_PORT, config.API_HOST, resolve);
    });
  } catch (error) {
    await sla.close();
    throw error;
  }
  console.log('ResolveDesk API listening on port ' + config.API_PORT);
  async function shutdown() {
    await sla.close();
    await io.close();
    await pool.end();
  }
  function stop() {
    void shutdown().catch(error => {
      reportError('Shutdown failed', error);
      process.exit(1);
    });
  }
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}

void start().catch(error => {
  reportError('ResolveDesk API could not start', error);
  process.exit(1);
});
