import { D, businessDate, priceCart, roundToIncrement, sum, type CartLine, type Discount, type Offer, type PricedCart } from '@rf/shared';
import { can } from '../../shared/context';
import { notFound, rule } from '../../shared/errors';
import type { Row, Uow } from '../../shared/uow';
import { pricingFacts, sellable } from '../catalog/catalog.repo';
import { marginPct } from '../catalog/catalog.service';
import { storeContext, taxContext, type EntityContext } from '../countries/countries.service';
import { offersFor } from '../promotions/promotions.service';
import { getSettings } from '../settings/settings.service';

export interface CartItem { variantId: number; quantity: string; unitPrice?: string | null; discount?: Discount | null }
export interface Buyer { name?: string | null; phone?: string | null; address?: string | null; taxRegNo?: string | null; region?: string | null }
export interface CartRequest { items: CartItem[]; customerId?: number | null; coupons?: string[]; orderDiscount?: Discount | null; buyer?: Buyer | null; jurisdictions?: string[] | null }
export interface PriceOptions {
  /** When the sale happened. Prices, offers and tax are looked up as of this moment. */
  at?: Date;
  /** Offers already granted (an order, or a sale made offline). They are not checked again. */
  offers?: Offer[];
  /** The goods or the price are already committed, so unit prices are taken as given and nothing is refused. */
  committed?: boolean;
}
export interface Priced extends EntityContext { rows: Row[]; customer: Row | null; cart: PricedCart; offers: Offer[]; items: CartItem[]; cashTotal: PricedCart['total']; needsApproval: string[]; exempt: boolean }

/** Prices a cart from the server's own data. Client totals are never used. */
export async function price(db: Uow, storeId: number, r: CartRequest, o: PriceOptions = {}): Promise<Priced> {
  const at = o.at ?? new Date(), ctx = await storeContext(db, storeId, at), { pack, store } = ctx;
  const customer = r.customerId ? await db.get('Customers', r.customerId, 'Customer') : null;
  if (customer?.status === 'BLOCKED' && !o.committed) throw rule('CUSTOMER_BLOCKED', `${customer.name} is blocked`);
  const found = new Map((await sellable(db, storeId, { ids: [...new Set(r.items.map((i) => i.variantId))], limit: 1000, at: o.at })).map((v) => [v.variantId, v]));
  const rows = r.items.map((i) => {
    const v = found.get(i.variantId);
    if (!v) throw notFound('Product');
    if (!o.committed) {
      if (v.status !== 'ACTIVE' || v.productStatus !== 'ACTIVE') throw rule('NOT_FOR_SALE', `${v.title} is not for sale`);
      if (v.price == null) throw rule('NO_PRICE', `${v.title} has no price in this store`);
    }
    if (i.unitPrice != null && D(i.unitPrice).decimalPlaces() > pack.currency.decimals) throw rule('BAD_PRICE', `${pack.currency.code} prices use ${pack.currency.decimals} decimals`);
    return v;
  });
  const lines: CartLine[] = r.items.map((i, n) => ({ variantId: i.variantId, productId: rows[n].productId, categoryIds: rows[n].categoryPath.split('/').filter(Boolean).map(Number), quantity: i.quantity, unitPrice: i.unitPrice ?? rows[n].price ?? '0', taxCode: rows[n].taxCode, discount: i.discount, isCharge: rows[n].kind === 'CHARGE' }));
  const offers = o.offers ?? (await offersFor(db, { codes: r.coupons ?? [], storeId, currency: pack.currency.code, customerId: customer?.id ?? null, at })).offers;
  const exempt = !!customer?.taxExempt && (!customer.exemptUntil || customer.exemptUntil >= ctx.today);
  const region = r.buyer?.region, home = store.taxRegion ?? ctx.entity.taxRegion;
  const tax = await taxContext(db, ctx, businessDate(at, store.timezone), { exempt, jurisdictions: r.jurisdictions, interRegion: pack.taxModel === 'SPLIT_VAT' && !!region && !!home && region !== home });
  const { increment, applies } = pack.cashRounding;
  const cart = priceCart({ lines, offers, orderDiscount: r.orderDiscount, tax, roundingIncrement: applies === 'ALL' ? increment : undefined });
  const cashTotal = applies === 'CASH' ? roundToIncrement(cart.total, increment) : cart.total;
  const needsApproval = o.committed ? [] : await exceptions(db, ctx, r, rows, lines, cart);
  return { ...ctx, rows, customer, cart, offers, items: r.items, cashTotal, needsApproval, exempt };
}

