import { resolveTxt } from 'node:dns/promises';
import { D, SCENES, sceneFor, slugify } from '@rf/shared';
import { requirePerm } from '../../shared/context';
import { randomToken } from '../../shared/crypto';
import { badRequest, conflict, notFound, rule } from '../../shared/errors';
import { withTenant, type Row, type Uow } from '../../shared/uow';
import type { Ctx } from '../../shared/context';
import { createProduct, saveCategory as addCategory, setPrices } from '../catalog/catalog.service';
import * as catalog from '../catalog/catalog.repo';
import { entityContext } from '../countries/countries.service';
import { fileUrl, saveFile } from '../files/files.service';
import * as orders from '../sales/orders.service';
import { forgetShops, slugTaken } from './catalogue';
import { forgetHosts, previewToken, shopUrl } from './host';
import { checkModel, modelUrl, pictureUrl } from './media';
import { settingsOf, shopSettings, shopTheme, themeOf } from './settings';
import * as repo from './admin.repo';
import * as shopRepo from './shop.repo';

const RESERVED = new Set(['www', 'api', 'app', 'admin', 'mail', 'shop', 'store', 'static', 'cdn', 'help', 'support', 'status', 'blog', 'docs', 'ftp', 'login', 'secure', 'pay', 'account']);
const changed = (db: Uow) => db.afterCommit.push(() => { forgetShops(db.ctx.tenantId); forgetHosts(db.ctx.tenantId); });
async function own(db: Uow, id: number): Promise<Row> { const s = await db.get('OnlineShops', id, 'Online shop'); requirePerm(db.ctx, 'shop.manage', s.storeId); return s; }
async function checkSlug(slug: string, notId: number | null) { if (!/^[a-z0-9]([a-z0-9-]{1,38}[a-z0-9])$/.test(slug) || RESERVED.has(slug)) throw badRequest('Choose another address', [{ field: 'slug', message: 'Use 3 to 40 small letters, digits and dashes' }]); if (await slugTaken(slug, notId)) throw conflict('Another shop already uses this address', 'SLUG_TAKEN'); }
async function checkStores(db: Uow, entityId: number, ids: number[]) { const ok = (await shopRepo.stores(db, entityId)).map((s) => s.id); for (const id of ids) { if (!ok.includes(id)) throw notFound('Store'); requirePerm(db.ctx, 'shop.manage', id); } }

