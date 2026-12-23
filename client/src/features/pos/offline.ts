import { D, businessDate, fiscalYearOf, formatDocumentNumber, invoiceDocument, priceCart, roundToIncrement, splitTenders, sum, type InvoiceDocument, type PricedCart } from '@rf/shared';
import type { Item, Kit } from '@/services/offline-store';
import type { Cart } from './cart';
import type { Quote } from './Pos';

/** Selling without a server. Prices and tax come from the same shared code the server runs, on the data it last sent. */
export interface Rights { boss: boolean; discount: boolean; override: boolean }
interface Local extends Quote { priced: PricedCart; rows: Item[]; at: Date }
export function localQuote(kit: Kit, cart: Cart, may: Rights, at = new Date()): Local {
  const { bundle: b } = kit, { pack } = b, known = new Map(kit.items.map((i) => [i.variantId, i])), rows = cart.items.map((i) => { const v = known.get(i.variantId); if (!v) throw new Error(`${i.title} is not on this till yet. It needs a connection.`); return v; });
  const live = b.offers.filter((o) => Date.parse(o.startsAt) <= at.getTime() && (!o.endsAt || Date.parse(o.endsAt) > at.getTime())), offers = [...live.filter((o) => o.isAutomatic), ...cart.coupons.map((c) => { const o = live.find((x) => x.code === c); if (!o) throw new Error(`Coupon ${c} cannot be checked without a connection.`); return o; })].filter((o, n, all) => all.findIndex((x) => x.id === o.id) === n);
  const items = cart.items.map((i, n) => ({ ...i, unit_: D(i.unitPrice ?? rows[n].price ?? i.price).toFixed(pack.currency.decimals) }));
  const priced = priceCart({ lines: items.map((i, n) => ({ variantId: i.variantId, productId: rows[n].productId, categoryIds: rows[n].categoryIds, quantity: i.quantity, unitPrice: i.unit_, taxCode: rows[n].taxCode, discount: i.discount })), offers, orderDiscount: cart.orderDiscount, roundingIncrement: pack.cashRounding.applies === 'ALL' ? pack.cashRounding.increment : undefined,
    tax: { ...b.tax, pricesIncludeTax: pack.pricesIncludeTax, rounding: pack.taxRounding, date: businessDate(at, b.store.timezone), decimals: pack.currency.decimals, interRegion: false, exempt: !!cart.customer?.taxExempt, jurisdictions: b.store.jurisdictions ?? undefined } });
  const needsApproval: string[] = [];
  if (!may.boss) {
    if (items.some((i, n) => !D(i.unit_).eq(rows[n].price ?? 0)) && !may.override) needsApproval.push('A price was changed');
    const byOffers = sum(priced.appliedOffers.map((o) => o.amount)), manual = priced.discount.minus(byOffers), pct = priced.subtotal.gt(0) ? manual.div(priced.subtotal).times(100) : D(0);
    if (manual.gt(0) && !may.discount) needsApproval.push('A discount was given'); else if (pct.gt(b.limits.maxDiscountPct)) needsApproval.push(`Discount of ${pct.toFixed(1)}% is above the ${b.limits.maxDiscountPct}% limit`);
  }
  return { priced, rows, at, currency: pack.currency.code, items: items.map((i, n) => { const l = priced.lines[n]; return { variantId: i.variantId, quantity: i.quantity, listPrice: rows[n].price ?? '0', unitPrice: i.unit_, available: null, discount: String(l.lineDiscount.plus(l.orderDiscount)), tax: String(l.tax), total: String(l.total) }; }),
    offers: priced.appliedOffers.map((o) => ({ ...o, amount: String(o.amount) })), subtotal: String(priced.subtotal), discount: String(priced.discount), tax: String(priced.tax), taxSummary: priced.taxSummary.map((t) => ({ label: t.label, rate: t.rate, amount: String(t.amount) })), roundOff: String(priced.roundOff), total: String(priced.total),
    cashTotal: String(pack.cashRounding.applies === 'CASH' ? roundToIncrement(priced.total, pack.cashRounding.increment) : priced.total), needsApproval, exempt: !!cart.customer?.taxExempt, buyerDetailsRequired: pack.buyerDetailsAbove !== null && priced.total.gt(pack.buyerDetailsAbove) };
}
export interface Tendered { method: string; label: string; kind: string; amount: string; reference: string }
/** Works out the finished sale: what the customer gets on paper, and what the server is sent. */
export function localSale(kit: Kit, cart: Cart, may: Rights, payments: Tendered[], cashier: { id: number; name: string }) {
  const { bundle: b } = kit, { pack } = b, q = localQuote(kit, cart, may); if (q.needsApproval.length) throw new Error(`${q.needsApproval.join('. ')}. A supervisor can only approve this with a connection.`);
  const cashOnly = payments.length > 0 && payments.every((p) => p.kind === 'CASH'), total = D(cashOnly ? q.cashTotal : q.total), split = splitTenders(payments.map((p) => ({ code: p.method, label: p.label, kind: p.kind, amount: D(p.amount), reference: p.reference || null })), total);
  if (split.short.gt(0)) throw new Error('The payment does not cover the total'); if (split.over.gt(0)) throw new Error('Only cash can be more than the amount due');
  const today = businessDate(q.at, b.store.timezone), fy = fiscalYearOf(today, b.fiscalYear), items = q.items.map((i, n) => ({ variantId: i.variantId, quantity: i.quantity, unitPrice: i.unitPrice, discount: cart.items[n].discount ?? null }));
  const c = cart.customer, buyer: InvoiceDocument['buyer'] = c || cart.buyer?.name || cart.buyer?.taxRegNo ? { name: cart.buyer?.name || c?.name || null, phone: cart.buyer?.phone || c?.phone || null, address: cart.buyer?.address || null, taxRegNo: cart.buyer?.taxRegNo || null, certificate: null } : null;
  if (q.buyerDetailsRequired && !(buyer?.name && buyer.address)) throw new Error('A sale this large needs the buyer’s name and address');
  return { fy: fy.short, change: split.change, make(seq: number) {
    const number = formatDocumentNumber(b.numberFormat, { series: b.series, fy: fy.short, seq });
    return { number, document: invoiceDocument({ pack, entity: b.entity, store: b.store, today, rows: q.rows, cart: q.priced }, { number, fiscalYear: fy.label, at: q.at, total, roundOff: total.minus(q.priced.total.minus(q.priced.roundOff)), buyer, terminal: b.terminal, cashier: cashier.name, tenders: split.tenders, change: split.change, credit: D(0), items, note: null }),
      body: { clientRef: cart.key, terminalId: b.terminal.id, number, seq, generation: Number(b.series.split('-F').pop()), soldAt: q.at.toISOString(), total: total.toFixed(pack.currency.decimals), cashierId: cashier.id, offerIds: q.offers.map((o) => o.id), items, customerId: c?.id ?? null, orderDiscount: cart.orderDiscount, buyer: cart.buyer, payments: payments.map((p) => ({ method: p.method, amount: p.amount, reference: p.reference || null })) } };
  } };
}
/** Exact code first, then every word somewhere in the name, code or option. */
export function localSearch(kit: Kit, text: string, category: number | null): { exact: boolean; items: Item[] } {
  const t = text.trim().toLowerCase(), hit = t ? kit.items.find((i) => i.barcode?.toLowerCase() === t || i.sku.toLowerCase() === t) : undefined; if (hit) return { exact: true, items: [hit] };
  const words = t.split(/\s+/).filter(Boolean), items: Item[] = [];
  for (const i of kit.items) { if (category && !i.categoryIds.includes(category)) continue; const all = `${i.title} ${i.name ?? ''} ${i.sku} ${i.barcode ?? ''}`.toLowerCase(); if (words.every((w) => all.includes(w))) { items.push(i); if (items.length === 40) break; } }
  return { exact: false, items };
}
