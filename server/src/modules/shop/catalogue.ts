import { D, SCENES, sceneFor, slugify, type CountryPack, type Scene } from '@rf/shared';
import { systemCtx } from '../../shared/context';
import { withPlatform, withTenant, type Row, type Uow } from '../../shared/uow';
import { platformCtx } from '../../middleware/auth';
import { entityContext } from '../countries/countries.service';
import * as loyalty from '../marketing/loyalty.repo';
import { offlineOffers } from '../promotions/promotions.service';
import { shopUrl, type ShopRef } from './host';
import { modelUrl, pictureUrl } from './media';
import { Catalogue, type Category, type Item } from './search';
import { settingsOf, themeOf, type ShopSettings, type ShopTheme } from './settings';
import * as repo from './shop.repo';

export interface Place { id: number; name: string; address: string | null; phone: string | null; hours: unknown }
export interface Published { catalogue: Catalogue; shop: Row; settings: ShopSettings; theme: ShopTheme; pack: CountryPack; places: Place[]; zones: Row[]; gateways: Row[]; offers: Awaited<ReturnType<typeof offlineOffers>>; countries: { country: string; currency: string; url: string; here: boolean }[]; loyalty: Row | null; url: string }

const FRESH = 30_000, KEEP = 300, held = new Map<number, { at: number; data: Published }>(), loading = new Map<number, Promise<Published>>();
export const forgetShops = (tenantId: number) => { for (const [id, h] of held) if (h.data.shop.tenantId === tenantId) held.delete(id);
  // A copy that was being read while something changed may already be old, so it is not kept.
  loading.clear(); };
