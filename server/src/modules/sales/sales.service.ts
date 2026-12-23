import { D, addDays, amountInWords, formatBikramSambat, localHour, round, sum, type CountryPack, type Decimal, type InvoiceDocument, type Offer } from '@rf/shared';
import { can, requirePerm } from '../../shared/context';
import { conflict, notFound, rule } from '../../shared/errors';
import type { Row, Uow } from '../../shared/uow';
import { nextTaxNumber, type EntityContext } from '../countries/countries.service';
import * as customers from '../customers/customers.repo';
import { post, type PostLine } from '../finance/posting.service';
import * as loyalty from '../marketing/loyalty.service';
import { averageCosts, moveStock, type Move } from '../inventory/stock.service';
import { redeem } from '../promotions/promotions.service';
import { getSettings } from '../settings/settings.service';
import { price, type CartRequest, type Priced } from './pricing.service';
import * as repo from './sales.repo';
import { shiftFor, terminalOf } from './shifts.service';

export interface PaymentInput { method: string; amount: string; reference?: string | null }
export interface CheckoutInput extends CartRequest { terminalId?: number | null; payments: PaymentInput[]; credit?: boolean; note?: string | null; clientRef?: string | null }
export interface SaleOptions {
  channel?: 'POS' | 'ORDER' | 'OFFLINE' | 'API'; approvedBy?: { id: number; name: string } | null;
  /** Fulfilling an order: stock is already reserved, prices and offers are already agreed, deposits already taken. */
  order?: Row; offers?: Offer[];
  /** Only for demo data: sell as of an earlier moment. No route passes this. */
  at?: Date;
  /** A sale that already happened on a till without a connection. */
  offline?: { number: string; fiscalYear: string; soldAt: Date; total: string; cashier?: { id: number; name: string } };
}
export const TENDER_ACCOUNT: Record<string, string> = { CASH: 'CASH', CARD: 'CARD', WALLET: 'WALLET', BANK: 'BANK', POINTS: 'LOYALTY', CREDIT: 'AR' };
export interface Tender { code: string; label: string; kind: string; amount: Decimal; reference: string | null }

/** Checks tenders against the total. Only cash may exceed what is due; the rest comes back as change. */
export function settle(pack: CountryPack, payments: PaymentInput[], due: Decimal, points = false): { tenders: Tender[]; paid: Decimal; change: Decimal; short: Decimal } {
  const list = payments.map((p): Tender => {
    const t = points && p.method === 'POINTS' ? loyalty.POINTS : pack.tenders.find((x) => x.code === p.method);
    if (!t) throw rule('UNKNOWN_TENDER', `${p.method} is not accepted here`);
    if (D(p.amount).decimalPlaces() > pack.currency.decimals) throw rule('BAD_AMOUNT', `${pack.currency.code} amounts use ${pack.currency.decimals} decimals`);
    return { code: t.code, label: t.label, kind: t.kind, amount: D(p.amount), reference: p.reference ?? null };
  }).filter((t) => t.amount.gt(0));
  const paid = sum(list.map((t) => t.amount));
  let change = paid.minus(due);
  if (change.lte(0)) return { tenders: list, paid, change: D(0), short: change.neg() };
  let left = change;
  for (const t of list.filter((x) => x.kind === 'CASH')) { const cut = left.lt(t.amount) ? left : t.amount; t.amount = t.amount.minus(cut); left = left.minus(cut); }
  if (left.gt(0)) throw rule('OVERPAID', 'Only cash can be more than the amount due. Card, wallet and points payments cannot be more than the amount due');
  return { tenders: list.filter((t) => t.amount.gt(0)), paid, change, short: D(0) };
}

