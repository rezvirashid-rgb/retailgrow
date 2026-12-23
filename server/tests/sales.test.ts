import { beforeAll, describe, expect, it } from 'vitest';
import { drain, runSchedule } from '../src/jobs/registry';
import '../src/jobs';
import { india } from './india';
import { account, client, healthy, key, login, onHand, platformClient, product, shop, uid, PASSWORD, type Shop } from './kit';

const idem = () => ({ 'idempotency-key': key() });
const open = (s: Shop, openingCash = '1000') => s.api.post('/shifts', { terminalId: s.terminalId, openingCash }).then((r) => r.id as number);
const sell = (s: Shop, items: any[], payments: any[], extra: any = {}, api = s.api) => api.post('/sales/checkout', { terminalId: s.terminalId, items, payments, ...extra }, idem());
/** The ledger agrees with itself and with stock. */
async function trial(s: Shop) {
  await healthy(s);
  const cash = await account(s, 'CASH');
  return { cash, sales: await account(s, 'SALES'), returns: await account(s, 'SALES_RETURNS'), tax: await account(s, 'OUTPUT_TAX'), inventory: await account(s, 'INVENTORY'), cogs: await account(s, 'COGS') };
}

describe('sale and return reconcile in every launch country', () => {
  it('Bangladesh: VAT inside the price, cash rounded to the taka', async () => {
    const s = await shop('BD'), p = await product(s, { price: '99.50', cost: '60', stock: '10' }); await open(s);
    const r = await sell(s, [{ variantId: p.variantId, quantity: 3 }], [{ method: 'CASH', amount: '500' }]);
    expect(r).toMatchObject({ total: '299.0000', change: '201.0000', tax: '38.9300', number: expect.stringMatching(/^M1T1\/\d{4}\/000001$/), paymentStatus: 'PAID' });
    expect(await onHand(s, p.variantId)).toBe(7);
    const sale = await s.api.get(`/sales/${r.id}`), line = sale.lines[0];
    expect(Number(line.taxable) + Number(line.tax)).toBeCloseTo(298.5); expect(Number(sale.roundOff)).toBe(0.5);
    // Return one at a time: the three refunds add up to exactly what was paid.
    const totals: number[] = [];
    for (let i = 0; i < 3; i++) totals.push(Number((await s.api.post(`/sales/${r.id}/returns`, { terminalId: s.terminalId, reason: 'Wrong size', lines: [{ saleLineId: line.id, quantity: 1 }] }, idem())).total));
    expect(totals.reduce((a, b) => a + b)).toBe(299);
    expect((await s.api.get(`/sales/${r.id}`)).status).toBe('RETURNED');
    const t = await trial(s);
    expect(t.cash).toBe(1000); expect(t.tax).toBe(0); expect(t.sales + t.returns).toBeCloseTo(0); expect(t.inventory).toBe(600); expect(t.cogs).toBe(0); expect(await account(s, 'ROUNDING')).toBeCloseTo(0);
    expect((await s.api.raw('POST', `/sales/${r.id}/returns`, { terminalId: s.terminalId, reason: 'Again', lines: [{ saleLineId: line.id, quantity: 1 }] }, idem())).code).toBe('QUANTITY_EXCEEDED');
  });
  it('Nepal: 13% VAT, Bikram Sambat date, amount in words, reprint marked as a copy', async () => {
    const s = await shop('NP'), p = await product(s, { price: '1130', cost: '700', stock: '5' }); await open(s);
    const r = await sell(s, [{ variantId: p.variantId, quantity: 2 }], [{ method: 'ESEWA', amount: '1000', reference: 'TX1' }, { method: 'CASH', amount: '1260' }]);
    expect(r).toMatchObject({ total: '2260.0000', tax: '260.0000' });
    const first = await s.api.post(`/sales/${r.id}/print`), again = await s.api.post(`/sales/${r.id}/print`);
    expect(first.label).toBeNull(); expect(again.label).toBe('Copy of Original'); expect(again.document).toEqual(first.document);
    expect(first.document.localDate).toMatch(/^208\d-\d\d-\d\d$/); expect(first.document.amountInWords).toBe('Two thousand two hundred sixty rupees only'); expect(first.document.layout.title.local).toBe('कर बीजक');
    const l = (await s.api.get(`/sales/${r.id}`)).lines[0];
    const back = await s.api.post(`/sales/${r.id}/returns`, { terminalId: s.terminalId, reason: 'Damaged', lines: [{ saleLineId: l.id, quantity: 2, condition: 'DAMAGED' }] }, idem());
    expect(back.refunds).toEqual([{ method: 'ESEWA', amount: '1000.0000' }, { method: 'CASH', amount: '1260.0000' }]);
    expect([await onHand(s, p.variantId), await onHand(s, p.variantId, 'Damaged')]).toEqual([3, 2]);
    expect(await account(s, 'WALLET')).toBe(0); expect((await trial(s)).tax).toBe(0);
  });
  it('United States: stacked sales tax on top, clothing threshold, exemption certificate', async () => {
    const s = await shop('US'), mug = await product(s, { price: '19.99', cost: '8', stock: '10' }), tee = await product(s, { price: '109.99', cost: '40', stock: '10', taxCode: 'CLOTHING', country: 'US' }); await open(s, '200');
    const items = [{ variantId: mug.variantId, quantity: 3 }, { variantId: tee.variantId, quantity: 1 }];
    const q = await s.api.post('/sales/quote', { items });
    expect(q.taxable).toBe('169.96'); expect(q.tax).toBe('5.32'); // 8.875% of 59.97; the shirt is under 110
    const r = await sell(s, items, [{ method: 'CARD', amount: '175.28' }]); expect(r.total).toBe('175.2800');
    const c = await s.api.post('/customers', { name: 'Charity', taxExempt: true, exemptCertificate: 'EX-1' });
    expect(await s.api.post('/sales/quote', { items, customerId: c.id })).toMatchObject({ tax: '0', total: '169.96', exempt: true });
    const lines = (await s.api.get(`/sales/${r.id}`)).lines;
    const back = await s.api.post(`/sales/${r.id}/returns`, { reason: 'No longer needed', lines: [{ saleLineId: lines[0].id, quantity: 1 }] }, idem());
    expect(Number(back.total)).toBeCloseTo(21.76, 2);
    await s.api.post(`/sales/${r.id}/returns`, { reason: 'Rest', lines: [{ saleLineId: lines[0].id, quantity: 2 }, { saleLineId: lines[1].id, quantity: 1 }] }, idem());
    const t = await trial(s); expect(t.tax).toBe(0); expect(await account(s, 'CARD')).toBe(0); expect(t.cash).toBe(200);
  });
  it('India, added only through the admin API: split tax, price bands, rounding, sale and return', async () => {
    const root = await platformClient(); await root.put('/platform/countries', { pack: india });
    const email = `in-${uid()}@example.test`, t = await root.post('/platform/tenants', { code: `in-${uid()}`, name: 'Mumbai Mart', planCode: 'GROWTH', admin: { name: 'A', email, password: PASSWORD }, entity: { code: 'IN1', name: 'Mumbai Mart', countryCode: 'IN', taxRegNo: '27ABCDE1234F1Z5', taxRegion: 'MH' }, store: { code: 'MU', name: 'Mumbai' } });
    await client(await login(email)).post('/auth/change-password', { current: PASSWORD, password: 'Second-pass-88' });
    const api = client(await login(email, 'Second-pass-88'), { 'x-store-id': String(t.storeId) });
    const s = { ...t, api, warehouseId: (await api.get('/stores'))[0].defaultWarehouseId, terminalId: (await api.get('/terminals'))[0].id } as Shop;
    const cat = (await api.post('/categories', { name: 'Kurta' })).id;
    const p = await api.post('/products', { title: 'Kurta', categoryId: cat, taxCodes: [{ countryCode: 'IN', taxCode: 'APPAREL' }], variants: [{ sku: 'K1', price: '2100' }, { sku: 'K2', price: '5900' }] }), v = (await api.get(`/products/${p.id}`)).variants;
    await api.post('/stock/adjustments', { warehouseId: s.warehouseId, type: 'OPENING', note: 'o', lines: v.map((x: any) => ({ variantId: x.id, quantity: 5, unitCost: '1000' })) });
    await open(s);
    const items = v.map((x: any) => ({ variantId: x.id, quantity: 1 }));
    const r = await sell(s, items, [{ method: 'UPI', amount: '8000' }]);
    expect(r).toMatchObject({ total: '8000.0000', tax: '1000.0000', number: expect.stringMatching(/^MUT1\/\d{4}\/00001$/) }); // 5% of 2000 + 18% of 5000
    const inter = await api.post('/sales/quote', { items: [items[1]], buyer: { region: 'KA' } });
    expect(inter.taxSummary).toEqual([]); // the pack defines no inter-state apparel rule
    const lines = (await api.get(`/sales/${r.id}`)).lines; expect(lines[1].components.map((c: any) => [c.component, c.amount])).toEqual([['CGST', '450'], ['SGST', '450']]);
    const back = await api.post(`/sales/${r.id}/returns`, { reason: 'Size', lines: [{ saleLineId: lines[1].id, quantity: 1 }] }, idem());
    expect(back).toMatchObject({ status: 'COMPLETED', total: '5900.0000' });
  });
});

