import { businessDate } from '@rf/shared';
import { describe, expect, it } from 'vitest';
import '../src/jobs';
import { account, healthy, key, product, shop, type Shop } from './kit';
const idem = () => ({ 'idempotency-key': key() }), day = (s = 'Asia/Dhaka') => businessDate(new Date(), s);
const sell = (s: Shop, items: any[], payments: any[], extra: any = {}) => s.api.post('/sales/checkout', { terminalId: s.terminalId, items, payments, ...extra }, idem());
/** A day of business touching every kind of posting. */
async function busy(s: Shop, tz?: string) {
  const p = await product(s, { price: '1130', cost: '600', stock: '20' }), c = await s.api.post('/customers', { name: 'Rahim' }); await s.api.post('/shifts', { terminalId: s.terminalId, openingCash: '500' });
  await s.api.put(`/customers/${c.id}/credit-limit`, { creditLimit: '50000' });
  const a = await sell(s, [{ variantId: p.variantId, quantity: 3 }], [{ method: 'CASH', amount: '6000' }]), b = await sell(s, [{ variantId: p.variantId, quantity: 2 }], [], { customerId: c.id, credit: true });
  const l = (await s.api.get(`/sales/${a.id}`)).lines[0]; await s.api.post(`/sales/${a.id}/returns`, { terminalId: s.terminalId, reason: 'x', lines: [{ saleLineId: l.id, quantity: 1 }] }, idem());
  const sup = (await s.api.post('/suppliers', { name: 'Acme' })).id, po = (await s.api.post('/purchase-orders', { warehouseId: s.warehouseId, supplierId: sup, lines: [{ variantId: p.variantId, quantity: 5, unitCost: '700', taxRate: '10' }] })).id;
  await s.api.post(`/purchase-orders/${po}/actions`, { action: 'submit' }); if ((await s.api.get(`/purchase-orders/${po}`)).status === 'PENDING') await s.api.post(`/purchase-orders/${po}/approve`);
  const d = await s.api.get(`/purchase-orders/${po}`); await s.api.post('/grns', { purchaseOrderId: po, lines: [{ poLineId: d.lines[0].id, accepted: 5 }] }, idem());
  const g = (await s.api.get(`/purchase-orders/${po}`)).received[0].id; await s.api.post('/supplier-invoices', { purchaseOrderId: po, supplierInvoiceNo: 'A1', invoiceDate: day(tz), lines: [{ grnLineId: g, quantity: 5, unitCost: '700', tax: '350' }] }, idem());
  return { p, customerId: c.id as number, supplierId: sup as number, credit: b };
}
const year = { from: '2020-01-01', to: '2099-12-31' };

