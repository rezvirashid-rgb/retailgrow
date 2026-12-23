import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { ipKeyGenerator, rateLimit, type Store } from 'express-rate-limit';
import { RedisStore } from 'rate-limit-redis';
import { env } from '../config/env';
import { redis, redisReady } from '../config/redis';
import { AppError, badRequest, translateDbError } from '../shared/errors';
import { logger } from '../shared/logger';
import { metrics } from '../shared/metrics';

export function correlation(req: Request, res: Response, next: NextFunction) {
  const given = req.get('x-correlation-id');
  const cid = given && /^[\w-]{8,64}$/.test(given) ? given : randomUUID();
  (req as any).correlationId = cid; res.setHeader('X-Correlation-Id', cid);
  const t0 = performance.now();
  res.on('finish', () => metrics.request(req.method, res.statusCode, performance.now() - t0));
  next();
}
let starting = true;
/** Counters live in Redis so limits hold across processes. If Redis is down, requests are allowed rather than blocked. */
export const limiter = (name: string, max: number, windowSec: number, by: 'ip' | 'user' = 'ip', /** Count only refusals, so a busy shop behind one address is never locked out. */ failuresOnly = false) => rateLimit({
  skipSuccessfulRequests: failuresOnly,
  windowMs: windowSec * 1000, limit: env.NODE_ENV === 'test' ? Number(process.env[`TEST_LIMIT_${name.toUpperCase()}`] ?? 1e6) : max, standardHeaders: 'draft-7', legacyHeaders: false, passOnStoreError: true,
  keyGenerator: (req) => (by === 'user' && req.get('authorization') ? req.get('authorization')!.slice(-43) : ipKeyGenerator(req.ip ?? '')),
  store: env.NODE_ENV === 'test' ? undefined : (new RedisStore({ prefix: `rl:${name}:`, sendCommand: async (...a: string[]) => (starting ? await redisReady().finally(() => { starting = false; }) : redis()).call(a[0], ...a.slice(1)) as any }) as unknown as Store),
  handler: (_req, _res, next) => next(new AppError(429, 'RATE_LIMITED', 'Too many requests. Please wait and try again.')),
});
export const notFoundHandler = (_req: Request, _res: Response, next: NextFunction) => next(new AppError(404, 'NOT_FOUND', 'Endpoint not found'));
export function errorHandler(err: any, req: Request, res: Response, _next: NextFunction) {
  if (err?.type === 'entity.parse.failed') err = badRequest('Request body is not valid JSON');
  if (err?.type === 'entity.too.large' || err?.code === 'LIMIT_FILE_SIZE') err = new AppError(413, 'TOO_LARGE', 'The upload is too large');
  const e = translateDbError(err), correlationId = (req as any).correlationId;
  const known = e instanceof AppError;
  if (!known) { logger.error({ err, correlationId, path: req.path }, 'unhandled error'); metrics.error(); }
  if (res.headersSent) return res.destroy();
  res.status(known ? e.status : 500).json({ success: false, data: null, message: known ? e.message : 'Something went wrong. Please try again.', meta: null,
    error: { code: known ? e.code : 'INTERNAL', details: known ? e.details ?? null : null }, correlationId });
}
