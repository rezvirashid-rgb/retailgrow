import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';

if (existsSync(resolve(process.cwd(), '.env'))) process.loadEnvFile(resolve(process.cwd(), '.env'));

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().default(4000),
  APP_NAME: z.string().default('RetailFlow'),
  PUBLIC_URL: z.string().default('http://localhost:5173'),
  /** Address of online shops. The star becomes each shop's own name. */
  SHOP_URL: z.string().regex(/^https?:\/\/\*\.[a-z0-9.-]+(:\d+)?$/i, 'SHOP_URL looks like https://*.example.com').default('http://*.localhost:3000'),
  /** The shop to show at any other address. For an installation with a single shop. */
  SHOP_DEFAULT: z.string().default(''),
  CORS_ORIGINS: z.string().default('http://localhost:5173').transform((s) => s.split(',').map((x) => x.trim()).filter(Boolean)),
  DB_HOST: z.string().default('127.0.0.1'), DB_PORT: z.coerce.number().default(1433), DB_NAME: z.string().regex(/^\w+$/).default('retailflow'),
  DB_TRUST_CERT: z.string().default('false').transform((v) => v === 'true'),
  DB_ADMIN_USER: z.string().default('sa'), DB_ADMIN_PASSWORD: z.string().default(''),
  DB_APP_USER: z.string().regex(/^\w+$/).default('rf_app'), DB_APP_PASSWORD: z.string(),
  DB_PLATFORM_USER: z.string().regex(/^\w+$/).default('rf_platform'), DB_PLATFORM_PASSWORD: z.string(),
  DB_POOL_MAX: z.coerce.number().default(30),
  REDIS_URL: z.string().default('redis://127.0.0.1:6379'),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  ENCRYPTION_KEY: z.string().refine((v) => Buffer.from(v, 'base64').length === 32, 'ENCRYPTION_KEY must be 32 bytes, base64 encoded'),
  STORAGE_DIR: z.string().default('./storage'),
  SMTP_URL: z.string().optional().transform((v) => v || undefined),
  /** How many proxies stand in front, or which addresses they have ("loopback, uniquelocal" for ones on a private network). */
  TRUST_PROXY: z.string().default('0').transform((v) => (/^\d+$/.test(v) ? Number(v) : v)),
  /** How long to keep serving after a stop signal, so a load balancer notices first. */
  DRAIN_SECONDS: z.coerce.number().min(0).max(20).default(5),
  METRICS_TOKEN: z.string().optional().transform((v) => v || undefined),
  LOG_LEVEL: z.string().default('info'),
});
const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error('Invalid configuration:\n' + parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`).join('\n'));
  process.exit(1);
}
export const env = parsed.data;
export const isProd = env.NODE_ENV === 'production';
