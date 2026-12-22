import { defineConfig } from 'vitest/config';
const e = process.env;
/** Tests use a real SQL Server and their own database. Passwords here are throwaway local values; CI overrides them. */
export default defineConfig({ test: {
  include: ['tests/**/*.test.ts'], globalSetup: ['tests/global.ts'], testTimeout: 60_000, hookTimeout: 90_000, maxWorkers: 4,
  env: { NODE_ENV: 'test', LOG_LEVEL: 'silent', DB_NAME: 'rf_test', DB_TRUST_CERT: 'true', DB_ADMIN_PASSWORD: e.DB_ADMIN_PASSWORD ?? 'Dev_Passw0rd!', DB_APP_PASSWORD: e.DB_APP_PASSWORD ?? 'App_Passw0rd!1', DB_PLATFORM_PASSWORD: e.DB_PLATFORM_PASSWORD ?? 'Plat_Passw0rd!1',
    JWT_SECRET: 'test-only-secret-test-only-secret-000', ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'), STORAGE_DIR: './storage-test', DB_POOL_MAX: e.DB_POOL_MAX ?? '20' },
} });
