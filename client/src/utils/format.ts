import { D, formatBikramSambat, formatCompact, formatMoney, type CurrencyFormat, type Num } from '@rf/shared';
export const money = (v: Num | null | undefined, c: CurrencyFormat) => formatMoney(v, c);
/** For headline figures, where minor units are noise. Small amounts keep them. */
export const moneyRound = (v: Num, c: CurrencyFormat) => (D(v).abs().gte(1000) ? formatMoney(D(v).toFixed(0), { ...c, decimals: 0 }) : formatMoney(v, c));
/** Whole numbers up to six figures, then a short form. */
export const moneyShort = (v: Num, c: CurrencyFormat) => (D(v).abs().gte(1e5) ? formatCompact(v, c) : moneyRound(v, c));
export const moneyAxis = (v: number, c: CurrencyFormat) => (v === 0 ? '0' : formatCompact(v, c).replace(/\.00(?=\D*$)|(\.\d)0(?=\D*$)/, '$1'));
export const count = (v: Num) => Number(v).toLocaleString('en', { maximumFractionDigits: 3 });
export const percent = (v: Num | null | undefined) => (v == null ? '–' : `${Number(v).toLocaleString('en', { maximumFractionDigits: 1 })}%`);
export const dayLabel = (iso: string, o: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short' }) => new Intl.DateTimeFormat('en-GB', { ...o, timeZone: 'UTC' }).format(new Date(`${iso.slice(0, 10)}T00:00:00Z`));
export const dateTime = (iso: string, timeZone?: string) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true, timeZone }).format(new Date(iso));
export const localDay = (iso: string, bikram: boolean) => (bikram ? formatBikramSambat(iso.slice(0, 10)) : null);
export function ago(iso: string) {
  const s = Math.round((Date.now() - Date.parse(iso)) / 1000), f = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
  return s < 60 ? 'just now' : s < 3600 ? f.format(-Math.floor(s / 60), 'minute') : s < 86400 ? f.format(-Math.floor(s / 3600), 'hour') : f.format(-Math.floor(s / 86400), 'day');
}
/** Today's date in a time zone, as YYYY-MM-DD. */
export const today = (timezone?: string, plusDays = 0) => new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(Date.now() + plusDays * 864e5);