describe('checkout rules', () => {
  let s: Shop, p: Awaited<ReturnType<typeof product>>;
  beforeAll(async () => { s = await shop('BD'); p = await product(s, { price: '1000', cost: '600', stock: '100' }); await open(s); });
  it('a repeated checkout with the same key sells once', async () => {
    const h = idem(), body = { terminalId: s.terminalId, items: [{ variantId: p.variantId, quantity: 1 }], payments: [{ method: 'CARD', amount: '1000' }] }, before = await onHand(s, p.variantId);
    const [a, b] = await Promise.all([s.api.raw('POST', '/sales/checkout', body, h), s.api.raw('POST', '/sales/checkout', body, h)]);
    expect([a.status, b.status].every((x) => x === 201)).toBe(true); expect(a.data.id).toBe(b.data.id); expect(await onHand(s, p.variantId)).toBe(before - 1);
    expect((await s.api.raw('POST', '/sales/checkout', { ...body, payments: [{ method: 'CASH', amount: '1000' }] }, h)).status).toBe(409);
    expect((await s.api.raw('POST', '/sales/checkout', body)).status).toBe(400);
  });
  it('refuses short, over and unknown payments, and leaves nothing behind', async () => {
    const before = await onHand(s, p.variantId), items = [{ variantId: p.variantId, quantity: 1 }], go = (payments: any[], extra = {}) => s.api.raw('POST', '/sales/checkout', { terminalId: s.terminalId, items, payments, ...extra }, idem()).then((r) => r.code);
    expect(await go([{ method: 'CASH', amount: '999' }])).toBe('PAYMENT_SHORT'); expect(await go([{ method: 'CARD', amount: '1001' }])).toBe('OVERPAID'); expect(await go([{ method: 'STRIPE', amount: '1000' }])).toBe('UNKNOWN_TENDER');
    expect(await go([{ method: 'CARD', amount: '1000' }], { items: [{ variantId: p.variantId, quantity: 5000 }], buyer: { name: 'A', address: 'B' }, payments: [{ method: 'CARD', amount: '5000000' }] })).toBe('INSUFFICIENT_STOCK');
    expect(await onHand(s, p.variantId)).toBe(before);
  });
  it('asks for buyer details above Tk 25,000', async () => {
    const items = [{ variantId: p.variantId, quantity: 26 }], pay = [{ method: 'CARD', amount: '26000' }];
    expect((await s.api.raw('POST', '/sales/checkout', { terminalId: s.terminalId, items, payments: pay }, idem())).code).toBe('BUYER_DETAILS_REQUIRED');
    expect((await sell(s, items, pay, { buyer: { name: 'Karim', address: 'Gulshan', taxRegNo: '000999999-0101' } })).status).toBe('COMPLETED');
  });
  it('needs a supervisor PIN for a cashier discount, and a PIN lock after wrong attempts', async () => {
    const cashier = await s.staff('Cashier'), boss = await s.staff('Store Manager'), me = await boss.get('/auth/me');
    await boss.post('/auth/pin', { pin: '4321', password: PASSWORD });
    const t2 = (await s.api.post('/terminals', { storeId: s.storeId, code: 'T2', name: 'Two' })).id; await cashier.post('/shifts', { terminalId: t2, openingCash: '0' });
    const body = { terminalId: t2, items: [{ variantId: p.variantId, quantity: 1, discount: { type: 'PERCENT', value: '20' } }], payments: [{ method: 'CARD', amount: '800' }] };
    expect((await cashier.post('/sales/quote', { items: body.items })).needsApproval).toHaveLength(1);
    expect((await cashier.raw('POST', '/sales/checkout', body, idem())).code).toBe('APPROVAL_REQUIRED');
    const userId = me.user?.id ?? me.id;
    expect((await cashier.raw('POST', '/sales/checkout', { ...body, approval: { userId, pin: '9999' } }, idem())).code).toBe('APPROVAL_REJECTED');
    const ok = await cashier.post('/sales/checkout', { ...body, approval: { userId, pin: '4321' } }, idem());
    expect((await s.api.get(`/sales/${ok.id}`)).approvedBy).toBe(userId);
    expect((await cashier.raw('GET', '/sales')).status).toBe(403);
  });
  it('sells on credit up to the limit, and returns reduce what is owed', async () => {
    const c = await s.api.post('/customers', { name: 'Credit buyer' }), items = [{ variantId: p.variantId, quantity: 2 }], body = { terminalId: s.terminalId, items, customerId: c.id, payments: [{ method: 'CASH', amount: '500' }], credit: true };
    expect((await s.api.raw('POST', '/sales/checkout', body, idem())).code).toBe('CREDIT_LIMIT');
    await s.api.put(`/customers/${c.id}/credit-limit`, { creditLimit: '2000' });
    const both = await Promise.all([1, 2].map(() => s.api.raw('POST', '/sales/checkout', body, idem())));
    expect(both.map((r) => r.status).sort()).toEqual([201, 422]); // 1500 + 1500 is above the limit, even in parallel
    const sale = both.find((r) => r.status === 201)!.data; expect(sale).toMatchObject({ credit: '1500.0000', paymentStatus: 'PARTIAL' });
    const l = (await s.api.get(`/sales/${sale.id}`)).lines[0];
    expect((await s.api.post(`/sales/${sale.id}/returns`, { terminalId: s.terminalId, reason: 'x', lines: [{ saleLineId: l.id, quantity: 1 }] }, idem())).refunds).toEqual([{ method: 'CREDIT', amount: '1000.0000' }]);
    expect((await s.api.get(`/customers/${c.id}`)).balances[0].balance).toBe('500.0000');
  });
  it('applies the best offer, respects caps, and explains a rejected code', async () => {
    const mk = async (o: any) => { const c = await s.api.post('/coupons', { name: o.code, startsAt: new Date(Date.now() - 1000).toISOString(), ...o }); await s.api.post(`/coupons/${c.id}/actions`, { action: 'submit' }); await s.api.post(`/coupons/${c.id}/actions`, { action: 'approve' }); return c.id; };
    await mk({ code: 'ONCE', type: 'FIXED', value: '300', currencyCode: 'BDT', usageCap: 1 }); await mk({ code: 'TEN', type: 'PERCENT', value: '10', maxDiscount: '50', currencyCode: 'BDT' });
    const items = [{ variantId: p.variantId, quantity: 1 }];
    expect(await s.api.post('/sales/quote', { items, coupons: ['ONCE', 'TEN'] })).toMatchObject({ total: '700', offers: [{ code: 'ONCE' }] });
    const two = await Promise.all([1, 2].map(() => s.api.raw('POST', '/sales/checkout', { terminalId: s.terminalId, items, coupons: ['once'], payments: [{ method: 'CARD', amount: '700' }] }, idem())));
    expect(two.map((r) => r.code).sort()).toEqual(['COUPON_REJECTED', null]);
    expect((await s.api.raw('POST', '/sales/quote', { items, coupons: ['NOPE'] })).body.message).toMatch(/NOPE does not exist/);
  });
  it('holds and resumes a cart', async () => {
    const h = await s.api.post('/held-carts', { label: 'Blue shirt', cart: { items: [{ variantId: p.variantId, quantity: 1 }] } });
    expect((await s.api.get('/held-carts'))[0].cart.items).toHaveLength(1); await s.api.del(`/held-carts/${h.id}`); expect((await s.api.raw('DELETE', `/held-carts/${h.id}`)).status).toBe(404);
  });
  it('keeps the books exact after everything above', async () => { await trial(s); });
});

