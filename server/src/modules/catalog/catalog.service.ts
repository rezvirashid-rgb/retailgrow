import { D, businessDate, computeTax, round } from '@rf/shared';
import { can } from '../../shared/context';
import { badRequest, conflict, notFound, rule } from '../../shared/errors';
import type { Row, Uow } from '../../shared/uow';
import { entityContext, taxContext } from '../countries/countries.service';
import * as countries from '../countries/countries.repo';
import { fileUrl } from '../files/files.service';
import { enforceLimit } from '../settings/settings.service';
import * as repo from './catalog.repo';

export async function saveCategory(db: Uow, id: number | null, i: { name?: string; parentId?: number | null; minMarginPct?: string | null; status?: string; rowVer?: string | null }) {
  const parent = i.parentId ? await db.get('Categories', i.parentId, 'Parent category') : null;
  if (!id) {
    id = await db.insert('Categories', { Name: i.name, ParentId: i.parentId ?? null, MinMarginPct: i.minMarginPct });
    await db.update('Categories', id, { Path: `${parent?.path ?? '/'}${id}/` });
    await db.audit('CREATE', 'Categories', id, { after: i });
    return { id };
  }
  const cur = await db.get('Categories', id, 'Category');
  if (parent && parent.path.startsWith(cur.path)) throw rule('CATEGORY_LOOP', 'A category cannot be placed inside itself');
  await db.update('Categories', id, { Name: i.name, ParentId: i.parentId, MinMarginPct: i.minMarginPct, Status: i.status }, i.rowVer);
  if (i.parentId !== undefined && i.parentId !== cur.parentId) await repo.repath(db, cur.path, `${parent?.path ?? '/'}${id}/`);
  await db.audit('UPDATE', 'Categories', id, { before: cur, after: i });
  return { id };
}
export interface VariantInput { id?: number; sku?: string | null; barcode?: string | null; name?: string | null; optionValues?: string[]; price?: string | null; status?: string }
export interface ProductInput { title: string; description?: string | null; categoryId: number; brandId?: number | null; hsCode?: string | null; unit?: string; options?: { name: string; values: string[] }[]; imageFileId?: number | null; returnableDays?: number | null; trackStock?: boolean; status?: string; taxCodes?: { countryCode: string; taxCode: string }[]; variants: VariantInput[]; rowVer?: string | null; priceListId?: number | null; allowLowMargin?: boolean }

const columns = (i: Partial<ProductInput>) => ({ Title: i.title, Description: i.description, CategoryId: i.categoryId, BrandId: i.brandId, HsCode: i.hsCode, Unit: i.unit, OptionsJson: i.options && JSON.stringify(i.options), ImageFileId: i.imageFileId, ReturnableDays: i.returnableDays, TrackStock: i.trackStock, Status: i.status });
export async function createProduct(db: Uow, i: ProductInput) {
  await enforceLimit(db, 'products');
  if (!i.variants.length) throw badRequest('Add at least one variant');
  const id = await db.insert('Products', columns(i));
  if (i.taxCodes) await repo.setTaxCodes(db, id, i.taxCodes);
  await saveVariants(db, id, i);
  await db.audit('CREATE', 'Products', id, { after: i });
  return { id };
}
export async function updateProduct(db: Uow, id: number, i: Partial<ProductInput>) {
  const cur = await db.get('Products', id, 'Product');
  if (i.status === 'ACTIVE' && cur.status === 'ARCHIVED') await enforceLimit(db, 'products');
  if (i.trackStock !== undefined && i.trackStock !== cur.trackStock) for (const v of await repo.variants(db, id, null)) if (await repo.hasHistory(db, v.id)) throw rule('HAS_STOCK', 'Stock tracking can only be changed when no stock is left');
  await db.update('Products', id, columns(i), i.rowVer);
  if (i.taxCodes) await repo.setTaxCodes(db, id, i.taxCodes);
  if (i.variants) await saveVariants(db, id, i as ProductInput);
  await db.audit('UPDATE', 'Products', id, { before: cur, after: i });
}
async function saveVariants(db: Uow, productId: number, i: ProductInput) {
  const prices: { variantId: number; price: string }[] = [];
  for (const v of i.variants) {
    const name = v.name ?? (v.optionValues?.length ? v.optionValues.join(' / ') : null);
    let vid = v.id;
    if (vid) {
      const cur = await db.get('ProductVariants', vid, 'Variant');
      if (cur.productId !== productId) throw notFound('Variant');
      if (v.status === 'ARCHIVED' && await repo.hasHistory(db, vid)) throw rule('HAS_STOCK', `${cur.sku} still has stock. Sell, transfer or adjust it to zero first.`);
      await db.update('ProductVariants', vid, { SKU: v.sku ?? undefined, Barcode: v.barcode, Name: name, OptionValuesJson: v.optionValues && JSON.stringify(v.optionValues), Status: v.status });
    } else vid = await db.insert('ProductVariants', { ProductId: productId, SKU: v.sku || await db.nextNumber('SKU'), Barcode: v.barcode ?? null, Name: name, OptionValuesJson: JSON.stringify(v.optionValues ?? []) });
    if (v.price != null) prices.push({ variantId: vid, price: v.price });
  }
  if (!prices.length) return;
  let list = i.priceListId;
  if (!list) {
    const lists = (await repo.priceLists(db)).filter((l) => l.isDefault), store = db.ctx.storeId ? await countries.store(db, db.ctx.storeId) : null;
    list = (lists.find((l) => l.legalEntityId === store?.legalEntityId) ?? (lists.length === 1 ? lists[0] : null))?.id;
    if (!list) throw badRequest('Choose the price list these prices belong to');
  }
  await setPrices(db, { priceListId: list!, prices, allowLowMargin: i.allowLowMargin });
}
export async function product(db: Uow, id: number, storeId: number | null) {
  const p = await db.get('Products', id, 'Product');
  const variants = await repo.variants(db, id, storeId);
  if (!can(db.ctx, 'pricing.cost')) for (const v of variants) delete v.avgCost;
  return { ...p, imageUrl: fileUrl(db.ctx.tenantId, p.imageFileId), taxCodes: await repo.productTaxCodes(db, id), prices: await repo.currentPrices(db, id), variants };
}
export async function listProducts(db: Uow, q: any) { const r = await repo.products(db, q); r.rows.forEach((p) => { p.imageUrl = fileUrl(db.ctx.tenantId, p.imageFileId); }); return r; }

