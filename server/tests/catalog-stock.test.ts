import { describe, expect, it } from 'vitest';
import { india } from './india';
import { account, client, healthy, login, onHand, platformClient, product, shop, uid, PASSWORD } from './kit';

describe('catalogue and prices', () => {
  it('creates variants, finds them by barcode, and keeps price history', async () => {
    const s = await shop('BD'), shirt = await product(s, { variants: ['S', 'M', 'L'].map((v) => ({ sku: `TEE-${v}-${uid()}`, optionValues: ['Black', v], price: '890' })) });
    const hit = await s.api.get(`/pos/products?search=${shirt.variants[1].sku}`);
    expect(hit).toMatchObject({ exact: true, items: [{ variantId: shirt.variants[1].id, name: 'Black / M', price: '890.0000', taxCode: 'STANDARD' }] });
    const list = (await s.api.get('/price-lists'))[0].id;
    await s.api.post('/prices', { priceListId: list, prices: [{ variantId: shirt.variantId, price: '700' }], effectiveFrom: new Date().toISOString(), effectiveTo: new Date(Date.now() + 3600e3).toISOString() });
    await s.api.post('/prices', { priceListId: list, prices: [{ variantId: shirt.variantId, price: '999' }], effectiveFrom: new Date(Date.now() + 86400e3).toISOString() });
    expect((await s.api.get(`/pos/products?search=${shirt.sku}`)).items[0].price).toBe('700.0000');
    expect(await s.api.get(`/variants/${shirt.variantId}/prices`)).toHaveLength(3);
  });
  it('refuses prices below the category margin unless the user confirms', async () => {
    const s = await shop('BD'), p = await product(s, { price: '1150', cost: '700', stock: '5' });
    const cat = (await s.api.post('/categories', { name: 'Shoes', minMarginPct: '20' })).id;
    const list = (await s.api.get('/price-lists'))[0].id, set = (price: string, allowLowMargin?: boolean) => s.api.raw('POST', '/prices', { priceListId: list, prices: [{ variantId: p.variantId, price }], allowLowMargin });
    expect((await set('850')).status).toBe(200); // 739.13 net, no rule on this category yet
    await s.api.patch(`/products/${p.productId}`, { categoryId: cat });
    expect((await set('850')).code).toBe('LOW_MARGIN'); expect((await set('850', true)).status).toBe(200);
    expect((await set('700')).code).toBe('LOW_MARGIN'); // below cost
  });
  it('editing one field leaves the others alone', async () => {
    const s = await shop('BD'), p = await product(s, {});
    await s.api.patch(`/products/${p.productId}`, { description: 'Soft', hsCode: '6109' }); await s.api.patch(`/products/${p.productId}`, { title: 'New name' });
    expect(await s.api.get(`/products/${p.productId}`)).toMatchObject({ title: 'New name', description: 'Soft', hsCode: '6109', unit: 'pcs', trackStock: true });
    await s.api.patch(`/stores/${s.storeId}`, { name: 'Only the name' });
    expect((await s.api.get('/stores'))[0]).toMatchObject({ address: '1 Main Road', timezone: 'Asia/Dhaka' });
  });
  it('moves category branches without loops, and hides cost from cashiers', async () => {
    const s = await shop('BD'), a = (await s.api.post('/categories', { name: 'A' })).id, b = (await s.api.post('/categories', { name: 'B', parentId: a })).id, c = (await s.api.post('/categories', { name: 'C', parentId: b })).id;
    expect((await s.api.raw('PATCH', `/categories/${a}`, { parentId: c })).code).toBe('CATEGORY_LOOP');
    await s.api.patch(`/categories/${b}`, { parentId: null });
    expect((await s.api.get('/categories')).find((x: any) => x.id === c).path).toBe(`/${b}/${c}/`);
    const p = await product(s, { stock: '3' }), cashier = await s.staff('Cashier');
    expect((await cashier.get(`/pos/products?search=${p.sku}`)).items[0]).not.toHaveProperty('avgCost');
    expect((await s.api.get(`/pos/products?search=${p.sku}`)).items[0].avgCost).toBe('50.0000');
    expect((await cashier.raw('POST', '/products', {})).status).toBe(403);
  });
  it('imports products and opening stock from CSV after a dry run', async () => {
    const s = await shop('US');
    const csv = 'title,category,brand,sku,option1,option2,price,taxCode\nTee,Apparel,Acme,T-1,Black,M,20,CLOTHING\nTee,Apparel,Acme,T-2,Black,L,20,CLOTHING\n"Mug, large",Home,,MUG,,,12.5,\n';
    const bad = await s.api.post('/products/import', { csv: csv + 'X,Y,,T-1,,,abc,\n', legalEntityId: s.entityId });
    expect(bad).toMatchObject({ valid: false, imported: 0 });
    expect(await s.api.post('/products/import', { csv, legalEntityId: s.entityId, dryRun: false })).toMatchObject({ valid: true, imported: 2 });
    const stock = await s.api.post('/stock/opening/import', { warehouseId: s.warehouseId, csv: 'sku,quantity,unitCost\nT-1,10,8\nT-2,5,8\nMUG,4,3.25', dryRun: false });
    expect(stock).toMatchObject({ valid: true, status: 'COMPLETED' });
    expect(await account(s, 'INVENTORY')).toBe(133); expect(await account(s, 'OPENING')).toBe(-133); await healthy(s);
  });
  it('approves coupons by a second person', async () => {
    const s = await shop('BD'), manager = await s.staff('Store Manager');
    const c = await manager.post('/coupons', { code: 'eid10', name: 'Eid', type: 'PERCENT', value: '10', startsAt: new Date().toISOString() });
    await manager.post(`/coupons/${c.id}/actions`, { action: 'submit' });
    expect((await manager.raw('POST', `/coupons/${c.id}/actions`, { action: 'approve' })).code).toBe('NEEDS_APPROVER');
    await s.api.post(`/coupons/${c.id}/actions`, { action: 'approve' });
    expect((await s.api.get('/coupons'))[0]).toMatchObject({ code: 'EID10', status: 'APPROVED' });
  });
});

