import { D, sum, type Discount } from '@rf/shared';
import { requirePerm } from '../../shared/context';
import { notFound, rule } from '../../shared/errors';
import type { Row, Uow } from '../../shared/uow';
import { storeContext } from '../countries/countries.service';
import { post } from '../finance/posting.service';
import { moveStock } from '../inventory/stock.service';
import { getSettings } from '../settings/settings.service';
import { price, type CartRequest } from './pricing.service';
import { promise } from '../promotions/promotions.service';
import * as loyalty from '../marketing/loyalty.service';
import * as repo from './sales.repo';
import { TENDER_ACCOUNT, createSale, settle, type PaymentInput } from './sales.service';
import { shiftFor, terminalOf } from './shifts.service';

export interface OrderInput extends CartRequest { customerId: number; fulfilment: 'PICKUP' | 'DELIVERY'; contactName?: string | null; contactPhone?: string | null; address?: string | null; promisedAt?: string | null; note?: string | null; payments?: PaymentInput[]; terminalId?: number | null; channel?: string; externalRef?: string | null; /** Set for orders from the online shop. */ web?: { shopId: number; token: string; email: string | null; payOnDelivery: boolean; holdHours?: number; claim?: { method: string; reference: string } | null; giftNote?: string | null } }
export async function createOrder(db: Uow, storeId: number, i: OrderInput, approver: { id: number } | null) {
  requirePerm(db.ctx, 'orders.write', storeId);
  const p = await price(db, storeId, i);
  if (p.needsApproval.length && !approver) throw rule('APPROVAL_REQUIRED', p.needsApproval[0], { reasons: p.needsApproval });
  if (i.fulfilment === 'DELIVERY' && !i.address) throw rule('ADDRESS_REQUIRED', 'Enter the delivery address');
  const hold = new Date(Date.now() + (i.web?.holdHours ?? (await getSettings(db)).stock.orderHoldHours) * 3600e3), c = p.cart;
  await promise(db, c.appliedOffers, i.customerId);
  const id = await db.insert('Orders', { Number: await db.nextNumber('ORD'), LegalEntityId: p.entity.id, StoreId: storeId, WarehouseId: p.store.defaultWarehouseId, CustomerId: i.customerId, Channel: i.channel ?? 'STORE', ExternalRef: i.externalRef, Fulfilment: i.fulfilment, ContactName: i.contactName ?? p.customer!.name, ContactPhone: i.contactPhone ?? p.customer!.phone, Address: i.address,
    JurisdictionsJson: i.jurisdictions?.length ? JSON.stringify(i.jurisdictions) : null, TaxRegion: i.buyer?.region, PromisedAt: i.promisedAt, HoldUntil: hold, CurrencyCode: p.pack.currency.code, OrderDiscountJson: i.orderDiscount ? JSON.stringify(i.orderDiscount) : null, OffersJson: JSON.stringify(p.offers.filter((o) => c.appliedOffers.some((a) => a.id === o.id))),
    Subtotal: c.subtotal, Discount: c.discount, Tax: c.tax, Total: c.total, Note: i.note, CreatedBy: db.ctx.userId,
    ...(i.web ? { ShopId: i.web.shopId, PublicToken: i.web.token, PayOnDelivery: i.web.payOnDelivery, ContactEmail: i.web.email, PaymentClaimJson: i.web.claim ? JSON.stringify(i.web.claim) : null, GiftNote: i.web.giftNote } : {}) });
  await db.insertMany('OrderLines', i.items.map((x, n) => ({ OrderId: id, VariantId: x.variantId, Quantity: x.quantity, UnitPrice: x.unitPrice ?? p.rows[n].price, DiscountJson: x.discount ? JSON.stringify(x.discount) : null, Total: c.lines[n].total })));
  await moveStock(db, { reason: 'RESERVE', type: 'Order', id }, i.items.filter((_, n) => p.rows[n].trackStock).map((x) => ({ warehouseId: p.store.defaultWarehouseId, variantId: x.variantId, bucket: 'RESERVED', qty: x.quantity })));
  await db.history('Orders', id, null, 'CONFIRMED');
  await db.audit('CREATE', 'Orders', id, { after: { total: c.total, items: i.items.length, channel: i.channel ?? 'STORE' }, storeId });
  if (i.payments?.length) await pay(db, id, { payments: i.payments, terminalId: i.terminalId });
  await db.emit('order.created', { orderId: id, storeId });
  return { id, number: (await db.get('Orders', id)).number, total: c.total.toFixed(4), currency: p.pack.currency.code };
}
/** Before the invoice exists the money is a deposit; afterwards it settles what the customer owes (cash on delivery). */
export async function pay(db: Uow, id: number, i: { payments: PaymentInput[]; terminalId?: number | null }) {
  const o = await locked(db, id), c = await storeContext(db, o.storeId);
  if (o.status === 'CANCELLED') throw rule('ORDER_CANCELLED', 'This order was cancelled');
  const due = D(o.total).minus(o.paidTotal);
  if (due.lte(0)) throw rule('ALREADY_PAID', 'This order is already paid');
  const { tenders, change } = settle(c.pack, i.payments, due, !o.saleId && !o.pointsRedeemed);
  if (!tenders.length) throw rule('BAD_AMOUNT', 'Enter an amount above zero');
  if (i.terminalId) await terminalOf(db, i.terminalId, o.storeId);
  const shift = await shiftFor(db, i.terminalId, tenders.some((t) => t.kind === 'CASH') && (await getSettings(db)).pos.requireShift), amount = sum(tenders.map((t) => t.amount));
  const points = tenders.find((t) => t.kind === 'POINTS'); let spent = 0;
  if (points) { const member = await loyalty.open(db, o.legalEntityId, o.customerId); spent = await loyalty.redeemable(db, member, points.amount, D(o.total)); await loyalty.onOrder(db, member!, spent, o.number); }
  await db.insertMany('Payments', tenders.map((t) => ({ StoreId: o.storeId, SaleId: o.saleId, OrderId: id, ShiftId: shift?.id ?? null, TenderCode: t.code, Kind: t.kind, Amount: t.amount, Reference: t.reference, ActorId: db.ctx.userId })));
  await db.update('Orders', id, { PaidTotal: D(o.paidTotal).plus(amount), PointsRedeemed: spent || undefined });
  await post(db, { entityId: o.legalEntityId, storeId: o.storeId, date: c.today, sourceType: 'OrderPayment', sourceId: id, memo: o.number, lines: [...tenders.map((t) => ({ account: TENDER_ACCOUNT[t.kind], debit: t.amount })), o.saleId ? { account: 'AR', credit: amount, party: { type: 'CUSTOMER' as const, id: o.customerId } } : { account: 'DEPOSITS', credit: amount }] });
  await db.audit('PAYMENT', 'Orders', id, { after: { amount, methods: tenders.map((t) => t.code) }, storeId: o.storeId });
  return { paid: D(o.paidTotal).plus(amount).toFixed(4), due: due.minus(amount).toFixed(4), change: change.toFixed(4) };
}
async function locked(db: Uow, id: number): Promise<Row> { const o = await repo.lockOrder(db, id); if (!o) throw notFound('Order'); requirePerm(db.ctx, 'orders.write', o.storeId); return o; }
async function invoice(db: Uow, o: Row, i: { payments?: PaymentInput[]; terminalId?: number | null }, credit: boolean) {
  const lines = await repo.orderLines(db, o.id);
  const s = await createSale(db, o.storeId, { items: lines.map((l) => ({ variantId: l.variantId, quantity: l.quantity, unitPrice: String(Number(l.unitPrice)), discount: l.discount as Discount | null })), customerId: o.customerId, orderDiscount: o.orderDiscount, jurisdictions: o.jurisdictions, buyer: { name: o.contactName, phone: o.contactPhone, address: o.address, region: o.taxRegion }, payments: i.payments ?? [], credit, terminalId: i.terminalId, note: o.number }, { channel: 'ORDER', order: o, offers: o.offers });
  await db.update('Orders', o.id, { SaleId: s.saleId, PaidTotal: s.paid, Total: s.total });
  return s;
}
export async function act(db: Uow, id: number, i: { action: 'pack' | 'ship' | 'complete' | 'cancel'; payments?: PaymentInput[]; terminalId?: number | null; courier?: string | null; trackingNo?: string | null; note?: string | null }): Promise<Row> {
  const o = await locked(db, id); let sale: Row | null = null; if (i.terminalId) await terminalOf(db, i.terminalId, o.storeId);
  const go = async (from: string[], to: string, extra = {}) => { await db.transition('Orders', id, from, to, extra, i.note); await db.audit(i.action.toUpperCase(), 'Orders', id, { storeId: o.storeId }); await db.emit('order.status', { orderId: id, status: to }); };
  if (i.action === 'pack') await go(['CONFIRMED'], 'PACKED');
  else if (i.action === 'ship') {
    if (o.fulfilment !== 'DELIVERY') throw rule('PICKUP_ORDER', 'Pickup orders are completed when the customer collects them');
    await go(['CONFIRMED', 'PACKED'], 'SHIPPED', { Courier: i.courier ?? null, TrackingNo: i.trackingNo ?? null });
    sale = await invoice(db, o, {}, true); // the invoice travels with the goods; any balance is collected on delivery
  } else if (i.action === 'complete') {
    if (o.fulfilment === 'DELIVERY') {
      if (o.status === 'SHIPPED' && i.payments?.length) await pay(db, id, { payments: i.payments, terminalId: i.terminalId });
      const now = await db.get('Orders', id);
      if (D(now.paidTotal).lt(now.total)) throw rule('PAYMENT_SHORT', 'Record the payment collected on delivery first', { short: D(now.total).minus(now.paidTotal).toFixed(4) });
      await go(['SHIPPED'], 'COMPLETED');
    } else { await go(['CONFIRMED', 'PACKED'], 'COMPLETED'); sale = await invoice(db, o, i, false); }
  } else {
    await go(['CONFIRMED', 'PACKED'], 'CANCELLED');
    await moveStock(db, { reason: 'RELEASE', type: 'Order', id, note: i.note }, (await repo.orderLines(db, id)).filter((l) => l.trackStock).map((l) => ({ warehouseId: o.warehouseId, variantId: l.variantId, bucket: 'RESERVED', qty: D(l.quantity).neg() })));
    const paid = (await repo.orderPayments(db, id)).filter((p) => p.status === 'CAPTURED');
    if (paid.length) {
      const c = await storeContext(db, o.storeId), shift = await shiftFor(db, i.terminalId, paid.some((p) => p.kind === 'CASH') && (await getSettings(db)).pos.requireShift);
      for (const p of paid) { await repo.addRefunded(db, p.id, D(p.amount)); await db.insert('Refunds', { StoreId: o.storeId, OrderId: id, ShiftId: shift?.id ?? null, PaymentId: p.id, TenderCode: p.tenderCode, Kind: p.kind, Amount: p.amount, ActorId: db.ctx.userId }); }
      await post(db, { entityId: o.legalEntityId, storeId: o.storeId, date: c.today, sourceType: 'OrderRefund', sourceId: id, memo: o.number, lines: [{ account: 'DEPOSITS', debit: sum(paid.map((p) => p.amount)) }, ...paid.map((p) => ({ account: TENDER_ACCOUNT[p.kind], credit: p.amount })), ...await loyalty.onOrderCancelled(db, o, sum(paid.filter((p) => p.kind === 'POINTS').map((p) => p.amount)))] });
    }
  }
  return { id, status: (await db.get('Orders', id)).status, sale };
}
export const lines = repo.orderLines;
export async function detail(db: Uow, id: number) {
  const o = await db.get('Orders', id, 'Order'); requirePerm(db.ctx, 'orders.read', o.storeId);
  return { ...o, customer: o.customerId ? await db.find('Customers', o.customerId).then((c) => ({ id: c!.id, name: c!.name, phone: c!.phone })) : null, lines: await repo.orderLines(db, id), payments: await repo.orderPayments(db, id), history: await repo.history(db, 'Orders', id) };
}
/** Frees stock held by unpaid orders nobody collected. */
export async function expireOrders(db: Uow) { let n = 0; for (const o of await repo.expired(db)) { await act(db, o.id, { action: 'cancel', note: 'Hold expired without payment' }); n++; } return n; }