/** The single way a sale is made: POS, order fulfilment, offline sync and the public API all end here, in one transaction. */
export async function createSale(db: Uow, storeId: number, i: CheckoutInput, o: SaleOptions = {}): Promise<Row> {
  const channel = o.channel ?? 'POS', committed = !!(o.order || o.offline), at = o.offline?.soldAt ?? o.at ?? new Date();
  if (channel === 'POS') requirePerm(db.ctx, 'pos.sell', storeId);
  const settings = await getSettings(db);
  const terminal = i.terminalId ? await terminalOf(db, i.terminalId, storeId) : null;
  if (channel === 'POS' && !terminal) throw rule('TERMINAL_REQUIRED', 'Choose a terminal');
  const p = await price(db, storeId, i, { at, offers: o.offers, committed });
  if (p.needsApproval.length && !o.approvedBy) throw rule('APPROVAL_REQUIRED', p.needsApproval[0], { reasons: p.needsApproval });
  const { pack, entity, store, cart, customer } = p;

  // What is due. Rounding to a coin applies when the whole sale is settled in cash.
  const deposits = o.order ? (await repo.orderPayments(db, o.order.id)).filter((x) => x.status === 'CAPTURED').map((x): Row => ({ ...x, left: D(x.amount).minus(x.refundedAmount) })).filter((x) => x.left.gt(0)) : [];
  const deposit = sum(deposits.map((d) => d.left as Decimal));
  const kinds = i.payments.filter((x) => D(x.amount).gt(0)).map((x) => pack.tenders.find((t) => t.code === x.method)?.kind);
  const allCash = kinds.length > 0 && kinds.every((k) => k === 'CASH') && !i.credit && deposit.isZero();
  const total = o.offline ? D(o.offline.total) : allCash ? p.cashTotal : cart.total, exact = cart.total.minus(cart.roundOff), roundOff = total.minus(exact);
  const { tenders, change, short } = settle(pack, i.payments, total.minus(deposit), !o.offline);
  const member = await loyalty.open(db, entity.id, customer?.id ?? null), inPoints = sum(tenders.filter((t) => t.kind === 'POINTS').map((t) => t.amount));
  const redeemed = await loyalty.redeemable(db, member, inPoints, total), pointsEarned = loyalty.earned(member, cart.taxable, total, inPoints);
  if (short.gt(0) && !i.credit && !o.offline) throw rule('PAYMENT_SHORT', `${pack.currency.symbol} ${short.toFixed(pack.currency.decimals)} is still to be paid`, { short: short.toFixed(4) });
  if (short.gt(0) && !customer) throw rule('CUSTOMER_REQUIRED', 'Add a customer to sell on credit');
  if (short.gt(0) && !committed) {
    requirePerm(db.ctx, 'pos.credit_sale', storeId);
    const c = (await customers.lock(db, customer!.id))!, owes = D(await repo.receivable(db, entity.id, c.id));
    if (owes.plus(short).gt(c.creditLimit)) throw rule('CREDIT_LIMIT', `This would take ${c.name} above the credit limit`, { limit: c.creditLimit, owes: owes.toFixed(4), requested: short.toFixed(4) });
  }
  const buyer = buyerOf(i, customer);
  if (pack.buyerDetailsAbove !== null && total.gt(pack.buyerDetailsAbove) && !committed && !(buyer?.name && buyer.address)) throw rule('BUYER_DETAILS_REQUIRED', `Sales above ${pack.currency.symbol} ${pack.buyerDetailsAbove} need the buyer’s name and address`);

  const shift = channel === 'POS' ? await shiftFor(db, terminal!.id, settings.pos.requireShift) : o.offline ? null : await shiftFor(db, terminal?.id, tenders.some((t) => t.kind === 'CASH') && settings.pos.requireShift);
  const { number, fiscalYear } = o.offline ?? await nextTaxNumber(db, p, 'INVOICE', `${store.code}${channel === 'POS' ? terminal!.code : ''}`, p.today);
  const warehouseId = o.order?.warehouseId ?? store.defaultWarehouseId;
  const costs = await averageCosts(db, entity.id, [...new Set(i.items.map((x) => x.variantId))]);
  const unitCost = i.items.map((x, n) => (p.rows[n].trackStock ? D(costs.get(x.variantId) ?? 0) : D(0))), lineCost = i.items.map((x, n) => round(unitCost[n].times(x.quantity), 4)), costTotal = sum(lineCost);
  const cashier = o.offline?.cashier ?? { id: db.ctx.userId, name: db.ctx.userName };
  const doc = invoiceDocument(p, { number, fiscalYear, at, total, roundOff, buyer, terminal, cashier: cashier.name, tenders: [...deposits.map((d) => ({ code: d.tenderCode, label: `${d.tenderCode} (deposit)`, kind: d.kind, amount: d.left, reference: d.reference })), ...tenders], change, credit: short, items: i.items, note: i.note ?? null });
  if (member) doc.loyalty = { earned: pointsEarned, redeemed, balance: member.account.points - redeemed + pointsEarned };

  const saleId = await db.insert('Sales', { Number: number, LegalEntityId: entity.id, StoreId: storeId, WarehouseId: warehouseId, TerminalId: terminal?.id, ShiftId: shift?.id, OrderId: o.order?.id, CustomerId: customer?.id, CashierId: cashier.id, CashierName: cashier.name, Channel: channel,
    BusinessDate: p.today, SoldAt: at, LocalHour: localHour(at, store.timezone), FiscalYear: fiscalYear, CurrencyCode: pack.currency.code, CountryCode: entity.countryCode, PackVersion: entity.packVersion, Subtotal: cart.subtotal, Discount: cart.discount, Taxable: cart.taxable, Tax: cart.tax, RoundOff: roundOff, Total: total,
    Paid: total.minus(short), ChangeDue: change, CreditAmount: short, CostTotal: costTotal, PointsEarned: pointsEarned, PointsRedeemed: redeemed, TaxExempt: p.exempt, SnapshotJson: JSON.stringify(doc), ApprovedBy: o.approvedBy?.id, ClientRef: i.clientRef, Note: i.note });
  await db.insertMany('SaleLines', i.items.map((x, n) => {
    const v = p.rows[n], l = cart.lines[n], days = v.returnableDays ?? settings.returns.windowDays;
    return { SaleId: saleId, LineNumber: n + 1, VariantId: x.variantId, ProductId: v.productId, SKU: v.sku, Title: v.title, VariantName: v.name, HsCode: v.hsCode, Unit: v.unit, Quantity: D(x.quantity), ListPrice: v.price ?? x.unitPrice ?? 0, UnitPrice: D(x.unitPrice ?? v.price ?? 0), Gross: l.gross, LineDiscount: l.lineDiscount, OrderDiscount: l.orderDiscount,
      Taxable: l.taxable, Tax: l.tax, Total: l.total, TaxCode: v.taxCode, ComponentsJson: JSON.stringify(l.components), UnitCost: unitCost[n], TrackStock: v.trackStock, ReturnUntil: addDays(p.today, days > 0 ? days : -1) };
  }));
  await recordTaxes(db, { entityId: entity.id, storeId, docType: 'SALE', docId: saleId, date: p.today }, i.items.map((_, n) => ({ taxCode: p.rows[n].taxCode, components: cart.lines[n].components })), 1);
  await db.insertMany('Payments', tenders.map((t) => ({ StoreId: storeId, SaleId: saleId, OrderId: o.order?.id ?? null, ShiftId: shift?.id ?? null, TenderCode: t.code, Kind: t.kind, Amount: t.amount, Reference: t.reference, ActorId: db.ctx.userId })));
  if (deposits.length) await repo.attachPayments(db, o.order!.id, saleId);
  await loyalty.onSale(db, member, saleId, redeemed, pointsEarned);
  await redeem(db, saleId, customer?.id ?? null, cart.appliedOffers, committed);

  const moves: Move[] = i.items.flatMap((x, n) => {
    if (!p.rows[n].trackStock) return [];
    const m: Move = { warehouseId, variantId: x.variantId, bucket: 'ONHAND', qty: D(x.quantity).neg(), unitCost: unitCost[n], force: !!o.offline };
    return o.order ? [{ ...m, bucket: 'RESERVED' as const }, m] : [m];
  });
  await moveStock(db, { reason: 'SALE', type: 'Sale', id: saleId }, moves);

  // Discounts are shown separately from sales, both without tax.
  let grossEx = D(0);
  for (const l of cart.lines) grossEx = grossEx.plus(l.net.isZero() ? 0 : round(l.gross.times(l.taxable).div(l.net), 4));
  const lines: PostLine[] = [
    ...tenders.map((t) => ({ account: TENDER_ACCOUNT[t.kind], debit: t.amount })), { account: 'DEPOSITS', debit: deposit },
    { account: 'AR', debit: short, party: customer ? { type: 'CUSTOMER' as const, id: customer.id } : null },
    { account: 'DISCOUNTS', debit: grossEx.minus(cart.taxable) }, { account: 'SALES', credit: grossEx }, { account: 'OUTPUT_TAX', credit: cart.tax }, { account: 'ROUNDING', credit: roundOff },
    { account: 'COGS', debit: costTotal }, { account: 'INVENTORY', credit: costTotal }, ...loyalty.saleLines(member, pointsEarned),
  ];
  await post(db, { entityId: entity.id, storeId, date: p.today, sourceType: 'Sale', sourceId: saleId, memo: number, shiftIfClosed: committed, lines });
  await db.audit('CREATE', 'Sales', saleId, { after: { number, total, items: i.items.length, payments: tenders.map((t) => ({ method: t.code, amount: t.amount })), credit: short, approvedBy: o.approvedBy?.name, reasons: p.needsApproval }, storeId });
  await db.emit('sale.completed', { saleId, storeId, customerId: customer?.id ?? null });
  return { id: saleId, saleId, number, invoiceNumber: number, status: 'COMPLETED', subtotal: cart.subtotal.toFixed(4), discount: cart.discount.toFixed(4), tax: cart.tax.toFixed(4), total: total.toFixed(4), paid: total.minus(short).toFixed(4), change: change.toFixed(4), credit: short.toFixed(4), paymentStatus: short.gt(0) ? (short.eq(total) ? 'UNPAID' : 'PARTIAL') : 'PAID', currency: pack.currency.code, computedTotal: cart.total.toFixed(4), loyalty: doc.loyalty ?? null };
}

