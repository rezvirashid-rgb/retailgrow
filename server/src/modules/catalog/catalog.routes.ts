import { z } from 'zod';
import { badRequest } from '../../shared/errors';
import { amount, defineRoutes, id, optText, rowVer, text } from '../../shared/http';
import { parseCsv } from '../../shared/csv';
import { storeOf } from '../../shared/context';
import * as repo from './catalog.repo';
import * as svc from './catalog.service';

export const { router, route } = defineRoutes('');
const pct = z.union([z.string(), z.number()]).transform(String).refine((v) => Number(v) >= 0 && Number(v) < 100, 'Enter 0 to 99.99');
const category = z.object({ name: text(100), parentId: id.nullish(), minMarginPct: pct.nullish() });
route({ method: 'get', path: '/categories', tag: 'Catalog', summary: 'Category tree', perm: ['catalog.read', 'pos.sell'], handler: ({ db }) => repo.categories(db) });
route({ method: 'post', path: '/categories', tag: 'Catalog', summary: 'Add a category', perm: 'catalog.write', status: 201, body: category, handler: ({ db, body }) => svc.saveCategory(db, null, body) });
route({ method: 'patch', path: '/categories/:id', tag: 'Catalog', summary: 'Edit or move a category', perm: 'catalog.write', body: category.partial().extend({ status: z.enum(['ACTIVE', 'INACTIVE', 'ARCHIVED']).optional(), rowVer }), handler: ({ db, body, params }) => svc.saveCategory(db, params.id, body) });
route({ method: 'get', path: '/brands', tag: 'Catalog', summary: 'Brands', perm: 'catalog.read', handler: ({ db }) => repo.brands(db) });
route({ method: 'post', path: '/brands', tag: 'Catalog', summary: 'Add a brand', perm: 'catalog.write', status: 201, body: z.object({ name: text(100) }), handler: async ({ db, body }) => { const i = await db.insert('Brands', { Name: body.name }); await db.audit('CREATE', 'Brands', i, { after: body }); return { id: i }; } });
route({ method: 'patch', path: '/brands/:id', tag: 'Catalog', summary: 'Edit a brand', perm: 'catalog.write', body: z.object({ name: text(100).optional(), status: z.enum(['ACTIVE', 'INACTIVE', 'ARCHIVED']).optional(), rowVer }), handler: async ({ db, body, params }) => { await db.update('Brands', params.id, { Name: body.name, Status: body.status }, body.rowVer); await db.audit('UPDATE', 'Brands', params.id, { after: body }); } });

const variant = z.object({ id: id.optional(), sku: optText(60), barcode: optText(60), name: optText(160), optionValues: z.array(z.string().max(60)).max(3).optional(), price: amount.nullish(), status: z.enum(['ACTIVE', 'INACTIVE', 'ARCHIVED']).optional() });
const product = z.object({ title: text(200), description: optText(2000), categoryId: id, brandId: id.nullish(), hsCode: optText(20), unit: text(20).default('pcs'), options: z.array(z.object({ name: text(40), values: z.array(text(60)).min(1).max(50) })).max(3).optional(), imageFileId: id.nullish(), returnableDays: z.coerce.number().int().min(0).max(3650).nullish(),
  trackStock: z.boolean().default(true), status: z.enum(['DRAFT', 'ACTIVE', 'INACTIVE', 'ARCHIVED']).default('ACTIVE'), taxCodes: z.array(z.object({ countryCode: z.string().length(2), taxCode: text(30) })).optional(), variants: z.array(variant).min(1).max(200), priceListId: id.nullish(), allowLowMargin: z.boolean().optional() });
