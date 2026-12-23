import NepaliDatePkg from 'nepali-date-converter';
import type { CountryPack } from './country';

// The package ships UMD + ESM builds; bundlers and Node expose the class differently.
const NepaliDate: typeof NepaliDatePkg = (NepaliDatePkg as any).default ?? NepaliDatePkg;

/** Calendar date (YYYY-MM-DD) of an instant in a store's time zone. This defines the business day. */
export function businessDate(at: Date, timeZone: string): string {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(at).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}
export const localHour = (at: Date, timeZone: string): number => Number(new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', hourCycle: 'h23' }).format(at));
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
export const daysBetween = (a: string, b: string): number => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);

const pad = (n: number) => String(n).padStart(2, '0');
export function toBikramSambat(date: string): { year: number; month: number; day: number } {
  const [y, m, d] = date.split('-').map(Number);
  const bs = new NepaliDate(new Date(y, m - 1, d)).getBS();
  return { year: bs.year, month: bs.month + 1, day: bs.date };
}
export function fromBikramSambat(year: number, month: number, day: number): string {
  const ad = new NepaliDate(year, month - 1, day).getAD();
  return `${ad.year}-${pad(ad.month + 1)}-${pad(ad.date)}`;
}
export const formatBikramSambat = (date: string): string => {
  const b = toBikramSambat(date);
  return `${b.year}-${pad(b.month)}-${pad(b.day)}`;
};

export interface FiscalYear { label: string; short: string; start: string; end: string }
/** Fiscal year containing `date`, honouring the country's calendar and start day. */
export function fiscalYearOf(date: string, cfg: CountryPack['fiscalYear']): FiscalYear {
  const cal = cfg.calendar === 'BIKRAM_SAMBAT' ? toBikramSambat(date) : (() => { const [year, month, day] = date.split('-').map(Number); return { year, month, day }; })();
  const started = cal.month > cfg.startMonth || (cal.month === cfg.startMonth && cal.day >= cfg.startDay);
  const y = started ? cal.year : cal.year - 1;
  const at = (yy: number) => (cfg.calendar === 'BIKRAM_SAMBAT' ? fromBikramSambat(yy, cfg.startMonth, cfg.startDay) : `${yy}-${pad(cfg.startMonth)}-${pad(cfg.startDay)}`);
  const calendarYear = cfg.startMonth === 1 && cfg.startDay === 1;
  return {
    label: calendarYear ? String(y) : `${y}/${pad((y + 1) % 100)}`,
    short: calendarYear ? pad(y % 100) : `${pad(y % 100)}${pad((y + 1) % 100)}`,
    start: at(y), end: addDays(at(y + 1), -1),
  };
}
export function formatDocumentNumber(format: string, v: { series: string; fy: string; seq: number }): string {
  return format.replace('{SERIES}', v.series).replace('{FY}', v.fy).replace(/\{SEQ(?::(\d+))?\}/, (_, n) => String(v.seq).padStart(Number(n ?? 1), '0'));
}