export async function list(db: Uow) { return { shops: (await shopRepo.shops(db)).map((s) => ({ id: s.id, name: s.name, slug: s.slug, status: s.status, entityName: s.entityName, countryCode: s.countryCode, currencyCode: s.currencyCode, storeName: s.storeName, url: shopUrl(s.slug) })), companies: await repo.entities(db), scenes: Object.entries(SCENES).map(([code, s]) => ({ code, name: s.name, hint: s.hint })) }; }
export async function create(db: Uow, i: { legalEntityId: number; storeId: number; slug: string; name: string }) {
  await db.get('LegalEntities', i.legalEntityId, 'Company'); await checkStores(db, i.legalEntityId, [i.storeId]); await checkSlug(i.slug, null); if ((await repo.entities(db)).find((e) => e.id === i.legalEntityId)?.shopId) throw conflict('This company already has an online shop', 'HAS_SHOP');
  const id = await db.insert('OnlineShops', { LegalEntityId: i.legalEntityId, StoreId: i.storeId, Slug: i.slug, Name: i.name, SettingsJson: JSON.stringify(shopSettings.parse({})), ThemeJson: JSON.stringify(shopTheme.parse({})), PickupStoresJson: '[]' }); await db.audit('CREATE', 'OnlineShops', id, { after: i }); changed(db); return { id };
}
/** What is still missing before customers can buy. */
async function checklist(db: Uow, s: Row) {
  const c = settingsOf(s.settings), zones = await shopRepo.zones(db, s.id), places = (s.pickupStores ?? []).length, gateways = (await shopRepo.gateways(db)).filter((g) => c.gateways.includes(g.id)).length;
  return [{ key: 'products', label: 'At least one product is shown online', ok: await repo.onlineCount(db) > 0 }, { key: 'receive', label: 'Customers can get their goods: a delivery area or a pickup store', ok: (c.delivery && zones.length > 0) || (c.pickup && places > 0) },
    { key: 'delivery', label: 'Delivery is on and has at least one area', ok: !c.delivery || zones.length > 0 }, { key: 'pay', label: 'Customers can pay', ok: gateways > 0 || c.manual.length > 0 || (c.cod && c.delivery) || (c.payAtStore && c.pickup) }];
}
export async function detail(db: Uow, id: number) {
  const s = await own(db, id), { entity, pack } = await entityContext(db, s.legalEntityId), domains = await shopRepo.domains(db, id), url = shopUrl(s.slug, domains.find((d) => d.verifiedAt)?.host);
  return { ...s, settings: settingsOf(s.settings), theme: themeOf(s.theme), logoUrl: pictureUrl(db.ctx.tenantId, s.logoFileId), companyName: entity.name, countryCode: entity.countryCode, currency: pack.currency, tenders: pack.tenders.filter((t) => t.kind !== 'CASH'), stores: (await shopRepo.stores(db, s.legalEntityId)).map((x) => ({ id: x.id, name: x.name })), gateways: await shopRepo.gateways(db), zones: await shopRepo.zones(db, id),
    domains: domains.map((d) => ({ id: d.id, host: d.host, verifiedAt: d.verifiedAt, record: { type: 'TXT', name: `_retailflow.${d.host}`, value: d.token } })), url, address: { before: shopUrl('*').split('*')[0], after: shopUrl('*').split('*')[1] }, previewUrl: `${shopUrl(s.slug)}/?preview=${previewToken(id)}`, checklist: await checklist(db, s) };
}
export async function save(db: Uow, id: number, i: { name?: string; tagline?: string | null; slug?: string; storeId?: number; status?: 'OPEN' | 'CLOSED'; theme?: unknown; settings?: unknown; pickupStores?: number[]; logoFileId?: number | null; rowVer?: string | null }) {
  const cur = await own(db, id); if (i.slug && i.slug !== cur.slug) await checkSlug(i.slug, id); await checkStores(db, cur.legalEntityId, [...(i.storeId ? [i.storeId] : []), ...(i.pickupStores ?? [])]);
  const settings = i.settings ? shopSettings.parse(i.settings) : undefined; if (settings) { const { pack } = await entityContext(db, cur.legalEntityId), ok = (await shopRepo.gateways(db)).map((g) => g.id); settings.gateways = settings.gateways.filter((g) => ok.includes(g)); for (const m of settings.manual) if (!pack.tenders.some((t) => t.code === m.code && t.kind !== 'CASH')) throw badRequest(`${m.code} is not a payment method here`); }
  if (i.logoFileId) await picture(db, i.logoFileId);
  await db.update('OnlineShops', id, { Name: i.name, Tagline: i.tagline, Slug: i.slug, StoreId: i.storeId, LogoFileId: i.logoFileId, Status: i.status, ThemeJson: i.theme ? JSON.stringify(shopTheme.parse(i.theme)) : undefined, SettingsJson: settings && JSON.stringify(settings), PickupStoresJson: i.pickupStores && JSON.stringify([...new Set(i.pickupStores)]) }, i.rowVer);
  const after = await db.get('OnlineShops', id); if (after.status === 'OPEN') { const missing = (await checklist(db, after)).filter((x) => !x.ok); if (missing.length) throw rule('NOT_READY', `Before the shop can open: ${missing.map((m) => m.label.toLowerCase()).join('; ')}`, missing); }
  await db.audit('UPDATE', 'OnlineShops', id, { before: cur, after: i }); changed(db); return detail(db, id);
}
async function picture(db: Uow, id: number) { const f = await db.get('Files', id, 'Picture'); if (!String(f.mime).startsWith('image/')) throw badRequest('Choose a picture'); }

