import { D, ZERO, allocate, round, sum, type Decimal, type Num } from './money';
import type { TaxRule } from './country';

export interface TaxContext {
  rules: TaxRule[];
  nonTaxableCodes: string[];
  pricesIncludeTax: boolean;
  rounding: 'LINE' | 'INVOICE';
  date: string;
  interRegion?: boolean;        // SPLIT_VAT: supply crosses regions
  jurisdictions?: string[];     // STACKED: where the supply is taxed
  exempt?: boolean;             // buyer holds a valid exemption
  decimals: number;
}
export interface TaxLineInput { taxCode: string; quantity: Num; net: Num }
export interface TaxComponent { component: string; label: string; jurisdiction: string | null; rate: string; taxable: Decimal; amount: Decimal }
export interface TaxLineResult { taxable: Decimal; tax: Decimal; total: Decimal; components: TaxComponent[] }

const key = (r: TaxRule) => `${r.component}|${r.jurisdiction ?? ''}`;

function applicable(code: string, c: TaxContext): TaxRule[] {
  if (c.nonTaxableCodes.includes(code)) return [];
  const here = new Set(c.jurisdictions ?? []);
  const live = c.rules.filter((r) => r.effectiveFrom <= c.date && (!r.effectiveTo || r.effectiveTo >= c.date)
    && (r.scope === 'ALL' || r.scope === (c.interRegion ? 'INTER' : 'INTRA'))
    && (r.jurisdiction === null || here.has(r.jurisdiction)));
  const own = live.filter((r) => r.taxCode === code);
  const covered = new Set(own.map(key));
  const all = [...own, ...live.filter((r) => r.taxCode === '*' && !covered.has(key(r)))];
  // If two versions of a rule overlap in time, the most recently effective one wins.
  const latest = new Map<string, string>();
  for (const r of all) { const k = key(r); if ((latest.get(k) ?? '') < r.effectiveFrom) latest.set(k, r.effectiveFrom); }
  return all.filter((r) => latest.get(key(r)) === r.effectiveFrom).sort((a, b) => a.sequence - b.sequence);
}

/** Effective fraction of value charged by each rule, honouring compounding (tax on tax). */
function fractions(rules: TaxRule[]): Decimal[] {
  let running = ZERO;
  return rules.map((r) => {
    const f = D(r.rate).div(100).times(r.compound ? running.plus(1) : 1);
    running = running.plus(f);
    return f;
  });
}

/**
 * Picks the price band. With tax-inclusive prices the band depends on the pre-tax value, which itself
 * depends on the rate, so every band is tried and the self-consistent one is used. When a price falls in
 * the gap where no band is consistent, the higher rate is charged.
 */
function selectBand(rules: TaxRule[], unitNet: Decimal, inclusive: boolean): TaxRule[] {
  const cuts = [...new Set(rules.flatMap((r) => [r.priceAbove, r.priceUpTo]).filter((v): v is string => v !== null))].map(D).sort((a, b) => a.comparedTo(b));
  if (!cuts.length) return rules;
  const inside = (v: Decimal, r: TaxRule) => (r.priceAbove === null || v.gt(r.priceAbove)) && (r.priceUpTo === null || v.lte(r.priceUpTo));
  if (!inclusive) return rules.filter((r) => inside(unitNet, r));
  let best: { rules: TaxRule[]; f: Decimal } | null = null;
  for (let i = 0; i <= cuts.length; i++) {
    const lo = i === 0 ? null : cuts[i - 1], hi = i === cuts.length ? null : cuts[i];
    const probe = hi ?? lo!.plus(1);
    const set = rules.filter((r) => inside(probe, r));
    const f = sum(fractions(set));
    const value = unitNet.div(f.plus(1));
    if ((lo === null || value.gt(lo)) && (hi === null || value.lte(hi))) return set;
    if (!best || f.gt(best.f)) best = { rules: set, f };
  }
  return best!.rules;
}

export function computeTax(lines: TaxLineInput[], c: TaxContext): TaxLineResult[] {
  const work = lines.map((l) => {
    const net = D(l.net), qty = D(l.quantity);
    const unit = qty.isZero() ? ZERO : net.div(qty);
    const rules = selectBand(applicable(l.taxCode, c), unit, c.pricesIncludeTax);
    const fr = fractions(rules);
    const value = c.pricesIncludeTax ? net.div(sum(fr).plus(1)) : net;
    return { net, rules, exact: fr.map((f) => value.times(f)), rounded: fr.map((f) => round(value.times(f), c.decimals)) };
  });

  if (c.rounding === 'INVOICE') {
    // Round once per component for the whole invoice, then spread back so lines still add up.
    const groups = new Map<string, { l: number; k: number }[]>();
    work.forEach((w, l) => w.rules.forEach((r, k) => { const g = `${key(r)}|${r.rate}`; groups.set(g, [...(groups.get(g) ?? []), { l, k }]); }));
    for (const members of groups.values()) {
      const exact = members.map((m) => work[m.l].exact[m.k]);
      allocate(round(sum(exact), c.decimals), exact, c.decimals).forEach((v, i) => { work[members[i].l].rounded[members[i].k] = v; });
    }
  }

  return work.map((w) => {
    const taxAll = sum(w.rounded);
    const taxable = c.pricesIncludeTax ? w.net.minus(taxAll) : w.net;
    if (c.exempt) return { taxable, tax: ZERO, total: taxable, components: [] };
    let running = taxable;
    const components = w.rules.map((r, i) => {
      const base = r.compound ? running : taxable;
      running = running.plus(w.rounded[i]);
      return { component: r.component, label: r.label, jurisdiction: r.jurisdiction, rate: r.rate, taxable: base, amount: w.rounded[i] };
    });
    return { taxable, tax: taxAll, total: taxable.plus(taxAll), components };
  });
}