/** The published side of a shop. Kept in memory and renewed every 30 seconds; prices and stock are read again whenever money is involved. */
export async function published(ref: ShopRef): Promise<Published> {
  const h = held.get(ref.id), age = h ? Date.now() - h.at : Infinity; if (h) { held.delete(ref.id); held.set(ref.id, h); } if (h && age < FRESH) return h.data;
  let job = loading.get(ref.id);
  if (!job) { job = load(ref).then((data) => { if (loading.get(ref.id) === job) { held.set(ref.id, { at: Date.now(), data }); if (held.size > KEEP) held.delete(held.keys().next().value!); } return data; }).finally(() => { if (loading.get(ref.id) === job) loading.delete(ref.id); }); loading.set(ref.id, job); }
  // Visitors never wait for a renewal while the last copy is at most a minute old.
  if (h && age < 60_000) { job.catch(() => {}); return h.data; } return job;
}
async function load(ref: ShopRef): Promise<Published> {
  const ctx = systemCtx(ref.tenantId, `shop-load-${ref.id}`);
  const data = await withTenant(ctx, async (db) => {
    const shop = await db.get('OnlineShops', ref.id), { entity, pack } = await entityContext(db, shop.legalEntityId), settings = settingsOf(shop.settings), stores = await repo.stores(db, shop.legalEntityId), places = stores.filter((s) => (shop.pickupStores ?? []).includes(s.id));
    const items = await readItems(db, shop.storeId, [shop.storeId, ...places.map((p) => p.id)]), categories = categoriesOf(await repo.categories(db), items), program = await loyalty.program(db, shop.legalEntityId), domain = (await repo.domains(db, shop.id)).find((d) => d.verifiedAt)?.host;
    return { catalogue: new Catalogue(items, categories, shop.storeId), shop: { ...shop, country: entity.countryCode, currency: entity.currencyCode }, settings, theme: themeOf(shop.theme), pack: pack as CountryPack, zones: await repo.zones(db, shop.id), gateways: (await repo.gateways(db)).filter((g) => settings.gateways.includes(g.id)),
      places: places.map((s) => ({ id: s.id, name: s.name, address: s.address, phone: s.phone, hours: s.hours })), offers: await offlineOffers(db, shop.storeId, entity.currencyCode), all: await repo.shops(db), loyalty: program?.status === 'ACTIVE' ? program : null, url: shopUrl(shop.slug, domain) };
  });
  const { all, ...rest } = data, hosts = all.filter((s) => s.status === 'OPEN' || s.id === ref.id);
  return { ...rest, countries: hosts.length > 1 ? hosts.map((s) => ({ country: s.countryCode, currency: s.currencyCode, url: s.id === ref.id ? rest.url : shopUrl(s.slug), here: s.id === ref.id })) : [] };
}
async function readItems(db: Uow, storeId: number, storeIds: number[]): Promise<Item[]> {
  const rows = await repo.products(db), variants = Map.groupBy(await repo.variants(db, storeId), (v) => v.productId as number), media = Map.groupBy(await repo.media(db), (m) => m.productId as number), ratings = new Map((await repo.ratings(db)).map((r) => [r.productId, { n: r.n, average: Math.round(r.average * 10) / 10 }]));
  const free = new Map<number, Map<number, number>>(); for (const s of await repo.stock(db, [...new Set(storeIds)])) { let m = free.get(s.variantId); if (!m) free.set(s.variantId, (m = new Map())); m.set(s.storeId, s.free); }
  return rows.flatMap((p): Item[] => {
    const own = variants.get(p.id); if (!own) return [];
    const images = (media.get(p.id) ?? []).map((m) => ({ fileId: m.fileId, alt: m.alt, option: m.optionValue })); if (!images.length && p.imageFileId) images.push({ fileId: p.imageFileId, alt: null, option: null });
    // Only choices that can really be made are offered.
    const names: { name: string; values: string[] }[] = p.options ?? [], used = names.map((_, k) => new Set(own.map((v) => v.optionValues?.[k])));
    return [{ id: p.id, slug: p.slug, title: p.title, story: p.story, categoryId: p.categoryId, path: String(p.categoryPath).split('/').filter(Boolean).map(Number), brand: p.brand, options: names.map((o, k) => ({ name: o.name, values: o.values.filter((v) => used[k].has(v)) })), trackStock: !!p.trackStock, featured: !!p.featured, modelFileId: p.modelFileId, publishedAt: p.publishedAt, images, returnableDays: p.returnableDays, unit: p.unit, rating: ratings.get(p.id) ?? null,
      variants: own.map((v) => ({ id: v.id, sku: v.sku, barcode: v.barcode, name: v.name, options: v.optionValues ?? [], price: Number(v.price), free: free.get(v.id) ?? new Map() })) }];
  });
}
function categoriesOf(rows: Row[], items: Item[]): Category[] {
  const by = new Map(rows.map((r) => [r.id as number, r])), slugs = new Set<string>();
  const scene = (r: Row): Scene => { for (let x: Row | undefined = r, n = 0; x && n < 12; x = by.get(x.parentId), n++) if (x.scene && x.scene in SCENES) return x.scene; for (let x: Row | undefined = r, n = 0; x && n < 12; x = by.get(x.parentId), n++) { const g = sceneFor(x.name); if (g !== 'SHOWROOM') return g; } return 'SHOWROOM'; };
  return rows.filter((r) => !r.hidden).map((r) => { let slug = r.slug ?? slugify(r.name); if (slugs.has(slug)) slug = `${slug}-${r.id}`; slugs.add(slug); return { id: r.id, parentId: r.parentId, name: r.name, slug, scene: scene(r), intro: r.intro, count: items.filter((i) => i.path.includes(r.id)).length }; }).filter((c) => c.count);
}
/** Exact numbers help nobody but competitors, so only the last few are counted out. */
export const level = (free: number, track = true) => (!track || free > 5 ? { state: 'IN' as const } : free >= 1 ? { state: 'LOW' as const, left: Math.floor(free) } : { state: 'OUT' as const });
const badge = (p: Published, i: Item): string | null => { const now = new Date(), o = p.offers.find((x) => x.isAutomatic && x.type === 'PERCENT' && !Number(x.minBasket ?? 0) && x.startsAt <= now && (!x.endsAt || x.endsAt > now) && (x.scope === 'ALL' || (x.scope === 'PRODUCT' ? x.scopeIds.includes(i.id) : i.path.some((c) => x.scopeIds.includes(c))))); return o ? `${Number(o.value)}% off` : null; };
export const picture = (p: Published, i: { fileId: number; alt: string | null; option: string | null }, title: string) => ({ url: pictureUrl(p.shop.tenantId, i.fileId)!, alt: i.alt ?? title, option: i.option });
export function card(p: Published, i: Item) {
  const prices = i.variants.map((v) => v.price), c = p.catalogue, category = c.categories.find((x) => x.id === i.categoryId) ?? c.categories.find((x) => i.path.includes(x.id));
  return { id: i.id, slug: i.slug, title: i.title, brand: i.brand, price: Math.min(...prices), priceTo: Math.max(...prices), images: i.images.slice(0, 2).map((x) => picture(p, x, i.title)), inStock: c.free(i), rating: i.rating, badge: badge(p, i), category: category ? { slug: category.slug, name: category.name, scene: category.scene } : null, choices: i.options.filter((o) => o.values.length > 1).map((o) => ({ name: o.name, n: o.values.length })), has3d: !!i.modelFileId, variantId: i.variants.length === 1 ? i.variants[0].id : null };
}
export const model = (p: Published, i: Item) => modelUrl(p.shop.tenantId, i.modelFileId);
export const paymentChoices = (p: Published) => ({ cod: p.settings.cod, atStore: p.settings.payAtStore, online: p.gateways.map((g) => ({ id: g.id, name: p.settings.gatewayNames[g.id] ?? g.name })), manual: p.settings.manual.map((m) => ({ code: m.code, label: p.pack.tenders.find((t) => t.code === m.code)?.label ?? m.code, instructions: m.instructions })) });
/** Everything a page of the shop needs around its content. */
export function about(p: Published) {
  const cover = (id: number) => p.catalogue.items.filter((i) => i.images.length && i.path.includes(id)).sort((a, b) => Number(b.featured) - Number(a.featured)).slice(0, 3).map((i) => picture(p, i.images[0], i.title)), now = new Date();
  return { name: p.shop.name, tagline: p.shop.tagline, logo: pictureUrl(p.shop.tenantId, p.shop.logoFileId), url: p.url, country: p.shop.country, currency: p.pack.currency, phonePrefix: p.pack.phonePrefix, taxName: p.pack.taxName, pricesIncludeTax: p.pack.pricesIncludeTax, theme: p.theme, announcement: p.settings.announcement, contact: p.settings.contact, policies: Object.fromEntries(Object.entries(p.settings.policies).map(([k, v]) => [k, !!v])), countries: p.countries,
    categories: p.catalogue.categories.map((c) => ({ ...c, covers: cover(c.id) })), stores: p.places, delivery: p.settings.delivery && p.zones.length ? { from: Math.min(...p.zones.map((z) => Number(z.price))), freeAbove: p.zones.every((z) => z.freeAbove != null) ? Math.max(...p.zones.map((z) => Number(z.freeAbove))) : null, zones: p.zones.map((z) => ({ name: z.name, areas: z.areas, price: Number(z.price), freeAbove: z.freeAbove == null ? null : Number(z.freeAbove), daysMin: z.daysMin, daysMax: z.daysMax })) } : null,
    pickup: p.settings.pickup && p.places.length > 0, payment: paymentChoices(p), offers: p.offers.filter((o) => o.isAutomatic && o.startsAt <= now && (!o.endsAt || o.endsAt > now)).map((o) => ({ name: o.name, minBasket: Number(o.minBasket ?? 0) || null })), loyalty: p.loyalty ? { name: p.loyalty.name, spendPerPoint: Number(p.loyalty.spendPerPoint), pointValue: Number(p.loyalty.pointValue) } : null, currencyDecimals: D(p.pack.currency.decimals).toNumber() };
}
/** Shops that must be told apart by their address when an administrator looks for one. */
export const slugTaken = (slug: string, notId: number | null) => withPlatform(platformCtx(null, 'Shop', 'shop-slug', null), async (db) => { const r = await repo.bySlug(db, slug); return !!r && r.id !== notId; });
