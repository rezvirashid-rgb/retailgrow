import { describe, expect, it } from 'vitest';
import '../src/jobs';
import { account, healthy, key, onHand, product, shop, type Shop } from './kit';

const idem = () => ({ 'idempotency-key': key() });
const supplier = (s: Shop, extra = {}) => s.api.post('/suppliers', { name: 'Dhaka Textiles', paymentTermsDays: 15, ...extra }).then((r) => r.id as number);
async function ordered(s: Shop, lines: any[], extra = {}) {
  const supplierId = await supplier(s), { id } = await s.api.post('/purchase-orders', { warehouseId: s.warehouseId, supplierId, lines, ...extra });
  await s.api.post(`/purchase-orders/${id}/actions`, { action: 'submit' });
  if ((await s.api.get(`/purchase-orders/${id}`)).status === 'PENDING') await s.api.post(`/purchase-orders/${id}/actions`, { action: 'approve' });
  await s.api.post(`/purchase-orders/${id}/actions`, { action: 'send' });
  return { ...(await s.api.get(`/purchase-orders/${id}`)), supplierId };
}
const receive = (s: Shop, po: any, lines: any[]) => s.api.post('/grns', { purchaseOrderId: po.id, lines }, idem());
const bill = (s: Shop, po: any, lines: any[], no = 'INV-1') => s.api.post('/supplier-invoices', { purchaseOrderId: po.id, supplierInvoiceNo: no, invoiceDate: '2026-01-10', lines }, idem());