describe('shifts', () => {
  it('counts blind, reports the variance and posts it', async () => {
    const s = await shop('BD'), p = await product(s, { price: '100', stock: '10' }); expect((await s.api.raw('POST', '/sales/checkout', { terminalId: s.terminalId, items: [{ variantId: p.variantId, quantity: 1 }], payments: [{ method: 'CASH', amount: '100' }] }, idem())).code).toBe('SHIFT_REQUIRED');
    const id = await open(s, '500'); await sell(s, [{ variantId: p.variantId, quantity: 3 }], [{ method: 'CASH', amount: '200' }, { method: 'BKASH', amount: '100' }]);
    await s.api.post(`/shifts/${id}/cash`, { type: 'PAY_OUT', amount: '50', reason: 'Tea' }); await s.api.post(`/shifts/${id}/cash`, { type: 'BANK_DROP', amount: '400', reason: 'Safe' });
    expect((await s.api.raw('POST', `/shifts/${id}/cash`, { type: 'BANK_DROP', amount: '400', reason: 'Safe' })).code).toBe('NOT_ENOUGH_CASH');
    expect((await s.api.raw('POST', `/shifts/${id}/close`, { countedCash: '50' })).code).toBe('NOTE_REQUIRED');
    expect(await s.api.post(`/shifts/${id}/close`, { countedCash: '245' })).toEqual({ expectedCash: '250.0000', countedCash: '245.0000', variance: '-5.0000' });
    expect(await account(s, 'CASH')).toBe(245); expect(await account(s, 'CASH_OVER_SHORT')).toBe(5);
    expect((await s.api.get(`/shifts/${id}`)).report.payments.map((x: any) => [x.tenderCode, x.amount])).toEqual([['CASH', '200.0000'], ['BKASH', '100.0000']]);
    await open(s, '245'); expect(await account(s, 'CASH')).toBe(245);
  });
});

