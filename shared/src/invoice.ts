import type { PricedCart } from './cart';
import type { CountryPack } from './country';
import { formatBikramSambat } from './fiscal';
import { D, amountInWords, sum, type Decimal, type Num } from './money';

/** Everything printed on an invoice or credit note, frozen when it is issued. Reprints never read live data. */
export interface InvoiceDocument {
  kind: 'INVOICE' | 'CREDIT_NOTE'; number: string; originalNumber: string | null; originalDate: string | null; reason: string | null;
  issuedAt: string; businessDate: string; localDate: string | null; fiscalYear: string; timezone: string;
  currency: CountryPack['currency']; taxName: string; pricesIncludeTax: boolean; layout: CountryPack['invoice'];
  seller: { name: string; address: string | null; phone: string | null; email: string | null; taxIdLabel: string; taxRegNo: string | null };
  store: { code: string; name: string; address: string | null; phone: string | null }; terminal: string | null; cashier: string | null;
  buyer: { name: string | null; phone: string | null; address: string | null; taxRegNo: string | null; certificate: string | null } | null;
  lines: { sn: number; sku: string; description: string; hsCode: string | null; unit: string; quantity: string; unitPrice: string; discount: string; taxable: string; taxRate: string; tax: string; total: string }[];
  offers: { code: string; name: string; amount: string }[];
  subtotal: string; discount: string; taxable: string; tax: string; roundOff: string; total: string;
  taxSummary: { label: string; rate: string; taxable: string; amount: string }[];
  payments: { label: string; amount: string; reference: string | null }[]; paid: string; change: string; credit: string;
  amountInWords: string | null; note: string | null;
  loyalty?: { earned: number; redeemed: number; balance: number };
}

/** What an invoice needs to know about who is selling. The API reads it from the database; a till keeps a copy for selling offline. */
export interface Selling { pack: CountryPack; entity: Record<string, any>; store: Record<string, any>; /** Business date in the store. */ today: string }
export interface TenderLine { code: string; label: string; kind: string; amount: Decimal; reference: string | null }
export interface DocumentItem { sku: string; title: string; name: string | null; hsCode: string | null; unit: string; price: Num | null }

export const localDate = (pack: CountryPack, date: string) => (pack.invoice.showLocalDate && pack.fiscalYear.calendar === 'BIKRAM_SAMBAT' ? formatBikramSambat(date) : null);
const rates = (components: { rate: string }[]) => (components.length ? components.map((c) => Number(c.rate)).filter((r, n, all) => r > 0 || all.length === 1).join(' + ') : '0');
export function documentHeader(c: Selling, o: { at: Date; fiscalYear: string; terminal: { code: string } | Record<string, any> | null; cashier: string | null }) {
  const { pack, entity, store } = c;
  return { issuedAt: o.at.toISOString(), businessDate: c.today, localDate: localDate(pack, c.today), fiscalYear: o.fiscalYear, timezone: store.timezone as string, currency: pack.currency, taxName: pack.taxName, pricesIncludeTax: pack.pricesIncludeTax, layout: pack.invoice,
    seller: { name: entity.name, address: entity.address, phone: entity.phone, email: entity.email, taxIdLabel: pack.taxId.label, taxRegNo: entity.taxRegNo }, store: { code: store.code, name: store.name, address: store.address, phone: store.phone }, terminal: o.terminal?.code ?? null, cashier: o.cashier };
}
/** The printed invoice. One function for the API and the offline till, so the paper and the record always agree. */
export function invoiceDocument(p: Selling & { rows: (DocumentItem | Record<string, any>)[]; cart: PricedCart }, o: { number: string; fiscalYear: string; at: Date; total: Decimal; roundOff: Decimal; buyer: InvoiceDocument['buyer']; terminal: { code: string } | Record<string, any> | null; cashier: string | null; tenders: TenderLine[]; change: Decimal; credit: Decimal; items: { quantity: Num; unitPrice?: Num | null }[]; note: string | null }): InvoiceDocument {
  const { cart, pack } = p, rows = p.rows as DocumentItem[], dp = pack.currency.decimals, m = (v: Decimal) => v.toFixed(dp);
  return { kind: 'INVOICE', number: o.number, originalNumber: null, originalDate: null, reason: null, ...documentHeader(p, o), buyer: o.buyer,
    lines: cart.lines.map((l, n) => ({ sn: n + 1, sku: rows[n].sku, description: [rows[n].title, rows[n].name].filter(Boolean).join(' – '), hsCode: rows[n].hsCode, unit: rows[n].unit, quantity: String(Number(o.items[n].quantity)), unitPrice: D(o.items[n].unitPrice ?? rows[n].price ?? 0).toFixed(dp), discount: m(l.lineDiscount.plus(l.orderDiscount)), taxable: m(l.taxable), taxRate: rates(l.components), tax: m(l.tax), total: m(l.total) })),
    offers: cart.appliedOffers.map((a) => ({ code: a.code, name: a.name, amount: m(a.amount) })), subtotal: m(cart.subtotal), discount: m(cart.discount), taxable: m(cart.taxable), tax: m(cart.tax), roundOff: m(o.roundOff), total: m(o.total),
    taxSummary: cart.taxSummary.map((t) => ({ label: t.label, rate: t.rate, taxable: m(t.taxable), amount: m(t.amount) })), payments: o.tenders.map((t) => ({ label: t.label, amount: m(t.kind === 'CASH' ? t.amount.plus(o.change) : t.amount), reference: t.reference })), paid: m(o.total.minus(o.credit)), change: m(o.change), credit: m(o.credit),
    amountInWords: pack.invoice.showAmountInWords ? amountInWords(o.total, pack.currency.major, pack.currency.minor, pack.currency) : null, note: o.note };
}

/** Takes the change out of the cash that was handed over. `over` is what other tenders paid above the amount due, which is not allowed. */
export function splitTenders<T extends { kind: string; amount: Decimal }>(list: T[], due: Decimal): { tenders: T[]; paid: Decimal; change: Decimal; short: Decimal; over: Decimal } {
  const paid = sum(list.map((t) => t.amount)), change = paid.minus(due);
  if (change.lte(0)) return { tenders: list, paid, change: D(0), short: change.neg(), over: D(0) };
  let left = change;
  const tenders = list.map((t) => { if (t.kind !== 'CASH') return t; const cut = left.lt(t.amount) ? left : t.amount; left = left.minus(cut); return { ...t, amount: t.amount.minus(cut) }; }).filter((t) => t.amount.gt(0));
  return { tenders, paid, change, short: D(0), over: left };
}
/** A till numbers its offline invoices in a series of its own. Each new device on that till starts the next one, so two devices can never print the same number. */
export const offlineSeries = (storeCode: string, terminalCode: string, generation: number) => `${storeCode}${terminalCode}-F${generation}`;
