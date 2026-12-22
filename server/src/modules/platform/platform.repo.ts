import type { PageQuery, Uow } from '../../shared/uow';
export const adminByEmail = (db: Uow, email: string) => db.one(`SELECT * FROM dbo.PlatformAdmins WHERE Email = @email`, { email });
export const adminFailure = (db: Uow, id: number) => db.exec(`UPDATE dbo.PlatformAdmins SET FailedAttempts = CASE WHEN FailedAttempts >= 4 THEN 0 ELSE FailedAttempts + 1 END, LockedUntil = CASE WHEN FailedAttempts >= 4 THEN DATEADD(MINUTE, 15, SYSUTCDATETIME()) ELSE LockedUntil END WHERE Id = @id`, { id });
export const adminSuccess = (db: Uow, id: number) => db.exec(`UPDATE dbo.PlatformAdmins SET FailedAttempts = 0, LockedUntil = NULL WHERE Id = @id`, { id });
export const upsertAdmin = (db: Uow, email: string, name: string, hash: string) => db.exec(`UPDATE dbo.PlatformAdmins SET PasswordHash = @hash, Name = @name WHERE Email = @email; IF @@ROWCOUNT = 0 INSERT dbo.PlatformAdmins (Email, Name, PasswordHash) VALUES (@email, @name, @hash)`, { email, name, hash });
export const createTenant = async (db: Uow, code: string, name: string) => (await db.one<{ id: number }>(`INSERT dbo.Tenants (Code, Name) OUTPUT inserted.Id VALUES (@code, @name)`, { code, name }))!.id;
export const tenants = (db: Uow, q: PageQuery & { status?: string }) => db.page({
  select: `t.Id, t.Code, t.Name, t.Status, t.CreatedAt, p.Name PlanName, p.Code PlanCode, s.Status SubStatus, s.EndsAt, (SELECT COUNT(*) FROM dbo.Stores x WHERE x.TenantId = t.Id) Stores, (SELECT COUNT(*) FROM dbo.Users x WHERE x.TenantId = t.Id) Users,
    (SELECT STRING_AGG(c.CountryCode, ', ') FROM (SELECT DISTINCT CountryCode FROM dbo.LegalEntities e WHERE e.TenantId = t.Id) c) Countries, (SELECT MAX(LastLoginAt) FROM dbo.Users x WHERE x.TenantId = t.Id) LastLoginAt`,
  from: 'dbo.Tenants t LEFT JOIN dbo.TenantSubscriptions s ON s.TenantId = t.Id LEFT JOIN dbo.SubscriptionPlans p ON p.Id = s.PlanId', query: q, sort: { name: 't.Name', code: 't.Code', createdAt: 't.CreatedAt', status: 't.Status' }, defaultSort: 't.CreatedAt DESC', tie: 't.Id',
  params: { s: q.search ? `%${q.search}%` : null, status: q.status }, where: [q.search && '(t.Name LIKE @s OR t.Code LIKE @s)', q.status && 't.Status = @status'] });
export const plans = (db: Uow) => db.q(`SELECT p.*, (SELECT COUNT(*) FROM dbo.TenantSubscriptions s WHERE s.PlanId = p.Id) Tenants FROM dbo.SubscriptionPlans p ORDER BY p.PriceMonthly`);
export const plan = (db: Uow, code: string) => db.one(`SELECT * FROM dbo.SubscriptionPlans WHERE Code = @code AND Status = 'ACTIVE'`, { code });
export const savePlan = (db: Uow, p: any) => db.exec(`UPDATE dbo.SubscriptionPlans SET Name = @name, PriceMonthly = @price, CurrencyCode = @currency, MaxStores = @maxStores, MaxUsers = @maxUsers, MaxProducts = @maxProducts, FeaturesJson = @features, Status = @status WHERE Code = @code;
  IF @@ROWCOUNT = 0 INSERT dbo.SubscriptionPlans (Code, Name, PriceMonthly, CurrencyCode, MaxStores, MaxUsers, MaxProducts, FeaturesJson, Status) VALUES (@code, @name, @price, @currency, @maxStores, @maxUsers, @maxProducts, @features, @status)`, p);
export const subscribe = (db: Uow, tenantId: number, planId: number, status: string, endsAt: Date | null) => db.exec(`UPDATE dbo.TenantSubscriptions SET PlanId = @planId, Status = @status, EndsAt = @endsAt WHERE TenantId = @t; IF @@ROWCOUNT = 0 INSERT dbo.TenantSubscriptions (TenantId, PlanId, Status, EndsAt) VALUES (@t, @planId, @status, @endsAt)`, { t: tenantId, planId, status, endsAt });
export const setTenantStatus = (db: Uow, tenantId: number, status: string) => db.exec(`UPDATE dbo.Tenants SET Status = @status WHERE Id = @t`, { t: tenantId, status });
export const overview = async (db: Uow) => ({
  ...(await db.one(`SELECT (SELECT COUNT(*) FROM dbo.Tenants WHERE Status = 'ACTIVE') ActiveTenants, (SELECT COUNT(*) FROM dbo.Tenants) Tenants, (SELECT COUNT(*) FROM dbo.Stores WHERE Status = 'ACTIVE') Stores, (SELECT COUNT(*) FROM dbo.Users WHERE Status = 'ACTIVE') Users,
    (SELECT COUNT(*) FROM dbo.OutboxMessages WHERE DispatchedAt IS NULL) OutboxPending, (SELECT COUNT(*) FROM dbo.JobRuns WHERE Status = 'FAILED' AND StartedAt > DATEADD(DAY, -1, SYSUTCDATETIME())) FailedJobs`)),
  recentFailures: await db.q(`SELECT TOP 20 * FROM dbo.JobRuns WHERE Status = 'FAILED' ORDER BY Id DESC`) });
export const activeTenantIds = async (db: Uow) => (await db.q<{ id: number }>(`SELECT Id FROM dbo.Tenants WHERE Status = 'ACTIVE'`)).map((r) => r.id);