// ---- Delivery
/** The product that stands for the delivery charge on invoices. Made once, with a price of zero everywhere; the real price comes from the zone. */
async function chargeProduct(db: Uow) {
  const lists = await repo.defaultLists(db); let v = await shopRepo.chargeVariant(db);
  if (!v) { const cat = await catalog.byName(db, 'Categories', 'Services') ?? await addCategory(db, null, { name: 'Services' }), { id } = await createProduct(db, { title: 'Delivery', categoryId: cat.id, trackStock: false, variants: [{ sku: (await catalog.variantBySku(db, 'DELIVERY')) ? null : 'DELIVERY' }] }); await db.update('Products', id, { Kind: 'CHARGE' }); v = (await shopRepo.chargeVariant(db))!; }
  const had = new Set((await repo.pricedLists(db, v.id)).map((x) => x.priceListId)); for (const l of lists) if (!had.has(l.id)) await setPrices(db, { priceListId: l.id, prices: [{ variantId: v.id, price: '0' }], allowLowMargin: true });
}
export interface ZoneInput { name: string; areas: string[]; price: string; freeAbove?: string | null; daysMin: number; daysMax: number; cashOnDelivery: boolean; jurisdictions?: string[] | null }
export async function setZones(db: Uow, id: number, zones: ZoneInput[]) {
  await own(db, id); if (zones.filter((z) => !z.areas.length).length > 1) throw badRequest('Only one area can stand for “everywhere else”'); for (const z of zones) if (z.daysMax < z.daysMin) throw badRequest('The longest delivery time must not be shorter than the shortest');
  await chargeProduct(db); await repo.clearZones(db, id); await db.insertMany('DeliveryZones', zones.map((z, n) => ({ ShopId: id, Name: z.name, AreasJson: JSON.stringify(z.areas), Price: z.price, FreeAbove: z.freeAbove ?? null, DaysMin: z.daysMin, DaysMax: z.daysMax, CashOnDelivery: z.cashOnDelivery, JurisdictionsJson: z.jurisdictions?.length ? JSON.stringify(z.jurisdictions) : null, Sort: n })));
  await db.audit('UPDATE', 'DeliveryZones', id, { after: zones }); changed(db); return shopRepo.zones(db, id);
}

// ---- Own web address
export async function addDomain(db: Uow, id: number, host: string) { await own(db, id); if (host.endsWith(shopUrl('*').split('*')[1].replace(/:\d+$/, ''))) throw badRequest('Enter your own domain'); if ((await shopRepo.domains(db, id)).some((d) => d.host === host)) throw conflict('This domain is already on the list', 'DUPLICATE'); await db.insert('ShopDomains', { ShopId: id, Host: host, Token: `retailflow-${randomToken(18)}` }); await db.audit('CREATE', 'ShopDomains', id, { after: { host } }); return detail(db, id); }
async function domainOf(db: Uow, id: number) { const d = await db.get('ShopDomains', id, 'Domain'); await own(db, d.shopId); return d; }
export async function removeDomain(db: Uow, id: number) { const d = await domainOf(db, id); await repo.dropDomain(db, id); await db.audit('DELETE', 'ShopDomains', d.shopId, { before: { host: d.host } }); changed(db); return detail(db, d.shopId); }
/** Only someone who controls the domain can publish the word we gave them. */
export async function lookUpDomain(ctx: Ctx, id: number, lookup: (h: string) => Promise<string[][]> = resolveTxt): Promise<boolean> { const d = await withTenant(ctx, (db) => domainOf(db, id)), found = await lookup(`_retailflow.${d.host}`).catch(() => [] as string[][]); return found.some((r) => r.join('') === d.token); }
export async function verifyDomain(db: Uow, id: number, found: boolean) { const d = await domainOf(db, id); if (!found) throw rule('NOT_FOUND_YET', `We cannot see the TXT record for ${d.host} yet. New records can take up to an hour.`); await db.update('ShopDomains', id, { VerifiedAt: new Date() }); await db.audit('VERIFY', 'ShopDomains', d.shopId, { after: { host: d.host } }); changed(db); return detail(db, d.shopId); }

