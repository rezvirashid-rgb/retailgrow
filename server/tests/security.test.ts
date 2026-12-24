import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import '../src/jobs';
import { openAdmin } from '../src/database/migrate';
import { registry } from '../src/shared/http';
import { withPlatform } from '../src/shared/uow';
import { platformCtx } from '../src/middleware/auth';
import { key, product, shop, uid, type Shop } from './kit';

const today = new Date().toISOString().slice(0, 10), idem = () => ({ 'idempotency-key': key() });
type Ids = Record<string, number>;
/** Every record number is unique across all tables, so a number that leaks can be traced to its owner. */
/** Other test files write at the same time, so renumbering can be chosen as a deadlock victim. */
const again = async (run: () => Promise<unknown>) => { for (let round = 1; ; round++) try { return await run(); } catch (e) { if ((e as { number?: number }).number !== 1205 || round === 5) throw e; await new Promise((r) => setTimeout(r, 50 * round)); } };
async function spread(offset: number) {
  const db = await openAdmin('rf_test');
  try { const tables = (await db.query(`SELECT t.name FROM sys.tables t JOIN sys.identity_columns i ON i.object_id = t.object_id ORDER BY t.name`)).recordset; for (const [n, { name }] of tables.entries()) await again(() => db.query(`DBCC CHECKIDENT ('dbo.${name}', RESEED, ${(n + 1) * 1_000_000 + offset}) WITH NO_INFOMSGS`)); } finally { await db.close(); }
}
/** One business that has used nearly everything. */
async function business(): Promise<{ s: Shop; ids: Ids }> {
  const s = await shop('BD'), a = s.api, ids: Ids = {}, p = await product(s, { price: '1000', cost: '400', stock: '50' });
  const add = async (name: string, path: string, body: unknown) => { const r = await a.post(path, body, idem()); return (ids[name] = r.id ?? r.saleId); };
  Object.assign(ids, { variant: p.variantId, product: p.productId, category: p.categoryId, warehouse: s.warehouseId, terminal: s.terminalId, store: s.storeId, entity: s.entityId, role: s.roles.Cashier });
  await add('brand', '/brands', { name: `Brand ${uid()}` }); const customer = await add('customer', '/customers', { name: 'Private Person', phone: `017${String(Date.now()).slice(-8)}` });
  await a.put(`/customers/${customer}/credit-limit`, { creditLimit: '9000' }); await a.post(`/customers/${customer}/notes`, { body: 'Private note' });
  await add('house', '/stock/warehouses', { storeId: s.storeId, code: 'BACK', name: 'Back room' }); await add('till', '/terminals', { storeId: s.storeId, code: 'T9', name: 'Second' });
  const lines = [{ variantId: p.variantId, quantity: '2' }]; await add('adjustment', '/stock/adjustments', { warehouseId: s.warehouseId, type: 'DAMAGE', note: 'Torn', lines: [{ variantId: p.variantId, quantity: '1' }] });
  await add('transfer', '/stock/transfers', { fromWarehouseId: s.warehouseId, toWarehouseId: ids.house, lines }); await add('count', '/stock/counts', { warehouseId: s.warehouseId });
  await add('shift', '/shifts', { terminalId: s.terminalId, openingCash: '100' }); await add('sale', '/sales/checkout', { terminalId: s.terminalId, customerId: customer, items: lines, payments: [{ method: 'CASH', amount: '2000' }] });
  ids.saleLine = (await a.get(`/sales/${ids.sale}`)).lines[0].id; await add('return', `/sales/${ids.sale}/returns`, { lines: [{ saleLineId: ids.saleLine, quantity: '1' }], reason: 'Wrong size', terminalId: s.terminalId });
  await add('order', '/orders', { customerId: customer, items: lines, fulfilment: 'PICKUP' }); await add('held', '/held-carts', { label: 'Coat', cart: { items: lines } });
  await add('supplier', '/suppliers', { name: 'Private Mill' }); await add('po', '/purchase-orders', { warehouseId: s.warehouseId, supplierId: ids.supplier, lines: [{ variantId: p.variantId, quantity: 10, unitCost: '400' }] });
  await a.post(`/purchase-orders/${ids.po}/actions`, { action: 'submit' }); if ((await a.get(`/purchase-orders/${ids.po}`)).status === 'PENDING') await a.post(`/purchase-orders/${ids.po}/actions`, { action: 'approve' }); await a.post(`/purchase-orders/${ids.po}/actions`, { action: 'send' });
  ids.poLine = (await a.get(`/purchase-orders/${ids.po}`)).lines[0].id; await add('grn', '/grns', { purchaseOrderId: ids.po, lines: [{ poLineId: ids.poLine, accepted: 5 }] }); ids.grnLine = (await a.get(`/purchase-orders/${ids.po}`)).received[0].id;
  await add('bill', '/supplier-invoices', { purchaseOrderId: ids.po, supplierInvoiceNo: 'P-1', invoiceDate: today, lines: [{ grnLineId: ids.grnLine, quantity: 5, unitCost: '400' }] }); await add('purchaseReturn', '/purchase-returns', { grnId: ids.grn, reason: 'Torn', lines: [{ grnLineId: ids.grnLine, quantity: 1 }] });
  ids.account = (await a.get(`/finance/accounts?entityId=${s.entityId}`))[0].id; ids.journal = (await a.get(`/finance/journals?entityId=${s.entityId}`))[0].id;
  ids.expenseCategory = (await a.get('/expense-categories'))[0].id; await add('expense', '/expenses', { storeId: s.storeId, categoryId: ids.expenseCategory, date: today, description: 'Rent', amount: '500' });
  await add('payment', '/party-payments', { type: 'PAYMENT', partyType: 'SUPPLIER', partyId: ids.supplier, entityId: s.entityId, method: 'BANK', amount: '100' }).catch(async () => { ids.payment = (await a.get('/party-payments'))[0]?.id; });
  await add('follow', '/follow-ups', { title: 'Call', customerId: customer, dueAt: new Date(Date.now() + 864e5).toISOString() }); await add('complaint', '/complaints', { customerId: customer, category: 'PRODUCT', severity: 'HIGH', subject: 'Seam', description: 'Loose' }).catch(() => {});
  await add('group', '/customer-groups', { name: `VIP ${uid()}`, description: '', type: 'STATIC' }); await add('coupon', '/coupons', { code: `C${uid()}`.toUpperCase(), name: 'Private offer', type: 'PERCENT', value: '10', startsAt: new Date().toISOString() });
  await add('template', '/templates', { name: `T ${uid()}`, channel: 'SMS', category: 'MARKETING', body: 'Hello' }).catch(() => {}); if (ids.template) await add('campaign', '/campaigns', { name: 'Private', templateId: ids.template, timezone: 'Asia/Dhaka', currency: 'BDT' }).catch(() => {});
  await add('program', '/loyalty/programs', {}).catch(async () => { ids.program = (await a.put('/loyalty/programs', { legalEntityId: s.entityId, name: 'Points', spendPerPoint: '100', pointValue: '1', relatedType: 'ORDER', tiers: [{ name: 'Member', minSpend: '0' }] })).id ?? (await a.get('/loyalty/programs'))[0]?.id; });
  await add('employee', '/employees', { name: 'Quiet Person', storeId: s.storeId }); await add('newRole', '/roles', { name: `R ${uid()}`, description: '', permissions: ['catalog.read'] });
  await add('priceList', '/price-lists', { name: 'Store prices', storeId: s.storeId }); await add('apiKey', '/api-keys', { name: 'Site', storeId: s.storeId, scopes: ['products:read', 'orders:read', 'orders:write', 'customers:write'] }); await add('endpoint', '/webhook-endpoints', { name: 'Site', url: 'https://example.com/hook', topics: ['order.created'] });
  await add('onlineShop', '/online/shops', { legalEntityId: s.entityId, storeId: s.storeId, slug: `sweep-${uid()}`, name: 'Private shop' }); await a.put(`/online/shops/${ids.onlineShop}/zones`, { zones: [{ name: 'Town', areas: [], price: '50', daysMin: 1, daysMax: 2, cashOnDelivery: true }] }); ids.domain = (await a.post(`/online/shops/${ids.onlineShop}/domains`, { host: `shop-${uid()}.example.com` })).domains[0].id;
  await a.patch(`/online/products/${ids.product}`, { online: true }); Object.assign(ids, await s.db(async (db) => ({ review: await db.insert('Reviews', { ProductId: ids.product, CustomerId: customer, Name: 'P', Rating: 4 }), picture: await db.insert('Files', { EntityType: 'SHOP', Name: 'a.png', Mime: 'image/png', SizeBytes: 1, StorageKey: `none-${uid()}` }), model: await db.insert('Files', { EntityType: 'SHOP', Name: 'a.glb', Mime: 'model/gltf-binary', SizeBytes: 1, StorageKey: `none-${uid()}` }) })));
  return { s, ids };
}
/** Which record a path parameter means. The reads prove each entry: the owner must get the record. */
const PATHS: [RegExp, string][] = [[/^\/online\/shops/, 'onlineShop'], [/^\/online\/domains/, 'domain'], [/^\/online\/categories/, 'category'], [/^\/online\/products/, 'product'], [/^\/online\/reviews/, 'review'], [/^\/online\/orders/, 'order'], [/^\/legal-entities/, 'entity'], [/^\/stores/, 'store'], [/^\/terminals/, 'till'], [/^\/roles/, 'newRole'], [/^\/employees/, 'employee'], [/^\/categories/, 'category'], [/^\/brands/, 'brand'], [/^\/products/, 'product'], [/^\/variants|^\/stock\/variants/, 'variant'], [/^\/coupons/, 'coupon'], [/^\/customers|^\/ledgers\/customers/, 'customer'], [/^\/stock\/adjustments/, 'adjustment'], [/^\/stock\/warehouses/, 'house'], [/^\/stock\/transfers/, 'transfer'], [/^\/stock\/counts/, 'count'], [/^\/sales/, 'sale'], [/^\/returns/, 'return'], [/^\/orders|^\/ext\/orders/, 'order'], [/^\/shifts/, 'shift'], [/^\/held-carts/, 'held'], [/^\/suppliers|^\/ledgers\/suppliers/, 'supplier'], [/^\/purchase-orders/, 'po'], [/^\/grns/, 'grn'], [/^\/supplier-invoices/, 'bill'], [/^\/purchase-returns/, 'purchaseReturn'], [/^\/finance\/accounts/, 'account'], [/^\/finance\/journals/, 'journal'], [/^\/party-payments/, 'payment'], [/^\/expense-categories/, 'expenseCategory'], [/^\/expenses/, 'expense'], [/^\/follow-ups/, 'follow'], [/^\/complaints/, 'complaint'], [/^\/customer-groups/, 'group'], [/^\/templates/, 'template'], [/^\/campaigns/, 'campaign'], [/^\/loyalty\/programs/, 'program'], [/^\/api-keys/, 'apiKey'], [/^\/webhook-endpoints/, 'endpoint']];
/** Which record a number inside a request body means. */
const FIELDS: Record<string, string> = { fileId: 'picture', logoFileId: 'picture', modelFileId: 'model', 'pickupStores[]': 'store', 'productIds[]': 'product', variantId: 'variant', customerId: 'customer', warehouseId: 'warehouse', fromWarehouseId: 'warehouse', toWarehouseId: 'house', defaultWarehouseId: 'house', storeId: 'store', homeStoreId: 'store', legalEntityId: 'entity', entityId: 'entity', categoryId: 'category', brandId: 'brand', parentId: 'category', terminalId: 'terminal', roleId: 'role', priceListId: 'priceList', customerGroupId: 'group', groupId: 'group', supplierId: 'supplier', purchaseOrderId: 'po', poLineId: 'poLine', grnLineId: 'grnLine', grnId: 'grn', saleLineId: 'saleLine', saleId: 'sale', accountId: 'account', templateId: 'template', couponId: 'coupon', employeeId: 'employee', partyId: 'customer', relatedId: 'order' };
const WORDS: Record<string, unknown> = { slug: `sweep-${uid()}`, host: `shop-${uid()}.example.org`, primary: '#005f60', accent: '#c56001', items: undefined, phone: '01712345678', email: 'someone@example.test', url: 'https://example.com/x', currency: 'BDT', currencyCode: 'BDT', timezone: 'Asia/Dhaka', countryCode: 'BD', code: 'ZZ9', startsAt: new Date().toISOString(), endsAt: null, dueAt: new Date(Date.now() + 9e7).toISOString(), scheduledAt: null, remindAt: null, method: 'CASH', partyType: 'CUSTOMER', discount: null, orderDiscount: null, approval: null, rowVer: undefined, birthDate: null, anniversary: null, coupons: [], permissions: ['catalog.read'], topics: ['order.created'], scopes: ['products:read'], taxCodes: [], options: [], scopeIds: [], fileIds: [], jurisdictions: [], buyer: null, cart: { items: [] }, tiers: [{ name: 'Member', minSpend: '0' }], rules: null, settings: undefined, bank: null, login: null, hours: undefined, quantity: '1', amount: '1', accepted: '1', unitCost: '1', price: '1000', denominations: undefined, taxRegNo: undefined, taxRegion: undefined, tax: '0', next: undefined, fileId: 1, imageFileId: undefined, assigneeId: undefined, ownerId: undefined, id: undefined, effectiveFrom: undefined, effectiveTo: undefined, maxDiscount: null, minBasket: null, exemptUntil: null, unitPrice: '1000', clientRef: undefined, deviceId: '11111111-1111-4111-8111-111111111111', damaged: '0', rejected: '0', taxRate: '0', reorderPoint: '1', language: 'en', accountCode: undefined, soldAt: new Date().toISOString() };
/** Values a route needs that its schema cannot say. */
const EXTRA: [RegExp, Record<string, unknown>][] = [[/products\/publish/, { all: undefined }], [/products\/import/, { csv: 'title,category,sku,price\nA,General,AA1,100' }], [/opening\/import/, { csv: 'sku,quantity,unitCost\nAA1,1,1' }], [/finance\/accounts$/, { code: '6999' }], [/pos\/offline\/sales/, { clientRef: '22222222-2222-4222-8222-222222222222' }], [/purchase-orders\/:id$/, { note: 'x' }]];
interface Spot { path: string[]; ref: string }
/** A body the route accepts, built from its own schema, with a list of the places that hold a record number. */
function sample(schema: any, ids: Ids, spots: Spot[], at: string[] = [], name = ''): unknown {
  const s = schema.anyOf?.find((x: any) => x.type !== 'null') ?? schema.oneOf?.[0] ?? schema;
  if (FIELDS[name]) { spots.push({ path: at, ref: FIELDS[name] }); return ids[FIELDS[name]]; }
  if (name in WORDS && at.length && !(name === 'items')) return WORDS[name];
  if (s.const !== undefined) return s.const; if (s.enum) return s.enum[0];
  if (s.type === 'object') { const o: any = {}; for (const [k, v] of Object.entries<any>(s.properties ?? {})) { const x = sample(v, ids, spots, [...at, k], k); if (x !== undefined) o[k] = x; } return o; }
  if (s.type === 'array') return [sample(s.items ?? {}, ids, spots, [...at, '0'], `${name}[]` in FIELDS ? `${name}[]` : '')];
  if (s.type === 'boolean') return true; if (s.type === 'integer' || s.type === 'number') return Math.max(1, s.minimum ?? 1);
  if (/date|At$|On$|through|from$|to$/i.test(name) || s.pattern?.includes('\\d{4}-')) return today;
  return /amount|cash|value|spend|limit|total|above|margin|budget|cost|debit|credit/i.test(name) ? '1' : 'Text value here';
}
const put = (o: any, path: string[], v: unknown) => { const c = structuredClone(o); let x = c; for (const k of path.slice(0, -1)) x = x[k]; x[path.at(-1)!] = v; return c; };
const print = async (tenantId: number) => withPlatform(platformCtx(null, 'Test', 'sweep', null), async (db) => {
  const out: Record<string, string> = {}, skip = new Set(['Users', 'RefreshTokens', 'OutboxMessages', 'IdempotencyKeys', 'SecurityEvents']);
  for (const { name } of await db.q<{ name: string }>(`SELECT t.name FROM sys.tables t JOIN sys.columns c ON c.object_id = t.object_id AND c.name = 'TenantId' ORDER BY t.name`)) if (!skip.has(name)) out[name] = createHash('sha1').update(JSON.stringify(await db.q(`SELECT * FROM dbo.[${name}] WHERE TenantId = ${tenantId} ORDER BY 1, 2`))).digest('hex');
  return out;
});

