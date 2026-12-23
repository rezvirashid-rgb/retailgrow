import { randomInt } from 'node:crypto';
import { D, sum, type CountryPack } from '@rf/shared';
import { shopperCtx, shopUrl, type ShopRef } from './host';
import { every } from '../../jobs/registry';
import { env } from '../../config/env';
import { systemCtx, type Ctx } from '../../shared/context';
import { encrypt, hmacHex, randomToken, safeEqual, sha256 } from '../../shared/crypto';
import { AppError, badRequest, conflict, notFound, rule, unauthenticated } from '../../shared/errors';
import { withTenant, type Row, type Uow } from '../../shared/uow';
import { sellable } from '../catalog/catalog.repo';
import * as customersRepo from '../customers/customers.repo';
import * as customers from '../customers/customers.service';
import { entityContext } from '../countries/countries.service';
import * as countries from '../countries/countries.repo';
import { confirm, publicPayment, requestPayment } from '../integrations/integrations.service';
import { OutboundError } from '../integrations/outbound';
import { customerLoyalty } from '../marketing/loyalty.service';
import { offersFor } from '../promotions/promotions.service';
import * as orders from '../sales/orders.service';
import { price, type Priced } from '../sales/pricing.service';
import { about, card, level, model, paymentChoices, picture, published, type Published } from './catalogue';
import { settingsOf } from './settings';
import * as repo from './shop.repo';
import type { Item, Query } from './search';

// ---- Looking around
export const info = async (ref: ShopRef) => { const p = await published(ref); return { ...about(p), open: ref.open, featured: featured(p).map((i) => card(p, i)), newest: p.catalogue.items.slice(0, 12).map((i) => card(p, i)) }; };
const featured = (p: Published) => { const list = p.catalogue.items.filter((i) => i.featured && p.catalogue.free(i)); return (list.length ? list : p.catalogue.items.filter((i) => p.catalogue.free(i))).slice(0, 12); };
export async function browse(ref: ShopRef, q: Omit<Query, 'category'> & { category?: string; page: number; limit: number }) {
  const p = await published(ref), category = q.category ? p.catalogue.categories.find((c) => c.slug === q.category) : undefined; if (q.category && !category) throw notFound('Category');
  const { items, facets, closest } = p.catalogue.find({ ...q, category: category?.id }); if (q.q && q.page === 1) hit(ref, items.length ? 'SEARCH' : 'NO_RESULT', q.q);
  return { items: items.slice((q.page - 1) * q.limit, q.page * q.limit).map((i) => card(p, i)), total: items.length, page: q.page, pages: Math.max(1, Math.ceil(items.length / q.limit)), closest, facets, category: category ? { ...category, parent: p.catalogue.categories.find((c) => c.id === category.parentId) ?? null, children: p.catalogue.categories.filter((c) => c.parentId === category.id) } : null };
}
export async function suggest(ref: ShopRef, q: string) {
  const p = await published(ref), { scores, closest } = p.catalogue.search(q), items = [...scores].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([id]) => p.catalogue.byId.get(id)!), t = q.trim().toLowerCase();
  return { closest, products: items.map((i) => card(p, i)), categories: p.catalogue.categories.filter((c) => c.name.toLowerCase().includes(t)).slice(0, 4).map((c) => ({ name: c.name, slug: c.slug, n: c.count })) };
}
export async function product(ref: ShopRef, slug: string) {
  const p = await published(ref), i = p.catalogue.bySlug.get(slug); if (!i) throw notFound('Product');
  const live = await withTenant(systemCtx(ref.tenantId, 'shop-product'), async (db) => ({ variants: await repo.variants(db, ref.storeId, i.variants.map((v) => v.id)), stock: await repo.stock(db, [ref.storeId, ...p.places.map((s) => s.id)], i.id), reviews: p.settings.reviews ? await repo.reviews(db, i.id) : [] }));
  const free = (store: number, variant: number) => live.stock.find((s) => s.storeId === store && s.variantId === variant)?.free ?? 0; hit(ref, 'PRODUCT', String(i.id));
  const near = p.catalogue.items.filter((x) => x.id !== i.id && p.catalogue.free(x)).map((x) => ({ x, n: x.path.filter((c) => i.path.includes(c)).length * 2 + Number(x.brand !== null && x.brand === i.brand) })).filter((x) => x.n).sort((a, b) => b.n - a.n).slice(0, 8);
  return { ...card(p, i), story: i.story, images: i.images.map((x) => picture(p, x, i.title)), model: model(p, i), options: i.options, returnableDays: i.returnableDays, trail: i.path.flatMap((c) => p.catalogue.categories.filter((x) => x.id === c).map((x) => ({ name: x.name, slug: x.slug }))),
    variants: live.variants.map((v) => ({ id: v.id, sku: v.sku, name: v.name, options: v.optionValues ?? [], price: Number(v.price), stock: level(free(ref.storeId, v.id), i.trackStock), stores: p.settings.pickup ? p.places.map((s) => ({ id: s.id, name: s.name, ...level(free(s.id, v.id), i.trackStock) })) : [] })),
    reviews: live.reviews, related: near.map(({ x }) => card(p, x)) };
}
export async function cards(ref: ShopRef, ids: number[]) { const p = await published(ref); return ids.flatMap((id) => { const i = p.catalogue.byId.get(id); return i ? [card(p, i)] : []; }); }
export async function policy(ref: ShopRef, name: string) { const p = await published(ref), text = Object.hasOwn(p.settings.policies, name) ? p.settings.policies[name as keyof typeof p.settings.policies] : ''; if (!text) throw notFound('Page'); return { text }; }
export async function sitemap(ref: ShopRef) { const p = await published(ref); return { url: p.url, categories: p.catalogue.categories.map((c) => c.slug), products: p.catalogue.items.map((i) => ({ slug: i.slug, at: i.publishedAt })) }; }

