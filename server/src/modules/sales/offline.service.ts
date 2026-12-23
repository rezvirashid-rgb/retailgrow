import { D, addDays, fiscalYearOf, formatDocumentNumber, offlineSeries, roundToIncrement } from '@rf/shared';
import { requirePerm, storeOf, type Ctx } from '../../shared/context';
import { AppError, conflict, notFound, rule } from '../../shared/errors';
import { withTenant, type Row, type Uow } from '../../shared/uow';
import * as auth from '../auth/auth.repo';
import * as countries from '../countries/countries.repo';
import { storeContext } from '../countries/countries.service';
import { claimOffline, nextOf } from '../countries/sequences.repo';
import { offersGiven, offlineOffers } from '../promotions/promotions.service';
import { getSettings } from '../settings/settings.service';
import type { CartItem, CartRequest } from './pricing.service';
import * as repo from './sales.repo';
import { createSale, type PaymentInput } from './sales.service';

/** Everything a till needs to sell without a connection. A till belongs to one device at a time, because the device chooses the invoice numbers. */
export async function prepare(db: Uow, storeId: number, i: { terminalId: number; deviceId: string; takeOver?: boolean }) {
  const t = await repo.lockTerminal(db, i.terminalId);
  if (!t || t.storeId !== storeId) throw notFound('Till');
  if (t.status !== 'ACTIVE') throw rule('TERMINAL_INACTIVE', 'This till is not active');
  const { pack, entity, store, today } = await storeContext(db, storeId);
  if (!pack.offlineSales) throw rule('OFFLINE_OFF', `Selling without a connection is off for ${pack.name}`);
  let generation = t.offlineGen as number;
  if (t.deviceId !== i.deviceId) {
    if (t.deviceId && !i.takeOver) throw conflict('Another device is set up to sell offline on this till', 'DEVICE_IN_USE');
    generation += 1;
    await db.update('Terminals', t.id, { DeviceId: i.deviceId, OfflineGen: generation });
    await db.audit('OFFLINE_DEVICE', 'Terminals', t.id, { after: { generation, replaced: !!t.deviceId }, storeId });
  }
  const series = offlineSeries(t.storeCode, t.code, generation), fiscalYear = { ...pack.fiscalYear, ...(entity.settings?.fiscalYear ?? {}) }, fy = fiscalYearOf(today, fiscalYear), numberFormat = entity.settings?.numberFormat ?? pack.invoice.numberFormat;
  if (formatDocumentNumber(numberFormat, { series, fy: fy.short, seq: 1 }).length > pack.invoice.maxNumberLength) throw rule('NUMBER_TOO_LONG', 'Offline invoice numbers would be too long. Use a shorter store or till code.');
  const rules = await countries.taxRulesOn(db, entity.countryCode, today, addDays(today, 60)), codes = await countries.taxCodes(db, entity.countryCode), s = (await getSettings(db)).pos;
  return {
    preparedAt: new Date().toISOString(), storeId, terminal: { id: t.id, code: t.code, name: t.name }, series, fiscalYear, numberFormat, next: { [fy.short]: await nextOf(db, entity.id, 'INVOICE', series, fy.short) },
    pack, entity: { id: entity.id, name: entity.name, address: entity.address, phone: entity.phone, email: entity.email, taxRegNo: entity.taxRegNo }, store: { id: store.id, code: store.code, name: store.name, address: store.address, phone: store.phone, timezone: store.timezone, jurisdictions: store.jurisdictions },
    tax: { rules, nonTaxableCodes: codes.filter((c) => !c.taxable).map((c) => c.code as string) }, offers: await offlineOffers(db, storeId, pack.currency.code), limits: { maxDiscountPct: s.maxDiscountPct },
  };
}

export interface OfflineSale extends CartRequest { items: (CartItem & { unitPrice: string })[]; clientRef: string; terminalId: number; number: string; seq: number; generation: number; soldAt: string; total: string; cashierId: number; offerIds: number[]; payments: PaymentInput[]; note?: string | null }
export interface SyncResult { status: 'RECORDED' | 'ALREADY_RECORDED' | 'NEEDS_ATTENTION'; saleId: number | null; number: string; exceptions: string[] }

/**
 * Records a sale that already happened on a till. The goods have left, so it is kept whatever is wrong with it:
 * as a sale with notes for the manager or, when it cannot be booked at all, whole in the exception list.
 * Sending the same sale again returns the first result.
 */
