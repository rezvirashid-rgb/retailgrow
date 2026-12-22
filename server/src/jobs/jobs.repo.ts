import type { Uow } from '../shared/uow';
export const pending = (db: Uow, limit: number, tenantId?: number) => db.q<{ tenantId: number; id: number; topic: string; payload: any }>(`SELECT TOP (@limit) TenantId, Id, Topic, PayloadJson FROM dbo.OutboxMessages WITH (UPDLOCK, READPAST, ROWLOCK) WHERE DispatchedAt IS NULL AND AvailableAt <= SYSUTCDATETIME()${tenantId ? ' AND TenantId = @tenant' : ''} ORDER BY Id`, { limit, ...(tenantId ? { tenant: tenantId } : {}) });
export const markDispatched = (db: Uow, rows: { tenantId: number; id: number }[]) => db.exec(`UPDATE o SET DispatchedAt = SYSUTCDATETIME() FROM dbo.OutboxMessages o JOIN OPENJSON(@ids) WITH (t BIGINT '$.tenantId', i BIGINT '$.id') j ON j.t = o.TenantId AND j.i = o.Id`, { ids: JSON.stringify(rows.map((r) => ({ tenantId: r.tenantId, id: r.id }))) });
export const activeTenants = async (db: Uow) => (await db.q<{ id: number }>(`SELECT Id FROM dbo.Tenants WHERE Status = 'ACTIVE' ORDER BY Id`)).map((r) => r.id);
export const recordFailure = (db: Uow, name: string, key: string | null, tenantId: number | null, attempts: number, error: string) => db.exec(`INSERT dbo.JobRuns (JobName, JobKey, TenantId, Status, Attempts, Error, FinishedAt) VALUES (@name, @key, @t, 'FAILED', @attempts, LEFT(@error, 1000), SYSUTCDATETIME())`, { name, key, t: tenantId, attempts, error });
export async function cleanup(db: Uow) {
  await db.exec(`DELETE TOP (5000) FROM dbo.OutboxMessages WHERE DispatchedAt < DATEADD(DAY, -14, SYSUTCDATETIME())`);
  await db.exec(`DELETE TOP (5000) FROM dbo.IdempotencyKeys WHERE CreatedAt < DATEADD(DAY, -30, SYSUTCDATETIME())`);
  await db.exec(`DELETE TOP (5000) FROM dbo.RefreshTokens WHERE ExpiresAt < DATEADD(DAY, -7, SYSUTCDATETIME())`);
  await db.exec(`DELETE TOP (5000) FROM dbo.PasswordResets WHERE ExpiresAt < DATEADD(DAY, -7, SYSUTCDATETIME())`);
  await db.exec(`DELETE TOP (5000) FROM dbo.JobRuns WHERE StartedAt < DATEADD(DAY, -90, SYSUTCDATETIME())`);
}
