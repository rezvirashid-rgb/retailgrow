import type { Info, Stock } from './types';
export const money = (c: Info['currency'], n: number) => `${c.symbol}${c.symbol.length > 1 ? ' ' : ''}${n.toLocaleString(c.code === 'USD' ? 'en-US' : 'en-IN', { minimumFractionDigits: Number.isInteger(n) ? 0 : c.decimals, maximumFractionDigits: c.decimals })}`;
export const img = (url: string, w: number) => url.replace('{w}', String(w));
export const srcSet = (url: string) => [320, 640, 960].map((w) => `${img(url, w)} ${w}w`).join(', ');
export const day = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
export const stockText = (s: Stock) => (s.state === 'IN' ? 'In stock' : s.state === 'LOW' ? `Only ${s.left} left` : 'Out of stock');
export const countryName = (code: string) => ({ BD: 'Bangladesh', NP: 'Nepal', US: 'United States' })[code] ?? code;
/** Black or white, whichever reads better on the colour a business picked. */
export function on(hex: string) { const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.32 ? '#131e1f' : '#ffffff'; }
