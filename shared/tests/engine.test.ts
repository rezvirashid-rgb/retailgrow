import { describe, expect, it } from 'vitest';
import { D, addDays, allocate, amountInWords, businessDate, computeTax, countryPacks, cumulativeShare, fiscalYearOf, formatBikramSambat, formatDocumentNumber, formatMoney, priceCart, round, sum, type CountryPack, type TaxContext } from '../src';

const pack = (c: string) => countryPacks.find((p) => p.code === c)!;
const ctx = (p: CountryPack, extra: Partial<TaxContext> = {}): TaxContext => ({
  rules: p.taxRules, nonTaxableCodes: p.taxCodes.filter((t) => !t.taxable).map((t) => t.code), pricesIncludeTax: p.pricesIncludeTax,
  rounding: p.taxRounding, date: '2026-12-22', decimals: 2, ...extra });
const line = (net: string, taxCode: string, quantity = '1') => ({ net, taxCode, quantity });
const s = (v: any) => v.toFixed(2);

describe('money', () => {
  it('allocates without losing a cent', () => {
    expect(allocate('100', [1, 1, 1]).map(s)).toEqual(['33.34', '33.33', '33.33']);
    expect(sum(allocate('0.05', [3, 3, 3, 3])).toFixed(2)).toBe('0.05');
    expect(allocate('10', [0, 0]).map(s)).toEqual(['10.00', '0.00']);
    expect(sum(allocate('-10', [1, 1, 1])).toFixed(2)).toBe('-10.00');
  });
  it('partial returns add up to the full line', () => {
    const parts = [0, 1, 2].map((n) => cumulativeShare('100', 3, n, 1));
    expect(sum(parts).toFixed(2)).toBe('100.00');
  });
  it('formats lakh and western grouping', () => {
    expect(formatMoney('1234567.5', pack('BD').currency)).toBe('৳12,34,567.50');
    expect(formatMoney('-1234567.5', pack('NP').currency)).toBe('-Rs 12,34,567.50');
    expect(formatMoney('1234567.5', pack('US').currency)).toBe('$1,234,567.50');
    expect(amountInWords('1234567.50', 'taka', 'poisha', pack('BD').currency)).toBe('Twelve lakh thirty-four thousand five hundred sixty-seven taka and fifty poisha only');
  });
});

