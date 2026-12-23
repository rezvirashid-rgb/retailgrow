import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { env, isProd } from './config/env';
import { poolStats } from './config/db';
import { redis } from './config/redis';
import { correlation, errorHandler, limiter, notFoundHandler } from './middleware/common';
import { logger } from './shared/logger';
import { metrics } from './shared/metrics';
import { openapi } from './shared/openapi';
import { withPlatform } from './shared/uow';
import { platformCtx } from './middleware/auth';
import { modules } from './modules';

export const state = { draining: false };
export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', env.TRUST_PROXY);
  app.use(correlation);
  // While stopping, each answer also closes its connection, so no request arrives on a socket that is about to go.
  app.use((_q, r, next) => { if (state.draining) r.setHeader('Connection', 'close'); next(); });
  app.use(helmet({ contentSecurityPolicy: { directives: { defaultSrc: ["'self'"], imgSrc: ["'self'", 'data:', 'blob:'], styleSrc: ["'self'", "'unsafe-inline'"], connectSrc: ["'self'"], objectSrc: ["'none'"], frameAncestors: ["'none'"], upgradeInsecureRequests: isProd ? [] : null } }, crossOriginResourcePolicy: { policy: 'same-site' } }));
  app.use(cors({ origin: env.CORS_ORIGINS, credentials: true, exposedHeaders: ['X-Correlation-Id', 'Content-Disposition', 'Idempotent-Replay'] }));

  app.get('/health/live', (_q, r) => void r.json({ status: 'ok' }));
  app.get('/health/ready', async (_q, r) => {
    const check = async (f: () => Promise<unknown>) => { try { await Promise.race([f(), new Promise((_, x) => setTimeout(() => x(new Error('timeout')), 3000))]); return 'ok'; } catch { return 'down'; } };
    const [database, queue] = await Promise.all([check(() => withPlatform(platformCtx(null, 'health', 'health', null), async () => 1)), check(() => redis().ping())]);
    const ready = database === 'ok' && !state.draining;
    r.status(ready ? 200 : 503).json({ status: ready ? 'ok' : 'unavailable', database, queue, draining: state.draining });
  });
  // For the monitoring system only. Without a token set, production does not answer at all.
  app.get('/metrics', async (q, r) => { if (env.METRICS_TOKEN ? q.headers.authorization !== `Bearer ${env.METRICS_TOKEN}` : isProd) return void r.status(404).end(); const p = await poolStats(); r.type('text/plain').send(metrics.render({ db_pool_size: p.size, db_pool_borrowed: p.borrowed, db_pool_pending: p.pending, db_pool_max: p.max })); });

  app.use('/api', (req, res, next) => { res.setHeader('Cache-Control', 'no-store'); res.on('finish', () => logger.info({ correlationId: (req as any).correlationId, method: req.method, path: req.originalUrl.split('?')[0], status: res.statusCode, tenantId: (req as any).ctx?.tenantId, userId: (req as any).ctx?.userId }, 'request')); next(); });
  app.use('/api/v1/hooks', express.raw({ type: '*/*', limit: '512kb' }));
  app.use(express.json({ limit: '2mb' }));
  app.use(cookieParser());
  // One limit for each signed-in person, and a wider one for each address that made-up tokens cannot get around.
  app.use('/api', limiter('address', 12_000, 60), limiter('api', 1200, 60, 'user'));
  app.get('/api/v1/openapi.json', (_q, r) => void r.json(openapi()));
  for (const [path, router] of modules) app.use(`/api/v1${path}`, router);
  app.use('/api', notFoundHandler);

  const web = resolve(process.cwd(), process.env.WEB_DIR ?? '../client/dist');
  if (existsSync(web)) {
    app.use(express.static(web, { index: false, setHeaders: (r, p) => r.setHeader('Cache-Control', /assets\//.test(p) ? 'public, max-age=31536000, immutable' : 'no-cache') }));
    app.get('/{*path}', (_q, r) => { r.setHeader('Cache-Control', 'no-cache'); r.sendFile(resolve(web, 'index.html')); });
  }
  app.use(errorHandler);
  return app;
}
