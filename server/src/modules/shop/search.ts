import type { Scene } from '@rf/shared';

export interface Variant { id: number; sku: string; barcode: string | null; name: string | null; options: string[]; price: number; free: Map<number, number> }
export interface Item { id: number; slug: string; title: string; story: string | null; categoryId: number; path: number[]; brand: string | null; options: { name: string; values: string[] }[]; trackStock: boolean; featured: boolean; modelFileId: number | null; publishedAt: Date | null; images: { fileId: number; alt: string | null; option: string | null }[]; variants: Variant[]; rating: { n: number; average: number } | null; returnableDays: number | null; unit: string }
export interface Category { id: number; parentId: number | null; name: string; slug: string; scene: Scene; intro: string | null; count: number }
export interface Query { q?: string; category?: number; brand?: string[]; options?: Record<string, string[]>; min?: number; max?: number; inStock?: boolean; storeId?: number; sort?: 'relevance' | 'new' | 'price' | '-price' | 'rating' }

export const plain = (t: string) => t.normalize('NFKD').replace(/(?<=\p{Script=Latin})\p{M}+/gu, '').normalize('NFC').toLowerCase();
export const words = (t: string) => plain(t).replace(/[’']/g, '').split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);
/** Plurals are folded, so "cushions" and "cushion" are the same word. */
const stem = (w: string) => (w.length > 4 && w.endsWith('ies') ? `${w.slice(0, -3)}y` : w.length > 4 && /(ch|sh|ss|x)es$/.test(w) ? w.slice(0, -2) : w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w);
/** Edit distance with swapped neighbours counted as one mistake. Stops as soon as the limit is passed. */
export function distance(a: string, b: string, limit: number): number {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  let before: number[] = [], prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i]; let best = i;
    for (let j = 1; j <= b.length; j++) {
      let v = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, before[j - 2] + 1);
      row.push(v); if (v < best) best = v;
    }
    if (best > limit) return limit + 1; before = prev; prev = row;
  }
  return prev[b.length];
}
const mistakes = (w: string) => (/\d/.test(w) || w.length < 4 ? 0 : w.length < 7 ? 1 : 2);

