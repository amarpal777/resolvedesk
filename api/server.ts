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
  DATABASE_URL: z.url(), REDIS_URL: z.url(), JWT_SECRET: z.string().min(32), WEB_ORIGIN: z.url(),
  API_HOST: z.string().min(1).default('127.0.0.1'),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  COOKIE_SECURE: z.enum(['true', 'false']).default('true'),
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),
}).parse(process.env);
async function start() {
  const { db, pool } = connect(config.DATABASE_URL);
  await pool.query('select 1');
  const io = new Server({ addTrailingSlash: false, cors: { origin: config.WEB_ORIGIN, credentials: true },
    allowRequest: (req, accept) => accept(null, !req.headers.origin || req.headers.origin === config.WEB_ORIGIN) });
  const publish: Publish = event => {
    const rooms = ['staff'];
    if (!event.internal) rooms.push('user:' + event.requesterId);
    io.to(rooms).emit('ticket:updated', { id: event.ticketId });
    if (event.recipients.length) io.to(event.recipients.map(id => 'user:' + id)).emit('notifications:updated');
  };
  const revoke = (id: string, sessionId?: string) => io.in(sessionId ? 'session:' + sessionId : 'user:' + id).disconnectSockets(true);
  io.use(async (socket, next) => {
    try {
      const actor = await authenticate(db, socketToken(socket.handshake.headers.cookie), config.JWT_SECRET);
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
  const app = makeApp(db, { secret: config.JWT_SECRET, origin: config.WEB_ORIGIN, secure: config.COOKIE_SECURE === 'true', trustProxy: config.TRUST_PROXY_HOPS }, publish, revoke);
  const server = createServer(app);
  io.attach(server);
  const stopWorker = await startSlaWorker(config.REDIS_URL, db, publish);
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(config.API_PORT, config.API_HOST, resolve);
    });
  } catch (error) {
    await stopWorker();
    throw error;
  }
  console.log('ResolveDesk API listening on port ' + config.API_PORT);
  async function shutdown() {
    await stopWorker();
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