export async function sync(ctx: Ctx, i: OfflineSale): Promise<SyncResult> {
  const storeId = storeOf(ctx); requirePerm(ctx, 'pos.sell', storeId);
  try { return await withTenant(ctx, (db) => record(db, storeId, i)); }
  catch (e) {
    // Faults on our side are not verdicts on the sale. The till keeps it and tries again.
    if (!(e instanceof AppError) || e.status >= 500) throw e;
    return withTenant(ctx, async (db) => {
      const sale = await repo.saleByRef(db, i.clientRef); if (sale) return done(sale);
      const old = await repo.rejectedByRef(db, i.clientRef), detail = JSON.stringify({ code: e.code, reason: e.message, total: i.total, soldAt: i.soldAt });
      if (old) await db.update('SyncExceptions', old.id, { DetailJson: detail });
      else { await db.insert('SyncExceptions', { StoreId: storeId, TerminalId: i.terminalId, ClientRef: i.clientRef, Number: i.number, Type: 'REJECTED', DetailJson: detail, PayloadJson: JSON.stringify(i) }); await db.audit('OFFLINE_HELD', 'Sales', null, { after: { number: i.number, reason: e.message }, storeId }); await db.emit('sale.exception', { ref: i.clientRef, number: i.number, storeId, types: ['REJECTED'] }); }
      return { status: 'NEEDS_ATTENTION' as const, saleId: null, number: i.number, exceptions: ['REJECTED'] };
    });
  }
}
const done = (s: Row): SyncResult => ({ status: 'ALREADY_RECORDED', saleId: s.id, number: s.number, exceptions: [] });

