import express from 'express';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import { rateLimit } from 'express-rate-limit';
import swagger from 'swagger-ui-express';
import { authenticate, authRoutes, realtimeToken, sessionCookie, type AuthConfig } from './auth';
import type { Database } from './db';
import { handleError, HttpError } from './http';
import { operationRoutes } from './operations';
import { ticketRoutes } from './tickets';
import type { Publish } from './ticket-events';
import { spec } from './openapi';

export function makeApp(db: Database, config: AuthConfig & { origin: string },
  publish: Publish = () => {}, revoke: (id: string, sessionId?: string) => void = () => {}) {
  const app = express();
  app.disable('x-powered-by');
  if (config.trustProxy) app.set('trust proxy', config.trustProxy);
  app.use(helmet({ contentSecurityPolicy: { directives: { upgradeInsecureRequests: config.secure ? [] : null } } }));
  app.use(cors({ origin: config.origin, credentials: true }), cookieParser());
  app.get('/api/health', (_req, res) => res.json({ status: 'ok' }));
  if (config.publicDemo) {
    app.use('/api', rateLimit({ limit: 360, windowMs: 60_000, keyGenerator: () => 'public-demo',
      standardHeaders: 'draft-8', legacyHeaders: false,
      message: { error: 'The public demo is busy. Try again shortly.' } }));
  }
  app.use('/api', rateLimit({ limit: 360, windowMs: 60_000,
    validate: { xForwardedForHeader: Boolean(config.trustProxy) }, standardHeaders: 'draft-8', legacyHeaders: false,
    message: { error: 'Too many requests. Try again shortly.' } }));
  app.get('/api/openapi.json', (_req, res) => res.json(spec));
  const swaggerOptions = { customSiteTitle: 'ResolveDesk API' };
  const swaggerPage = swagger.generateHTML(spec, swaggerOptions).replaceAll('="./', '="/api/docs/');
  app.get('/api/docs', (_req, res) => res.type('html').send(swaggerPage));
  app.use('/api/docs', ...swagger.serveFiles(spec, swaggerOptions));
  app.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      const origin = req.get('origin');
      if (req.get('sec-fetch-site') === 'cross-site' || (origin && origin !== config.origin)) return next(new HttpError(403, 'Request origin is not allowed'));
      if (req.path !== '/auth/login' && req.path !== '/auth/logout' && !req.is('application/json') && !req.is('multipart/form-data')) {
        return next(new HttpError(415, 'Use a JSON or multipart request'));
      }
    }
    next();
  });
  app.use('/api', express.json({ limit: '64kb' }));
  app.use('/api/auth', authRoutes(db, config, revoke));
  app.use('/api', async (req, _res, next) => {
    const actor = await authenticate(db, req.cookies[sessionCookie], config);
    if (!actor) throw new HttpError(401, 'Sign in to continue');
    if (actor.readOnly && !['GET', 'HEAD', 'OPTIONS'].includes(req.method)) throw new HttpError(403, 'Public demo access is read-only');
    req.actor = actor;
    next();
  });
  app.get('/api/auth/me', (req, res) => {
    const { id, name, email, role, readOnly } = req.actor;
    res.json({ id, name, email, role, readOnly });
  });
  app.get('/api/auth/realtime', (req, res) => res.json({ token: realtimeToken(req.actor, config.secret) }));
  app.use('/api/tickets', ticketRoutes(db, publish));
  app.use('/api', operationRoutes(db, revoke));
  app.use((_req, _res, next) => next(new HttpError(404, 'Endpoint not found')));
  app.use(handleError);
  return app;
}