describe('one business cannot touch another', () => {
  it('through any address, or any record number inside a request', async () => {
    await spread(0); const victim = await business(); await spread(500_000); const thief = await business();
    const missing = Object.entries({ ...Object.fromEntries([...PATHS.map(([, r]) => r), ...Object.values(FIELDS)].map((k) => [k, 1])) }).map(([k]) => k).filter((k) => !victim.ids[k] || !thief.ids[k]); expect(missing).toEqual([]);
    const before = await print(victim.s.tenantId), leaks: string[] = [], crashes: string[] = [], unread: string[] = [], shallow: string[] = []; let tried = 0;
    /** An offline sale that names a stranger's record is kept in the sender's own list of problems, which is a refusal. */
    const judge = (what: string, r: { status: number; code: string | null; body: any }) => { tried++; if (r.status < 400 && r.body?.data?.status !== 'NEEDS_ATTENTION') leaks.push(`${what} → ${r.status}`); else if (r.status >= 500) crashes.push(`${what} → ${r.status} ${r.code}`); return r; };
    for (const r of registry) {
      const auth = r.auth ?? 'user', path = r.full.replace('/api/v1', ''); if (auth === 'public' || auth === 'platform' || auth === 'key' || path === '/legal-entities' && r.method === 'post') continue;
      const ref = PATHS.find(([re]) => re.test(path))?.[1], hasId = /:id/.test(path), url = (own: Ids) => path.replace(':id', String(own[ref!])).replace(/:\w+/g, '1') + (/ledger|report$/.test(path) ? `?entityId=${own.entity}&from=2020-01-01&to=2099-01-01` : ''), h = idem();
      if (hasId && !ref) { if (!/files|integrations|webhook|sync-ex|exchange|refunds|notifications|hooks/.test(path)) unread.push(`${r.method} ${path}`); continue; }
      if (r.method === 'get') { if (!hasId) continue; const own = await victim.s.api.raw('GET', url(victim.ids)); if (own.status >= 400) unread.push(`${path} → ${own.status}`); judge(`GET ${path}`, await thief.s.api.raw('GET', url(victim.ids))); continue; }
      const spots: Spot[] = [], body = r.body ? sample(z.toJSONSchema(r.body as any, { io: 'input', unrepresentable: 'any' }), thief.ids, spots) as any : undefined; Object.assign(body ?? {}, EXTRA.find(([re]) => re.test(path))?.[1]); if (/finance\/journals$/.test(path)) body.lines = [{ ...body.lines[0], debit: '1', credit: undefined }, { ...body.lines[0], debit: undefined, credit: '1' }];
      if (hasId) { const x = judge(`${r.method.toUpperCase()} ${path}`, await thief.s.api.raw(r.method.toUpperCase(), url(victim.ids), body, h)); if (x.status === 400 && Array.isArray(x.body?.error?.details)) shallow.push(`${r.method} ${path}: ${JSON.stringify(x.body?.error?.details ?? x.body?.message).slice(0, 160)}`); }
      for (const spot of spots) { const x = judge(`${r.method.toUpperCase()} ${path} with ${spot.path.join('.')} of the victim`, await thief.s.api.raw(r.method.toUpperCase(), hasId ? url(thief.ids) : path, put(body, spot.path, victim.ids[spot.ref]), idem())); if (x.status === 400 && Array.isArray(x.body?.error?.details)) shallow.push(`${r.method} ${path} ${spot.path.join('.')}: ${JSON.stringify(x.body?.error?.details ?? x.body?.message).slice(0, 160)}`); }
    }
    if (process.env.SWEEP) console.log(JSON.stringify({ tried, leaks, crashes, unread, shallow }, null, 1));
    expect({ leaks, crashes, unread, shallow }).toEqual({ leaks: [], crashes: [], unread: [], shallow: [] }); expect(tried).toBeGreaterThan(150);
    expect(await print(victim.s.tenantId)).toEqual(before);
  }, 120_000);
  it('and staff of one shop cannot reach the records of another shop of the same business', async () => {
    await spread(900_000); const { s, ids } = await business(), other = await s.api.post('/stores', { legalEntityId: s.entityId, code: 'S2', name: 'Second shop', timezone: 'Asia/Dhaka' });
    const manager = await s.staff('Store Manager', other.id), owned = ['till', 'adjustment', 'house', 'count', 'sale', 'return', 'order', 'shift', 'held', 'po', 'grn', 'bill', 'purchaseReturn', 'expense', 'complaint', 'transfer'], open: string[] = []; let tried = 0;
    for (const r of registry) {
      const path = r.full.replace('/api/v1', ''), ref = PATHS.find(([re]) => re.test(path))?.[1]; if ((r.auth ?? 'user') !== 'user' || !/:id/.test(path) || /requestId/.test(path) || !owned.includes(ref!)) continue;
      const body = r.body ? sample(z.toJSONSchema(r.body as any, { io: 'input', unrepresentable: 'any' }), ids, []) as any : undefined, x = await manager.raw(r.method.toUpperCase(), path.replace(':id', String(ids[ref!])), body, idem()); tried++;
      if (![403, 404].includes(x.status)) open.push(`${r.method.toUpperCase()} ${path} → ${x.status} ${x.code ?? ''} ${x.body?.message ?? ''}`);
    }
    if (process.env.SWEEP) console.log(JSON.stringify({ tried, open }, null, 1));
    expect(open).toEqual([]); expect(tried).toBeGreaterThan(35);
  }, 60_000);
});