describe('customers', () => {
  it('matches the same phone in any format, and records consent history', async () => {
    const s = await shop('BD'), a = await s.api.post('/customers', { name: 'Rahim', phone: '01711-000001', consents: [{ channel: 'SMS', granted: true }] });
    const dup = await s.api.raw('POST', '/customers', { name: 'Rahim again', phone: '+880 1711 000001' });
    expect(dup.code).toBe('DUPLICATE_CUSTOMER'); expect(dup.body.error.details.matches[0].id).toBe(a.id);
    const noStore = await s.api.raw('POST', '/customers', { name: 'Rahim, no store picked', phone: '00880 1711-000001' }, { 'x-store-id': '' });
    expect(noStore.code).toBe('DUPLICATE_CUSTOMER');
    expect((await s.api.raw('POST', '/customers', { name: 'Twin', phone: '01711000001', confirmDuplicate: true })).status).toBe(201);
    await s.api.patch(`/customers/${a.id}`, { consents: [{ channel: 'SMS', granted: false }] });
    expect((await s.api.get(`/customers/${a.id}/consents`)).map((h: any) => h.granted)).toEqual([false, true]);
    expect(await s.api.get('/customers/lookup?q=1711000')).toHaveLength(2);
    expect((await s.api.get(`/customers/${a.id}`)).phone).toBe('01711-000001');
  });
  it('imports customers and skips the ones already there', async () => {
    const s = await shop('NP'); await s.api.post('/customers', { name: 'Sita', phone: '9841000001' });
    expect(await s.api.post('/customers/import', { csv: 'name,phone,email\nSita,+9779841000001,\nGita,9841000002,g@example.test\n,1,\n', dryRun: false })).toMatchObject({ imported: 1, skipped: 1, errors: [{ row: 4 }] });
  });
});

describe('stock ledger', () => {
  it('values receipts at moving average and keeps damage in stock until it is scrapped', async () => {
    const s = await shop('BD'), p = await product(s, { stock: '10', cost: '100' }), line = (quantity: string, unitCost?: string) => ({ warehouseId: s.warehouseId, note: 'test', lines: [{ variantId: p.variantId, quantity, unitCost }] });
    await s.api.post('/stock/adjustments', { type: 'ADJUSTMENT', ...line('5', '133') });
    expect(await account(s, 'INVENTORY')).toBe(1665);
    await s.api.post('/stock/adjustments', { type: 'DAMAGE', ...line('2') });
    expect([await onHand(s, p.variantId), await onHand(s, p.variantId, 'Damaged'), await account(s, 'INVENTORY')]).toEqual([13, 2, 1665]);
    await s.api.post('/stock/adjustments', { type: 'SCRAP', ...line('2') });
    expect(await account(s, 'INVENTORY')).toBe(1443); await healthy(s);
    expect((await s.api.raw('POST', '/stock/adjustments', { type: 'ADJUSTMENT', ...line('-14') })).code).toBe('INSUFFICIENT_STOCK');
    await healthy(s);
  });
  it('sends large adjustments to someone else for approval', async () => {
    const s = await shop('BD'), p = await product(s, { stock: '100', cost: '500' }), m = await s.staff('Store Manager');
    const a = await s.api.post('/stock/adjustments', { warehouseId: s.warehouseId, type: 'ADJUSTMENT', note: 'Lost', lines: [{ variantId: p.variantId, quantity: '-50' }] });
    expect(a.status).toBe('PENDING'); expect(await onHand(s, p.variantId)).toBe(100);
    expect((await s.api.raw('POST', `/stock/adjustments/${a.id}/decision`, { approve: true })).code).toBe('SELF_APPROVAL');
    await m.post(`/stock/adjustments/${a.id}/decision`, { approve: true });
    expect(await onHand(s, p.variantId)).toBe(50); await healthy(s);
    expect((await m.raw('POST', `/stock/adjustments/${a.id}/decision`, { approve: true })).code).toBe('INVALID_STATUS');
  });
  it('stays exact with awkward costs and parallel receipts', async () => {
    const s = await shop('US'), p = await product(s, {});
    await Promise.all(Array.from({ length: 12 }, (_, i) => s.api.post('/stock/adjustments', { warehouseId: s.warehouseId, type: 'OPENING', note: 'x', lines: [{ variantId: p.variantId, quantity: String(3 + i), unitCost: `${7 + i}.33${i}` }] })));
    expect(await onHand(s, p.variantId)).toBe(102); await healthy(s);
  });
});

