import { randomUUID } from 'node:crypto';
import type { Permission } from '@rf/shared';
import { platformCtx, signAccess } from '../../middleware/auth';
import { systemCtx, type Ctx } from '../../shared/context';
import { burnPasswordTime, decrypt, encrypt, hashPassword, newTotpSecret, randomToken, sha256, verifyPassword, verifyTotp } from '../../shared/crypto';
import { AppError, badRequest, forbidden, rule, unauthenticated } from '../../shared/errors';
import { withPlatform, withTenant, type Uow } from '../../shared/uow';
import { env } from '../../config/env';
import * as repo from './auth.repo';

export const REFRESH_DAYS = 14;
const lookup = (cid: string, ip: string | null = null) => platformCtx(null, 'Sign-in', cid, ip);
const totpAad = (tenantId: number, userId: number) => `totp:${tenantId}:${userId}`;

export interface Principal { tenantId: number; userId: number; name: string; perms: Map<string, 'ALL' | number[]>; storeIds: number[]; features: string[]; mustChangePassword: boolean; info: any; stores: any[] }
const cache = new Map<string, { at: number; p: Principal }>();
export const forgetPrincipals = (tenantId: number) => { for (const k of cache.keys()) if (k.startsWith(`${tenantId}:`)) cache.delete(k); };

/** Loads the caller's live permissions. Cached for 10 seconds, so revoking access takes effect almost at once. */
export async function loadPrincipal(tenantId: number, userId: number, family: string): Promise<Principal> {
  const key = `${tenantId}:${userId}:${family}`, hit = cache.get(key);
  if (hit && Date.now() - hit.at < 10_000) return hit.p;
  const p = await withTenant(systemCtx(tenantId), async (db) => {
    const u = await repo.session(db, userId, family);
    if (!u || u.status !== 'ACTIVE' || u.revoked) throw unauthenticated('Your session has ended. Please sign in again.');
    if (u.tenantStatus !== 'ACTIVE') throw forbidden('This business account is suspended', 'TENANT_SUSPENDED');
    const perms = new Map<string, 'ALL' | number[]>();
    let everywhere = false; const own = new Set<number>();
    for (const g of await repo.grants(db, userId)) {
      if (g.storeId === null) { perms.set(g.permission, 'ALL'); everywhere = true; continue; }
      own.add(g.storeId);
      const cur = perms.get(g.permission);
      if (cur !== 'ALL') perms.set(g.permission, [...new Set([...(cur ?? []), g.storeId])]);
    }
    const stores = (await repo.activeStores(db)).filter((s) => everywhere || own.has(s.id));
    const live = u.subStatus && u.subStatus !== 'CANCELLED' && (!u.endsAt || u.endsAt > new Date());
    return { tenantId, userId, name: u.name, perms, stores, storeIds: stores.map((s) => s.id), features: live ? u.features ?? [] : [], mustChangePassword: u.mustChangePassword, info: u };
  });
  if (cache.size > 5000) cache.clear();
  cache.set(key, { at: Date.now(), p });
  return p;
}

async function issue(db: Uow, tenantId: number, userId: number, family: string, ip: string | null, ua: string | null) {
  const refresh = randomToken();
  await db.insert('RefreshTokens', { TenantId: tenantId, UserId: userId, FamilyId: family, TokenHash: sha256(refresh), ExpiresAt: new Date(Date.now() + REFRESH_DAYS * 864e5), Ip: ip, UserAgent: ua?.slice(0, 300) });
  return { refresh, access: await signAccess({ sub: String(userId), tid: tenantId, sid: family }, 'app') };
}

export async function login(i: { email: string; password: string; code?: string | null }, meta: { ip: string | null; ua: string | null; cid: string }) {
  const user = await withPlatform(lookup(meta.cid), (db) => repo.userByEmail(db, i.email.toLowerCase()));
  const bad = () => unauthenticated('Email or password is incorrect', 'BAD_CREDENTIALS');
  if (!user) { await burnPasswordTime(i.password); throw bad(); }
  const ctx: Ctx = { ...systemCtx(user.tenantId, meta.cid), userId: user.id, userName: user.name, actorType: 'USER', ip: meta.ip };
  const fail = async (action: string) => withTenant(ctx, async (db) => { await repo.recordFailure(db, user.tenantId, user.id); await db.audit(action, 'Users', user.id); });
  if (user.lockedUntil && user.lockedUntil > new Date()) { await burnPasswordTime(i.password); throw new AppError(429, 'ACCOUNT_LOCKED', 'Too many failed attempts. Try again in 15 minutes.'); }
  if (!await verifyPassword(user.passwordHash, i.password)) { await fail('LOGIN_FAILED'); throw bad(); }
  if (user.status !== 'ACTIVE') throw bad();
  if (user.tenantStatus !== 'ACTIVE') throw forbidden('This business account is suspended', 'TENANT_SUSPENDED');
  let step: number | null = null;
  if (user.totpEnabled) {
    if (!i.code) throw unauthenticated('Enter the code from your authenticator app', 'MFA_REQUIRED');
    step = verifyTotp(decrypt(user.totpSecretEnc, totpAad(user.tenantId, user.id)), i.code, user.totpLastStep);
    if (step === null) { await fail('MFA_FAILED'); throw unauthenticated('That code is not valid', 'MFA_INVALID'); }
  }
  return withTenant(ctx, async (db) => {
    await repo.recordSuccess(db, user.id, step);
    await db.audit('LOGIN', 'Users', user.id);
    return issue(db, user.tenantId, user.id, randomUUID(), meta.ip, meta.ua);
  });
}