describe('books', () => {
  for (const [country, tz] of [['BD', 'Asia/Dhaka'], ['NP', 'Asia/Kathmandu'], ['US', 'America/New_York']] as const) it(`${country}: trial balance is zero, ledgers equal their control accounts, tax agrees three ways`, async () => {
    const s = await shop(country), x = await busy(s, tz), q = `entityId=${s.entityId}&from=${year.from}&to=${year.to}`;
    const tb = await s.api.get(`/finance/trial-balance?${q}`); expect(Number(tb.totals.closing)).toBe(0); expect(tb.totals.debit).toBe(tb.totals.credit); expect(Number(tb.totals.debit)).toBeGreaterThan(0);
    expect((await s.api.get('/finance/control')).every((r: any) => r.ok)).toBe(true);
    const bs = await s.api.get(`/finance/balance-sheet?entityId=${s.entityId}&to=${day(tz)}`), pl = await s.api.get(`/finance/profit-loss?${q}`); expect(bs.totals.assets).toBe(bs.totals.liabilitiesAndEquity); expect(bs.equity.at(-1).amount).toBe(pl.totals.netProfit);
    const tax = await s.api.get(`/tax/summary?${q}`); expect(tax.matches).toBe(true); expect(tax.input.total).toBe(country === 'US' ? '0.0000' : '350.0000');
    expect((await s.api.get(`/ledgers/suppliers/${x.supplierId}?entityId=${s.entityId}`)).balance).toBe('3850.0000');
    const books = await s.api.get(`/invoices?${q}`); expect(books.map((b: any) => b.kind).sort()).toEqual(['CREDIT_NOTE', 'INVOICE', 'INVOICE']);
    expect(await s.api.get(`/tax/purchase-book?${q}`)).toHaveLength(1); await healthy(s);
  });
  it('manual journals must balance, cannot touch system-kept accounts, and are corrected by reversal', async () => {
    const s = await shop('BD'), acc = await s.api.get(`/finance/accounts?entityId=${s.entityId}`), id = (k: string) => acc.find((a: any) => a.systemKey === k).id;
    const j = (lines: any[], date = day()) => s.api.raw('POST', '/finance/journals', { entityId: s.entityId, date, memo: 'Rent', lines }, idem());
    expect((await j([{ accountId: id('EXPENSE'), debit: '100' }, { accountId: id('BANK'), credit: '90' }])).code).toBe('UNBALANCED');
    expect((await j([{ accountId: id('INVENTORY'), debit: '100' }, { accountId: id('BANK'), credit: '100' }])).code).toBe('CONTROL_ACCOUNT');
    const ok = await j([{ accountId: id('EXPENSE'), debit: '100' }, { accountId: id('BANK'), credit: '100' }]); expect(ok.status).toBe(201);
    await s.api.post(`/finance/journals/${ok.data.id}/reverse`, { reason: 'Wrong month' }); expect(await account(s, 'EXPENSE')).toBe(0);
    expect((await s.api.raw('POST', `/finance/journals/${ok.data.id}/reverse`, { reason: 'again' })).status).toBe(409);
    await expect(s.db((db) => db.exec(`UPDATE dbo.JournalLines SET Debit = 1 WHERE TenantId = @tid`))).rejects.toThrow();
  });
  it('closing a period blocks back-dated entries, and reopening needs a reason', async () => {
    const s = await shop('BD'), acc = await s.api.get(`/finance/accounts?entityId=${s.entityId}`), id = (k: string) => acc.find((a: any) => a.systemKey === k).id, cat = (await s.api.get('/expense-categories'))[0].id;
    await s.api.post('/expenses', { storeId: s.storeId, categoryId: cat, date: '2026-01-10', description: 'Rent', amount: '100' }, idem());
    expect((await s.api.raw('POST', '/finance/periods', { entityId: s.entityId, through: '2026-01-31' })).code).toBe('PERIOD_UNFINISHED');
    const x = (await s.api.get('/expenses'))[0].id; await s.api.post(`/expenses/${x}/actions`, { action: 'approve' }); await s.api.post('/finance/periods', { entityId: s.entityId, through: '2026-01-31' });
    expect((await s.api.raw('POST', '/finance/journals', { entityId: s.entityId, date: '2026-01-15', memo: 'x', lines: [{ accountId: id('EXPENSE'), debit: '1' }, { accountId: id('BANK'), credit: '1' }] }, idem())).code).toBe('PERIOD_CLOSED');
    expect((await s.api.raw('POST', '/finance/periods', { entityId: s.entityId, through: '2025-12-31' })).code).toBe('REASON_REQUIRED');
    expect((await s.api.raw('POST', '/finance/periods', { entityId: s.entityId, through: day() })).code).toBe('PERIOD_OPEN');
  });
});
describe('receipts, payments and expenses', () => {
  it('collects a customer debt into the till, pays a supplier, and refuses more than is owed', async () => {
    const s = await shop('BD'), x = await busy(s), base = { entityId: s.entityId, storeId: s.storeId }, cash0 = await account(s, 'CASH');
    const rec = { ...base, type: 'RECEIPT', partyType: 'CUSTOMER', partyId: x.customerId, method: 'CASH', amount: '1000', terminalId: s.terminalId };
    await s.api.post('/party-payments', rec, idem()); expect((await s.api.raw('POST', '/party-payments', { ...rec, amount: '1261' }, idem())).code).toBe('MORE_THAN_OWED');
    const st = await s.api.get(`/ledgers/customers/${x.customerId}?entityId=${s.entityId}`); expect(st.lines.map((l: any) => [l.type, l.balance])).toEqual([['Sale', '2260.0000'], ['PartyPayment', '1260.0000']]); expect(st.ageing.notDue).toBe('1260.0000');
    const shift = await s.api.get(`/shifts/current?terminalId=${s.terminalId}`); expect((await s.api.get(`/shifts/${shift.id}`)).expectedCash).toBe(`${cash0 + 1000}.0000`); expect(await account(s, 'CASH')).toBe(cash0 + 1000);
    const paid = await s.api.post('/party-payments', { ...base, type: 'PAYMENT', partyType: 'SUPPLIER', partyId: x.supplierId, method: 'BANK', amount: '3850' }, idem()); expect(await account(s, 'BANK')).toBe(-4350); expect(await account(s, 'AP')).toBe(0);
    await s.api.post(`/party-payments/${paid.id}/void`, { reason: 'Bounced' }); expect(await account(s, 'AP')).toBe(-3850); expect((await s.api.raw('POST', `/party-payments/${paid.id}/void`, { reason: 'x' })).status).toBe(409);
    await s.api.post('/party-payments', { ...base, type: 'OPENING', partyType: 'SUPPLIER', partyId: x.supplierId, amount: '500', date: '2026-01-01' }, idem()); expect((await s.api.get('/finance/control')).every((r: any) => r.ok)).toBe(true); await healthy(s);
  });
  it('expense above the limit waits for approval, splits tax, and pays out of the till', async () => {
    const s = await shop('BD'), cat = (await s.api.get('/expense-categories')).find((c: any) => c.name === 'Rent').id, boss = s.api, mgr = await s.staff('Store Manager');
    await s.api.post('/shifts', { terminalId: s.terminalId, openingCash: '5000' });
    const x = await mgr.post('/expenses', { storeId: s.storeId, categoryId: cat, date: day(), description: 'October rent', amount: '1000', tax: '150', method: 'CASH', terminalId: s.terminalId }, idem()); expect(x.status).toBe('PENDING'); expect(await account(s, 'EXPENSE')).toBe(0);
    expect((await mgr.raw('POST', `/expenses/${x.id}/actions`, { action: 'approve' })).status).toBe(403);
    expect((await boss.post(`/expenses/${x.id}/actions`, { action: 'approve' })).status).toBe('PAID');
    expect([await account(s, 'EXPENSE'), await account(s, 'INPUT_TAX'), await account(s, 'EXPENSE_PAYABLE'), await account(s, 'CASH')]).toEqual([1000, 150, 0, 3850]);
  });
  it('a role limited to one store cannot open the books', async () => { const s = await shop('BD'), a = await s.staff('Accountant'); expect((await a.raw('GET', '/finance/periods')).status).toBe(403); const all = await s.staff('Accountant', null); expect((await all.raw('GET', '/finance/periods')).status).toBe(200); });
});
