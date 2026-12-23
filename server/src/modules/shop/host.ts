import type { Request } from 'express';
import { env } from '../../config/env';
import { platformCtx } from '../../middleware/auth';
import { hmacHex, safeEqual } from '../../shared/crypto';
import { AppError } from '../../shared/errors';
import type { Ctx } from '../../shared/context';
import { withPlatform, type Row } from '../../shared/uow';
import * as repo from './shop.repo';

/** The online shop behind a web address. */
export interface ShopRef { tenantId: number; id: number; slug: string; open: boolean; storeId: number; entityId: number }
const TTL = 30_000, seen = new Map<string, { at: number; ref: ShopRef | null }>();
const [scheme, rest] = env.SHOP_URL.split('*.'), base = `.${rest.replace(/:\d+$/, '').toLowerCase()}`;
export const shopUrl = (slug: string, domain?: string | null) => (domain ? `https://${domain}` : `${scheme}${slug}.${rest}`);
export const forgetHosts = (tenantId: number) => { for (const [h, v] of seen) if (!v.ref || v.ref.tenantId === tenantId) seen.delete(h); };

/** Its owner may look at a shop before it opens, with a link that works for a day. */
const sign = (shopId: number, until: number) => hmacHex(env.JWT_SECRET, `preview:${shopId}:${until}`).slice(0, 32);
export const previewToken = (shopId: number) => { const until = Date.now() + 864e5; return `${until}.${sign(shopId, until)}`; };
const previews = (token: string | undefined, shopId: number) => { const [until, s] = (token ?? '').split('.'); return !!s && Number(until) > Date.now() && safeEqual(sign(shopId, Number(until)), s); };

export async function resolve(host: string): Promise<ShopRef | null> {
  const h = host.toLowerCase().replace(/:\d+$/, '').slice(0, 200), hit = seen.get(h); if (hit && Date.now() - hit.at < TTL) return hit.ref;
  const slug = h.endsWith(base) ? h.slice(0, -base.length) : null, ref = await withPlatform(platformCtx(null, 'Shop', 'shop-host', null), async (db) => {
    const r: Row | undefined = (slug ? /^[a-z0-9-]{1,40}$/.test(slug) && await repo.bySlug(db, slug) : await repo.byDomain(db, h) || (env.SHOP_DEFAULT && await repo.bySlug(db, env.SHOP_DEFAULT))) || undefined;
    const live = r && r.tenantStatus === 'ACTIVE' && r.subStatus && r.subStatus !== 'CANCELLED' && (!r.endsAt || r.endsAt > new Date()) && (r.features ?? []).includes('online_shop');
    return live ? { tenantId: r.tenantId, id: r.id, slug: r.slug, open: r.status === 'OPEN', storeId: r.storeId, entityId: r.legalEntityId } : null;
  });
  if (seen.size > 2000) seen.clear(); seen.set(h, { at: Date.now(), ref }); return ref;
}
/** The address decides which shop answers. Nothing else in the request can choose it. */
export async function shopOf(req: Request, o: { browse?: boolean } = {}): Promise<ShopRef> {
  const ref = await resolve(req.get('x-shop-host') ?? req.hostname ?? ''); if (!ref) throw new AppError(404, 'NO_SHOP', 'There is no shop at this address');
  if (!ref.open && !(o.browse && previews(req.get('x-shop-preview'), ref.id))) throw new AppError(503, 'SHOP_CLOSED', 'This shop is not open at the moment');
  return ref;
}
/** A shopper may order in this shop's own stores and nothing more. */
export const shopperCtx = (s: ShopRef, req: Request | null, storeIds = [s.storeId], name = 'Online shop'): Ctx => ({ tenantId: s.tenantId, actorType: 'SHOPPER', userId: null, userName: name, perms: new Map([['orders.write', storeIds], ['pos.price_override', storeIds]]), storeId: s.storeId, features: ['online_shop'], correlationId: (req as any)?.correlationId ?? `shop-${s.id}`, ip: req?.ip ?? null });
