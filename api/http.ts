import type { Request, Response, NextFunction, RequestHandler } from 'express';
import { ZodError, z } from 'zod';
import { MulterError } from 'multer';
import type { Role } from '../shared/domain';

export type Actor = { id: string; name: string; email: string; role: Role; readOnly: boolean };
export type Session = Actor & { sessionId: string; expiresAt: Date };
declare module 'express-serve-static-core' {
  interface Request { actor: Session }
}
export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
export const uuid = z.uuid();
export const ticketId = z.coerce.number().int().min(1).max(2147483647);
export const longText = z.string().trim().min(1).max(15000);
export const title = z.string().trim().min(5).max(180);
export const pagination = {
  page: z.coerce.number().int().min(1).max(10000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
};
export const search = z.string().trim().max(180).optional();
export const contains = (input: string) => '%' + input.replace(/[\\%_]/g, '\\$&') + '%';
export const staff: RequestHandler = (req, _res, next) =>
  req.actor.role === 'employee' ? next(new HttpError(403, 'Staff access required')) : next();
export const admin: RequestHandler = (req, _res, next) =>
  req.actor.role !== 'admin' ? next(new HttpError(403, 'Administrator access required')) : next();

export function handleError(error: unknown, req: Request, res: Response, next: NextFunction) {
  if (res.headersSent) return next(new Error('Response could not be completed'));
  if (error instanceof HttpError) return res.status(error.status).json({ error: error.message });
  if (error instanceof ZodError) return res.status(400).json({ error: error.issues.map(issue => issue.path.join('.') + ' ' + issue.message).join('; ') });
  if (error instanceof MulterError) return res.status(error.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({ error: error.message });
  if (error instanceof SyntaxError && 'status' in error && error.status === 400) return res.status(400).json({ error: 'Malformed request body' });
  if (error instanceof Error && 'status' in error && error.status === 413) return res.status(413).json({ error: 'Request is too large' });
  reportError('HTTP request failed', error, { method: req.method });
  return res.status(500).json({ error: 'An unexpected error occurred' });
}

// Driver errors may include connection URLs, SQL bindings and file contents.
export function reportError(context: string, error: unknown, metadata: Record<string, unknown> = {}) {
  const cause = error instanceof Error && error.cause ? error.cause : error;
  const code = typeof cause === 'object' && cause && 'code' in cause && typeof cause.code === 'string'
    && /^[A-Z0-9_]{1,32}$/.test(cause.code) ? cause.code : undefined;
  console.error(context, { ...metadata, code });
}