// ---- Counting visits. Only totals are kept, never who came.
const counts = new Map<string, { ref: ShopRef; kind: string; label: string; n: number }>();
export type HitKind = 'VISIT' | 'PRODUCT' | 'SEARCH' | 'NO_RESULT' | 'BASKET' | 'CHECKOUT' | 'ROOM';
export function hit(ref: ShopRef, kind: HitKind, label = '') { const l = label.trim().toLowerCase().slice(0, 100), k = `${ref.id}|${kind}|${l}`, c = counts.get(k); if (c) c.n++; else if (counts.size < 5000) counts.set(k, { ref, kind, label: l, n: 1 }); }
export async function flushHits() { const list = [...counts.values()]; counts.clear(); for (const [tenantId, rows] of Map.groupBy(list, (c) => c.ref.tenantId)) await withTenant(systemCtx(tenantId, 'shop-stats'), async (db) => { for (const c of rows.sort((a, b) => a.ref.id - b.ref.id || `${a.kind}${a.label}`.localeCompare(`${b.kind}${b.label}`))) await repo.count(db, c.ref.id, c.kind, c.label, c.n); }); }

// ---- The bag
export type Where = { [K in keyof Address]?: string | null };
export interface Address { line: string; city?: string | null; region?: string | null; postalCode?: string | null }
export interface BagInput { items: { variantId: number; quantity: number }[]; coupons?: string[]; fulfilment?: 'DELIVERY' | 'PICKUP'; storeId?: number | null; address?: Where | null }
export interface Shopper { sessionId: number; customerId: number; name: string; email: string | null; phone: string | null; contact: string }
const flat = (s: string | null | undefined) => (s ?? '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
/** The first zone that names the city, region or postal code. A zone without areas takes everything else. */
export function zoneFor(zones: Row[], a: Where | null | undefined): Row | null {
  const post = flat(a?.postalCode).replace(/ /g, ''), places = [flat(a?.city), flat(a?.region)].filter(Boolean), hits = (z: Row) => (z.areas as string[]).some((x) => { const t = flat(x); return /^\d+$/.test(t) ? !!post && post.startsWith(t) : places.includes(t); });
  return (post || places.length ? zones.find(hits) : undefined) ?? zones.find((z) => !z.areas.length) ?? null;
}
const fixed = (p: Published | CountryPack, v: { toFixed: (n: number) => string }) => Number(v.toFixed('pack' in p ? p.pack.currency.decimals : p.currency.decimals));
interface Priced2 { priced: Priced | null; storeId: number; zone: Row | null; needsZone: boolean; charge: { variantId: number; unitPrice: string } | null; goods: ReturnType<typeof D> }
/** Goods are priced at the store that will hand them over; the delivery charge is a line of its own, so it is taxed and invoiced like everything else. */
async function reckon(db: Uow, ref: ShopRef, p: Published, i: BagInput, items: BagInput['items'], customerId: number | null, offers?: Priced['offers']): Promise<Priced2> {
  // A bag that has not yet been told where it is going has no delivery charge.
  const pickup = i.fulfilment === 'PICKUP', storeId = pickup ? i.storeId ?? 0 : ref.storeId; if (pickup && !p.places.some((s) => s.id === storeId)) throw rule('CHOOSE_STORE', 'Choose the store to collect from');
  if (pickup ? !p.settings.pickup : i.fulfilment && !p.settings.delivery) throw rule('NOT_OFFERED', pickup ? 'This shop does not offer pickup' : 'This shop does not deliver');
  const deliver = i.fulfilment === 'DELIVERY', zone = deliver && p.settings.delivery ? zoneFor(p.zones, i.address) : null, needsZone = deliver && !zone, lines = items.map((x) => ({ variantId: x.variantId, quantity: String(x.quantity) })), jurisdictions = !pickup && zone?.jurisdictions?.length ? zone.jurisdictions as string[] : null;
  if (!lines.length) return { priced: null, storeId, zone, needsZone, charge: null, goods: D(0) };
  const base = { customerId, coupons: i.coupons, jurisdictions, buyer: i.address?.region ? { region: i.address.region } : undefined }, alone = await price(db, storeId, { ...base, items: lines }, offers ? { offers } : {}), goods = alone.cart.subtotal.minus(alone.cart.discount), cost = zone && !(zone.freeAbove != null && goods.gte(zone.freeAbove)) ? D(zone.price) : D(0);
  if (cost.lte(0)) return { priced: alone, storeId, zone, needsZone, charge: null, goods };
  const v = await repo.chargeVariant(db); if (!v) throw rule('NO_DELIVERY', 'Delivery is not set up yet'); const charge = { variantId: v.id, unitPrice: cost.toFixed(p.pack.currency.decimals) };
  return { priced: await price(db, storeId, { ...base, items: [...lines, { ...charge, quantity: '1' }] }, offers ? { offers } : {}), storeId, zone, needsZone, charge, goods };
}
const merged = (items: BagInput['items']) => { const m = new Map<number, number>(); for (const x of items) m.set(x.variantId, Math.min(99, (m.get(x.variantId) ?? 0) + x.quantity)); return [...m].map(([variantId, quantity]) => ({ variantId, quantity })); };
const owner = (p: Published, variantId: number): Item | undefined => p.catalogue.items.find((i) => i.variants.some((v) => v.id === variantId));

export async function quote(ref: ShopRef, shopper: Shopper | null, i: BagInput) {
  const p = await published(ref), asked = merged(i.items), pickup = i.fulfilment === 'PICKUP', storeId = pickup ? i.storeId ?? ref.storeId : ref.storeId;
  return withTenant(shopperCtx(ref, null, [ref.storeId, ...p.places.map((s) => s.id)]), async (db) => {
    if (!p.places.some((s) => s.id === storeId) && storeId !== ref.storeId) throw rule('CHOOSE_STORE', 'Choose the store to collect from');
    const live = new Map((asked.length ? await sellable(db, storeId, { ids: asked.map((x) => x.variantId), limit: 200 }) : []).map((v) => [v.variantId as number, v])), gone: number[] = [];
    const lines = asked.flatMap((x) => { const item = owner(p, x.variantId), v = live.get(x.variantId); if (!item || !v || v.price == null || v.status !== 'ACTIVE' || v.productStatus !== 'ACTIVE') { gone.push(x.variantId); return []; } const free = v.trackStock ? Math.max(0, Math.floor(Number(v.available))) : 99; return [{ ...x, item, v, free, take: Math.min(x.quantity, free) }]; });
    const { offers, rejected } = await offersFor(db, { codes: i.coupons ?? [], storeId, currency: p.shop.currency, customerId: shopper?.customerId ?? null, at: new Date(), lenient: true });
    const r = await reckon(db, ref, p, i, lines.filter((l) => l.take).map((l) => ({ variantId: l.variantId, quantity: l.take })), shopper?.customerId ?? null, offers), c = r.priced?.cart, n = (v: { toFixed: (n: number) => string }) => fixed(p, v), codes = new Set((i.coupons ?? []).map((x) => x.toUpperCase()));
    // Small baskets do not reach an offer; the shopper should know why the code did nothing.
    const idle = offers.filter((o) => codes.has(o.code.toUpperCase()) && !c?.appliedOffers.some((a) => a.id === o.id)).map((o) => ({ code: o.code, reason: Number(o.minBasket ?? 0) > Number(r.goods) ? `needs a basket of ${Number(o.minBasket)} or more` : 'does not apply to these items' }));
    let at = 0; const view = lines.map((l) => { const out = l.take ? c!.lines[at++] : null, shot = l.item.images.find((x) => x.option && l.v.optionValues?.includes(x.option)) ?? l.item.images[0]; return { variantId: l.variantId, slug: l.item.slug, title: l.item.title, options: l.v.optionValues ?? [], picture: shot ? picture(p, shot, l.item.title) : null, asked: l.quantity, quantity: l.take, stock: level(l.free, l.v.trackStock), unitPrice: Number(l.v.price), discount: out ? n(out.lineDiscount.plus(out.orderDiscount)) : 0, total: out ? n(out.gross) : 0 }; });
    const points = shopper && p.loyalty ? await pointsFor(db, p, shopper.customerId, c ? D(c.total) : D(0)) : null, goods = view.reduce((s, l) => s + l.quantity, 0);
    return { lines: view, gone, count: goods, subtotal: c ? n(sum(view.map((l) => l.total))) : 0, discount: c ? n(c.discount) : 0, offers: (c?.appliedOffers ?? []).map((a) => ({ code: codes.has(a.code.toUpperCase()) ? a.code : null, name: offers.find((o) => o.id === a.id)?.name ?? a.code, amount: n(D(a.amount)) })), refused: [...rejected, ...idle],
      delivery: r.zone && goods ? { zone: r.zone.name, price: r.charge ? Number(r.charge.unitPrice) : 0, daysMin: r.zone.daysMin, daysMax: r.zone.daysMax, cod: !!r.zone.cashOnDelivery, freeIn: r.charge && r.zone.freeAbove != null ? n(D(r.zone.freeAbove).minus(r.goods)) : null } : null, noDelivery: r.needsZone && p.settings.delivery,
      tax: c ? n(c.tax) : 0, taxes: (c?.taxSummary ?? []).map((t) => ({ label: t.label, rate: Number(t.rate), amount: n(t.amount) })), total: c ? n(c.total) : 0, points };
  });
}
async function pointsFor(db: Uow, p: Published, customerId: number, total: ReturnType<typeof D>) {
  const a = (await customerLoyalty(db, customerId, p.shop.legalEntityId)).accounts[0] as Row | undefined; if (!a || !a.usable) return null; const most = total.times(a.maxRedeemPct).div(100).div(a.pointValue).floor().toNumber(), use = Math.min(a.usable, most);
  return { balance: a.points, usable: use >= a.minRedeem ? use : 0, least: a.minRedeem, value: Number(a.pointValue), worth: fixed(p, D(Math.max(0, use >= a.minRedeem ? use : 0)).times(a.pointValue)) };
}
export async function saveCart(ref: ShopRef, shopper: Shopper | null, i: { token: string; email?: string | null; remindOk?: boolean } & BagInput) {
  const q = await quote(ref, shopper, i); if (i.items.length) hit(ref, 'BASKET');
  await withTenant(shopperCtx(ref, null), (db) => repo.saveCart(db, { shopId: ref.id, token: i.token, customerId: shopper?.customerId ?? null, email: i.email?.toLowerCase() ?? shopper?.email ?? null, items: JSON.stringify(merged(i.items)), coupons: JSON.stringify((i.coupons ?? []).slice(0, 5)), total: String(q.total), remindOk: !!i.remindOk }));
  return q;
}
/** The bag of this browser; for someone who signed in with an empty bag, the one they left on another device. */
export async function openCart(ref: ShopRef, shopper: Shopper | null, token: string) {
  const c = await withTenant(shopperCtx(ref, null), async (db) => { const own = await repo.cart(db, ref.id, token); return own?.items?.length || !shopper ? own : await repo.latestCart(db, ref.id, shopper.customerId) ?? own; });
  return { items: c?.items ?? [], coupons: c?.coupons ?? [] };
}

// ---- Ordering
export interface OrderRequest extends BagInput { ref: string; cart?: string | null; fulfilment: 'DELIVERY' | 'PICKUP'; name: string; phone: string; email?: string | null; pay: { type: 'COD' | 'STORE' | 'MANUAL' | 'ONLINE' | 'NONE'; gatewayId?: number; code?: string; reference?: string }; points?: number; total: number; note?: string | null; giftNote?: string | null; marketing?: boolean }
const written = (a: Where | null | undefined) => (a?.line ? [a.line, a.city, [a.region, a.postalCode].filter(Boolean).join(' ')].map((x) => x?.trim()).filter(Boolean).join(', ').slice(0, 400) : null);
/** Someone who types another person's number must learn nothing about that person. */
const closedDoor = () => rule('CALL_US', 'We cannot take this order online. Please sign in, or call the shop.');
export async function place(ref: ShopRef, shopper: Shopper | null, i: OrderRequest, cid: string, ip: string | null): Promise<{ token: string; number: string; pay: { url: string | null; form: unknown } | null; payError?: string }> {
  const p = await published(ref), stores = [ref.storeId, ...p.places.map((s) => s.id)], ctx: Ctx = { ...shopperCtx(ref, null, stores, `Online: ${i.name}`.slice(0, 100)), correlationId: cid, ip }, key = `${ref.id}:${i.ref}`, items = merged(i.items), pickup = i.fulfilment === 'PICKUP';
  if (!items.length) throw rule('EMPTY_BAG', 'Your bag is empty'); if (items.some((x) => !owner(p, x.variantId))) throw rule('GONE', 'Something in your bag is no longer sold. Please look at your bag again.'); if (!pickup && !i.address?.line) throw badRequest('Enter the delivery address', [{ field: 'address.line', message: 'Required' }]);
  const made = await withTenant(ctx, async (db) => {
    const before = await repo.orderByRef(db, key); if (before) return { id: before.id as number, token: before.publicToken as string, number: before.number as string };
    const claim = await checkPayment(db, p, i);
    const { id: customerId, created } = shopper ? { id: shopper.customerId, created: false } : await guest(db, i), known = await db.get('Customers', customerId); if (!shopper && (known.status === 'BLOCKED' || known.taxExempt)) throw closedDoor();
    await customersRepo.lock(db, customerId); if (await repo.unpaid(db, customerId) >= p.settings.maxUnpaid) throw rule('TOO_MANY_UNPAID', `Please finish or cancel your earlier unpaid orders first`);
    const r = await reckon(db, ref, p, i, items, customerId).catch((e) => { if (e instanceof AppError && e.code === 'CUSTOMER_BLOCKED') throw closedDoor(); throw e; }); if (r.needsZone) throw rule('NO_DELIVERY', 'We do not deliver to this address yet');
    if (!pickup && i.pay.type === 'COD' && !r.zone!.cashOnDelivery) throw rule('NO_COD', 'Cash on delivery is not available at this address');
    const total = r.priced!.cart.total; if (!total.eq(D(i.total))) throw conflict('A price or the delivery charge has just changed. Please check the new total.', 'TOTAL_CHANGED', { total: fixed(p, total) });
    if (i.pay.type === 'COD' && p.settings.codLimit && total.gt(p.settings.codLimit)) throw rule('NO_COD', `Orders above ${p.pack.currency.symbol} ${p.settings.codLimit} must be paid in advance`);
    const token = randomToken(18), spend = i.points && shopper && p.loyalty ? D(i.points).times(p.loyalty.pointValue) : D(0); if (i.points && !shopper) throw rule('SIGN_IN', 'Sign in to use your points'); if (i.pay.type === 'NONE' && spend.lt(total)) throw rule('CHOOSE_PAYMENT', 'Choose how to pay');
    const o = await orders.createOrder(db, r.storeId, { items: [...items.map((x) => ({ variantId: x.variantId, quantity: String(x.quantity) })), ...(r.charge ? [{ ...r.charge, quantity: '1' }] : [])], customerId, coupons: i.coupons, fulfilment: i.fulfilment, contactName: i.name, contactPhone: i.phone, address: written(i.address), buyer: i.address?.region ? { region: i.address.region } : undefined, jurisdictions: r.zone?.jurisdictions?.length ? r.zone.jurisdictions : null,
      payments: spend.gt(0) ? [{ method: 'POINTS', amount: spend.toFixed(p.pack.currency.decimals) }] : undefined, note: i.note, channel: 'ONLINE', externalRef: key, web: { shopId: ref.id, token, email: i.email?.toLowerCase() ?? shopper?.email ?? null, payOnDelivery: i.pay.type === 'COD' && !pickup, holdHours: i.pay.type === 'ONLINE' ? 2 : undefined, claim, giftNote: i.giftNote } }, null);
    if (i.marketing && (shopper || created)) for (const [channel, ok] of [['EMAIL', i.email ?? shopper?.email], ['SMS', i.phone]] as const) if (ok) await customers.setConsent(db, customerId, channel, true, 'ONLINE_SHOP');
    if (shopper && i.address?.line) await rememberAddress(db, customerId, p, i.address as Address);
    if (i.cart) await repo.closeCart(db, ref.id, i.cart, o.id);
    return { id: o.id, token, number: o.number as string };
  }).catch(async (e) => {
    // The same button pressed twice at the same moment: the second press gets the first order.
    if (e instanceof AppError && (e.code === 'DUPLICATE' || e.code === 'TOTAL_CHANGED' || e.code === 'INSUFFICIENT_STOCK')) { const o = await withTenant(ctx, (db) => repo.orderByRef(db, key)); if (o) return { id: o.id as number, token: o.publicToken as string, number: o.number as string }; }
    if (e instanceof AppError && e.code === 'INSUFFICIENT_STOCK') { const d = e.details as any, item = owner(p, d.variantId); throw rule('SOLD_OUT', Number(d.available) > 0 ? `Only ${Math.floor(Number(d.available))} left of ${item?.title ?? 'an item'}. Please change the quantity.` : `Someone else has just bought the last ${item?.title ?? 'item'}. Please remove it from your bag.`, { variantId: d.variantId }); }
    if (e instanceof AppError && e.code === 'NOT_FOR_SALE') throw rule('GONE', e.message); throw e;
  });
  if (i.pay.type !== 'ONLINE') return { token: made.token, number: made.number, pay: null };
  try { return { token: made.token, number: made.number, pay: await payOnline(ref, made.token, i.pay.gatewayId!) }; } catch (e: any) { if (!(e instanceof AppError)) throw e; return { token: made.token, number: made.number, pay: null, payError: e.message }; }
}
async function checkPayment(db: Uow, p: Published, i: OrderRequest): Promise<{ method: string; reference: string } | null> {
  const c = paymentChoices(p), t = i.pay.type, no = () => rule('CHOOSE_PAYMENT', 'Choose how to pay'); if (t === 'NONE') { if (!i.points) throw no(); return null; }
  if (t === 'COD') { if (!c.cod || i.fulfilment !== 'DELIVERY') throw no(); return null; } if (t === 'STORE') { if (!c.atStore || i.fulfilment !== 'PICKUP') throw no(); return null; } if (t === 'ONLINE') { if (!c.online.some((g) => g.id === i.pay.gatewayId)) throw no(); return null; }
  const m = c.manual.find((x) => x.code === i.pay.code), reference = i.pay.reference?.trim().toUpperCase(); if (!m) throw no(); if (!reference) throw badRequest('Enter the transaction ID', [{ field: 'pay.reference', message: 'Required' }]);
  if (await repo.referenceUsed(db, m.code, reference)) throw rule('REFERENCE_USED', 'This transaction ID was already used for another order'); return { method: m.code, reference };
}
async function guest(db: Uow, i: OrderRequest): Promise<{ id: number; created: boolean }> {
  try { return { id: (await customers.create(db, { name: i.name, phone: i.phone, email: i.email ?? null, source: 'ONLINE' })).id, created: true }; } catch (e: any) { if (e instanceof AppError && e.code === 'DUPLICATE_CUSTOMER') return { id: (e.details as any).matches[0].id, created: false }; throw e; }
}
async function rememberAddress(db: Uow, customerId: number, p: Published, a: Address) {
  const had = await customersRepo.addresses(db, customerId), same = (x: Row) => flat(x.address) === flat(a.line) && flat(x.city) === flat(a.city); await customersRepo.setAddresses(db, customerId, [{ label: had.find(same)?.label ?? (had.length ? 'Other' : 'Home'), address: a.line, city: a.city, region: a.region, postalCode: a.postalCode, countryCode: p.shop.country }, ...had.filter((x) => !same(x))].slice(0, 10));
}
export async function payOnline(ref: ShopRef, token: string, gatewayId: number): Promise<{ url: string | null; form: unknown }> {
  const p = await published(ref); if (!p.gateways.some((g) => g.id === gatewayId)) throw rule('CHOOSE_PAYMENT', 'Choose how to pay'); const o = await orderOf(ref, token);
  const open = await withTenant(systemCtx(ref.tenantId), (db) => repo.openRequest(db, o.id)), waiting = open && open.status === 'PENDING' && new Date(open.expiresAt) > new Date();
  const t = waiting ? open.token as string : (await requestPayment({ ...shopperCtx(ref, null, [o.storeId]) }, o.id, { integrationId: gatewayId, returnUrl: `${p.url}/order/${token}?paid=1`, hours: 1 }).then(() => withTenant(systemCtx(ref.tenantId), (db) => repo.openRequest(db, o.id))))!.token as string;
  const x = await publicPayment(t, false); return { url: x.url ?? (x.form ? null : `${env.PUBLIC_URL}/pay/${t}`), form: x.form };
}
async function orderOf(ref: ShopRef, token: string): Promise<Row> { const o = /^[\w-]{20,40}$/.test(token) ? await withTenant(systemCtx(ref.tenantId, 'shop-order'), (db) => repo.orderByToken(db, ref.id, token)) : null; if (!o) throw notFound('Order'); return o; }
/** The order page. Its address holds an unguessable word, so a guest can open it without signing in. */
export async function track(ref: ShopRef, token: string, check = false) {
  const o = await orderOf(ref, token), ctx = systemCtx(ref.tenantId, 'shop-track');
  if (check) { const r = await withTenant(ctx, (db) => repo.openRequest(db, o.id)); if (r?.status === 'PENDING') await confirm(ctx, r.id).catch((e) => { if (!(e instanceof OutboundError)) throw e; }); }
  return withTenant(ctx, async (db) => {
    const x = await db.get('Orders', o.id), { pack } = await entityContext(db, x.legalEntityId), store = await countries.store(db, x.storeId), lines = await repo.orderLines(db, x.id), due = D(x.total).minus(x.paidTotal), shop = await db.get('OnlineShops', ref.id), s = settingsOf(shop.settings), waiting = (await repo.openRequest(db, x.id)), claim = x.paymentClaim as { method: string; reference: string } | null, label = (c: string) => (c === 'POINTS' ? 'Points' : pack.tenders.find((t) => t.code === c)?.label ?? c);
    return { token, number: x.number, status: x.status, fulfilment: x.fulfilment, placedAt: x.createdAt, promisedAt: x.promisedAt, currency: pack.currency, name: x.contactName, phone: x.contactPhone, address: x.address, store: x.fulfilment === 'PICKUP' ? { name: store!.name, address: store!.address, phone: store!.phone } : null, giftNote: x.giftNote,
      lines: lines.filter((l) => l.kind !== 'CHARGE').map((l) => ({ title: l.title, options: l.optionValues ?? [], slug: l.online ? l.slug : null, productId: l.productId, quantity: Number(l.quantity), total: Number(l.total) })), charges: lines.filter((l) => l.kind === 'CHARGE').map((l) => ({ title: l.title, total: Number(l.total) })), subtotal: Number(x.subtotal), discount: Number(x.discount), tax: Number(x.tax), total: Number(x.total), paid: Number(x.paidTotal), due: Number(due), pricesIncludeTax: pack.pricesIncludeTax, taxName: pack.taxName,
      payments: (await repo.paymentsOf(db, x.id)).map((r) => ({ label: label(r.tenderCode), amount: Number(r.amount) })), claim: claim ? { label: label(claim.method), reference: claim.reference } : null, payOnDelivery: !!x.payOnDelivery, checking: waiting?.status === 'PENDING' && new Date(waiting.expiresAt) > new Date(),
      canPay: x.status !== 'CANCELLED' && due.gt(0) && !claim && s.gateways.length > 0, canCancel: canCancel(x, await repo.paymentsOf(db, x.id)), courier: x.courier, trackingNo: x.trackingNo, invoice: x.saleId ? (await repo.invoiceNo(db, x.saleId))?.number ?? null : null, steps: await repo.timeline(db, x.id), url: `${shopUrl(shop.slug)}/order/${token}` };
  });
}
/** Until money has moved, the shopper may cancel without asking anyone. */
const canCancel = (o: Row, paid: Row[]) => o.status === 'CONFIRMED' && !o.paymentClaim && paid.every((x) => x.tenderCode === 'POINTS');
export async function cancel(ref: ShopRef, token: string) {
  const o = await orderOf(ref, token); await withTenant(shopperCtx(ref, null, [o.storeId]), async (db) => { if (!canCancel(await db.get('Orders', o.id), await repo.paymentsOf(db, o.id))) throw rule('CALL_US', 'This order can no longer be cancelled here. Please call the shop.'); await orders.act(db, o.id, { action: 'cancel', note: 'Cancelled by the customer online' }); }); return track(ref, token);
}

// ---- Signing in with a short code. No passwords.
type Contact = { kind: 'EMAIL' | 'SMS'; value: string; norm: string };
async function readContact(db: Uow, p: Published, raw: string): Promise<Contact> {
  const t = raw.trim().toLowerCase(); if (t.includes('@')) { if (!/^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/.test(t)) throw badRequest('Enter a valid email', [{ field: 'contact', message: 'Enter a valid email' }]); return { kind: 'EMAIL', value: t, norm: t }; }
  const norm = customers.normalizePhone(t, p.pack.phonePrefix, await countries.phonePrefixes(db)); if (!norm || !/^\d{6,14}$/.test(norm)) throw badRequest('Enter a valid phone number or email', [{ field: 'contact', message: 'Enter a valid phone number or email' }]); return { kind: 'SMS', value: /^(\+|00)/.test(t) ? `+${t.replace(/\D/g, '').replace(/^00/, '')}` : `${p.pack.phonePrefix}${norm}`, norm };
}
const codeHash = (shopId: number, contact: string, code: string) => hmacHex(env.JWT_SECRET, `code:${shopId}:${contact}:${code}`);
/** Always answers the same, so nobody can learn who is a customer. */
export async function sendCode(ref: ShopRef, raw: string) {
  const p = await published(ref); return withTenant(shopperCtx(ref, null), async (db) => {
    const c = await readContact(db, p, raw); if (await repo.recentCodes(db, ref.id, c.norm) >= 5) throw new AppError(429, 'RATE_LIMITED', 'Too many codes were sent. Please wait an hour and try again.');
    if (c.kind === 'SMS' && !(await repo.canSend(db, 'SMS'))) throw rule('USE_EMAIL', 'This shop cannot send text messages yet. Please use your email.');
    const code = String(randomInt(0, 1e6)).padStart(6, '0'); await db.insert('LoginCodes', { ShopId: ref.id, Contact: c.norm, CodeHash: codeHash(ref.id, c.norm, code), ExpiresAt: new Date(Date.now() + 10 * 60e3) });
    await db.emit('shop.code', { shopId: ref.id, channel: c.kind, to: c.value, sealed: encrypt(code, `code:${ref.tenantId}`) }); return { sent: c.kind === 'EMAIL' ? 'email' : 'phone' };
  });
}
export async function signIn(ref: ShopRef, i: { contact: string; code: string; name?: string | null }) {
  const p = await published(ref), wrong = () => new AppError(401, 'WRONG_CODE', 'This code is wrong or has expired');
  // A wrong try is counted in a transaction that is kept, so guessing always costs an attempt.
  const x = await withTenant(shopperCtx(ref, null), async (db) => { const c = await readContact(db, p, i.contact), row = await repo.lockCode(db, ref.id, c.norm); if (!row || row.attempts >= 5) return null; const ok = safeEqual(row.codeHash, codeHash(ref.id, c.norm, i.code)); await db.update('LoginCodes', row.id, ok ? { UsedAt: new Date() } : { Attempts: row.attempts + 1 }); return ok ? c : null; }); if (!x) throw wrong();
  return withTenant(shopperCtx(ref, null), async (db) => {
    const phone = x.kind === 'SMS' ? x.value : null, email = x.kind === 'EMAIL' ? x.value : null, found = (await customersRepo.matches(db, { phone: phone ? x.norm : null, email, notId: null }))[0], id = found?.id ?? (await customers.create(db, { name: i.name?.trim() || (email ? email.split('@')[0] : 'Online customer'), phone, email, source: 'ONLINE' })).id, c = await db.get('Customers', id); if (c.status === 'BLOCKED') throw closedDoor();
    const token = randomToken(32), days = 60; await db.insert('ShopperSessions', { ShopId: ref.id, CustomerId: id, TokenHash: sha256(token), Contact: x.norm, ExpiresAt: new Date(Date.now() + days * 864e5) }); await db.audit('SIGN_IN', 'Customers', id, { after: { shop: ref.slug } }); return { token, days, isNew: !found, name: c.name };
  });
}
export async function shopperOf(ref: ShopRef, token: string | undefined): Promise<Shopper | null> { if (!token || token.length > 100) return null; const s = await withTenant(systemCtx(ref.tenantId, 'shop-session'), (db) => repo.session(db, ref.id, sha256(token))); return s && s.status !== 'BLOCKED' ? { sessionId: s.id, customerId: s.customerId, name: s.name, email: s.email, phone: s.phone, contact: s.contact } : null; }
export const mustBe = (s: Shopper | null): Shopper => { if (!s) throw unauthenticated('Please sign in first', 'SIGN_IN'); return s; };
export const signOut = (ref: ShopRef, token: string) => withTenant(shopperCtx(ref, null), (db) => repo.endSession(db, sha256(token)));

// ---- My account
export async function account(ref: ShopRef, s: Shopper) {
  const p = await published(ref); return withTenant(systemCtx(ref.tenantId, 'shop-account'), async (db) => { const c = await db.get('Customers', s.customerId), l = p.loyalty ? (await customerLoyalty(db, s.customerId, p.shop.legalEntityId)) : null, a = l?.accounts[0] as Row | undefined;
    return { name: c.name, email: c.email, phone: c.phone, addresses: (await customersRepo.addresses(db, c.id)).map((x) => ({ label: x.label, line: x.address, city: x.city, region: x.region, postalCode: x.postalCode })), consents: Object.fromEntries((await customersRepo.consents(db, c.id)).map((x) => [x.channel, !!x.granted])), orders: (await repo.ordersOf(db, ref.id, c.id)).map((o) => ({ ...o, total: Number(o.total), paidTotal: Number(o.paidTotal), items: Number(o.items) })), wishlist: (await repo.wishlist(db, c.id)).map((w) => w.productId),
      points: a ? { balance: a.points, worth: Number(a.worth), tier: a.tierName, history: l!.history.filter((h: Row) => h.legalEntityId === p.shop.legalEntityId).slice(0, 20).map((h: Row) => ({ type: h.type, points: h.points, at: h.at })) } : null }; });
}
export async function saveAccount(ref: ShopRef, s: Shopper, i: { name?: string; email?: string | null; phone?: string | null; consents?: { channel: string; granted: boolean }[] }) {
  await withTenant(shopperCtx(ref, null), async (db) => {
    const c = await db.get('Customers', s.customerId);
    // The contact that proves who they are cannot be swapped here, and a missing one is only added when nobody else has it.
    if ((i.email && c.email && i.email.toLowerCase() !== c.email) || (i.phone && c.phone && i.phone !== c.phone)) throw rule('CALL_US', 'Please ask the shop to change your email or phone number');
    await customers.update(db, s.customerId, { name: i.name, ...(i.email && !c.email ? { email: i.email } : {}), ...(i.phone && !c.phone ? { phone: i.phone } : {}) }).catch((e) => { if (e instanceof AppError && e.code === 'DUPLICATE_CUSTOMER') throw rule('CALL_US', 'Please ask the shop to change your email or phone number'); throw e; });
    for (const x of i.consents ?? []) await customers.setConsent(db, s.customerId, x.channel, x.granted, 'ONLINE_SHOP');
  }); return account(ref, s);
}
export async function wish(ref: ShopRef, s: Shopper, productId: number, on: boolean) { const p = await published(ref); if (!p.catalogue.byId.has(productId)) throw notFound('Product'); return withTenant(shopperCtx(ref, null), async (db) => { await repo.wish(db, s.customerId, productId, on); return (await repo.wishlist(db, s.customerId)).map((w) => w.productId); }); }
export async function reviewState(ref: ShopRef, s: Shopper, productId: number) { return withTenant(systemCtx(ref.tenantId), async (db) => { const own = await repo.reviewOf(db, s.customerId, productId); return { may: !own && await repo.bought(db, s.customerId, productId), own: own ? { rating: own.rating, body: own.body, status: own.status } : null }; }); }
export async function review(ref: ShopRef, s: Shopper, productId: number, i: { rating: number; body?: string | null; name?: string | null }) {
  const p = await published(ref); if (!p.settings.reviews || !p.catalogue.byId.has(productId)) throw notFound('Product');
  return withTenant(shopperCtx(ref, null), async (db) => {
    if (!await repo.bought(db, s.customerId, productId)) throw rule('NOT_BOUGHT', 'Only people who bought this item can review it'); if (await repo.reviewOf(db, s.customerId, productId)) throw rule('REVIEWED', 'You already reviewed this item');
    const first = (i.name || s.name).trim().split(/\s+/), id = await db.insert('Reviews', { ProductId: productId, CustomerId: s.customerId, Name: (i.name || `${first[0]}${first[1] ? ` ${first[1][0]}.` : ''}`).slice(0, 60), Rating: i.rating, Body: i.body ?? null }); await db.emit('review.created', { reviewId: id }); return { status: 'PENDING' };
  });
}
every('shop.tidy', 24 * 60, (ctx) => withTenant(ctx, repo.purge));