describe('returns that need approval', () => {
  it('waits for a manager, moves nothing until then, and cannot be refunded twice', async () => {
    const s = await shop('BD'), p = await product(s, { price: '6000', cost: '3000', stock: '5' }); await open(s);
    const cashier = await s.staff('Cashier'), r = await sell(s, [{ variantId: p.variantId, quantity: 1 }], [{ method: 'CARD', amount: '6000' }]), l = (await s.api.get(`/sales/${r.id}`)).lines[0];
    const ask = await cashier.post(`/sales/${r.id}/returns`, { reason: 'Changed mind', lines: [{ saleLineId: l.id, quantity: 1 }] }, idem());
    expect(ask).toMatchObject({ status: 'PENDING' }); expect(await onHand(s, p.variantId)).toBe(4);
    const two = await Promise.all([1, 2].map(() => s.api.raw('POST', `/returns/${ask.id}/decision`, { approve: true })));
    expect(two.filter((x) => x.status === 200)).toHaveLength(1); expect(await onHand(s, p.variantId)).toBe(5); await trial(s);
    expect((await s.api.get(`/returns/${ask.id}`)).document).toMatchObject({ kind: 'CREDIT_NOTE', originalNumber: r.number });
  });
  it('spots an expired window and a changed refund method', async () => {
    const s = await shop('BD'), p = await product(s, { price: '100', stock: '5' }); await open(s);
    const r = await sell(s, [{ variantId: p.variantId, quantity: 1 }], [{ method: 'BKASH', amount: '100' }]), l = (await s.api.get(`/sales/${r.id}`)).lines[0];
    await s.db((db) => db.exec(`UPDATE dbo.SaleLines SET ReturnUntil = '2020-01-01' WHERE TenantId = @tid AND Id = @id`, { id: l.id }));
    const cashier = await s.staff('Cashier'), q = await cashier.post(`/sales/${r.id}/returns/preview`, { lines: [{ saleLineId: l.id, quantity: 1 }], refunds: [{ method: 'CASH', amount: '100' }] });
    expect(q.needsApproval).toHaveLength(2);
  });
});