describe('countries', () => {
  it('adds India through the admin API and opens a business there', async () => {
    const root = await platformClient();
    expect((await root.raw('PUT', '/platform/countries', { pack: { ...india, taxCodes: [] } })).status).toBe(400);
    await root.put('/platform/countries', { pack: india });
    const email = `in-${uid()}@example.test`;
    const t = await root.post('/platform/tenants', { code: `in-${uid()}`, name: 'Mumbai Mart', planCode: 'GROWTH', admin: { name: 'A', email, password: PASSWORD }, entity: { code: 'IN1', name: 'Mumbai Mart', countryCode: 'IN', taxRegNo: '27ABCDE1234F1Z5' }, store: { code: 'MU', name: 'Mumbai' } });
    await client(await login(email)).post('/auth/change-password', { current: PASSWORD, password: 'Second-pass-88' });
    const api = client(await login(email, 'Second-pass-88'), { 'x-store-id': String(t.storeId) });
    expect((await api.get('/stores'))[0]).toMatchObject({ currencyCode: 'INR', timezone: 'Asia/Kolkata' });
    expect((await api.get('/tax/codes')).map((c: any) => c.code).sort()).toEqual(['APPAREL', 'EXEMPT', 'GST18']);
  });
  it('brings a new rate to a company that takes over the new rules, and keeps the old one for earlier days', async () => {
    const root = await platformClient(), pack = { ...india, code: 'ZR', name: 'Testland' }; await root.put('/platform/countries', { pack });
    const s = await shop('BD'), id = (await s.api.post('/legal-entities', { code: 'ZR1', name: 'Test Co', countryCode: 'ZR' })).id, rates = async () => (await s.api.get('/tax/rates?country=ZR')).filter((r: any) => r.taxCode === 'GST18' && r.component === 'IGST').map((r: any) => [Number(r.rate), String(r.effectiveFrom).slice(0, 10), r.effectiveTo && String(r.effectiveTo).slice(0, 10)]);
    await root.put('/platform/countries', { pack: { ...pack, taxRules: [...pack.taxRules, { taxCode: 'GST18', component: 'IGST', label: 'IGST', rate: '20', scope: 'INTER', effectiveFrom: '2027-04-01' }] } });
    const e = (await s.api.get('/legal-entities')).find((x: any) => x.id === id); expect(e.latestVersion).toBe(e.packVersion + 1); expect(await rates()).toHaveLength(1);
    await s.api.patch(`/legal-entities/${id}`, { adoptLatestPack: true }); expect(await rates()).toEqual([[18, '2000-01-01', '2027-03-31'], [20, '2027-04-01', null]]);
    await s.api.patch(`/legal-entities/${id}`, { adoptLatestPack: true }); expect(await rates()).toHaveLength(2);
    expect((await root.raw('PUT', '/platform/countries', { pack: { ...pack, taxId: { ...pack.taxId, example: 'nope' } } })).status).toBe(400);
    await root.post('/platform/countries/ZR/status', { status: 'INACTIVE' });
  });
  it('lets one business trade in several countries with separate books', async () => {
    const s = await shop('BD'), us = (await s.api.post('/legal-entities', { code: 'USA', name: 'US Inc', countryCode: 'US' })).id;
    expect((await s.api.raw('POST', '/legal-entities', { code: 'NPL', name: 'NP', countryCode: 'NP', taxRegNo: 'bad' })).code).toBe('INVALID_TAX_ID');
    await s.api.post('/stores', { legalEntityId: us, code: 'NY', name: 'New York', timezone: 'America/New_York', jurisdictions: ['NY', 'NY-NYC'] });
    expect((await s.api.get('/price-lists')).map((l: any) => l.currencyCode).sort()).toEqual(['BDT', 'USD']);
    await s.api.post('/tax/rates', { countryCode: 'BD', taxCode: 'STANDARD', component: 'VAT', label: 'VAT', rate: '16', effectiveFrom: '2027-07-01' });
    const vat = (await s.api.get('/tax/rates?country=BD')).filter((r: any) => r.component === 'VAT');
    expect(vat.map((r: any) => [Number(r.rate), r.effectiveTo])).toEqual([[15, '2027-06-30'], [16, null]]);
  });
});
