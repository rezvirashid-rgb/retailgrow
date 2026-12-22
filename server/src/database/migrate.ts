import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import sql from 'mssql';
import { PERMISSIONS, countryPacks } from '@rf/shared';
import { env } from '../config/env';
import { sha256 } from '../shared/crypto';

const adminConfig = (database: string): sql.config => ({
  server: env.DB_HOST, port: env.DB_PORT, user: env.DB_ADMIN_USER, password: env.DB_ADMIN_PASSWORD, database,
  options: { encrypt: true, trustServerCertificate: env.DB_TRUST_CERT }, pool: { max: 1, min: 0 }, requestTimeout: 120000,
});
export const openAdmin = (database: string) => new sql.ConnectionPool(adminConfig(database)).connect();
const quote = (v: string) => `'${v.replace(/'/g, "''")}'`;

/** Creates the database and its two logins, applies new migrations, and refreshes reference data. Safe to re-run. */
export async function migrate(log: (m: string) => void = console.log): Promise<void> {
  const master = await openAdmin('master');
  try {
    await master.query(`IF DB_ID(${quote(env.DB_NAME)}) IS NULL CREATE DATABASE [${env.DB_NAME}]`);
    await master.query(`IF (SELECT is_read_committed_snapshot_on FROM sys.databases WHERE name = ${quote(env.DB_NAME)}) = 0 ALTER DATABASE [${env.DB_NAME}] SET READ_COMMITTED_SNAPSHOT ON WITH ROLLBACK IMMEDIATE`);
    for (const [u, p] of [[env.DB_APP_USER, env.DB_APP_PASSWORD], [env.DB_PLATFORM_USER, env.DB_PLATFORM_PASSWORD]]) {
      await master.query(`IF SUSER_ID(${quote(u)}) IS NULL CREATE LOGIN [${u}] WITH PASSWORD = ${quote(p)}`).catch((e) => { if (e.number !== 15025) throw e; });
    }
  } finally { await master.close(); }

  const db = await openAdmin(env.DB_NAME);
  try {
    await db.query(`IF OBJECT_ID('dbo.SchemaMigrations') IS NULL CREATE TABLE dbo.SchemaMigrations (Name NVARCHAR(200) NOT NULL PRIMARY KEY, Checksum NCHAR(64) NOT NULL, AppliedAt DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME())`);
    await db.query(`
      IF DATABASE_PRINCIPAL_ID('rf_app_role') IS NULL CREATE ROLE rf_app_role;
      IF DATABASE_PRINCIPAL_ID('rf_platform_role') IS NULL CREATE ROLE rf_platform_role;
      IF DATABASE_PRINCIPAL_ID('${env.DB_APP_USER}') IS NULL CREATE USER [${env.DB_APP_USER}] FOR LOGIN [${env.DB_APP_USER}];
      IF DATABASE_PRINCIPAL_ID('${env.DB_PLATFORM_USER}') IS NULL CREATE USER [${env.DB_PLATFORM_USER}] FOR LOGIN [${env.DB_PLATFORM_USER}];
      ALTER ROLE rf_app_role ADD MEMBER [${env.DB_APP_USER}]; ALTER ROLE rf_platform_role ADD MEMBER [${env.DB_PLATFORM_USER}];
      GRANT SELECT, INSERT, UPDATE, DELETE ON SCHEMA::dbo TO rf_app_role; GRANT SELECT, INSERT, UPDATE, DELETE ON SCHEMA::dbo TO rf_platform_role;
      GRANT EXECUTE ON SCHEMA::dbo TO rf_app_role;`);
    const applied = new Map((await db.query(`SELECT Name, Checksum FROM dbo.SchemaMigrations`)).recordset.map((r) => [r.Name as string, r.Checksum as string]));
    const dir = join(dirname(fileURLToPath(import.meta.url)), 'migrations');
    for (const name of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
      const text = readFileSync(join(dir, name), 'utf8'), checksum = sha256(text.replace(/\r\n/g, '\n'));
      if (applied.has(name)) {
        if (applied.get(name) !== checksum) throw new Error(`Migration ${name} was changed after it was applied. Add a new migration instead.`);
        continue;
      }
      const tx = new sql.Transaction(db);
      await tx.begin();
      try {
        for (const batch of text.split(/^\s*GO\s*$/im).filter((b) => b.trim())) await new sql.Request(tx).batch(batch);
        await new sql.Request(tx).input('n', name).input('c', checksum).query(`INSERT dbo.SchemaMigrations (Name, Checksum) VALUES (@n, @c)`);
        await tx.commit();
        log(`applied ${name}`);
      } catch (e) { await tx.rollback().catch(() => {}); throw e; }
    }
    await db.query(`EXEC sec.usp_apply_tenant_policies`);
    // The application may read, but never change, platform-owned tables.
    await db.query(`DENY INSERT, UPDATE, DELETE ON dbo.Countries TO rf_app_role; DENY INSERT, UPDATE, DELETE ON dbo.CountryPacks TO rf_app_role;
      DENY INSERT, UPDATE, DELETE ON dbo.SubscriptionPlans TO rf_app_role; DENY INSERT, UPDATE, DELETE ON dbo.TenantSubscriptions TO rf_app_role;
      DENY SELECT, INSERT, UPDATE, DELETE ON dbo.PlatformAdmins TO rf_app_role; DENY INSERT, UPDATE, DELETE ON dbo.SchemaMigrations TO rf_app_role;`);
    for (const [code, description] of Object.entries(PERMISSIONS)) {
      await db.request().input('c', code).input('d', description).query(`UPDATE dbo.Permissions SET Description = @d WHERE Code = @c; IF @@ROWCOUNT = 0 INSERT dbo.Permissions (Code, Description) VALUES (@c, @d)`);
    }
    for (const p of countryPacks) {
      await db.request().input('c', p.code).input('n', p.name).input('p', JSON.stringify(p)).query(`IF NOT EXISTS (SELECT 1 FROM dbo.Countries WHERE Code = @c)
        BEGIN INSERT dbo.Countries (Code, Name, CurrentVersion) VALUES (@c, @n, 1); INSERT dbo.CountryPacks (CountryCode, Version, PackJson, CreatedBy) VALUES (@c, 1, @p, 'system') END`);
    }
    await db.query(`IF NOT EXISTS (SELECT 1 FROM dbo.SubscriptionPlans) INSERT dbo.SubscriptionPlans (Code, Name, PriceMonthly, MaxStores, MaxUsers, MaxProducts, FeaturesJson) VALUES
      ('STARTER', 'Starter', 19, 1, 5, 2000, '[]'),
      ('GROWTH', 'Growth', 59, 5, 25, 20000, '["marketing","loyalty","multi_store","advanced_analytics"]'),
      ('ENTERPRISE', 'Enterprise', 199, NULL, NULL, NULL, '["marketing","loyalty","multi_store","advanced_analytics","api","webhooks"]')`);
  } finally { await db.close(); }
  // Row-Level Security hides tenant rows even from the owner, so tenant data is touched through the platform login.
  const platform = await new sql.ConnectionPool({ ...adminConfig(env.DB_NAME), user: env.DB_PLATFORM_USER, password: env.DB_PLATFORM_PASSWORD }).connect();
  try {
    await platform.query(`INSERT dbo.RolePermissions (TenantId, RoleId, Permission) SELECT r.TenantId, r.Id, p.Code FROM dbo.Roles r CROSS JOIN dbo.Permissions p WHERE r.IsSystem = 1 AND NOT EXISTS (SELECT 1 FROM dbo.RolePermissions x WHERE x.TenantId = r.TenantId AND x.RoleId = r.Id AND x.Permission = p.Code)`);
  } finally { await platform.close(); }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  migrate().then(() => process.exit(0), (e) => { console.error(e.message ?? e); process.exit(1); });
}
