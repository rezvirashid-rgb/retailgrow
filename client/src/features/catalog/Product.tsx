import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { useSession } from '@/app/session';
import { DataTable } from '@/components/data-table';
import { Dialog, toast } from '@/components/overlay';
import { Ask, ImageField } from '@/components/pickers';
import { Back, Facts, Load } from '@/components/record';
import { Alert, Badge, Button, Card, errorText, IconButton, Input, LinkButton, PageHeader, Select, sentence, Status, TextArea } from '@/components/ui';
import { api, ApiError } from '@/services/api';
import { cx } from '@/utils/cx';
import { count, dateTime, money } from '@/utils/format';
import { useBrands, useCategories, useEntities, Thumb } from './Products';

interface Variant { id: number; sku: string; barcode: string | null; name: string | null; optionValues: string[]; status: string; price: string | null; onHand: string | null; available: string | null; avgCost?: string | null }
interface Product { id: number; title: string; description: string | null; categoryId: number; brandId: number | null; hsCode: string | null; unit: string; options: { name: string; values: string[] }[]; imageFileId: number | null; imageUrl: string | null; returnableDays: number | null; trackStock: boolean; status: string; rowVer: string; taxCodes: { countryCode: string; taxCode: string }[]; prices: { variantId: number; priceListId: number; listName: string; currencyCode: string; price: string; effectiveTo: string | null }[]; variants: Variant[] }
export interface PriceList { id: number; name: string; currencyCode: string; legalEntityId: number; entityName: string; countryCode: string; storeId: number | null; storeName: string | null; isDefault: boolean; status: string }
export const usePriceLists = () => useQuery({ queryKey: ['price-lists'], queryFn: () => api.get<PriceList[]>('/price-lists'), staleTime: 60_000 });