/** Margin on the price the business keeps, after tax is taken out. */
export function marginPct(netPrice: ReturnType<typeof D>, cost: string | null | undefined) { return netPrice.lte(0) ? D(-100) : netPrice.minus(cost ?? 0).div(netPrice).times(100); }
export async function setPrices(db: Uow, i: { priceListId: number; prices: { variantId: number; price: string }[]; effectiveFrom?: string | null; effectiveTo?: string | null; allowLowMargin?: boolean }) {
  const list = await db.get('PriceLists', i.priceListId, 'Price list');
  const { entity, pack } = await entityContext(db, list.legalEntityId);
  const facts = new Map((await repo.pricingFacts(db, entity.id, i.prices.map((p) => p.variantId))).map((f) => [f.variantId, f]));
  const date = businessDate(new Date(), pack.timezones[0]);
  const tax = await taxContext(db, { pack, entity, store: { jurisdictions: [] } }, date);
  const low: Row[] = [];
  for (const p of i.prices) {
    const f = facts.get(p.variantId); if (!f) throw notFound('Variant');
    if (D(p.price).decimalPlaces() > pack.currency.decimals) throw badRequest(`${pack.currency.code} prices use ${pack.currency.decimals} decimals`);
    const net = computeTax([{ taxCode: f.taxCode, quantity: 1, net: p.price }], tax)[0].taxable, m = marginPct(net, f.avgCost);
    if (Number(f.avgCost ?? 0) > 0 && (net.lt(f.avgCost) || (f.minMarginPct !== null && m.lt(f.minMarginPct)))) low.push({ sku: f.sku, title: f.title, marginPct: m.toFixed(1), minMarginPct: f.minMarginPct ?? '0' });
  }
  if (low.length && !i.allowLowMargin) throw rule('LOW_MARGIN', `${low.length === 1 ? `${low[0].title} would sell` : `${low.length} items would sell`} below the minimum margin`, low);
  const from = i.effectiveFrom ? new Date(i.effectiveFrom) : new Date(), to = i.effectiveTo ? new Date(i.effectiveTo) : null;
  if (to && to <= from) throw badRequest('The end must be after the start');
  await db.insertMany('ProductPrices', i.prices.map((p) => ({ PriceListId: i.priceListId, VariantId: p.variantId, Price: p.price, EffectiveFrom: from, EffectiveTo: to, CreatedBy: db.ctx.userId })));
  await db.audit('PRICES_CHANGED', 'PriceLists', i.priceListId, { after: { prices: i.prices, from, to, lowMargin: low.length ? low : undefined } });
  return { updated: i.prices.length };
}
export async function variantPrices(db: Uow, q: any) { const r = await repo.variantPrices(db, q); if (!can(db.ctx, 'pricing.cost')) r.rows.forEach((v) => delete v.avgCost); return r; }
export async function createPriceList(db: Uow, i: { name: string; storeId: number }) {
  const s = await db.get('Stores', i.storeId, 'Store'), e = await db.get('LegalEntities', s.legalEntityId);
  const id = await db.insert('PriceLists', { LegalEntityId: e.id, StoreId: s.id, Name: i.name, CurrencyCode: e.currencyCode });
  await db.audit('CREATE', 'PriceLists', id, { after: i }); return { id };
}