/**
 * Rotates the refresh token. Seeing a used token again means it was copied, so the whole session is ended.
 * A 10-second grace covers two browser tabs refreshing together.
 */
export async function refresh(token: string, meta: { ip: string | null; ua: string | null; cid: string }) {
  const t = await withPlatform(lookup(meta.cid), (db) => repo.tokenByHash(db, sha256(token)));
  const ended = () => unauthenticated('Your session has ended. Please sign in again.', 'SESSION_ENDED');
  if (!t || t.revokedAt || t.expired || t.userStatus !== 'ACTIVE' || t.tenantStatus !== 'ACTIVE') throw ended();
  const ctx: Ctx = { ...systemCtx(t.tenantId, meta.cid), ip: meta.ip };
  if (t.usedAt && t.usedAgo > 10) {
    await withTenant(ctx, async (db) => { await repo.revokeFamily(db, t.tenantId, t.familyId); await db.audit('REFRESH_TOKEN_REUSED', 'Users', t.userId); });
    forgetPrincipals(t.tenantId);
    throw ended();
  }
  return withTenant(ctx, async (db) => { await repo.consumeToken(db, t.id); return issue(db, t.tenantId, t.userId, t.familyId, meta.ip, meta.ua); });
}
export async function logout(token: string | undefined, cid: string) {
  if (!token) return;
  await withPlatform(lookup(cid), async (db) => { const t = await repo.tokenByHash(db, sha256(token)); if (t) { await repo.revokeFamily(db, t.tenantId, t.familyId); forgetPrincipals(t.tenantId); } });
}

export async function forgotPassword(email: string, cid: string) {
  const u = await withPlatform(lookup(cid), (db) => repo.userByEmail(db, email.toLowerCase()));
  if (!u || u.status !== 'ACTIVE') return;
  const token = randomToken();
  await withTenant(systemCtx(u.tenantId, cid), async (db) => {
    await db.insert('PasswordResets', { UserId: u.id, TokenHash: sha256(token), ExpiresAt: new Date(Date.now() + 30 * 60e3) });
    await db.emit('email.system', { to: u.email, subject: `Reset your ${env.APP_NAME} password`, text: `Open this link within 30 minutes to choose a new password:\n${env.PUBLIC_URL}/reset-password?token=${token}\n\nIf you did not ask for this, ignore this email.` });
    await db.audit('PASSWORD_RESET_REQUESTED', 'Users', u.id);
  });
}
export async function resetPassword(token: string, password: string, cid: string) {
  const r = await withPlatform(lookup(cid), (db) => repo.resetByHash(db, sha256(token)));
  if (!r) throw badRequest('This reset link is invalid or has expired');
  await withTenant(systemCtx(r.tenantId, cid), async (db) => {
    if (!await repo.useReset(db, r.id)) throw badRequest('This reset link was already used');
    await setPassword(db, r.userId, password, false);
  });
}
export async function setPassword(db: Uow, userId: number, password: string, mustChange: boolean) {
  await db.update('Users', userId, { PasswordHash: await hashPassword(password), MustChangePassword: mustChange, FailedAttempts: 0 });
  await repo.revokeAll(db, userId);
  await db.audit('PASSWORD_CHANGED', 'Users', userId);
  db.afterCommit.push(() => forgetPrincipals(db.ctx.tenantId));
}
/** Every other session ends. The one that made the change continues under a new token. */
export async function changePassword(db: Uow, current: string, next: string, meta: { ip: string | null; ua: string | null }) {
  const u = await db.get('Users', db.ctx.userId!);
  if (!await verifyPassword(u.passwordHash, current)) throw rule('BAD_PASSWORD', 'Your current password is incorrect');
  await setPassword(db, u.id, next, false);
  return issue(db, db.ctx.tenantId, u.id, randomUUID(), meta.ip, meta.ua);
}
export async function startMfa(db: Uow) {
  const u = await db.get('Users', db.ctx.userId!);
  if (u.totpEnabled) throw rule('MFA_ON', 'Two-step sign-in is already on');
  const secret = newTotpSecret();
  await db.update('Users', u.id, { TotpSecretEnc: encrypt(secret, totpAad(db.ctx.tenantId, u.id)) });
  return { secret, uri: `otpauth://totp/${encodeURIComponent(env.APP_NAME)}:${encodeURIComponent(u.email)}?secret=${secret}&issuer=${encodeURIComponent(env.APP_NAME)}` };
}
export async function confirmMfa(db: Uow, code: string, enable: boolean) {
  const u = await db.get('Users', db.ctx.userId!);
  if (!u.totpSecretEnc) throw rule('MFA_NOT_STARTED', 'Start setup first');
  const step = verifyTotp(decrypt(u.totpSecretEnc, totpAad(db.ctx.tenantId, u.id)), code, u.totpLastStep);
  if (step === null) throw rule('MFA_INVALID', 'That code is not valid');
  await db.update('Users', u.id, enable ? { TotpEnabled: true, TotpLastStep: step } : { TotpEnabled: false, TotpSecretEnc: null });
  await db.audit(enable ? 'MFA_ENABLED' : 'MFA_DISABLED', 'Users', u.id);
  db.afterCommit.push(() => forgetPrincipals(db.ctx.tenantId));
}
export async function setPin(db: Uow, pin: string, password: string) {
  const u = await db.get('Users', db.ctx.userId!);
  if (!await verifyPassword(u.passwordHash, password)) throw rule('BAD_PASSWORD', 'Your password is incorrect');
  await db.update('Users', u.id, { PinHash: await hashPassword(pin), PinFailedAttempts: 0 });
  await db.audit('PIN_CHANGED', 'Users', u.id);
  db.afterCommit.push(() => forgetPrincipals(db.ctx.tenantId));
}

