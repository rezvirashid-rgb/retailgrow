import { useQueryClient } from '@tanstack/react-query';
import { FolderTree, Pencil, Plus } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { useSession } from '@/app/session';
import { DataTable } from '@/components/data-table';
import { Dialog, toast } from '@/components/overlay';
import { Button, Card, Empty, Form, IconButton, Input, PageHeader, Select, Status } from '@/components/ui';
import { api } from '@/services/api';
import { count } from '@/utils/format';
import { useBrands, useCategories, type Brand, type Category } from './Products';

type Edit = { kind: 'category'; row?: Category } | { kind: 'brand'; row?: Brand };
export function Organise() {
  const { can } = useSession(), cats = useCategories(), brands = useBrands(), write = can('catalog.write'), [edit, setEdit] = useState<Edit | null>(null), tree = [...cats.all].filter((c) => c.status !== 'ARCHIVED').sort((a, b) => cats.trail(a).localeCompare(cats.trail(b)));
  return <>
    <PageHeader title="Categories and brands">Categories can sit inside each other. A minimum margin set on one also covers everything inside it.</PageHeader>
    <div className="grid items-start gap-4 lg:grid-cols-5">
      <Card className="lg:col-span-3" title="Categories" flush actions={write && <Button size="sm" icon={Plus} onClick={() => setEdit({ kind: 'category' })}>Add category</Button>}><DataTable label="Categories" rows={cats.data && tree} rowKey={(c) => c.id} error={cats.error} onRetry={() => void cats.refetch()} empty={<Empty icon={FolderTree} title="No categories yet" />} columns={[
        { key: 'name', header: 'Category', cell: (c) => <Link to={`/products?categoryId=${c.id}`} className="font-semibold hover:underline" style={{ paddingLeft: `${(c.path.split('/').filter(Boolean).length - 1) * 1.25}rem` }}>{c.name}</Link> }, { key: 'margin', header: 'Minimum margin', align: 'right', cell: (c) => (c.minMarginPct ? `${Number(c.minMarginPct)}%` : <span className="text-faint">–</span>) }, { key: 'products', header: 'Products', align: 'right', cell: (c) => count(c.productCount) }, { key: 'status', header: 'Status', cell: (c) => <Status value={c.status} /> },
        ...(write ? [{ key: 'edit', header: <span className="sr-only">Edit</span>, align: 'right' as const, cell: (c: Category) => <IconButton size="sm" icon={Pencil} label={`Edit ${c.name}`} onClick={() => setEdit({ kind: 'category', row: c })} /> }] : [])]} /></Card>
      <Card className="lg:col-span-2" title="Brands" flush actions={write && <Button size="sm" icon={Plus} onClick={() => setEdit({ kind: 'brand' })}>Add brand</Button>}><DataTable label="Brands" rows={brands.data?.filter((b) => b.status !== 'ARCHIVED')} rowKey={(b) => b.id} error={brands.error} onRetry={() => void brands.refetch()} empty={<p className="py-10 text-center text-soft">No brands yet.</p>} columns={[{ key: 'name', header: 'Brand', cell: (b) => <Link to={`/products?brandId=${b.id}`} className="font-semibold hover:underline">{b.name}</Link> }, { key: 'products', header: 'Products', align: 'right', cell: (b) => count(b.productCount) }, ...(write ? [{ key: 'edit', header: <span className="sr-only">Edit</span>, align: 'right' as const, cell: (b: Brand) => <IconButton size="sm" icon={Pencil} label={`Edit ${b.name}`} onClick={() => setEdit({ kind: 'brand', row: b })} /> }] : [])]} /></Card>
    </div>
    {edit && <EditDialog edit={edit} onClose={() => setEdit(null)} />}</>;
}
function EditDialog({ edit: { kind, row }, onClose }: { edit: Edit; onClose: () => void }) {
  const client = useQueryClient(), cats = useCategories(), key = kind === 'category' ? 'categories' : 'brands', c = kind === 'category' ? (row as Category | undefined) : undefined;
  return <Dialog open size="sm" title={row ? `Edit ${row.name}` : kind === 'category' ? 'New category' : 'New brand'} onClose={onClose}><Form onSubmit={async (v) => {
    const body = { name: v.name, ...(kind === 'category' ? { parentId: Number(v.parentId) || null, minMarginPct: v.minMarginPct?.trim() || null } : {}), ...(row ? { status: v.status, rowVer: row.rowVer } : {}) };
    await (row ? api.patch(`/${key}/${row.id}`, body) : api.post(`/${key}`, body)); for (const k of [key, 'products']) void client.invalidateQueries({ queryKey: [k] }); toast('Saved'); onClose();
  }}>{(busy) => <><Input label="Name" name="name" autoFocus maxLength={100} defaultValue={row?.name} />
    {kind === 'category' && <><Select label="Inside" name="parentId" defaultValue={c?.parentId ?? ''}><option value="">Top level</option>{cats.options.filter(([id]) => !c || !cats.all.find((x) => String(x.id) === id)?.path.startsWith(c.path)).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select><Input label="Minimum margin (%)" name="minMarginPct" optional inputMode="decimal" hint="Prices and discounts below this need approval." defaultValue={c?.minMarginPct ? Number(c.minMarginPct) : ''} /></>}
    {row && <Select label="Status" name="status" defaultValue={row.status}><option value="ACTIVE">Active</option><option value="INACTIVE">Inactive</option><option value="ARCHIVED">Archived</option></Select>}<Button type="submit" variant="primary" busy={busy} className="w-full">Save</Button></>}</Form></Dialog>;
}
