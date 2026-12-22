import { Redis } from 'ioredis';
import { env } from './env';
let client: Redis | null = null;
export const redis = () => (client ??= new Redis(env.REDIS_URL, { maxRetriesPerRequest: 1, enableOfflineQueue: false, lazyConnect: false }).on('error', () => {}));
/** BullMQ needs its own connection options. */
export const queueConnection = () => { const u = new URL(env.REDIS_URL); return { host: u.hostname, port: Number(u.port || 6379), password: u.password || undefined, username: u.username || undefined, db: Number(u.pathname.slice(1) || 0), maxRetriesPerRequest: null, ...(u.protocol === 'rediss:' ? { tls: {} } : {}) }; };
export async function closeRedis() { if (client) { client.disconnect(); client = null; } }
