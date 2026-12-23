import { describe, expect, it } from 'vitest';
import '../src/jobs';
import { drain, runMessage, runSchedule } from '../src/jobs/registry';
import { rebuild } from '../src/modules/reports/reports.service';
import { rebuildNext } from '../src/modules/reports/reports.repo';
import { account, key, product, shop, type Shop, uid } from './kit';

const idem = () => ({ 'idempotency-key': key() });
const today = () => new Date().toISOString().slice(0, 10), shift = (n: number) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
const range = `from=${shift(-3)}&to=${shift(1)}`;
async function ready(country = 'BD') { const s = await shop(country); await s.api.post('/shifts', { terminalId: s.terminalId, openingCash: '100' }); return s; }
async function sell(s: Shop, items: { variantId: number; quantity: string }[], customerId?: number, api = s.api) {
  const quote = await api.post('/sales/quote', { items, customerId });
  return api.post('/sales/checkout', { items, customerId, terminalId: s.terminalId, payments: [{ method: 'CASH', amount: quote.cashTotal }] }, idem());
}
const person = (s: Shop, name = 'Ayesha') => s.api.post('/customers', { name: `${name} ${uid()}`, phone: `017${Math.floor(1e7 + Math.random() * 8e7)}` });
const settle = async (s: Shop) => { await drain(s.tenantId); await rebuild(s.ctx); };
const refund = async (s: Shop, sale: any, qty: string) => { const d = await s.api.get(`/sales/${sale.id}`); return s.api.post(`/sales/${sale.id}/returns`, { lines: [{ saleLineId: d.lines[0].id, quantity: qty, condition: 'RESTOCK' }], reason: 'Changed mind', terminalId: s.terminalId }, idem()); };

describe.each(['BD', 'NP', 'US'])('reporting in %s', (country) => {
  it('aggregates equal the documents and the books', async () => {
    const s = await ready(country), a = await product(s, { price: '199.99', cost: '80', stock: '20' }), b = await product(s, { price: '49.5', cost: '20', stock: '20' }), c = await person(s);
    const x = await sell(s, [{ variantId: a.variantId, quantity: '3' }, { variantId: b.variantId, quantity: '2' }], c.id); await sell(s, [{ variantId: b.variantId, quantity: '1' }]); await refund(s, x, '1'); await settle(s);
    expect(await s.api.get('/reports/check')).toEqual({ ok: true, drift: [] });
    const [t] = await s.api.get(`/reports/sales-summary?${range}&groupBy=total`);
    expect(t).toMatchObject({ orders: 2, returnCount: 1 }); expect(Number(t.net)).toBeCloseTo(-(await account(s, 'SALES') + await account(s, 'SALES_RETURNS') + await account(s, 'DISCOUNTS')), 2); expect(Number(t.tax)).toBeCloseTo(-(await account(s, 'OUTPUT_TAX')), 2); expect(Number(t.cost)).toBeCloseTo(await account(s, 'COGS'), 2);
    for (const g of ['day', 'month', 'weekday', 'hour', 'store', 'cashier', 'channel']) { const rows = await s.api.get(`/reports/sales-summary?${range}&groupBy=${g}`); expect(rows.reduce((n: number, r: any) => n + Number(r.total), 0), g).toBeCloseTo(Number(t.total), 2); }
    for (const g of ['product', 'category', 'brand']) { const rows = await s.api.get(`/reports/sales-summary?${range}&groupBy=${g}`); expect(rows.reduce((n: number, r: any) => n + Number(r.net), 0), g).toBeCloseTo(Number(t.net), 2); }
    // Repeating every event and rebuilding again changes nothing.
    await runMessage({ tenantId: s.tenantId, id: 1, topic: 'sale.completed', payload: { saleId: x.id, customerId: c.id } }); await rebuild(s.ctx);
    expect((await s.api.get(`/reports/sales-summary?${range}&groupBy=total`))[0]).toEqual(t); expect((await s.api.get('/reports/check')).ok).toBe(true);
    const d = await s.api.get(`/dashboard?${range}`); expect(d.sales.totals[0].total).toBe(t.total); expect(d.sales.topProducts[0].refId).toBe(a.productId); expect(d.sales.recent).toHaveLength(2);
    expect(Number(d.stock[0].value)).toBeCloseTo(await account(s, 'INVENTORY'), 2);
    const age = await s.api.get('/reports/stock-ageing'); expect(age.reduce((n: number, r: any) => n + Number(r.value), 0)).toBeCloseTo(await account(s, 'INVENTORY'), 2); expect(age.every((r: any) => r.d30 === r.units)).toBe(true);
  });
});