route({ method: 'get', path: '/products', tag: 'Catalog', summary: 'Products', perm: 'catalog.read', list: true, query: z.object({ categoryId: id.optional(), brandId: id.optional(), status: z.enum(['DRAFT', 'ACTIVE', 'INACTIVE', 'ARCHIVED']).optional() }), handler: ({ db, query, ctx }) => svc.listProducts(db, { ...query, storeId: ctx.storeId }) });
route({ method: 'post', path: '/products', tag: 'Catalog', summary: 'Add a product with its variants', perm: 'catalog.write', status: 201, body: product, handler: ({ db, body }) => svc.createProduct(db, body) });
route({ method: 'get', path: '/products/:id', tag: 'Catalog', summary: 'One product', perm: 'catalog.read', handler: ({ db, params, ctx }) => svc.product(db, params.id, ctx.storeId) });
route({ method: 'patch', path: '/products/:id', tag: 'Catalog', summary: 'Edit a product', perm: 'catalog.write', body: product.partial().extend({ rowVer, unit: text(20).optional(), trackStock: z.boolean().optional(), status: z.enum(['DRAFT', 'ACTIVE', 'INACTIVE', 'ARCHIVED']).optional() }), handler: async ({ db, params, body }) => { if (body.status === 'ARCHIVED') await svc.archiveCheck(db, params.id); return svc.updateProduct(db, params.id, body); } });
route({ method: 'post', path: '/products/import', tag: 'Catalog', summary: 'Import products from CSV', perm: 'catalog.write', body: z.object({ csv: z.string().min(1).max(1_500_000), legalEntityId: id, dryRun: z.boolean().default(true) }), handler: ({ db, body }) => { const rows = parseCsv(body.csv); if (!rows.length || rows.length > 5000) throw badRequest('Import between 1 and 5,000 rows'); return svc.importProducts(db, rows, body.legalEntityId, body.dryRun); } });

route({ method: 'get', path: '/price-lists', tag: 'Pricing', summary: 'Price lists', perm: 'catalog.read', handler: ({ db }) => repo.priceLists(db) });
route({ method: 'post', path: '/price-lists', tag: 'Pricing', summary: 'Add a store-specific price list', perm: 'pricing.write', status: 201, body: z.object({ name: text(100), storeId: id }), handler: ({ db, body }) => svc.createPriceList(db, body) });
route({ method: 'post', path: '/prices', tag: 'Pricing', summary: 'Set prices now, from a date, or for a period', perm: 'pricing.write', body: z.object({ priceListId: id, prices: z.array(z.object({ variantId: id, price: amount })).min(1).max(1000), effectiveFrom: z.string().datetime({ offset: true }).nullish(), effectiveTo: z.string().datetime({ offset: true }).nullish(), allowLowMargin: z.boolean().optional() }), handler: ({ db, body }) => svc.setPrices(db, body) });
route({ method: 'get', path: '/variants/:id/prices', tag: 'Pricing', summary: 'Price history', perm: 'catalog.read', handler: ({ db, params }) => repo.priceHistory(db, params.id) });

route({ method: 'get', path: '/pos/products', tag: 'POS', summary: 'Find items to sell; an exact barcode or SKU match returns one item', perm: ['pos.sell', 'orders.write', 'catalog.read'], query: z.object({ search: z.string().trim().max(60).optional(), categoryId: id.optional() }), handler: ({ db, query, ctx }) => svc.posSearch(db, storeOf(ctx), query) });
route({ method: 'get', path: '/pos/together', tag: 'POS', summary: 'Items often bought with these', perm: 'pos.sell', query: z.object({ ids: z.string().regex(/^\d+(,\d+){0,49}$/) }), handler: ({ db, query, ctx }) => svc.together(db, storeOf(ctx), query.ids.split(',').map(Number)) });
route({ method: 'get', path: '/pos/catalog', tag: 'POS', summary: 'Catalogue download for offline selling, 1,000 items at a time', perm: 'pos.sell', query: z.object({ after: z.coerce.number().int().min(0).default(0) }), handler: ({ db, query, ctx }) => svc.catalogPage(db, storeOf(ctx), query.after) });
