import { signAccess, platformCtx } from '../../middleware/auth';
import type { Ctx } from '../../shared/context';
import { burnPasswordTime, hashPassword, verifyPassword } from '../../shared/crypto';
import { AppError, conflict, notFound, rule, unauthenticated } from '../../shared/errors';
import { withPlatform, type Uow } from '../../shared/uow';
import { countryPackSchema, type CountryPackInput } from '@rf/shared';
import { userByEmail } from '../auth/auth.repo';
import { forgetPrincipals } from '../auth/auth.service';
import * as countries from '../countries/countries.repo';
import { createEntity, createStore, seedRoles } from '../settings/settings.service';
import * as settingsRepo from '../settings/settings.repo';
import * as repo from './platform.repo';

export async function login(email: string, password: string, ip: string | null, cid: string) {
  const ctx = platformCtx(null, 'Sign-in', cid, ip);
  const a = await withPlatform(ctx, (db) => repo.adminByEmail(db, email));
  const bad = () => unauthenticated('Email or password is incorrect', 'BAD_CREDENTIALS');
  if (!a || a.status !== 'ACTIVE') { await burnPasswordTime(password); throw bad(); }
  if (a.lockedUntil && a.lockedUntil > new Date()) throw new AppError(429, 'ACCOUNT_LOCKED', 'Too many failed attempts. Try again in 15 minutes.');
  const ok = await verifyPassword(a.passwordHash, password);
  await withPlatform(ctx, (db) => (ok ? repo.adminSuccess(db, a.id) : repo.adminFailure(db, a.id)));
  if (!ok) throw bad();
  return { accessToken: await signAccess({ sub: String(a.id), sid: 'platform', name: a.name } as any, 'platform'), name: a.name };
}
/** Adds a platform admin, or gives an existing one a new password. Only from the command line. */
export async function createAdmin(email: string, name: string, password: string) {
  if (password.length < 12) throw rule('WEAK_PASSWORD', 'Use at least 12 characters');
  const hash = await hashPassword(password); await withPlatform(platformCtx(null, 'Command line', 'cli', null), (db) => repo.upsertAdmin(db, email, name, hash));
}
export interface ProvisionInput {
  code: string; name: string; planCode: string; trialDays?: number;
  admin: { name: string; email: string; password: string; mustChange?: boolean };
  entity: { code: string; name: string; countryCode: string; taxRegNo?: string | null; taxRegion?: string | null; address?: string | null };
  store: { code: string; name: string; timezone?: string; address?: string | null; taxRegion?: string | null; jurisdictions?: string[] };
}
/** Creates a business ready to trade: plan, legal entity, store, stockroom, till, roles and its first admin. All or nothing. */
export async function provision(ctx: Ctx, i: ProvisionInput) {
  const passwordHash = await hashPassword(i.admin.password);
  return withPlatform(ctx, async (root) => {
    const plan = await repo.plan(root, i.planCode);
    if (!plan) throw notFound('Plan');
    const tenantId = await repo.createTenant(root, i.code, i.name);
    const db = scoped(root, tenantId);
    await repo.subscribe(db, tenantId, plan.id, i.trialDays ? 'TRIAL' : 'ACTIVE', i.trialDays ? new Date(Date.now() + i.trialDays * 864e5) : null);
    const roles = await seedRoles(db);
    const entityId = await createEntity(db, i.entity);
    const pack = (await countries.current(db, i.entity.countryCode))!.pack;
    const storeId = await createStore(db, { legalEntityId: entityId, timezone: pack.timezones[0], ...i.store });
    if (await userByEmail(db, i.admin.email)) throw conflict('This email already has an account');
    const userId = await db.insert('Users', { Email: i.admin.email.toLowerCase(), Name: i.admin.name, PasswordHash: passwordHash, MustChangePassword: i.admin.mustChange ?? false });
    await settingsRepo.setUserRoles(db, userId, [{ roleId: roles.get('Admin')!, storeId: null }]);
    await db.insert('Employees', { UserId: userId, Code: await db.nextNumber('EMP'), Name: i.admin.name, Email: i.admin.email, Designation: 'Owner' });
    await db.audit('TENANT_CREATED', 'Tenants', tenantId, { after: { code: i.code, name: i.name, plan: i.planCode } });
    return { tenantId, entityId, storeId, userId, roles: Object.fromEntries(roles) as Record<string, number> };
  });
}
/** Re-binds a platform unit of work to one tenant, so shared services write to the right place. */
export const scoped = (root: Uow, tenantId: number): Uow => Object.assign(Object.create(Object.getPrototypeOf(root)), root, { ctx: { ...root.ctx, tenantId } });

export async function saveCountry(ctx: Ctx, input: CountryPackInput, status: string) {
  const pack = countryPackSchema.parse(input);
  return withPlatform(ctx, async (db) => {
    const cur = await countries.current(db, pack.code);
    if (cur && cur.pack.currency.code !== pack.currency.code) throw rule('CURRENCY_LOCKED', 'A country’s currency cannot change once it exists');
    return { code: pack.code, version: await countries.save(db, pack, status, ctx.userName) };
  });
}
export async function setSubscription(ctx: Ctx, tenantId: number, i: { planCode: string; status: string; endsAt?: string | null }) {
  return withPlatform(ctx, async (root) => {
    const plan = await repo.plan(root, i.planCode); if (!plan) throw notFound('Plan');
    const db = scoped(root, tenantId);
    await repo.subscribe(db, tenantId, plan.id, i.status, i.endsAt ? new Date(i.endsAt) : null);
    await db.audit('SUBSCRIPTION_CHANGED', 'Tenants', tenantId, { after: i }); root.afterCommit.push(() => forgetPrincipals(tenantId));
  });
}
export async function setTenantStatus(ctx: Ctx, tenantId: number, status: string) {
  return withPlatform(ctx, async (root) => { if (!await repo.setTenantStatus(root, tenantId, status)) throw notFound('Tenant'); await scoped(root, tenantId).audit('TENANT_STATUS', 'Tenants', tenantId, { after: { status } }); root.afterCommit.push(() => forgetPrincipals(tenantId)); });
}