describe('tax: Bangladesh', () => {
  it('extracts 15% VAT from an inclusive price', () => {
    const [r] = computeTax([line('115', 'STANDARD')], ctx(pack('BD')));
    expect([s(r.taxable), s(r.tax), s(r.total)]).toEqual(['100.00', '15.00', '115.00']);
  });
  it('applies supplementary duty before VAT', () => {
    const p = pack('BD');
    const rules = [...p.taxRules, { ...p.taxRules[0], taxCode: 'SD', component: 'SD', label: 'SD', rate: '20', sequence: 1, compound: false },
      { ...p.taxRules[0], taxCode: 'SD', component: 'VAT', label: 'VAT', rate: '15', sequence: 2, compound: true }];
    const [r] = computeTax([line('100', 'SD')], ctx(p, { rules, pricesIncludeTax: false }));
    expect(r.components.map((c) => [c.component, s(c.taxable), s(c.amount)])).toEqual([['SD', '100.00', '20.00'], ['VAT', '120.00', '18.00']]);
    const [i] = computeTax([line('138', 'SD')], ctx(p, { rules }));
    expect(s(i.taxable)).toBe('100.00');
  });
});
describe('tax: Nepal', () => {
  it('extracts 13% VAT; exempt goods carry none', () => {
    const [a, b] = computeTax([line('113', 'STANDARD'), line('50', 'EXEMPT')], ctx(pack('NP')));
    expect([s(a.taxable), s(a.tax), s(b.tax), s(b.total)]).toEqual(['100.00', '13.00', '0.00', '50.00']);
  });
});
describe('tax: United States', () => {
  const where = { jurisdictions: ['NY', 'NY-NYC', 'NY-MCTD'] };
  it('stacks jurisdictions on top of the price and rounds per invoice', () => {
    const r = computeTax([line('100', 'STANDARD')], ctx(pack('US'), where));
    expect(r[0].components.map((c) => [c.jurisdiction, s(c.amount)])).toEqual([['NY', '4.00'], ['NY-NYC', '4.50'], ['NY-MCTD', '0.38']]);
    expect(s(r[0].total)).toBe('108.88');
  });
  it('a buyer exemption removes the tax', () => expect(s(computeTax([line('100', 'STANDARD')], ctx(pack('US'), { ...where, exempt: true }))[0].total)).toBe('100.00'));
  it('invoice rounding still adds up line by line', () => {
    const r = computeTax(Array.from({ length: 7 }, () => line('0.99', 'STANDARD')), ctx(pack('US'), { jurisdictions: ['NY'] }));
    expect(s(sum(r.map((x) => x.tax)))).toBe(s(round(D('0.99').times(7).times('0.04'))));
  });
  it('a store with no listed jurisdiction charges nothing', () => expect(s(computeTax([line('100', 'STANDARD')], ctx(pack('US')))[0].tax)).toBe('0.00'));
});
describe('tax: price bands and split VAT (India as an added country)', () => {
  const base = { label: 'x', jurisdiction: null, sequence: 1, compound: false, effectiveFrom: '2025-09-22', effectiveTo: null };
  const band = (rate: string, half: string, lo: string | null, hi: string | null) => [
    { ...base, taxCode: 'APPAREL', component: 'CGST', scope: 'INTRA' as const, rate: half, priceAbove: lo, priceUpTo: hi },
    { ...base, taxCode: 'APPAREL', component: 'SGST', scope: 'INTRA' as const, rate: half, priceAbove: lo, priceUpTo: hi },
    { ...base, taxCode: 'APPAREL', component: 'IGST', scope: 'INTER' as const, rate, priceAbove: lo, priceUpTo: hi }];
  const rules = [...band('5', '2.5', null, '2500'), ...band('18', '9', '2500', null)];
  const c = (x: Partial<TaxContext>): TaxContext => ({ rules, nonTaxableCodes: [], pricesIncludeTax: true, rounding: 'LINE', date: '2026-12-22', decimals: 2, ...x });
  it('uses the band of the value per unit, not the line', () => expect(s(computeTax([line('4200', 'APPAREL', '2')], c({}))[0].tax)).toBe('200.00'));
  it('moves band with the discounted price', () => {
    expect(s(computeTax([line('2500', 'APPAREL')], c({ pricesIncludeTax: false }))[0].tax)).toBe('125.00');
    expect(s(computeTax([line('2501', 'APPAREL')], c({ pricesIncludeTax: false }))[0].tax)).toBe('450.18');
  });
  it('charges the higher rate where no band is self-consistent', () => expect(computeTax([line('2700', 'APPAREL')], c({}))[0].components[0].rate).toBe('9'));
  it('switches to the inter-region component', () => expect(computeTax([line('1050', 'APPAREL')], c({ interRegion: true }))[0].components.map((x) => x.component)).toEqual(['IGST']));
});