describe('orders', () => {
  it('reserves, takes a deposit, and invoices on pickup', async () => {
    const s = await shop('BD'), p = await product(s, { price: '1000', cost: '600', stock: '5' }), c = await s.api.post('/customers', { name: 'Mina', phone: '01711111111' }); await open(s);
    const o = await s.api.post('/orders', { customerId: c.id, items: [{ variantId: p.variantId, quantity: 4 }], payments: [{ method: 'BKASH', amount: '1000' }] }, idem());
    expect([await onHand(s, p.variantId), await onHand(s, p.variantId, 'Reserved'), await account(s, 'DEPOSITS')]).toEqual([5, 4, -1000]);
    expect((await s.api.raw('POST', '/sales/checkout', { terminalId: s.terminalId, items: [{ variantId: p.variantId, quantity: 2 }], payments: [{ method: 'CARD', amount: '2000' }] }, idem())).code).toBe('INSUFFICIENT_STOCK');
    await s.api.post(`/orders/${o.id}/actions`, { action: 'pack' });
    expect((await s.api.raw('POST', `/orders/${o.id}/actions`, { action: 'complete' })).code).toBe('PAYMENT_SHORT');
    const done = await s.api.post(`/orders/${o.id}/actions`, { action: 'complete', terminalId: s.terminalId, payments: [{ method: 'CASH', amount: '3000' }] });
    expect(done).toMatchObject({ status: 'COMPLETED', sale: { total: '4000.0000', credit: '0.0000' } });
    expect([await onHand(s, p.variantId), await onHand(s, p.variantId, 'Reserved'), await account(s, 'DEPOSITS')]).toEqual([1, 0, 0]); await trial(s);
    expect((await s.api.get(`/orders/${o.id}`)).history.map((h: any) => h.toStatus)).toEqual(['CONFIRMED', 'PACKED', 'COMPLETED']);
  });
  it('ships with cash on delivery, collects, and refunds it later', async () => {
    const s = await shop('US'), p = await product(s, { price: '50', cost: '20', stock: '5' }), c = await s.api.post('/customers', { name: 'Texan' }); await open(s);
    const o = await s.api.post('/orders', { customerId: c.id, fulfilment: 'DELIVERY', address: 'Houston', jurisdictions: ['TX', 'TX-HOUSTON', 'TX-HOU-MTA'], items: [{ variantId: p.variantId, quantity: 2 }] }, idem());
    expect(o.total).toBe('108.2500');
    const ship = await s.api.post(`/orders/${o.id}/actions`, { action: 'ship', courier: 'UPS', trackingNo: '1Z' }); expect(ship.sale.credit).toBe('108.2500'); expect(await account(s, 'AR')).toBe(108.25);
    expect((await s.api.raw('POST', `/orders/${o.id}/actions`, { action: 'complete' })).code).toBe('PAYMENT_SHORT');
    await s.api.post(`/orders/${o.id}/actions`, { action: 'complete', terminalId: s.terminalId, payments: [{ method: 'CASH', amount: '110' }] }); expect(await account(s, 'AR')).toBe(0);
    const l = (await s.api.get(`/sales/${ship.sale.id}`)).lines[0];
    expect((await s.api.post(`/sales/${ship.sale.id}/returns`, { terminalId: s.terminalId, reason: 'x', lines: [{ saleLineId: l.id, quantity: 2 }] }, idem())).refunds).toEqual([{ method: 'CASH', amount: '108.2500' }]); await trial(s);
  });
  it('cancels with a refund, and frees unpaid holds that expire', async () => {
    const s = await shop('BD'), p = await product(s, { price: '100', stock: '5' }), c = await s.api.post('/customers', { name: 'M' }), make = (payments?: any) => s.api.post('/orders', { customerId: c.id, items: [{ variantId: p.variantId, quantity: 2 }], payments }, idem());
    const paid = await make([{ method: 'CARD', amount: '200' }]), unpaid = await make();
    await s.db((db) => db.exec(`UPDATE dbo.Orders SET HoldUntil = '2020-01-01' WHERE TenantId = @tid`)); await runSchedule('orders.expire', s.tenantId);
    expect((await s.api.get(`/orders/${unpaid.id}`)).status).toBe('CANCELLED'); expect((await s.api.get(`/orders/${paid.id}`)).status).toBe('CONFIRMED');
    await s.api.post(`/orders/${paid.id}/actions`, { action: 'cancel', note: 'No longer wanted' });
    expect([await onHand(s, p.variantId, 'Reserved'), await account(s, 'CARD'), await account(s, 'DEPOSITS')]).toEqual([0, 0, 0]); await trial(s);
  });
});

describe('concurrency', () => {
  it('50 parallel checkouts on 10 units sell exactly 10', async () => {
    const s = await shop('BD'), a = await product(s, { price: '100', cost: '40', stock: '10' }), b = await product(s, { price: '100', cost: '40', stock: '100' }); await open(s);
    const rs = await Promise.all(Array.from({ length: 50 }, (_, i) => { const items = [{ variantId: a.variantId, quantity: 1 }, { variantId: b.variantId, quantity: 1 }]; return s.api.raw('POST', '/sales/checkout', { terminalId: s.terminalId, items: i % 2 ? items : items.reverse(), payments: [{ method: 'CARD', amount: '200' }] }, idem()); }));
    const ok = rs.filter((r) => r.status === 201); expect(ok).toHaveLength(10); expect(rs.filter((r) => r.code === 'INSUFFICIENT_STOCK')).toHaveLength(40);
    expect(ok.map((r) => Number(r.data.number.slice(-6))).sort((x, y) => x - y)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]); // no gaps
    expect([await onHand(s, a.variantId), await onHand(s, b.variantId)]).toEqual([0, 90]); await trial(s);
    await drain(s.tenantId);
  });
});