describe('analytics', () => {
  it('a sale that lands during a rebuild is not lost', async () => {
    const s = await ready(), a = await product(s, { stock: '10' }); await sell(s, [{ variantId: a.variantId, quantity: '1' }]); await drain(s.tenantId);
    await s.db(async (db) => { await rebuildNext(db); await sell(s, [{ variantId: a.variantId, quantity: '1' }]); });
    expect((await s.api.get('/reports/check')).ok).toBe(false); await settle(s); expect((await s.api.get('/reports/check')).ok).toBe(true);
    await s.db((db) => db.exec(`DELETE dbo.DailySales WHERE TenantId = @tid`)); await runSchedule('analytics.verify', s.tenantId); await settle(s); expect((await s.api.get('/reports/check')).ok).toBe(true);
  });
  it('keeps currencies apart and combines them only with entered rates', async () => {
    const s = await ready('BD'), a = await product(s, { price: '1200', stock: '10' }); await sell(s, [{ variantId: a.variantId, quantity: '1' }]);
    await s.db((db) => db.exec(`INSERT dbo.DailySales (TenantId, StoreId, BusinessDate, CashierId, Channel, LocalHour, CurrencyCode, Orders, Units, Gross, Discount, Net, Tax, Total, Cost, Returns, ReturnNet, ReturnTax, ReturnTotal, ReturnCost) VALUES (@tid, @s, @d, NULL, 'POS', 9, 'USD', 1, 1, 10, 0, 10, 0, 10, 4, 0, 0, 0, 0, 0)`, { s: s.storeId, d: shift(-2) })); await settle(s);
    let d = await s.api.get(`/dashboard?${range}`); expect(d.sales.totals.map((x: any) => [x.currencyCode, Number(x.total)])).toEqual([['BDT', 1200], ['USD', 10]]); expect(d.sales.combined).toBeNull();
    const cur = await s.api.get('/settings'); await s.api.put('/settings', { name: cur.name, settings: { ...cur.settings, reportingCurrency: 'USD' } });
    d = await s.api.get(`/dashboard?${range}`); expect(d.sales.combined).toEqual({ currency: 'USD', missing: ['BDT'] });
    await s.api.post('/exchange-rates', { fromCurrency: 'USD', toCurrency: 'BDT', effectiveFrom: shift(-30), rate: '120' }); d = await s.api.get(`/dashboard?${range}`); expect(d.sales.combined).toMatchObject({ currency: 'USD', total: '20.00' });
  });
  it('shows each person only what their role covers', async () => {
    const s = await ready(), a = await product(s, { stock: '10' }); await sell(s, [{ variantId: a.variantId, quantity: '1' }]); await settle(s);
    const op = await s.staff('Inventory Operator'), d = await op.get(`/dashboard?${range}`); expect(d.sales).toBeNull(); expect(d.stock[0].value).toBeUndefined(); expect(d.waiting.returns).toBeUndefined();
    expect((await op.raw('GET', `/reports/sales-summary?${range}`)).status).toBe(403); expect((await s.api.raw('GET', `/reports/sales-summary?from=${today()}&to=${shift(-1)}`)).status).toBe(400);
    const other = await s.api.post('/stores', { code: 'M2', name: 'Second', legalEntityId: s.entityId, timezone: 'Asia/Dhaka' }), mgr = await s.staff('Store Manager', other.id);
    expect((await mgr.get(`/dashboard?${range}`)).sales.totals).toEqual([]); expect(await mgr.get('/reports/stock-ageing')).toEqual([]); expect((await mgr.get(`/reports/customers?${range}`)).segments).toBeNull();
    const csv = await s.api.raw('GET', `/reports/sales-summary?${range}&groupBy=product&format=csv`); expect(csv.headers.get('content-type')).toContain('text/csv');
  });
  it('finds dead stock, stock-outs and old stock', async () => {
    const s = await ready(), dead = await product(s, { stock: '5', cost: '10' }), hot = await product(s, { stock: '2' }); await sell(s, [{ variantId: hot.variantId, quantity: '2' }]); await settle(s);
    expect((await s.api.get('/reports/stock-health?view=out')).map((r: any) => r.variantId)).toEqual([hot.variantId]); expect(await s.api.get('/reports/stock-health?view=dead')).toEqual([]);
    const all = await s.api.get('/reports/stock-health'); expect(all).toHaveLength(2); expect(all.find((r: any) => r.variantId === dead.variantId).daysOfCover).toBeNull();
    await runSchedule('stock.low', s.tenantId); await runSchedule('stock.low', s.tenantId); expect((await s.api.get('/notifications')).filter((n: any) => n.type === 'STOCK')).toHaveLength(1);
  });
});

