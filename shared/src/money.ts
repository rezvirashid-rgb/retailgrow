import { Decimal } from 'decimal.js';

Decimal.set({ precision: 40, rounding: Decimal.ROUND_HALF_UP });
export { Decimal };
export type Num = Decimal | string | number;

export const D = (v: Num | null | undefined): Decimal => new Decimal(v ?? 0);
export const ZERO = new Decimal(0);
export const round = (v: Num, decimals = 2): Decimal => D(v).toDecimalPlaces(decimals, Decimal.ROUND_HALF_UP);
export const sum = (values: Num[]): Decimal => values.reduce<Decimal>((a, v) => a.plus(v), ZERO);
/** Largest amount the SQL driver can carry without losing the 4th decimal (15 significant digits). */
export const MAX_AMOUNT = new Decimal('99999999999.9999');

/** Rounds to the nearest multiple of `increment` (0.05, 1, ...). */
export const roundToIncrement = (v: Num, increment: Num): Decimal => {
  const inc = D(increment);
  return inc.lte(0) ? D(v) : D(v).div(inc).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).times(inc);
};

/**
 * Splits `total` across `weights` so the parts always add up to exactly `total`
 * (largest-remainder method). Zero total weight puts everything on the first part.
 */
export function allocate(total: Num, weights: Num[], decimals = 2): Decimal[] {
  if (!weights.length) return [];
  const t = round(total, decimals);
  const ws = weights.map(D);
  const weightSum = sum(ws);
  if (weightSum.isZero()) return ws.map((_, i) => (i === 0 ? t : ZERO));
  const unit = new Decimal(10).pow(-decimals);
  const exact = ws.map((w) => t.times(w).div(weightSum));
  const parts = exact.map((e) => e.toDecimalPlaces(decimals, Decimal.ROUND_DOWN));
  let left = t.minus(sum(parts)).div(unit).toDecimalPlaces(0).toNumber();
  const step = left < 0 ? unit.neg() : unit;
  const order = exact
    .map((e, i) => ({ i, r: e.minus(parts[i]).abs() }))
    .sort((a, b) => b.r.comparedTo(a.r) || a.i - b.i);
  for (let k = 0; left !== 0; k = (k + 1) % order.length) {
    parts[order[k].i] = parts[order[k].i].plus(step);
    left += left < 0 ? 1 : -1;
  }
  return parts;
}

/** Share of a line amount for `qty` units after `already` units were taken: full use always equals the exact total. */
export function cumulativeShare(total: Num, lineQty: Num, already: Num, qty: Num, decimals = 2): Decimal {
  const q = D(lineQty);
  if (q.isZero()) return ZERO;
  const at = (n: Decimal) => round(D(total).times(n).div(q), decimals);
  return at(D(already).plus(qty)).minus(at(D(already)));
}

export type Grouping = 'INDIC' | 'WESTERN';
export interface CurrencyFormat { code: string; symbol: string; decimals: number; grouping: Grouping }

export function groupDigits(int: string, grouping: Grouping): string {
  if (grouping === 'WESTERN' || int.length <= 3) return int.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${int.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',')},${int.slice(-3)}`;
}

export function formatMoney(v: Num | null | undefined, c: CurrencyFormat, opts: { symbol?: boolean } = {}): string {
  const d = round(v ?? 0, c.decimals);
  const [int, frac] = d.abs().toFixed(c.decimals).split('.');
  const body = groupDigits(int, c.grouping) + (frac ? `.${frac}` : '');
  const sym = opts.symbol === false ? '' : /^[A-Za-z]/.test(c.symbol) ? `${c.symbol} ` : c.symbol;
  return `${d.isNegative() && !d.isZero() ? '-' : ''}${sym}${body}`;
}

/** Short form for dashboard cards: 8.42L / 1.20Cr or 842K / 1.20M. */
export function formatCompact(v: Num, c: CurrencyFormat): string {
  const d = D(v), a = d.abs();
  const steps: [number, string][] = c.grouping === 'INDIC' ? [[1e7, 'Cr'], [1e5, 'L'], [1e3, 'K']] : [[1e9, 'B'], [1e6, 'M'], [1e3, 'K']];
  const sym = /^[A-Za-z]/.test(c.symbol) ? `${c.symbol} ` : c.symbol;
  for (const [n, s] of steps) if (a.gte(n)) return `${d.isNegative() ? '-' : ''}${sym}${a.div(n).toFixed(2)}${s}`;
  return formatMoney(v, c);
}

const ONES = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen',
  'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const under1000 = (n: number): string => {
  if (n < 20) return ONES[n];
  if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? `-${ONES[n % 10]}` : '');
  return `${ONES[Math.floor(n / 100)]} hundred${n % 100 ? ` ${under1000(n % 100)}` : ''}`;
};
export function integerInWords(n: number, grouping: Grouping): string {
  if (n === 0) return 'zero';
  const units: [number, string][] = grouping === 'INDIC'
    ? [[1e7, 'crore'], [1e5, 'lakh'], [1e3, 'thousand']] : [[1e9, 'billion'], [1e6, 'million'], [1e3, 'thousand']];
  const out: string[] = [];
  for (const [size, name] of units) {
    if (n >= size) { out.push(`${integerInWords(Math.floor(n / size), grouping)} ${name}`); n %= size; }
  }
  if (n) out.push(under1000(n));
  return out.join(' ');
}
export function amountInWords(v: Num, major: string, minor: string, c: CurrencyFormat): string {
  const d = round(v, c.decimals).abs();
  const whole = d.floor();
  const frac = d.minus(whole).times(new Decimal(10).pow(c.decimals)).toNumber();
  const text = `${integerInWords(whole.toNumber(), c.grouping)} ${major}${frac ? ` and ${integerInWords(frac, c.grouping)} ${minor}` : ''} only`;
  return text[0].toUpperCase() + text.slice(1);
}