export function ProductDetail() {
  const { id } = useParams(), { storeId } = useSession(), q = useQuery({ queryKey: ['products', 'one', id, storeId], queryFn: () => api.get<Product>(`/products/${id}`) });
  return <><Back to="/products">Products</Back><Load query={q}>{(p) => <ProductView p={p} />}</Load></>;
}
function ProductView({ p }: { p: Product }) {
  const { can, currency } = useSession(), cats = useCategories(), brands = useBrands(), client = useQueryClient(), [archive, setArchive] = useState(false), [history, setHistory] = useState<Variant | null>(null), write = can('catalog.write'), lists = [...new Map(p.prices.map((x) => [x.priceListId, x])).values()], cat = cats.all.find((c) => c.id === p.categoryId), live = p.variants.filter((v) => v.status !== 'ARCHIVED');
  return <>
    <PageHeader title={<span className="flex flex-wrap items-center gap-3">{p.title}<Status value={p.status} /></span>} actions={<><LinkButton to={`/labels?items=${live.map((v) => v.id).join(',')}`}>Print labels</LinkButton>{write && p.status !== 'ARCHIVED' && <Button onClick={() => setArchive(true)}>Archive</Button>}{write && <LinkButton to={`/products/${p.id}/edit`} variant="primary">Edit</LinkButton>}</>}>{p.description}</PageHeader>
    <div className="grid items-start gap-4 lg:grid-cols-4">
      <div className="space-y-4 lg:col-span-3">
        <Card title="Variants, stock and prices" flush><DataTable label="Variants" rows={live} rowKey={(v) => v.id} columns={[
          { key: 'name', header: 'Variant', cell: (v) => <><span className="font-semibold">{v.name ?? p.title}</span><span className="num block text-xs text-soft">{[v.sku, v.barcode].filter(Boolean).join(', ')}</span></> },
          ...(live.some((v) => v.status !== 'ACTIVE') ? [{ key: 'status', header: 'Status', cell: (v: Variant) => <Status value={v.status} /> }] : []),
          { key: 'stock', header: 'On hand', align: 'right', cell: (v) => (p.trackStock ? count(v.onHand ?? 0) : '–') }, { key: 'free', header: 'Available', align: 'right', cell: (v) => (p.trackStock ? count(v.available ?? 0) : '–') },
          ...lists.map((l) => ({ key: `l${l.priceListId}`, header: `${l.currencyCode}${lists.filter((x) => x.currencyCode === l.currencyCode).length > 1 ? `, ${l.listName}` : ''}`, align: 'right' as const, cell: (v: Variant) => { const x = p.prices.find((y) => y.variantId === v.id && y.priceListId === l.priceListId); return x ? <span className="font-semibold">{money(x.price, currency(x.currencyCode))}</span> : <span className="text-faint">No price</span>; } })),
          { key: 'more', header: <span className="sr-only">History</span>, align: 'right', cell: (v) => <Button size="sm" variant="quiet" onClick={() => setHistory(v)}>Price history</Button> }]} /></Card>
        {!p.prices.length && <Alert tone="warn" title="This product has no price yet" action={can('pricing.write') && <LinkButton size="sm" to={`/prices?q=${encodeURIComponent(p.title)}`}>Set prices</LinkButton>}>It cannot be sold until it has one.</Alert>}
      </div>
      <div className="space-y-4"><Thumb url={p.imageUrl} title={p.title} className="aspect-square w-full text-3xl" /><Card title="Details"><Facts items={[['Category', cat ? cats.trail(cat) : null], ['Brand', brands.data?.find((b) => b.id === p.brandId)?.name], ['Unit', p.unit], p.hsCode && ['HS code', p.hsCode], ['Returns', p.returnableDays === null ? 'Store rule' : p.returnableDays ? `${p.returnableDays} days` : 'Not returnable'], ['Stock', p.trackStock ? 'Tracked' : 'Not tracked'], ...p.taxCodes.map((t): [string, string] => [`Tax in ${t.countryCode}`, sentence(t.taxCode)])]} /></Card>
        {can('pricing.write') && <LinkButton className="w-full" to={`/prices?q=${encodeURIComponent(p.title)}`}>Change prices</LinkButton>}{can('stock.read') && p.trackStock && <LinkButton className="w-full" to={`/stock?q=${encodeURIComponent(p.title)}`}>Stock by store</LinkButton>}</div>
    </div>
    {archive && <Ask title="Archive this product" text="It disappears from the till and from lists. Past sales keep it. It must have no stock left." button="Archive" danger onClose={() => setArchive(false)} onYes={async () => { await api.patch(`/products/${p.id}`, { status: 'ARCHIVED', rowVer: p.rowVer }); await client.invalidateQueries({ queryKey: ['products'] }); toast('Product archived'); }} />}
    {history && <PriceHistory id={history.id} name={history.name ?? p.title} onClose={() => setHistory(null)} />}
  </>;
}
interface Past { id: number; listName: string; currencyCode: string; price: string; effectiveFrom: string; effectiveTo: string | null; createdByName: string | null }
export function PriceHistory({ id, name, onClose }: { id: number; name: string; onClose: () => void }) {
  const { currency } = useSession(), q = useQuery({ queryKey: ['prices', 'history', id], queryFn: () => api.get<Past[]>(`/variants/${id}/prices`) });
  return <Dialog open size="lg" title={`Price history: ${name}`} onClose={onClose}><DataTable label="Price history" rows={q.data} rowKey={(r) => r.id} error={q.error} onRetry={() => void q.refetch()} empty={<p className="py-8 text-center text-soft">No prices yet.</p>} columns={[{ key: 'from', header: 'From', cell: (r) => <>{dateTime(r.effectiveFrom)}{new Date(r.effectiveFrom) > new Date() && <> <Badge tone="brand">Planned</Badge></>}</> }, { key: 'to', header: 'Until', cell: (r) => (r.effectiveTo ? dateTime(r.effectiveTo) : 'Next change') }, { key: 'list', header: 'Price list', cell: (r) => r.listName }, { key: 'by', header: 'Set by', cell: (r) => r.createdByName ?? '–' }, { key: 'price', header: 'Price', align: 'right', cell: (r) => <span className="font-semibold">{money(r.price, currency(r.currencyCode))}</span> }]} /></Dialog>;
}