describe('customer relationships', () => {
  it('segments follow the rules, and refreshing them keeps joining dates', async () => {
    const s = await ready(), a = await product(s, { price: '1000', stock: '50' }), b = await product(s, { price: '10', stock: '50' }), [big, small, never] = [await person(s, 'Big'), await person(s, 'Small'), await person(s, 'Never')];
    await sell(s, [{ variantId: a.variantId, quantity: '3' }], big.id); await sell(s, [{ variantId: a.variantId, quantity: '1' }], big.id); await sell(s, [{ variantId: b.variantId, quantity: '1' }], small.id); await settle(s); await runSchedule('analytics.customers', s.tenantId);
    const count = async (rules: any[], match = 'ALL') => (await s.api.post('/customer-groups/preview', { match, rules })).sample.map((x: any) => x.id).sort((x: number, y: number) => x - y);
    expect(await count([{ field: 'spent', op: 'gte', value: 3000, currency: 'BDT' }])).toEqual([big.id]); expect(await count([{ field: 'orders', op: 'eq', value: 0 }])).toEqual([never.id]); expect(await count([{ field: 'boughtProduct', op: 'isNot', value: a.productId }])).toEqual([small.id, never.id]);
    expect(await count([{ field: 'daysSincePurchase', op: 'gte', value: 1 }])).toEqual([]); expect(await count([{ field: 'orders', op: 'gte', value: 2 }, { field: 'spent', op: 'lte', value: 20, currency: 'BDT' }], 'ANY')).toEqual([big.id, small.id, never.id]);
    expect(await count([{ field: 'spent', op: 'gte', value: 1, currency: 'USD' }])).toEqual([]); expect(await count([{ field: 'tag', op: 'is', value: `x' OR 1=1 --` }])).toEqual([]); expect(await count([{ field: 'boughtCategory', op: 'is', value: a.categoryId, withinDays: 5 }])).toEqual([big.id, small.id]);
    await s.db((db) => db.exec(`UPDATE dbo.Customers SET BirthDate = DATEADD(YEAR, -30, DATEADD(DAY, 3, CAST(SYSUTCDATETIME() AS DATE))) WHERE TenantId = @tid AND Id = @i`, { i: small.id })); expect(await count([{ field: 'birthdayWithinDays', op: 'lte', value: 5 }])).toEqual([small.id]);
    const g = await s.api.post('/customer-groups', { name: 'Regulars', type: 'DYNAMIC', rules: { match: 'ALL', rules: [{ field: 'orders', op: 'gte', value: 1 }] } }), joined = () => s.db((db) => db.q(`SELECT CustomerId, AddedAt FROM dbo.CustomerGroupMembers WHERE TenantId = @tid ORDER BY CustomerId`)); const first = await joined(); expect(first).toHaveLength(2);
    await sell(s, [{ variantId: b.variantId, quantity: '1' }], never.id); await settle(s); await runSchedule('crm.groups', s.tenantId); const second = await joined(); expect(second).toHaveLength(3); expect(second.slice(0, 2)).toEqual(first);
    expect((await s.api.raw('POST', `/customer-groups/${g.id}/members`, { add: [big.id] })).status).toBe(422);
    const r = await s.api.get(`/reports/customers?${range}`); expect(r.mix[0]).toMatchObject({ customers: 3, newCustomers: 3, returning: 0, repeatRatePct: 33.3 }); expect(r.cohorts[0]).toMatchObject({ size: 3 }); expect(r.top[0].customerId).toBe(big.id);
  });
  it('shows one timeline, limited to what the reader may see', async () => {
    const s = await ready(), a = await product(s, { stock: '10' }), c = await person(s), x = await sell(s, [{ variantId: a.variantId, quantity: '2' }], c.id); await refund(s, x, '1'); await s.api.post(`/customers/${c.id}/notes`, { body: 'Prefers blue' });
    const cmp = await s.api.post('/complaints', { customerId: c.id, saleId: x.id, category: 'Quality', severity: 'HIGH', subject: 'Seam torn', description: 'Left sleeve' }); await s.api.post('/follow-ups', { title: 'Call back', customerId: c.id, dueAt: shift(1) });
    const t = await s.api.get(`/customers/${c.id}/timeline`); expect(new Set(t.items.map((i: any) => i.type))).toEqual(new Set(['SALE', 'RETURN', 'NOTE', 'COMPLAINT', 'FOLLOW_UP']));
    const p1 = await s.api.get(`/customers/${c.id}/timeline?limit=2`), p2 = await s.api.get(`/customers/${c.id}/timeline?limit=50&before=${p1.next}`); expect(p1.items.length + p2.items.length).toBe(5);
    const op = await s.staff('Inventory Operator'); expect((await op.get(`/customers/${c.id}/timeline`)).items.map((i: any) => i.type).sort()).toEqual(['FOLLOW_UP', 'NOTE']);
    expect((await s.api.get(`/search?q=${cmp.number}`)).map((r: any) => r.type)).toEqual(['COMPLAINT']); expect(await op.get(`/search?q=${cmp.number}`)).toEqual([]); expect((await s.api.get(`/search?q=${a.sku}`))[0]).toMatchObject({ type: 'PRODUCT', id: a.productId });
  });
  it('follow-ups: ownership, reminders once, outcome and next action', async () => {
    const s = await ready(), c = await person(s), m = await s.staff('Marketing Manager'), mine = await m.post('/follow-ups', { title: 'Ring them', customerId: c.id, dueAt: shift(-1), priority: 'HIGH' });
    await runSchedule('crm.reminders', s.tenantId); await runSchedule('crm.reminders', s.tenantId); const n = await m.get('/notifications'); expect(n).toHaveLength(1); expect(n[0].title).toContain('Ring them');
    expect((await m.get('/follow-ups?view=overdue'))).toHaveLength(1); const m2 = await s.staff('Marketing Manager'); expect(await m2.get('/follow-ups')).toEqual([]); expect((await m2.raw('GET', `/follow-ups/${mine.id}`)).status).toBe(403); expect((await m2.raw('POST', `/follow-ups/${mine.id}/close`, { action: 'done', outcome: 'x' })).status).toBe(403);
    const done = await m.post(`/follow-ups/${mine.id}/close`, { action: 'done', outcome: 'Will visit', next: { title: 'Check visit', dueAt: shift(2) } }); expect(done.status).toBe('DONE'); expect(await m.get(`/follow-ups/${done.nextId}`)).toMatchObject({ customerId: c.id, previousId: mine.id });
    expect((await m.raw('POST', `/follow-ups/${mine.id}/close`, { action: 'done', outcome: 'again' })).code).toBe('INVALID_STATUS');
  });
  it('complaints: deadline by severity, allowed steps, breach alert once', async () => {
    const s = await ready(), c = await person(s), mk = (severity: string) => s.api.post('/complaints', { customerId: c.id, category: 'Service', severity, subject: 'Rude reply', description: 'At the counter' }), x = await mk('CRITICAL'), d = await s.api.get(`/complaints/${x.id}`);
    expect((new Date(d.slaDueAt).getTime() - new Date(d.createdAt).getTime()) / 3600e3).toBeCloseTo(4, 1);
    expect((await s.api.raw('POST', `/complaints/${x.id}/status`, { status: 'CLOSED' })).code).toBe('INVALID_STATUS'); expect((await s.api.raw('POST', `/complaints/${x.id}/status`, { status: 'RESOLVED' })).code).toBe('NOTE_REQUIRED');
    const mgr = await s.staff('Store Manager'); await s.db((db) => db.exec(`UPDATE dbo.Complaints SET SlaDueAt = DATEADD(HOUR, -1, SYSUTCDATETIME()) WHERE TenantId = @tid`)); await runSchedule('crm.reminders', s.tenantId); await runSchedule('crm.reminders', s.tenantId);
    expect((await mgr.get('/notifications')).filter((n: any) => /past its deadline/.test(n.title))).toHaveLength(1); expect(await s.api.get('/complaints?view=breached')).toHaveLength(1);
    await s.api.post(`/complaints/${x.id}/status`, { status: 'IN_PROGRESS' }); await s.api.post(`/complaints/${x.id}/status`, { status: 'RESOLVED', note: 'Apologised' }); await s.api.post(`/complaints/${x.id}/status`, { status: 'CLOSED', rating: 4, feedback: 'Fine now' });
    const end = await s.api.get(`/complaints/${x.id}`); expect(end).toMatchObject({ status: 'CLOSED', rating: 4, breached: true, resolution: 'Apologised' }); expect(end.history.map((h: any) => h.toStatus).reverse().sort()).toEqual(['CLOSED', 'IN_PROGRESS', 'OPEN', 'RESOLVED']);
    const o = await s.api.post('/stores', { code: 'M2', name: 'Second', legalEntityId: s.entityId, timezone: 'Asia/Dhaka' }), far = await s.staff('Store Manager', o.id); expect((await far.raw('GET', `/complaints/${x.id}`)).status).toBe(403);
  });
  it('tells approvers once, honours preferences, and keeps inboxes private', async () => {
    const s = await ready(), a = await product(s, { price: '9000', stock: '5' }), c = await person(s), mgr = await s.staff('Store Manager'), cashier = await s.staff('Cashier');
    await mgr.put('/notifications/preferences', [{ type: 'APPROVAL', inApp: true, email: true }]);
    const x = await sell(s, [{ variantId: a.variantId, quantity: '1' }], c.id), d = await s.api.get(`/sales/${x.id}`), r = await cashier.post(`/sales/${x.id}/returns`, { lines: [{ saleLineId: d.lines[0].id, quantity: '1', condition: 'RESTOCK' }], reason: 'Too big' }, idem()); expect(r.status).toBe('PENDING');
    await drain(s.tenantId); await runMessage({ tenantId: s.tenantId, id: 1, topic: 'return.pending', payload: { returnId: r.id, storeId: s.storeId } });
    const n = (await mgr.get('/notifications')).filter((y: any) => y.type === 'APPROVAL'); expect(n).toHaveLength(1); expect(n[0].link).toBe(`/returns/${r.id}`); expect(await cashier.get('/notifications')).toEqual([]);
    const mails = await s.db((db) => db.q(`SELECT PayloadJson FROM dbo.OutboxMessages WHERE TenantId = @tid AND Topic = 'email.system' AND PayloadJson LIKE '%needs approval%'`)); expect(mails).toHaveLength(1);
    await cashier.post('/notifications/read', { ids: [n[0].id] }); expect((await mgr.raw('GET', '/notifications?unread=true')).body.meta.unread).toBeGreaterThan(0); expect(await mgr.post('/notifications/read')).toEqual({ unread: 0 });
  });
});