/** What a supervisor must approve, given who is selling. */
async function exceptions(db: Uow, ctx: EntityContext, r: CartRequest, rows: Row[], lines: CartLine[], cart: PricedCart): Promise<string[]> {
  const out: string[] = [], sid = ctx.store.id, boss = can(db.ctx, 'pos.approve', sid);
  if (boss) return out;
  const overridden = r.items.map((i, n) => i.unitPrice != null && !D(i.unitPrice).eq(rows[n].price ?? 0));
  if (overridden.some(Boolean) && !can(db.ctx, 'pos.price_override', sid)) out.push('A price was changed');
  const s = (await getSettings(db)).pos, manualLine = sum(cart.lines.map((l) => l.lineDiscount));
  const afterOffers = sum(cart.lines.map((l) => l.gross)).minus(manualLine).minus(sum(cart.appliedOffers.map((a) => a.amount)));
  const manualOrder = r.orderDiscount ? afterOffers.minus(sum(cart.lines.map((l) => l.net))) : D(0), manual = manualLine.plus(manualOrder);
  if (manual.gt(0)) {
    const pct = manual.div(cart.subtotal).times(100);
    if (!can(db.ctx, 'pos.discount', sid)) out.push('A discount was given');
    else if (pct.gt(s.maxDiscountPct)) out.push(`Discount of ${pct.toFixed(1)}% is above the ${s.maxDiscountPct}% limit`);
  }
  if (s.blockBelowMinMargin && (manual.gt(0) || overridden.some(Boolean))) {
    const facts = new Map((await pricingFacts(db, ctx.entity.id, lines.map((l) => l.variantId))).map((f) => [f.variantId, f]));
    cart.lines.forEach((l, n) => {
      const f = facts.get(lines[n].variantId)!, unit = l.taxable.div(lines[n].quantity);
      if ((overridden[n] || l.lineDiscount.gt(0) || manualOrder.gt(0)) && Number(f.avgCost ?? 0) > 0 && (unit.lt(f.avgCost) || (f.minMarginPct !== null && marginPct(unit, f.avgCost).lt(f.minMarginPct)))) out.push(`${rows[n].title} would sell below its minimum margin`);
    });
  }
  return out;
}

export const quoteView = (p: Priced) => ({
  currency: p.pack.currency, items: p.items.map((i, n) => { const l = p.cart.lines[n], v = p.rows[n]; return { variantId: i.variantId, title: v.title, name: v.name, sku: v.sku, quantity: i.quantity, listPrice: v.price, unitPrice: i.unitPrice ?? v.price, available: v.trackStock ? v.available : null, discount: l.lineDiscount.plus(l.orderDiscount), tax: l.tax, total: l.total }; }),
  offers: p.cart.appliedOffers, subtotal: p.cart.subtotal, discount: p.cart.discount, taxable: p.cart.taxable, tax: p.cart.tax, taxSummary: p.cart.taxSummary, roundOff: p.cart.roundOff, total: p.cart.total, cashTotal: p.cashTotal, needsApproval: p.needsApproval, exempt: p.exempt,
  buyerDetailsRequired: p.pack.buyerDetailsAbove !== null && p.cart.total.gt(p.pack.buyerDetailsAbove),
});
