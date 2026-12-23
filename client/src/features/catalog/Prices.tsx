import { D } from '@rf/shared';
import { useQueryClient } from '@tanstack/react-query';
import { Plus, Tags } from 'lucide-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { useSession } from '@/app/session';
import { ListPage } from '@/components/list-page';
import { Dialog, toast } from '@/components/overlay';
import { itemName, type Item } from '@/components/pickers';
import { Alert, Button, Empty, errorText, Form, Input, Picker, Select, Skeleton } from '@/components/ui';
import { api, ApiError } from '@/services/api';
import { cx } from '@/utils/cx';
import { count, dateTime, money } from '@/utils/format';
import { PriceHistory, usePriceLists, type PriceList } from './Product';
import { useCategories } from './Products';

/** Type new prices straight into the list. Nothing changes until they are saved, now or from a date. */
export function Prices() {
  const { can, store, currency } = useSession(), lists = usePriceLists(), cats = useCategories(), [params, setParams] = useSearchParams(), write = can('pricing.write'), [draft, setDraft] = useState<Record<number, { price: string; item: Item }>>({}), [saving, setSaving] = useState(false), [bulk, setBulk] = useState(false), [adding, setAdding] = useState(false), [history, setHistory] = useState<Item | null>(null);
  const active = lists.data?.filter((l) => l.status === 'ACTIVE') ?? [], list = active.find((l) => String(l.id) === params.get('list')) ?? active.find((l) => l.storeId === store?.id) ?? active.find((l) => l.isDefault && l.legalEntityId === store?.legalEntityId) ?? active[0], fmt = currency(list?.currencyCode ?? 'USD'), changed = Object.entries(draft).filter(([, d]) => d.price.trim() && Number(d.price) !== Number(d.item.price));
  if (!list) return <Skeleton className="h-96 rounded-xl" />;
  const taxed = list.countryCode && store?.country.pricesIncludeTax;
  return <>
    <ListPage<Item> key={list.id} title="Prices" path="/variants" byStore={false} fixed={{ priceListId: list.id }} search="Name, SKU or barcode" filters={[{ name: 'categoryId', label: 'Category', all: 'All categories', options: cats.options }]} note={taxed ? 'These prices include tax.' : undefined}
      actions={<>{write && <Button icon={Plus} onClick={() => setAdding(true)}>Store price list</Button>}<Picker label="Price list" value={list.id} onChange={(e) => { setDraft({}); setParams({ list: e.target.value }); }}>{active.map((l) => <option key={l.id} value={l.id}>{l.name} ({l.currencyCode})</option>)}</Picker></>}
      empty={<Empty icon={Tags} title="No items yet">Add products first, then set their prices here.</Empty>} columns={[
        { key: 'title', header: 'Item', sort: 'title', cell: (r) => <><span className="font-semibold">{itemName(r)}</span><span className="num block text-xs text-soft">{r.sku}</span></> }, { key: 'category', header: 'Category', sort: 'categoryName', cell: (r) => r.categoryName },
        ...(can('pricing.cost') ? [{ key: 'cost', header: 'Average cost', align: 'right' as const, cell: (r: Item) => (r.avgCost ? money(r.avgCost, fmt) : '–') }] : []),
        { key: 'price', header: 'Price now', align: 'right', sort: 'price', cell: (r) => <>{r.price ? money(r.price, fmt) : <span className="text-warn-text">No price</span>}{r.nextPrice && <span className="block text-xs text-soft">{money(r.nextPrice, fmt)} from {dateTime(r.nextFrom!)}</span>}</> },
        ...(write ? [{ key: 'new', header: `New price (${list.currencyCode})`, align: 'right' as const, cell: (r: Item) => <input aria-label={`New price of ${itemName(r)}`} inputMode="decimal" value={draft[r.id]?.price ?? ''} placeholder={r.price ? D(r.price).toFixed(fmt.decimals) : '0'} onChange={(e) => setDraft({ ...draft, [r.id]: { price: e.target.value, item: r } })} className={cx('field num ml-auto w-28 text-right', draft[r.id]?.price && 'border-brand')} /> }] : []),
        { key: 'more', header: <span className="sr-only">History</span>, align: 'right', cell: (r) => <Button size="sm" variant="quiet" onClick={() => setHistory(r)}>History</Button> }]}>
      {write && <div className="mt-4 flex flex-wrap justify-end gap-2"><Button onClick={() => setBulk(true)}>Change a whole category</Button></div>}</ListPage>
    {changed.length > 0 && <div className="sticky bottom-4 z-20 mx-auto mt-4 flex w-fit items-center gap-3 rounded-xl border border-line bg-raised py-2 pr-2 pl-4 shadow-pop"><span className="font-semibold">{count(changed.length)} {changed.length === 1 ? 'new price' : 'new prices'}</span><Button variant="quiet" onClick={() => setDraft({})}>Discard</Button><Button variant="primary" onClick={() => setSaving(true)}>Save prices</Button></div>}
    {saving && <SavePrices list={list} prices={changed.map(([id, d]) => ({ variantId: Number(id), price: d.price.trim() }))} onClose={() => setSaving(false)} onDone={() => { setSaving(false); setDraft({}); }} />}
    {bulk && <Bulk list={list} decimals={fmt.decimals} onClose={() => setBulk(false)} onDraft={(d) => { setDraft({ ...draft, ...d }); setBulk(false); }} />}
    {adding && <AddList onClose={() => setAdding(false)} />}{history && <PriceHistory id={history.id} name={itemName(history)} onClose={() => setHistory(null)} />}</>;
}
const local = (s: string) => (s ? new Date(s).toISOString() : null);
function SavePrices({ list, prices, onClose, onDone }: { list: PriceList; prices: { variantId: number; price: string }[]; onClose: () => void; onDone: () => void }) {
  const client = useQueryClient(), [from, setFrom] = useState(''), [to, setTo] = useState(''), [low, setLow] = useState<{ sku: string; title: string; marginPct: string; minMarginPct: string }[] | null>(null), [error, setError] = useState<string | null>(null), [busy, setBusy] = useState(false);
  async function save(allowLowMargin: boolean) {
    setBusy(true); setError(null);
    try { await api.post('/prices', { priceListId: list.id, prices, effectiveFrom: local(from), effectiveTo: local(to), allowLowMargin }); for (const k of ['variants', 'prices', 'products', 'pos-items']) void client.invalidateQueries({ queryKey: [k] }); toast(from ? 'Prices planned' : 'Prices changed'); onDone(); }
    catch (e) { if (e instanceof ApiError && e.code === 'LOW_MARGIN') setLow(e.details as typeof low); else setError(e instanceof ApiError && e.fields.length ? e.fields[0].message : errorText(e)); } finally { setBusy(false); }
  }
  return <Dialog open size="sm" title={`Save ${count(prices.length)} ${prices.length === 1 ? 'price' : 'prices'}`} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" busy={busy} onClick={() => void save(!!low)}>{low ? 'Save anyway' : 'Save prices'}</Button></>}>
    <div className="space-y-4"><p className="text-soft">In {list.name}. Leave the dates empty to change the prices now.</p><Input label="Start" type="datetime-local" optional value={from} onChange={(e) => setFrom(e.target.value)} /><Input label="End" type="datetime-local" optional hint="For a sale period. Afterwards the price before it applies again." value={to} onChange={(e) => setTo(e.target.value)} />
      {low && <Alert tone="warn" title="Below the minimum margin"><ul>{low.slice(0, 6).map((l) => <li key={l.sku}>{l.title}: {l.marginPct}% margin, minimum {Number(l.minMarginPct)}%</li>)}{low.length > 6 && <li>and {low.length - 6} more</li>}</ul></Alert>}{error && <Alert tone="bad">{error}</Alert>}</div></Dialog>;
}
function Bulk({ list, decimals, onClose, onDraft }: { list: PriceList; decimals: number; onClose: () => void; onDraft: (d: Record<number, { price: string; item: Item }>) => void }) {
  const cats = useCategories();
  return <Dialog open size="sm" title="Change a whole category" onClose={onClose}><Form onSubmit={async (v) => {
    const pct = Number(v.pct), step = Number(v.round) || 0; if (!v.pct.trim() || !Number.isFinite(pct) || pct <= -100) throw new Error('Enter a percentage, for example 5 or -10');
    const rows: Item[] = []; for (let page = 1; page <= 10; page++) { const r = await api.list<Item>('/variants', { priceListId: list.id, categoryId: v.categoryId, page, limit: 100 }); rows.push(...r.data); if (rows.length >= (r.meta?.total ?? 0)) break; }
    const out = rows.filter((r) => r.price).map((r) => { const n = D(r.price!).times(1 + pct / 100); return [r.id, { price: (step ? D(n.div(step).toDecimalPlaces(0)).times(step) : n).toFixed(decimals), item: r }] as const; }); if (!out.length) throw new Error('No item here has a price yet'); onDraft(Object.fromEntries(out));
  }}>{(busy) => <><Select label="Category" name="categoryId"><option value="">Every category</option>{cats.options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select><div className="grid grid-cols-2 gap-4"><Input label="Change (%)" name="pct" inputMode="decimal" placeholder="5 or -10" autoFocus /><Input label={`Round to (${list.currencyCode})`} name="round" inputMode="decimal" optional placeholder="10" /></div><p className="text-soft">You see the new prices in the list before saving. Up to 1,000 items at a time.</p><Button type="submit" variant="primary" busy={busy} className="w-full">Fill in new prices</Button></>}</Form></Dialog>;
}
function AddList({ onClose }: { onClose: () => void }) {
  const { me } = useSession(), client = useQueryClient(), lists = usePriceLists();
  return <Dialog open size="sm" title="New store price list" onClose={onClose}><Form onSubmit={async (v) => { await api.post('/price-lists', { name: v.name, storeId: Number(v.storeId) || undefined }); await client.invalidateQueries({ queryKey: ['price-lists'] }); toast('Price list added'); onClose(); }}>{(busy) => <><p className="text-soft">Prices in it replace the standard price in one store. Items without one keep the standard price.</p><Select label="Store" name="storeId"><option value="">Choose</option>{me.stores.filter((s) => !lists.data?.some((l) => l.storeId === s.id)).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select><Input label="Name" name="name" maxLength={100} placeholder="Airport store prices" /><Button type="submit" variant="primary" busy={busy} className="w-full">Add price list</Button></>}</Form></Dialog>;
}
