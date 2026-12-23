import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { account, healthy, key, onHand, product, shop, type Shop } from './kit';
import { drain } from '../src/jobs/registry';
import '../src/jobs';

const device = () => randomUUID();
type Kit = { series: string; numberFormat: string; next: Record<string, number>; terminal: { id: number } };
const numberOf = (k: Kit, seq: number) => { const fy = Object.keys(k.next)[0]; return k.numberFormat.replace('{SERIES}', k.series).replace('{FY}', fy).replace('{SEQ:6}', String(seq).padStart(6, '0')); };
const prepare = (s: Shop, deviceId = device(), takeOver?: boolean) => s.api.post('/pos/offline', { terminalId: s.terminalId, deviceId, takeOver });
async function sale(s: Shop, k: Kit, seq: number, variantId: number, over: Record<string, unknown> = {}) {
  return { clientRef: key(), terminalId: s.terminalId, number: numberOf(k, seq), seq, generation: Number(k.series.split('-F')[1]), soldAt: new Date().toISOString(), total: '100', cashierId: s.userId, offerIds: [], payments: [{ method: 'CASH', amount: '100' }], items: [{ variantId, quantity: '1', unitPrice: '100' }], ...over };
}
const open = (s: Shop) => s.api.post('/shifts', { terminalId: s.terminalId, openingCash: '0' });
const issues = async (s: Shop) => (await s.api.get('/sync-exceptions?status=OPEN')).map((x: any) => x.type).sort();

