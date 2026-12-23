import type { Permission } from '@rf/shared';
import { badRequest, forbidden } from './errors';

export interface Ctx {
  tenantId: number;
  actorType: 'USER' | 'SYSTEM' | 'API_KEY' | 'PLATFORM' | 'SHOPPER';
  userId: number | null;
  userName: string;
  /** Permission → 'ALL' stores, or the list of stores it applies to. */
  perms: Map<string, 'ALL' | number[]>;
  storeId: number | null;
  features: string[];
  correlationId: string;
  ip: string | null;
  /** Set when the caller is another system. */
  keyId?: number;
}
export const systemCtx = (tenantId: number, correlationId = `job-${Date.now().toString(36)}`): Ctx => ({
  tenantId, actorType: 'SYSTEM', userId: null, userName: 'System', perms: new Map(), storeId: null, features: [], correlationId, ip: null,
});
const unrestricted = (c: Ctx) => c.actorType === 'SYSTEM' || c.actorType === 'PLATFORM';
export function can(ctx: Ctx, perm: Permission, storeId?: number | null): boolean {
  if (unrestricted(ctx)) return true;
  const s = ctx.perms.get(perm);
  return !!s && (s === 'ALL' || storeId == null || s.includes(storeId));
}
export function requirePerm(ctx: Ctx, perm: Permission, storeId?: number | null): void {
  if (!can(ctx, perm, storeId)) throw forbidden(storeId != null && ctx.perms.has(perm) ? 'You do not have access to this store' : undefined);
}
/** Stores the caller may use this permission in; null = all. */
export function storesFor(ctx: Ctx, perm: Permission): number[] | null {
  if (unrestricted(ctx)) return null;
  const s = ctx.perms.get(perm);
  return s === 'ALL' ? null : s ?? [];
}
/** The store chosen for this request. */
export function storeOf(ctx: Ctx): number {
  if (!ctx.storeId) throw badRequest('Choose a store first');
  return ctx.storeId;
}