describe('purchase order to stock', () => {
  it('partial receipts, damaged and rejected goods, then a matched invoice', async () => {
    const s = await shop('BD'), p = await product(s, { price: '200', cost: '100', stock: '0' }), po = await ordered(s, [{ variantId: p.variantId, quantity: 10, unitCost: '100', taxRate: '15' }]), line = po.lines[0].id;
    expect(po.total).toBe('1150.0000'); expect(await onHand(s, p.variantId)).toBe(0);
    const g1 = await receive(s, po, [{ poLineId: line, accepted: 5, damaged: 1, rejected: 2 }]);
    expect(g1.orderStatus).toBe('PARTIAL'); expect([await onHand(s, p.variantId), await onHand(s, p.variantId, 'Damaged')]).toEqual([5, 1]);
    expect((await s.api.raw('POST', '/grns', { purchaseOrderId: po.id, lines: [{ poLineId: line, accepted: 5 }] }, idem())).code).toBe('OVER_RECEIPT');
    const g2 = await receive(s, po, [{ poLineId: line, accepted: 4 }]); expect(g2.orderStatus).toBe('RECEIVED');
    expect(await account(s, 'GRNI')).toBe(-1000); expect(await account(s, 'INVENTORY')).toBe(1000);
    const [a, b] = (await s.api.get(`/purchase-orders/${po.id}`)).received;
    const ok = await bill(s, po, [{ grnLineId: a.id, quantity: 6, unitCost: '100', tax: '90' }, { grnLineId: b.id, quantity: 4, unitCost: '100', tax: '60' }]);
    expect(ok).toMatchObject({ status: 'POSTED', issues: [] });
    expect([await account(s, 'GRNI'), await account(s, 'AP'), await account(s, 'INPUT_TAX')]).toEqual([0, -1150, 150]);
    expect((await s.api.get(`/supplier-invoices/${ok.id}`)).dueDate).toBe('2026-01-25');
    expect((await s.api.get(`/suppliers/${po.supplierId}`)).balances[0].balance).toBe('1150.0000');
    await healthy(s);
  });
  it('US: tax that cannot be reclaimed becomes part of the cost', async () => {
    const s = await shop('US'), p = await product(s, { price: '20', stock: '0' }), po = await ordered(s, [{ variantId: p.variantId, quantity: 10, unitCost: '10', taxRate: '8' }]);
    await receive(s, po, [{ poLineId: po.lines[0].id, accepted: 10 }]);
    expect(await account(s, 'INVENTORY')).toBe(108);
    await bill(s, po, [{ grnLineId: (await s.api.get(`/purchase-orders/${po.id}`)).received[0].id, quantity: 10, unitCost: '10', tax: '8' }]);
    expect([await account(s, 'GRNI'), await account(s, 'INPUT_TAX'), await account(s, 'AP'), await account(s, 'PRICE_VARIANCE')]).toEqual([0, 0, -108, 0]); await healthy(s);
  });
  it('holds an invoice that does not match, and never accepts more than arrived', async () => {
    const s = await shop('BD'), p = await product(s, { stock: '0' }), po = await ordered(s, [{ variantId: p.variantId, quantity: 10, unitCost: '100' }]);
    await receive(s, po, [{ poLineId: po.lines[0].id, accepted: 8 }]); const g = (await s.api.get(`/purchase-orders/${po.id}`)).received[0].id;
    const dear = await bill(s, po, [{ grnLineId: g, quantity: 4, unitCost: '120', tax: '0' }]); expect(dear.status).toBe('HELD'); expect(await account(s, 'AP')).toBe(0);
    expect((await s.api.raw('POST', '/supplier-invoices', { purchaseOrderId: po.id, supplierInvoiceNo: 'INV-1', invoiceDate: '2026-01-10', lines: [{ grnLineId: g, quantity: 1, unitCost: '100' }] }, idem())).status).toBe(409);
    await s.api.post(`/supplier-invoices/${dear.id}/decision`, { approve: true }); expect([await account(s, 'AP'), await account(s, 'PRICE_VARIANCE'), await account(s, 'GRNI')]).toEqual([-480, 80, -400]);
    const many = await bill(s, po, [{ grnLineId: g, quantity: 6, unitCost: '100', tax: '0' }], 'INV-2'); expect(many.issues).toHaveLength(1);
    expect((await s.api.raw('POST', `/supplier-invoices/${many.id}/decision`, { approve: true })).code).toBe('NOT_RECEIVED');
    expect((await s.api.post(`/supplier-invoices/${many.id}/decision`, { approve: false, note: 'Wrong count' })).status).toBe('REJECTED'); await healthy(s);
  });
  it('two people receiving the same delivery cannot receive it twice', async () => {
    const s = await shop('BD'), p = await product(s, { stock: '0' }), po = await ordered(s, [{ variantId: p.variantId, quantity: 10, unitCost: '100' }]);
    const rs = await Promise.all([1, 2, 3].map(() => s.api.raw('POST', '/grns', { purchaseOrderId: po.id, lines: [{ poLineId: po.lines[0].id, accepted: 10 }] }, idem())));
    expect(rs.filter((r) => r.status === 201)).toHaveLength(1); expect(await onHand(s, p.variantId)).toBe(10); await healthy(s);
  });
  it('returns goods: unbilled units cancel the accrual, billed units raise a debit note', async () => {
    const s = await shop('NP'), p = await product(s, { stock: '0' }), po = await ordered(s, [{ variantId: p.variantId, quantity: 10, unitCost: '100', taxRate: '13' }]);
    const g = await receive(s, po, [{ poLineId: po.lines[0].id, accepted: 9, damaged: 1 }]), l = (await s.api.get(`/grns/${g.id}`)).lines[0].id;
    await bill(s, po, [{ grnLineId: l, quantity: 6, unitCost: '100', tax: '78' }]);
    const r = await s.api.post('/purchase-returns', { grnId: g.id, reason: 'Faulty', lines: [{ grnLineId: l, quantity: 1, bucket: 'DAMAGED' }, { grnLineId: l, quantity: 5 }] }, idem());
    expect(r).toMatchObject({ debitTotal: '226.0000', debitNoteNo: expect.stringMatching(/^D/) }); // 4 unbilled, 2 billed at 113
    expect([await account(s, 'GRNI'), await account(s, 'AP'), await account(s, 'INPUT_TAX'), await account(s, 'INVENTORY'), await onHand(s, p.variantId)]).toEqual([0, -452, 52, 400, 4]);
    expect((await s.api.raw('POST', '/purchase-returns', { grnId: g.id, reason: 'x', lines: [{ grnLineId: l, quantity: 5 }] }, idem())).code).toBe('QUANTITY_EXCEEDED');
    expect((await s.api.raw('POST', '/supplier-invoices', { purchaseOrderId: po.id, supplierInvoiceNo: 'B', invoiceDate: '2026-01-10', lines: [{ grnLineId: l, quantity: 1, unitCost: '100', tax: '13' }] }, idem())).data.status).toBe('HELD');
    await healthy(s);
  });
  it('keeps bank details behind their own permission, encrypted at rest', async () => {
    const s = await shop('BD'), bank = { bankName: 'BRAC', accountName: 'DT', accountNumber: '1500200300' }, sid = await supplier(s, { bank });
    expect((await s.api.get(`/suppliers/${sid}`)).bank).toMatchObject(bank);
    expect((await s.db((db) => db.one(`SELECT BankEnc FROM dbo.Suppliers WHERE TenantId = @tid AND Id = @sid`, { sid })))!.bankEnc).not.toContain('1500200300');
    const keeper = await s.staff('Purchase Manager'), seen = await keeper.get(`/suppliers/${sid}`); expect(seen).toMatchObject({ hasBank: true, bank: null });
    const audit = await s.db((db) => db.q(`SELECT AfterJson FROM dbo.AuditLogs WHERE TenantId = @tid AND Entity = 'Suppliers'`)); expect(JSON.stringify(audit)).not.toContain('1500200300');
  });
  it('suggests what to reorder from sales speed', async () => {
    const s = await shop('BD'), p = await product(s, { price: '100', cost: '50', stock: '10' }); await s.api.post('/shifts', { terminalId: s.terminalId, openingCash: '0' });
    await s.api.post('/sales/checkout', { terminalId: s.terminalId, items: [{ variantId: p.variantId, quantity: 9 }], payments: [{ method: 'CARD', amount: '900' }] }, idem());
    const r = (await s.api.get(`/purchase-orders/suggestions?warehouseId=${s.warehouseId}`)).find((x: any) => x.variantId === p.variantId);
    expect(Number(r.perDay)).toBeCloseTo(0.3); expect(Number(r.suggestedQty)).toBeGreaterThan(10);
  });
});

