import { Redis } from 'ioredis';
import { env } from './env';
let client: Redis | null = null;
export const redis = () => (client ??= new Redis(env.REDIS_URL, { maxRetriesPerRequest: 1, enableOfflineQueue: false, lazyConnect: false }).on('error', () => {}));
/** Waits briefly for the first connection, so work queued at start-up is not lost. Fails fast when Redis is really down. */
export async function redisReady(ms = 2000): Promise<Redis> {
  const r = redis(); if (r.status === 'ready') return r;
  await new Promise<void>((ok, no) => { const t = setTimeout(() => { r.off('ready', done); no(new Error('Redis is not reachable')); }, ms), done = () => { clearTimeout(t); ok(); }; r.once('ready', done); });
  return r;
}
/** BullMQ needs its own connection options. */
export const queueConnection = () => { const u = new URL(env.REDIS_URL); return { host: u.hostname, port: Number(u.port || 6379), password: u.password || undefined, username: u.username || undefined, db: Number(u.pathname.slice(1) || 0), maxRetriesPerRequest: null, ...(u.protocol === 'rediss:' ? { tls: {} } : {}) }; };
export async function closeRedis() { if (client) { client.disconnect(); client = null; } }
