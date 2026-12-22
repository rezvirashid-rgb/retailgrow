import sql from 'mssql';
import { env } from './env';

// BIGINT ids fit safely in a JS number; DECIMAL arrives as a float and is turned back into an exact 4-place string.
sql.valueHandler.set(sql.TYPES.BigInt, (v: unknown) => (v == null ? v : Number(v)));
for (const t of [sql.TYPES.Decimal, sql.TYPES.Numeric]) sql.valueHandler.set(t, (v: unknown) => (v == null ? v : (v as number).toFixed(4)));
sql.valueHandler.set(sql.TYPES.Date, (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : v));
sql.valueHandler.set(sql.TYPES.VarBinary, (v: unknown) => (Buffer.isBuffer(v) ? v.toString('hex') : v));
sql.valueHandler.set(sql.TYPES.Binary, (v: unknown) => (Buffer.isBuffer(v) ? v.toString('hex') : v));

const make = (user: string, password: string, max: number) => {
  let pool: Promise<sql.ConnectionPool> | null = null;
  return {
    get: () => (pool ??= new sql.ConnectionPool({
      server: env.DB_HOST, port: env.DB_PORT, database: env.DB_NAME, user, password,
      options: { encrypt: true, trustServerCertificate: env.DB_TRUST_CERT, useUTC: true, appName: env.APP_NAME },
      pool: { max, min: 0, idleTimeoutMillis: 30000, acquireTimeoutMillis: 15000 }, requestTimeout: 30000,
    }).connect().catch((e) => { pool = null; throw e; })),
    close: async () => { const p = pool; pool = null; if (p) await (await p).close(); },
  };
};
/** One pool per process and login. Business code never touches these: it uses withTenant / withPlatform. */
export const appPool = make(env.DB_APP_USER, env.DB_APP_PASSWORD, env.DB_POOL_MAX);
export const platformPool = make(env.DB_PLATFORM_USER, env.DB_PLATFORM_PASSWORD, 8);
export const closePools = () => Promise.all([appPool.close(), platformPool.close()]);
export async function poolStats() {
  const p = await appPool.get();
  return { size: p.size, available: p.available, pending: p.pending, borrowed: p.borrowed, max: env.DB_POOL_MAX };
}