/** The published catalogue of one shop, held in memory so that search and filters answer at once. */
export class Catalogue {
  readonly bySlug = new Map<string, Item>(); readonly byId = new Map<number, Item>(); private readonly codes = new Map<string, Item>();
  private readonly vocabulary = new Map<string, Map<number, number>>();
  constructor(readonly items: Item[], readonly categories: Category[], readonly storeId: number) {
    const names = new Map(categories.map((c) => [c.id, c.name]));
    for (const i of items) {
      this.bySlug.set(i.slug, i); this.byId.set(i.id, i);
      const add = (t: string | null | undefined, weight: number) => { for (const w of words(t ?? '')) { const s = stem(w); let m = this.vocabulary.get(s); if (!m) this.vocabulary.set(s, (m = new Map())); if ((m.get(i.id) ?? 0) < weight) m.set(i.id, weight); } };
      add(i.title, 10); add(i.brand, 6); for (const c of i.path) add(names.get(c), 5); for (const o of i.options) for (const v of o.values) add(v, 4); add(i.story, 1);
      for (const v of i.variants) { this.codes.set(plain(v.sku), i); if (v.barcode) this.codes.set(plain(v.barcode), i); }
    }
  }
  free(i: Item, storeId = this.storeId): boolean { return !i.trackStock || i.variants.some((v) => (v.free.get(storeId) ?? 0) > 0); }
  low(i: Item) { return Math.min(...i.variants.map((v) => v.price)); }
  /** Scores by word: exact, then beginning, then a small spelling mistake. */
  private hits(word: string, prefix: boolean): Map<number, number> {
    const out = new Map<number, number>(), w = stem(word), limit = mistakes(w), give = (m: Map<number, number>, f: number) => { for (const [id, s] of m) if ((out.get(id) ?? 0) < s * f) out.set(id, s * f); };
    const exact = this.vocabulary.get(w); if (exact) give(exact, 1);
    for (const [v, m] of this.vocabulary) {
      if (v === w) continue;
      if ((prefix || w.length > 3) && v.startsWith(w)) give(m, 0.8); else if (w.length > 3 && v.length > w.length && v.includes(w)) give(m, 0.5);
    }
    // Spelling is only forgiven when the word as typed finds nothing.
    if (!out.size && limit) for (const [v, m] of this.vocabulary) { const d = distance(w, v, limit), begins = d > limit && prefix && v.length > w.length && distance(w, v.slice(0, w.length), 1) <= 1; if (d <= limit || begins) give(m, begins ? 0.4 : 0.45 / d); }
    return out;
  }
  /** `closest` means no product had every word, so these are the nearest. */
  search(q: string): { scores: Map<number, number>; closest: boolean } {
    const code = this.codes.get(plain(q.trim())); if (code) return { scores: new Map([[code.id, 100]]), closest: false };
    const list = words(q).slice(0, 8), per = list.map((w, n) => this.hits(w, n === list.length - 1)), all = new Map<number, number>(), some = new Map<number, number>();
    for (const m of per) for (const [id, s] of m) some.set(id, (some.get(id) ?? 0) + s);
    for (const [id, s] of some) if (per.every((m) => m.has(id))) all.set(id, s);
    return all.size ? { scores: all, closest: false } : { scores: some, closest: some.size > 0 };
  }
  private passes(i: Item, f: Query, skip?: string): boolean {
    if (f.category && skip !== 'category' && !i.path.includes(f.category)) return false;
    if (f.brand?.length && skip !== 'brand' && !f.brand.includes(i.brand ?? '')) return false;
    if (f.inStock && !this.free(i)) return false; if (f.storeId && i.trackStock && !this.free(i, f.storeId)) return false;
    const wanted = Object.entries(f.options ?? {}).filter(([n]) => skip !== `o:${n}`), index = wanted.map(([n]) => i.options.findIndex((o) => o.name === n)); if (index.includes(-1)) return false;
    // One variant must satisfy everything at once: a red one in size M, not a red L and a blue M.
    return i.variants.some((v) => (skip === 'price' || ((f.min === undefined || v.price >= f.min) && (f.max === undefined || v.price <= f.max))) && wanted.every(([, vals], k) => vals.includes(v.options[index[k]])) && (!f.inStock || !i.trackStock || (v.free.get(this.storeId) ?? 0) > 0) && (!f.storeId || !i.trackStock || (v.free.get(f.storeId) ?? 0) > 0));
  }
  find(f: Query) {
    const s = f.q?.trim() ? this.search(f.q) : null, pool = s ? this.items.filter((i) => s.scores.has(i.id)) : this.items, sort = f.sort ?? 'relevance';
    const rank = (i: Item) => (s ? s.scores.get(i.id)! : i.featured ? 1 : 0), price = (i: Item) => this.low(i), at = (i: Item) => i.publishedAt?.getTime() ?? 0;
    const items = pool.filter((i) => this.passes(i, f)).sort((a, b) => Number(this.free(b)) - Number(this.free(a)) || (sort === 'price' ? price(a) - price(b) : sort === '-price' ? price(b) - price(a) : sort === 'new' ? at(b) - at(a) : sort === 'rating' ? (b.rating?.average ?? 0) - (a.rating?.average ?? 0) || (b.rating?.n ?? 0) - (a.rating?.n ?? 0) : rank(b) - rank(a)) || at(b) - at(a) || b.id - a.id);
    const tally = (skip: string, of: (i: Item) => (string | number)[]) => { const m = new Map<string | number, number>(); for (const i of pool) if (this.passes(i, f, skip)) for (const v of new Set(of(i))) m.set(v, (m.get(v) ?? 0) + 1); return m; };
    const byCategory = tally('category', (i) => i.path), brands = tally('brand', (i) => (i.brand ? [i.brand] : [])), priced = pool.filter((i) => this.passes(i, f, 'price')).flatMap((i) => i.variants.map((v) => v.price));
    // A filter is offered when it can narrow the list, in the order the shop wrote its sizes and colours.
    const names = new Map<string, string[]>(); for (const i of pool) for (const o of i.options) { const l = names.get(o.name) ?? []; names.set(o.name, [...l, ...o.values.filter((v) => !l.includes(v))]); }
    const options = [...names].map(([name, values]) => { const m = tally(`o:${name}`, (i) => { const k = i.options.findIndex((o) => o.name === name); return k < 0 ? [] : i.variants.map((v) => v.options[k]).filter(Boolean); }); return { name, values: values.filter((v) => m.has(v)).map((v) => ({ value: v, n: m.get(v)! })) }; }).filter((o) => o.values.length > 1 || f.options?.[o.name]);
    return { items, closest: s?.closest ?? false, facets: { categories: this.categories.filter((c) => byCategory.has(c.id)).map((c) => ({ id: c.id, name: c.name, slug: c.slug, parentId: c.parentId, n: byCategory.get(c.id)! })), brands: [...brands].map(([value, n]) => ({ value, n })).sort((a, b) => String(a.value).localeCompare(String(b.value))), options, price: priced.length ? { min: Math.min(...priced), max: Math.max(...priced) } : null } };
  }
}