describe('selling offline', () => {
  it('records a sale once however often, and however many times at once, it is sent', async () => {
    const s = await shop(), p = await product(s, { stock: '5' }); await open(s);
    const k = await prepare(s), x = await sale(s, k, 1, p.variantId);
    const all = await Promise.all(Array.from({ length: 8 }, () => s.api.post('/pos/offline/sales', x)));
    for (let n = 0; n < 5; n++) all.push(await s.api.post('/pos/offline/sales', x));
    expect(new Set(all.map((r) => r.saleId)).size).toBe(1);
    expect(all.filter((r) => r.status === 'RECORDED')).toHaveLength(1);
    expect(all.every((r) => r.number === x.number)).toBe(true);
    expect(await onHand(s, p.variantId)).toBe(4);
    expect(await account(s, 'CASH')).toBe(100);
    const [row] = await s.api.get('/sales'); expect(row).toMatchObject({ number: x.number, channel: 'OFFLINE' });
    expect(await issues(s)).toEqual([]);
    expect((await prepare(s, device(), true)).series).toBe(k.series.replace('-F1', '-F2'));
    await healthy(s);
  });
  it('gives each device its own numbers and one till to one device', async () => {
    const s = await shop(), a = device(), k = await prepare(s, a), p = await product(s, { stock: '5' });
    expect((await prepare(s, a)).series).toBe(k.series);
    expect(await s.api.raw('POST', '/pos/offline', { terminalId: s.terminalId, deviceId: device() })).toMatchObject({ status: 409, code: 'DEVICE_IN_USE' });
    const k2 = await prepare(s, device(), true); expect(k2.series).not.toBe(k.series);
    // What the replaced device still holds is accepted, and does not collide.
    const r = [await s.api.post('/pos/offline/sales', await sale(s, k, 1, p.variantId)), await s.api.post('/pos/offline/sales', await sale(s, k2, 1, p.variantId))];
    expect(new Set(r.map((x) => x.number)).size).toBe(2); expect(r.every((x) => x.status === 'RECORDED')).toBe(true);
    expect((await prepare(s, a, true)).next).toEqual(k.next); // a new series starts at 1 again
  });
  it('is refused where the country does not allow it', async () => {
    const s = await shop('NP');
    expect(await s.api.raw('POST', '/pos/offline', { terminalId: s.terminalId, deviceId: device() })).toMatchObject({ status: 422, code: 'OFFLINE_OFF' });
  });
  it('keeps a sale that oversold, and tells the manager', async () => {
    const s = await shop(), p = await product(s, { stock: '1' }), k = await prepare(s); await open(s);
    const r = await s.api.post('/pos/offline/sales', await sale(s, k, 3, p.variantId, { items: [{ variantId: p.variantId, quantity: '3', unitPrice: '90' }], total: '270', payments: [{ method: 'CASH', amount: '270' }] }));
    expect(r.exceptions.sort()).toEqual(['NEGATIVE_STOCK', 'NUMBER_GAP', 'PRICE']);
    expect(await onHand(s, p.variantId)).toBe(-2);
    await drain(s.tenantId);
    expect((await s.api.get('/notifications')).some((n: any) => /needs a look/.test(n.title))).toBe(true);
    const [first] = await s.api.get('/sync-exceptions?status=OPEN');
    await s.api.post(`/sync-exceptions/${first.id}/resolve`, { note: 'Counted again' });
    expect(await issues(s)).toHaveLength(2);
    expect(await s.api.raw('POST', `/sync-exceptions/${first.id}/resolve`, { note: 'Twice' })).toMatchObject({ status: 409 });
    await healthy(s);
  });
  it('books what the customer really paid when the till worked out a different total', async () => {
    const s = await shop(), p = await product(s, { stock: '5' }), k = await prepare(s); await open(s);
    const r = await s.api.post('/pos/offline/sales', await sale(s, k, 1, p.variantId, { total: '98', payments: [{ method: 'CASH', amount: '98' }] }));
    expect(r.exceptions).toEqual(['TOTAL']);
    expect(await account(s, 'CASH')).toBe(98); await healthy(s);
  });
  it('holds a sale it cannot book, and records it once the cause is put right', async () => {
    const s = await shop(), p = await product(s, { stock: '5' }), k = await prepare(s);
    const x = await sale(s, k, 1, p.variantId, { payments: [{ method: 'BARTER', amount: '100' }] });
    for (let n = 0; n < 3; n++) expect((await s.api.post('/pos/offline/sales', x)).status).toBe('NEEDS_ATTENTION');
    const list = await s.api.get('/sync-exceptions?status=OPEN'); expect(list).toHaveLength(1); expect(list[0].detail.reason).toMatch(/not accepted/);
    expect(await onHand(s, p.variantId)).toBe(5);
    expect(await s.api.raw('POST', `/sync-exceptions/${list[0].id}/retry`)).toMatchObject({ status: 422, code: 'UNKNOWN_TENDER' });
    // The till is corrected and sends it again.
    expect((await s.api.post('/pos/offline/sales', { ...x, payments: [{ method: 'CASH', amount: '100' }] })).status).toBe('RECORDED');
    expect(await issues(s)).toEqual([]); await healthy(s);
  });
  it('refuses points, wrong numbers and unknown series, and puts cash in the shift that was open', async () => {
    const s = await shop(), p = await product(s, { stock: '9' }), k = await prepare(s), { id: shiftId } = await open(s);
    const bad = [await sale(s, k, 1, p.variantId, { payments: [{ method: 'POINTS', amount: '100' }] }), await sale(s, k, 2, p.variantId, { number: 'M1T1/2627/000002' }), await sale(s, k, 3, p.variantId, { generation: 7 })];
    for (const x of bad) expect((await s.api.post('/pos/offline/sales', x)).status).toBe('NEEDS_ATTENTION');
    const x = await sale(s, k, 1, p.variantId, { soldAt: new Date().toISOString() }); await s.api.post('/pos/offline/sales', x);
    expect((await s.api.get(`/shifts/${shiftId}`)).expectedCash).toBe('100.0000');
    const late = await sale(s, k, 2, p.variantId); await new Promise((r) => setTimeout(r, 30));
    await s.api.post(`/shifts/${shiftId}/close`, { countedCash: '200', note: 'One sale not sent yet' });
    expect((await s.api.post('/pos/offline/sales', late)).exceptions).toEqual(['SHIFT_CLOSED']); await healthy(s);
  });
  it('applies an offer the till gave, and flags one that had ended', async () => {
    const s = await shop(), p = await product(s, { stock: '9' }), k0 = await prepare(s); await open(s);
    const { id } = await s.api.post('/coupons', { code: 'TEN', name: 'Ten off', isAutomatic: true, type: 'FIXED', value: '10', currencyCode: 'BDT', startsAt: '2020-01-01T00:00:00Z', scope: 'ALL' });
    for (const a of ['submit', 'approve']) await s.api.post(`/coupons/${id}/actions`, { action: a });
    const k = await s.api.post('/pos/offline', { terminalId: s.terminalId, deviceId: device(), takeOver: true }); expect(k0.offers).toEqual([]); expect(k.offers).toMatchObject([{ id, code: 'TEN', isAutomatic: true }]);
    const body = { offerIds: [id], total: '90', payments: [{ method: 'CASH', amount: '100' }] };
    expect(await s.api.post('/pos/offline/sales', await sale(s, k, 1, p.variantId, body))).toMatchObject({ status: 'RECORDED', exceptions: [] });
    await s.api.post(`/coupons/${id}/actions`, { action: 'pause' });
    expect((await s.api.post('/pos/offline/sales', await sale(s, k, 2, p.variantId, body))).exceptions).toEqual(['OFFER']); await healthy(s);
  });
  it('keeps one sale when the answer to a checkout was lost and the till finished it offline', async () => {
    const s = await shop(), p = await product(s, { stock: '5' }); await open(s);
    const k = await prepare(s), x = await sale(s, k, 1, p.variantId);
    const online = await s.api.post('/sales/checkout', { terminalId: s.terminalId, clientRef: x.clientRef, items: [{ variantId: p.variantId, quantity: 1 }], payments: [{ method: 'CASH', amount: '100' }] }, { 'idempotency-key': key() });
    const r = await s.api.post('/pos/offline/sales', x); await s.api.post('/pos/offline/sales', x);
    expect(r.number).toBe(online.number); expect(await onHand(s, p.variantId)).toBe(4); expect(await account(s, 'CASH')).toBe(100);
    expect(await issues(s)).toEqual(['RENUMBERED']);
    // The printed number is used up, so the next offline sale leaves no gap.
    expect((await s.api.post('/pos/offline/sales', await sale(s, k, 2, p.variantId))).status).toBe('RECORDED'); expect(await issues(s)).toEqual(['RENUMBERED']); await healthy(s);
  });
});