// ---- What is shown
export async function categories(db: Uow) { return (await shopRepo.categories(db)).map((c) => ({ id: c.id, parentId: c.parentId, name: c.name, path: c.path, slug: c.slug ?? slugify(c.name), scene: c.scene ?? sceneFor(c.name), chosen: !!c.scene, intro: c.intro, sort: c.sort, hidden: !!c.hidden })); }
export async function saveCategory(db: Uow, id: number, i: { slug?: string; scene?: string; intro?: string | null; sort?: number; hidden?: boolean }) {
  await db.get('Categories', id, 'Category'); const all = await categories(db), cur = all.find((c) => c.id === id); if (!cur) throw notFound('Category'); let slug = i.slug ? slugify(i.slug) : cur.slug; if (all.some((c) => c.id !== id && c.slug === slug)) { if (i.slug) throw conflict('Another category uses this address', 'SLUG_TAKEN'); slug = `${slug}-${id}`; }
  await repo.saveCategory(db, { categoryId: id, slug, scene: i.scene ?? cur.scene, intro: i.intro === undefined ? cur.intro : i.intro, sort: i.sort ?? cur.sort, hidden: i.hidden ?? cur.hidden }); await db.audit('UPDATE', 'CategoryWeb', id, { after: i }); changed(db); return (await categories(db)).find((c) => c.id === id);
}
export async function products(db: Uow, q: Parameters<typeof repo.products>[1]) { const r = await repo.products(db, q); return { ...r, rows: r.rows.map(({ imageFileId, firstPhoto, ...p }) => ({ ...p, online: !!p.online, featured: !!p.featured, hasModel: !!p.hasModel, priced: p.priced > 0, photo: pictureUrl(db.ctx.tenantId, firstPhoto ?? imageFileId) })) }; }
export async function product(db: Uow, id: number) {
  const p = await db.get('Products', id, 'Product'), w = await repo.web(db, id), media = await repo.mediaOf(db, id), t = db.ctx.tenantId;
  return { id, title: p.title, description: p.description, options: p.options ?? [], slug: w?.slug ?? slugify(p.title), online: !!w?.online, featured: !!w?.featured, story: w?.story ?? null, modelFileId: w?.modelFileId ?? null, modelUrl: modelUrl(t, w?.modelFileId), media: media.map((m) => ({ ...m, url: pictureUrl(t, m.fileId) })), mainPhoto: pictureUrl(t, p.imageFileId) };
}
const freeSlug = (want: string, id: number, taken: Set<string>) => { let s = want; if (taken.has(s)) s = `${want}-${id}`; taken.add(s); return s; };
export async function saveProduct(db: Uow, id: number, i: { slug?: string; online?: boolean; featured?: boolean; story?: string | null; modelFileId?: number | null; media?: { fileId: number; alt?: string | null; optionValue?: string | null }[] }) {
  const cur = await product(db, id); if ((await db.get('Products', id)).kind !== 'GOODS') throw rule('NOT_GOODS', 'A charge cannot be shown online');
  if (i.modelFileId && (await db.get('Files', i.modelFileId, '3D model')).mime !== 'model/gltf-binary') throw badRequest('Choose a 3D model'); for (const m of i.media ?? []) await picture(db, m.fileId);
  let slug = i.slug ? slugify(i.slug, 200) : cur.slug; const other = await repo.webBySlug(db, slug); if (other && other.productId !== id) { if (i.slug) throw conflict('Another product uses this address', 'SLUG_TAKEN'); slug = `${slug}-${id}`; }
  await repo.saveWeb(db, id, { slug, online: i.online ?? cur.online, featured: i.featured ?? cur.featured, story: i.story === undefined ? cur.story : i.story, modelFileId: i.modelFileId === undefined ? cur.modelFileId : i.modelFileId }); if (i.media) await repo.setMedia(db, id, i.media); await db.audit('UPDATE', 'ProductWeb', id, { after: i }); changed(db); return product(db, id);
}
export async function publish(db: Uow, i: { productIds?: number[]; all?: boolean; online: boolean }) {
  const list = await repo.toPublish(db, i.productIds ?? null); if (i.productIds && list.length !== new Set(i.productIds).size) throw notFound('Product'); const had = await repo.slugs(db), taken = new Set(had.values());
  if (i.online) await db.insertMany('ProductWeb', list.filter((p) => !had.has(p.id)).map((p) => ({ ProductId: p.id, Slug: freeSlug(slugify(p.title, 200), p.id, taken), Online: false })));
  await repo.setOnline(db, list.map((p) => p.id), i.online); await db.audit('PUBLISH', 'ProductWeb', null, { after: { count: list.length, online: i.online } }); changed(db); return { count: list.length };
}
export async function upload(db: Uow, f: { name: string; data: Buffer }) { const glb = f.data.subarray(0, 4).toString() === 'glTF'; if (glb) checkModel(f.data); const { id } = await saveFile(db, { ...f, entityType: 'SHOP', models: glb, imagesOnly: !glb }); return { id, kind: glb ? 'MODEL' : 'PICTURE', url: glb ? null : fileUrl(db.ctx.tenantId, id) }; }

