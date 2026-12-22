import type { Permission } from '@rf/shared';
import type { PageQuery, Uow } from '../../shared/uow';

export const tenant = async (db: Uow) => (await db.one(`SELECT * FROM dbo.Tenants WHERE Id = @tid`))!;
export const saveTenant = (db: Uow, name: string, settings: unknown) => db.exec(`UPDATE dbo.Tenants SET Name = @name, SettingsJson = @s WHERE Id = @tid`, { name, s: JSON.stringify(settings) });
export const usage = async (db: Uow) => (await db.one(`SELECT p.*, s.Status SubStatus, s.EndsAt, (SELECT COUNT(*) FROM dbo.Stores WHERE TenantId = @tid AND Status = 'ACTIVE') Stores, (SELECT COUNT(*) FROM dbo.Users WHERE TenantId = @tid AND Status = 'ACTIVE') Users,
  (SELECT COUNT(*) FROM dbo.Products WHERE TenantId = @tid AND Status <> 'ARCHIVED') Products FROM dbo.TenantSubscriptions s JOIN dbo.SubscriptionPlans p ON p.Id = s.PlanId WHERE s.TenantId = @tid`))!;
/** Serialises plan-limit checks for one tenant so parallel requests cannot both use the last slot. */
export const lockTenant = (db: Uow) => db.q(`DECLARE @r INT, @k NVARCHAR(60) = CONCAT('tenant-limit-', @tid); EXEC @r = sp_getapplock @Resource = @k, @LockMode = 'Exclusive', @LockOwner = 'Transaction', @LockTimeout = 5000; SELECT @r Result`);

export const entities = (db: Uow) => db.q(`SELECT e.*, c.Name CountryName, c.CurrentVersion LatestVersion, (SELECT COUNT(*) FROM dbo.Stores s WHERE s.TenantId = e.TenantId AND s.LegalEntityId = e.Id) StoreCount, (SELECT LockedThrough FROM dbo.PeriodLocks l WHERE l.TenantId = e.TenantId AND l.LegalEntityId = e.Id) LockedThrough
  FROM dbo.LegalEntities e JOIN dbo.Countries c ON c.Code = e.CountryCode WHERE e.TenantId = @tid ORDER BY e.Name`);
export const stores = (db: Uow) => db.q(`SELECT s.*, e.Name EntityName, e.CountryCode, e.CurrencyCode, w.Name WarehouseName, (SELECT COUNT(*) FROM dbo.Terminals t WHERE t.TenantId = s.TenantId AND t.StoreId = s.Id AND t.Status = 'ACTIVE') TerminalCount
  FROM dbo.Stores s JOIN dbo.LegalEntities e ON e.TenantId = s.TenantId AND e.Id = s.LegalEntityId LEFT JOIN dbo.Warehouses w ON w.TenantId = s.TenantId AND w.Id = s.DefaultWarehouseId WHERE s.TenantId = @tid ORDER BY s.Name`);
export const terminals = (db: Uow, storeId?: number | null, perm?: string | null) => db.q(`SELECT t.*, s.Name StoreName, s.Code StoreCode FROM dbo.Terminals t JOIN dbo.Stores s ON s.TenantId = t.TenantId AND s.Id = t.StoreId WHERE t.TenantId = @tid AND (@storeId IS NULL OR t.StoreId = @storeId)${perm ? ` AND ${perm}` : ''} ORDER BY s.Name, t.Code`, { storeId });

export const roles = (db: Uow) => db.q(`SELECT r.*, (SELECT COUNT(DISTINCT UserId) FROM dbo.UserRoles u WHERE u.TenantId = r.TenantId AND u.RoleId = r.Id) UserCount, (SELECT STRING_AGG(CAST(Permission AS NVARCHAR(MAX)), ',') FROM dbo.RolePermissions p WHERE p.TenantId = r.TenantId AND p.RoleId = r.Id) Permissions FROM dbo.Roles r WHERE r.TenantId = @tid ORDER BY r.IsSystem DESC, r.Name`);
export async function setRolePermissions(db: Uow, roleId: number, perms: Permission[]) {
  await db.exec(`DELETE dbo.RolePermissions WHERE TenantId = @tid AND RoleId = @roleId`, { roleId });
  await db.insertMany('RolePermissions', perms.map((p) => ({ RoleId: roleId, Permission: p })));
}
export const deleteRole = (db: Uow, id: number) => db.exec(`DELETE dbo.Roles WHERE TenantId = @tid AND Id = @id AND IsSystem = 0`, { id });
export const userRoles = (db: Uow, userId: number) => db.q(`SELECT ur.RoleId, ur.StoreId, r.Name RoleName, s.Name StoreName FROM dbo.UserRoles ur JOIN dbo.Roles r ON r.TenantId = ur.TenantId AND r.Id = ur.RoleId LEFT JOIN dbo.Stores s ON s.TenantId = ur.TenantId AND s.Id = ur.StoreId WHERE ur.TenantId = @tid AND ur.UserId = @userId`, { userId });
export async function setUserRoles(db: Uow, userId: number, roles: { roleId: number; storeId: number | null }[]) {
  await db.exec(`DELETE dbo.UserRoles WHERE TenantId = @tid AND UserId = @userId`, { userId });
  await db.insertMany('UserRoles', roles.map((r) => ({ UserId: userId, RoleId: r.roleId, StoreId: r.storeId })));
}
/** Active users with a tenant-wide role that can manage roles: there must always be at least one. */
export const roleAdmins = async (db: Uow) => (await db.one<{ n: number }>(`SELECT COUNT(DISTINCT u.Id) n FROM dbo.Users u JOIN dbo.UserRoles ur ON ur.TenantId = u.TenantId AND ur.UserId = u.Id JOIN dbo.RolePermissions p ON p.TenantId = ur.TenantId AND p.RoleId = ur.RoleId WHERE u.TenantId = @tid AND u.Status = 'ACTIVE' AND ur.StoreId IS NULL AND p.Permission = 'roles.write'`))!.n;

export const audit = (db: Uow, q: PageQuery & { entity?: string; entityId?: string; actorId?: number; action?: string; from?: string; to?: string }) => db.page({
  select: 'a.*, s.Name StoreName', from: 'dbo.AuditLogs a LEFT JOIN dbo.Stores s ON s.TenantId = a.TenantId AND s.Id = a.StoreId', query: q, sort: { at: 'a.At', action: 'a.Action', entity: 'a.Entity', actorName: 'a.ActorName' }, defaultSort: 'a.Id DESC',
  params: { entity: q.entity, entityId: q.entityId, actorId: q.actorId, action: q.action, from: q.from, to: q.to, s: q.search ? `%${q.search}%` : null },
  where: ['a.TenantId = @tid', q.entity && 'a.Entity = @entity', q.entityId && 'a.EntityId = @entityId', q.actorId && 'a.ActorId = @actorId', q.action && 'a.Action = @action', q.from && 'a.At >= @from', q.to && 'a.At < DATEADD(DAY, 1, CAST(@to AS DATE))', q.search && '(a.Action LIKE @s OR a.Entity LIKE @s OR a.ActorName LIKE @s OR a.EntityId LIKE @s)'] });
export const statusHistory = (db: Uow, entityType: string, entityId: number) => db.q(`SELECT * FROM dbo.StatusHistory WHERE TenantId = @tid AND EntityType = @entityType AND EntityId = @entityId ORDER BY Id`, { entityType, entityId });