describe('transfers', () => {
  it('dispatch is not receipt, and a shortage is written off with a reason', async () => {
    const s = await shop('BD'), p = await product(s, { cost: '100', stock: '10' }), to = (await s.api.post('/stock/warehouses', { storeId: s.storeId, code: 'W2', name: 'Back store' })).id;
    const t = (await s.api.post('/stock/transfers', { fromWarehouseId: s.warehouseId, toWarehouseId: to, lines: [{ variantId: p.variantId, quantity: 6 }] })).id, act = (b: any) => s.api.raw('POST', `/stock/transfers/${t}/actions`, b);
    expect((await act({ action: 'dispatch' })).status).toBe(409); await act({ action: 'approve' }); await act({ action: 'dispatch' });
    const at = (w: number, b?: any) => onHand(s, p.variantId, b, w);
    expect([await at(s.warehouseId), await at(to), await at(to, 'InTransit')]).toEqual([4, 0, 6]); expect(await account(s, 'INVENTORY')).toBe(1000);
    const line = (await s.api.get(`/stock/transfers/${t}`)).lines[0].id, short = { action: 'receive', lines: [{ lineId: line, quantity: 4, damaged: 1 }] };
    expect((await act(short)).code).toBe('NOTE_REQUIRED');
    expect((await act({ ...short, note: 'One missing' })).data.status).toBe('RECEIVED');
    expect([await at(to), await at(to, 'Damaged'), await at(to, 'InTransit')]).toEqual([4, 1, 0]); expect([await account(s, 'INVENTORY'), await account(s, 'STOCK_ADJUSTMENT')]).toEqual([900, 100]);
    expect((await act({ ...short, note: 'again' })).status).toBe(409); await healthy(s);
  });
  it('refuses a transfer between legal entities', async () => {
    const s = await shop('BD'), p = await product(s, { stock: '5' }), e = await s.api.post('/legal-entities', { code: 'US1', name: 'US Inc', countryCode: 'US' }), st = await s.api.post('/stores', { legalEntityId: e.id, code: 'NY', name: 'New York', timezone: 'America/New_York' });
    const w = (await s.api.get('/stock/warehouses')).find((x: any) => x.storeId === st.id);
    expect((await s.api.raw('POST', '/stock/transfers', { fromWarehouseId: s.warehouseId, toWarehouseId: w.id, lines: [{ variantId: p.variantId, quantity: 1 }] })).code).toBe('DIFFERENT_ENTITY');
  });
});

describe('stock counts', () => {
  it('blind count, sales during the count, second person approves', async () => {
    const s = await shop('BD'), p = await product(s, { price: '200', cost: '100', stock: '10' }), q = await product(s, { cost: '100', stock: '5' }); await s.api.post('/shifts', { terminalId: s.terminalId, openingCash: '0' });
    const keeper = await s.staff('Store Manager'), operator = await s.staff('Inventory Operator'), c = (await keeper.post('/stock/counts', { warehouseId: s.warehouseId })).id;
    const view = await keeper.get(`/stock/counts/${c}`); expect(view.expectedHidden).toBe(true); expect(view.lines[0]).not.toHaveProperty('expectedQty');
    expect((await s.api.raw('POST', '/stock/counts', { warehouseId: s.warehouseId })).status).toBe(409);
    await keeper.post(`/stock/counts/${c}/lines`, { lines: [{ variantId: p.variantId, quantity: 8 }] });
    await s.api.post('/sales/checkout', { terminalId: s.terminalId, items: [{ variantId: p.variantId, quantity: 3 }], payments: [{ method: 'CARD', amount: '600' }] }, idem()); // sold after it was counted
    await keeper.post(`/stock/counts/${c}/lines`, { add: true, lines: [{ code: q.sku, quantity: 2 }] }); await keeper.post(`/stock/counts/${c}/lines`, { add: true, lines: [{ code: q.sku, quantity: 4 }] });
    await keeper.post(`/stock/counts/${c}/actions`, { action: 'submit' }); expect((await operator.raw('POST', `/stock/counts/${c}/actions`, { action: 'approve' })).code).toBe('FORBIDDEN'); expect((await keeper.raw('POST', `/stock/counts/${c}/actions`, { action: 'approve' })).code).toBe('SELF_APPROVAL');
    await s.api.post(`/stock/counts/${c}/actions`, { action: 'approve' });
    expect([await onHand(s, p.variantId), await onHand(s, q.variantId)]).toEqual([5, 6]); // 10 − 2 missing − 3 sold; 5 + 1 found
    expect((await s.api.get(`/stock/counts/${c}`)).varianceValue).toBe('-100.0000'); await healthy(s);
  });
});