// ---- Reviews, payments to check, figures
export const reviews = repo.reviews;
export async function decide(db: Uow, id: number, i: { status: 'PUBLISHED' | 'REJECTED'; reply?: string | null }) { const r = await db.get('Reviews', id, 'Review'); await db.update('Reviews', id, { Status: i.status, Reply: i.reply, DecidedBy: db.ctx.userId }); await db.audit(i.status, 'Reviews', id, { before: { status: r.status }, after: i }); changed(db); }
/** The customer says they paid. Staff look in the bKash or bank app, and only then does it count as money. */
export async function settleClaim(db: Uow, orderId: number, i: { found: boolean; amount?: string }) {
  const o = await db.get('Orders', orderId, 'Order'); requirePerm(db.ctx, 'orders.write', o.storeId); const c = o.paymentClaim as { method: string; reference: string } | null; if (!c) throw rule('NO_CLAIM', 'This order has no payment waiting to be checked');
  await db.update('Orders', orderId, { PaymentClaimJson: null, ...(i.found ? {} : { HoldUntil: new Date(Date.now() + 24 * 3600e3) }) }); await db.audit(i.found ? 'PAYMENT_FOUND' : 'PAYMENT_NOT_FOUND', 'Orders', orderId, { after: { ...c, amount: i.amount }, storeId: o.storeId });
  if (i.found) await orders.pay(db, orderId, { payments: [{ method: c.method, amount: i.amount ?? D(o.total).minus(o.paidTotal).toFixed(), reference: c.reference }] }); else await db.emit('shop.claim_refused', { orderId }); return { id: orderId, paid: i.found };
}
export async function report(db: Uow, id: number, from: string, to: string) {
  await own(db, id); const days = await repo.statDays(db, id, from, to), sold = await repo.sold(db, id, from, to), day = (d: Date | string) => new Date(d).toISOString().slice(0, 10), out = new Map<string, Row>(), row = (d: string) => { let r = out.get(d); if (!r) out.set(d, (r = { day: d, visits: 0, baskets: 0, checkouts: 0, orders: 0, cancelled: 0, total: 0 })); return r; };
  for (const x of days) row(day(x.day))[({ VISIT: 'visits', BASKET: 'baskets', CHECKOUT: 'checkouts' } as Record<string, string>)[x.kind]] = x.n; for (const x of sold) Object.assign(row(day(x.day)), { orders: x.orders, cancelled: x.cancelled, total: Number(x.total) });
  const rows = [...out.values()].sort((a, b) => a.day.localeCompare(b.day)), all = (k: string) => rows.reduce((s, r) => s + r[k], 0); return { days: rows, totals: { visits: all('visits'), baskets: all('baskets'), checkouts: all('checkouts'), orders: all('orders'), cancelled: all('cancelled'), total: all('total') }, products: await repo.viewed(db, id, from, to), searches: await repo.statTop(db, id, 'SEARCH', from, to), notFound: await repo.statTop(db, id, 'NO_RESULT', from, to), rooms: await repo.statTop(db, id, 'ROOM', from, to) };
}
