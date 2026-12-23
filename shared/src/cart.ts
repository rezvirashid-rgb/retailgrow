import { D, ZERO, allocate, round, roundToIncrement, sum, Decimal, type Num } from './money';
import { computeTax, type TaxComponent, type TaxContext } from './tax';

export interface Discount { type: 'PERCENT' | 'FIXED'; value: Num }
export interface Offer extends Discount {
  id: number; code: string; name: string;
  minBasket?: Num | null; maxDiscount?: Num | null;
  scope: 'ALL' | 'PRODUCT' | 'CATEGORY'; scopeIds: number[];
  stackable: boolean;
}
export interface CartLine {
  variantId: number; productId: number; categoryIds: number[];
  quantity: Num; unitPrice: Num; taxCode: string; discount?: Discount | null;
  /** A fee such as delivery. Offers neither reduce it nor count it. */
  isCharge?: boolean;
}
export interface CartInput {
  lines: CartLine[]; offers?: Offer[]; orderDiscount?: Discount | null;
  tax: TaxContext; roundingIncrement?: Num;
}
export interface PricedLine {
  gross: Decimal; lineDiscount: Decimal; orderDiscount: Decimal; net: Decimal;
  taxable: Decimal; tax: Decimal; total: Decimal; components: TaxComponent[];
}
export interface PricedCart {
  lines: PricedLine[]; appliedOffers: { id: number; code: string; name: string; amount: Decimal }[];
  subtotal: Decimal; discount: Decimal; taxable: Decimal; tax: Decimal; roundOff: Decimal; total: Decimal;
  taxSummary: { component: string; label: string; jurisdiction: string | null; rate: string; taxable: Decimal; amount: Decimal }[];
}

export const discountAmount = (d: Discount, base: Decimal, decimals: number): Decimal =>
  Decimal.max(0, Decimal.min(base, d.type === 'PERCENT' ? round(base.times(d.value).div(100), decimals) : round(d.value, decimals)));

const inScope = (o: Offer, l: CartLine) => !l.isCharge && (o.scope === 'ALL'
  || (o.scope === 'PRODUCT' ? o.scopeIds.includes(l.productId) : l.categoryIds.some((c) => o.scopeIds.includes(c))));

function offerShares(o: Offer, lines: CartLine[], base: Decimal[], decimals: number): Decimal[] | null {
  const eligible = lines.map((l, i) => (inScope(o, l) ? base[i] : ZERO));
  const pool = sum(eligible);
  if (pool.lte(0) || (o.minBasket != null && pool.lt(o.minBasket))) return null;
  let amt = discountAmount(o, pool, decimals);
  if (o.maxDiscount != null) amt = Decimal.min(amt, round(o.maxDiscount, decimals));
  return allocate(amt, eligible, decimals);
}

/**
 * The single pricing engine, used by the API and by the offline POS.
 * Order: line discounts, then offers, then a cashier's order discount, then tax, then cash rounding.
 */
export function priceCart(input: CartInput): PricedCart {
  const dp = input.tax.decimals;
  const { lines } = input;
  const gross = lines.map((l) => round(D(l.unitPrice).times(l.quantity), dp));
  const lineDisc = lines.map((l, i) => (l.discount ? discountAmount(l.discount, gross[i], dp) : ZERO));
  let base = gross.map((g, i) => g.minus(lineDisc[i]));
  let orderDisc = lines.map(() => ZERO);
  const appliedOffers: PricedCart['appliedOffers'] = [];

  const trial = (offers: Offer[]) => {
    let b = base, shares = lines.map(() => ZERO);
    const used: PricedCart['appliedOffers'] = [];
    for (const o of offers) {
      const s = offerShares(o, lines, b, dp);
      if (!s || sum(s).isZero()) continue;
      b = b.map((v, i) => v.minus(s[i])); shares = shares.map((v, i) => v.plus(s[i]));
      used.push({ id: o.id, code: o.code, name: o.name, amount: sum(s) });
    }
    return { b, shares, used, total: sum(shares) };
  };
  const offers = input.offers ?? [];
  // Stackable offers combine; an exclusive offer competes alone. The customer gets the better result.
  const options = [trial(offers.filter((o) => o.stackable)), ...offers.filter((o) => !o.stackable).map((o) => trial([o]))];
  const best = options.reduce((a, o) => (o.total.gt(a.total) ? o : a));
  base = best.b; orderDisc = best.shares; appliedOffers.push(...best.used);

  if (input.orderDiscount) {
    const s = allocate(discountAmount(input.orderDiscount, sum(base), dp), base, dp);
    base = base.map((v, i) => v.minus(s[i])); orderDisc = orderDisc.map((v, i) => v.plus(s[i]));
  }

  const taxed = computeTax(lines.map((l, i) => ({ taxCode: l.taxCode, quantity: l.quantity, net: base[i] })), input.tax);
  const summary = new Map<string, PricedCart['taxSummary'][number]>();
  for (const t of taxed) for (const c of t.components) {
    const k = `${c.component}|${c.jurisdiction ?? ''}|${c.rate}`;
    const s = summary.get(k);
    if (s) { s.taxable = s.taxable.plus(c.taxable); s.amount = s.amount.plus(c.amount); } else summary.set(k, { ...c });
  }
  const exact = sum(taxed.map((t) => t.total));
  const total = input.roundingIncrement && D(input.roundingIncrement).gt(0) ? roundToIncrement(exact, input.roundingIncrement) : exact;
  return {
    lines: taxed.map((t, i) => ({ gross: gross[i], lineDiscount: lineDisc[i], orderDiscount: orderDisc[i], net: base[i], ...t })),
    appliedOffers, subtotal: sum(gross), discount: sum(lineDisc).plus(sum(orderDisc)),
    taxable: sum(taxed.map((t) => t.taxable)), tax: sum(taxed.map((t) => t.tax)), roundOff: total.minus(exact), total,
    taxSummary: [...summary.values()],
  };
}