const buyerOf = (i: CartRequest, c: Row | null) => (c || i.buyer?.name || i.buyer?.taxRegNo ? { name: i.buyer?.name ?? c?.name ?? null, phone: i.buyer?.phone ?? c?.phone ?? null, address: i.buyer?.address ?? null, taxRegNo: i.buyer?.taxRegNo ?? c?.taxRegNo ?? null, certificate: c?.taxExempt ? c.exemptCertificate : null } : null);
const rates = (components: { rate: string }[]) => (components.length ? components.map((c) => Number(c.rate)).filter((r, n, all) => r > 0 || all.length === 1).join(' + ') : '0');
export const localDate = (pack: CountryPack, date: string) => (pack.invoice.showLocalDate && pack.fiscalYear.calendar === 'BIKRAM_SAMBAT' ? formatBikramSambat(date) : null);
export function documentHeader(c: EntityContext, o: { at: Date; fiscalYear: string; terminal: Row | null; cashier: string | null }) {
  const { pack, entity, store } = c;
  return { issuedAt: o.at.toISOString(), businessDate: c.today, localDate: localDate(pack, c.today), fiscalYear: o.fiscalYear, timezone: store.timezone as string, currency: pack.currency, taxName: pack.taxName, pricesIncludeTax: pack.pricesIncludeTax, layout: pack.invoice,
    seller: { name: entity.name, address: entity.address, phone: entity.phone, email: entity.email, taxIdLabel: pack.taxId.label, taxRegNo: entity.taxRegNo }, store: { code: store.code, name: store.name, address: store.address, phone: store.phone }, terminal: o.terminal?.code ?? null, cashier: o.cashier };
}
function invoiceDocument(p: Priced, o: { number: string; fiscalYear: string; at: Date; total: Decimal; roundOff: Decimal; buyer: InvoiceDocument['buyer']; terminal: Row | null; cashier: string | null; tenders: Tender[]; change: Decimal; credit: Decimal; items: CheckoutInput['items']; note: string | null }): InvoiceDocument {
  const { cart, pack } = p, dp = pack.currency.decimals, m = (v: Decimal) => v.toFixed(dp);
  return { kind: 'INVOICE', number: o.number, originalNumber: null, originalDate: null, reason: null, ...documentHeader(p, o), buyer: o.buyer,
    lines: cart.lines.map((l, n) => ({ sn: n + 1, sku: p.rows[n].sku, description: [p.rows[n].title, p.rows[n].name].filter(Boolean).join(' – '), hsCode: p.rows[n].hsCode, unit: p.rows[n].unit, quantity: String(Number(o.items[n].quantity)), unitPrice: D(o.items[n].unitPrice ?? p.rows[n].price ?? 0).toFixed(dp), discount: m(l.lineDiscount.plus(l.orderDiscount)), taxable: m(l.taxable), taxRate: rates(l.components), tax: m(l.tax), total: m(l.total) })),
    offers: cart.appliedOffers.map((a) => ({ code: a.code, name: a.name, amount: m(a.amount) })), subtotal: m(cart.subtotal), discount: m(cart.discount), taxable: m(cart.taxable), tax: m(cart.tax), roundOff: m(o.roundOff), total: m(o.total),
    taxSummary: cart.taxSummary.map((t) => ({ label: t.label, rate: t.rate, taxable: m(t.taxable), amount: m(t.amount) })), payments: o.tenders.map((t) => ({ label: t.label, amount: m(t.kind === 'CASH' ? t.amount.plus(o.change) : t.amount), reference: t.reference })), paid: m(o.total.minus(o.credit)), change: m(o.change), credit: m(o.credit),
    amountInWords: pack.invoice.showAmountInWords ? amountInWords(o.total, pack.currency.major, pack.currency.minor, pack.currency) : null, note: o.note };
}
export async function recordTaxes(db: Uow, d: { entityId: number; storeId: number; docType: 'SALE' | 'RETURN'; docId: number; date: string }, lines: { taxCode: string; components: { component: string; label: string; jurisdiction: string | null; rate: string; taxable: Decimal; amount: Decimal }[] }[], sign: 1 | -1) {
  const m = new Map<string, any>();
  for (const l of lines) for (const c of l.components) {
    const k = `${l.taxCode}|${c.component}|${c.jurisdiction ?? ''}|${c.rate}`, cur = m.get(k) ?? { TaxCode: l.taxCode, Component: c.component, Label: c.label, Jurisdiction: c.jurisdiction, Rate: c.rate, Taxable: D(0), Amount: D(0) };
    cur.Taxable = cur.Taxable.plus(D(c.taxable).times(sign)); cur.Amount = cur.Amount.plus(D(c.amount).times(sign)); m.set(k, cur);
  }
  await db.insertMany('DocumentTaxes', [...m.values()].map((v) => ({ LegalEntityId: d.entityId, StoreId: d.storeId, DocType: d.docType, DocId: d.docId, BusinessDate: d.date, ...v })));
}

