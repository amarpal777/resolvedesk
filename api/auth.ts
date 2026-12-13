import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { and, eq, gt } from 'drizzle-orm';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import type { Database } from './db';
import { audit, sessions, users } from './db/schema';
import { HttpError, type Actor } from './http';

const derive = promisify(scrypt);
const lifetime = 8 * 60 * 60;
const cookieName = 'rd_session';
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

export function authRoutes(db: Database, secret: string, secure: boolean, revoke: (id: string, sessionId?: string) => void, routerTrustProxy: number) {
  const router = Router();
  const cookie = { httpOnly: true, secure, sameSite: 'lax' as const, path: '/' };
  router.post('/login', rateLimit({ limit: 12, windowMs: 15 * 60_000, standardHeaders: 'draft-8', legacyHeaders: false,
    validate: { xForwardedForHeader: Boolean(routerTrustProxy) }, message: { error: 'Too many login attempts. Try again later.' } }), async (req, res) => {
    const input = z.object({ email: z.email().max(254), password: z.string().min(1).max(128) }).parse(req.body);
    const [user] = await db.select({ ...publicUser, active: users.active, passwordHash: users.passwordHash }).from(users).where(eq(users.email, input.email.toLowerCase()));
    const valid = await verifyPassword(input.password, user?.passwordHash ?? fallback);
    if (!user?.active || !valid) throw new HttpError(401, 'Invalid email or password');
    const { session, actor } = await db.transaction(async tx => {
      const [current] = await tx.select({ ...publicUser, active: users.active, passwordHash: users.passwordHash }).from(users).where(eq(users.id, user.id)).for('share');
      if (!current?.active || current.passwordHash !== user.passwordHash) throw new HttpError(401, 'Invalid email or password');
      const [entry] = await tx.insert(sessions).values({ userId: user.id, expiresAt: new Date(Date.now() + lifetime * 1000) }).returning();
      await tx.insert(audit).values({ actorId: user.id, action: 'auth.login', internal: true });
      const actor: Actor = { id: current.id, name: current.name, email: current.email, role: current.role };
      return { session: entry, actor };
    });
    const token = jwt.sign({ sub: user.id, jti: session.id }, secret, { algorithm: 'HS256', expiresIn: lifetime, issuer: 'resolvedesk', audience: 'resolvedesk-web' });
    res.cookie(cookieName, token, { ...cookie, maxAge: lifetime * 1000 }).json(actor);
  });
  router.post('/logout', async (req, res) => {
    const actor = await authenticate(db, req.cookies[cookieName], secret);
    if (actor) {
      await db.delete(sessions).where(eq(sessions.id, actor.sessionId));
      revoke(actor.id, actor.sessionId);
    }
    res.clearCookie(cookieName, cookie).status(204).end();
  });
  return router;
}

export async function authenticate(db: Database, token: unknown, secret: string) {
  if (typeof token !== 'string') return null;
  let claims: string | jwt.JwtPayload;
  try { claims = jwt.verify(token, secret, { algorithms: ['HS256'], issuer: 'resolvedesk', audience: 'resolvedesk-web' }); }
  catch { return null; }
  if (typeof claims === 'string' || !z.uuid().safeParse(claims.sub).success || !z.uuid().safeParse(claims.jti).success) return null;
  const [actor] = await db.select({ ...publicUser, sessionId: sessions.id, expiresAt: sessions.expiresAt })
    .from(sessions).innerJoin(users, eq(sessions.userId, users.id))
    .where(and(eq(sessions.id, claims.jti!), eq(users.id, claims.sub!), eq(users.active, true), gt(sessions.expiresAt, new Date())));
  return actor ?? null;
}

export function socketToken(header?: string) {
  return header?.split(/;\s*/).find(value => value.startsWith(cookieName + '='))?.slice(cookieName.length + 1);
}
