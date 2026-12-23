import type { Permission } from '@rf/shared';
import { requirePerm, type Ctx } from '../../shared/context';
import { randomToken, sha256 } from '../../shared/crypto';
import { forbidden, unauthenticated } from '../../shared/errors';
import { withPlatform, type Uow } from '../../shared/uow';
import { storeContext } from '../countries/countries.service';
import * as repo from './developer.repo';

export const SCOPES = { 'products:read': 'Read products, prices and stock', 'customers:write': 'Find and add customers', 'orders:read': 'Read orders', 'orders:write': 'Create and cancel orders' } as const;
export type Scope = keyof typeof SCOPES;
const GRANTS: Record<Scope, Permission[]> = { 'products:read': ['catalog.read', 'stock.read'], 'customers:write': ['customers.read', 'customers.write'], 'orders:read': ['orders.read'], 'orders:write': ['orders.read', 'orders.write', 'customers.read', 'customers.write'] };
const cache = new Map<string, { at: number; ctx: Omit<Ctx, 'correlationId' | 'ip'> }>();

/** Turns a key into the caller's context: one tenant, one store, and only what its scopes allow. */
export async function keyContext(raw: string, correlationId: string, ip: string | null): Promise<Ctx> {
  const hash = sha256(raw), hit = cache.get(hash);
  if (hit && Date.now() - hit.at < 10_000) return { ...hit.ctx, correlationId, ip };
  const k = await withPlatform({ tenantId: 0, actorType: 'PLATFORM', userId: null, userName: 'API key', perms: new Map(), storeId: null, features: [], correlationId, ip }, async (db) => { const x = await repo.keyByHash(db, hash); if (x) await repo.touchKey(db, x.tenantId, x.id); return x; });
  if (!k) throw unauthenticated('This API key is not valid', 'BAD_API_KEY');
  if (k.tenantStatus !== 'ACTIVE') throw forbidden('This business account is suspended', 'TENANT_SUSPENDED');
  if (k.storeStatus !== 'ACTIVE') throw forbidden('The store of this key is not active', 'STORE_INACTIVE');
  const live = k.subStatus && k.subStatus !== 'CANCELLED' && (!k.endsAt || k.endsAt > new Date());
  const ctx = { tenantId: k.tenantId as number, actorType: 'API_KEY' as const, userId: null, userName: `API: ${k.name}`, keyId: k.id as number, storeId: k.storeId as number, features: live ? (k.features as string[] | null) ?? [] : [], perms: new Map((k.scopes as Scope[]).flatMap((s) => GRANTS[s] ?? []).map((p) => [p, [k.storeId as number]])) };
  if (cache.size > 2000) cache.clear(); cache.set(hash, { at: Date.now(), ctx });
  return { ...ctx, correlationId, ip };
}
export async function createKey(db: Uow, i: { name: string; storeId: number; scopes: Scope[]; expiresAt?: string | null }) {
  requirePerm(db.ctx, 'integrations.manage', i.storeId); await storeContext(db, i.storeId);
  const key = `rfk_${randomToken(32)}`;
  const id = await db.insert('ApiKeys', { Name: i.name, StoreId: i.storeId, ScopesJson: JSON.stringify([...new Set(i.scopes)]), Hint: key.slice(-4), KeyHash: sha256(key), ExpiresAt: i.expiresAt ? new Date(`${i.expiresAt}T23:59:59Z`) : null, CreatedBy: db.ctx.userId });
  await db.audit('CREATE', 'ApiKeys', id, { after: { name: i.name, scopes: i.scopes, storeId: i.storeId, expiresAt: i.expiresAt }, storeId: i.storeId });
  return { id, key };
}
export async function revokeKey(db: Uow, id: number) {
  const k = await db.get('ApiKeys', id, 'API key'); if (k.status === 'REVOKED') return;
  await db.update('ApiKeys', id, { Status: 'REVOKED', RevokedAt: new Date() }); await db.audit('REVOKE', 'ApiKeys', id, { before: { name: k.name } }); db.afterCommit.push(() => cache.clear());
}