export function ProductEdit() {
  const { id } = useParams(), q = useQuery({ queryKey: ['products', 'one', id, 'edit'], queryFn: () => api.get<Product>(`/products/${id}`), enabled: !!id, staleTime: Infinity, gcTime: 0 });
  if (!id) return <Editor />;
  return <Load query={q}>{(p) => <Editor p={p} />}</Load>;
}
interface VRow { id?: number; values: string[]; sku: string; barcode: string; price: string; status: string }
const combos = (options: { values: string[] }[]) => options.filter((o) => o.values.length).reduce<string[][]>((a, o) => a.flatMap((x) => o.values.map((v) => [...x, v])), [[]]);
/** Options such as size and colour build the list of variants; codes already typed stay with their variant. */
function Editor({ p }: { p?: Product }) {
  const { storeId, me } = useSession(), go = useNavigate(), client = useQueryClient(), cats = useCategories(), brands = useBrands(), entities = useEntities(), lists = usePriceLists(), home = me.stores.find((s) => s.id === storeId) ?? me.stores[0];
  const [f, setF] = useState({ title: p?.title ?? '', description: p?.description ?? '', categoryId: String(p?.categoryId ?? ''), brandId: String(p?.brandId ?? ''), hsCode: p?.hsCode ?? '', unit: p?.unit ?? 'pcs', returnableDays: p?.returnableDays?.toString() ?? '', status: p?.status === 'ARCHIVED' ? 'INACTIVE' : p?.status ?? 'ACTIVE' }), [track, setTrack] = useState(p?.trackStock ?? true), [image, setImage] = useState({ id: p?.imageFileId ?? null, url: p?.imageUrl ?? null });
  const [options, setOptions] = useState(p?.options.map((o) => ({ name: o.name, text: o.values.join(', ') })) ?? []), [rows, setRows] = useState<VRow[]>(p?.variants.filter((v) => v.status !== 'ARCHIVED').map((v) => ({ id: v.id, values: v.optionValues, sku: v.sku, barcode: v.barcode ?? '', price: '', status: v.status })) ?? [{ values: [], sku: '', barcode: '', price: '', status: 'ACTIVE' }]), [gone, setGone] = useState<number[]>([]);
  const [tax, setTax] = useState<Record<string, string>>(Object.fromEntries(p?.taxCodes.map((t) => [t.countryCode, t.taxCode]) ?? [])), [listId, setListId] = useState(''), [errors, setErrors] = useState<Record<string, string>>({}), [message, setMessage] = useState<{ text: string; low?: boolean } | null>(null), [busy, setBusy] = useState(false);
  const defaults = lists.data?.filter((l) => l.status === 'ACTIVE') ?? [], list = defaults.find((l) => String(l.id) === listId) ?? defaults.find((l) => l.isDefault && l.legalEntityId === home?.legalEntityId) ?? defaults[0], countries = [...new Set(entities.data?.map((e) => e.countryCode) ?? [])], put = (k: keyof typeof f) => ({ value: f[k], error: errors[k], onChange: (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value }) });
  const values = (o: { text: string }) => [...new Set(o.text.split(',').map((s) => s.trim()).filter(Boolean))];
  function shape(next: typeof options) {
    setOptions(next); const want = combos(next.map((o) => ({ values: values(o) }))), key = (v: string[]) => v.join('|').toLowerCase();
    setRows((old) => { const keep = want.map((v) => old.find((r) => key(r.values) === key(v)) ?? { values: v, sku: '', barcode: '', price: old[0]?.price ?? '', status: 'ACTIVE' }); if (want.length === 1 && old.length === 1) keep[0] = { ...old[0], values: want[0] }; setGone([...gone, ...old.filter((r) => r.id && !keep.some((k) => k.id === r.id)).map((r) => r.id!)].filter((g) => !keep.some((k) => k.id === g))); return keep; });
  }
  const row = (i: number, c: Partial<VRow>) => setRows(rows.map((r, n) => (n === i ? { ...r, ...c } : r)));
  async function save(allowLowMargin = false) {
    setBusy(true); setErrors({}); setMessage(null);
    const body = { title: f.title, description: f.description || null, categoryId: Number(f.categoryId) || undefined, brandId: Number(f.brandId) || null, hsCode: f.hsCode || null, unit: f.unit, returnableDays: f.returnableDays === '' ? null : f.returnableDays, status: f.status, trackStock: track, imageFileId: image.id, options: options.map((o) => ({ name: o.name.trim(), values: values(o) })).filter((o) => o.name && o.values.length), taxCodes: Object.entries(tax).filter(([, t]) => t).map(([countryCode, taxCode]) => ({ countryCode, taxCode })), priceListId: list?.id, allowLowMargin, rowVer: p?.rowVer,
      variants: [...rows.map((r) => ({ id: r.id, sku: r.sku.trim() || null, barcode: r.barcode.trim() || null, optionValues: r.values, name: r.values.length ? r.values.join(' / ') : null, price: r.price.trim() || null, status: r.status })), ...gone.map((id) => ({ id, status: 'ARCHIVED', ...(({ sku, barcode, optionValues, name }) => ({ sku, barcode, optionValues, name }))(p!.variants.find((v) => v.id === id)!) }))] };
    try { const r = p ? (await api.patch(`/products/${p.id}`, body), { id: p.id }) : await api.post<{ id: number }>('/products', body); for (const k of ['products', 'categories', 'brands', 'variants', 'pos-items']) await client.invalidateQueries({ queryKey: [k] }); toast(p ? 'Product saved' : 'Product added'); void go(`/products/${r.id}`); }
    catch (e) { const fields = e instanceof ApiError ? e.fields : []; setErrors(Object.fromEntries(fields.map((x) => [x.field, x.message]))); setMessage({ text: fields.length ? fields.filter((x) => !(x.field in f)).map((x) => x.message).join('. ') || 'Check the marked fields' : errorText(e), low: e instanceof ApiError && e.code === 'LOW_MARGIN' }); window.scrollTo({ top: 0, behavior: 'smooth' }); } finally { setBusy(false); }
  }
  return <>
    <Back to={p ? `/products/${p.id}` : '/products'}>{p ? p.title : 'Products'}</Back>
    <PageHeader title={p ? 'Edit product' : 'New product'} actions={<><LinkButton to={p ? `/products/${p.id}` : '/products'}>Cancel</LinkButton><Button variant="primary" busy={busy} onClick={() => void save()}>Save product</Button></>} />
    {message && <div className="mb-4"><Alert tone={message.low ? 'warn' : 'bad'} action={message.low && <Button size="sm" onClick={() => void save(true)}>Save anyway</Button>}>{message.text}</Alert></div>}
    <div className="grid items-start gap-4 lg:grid-cols-3">
      <div className="space-y-4 lg:col-span-2">
        <Card title="Product"><div className="space-y-4"><Input label="Name" {...put('title')} maxLength={200} autoFocus={!p} /><TextArea label="Description" optional {...put('description')} maxLength={2000} /></div></Card>
        <Card title="Options" note="Size, colour or anything else the customer chooses" actions={options.length < 3 && <Button size="sm" icon={Plus} onClick={() => setOptions([...options, { name: '', text: '' }])}>Add option</Button>}>
          {options.length ? <div className="space-y-3">{options.map((o, i) => <div key={i} className="flex items-end gap-3"><Input className="w-40" label="Option" placeholder="Size" value={o.name} onChange={(e) => setOptions(options.map((x, n) => (n === i ? { ...x, name: e.target.value } : x)))} /><Input className="flex-1" label="Values" placeholder="Small, Medium, Large" value={o.text} onChange={(e) => shape(options.map((x, n) => (n === i ? { ...x, text: e.target.value } : x)))} /><IconButton label={`Remove option ${o.name}`} icon={Trash2} onClick={() => shape(options.filter((_, n) => n !== i))} /></div>)}</div> : <p className="text-soft">This product comes in one version.</p>}</Card>
        <Card title={rows.length > 1 ? `${rows.length} variants` : 'Codes and price'} actions={!p && defaults.length > 1 && <Select className="w-60 [&>label]:sr-only" label="Price list" value={list?.id ?? ''} onChange={(e) => setListId(e.target.value)}>{defaults.map((l) => <option key={l.id} value={l.id}>{l.name} ({l.currencyCode})</option>)}</Select>}>
          <div className="overflow-x-auto"><table className="w-full"><thead><tr className="text-left text-xs text-soft">{rows.length > 1 && <th className="pb-2 font-semibold">Variant</th>}<th className="pr-3 pb-2 font-semibold">SKU</th><th className="pr-3 pb-2 font-semibold">Barcode</th>{!p && <th className="pb-2 font-semibold">Price ({list?.currencyCode})</th>}{p && <th className="pb-2 font-semibold">Status</th>}</tr></thead>
            <tbody>{rows.map((r, i) => { const n = r.values.join(' / ') || 'this product'; return <tr key={r.id ?? n}>{rows.length > 1 && <td className="py-1.5 pr-3 font-semibold whitespace-nowrap">{n}</td>}<td className="py-1.5 pr-3"><input aria-label={`SKU of ${n}`} placeholder="Made for you" className="field min-w-32" value={r.sku} onChange={(e) => row(i, { sku: e.target.value })} /></td><td className="py-1.5 pr-3"><input aria-label={`Barcode of ${n}`} className="field min-w-32" value={r.barcode} onChange={(e) => row(i, { barcode: e.target.value })} /></td>{!p && <td className="py-1.5"><input aria-label={`Price of ${n}`} inputMode="decimal" className="field num min-w-24" value={r.price} onChange={(e) => row(i, { price: e.target.value })} /></td>}{p && <td className="py-1.5"><select aria-label={`Status of ${n}`} className="field min-w-28" value={r.status} onChange={(e) => row(i, { status: e.target.value })}><option value="ACTIVE">Active</option><option value="INACTIVE">Inactive</option></select></td>}</tr>; })}</tbody></table></div>
          {gone.length > 0 && <p className="mt-3 text-warn-text">{count(gone.length)} {gone.length === 1 ? 'variant' : 'variants'} will be archived when you save.</p>}{p && <p className="mt-3 text-soft">Prices are changed on the Prices page, where each change is dated.</p>}</Card>
      </div>
      <div className="space-y-4">
        <ImageField url={image.url} onChange={(id, url) => setImage({ id, url })} />
        <Card title="Organise"><div className="space-y-4"><Select label="Category" {...put('categoryId')}><option value="">Choose</option>{cats.options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select><Select label="Brand" optional {...put('brandId')}><option value="">No brand</option>{brands.data?.filter((b) => b.status === 'ACTIVE').map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</Select><Select label="Status" {...put('status')}><option value="ACTIVE">Active, can be sold</option><option value="DRAFT">Draft, not at the till yet</option><option value="INACTIVE">Inactive</option></Select></div></Card>
        <Card title="Selling and tax"><div className="space-y-4"><div className="grid grid-cols-2 gap-4"><Input label="Unit" {...put('unit')} maxLength={20} /><Input label="HS code" optional {...put('hsCode')} maxLength={20} /></div><Input label="Return window (days)" hint="Empty uses the store rule. 0 means no returns." inputMode="numeric" {...put('returnableDays')} />{countries.map((c) => <TaxPick key={c} country={c} value={tax[c] ?? ''} onChange={(v) => setTax({ ...tax, [c]: v })} />)}<label className={cx('flex items-center gap-2.5 font-medium')}><input type="checkbox" className="size-4 accent-(--brand)" checked={track} onChange={(e) => setTrack(e.target.checked)} />Track stock for this product</label></div></Card>
      </div>
    </div></>;
}
const TaxPick = ({ country, value, onChange }: { country: string; value: string; onChange: (v: string) => void }) => { const q = useQuery({ queryKey: ['tax', 'codes', country], queryFn: () => api.get<{ code: string; name: string; isDefault: boolean }[]>('/tax/codes', { country }), staleTime: 60_000 }); if (q.data && q.data.length < 2) return null; return <Select label={`Tax in ${country}`} value={value} onChange={(e) => onChange(e.target.value)}><option value="">{q.data?.find((t) => t.isDefault)?.name ?? 'Standard'} (default)</option>{q.data?.filter((t) => !t.isDefault).map((t) => <option key={t.code} value={t.code}>{t.name}</option>)}</Select>; };