export async function sale(db: Uow, id: number) {
  const s = await db.get('Sales', id, 'Sale'); requirePerm(db.ctx, can(db.ctx, 'sales.read') ? 'sales.read' : 'pos.sell', s.storeId);
  const { snapshot, ...rest } = s, lines = await repo.saleLines(db, id);
  if (!can(db.ctx, 'pricing.cost')) { delete rest.costTotal; lines.forEach((l) => delete l.unitCost); }
  return { ...rest, storeName: snapshot.store.name, customer: s.customerId ? { id: s.customerId, name: snapshot.buyer?.name ?? null } : null, buyer: snapshot.buyer, currency: snapshot.currency, lines, payments: await repo.payments(db, id), returns: await repo.returnsOf(db, id) };
}
/** Printing never creates anything except a count, so a reprint can be marked as a copy. */
export async function printSale(db: Uow, id: number) {
  const s = await db.get('Sales', id, 'Sale'); requirePerm(db.ctx, can(db.ctx, 'sales.read') ? 'sales.read' : 'pos.sell', s.storeId);
  const n = await repo.countPrint(db, id);
  if (n > 1) await db.audit('REPRINT', 'Sales', id, { after: { copy: n - 1 }, storeId: s.storeId });
  return { document: s.snapshot as InvoiceDocument, copy: n - 1, label: n > 1 ? s.snapshot.layout.reprintLabel : null };
}
export async function findByNumber(db: Uow, number: string) { const r = await repo.byNumber(db, number); if (!r.length) throw notFound('Invoice'); return r; }
export function assertNew(s: Row | undefined) { if (s) throw conflict('This sale was already recorded', 'DUPLICATE_SALE', { saleId: s.id, number: s.number }); }