const sellableView = (db: Uow) => (v: Row) => { const { avgCost, categoryPath, imageFileId, ...r } = v; return { ...r, categoryIds: categoryPath.split('/').filter(Boolean).map(Number), imageUrl: fileUrl(db.ctx.tenantId, imageFileId), ...(can(db.ctx, 'pricing.cost') ? { avgCost } : {}) }; };
export async function posSearch(db: Uow, storeId: number, q: { search?: string; categoryId?: number }) {
  if (q.search) { const exact = await repo.sellable(db, storeId, { code: q.search, limit: 1 }); if (exact.length) return { exact: true, items: exact.map(sellableView(db)) }; }
  return { exact: false, items: (await repo.sellable(db, storeId, { ...q, limit: 40 })).map(sellableView(db)) };
}
export async function together(db: Uow, storeId: number, ids: number[]) {
  const found = await repo.boughtTogether(db, ids, storeId);
  return found.length ? (await repo.sellable(db, storeId, { ids: found.map((f) => f.variantId) })).filter((v) => v.price !== null && v.status === 'ACTIVE').map(sellableView(db)) : [];
}
export const codeLookup = async (db: Uow, storeId: number, code: string) => (await repo.sellable(db, storeId, { code, limit: 5 })).map(sellableView(db));
export const catalogPage = async (db: Uow, storeId: number, after: number) => (await repo.sellable(db, storeId, { all: true, after: after || undefined, limit: 1000 })).map(sellableView(db));

/** CSV columns: title, category, brand, sku, barcode, option1, option2, unit, hsCode, taxCode, price. Rows with the same title become variants of one product. */
export async function importProducts(db: Uow, rows: Record<string, string>[], entityId: number, dryRun: boolean) {
  const { entity, pack } = await entityContext(db, entityId);
  const list = (await repo.priceLists(db)).find((l) => l.legalEntityId === entityId && l.isDefault)!;
  const codes = new Set((await countries.taxCodes(db, entity.countryCode)).map((c) => c.code));
  const errors: { row: number; message: string }[] = [], groups = new Map<string, { row: number; r: Record<string, string> }[]>(), seen = new Set<string>();
  rows.forEach((r, n) => {
    const row = n + 2, bad = (message: string) => errors.push({ row, message });
    if (!r.title) return bad('Title is missing'); if (!r.category) return bad('Category is missing');
    if (r.price && !/^\d+(\.\d+)?$/.test(r.price)) return bad('Price is not a number');
    if (r.taxCode && !codes.has(r.taxCode)) return bad(`Unknown tax code ${r.taxCode}`);
    if (r.sku && seen.has(r.sku.toLowerCase())) return bad(`SKU ${r.sku} is repeated`); if (r.sku) seen.add(r.sku.toLowerCase());
    groups.set(r.title, [...(groups.get(r.title) ?? []), { row, r }]);
  });
  for (const g of groups.values()) for (const { row, r } of g) if (r.sku && await repo.variantBySku(db, r.sku)) errors.push({ row, message: `SKU ${r.sku} already exists` });
  if (errors.length || dryRun) return { valid: !errors.length, errors: errors.slice(0, 200), products: groups.size, variants: rows.length, imported: 0 };
  await enforceLimit(db, 'products', groups.size);
  const lookup = async (table: 'Categories' | 'Brands', name: string) => (await repo.byName(db, table, name))?.id ?? (table === 'Categories' ? (await saveCategory(db, null, { name })).id : await db.insert('Brands', { Name: name }));
  for (const [title, g] of groups) {
    const first = g[0].r;
    await createProduct(db, { title, categoryId: await lookup('Categories', first.category), brandId: first.brand ? await lookup('Brands', first.brand) : null, unit: first.unit || 'pcs', hsCode: first.hsCode || null, priceListId: list.id, allowLowMargin: true,
      taxCodes: first.taxCode ? [{ countryCode: entity.countryCode, taxCode: first.taxCode }] : undefined,
      variants: g.map(({ r }) => ({ sku: r.sku || null, barcode: r.barcode || null, optionValues: [r.option1, r.option2].filter(Boolean), price: r.price ? round(r.price, pack.currency.decimals).toString() : null })) });
  }
  return { valid: true, errors: [], products: groups.size, variants: rows.length, imported: groups.size };
}
export const archiveCheck = async (db: Uow, id: number) => { for (const v of await repo.variants(db, id, null)) if (await repo.hasHistory(db, v.id)) throw conflict('This product still has stock. Bring it to zero before archiving.', 'HAS_STOCK'); };
