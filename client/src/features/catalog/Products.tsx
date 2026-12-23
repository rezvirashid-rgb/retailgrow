import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Package, Plus, Upload } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { useSession } from '@/app/session';
import { ListPage } from '@/components/list-page';
import { ImportDialog } from '@/components/pickers';
import { Badge, Button, Empty, LinkButton, Select, Status } from '@/components/ui';
import { api } from '@/services/api';
import { count, money } from '@/utils/format';

export interface Category { id: number; parentId: number | null; name: string; path: string; minMarginPct: string | null; status: string; rowVer: string; productCount: number }
export interface Brand { id: number; name: string; status: string; rowVer: string; productCount: number }
export const useCategories = () => { const q = useQuery({ queryKey: ['categories'], queryFn: () => api.get<Category[]>('/categories'), staleTime: 60_000 }), all = q.data ?? [], name = new Map(all.map((c) => [c.id, c.name])), trail = (c: Category) => c.path.split('/').filter(Boolean).map((i) => name.get(Number(i)) ?? '').join(' / '); return { ...q, all, options: all.filter((c) => c.status === 'ACTIVE').map((c): [string, string] => [String(c.id), trail(c)]).sort((a, b) => a[1].localeCompare(b[1])), trail }; };
export const useBrands = () => useQuery({ queryKey: ['brands'], queryFn: () => api.get<Brand[]>('/brands'), staleTime: 60_000 });
export interface Entity { id: number; name: string; code: string; countryCode: string; currencyCode: string; countryName: string }
export const useEntities = () => useQuery({ queryKey: ['entities'], queryFn: () => api.get<Entity[]>('/legal-entities'), staleTime: 60_000 });
export const Thumb = ({ url, title, className = 'size-10' }: { url: string | null; title: string; className?: string }) => (url ? <img src={url} alt="" loading="lazy" className={`${className} shrink-0 rounded-lg object-cover`} /> : <span aria-hidden className={`${className} grid shrink-0 place-items-center rounded-lg bg-brand-soft text-xs font-bold text-brand-text`}>{title.split(' ').slice(0, 2).map((w) => w[0]).join('')}</span>);

interface Row { id: number; title: string; status: string; unit: string; trackStock: boolean; categoryName: string; brandName: string | null; variantCount: number; firstSku: string; onHand: string | null; available: string | null; minPrice: string | null; maxPrice: string | null; imageUrl: string | null }
export function ProductsList() {
  const { can, storeId, store: current } = useSession(), store = storeId ? current : null, cats = useCategories(), brands = useBrands(), client = useQueryClient(), [importing, setImporting] = useState(false), write = can('catalog.write');
  return <><ListPage<Row> title="Products" path="/products" search="Name, SKU or barcode" open={(r) => `/products/${r.id}`} csv={can('data.export')}
    note={store ? undefined : 'Choose one store at the top to see its prices and stock.'}
    actions={write && <><Button icon={Upload} onClick={() => setImporting(true)}>Import</Button><LinkButton to="/products/new" variant="primary" icon={Plus}>New product</LinkButton></>}
    filters={[{ name: 'categoryId', label: 'Category', all: 'All categories', options: cats.options }, ...(brands.data?.length ? [{ name: 'brandId', label: 'Brand', all: 'All brands', options: brands.data.map((b): [string, string] => [String(b.id), b.name]) }] : []), { name: 'status', label: 'Status', all: 'Active and draft', options: [['ACTIVE', 'Active'], ['DRAFT', 'Draft'], ['INACTIVE', 'Inactive'], ['ARCHIVED', 'Archived']] }]}
    empty={<Empty icon={Package} title="No products yet" action={write && <LinkButton to="/products/new" variant="primary">Add your first product</LinkButton>}>Add them one by one, or import a CSV file.</Empty>}
    columns={[
      { key: 'title', header: 'Product', sort: 'title', cell: (r) => <Link to={`/products/${r.id}`} className="flex items-center gap-3 hover:underline"><Thumb url={r.imageUrl} title={r.title} /><span><span className="font-semibold">{r.title}</span><span className="num block text-xs text-soft">{r.variantCount > 1 ? `${r.variantCount} variants` : r.firstSku}</span></span></Link> },
      { key: 'category', header: 'Category', sort: 'categoryName', cell: (r) => <>{r.categoryName}{r.brandName && <span className="block text-xs text-soft">{r.brandName}</span>}</> },
      { key: 'status', header: 'Status', sort: 'status', cell: (r) => <Status value={r.status} /> },
      { key: 'stock', header: store ? 'On hand' : 'On hand, all stores', align: 'right', sort: 'onHand', cell: (r) => (!r.trackStock ? <span className="text-faint">Not tracked</span> : Number(r.available) <= 0 ? <Badge tone="bad" dot>Out of stock</Badge> : <>{count(r.onHand ?? 0)} {r.unit}</>) },
      ...(store ? [{ key: 'price', header: 'Price', align: 'right' as const, sort: 'minPrice', cell: (r: Row) => (r.minPrice ? <span className="font-semibold">{money(r.minPrice, store.country.currency)}{Number(r.maxPrice) > Number(r.minPrice) && ` to ${money(r.maxPrice!, store.country.currency)}`}</span> : <Badge tone="warn" dot>No price</Badge>) }] : [])]} />
    {importing && <ProductImport onClose={() => setImporting(false)} onDone={() => { setImporting(false); for (const k of ['products', 'categories', 'brands']) void client.invalidateQueries({ queryKey: [k] }); }} />}</>;
}
function ProductImport({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const entities = useEntities(), [entity, setEntity] = useState(''), pick = entity || (entities.data?.length === 1 ? String(entities.data[0].id) : '');
  return <ImportDialog title="Import products" ready={!!pick} columns="title,category,brand,sku,barcode,option1,option2,unit,hsCode,taxCode,price" example="Linen Shirt,Apparel,,LS-S,,Small,,pcs,,,1450" onClose={onClose} onDone={onDone} describe={(r) => `${count(r.products)} products with ${count(r.variants)} variants`} send={(csv, dryRun) => api.post('/products/import', { csv, dryRun, legalEntityId: Number(pick) })}>
    <Select label="Prices are for" value={pick} onChange={(e) => setEntity(e.target.value)}><option value="">Choose a company</option>{entities.data?.map((e) => <option key={e.id} value={e.id}>{e.name} ({e.currencyCode})</option>)}</Select><p className="text-soft">Rows with the same title become variants of one product. New categories and brands are created for you.</p></ImportDialog>;
}
