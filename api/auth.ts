import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { Router, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import { and, eq, gt } from 'drizzle-orm';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import type { Database } from './db';
import { audit, sessions, users } from './db/schema';
import { HttpError, type Actor, type Session } from './http';

const derive = promisify(scrypt);
const lifetime = 8 * 60 * 60;
export const sessionCookie = 'rd_session';
const publicDemoEmail = 'employee@resolvedesk.test';
const demoLifetime = 30 * 60;
const issuer = 'resolvedesk';
const audiences = {
  web: ['resolvedesk-web', 'resolvedesk-demo'],
  realtime: ['resolvedesk-realtime', 'resolvedesk-demo-realtime'],
} as const;
type IdentityPolicy = { secret: string; publicDemo?: boolean };
export type AuthConfig = IdentityPolicy & { secure: boolean; trustProxy?: number };
const fallback = '0'.repeat(32) + ':' + '0'.repeat(128);
export const publicUser = { id: users.id, name: users.name, email: users.email, role: users.role };

export async function hashPassword(password: string) {
  const salt = randomBytes(16).toString('hex');
  return salt + ':' + (await derive(password, salt, 64) as Buffer).toString('hex');
}

export async function verifyPassword(password: string, encoded: string) {
  if (!/^[a-f0-9]{32}:[a-f0-9]{128}$/.test(encoded)) return false;
  const [salt, hex] = encoded.split(':');
  return timingSafeEqual(Buffer.from(hex, 'hex'), await derive(password, salt, 64) as Buffer);
}

function identity(user: Omit<Actor, 'readOnly'>, config: IdentityPolicy): Actor | null {
  const { id, name, email, role } = user;
  const readOnly = Boolean(config.publicDemo && email === publicDemoEmail);
  return readOnly && role !== 'employee' ? null : { id, name, email, role, readOnly };
}

function tokenFor(actorId: string, sessionId: string, secret: string, audience: string, seconds: number) {
  return jwt.sign({ sub: actorId, jti: sessionId }, secret, { algorithm: 'HS256', expiresIn: seconds, issuer, audience });
}

export function realtimeToken(actor: Session, secret: string) {
  return tokenFor(actor.id, actor.sessionId, secret, audiences.realtime[actor.readOnly ? 1 : 0], 60);
}

export function authRoutes(db: Database, config: AuthConfig, revoke: (id: string, sessionId?: string) => void) {
  const router = Router();
  const cookie = { httpOnly: true, secure: config.secure, sameSite: 'lax' as const, path: '/' };
  function respond(res: Response, actor: Actor, sessionId: string, seconds: number) {
    const token = tokenFor(actor.id, sessionId, config.secret, audiences.web[actor.readOnly ? 1 : 0], seconds);
    res.cookie(sessionCookie, token, { ...cookie, maxAge: seconds * 1000 }).json(actor);
  }

  router.get('/options', (_req, res) => res.json({ publicDemo: Boolean(config.publicDemo) }));
  router.post('/demo', rateLimit({ limit: 20, windowMs: 60_000, standardHeaders: 'draft-8', legacyHeaders: false,
    validate: { xForwardedForHeader: Boolean(config.trustProxy) }, message: { error: 'The public demo is busy. Try again shortly.' } }), async (_req, res) => {
    if (!config.publicDemo) throw new HttpError(404, 'Public demo is unavailable');
    const { actor, session } = await db.transaction(async tx => {
      const [user] = await tx.select(publicUser).from(users).where(and(
        eq(users.email, publicDemoEmail), eq(users.role, 'employee'), eq(users.active, true),
      )).for('share');
      const actor = user && identity(user, config);
      if (!actor?.readOnly) throw new HttpError(503, 'Public demo is unavailable');
      const [session] = await tx.insert(sessions).values({
        userId: actor.id, expiresAt: new Date(Date.now() + demoLifetime * 1000),
      }).returning();
      return { actor, session };
    });
    respond(res, actor, session.id, demoLifetime);
  });

  router.post('/login', rateLimit({ limit: 12, windowMs: 15 * 60_000, standardHeaders: 'draft-8', legacyHeaders: false,
    validate: { xForwardedForHeader: Boolean(config.trustProxy) }, message: { error: 'Too many login attempts. Try again later.' } }), async (req, res) => {
    const input = z.object({ email: z.email().max(254), password: z.string().min(1).max(128) }).parse(req.body);
    const [user] = await db.select({ ...publicUser, active: users.active, passwordHash: users.passwordHash }).from(users).where(eq(users.email, input.email.toLowerCase()));
    const valid = await verifyPassword(input.password, user?.passwordHash ?? fallback);
    if (!user?.active || !valid) throw new HttpError(401, 'Invalid email or password');
    const { session, actor, seconds } = await db.transaction(async tx => {
      const [current] = await tx.select({ ...publicUser, active: users.active, passwordHash: users.passwordHash }).from(users).where(eq(users.id, user.id)).for('share');
      const actor = current && identity(current, config);
      if (!actor || !current.active || current.passwordHash !== user.passwordHash) throw new HttpError(401, 'Invalid email or password');
      const seconds = actor.readOnly ? demoLifetime : lifetime;
      const [session] = await tx.insert(sessions).values({ userId: actor.id, expiresAt: new Date(Date.now() + seconds * 1000) }).returning();
      await tx.insert(audit).values({ actorId: actor.id, action: 'auth.login', internal: true });
      return { session, actor, seconds };
    });
    respond(res, actor, session.id, seconds);
  });
  router.post('/logout', async (req, res) => {
    const actor = await authenticate(db, req.cookies[sessionCookie], config);
    if (actor) {
      await db.delete(sessions).where(eq(sessions.id, actor.sessionId));
      revoke(actor.id, actor.sessionId);
    }
    res.clearCookie(sessionCookie, cookie).status(204).end();
  });
  return router;
}

export async function authenticate(db: Database, token: unknown, config: IdentityPolicy, transport: keyof typeof audiences = 'web'): Promise<Session | null> {
  if (typeof token !== 'string') return null;
  const [normal, demo] = audiences[transport];
  let claims: string | jwt.JwtPayload;
  try { claims = jwt.verify(token, config.secret, { algorithms: ['HS256'], issuer, audience: config.publicDemo ? [normal, demo] : normal }); }
  catch { return null; }
  if (typeof claims === 'string' || !z.uuid().safeParse(claims.sub).success || !z.uuid().safeParse(claims.jti).success) return null;
  const [user] = await db.select({ ...publicUser, sessionId: sessions.id, expiresAt: sessions.expiresAt })
    .from(sessions).innerJoin(users, eq(sessions.userId, users.id))
    .where(and(eq(sessions.id, claims.jti!), eq(users.id, claims.sub!), eq(users.active, true), gt(sessions.expiresAt, new Date())));
  if (!user) return null;
  const actor = identity(user, config);
  if (!actor || (claims.aud === demo && !actor.readOnly)) return null;
  return { ...actor, sessionId: user.sessionId, expiresAt: user.expiresAt };
}

export function socketToken(header?: string) {
  return header?.split(/;\s*/).find(value => value.startsWith(sessionCookie + '='))?.slice(sessionCookie.length + 1);
}