export interface Approval { userId: number; pin: string }
/**
 * Confirms a supervisor's PIN and that the supervisor holds `perm` in this store.
 * Runs in its own transaction so failed attempts are counted even when the sale rolls back.
 */
export async function verifyApproval(ctx: Ctx, a: Approval, perm: Permission, storeId: number | null): Promise<{ id: number; name: string }> {
  const r = await withTenant(ctx, async (db) => {
    const u = await db.find('Users', a.userId);
    if (!u || u.status !== 'ACTIVE' || !u.pinHash) return { error: 'This person cannot approve with a PIN' };
    if (u.pinLockedUntil && u.pinLockedUntil > new Date()) return { error: 'This PIN is locked for 5 minutes' };
    const ok = (await repo.grants(db, u.id)).some((g) => g.permission === perm && (g.storeId === null || g.storeId === storeId));
    if (!ok) return { error: `${u.name} is not allowed to approve this` };
    if (!await verifyPassword(u.pinHash, a.pin)) { await repo.pinFailure(db, u.id); await db.audit('PIN_FAILED', 'Users', u.id, { storeId }); return { error: 'Incorrect PIN' }; }
    if (u.pinFailedAttempts) await db.update('Users', u.id, { PinFailedAttempts: 0, PinLockedUntil: null });
    return { id: u.id as number, name: u.name as string };
  });
  if ('error' in r) throw forbidden(r.error, 'APPROVAL_REJECTED');
  return r as { id: number; name: string };
}
export const approvers = (db: Uow, perm: string) => repo.pinHolders(db, perm);

export async function me(db: Uow, p: Principal) {
  return {
    user: { id: p.userId, name: p.name, email: p.info.email, totpEnabled: p.info.totpEnabled, hasPin: !!p.info.hasPin, mustChangePassword: p.mustChangePassword },
    tenant: { id: p.tenantId, name: p.info.tenantName, code: p.info.tenantCode, settings: p.info.settings }, plan: { code: p.info.planCode, status: p.info.subStatus, endsAt: p.info.endsAt, features: p.features },
    permissions: Object.fromEntries(p.perms), roles: (await repo.roleNames(db, p.userId)).map((r) => r.name),
    stores: p.stores.map(({ pack, ...s }) => ({ ...s, country: { code: pack.code, name: pack.name, currency: pack.currency, taxName: pack.taxName, pricesIncludeTax: pack.pricesIncludeTax, tenders: pack.tenders, phonePrefix: pack.phonePrefix,
      taxId: pack.taxId, offlineSales: pack.offlineSales, fiscalYear: pack.fiscalYear, showLocalDate: pack.invoice.showLocalDate, buyerDetailsAbove: pack.buyerDetailsAbove, cashRounding: pack.cashRounding, taxCodes: pack.taxCodes } })),
    appName: env.APP_NAME,
  };
}