describe('cart', () => {
  const l = (unitPrice: string, quantity: string, productId = 1) => ({ variantId: productId, productId, categoryIds: [productId * 10], unitPrice, quantity, taxCode: 'STANDARD' });
  const offer = (o: any) => ({ id: 1, code: 'X', name: 'X', scope: 'ALL', scopeIds: [], stackable: true, type: 'PERCENT', value: 10, ...o });
  it('applies line, offer and order discounts in order', () => {
    const r = priceCart({ lines: [{ ...l('100', '2'), discount: { type: 'FIXED', value: 20 } }], offers: [offer({})], orderDiscount: { type: 'FIXED', value: 12 }, tax: ctx(pack('BD')) });
    expect([s(r.subtotal), s(r.discount), s(r.total)]).toEqual(['200.00', '50.00', '150.00']);
  });
  it('respects scope, minimum basket and cap', () => {
    const t = ctx(pack('NP'));
    expect(s(priceCart({ lines: [l('100', '1', 1), l('100', '1', 2)], offers: [offer({ scope: 'CATEGORY', scopeIds: [20], value: 50 })], tax: t }).discount)).toBe('50.00');
    expect(s(priceCart({ lines: [l('100', '1')], offers: [offer({ minBasket: 101 })], tax: t }).discount)).toBe('0.00');
    expect(s(priceCart({ lines: [l('1000', '1')], offers: [offer({ maxDiscount: 30 })], tax: t }).discount)).toBe('30.00');
  });
  it('gives the better of stacked offers and an exclusive one', () => {
    const r = priceCart({ lines: [l('100', '1')], offers: [offer({ id: 1 }), offer({ id: 2 }), offer({ id: 3, stackable: false, value: 25 })], tax: ctx(pack('NP')) });
    expect(r.appliedOffers.map((o) => o.id)).toEqual([3]);
  });
  it('property: lines, taxes and discounts always reconcile to the total', () => {
    let seed = 7; const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
    for (let i = 0; i < 1500; i++) {
      const p = pack(['BD', 'NP', 'US'][rnd(3)]);
      const lines = Array.from({ length: 1 + rnd(8) }, (_, k) => ({ ...l(`${rnd(5000)}.${String(rnd(100)).padStart(2, '0')}`, String(1 + rnd(9)), k + 1), discount: rnd(3) ? null : { type: 'PERCENT' as const, value: rnd(40) } }));
      const r = priceCart({ lines, offers: [offer({ value: rnd(30) }), offer({ id: 2, type: 'FIXED', value: rnd(500), stackable: !!rnd(2) })], orderDiscount: rnd(2) ? { type: 'FIXED', value: rnd(100) } : null,
        roundingIncrement: rnd(2) ? '1' : 0, tax: ctx(p, { jurisdictions: ['NY', 'NY-NYC'] }) });
      expect(sum(r.lines.map((x) => x.total)).plus(r.roundOff).eq(r.total)).toBe(true);
      expect(r.taxable.plus(r.tax).plus(r.roundOff).eq(r.total)).toBe(true);
      expect(sum(r.taxSummary.map((x) => x.amount)).eq(r.tax)).toBe(true);
      const net = r.subtotal.minus(r.discount);
      expect(net.eq(p.pricesIncludeTax ? r.taxable.plus(r.tax) : r.taxable)).toBe(true);
      expect(r.lines.every((x) => x.net.gte(0) && x.taxable.gte(0))).toBe(true);
    }
  });
});

describe('calendars', () => {
  it('uses the store time zone for the business day', () => {
    expect(businessDate(new Date('2026-07-16T18:14:00Z'), 'Asia/Kathmandu')).toBe('2026-07-16');
    expect(businessDate(new Date('2026-07-16T18:15:00Z'), 'Asia/Kathmandu')).toBe('2026-07-17');
    expect(businessDate(new Date('2026-11-01T05:30:00Z'), 'America/New_York')).toBe('2026-11-01');
    expect(businessDate(new Date('2026-11-02T04:59:00Z'), 'America/New_York')).toBe('2026-11-01');
  });
  it('rolls fiscal years per country', () => {
    const np = pack('NP').fiscalYear, bd = pack('BD').fiscalYear;
    expect(fiscalYearOf('2026-07-16', np).label).toBe('2082/83');
    expect(fiscalYearOf('2026-07-17', np)).toMatchObject({ label: '2083/84', short: '8384', start: '2026-07-17' });
    expect(addDays(fiscalYearOf('2026-07-17', np).end, 1)).toBe(fiscalYearOf(addDays(fiscalYearOf('2026-07-17', np).end, 1), np).start);
    expect([fiscalYearOf('2026-06-30', bd).short, fiscalYearOf('2026-07-01', bd).short]).toEqual(['2526', '2627']);
    expect(fiscalYearOf('2026-12-31', pack('US').fiscalYear)).toMatchObject({ label: '2026', start: '2026-01-01', end: '2026-12-31' });
    expect(formatBikramSambat('2026-07-17')).toBe('2083-04-01');
    expect(formatDocumentNumber('{SERIES}/{FY}/{SEQ:6}', { series: 'M1T2', fy: '2627', seq: 42 })).toBe('M1T2/2627/000042');
  });
});