async function record(db: Uow, storeId: number, i: OfflineSale): Promise<SyncResult> {
  // The lock makes two sends of one sale, or two sales of one till, wait for each other.
  const t = await repo.lockTerminal(db, i.terminalId); if (!t || t.storeId !== storeId) throw notFound('Till');
  const seen = await repo.saleByRef(db, i.clientRef); if (seen?.number === i.number) return done(seen);
  const now = Date.now(), soldAt = new Date(Math.min(Date.parse(i.soldAt), now)), early = Date.parse(i.soldAt) - now > 10 * 60e3;
  const { pack, entity, today } = await storeContext(db, storeId, soldAt);
  if (!pack.offlineSales) throw rule('OFFLINE_OFF', `Selling without a connection is off for ${pack.name}`);
  if (i.generation < 1 || i.generation > t.offlineGen) throw rule('UNKNOWN_SERIES', 'This invoice series was never given to a device');
  const series = offlineSeries(t.storeCode, t.code, i.generation), fy = fiscalYearOf(today, { ...pack.fiscalYear, ...(entity.settings?.fiscalYear ?? {}) });
  if (formatDocumentNumber(entity.settings?.numberFormat ?? pack.invoice.numberFormat, { series, fy: fy.short, seq: i.seq }) !== i.number) throw rule('NUMBER_MISMATCH', `Invoice number ${i.number} does not fit this till and date`);

  if (seen) {
    // The till lost its connection while paying, then finished offline, but the first try had gone through. One sale, two numbers.
    if (await claimOffline(db, entity.id, series, fy.short, i.seq) <= i.seq) { await db.insert('SyncExceptions', { StoreId: storeId, TerminalId: t.id, ClientRef: i.clientRef, SaleId: seen.id, Number: i.number, Type: 'RENUMBERED', DetailJson: JSON.stringify({ printed: i.number, recorded: seen.number }) }); await db.emit('sale.exception', { ref: i.clientRef, number: i.number, storeId, types: ['RENUMBERED'] }); }
    return { ...done(seen), exceptions: ['RENUMBERED'] };
  }

  const { offers, doubtful } = await offersGiven(db, i.offerIds, { storeId, currency: pack.currency.code, customerId: i.customerId ?? null, at: soldAt });
  const cashier = await db.find('Users', i.cashierId), shift = await repo.shiftAt(db, t.id, soldAt), late = shift?.status === 'CLOSED';
  const sale = await createSale(db, storeId, { items: i.items, customerId: i.customerId, orderDiscount: i.orderDiscount, buyer: i.buyer, payments: i.payments, terminalId: t.id, note: i.note, clientRef: i.clientRef },
    { channel: 'OFFLINE', offers, offline: { number: i.number, fiscalYear: fy.label, soldAt, total: i.total, cashier: cashier ? { id: cashier.id, name: cashier.name } : null, shift: late ? null : shift ?? null } });
  const expected = await claimOffline(db, entity.id, series, fy.short, i.seq);

  const found: [string, unknown][] = [], add = (type: string, detail: unknown) => found.push([type, detail]);
  const lines = await repo.saleLines(db, sale.saleId), dp = pack.currency.decimals;
  const low = await repo.below(db, (await db.get('Sales', sale.saleId)).warehouseId, [...new Set(i.items.map((x) => x.variantId))]);
  if (low.length) add('NEGATIVE_STOCK', { items: low.map((x) => ({ sku: x.sku, title: x.title, available: x.available })) });
  const repriced = lines.filter((l) => !D(l.unitPrice).eq(l.listPrice)); if (repriced.length) add('PRICE', { items: repriced.map((l) => ({ sku: l.sku, title: l.title, sold: l.unitPrice, list: l.listPrice })) });
  const own = D(sale.discount), byOffers = (await db.get('Sales', sale.saleId)).snapshot.offers.reduce((a: any, o: any) => a.plus(o.amount), D(0)), manual = own.minus(byOffers), pct = D(sale.subtotal).gt(0) ? manual.div(sale.subtotal).times(100) : D(0), limit = (await getSettings(db)).pos.maxDiscountPct;
  if (pct.gt(limit) && !(cashier && (await auth.grants(db, cashier.id)).some((g) => g.permission === 'pos.approve' && (g.storeId === null || g.storeId === storeId)))) add('DISCOUNT', { percent: pct.toFixed(1), limit });
  if (doubtful.length) add('OFFER', { offers: doubtful });
  const allCash = i.payments.length > 0 && i.payments.every((p) => pack.tenders.find((x) => x.code === p.method)?.kind === 'CASH'), owed = allCash && pack.cashRounding.applies === 'CASH' ? roundToIncrement(sale.computedTotal, pack.cashRounding.increment) : D(sale.computedTotal);
  if (!owed.eq(i.total)) add('TOTAL', { charged: i.total, expected: owed.toFixed(dp) });
  if (D(sale.credit).gt(0)) add('UNDERPAID', { short: sale.credit });
  if (i.seq > expected) add('NUMBER_GAP', { from: expected, to: i.seq - 1, series });
  if (late && i.payments.some((p) => pack.tenders.find((x) => x.code === p.method)?.kind === 'CASH')) add('SHIFT_CLOSED', { closedAt: shift!.closedAt });
  if (early) add('CLOCK', { till: i.soldAt, received: new Date(now).toISOString() });
  for (const [Type, d] of found) await db.insert('SyncExceptions', { StoreId: storeId, TerminalId: t.id, ClientRef: i.clientRef, SaleId: sale.saleId, Number: i.number, Type, DetailJson: JSON.stringify(d) });

  const held = await repo.rejectedByRef(db, i.clientRef); if (held?.status === 'OPEN') await settle(db, held.id, 'Recorded on a later try');
  await db.audit('OFFLINE_SYNC', 'Sales', sale.saleId, { after: { number: i.number, soldAt: i.soldAt, cashier: cashier?.name, exceptions: found.map((x) => x[0]) }, storeId });
  if (found.length) await db.emit('sale.exception', { ref: i.clientRef, number: i.number, storeId, types: found.map((x) => x[0]) });
  return { status: 'RECORDED', saleId: sale.saleId, number: i.number, exceptions: found.map((x) => x[0]) };
}
const settle = (db: Uow, id: number, note: string) => db.transition('SyncExceptions', id, ['OPEN'], 'RESOLVED', { Note: note, ResolvedBy: db.ctx.userId, ResolvedByName: db.ctx.userName, ResolvedAt: new Date() });

export async function exception(db: Uow, id: number) { const x = await db.get('SyncExceptions', id, 'Exception'); requirePerm(db.ctx, 'shifts.manage', x.storeId); return x; }
export async function resolve(db: Uow, id: number, note: string) { const x = await exception(db, id); await settle(db, id, note); await db.audit('RESOLVE', 'SyncExceptions', id, { after: { type: x.type, number: x.number, note }, storeId: x.storeId }); }
/** Tries again to book a sale that was held back, once its cause is put right. */
export async function retry(ctx: Ctx, id: number): Promise<SyncResult> {
  const x = await withTenant(ctx, (db) => exception(db, id));
  if (x.type !== 'REJECTED' || x.status !== 'OPEN') throw rule('NOTHING_TO_RETRY', 'This sale is not waiting to be recorded');
  const r = await sync({ ...ctx, storeId: x.storeId }, x.payload);
  if (r.status === 'NEEDS_ATTENTION') { const y = await withTenant(ctx, (db) => exception(db, id)); throw rule(y.detail.code, `It still cannot be recorded. ${y.detail.reason}`); }
  return r;
}
