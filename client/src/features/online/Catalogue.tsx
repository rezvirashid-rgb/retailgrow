import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowUp, Box, ImagePlus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { ListPage } from '@/components/list-page';
import { Dialog, toast } from '@/components/overlay';
import { Load } from '@/components/record';
import { Ask } from '@/components/pickers';
import { Badge, Button, errorText, Form, IconButton, Input, TextArea } from '@/components/ui';
import { api } from '@/services/api';
import { Check } from './api';

interface Row { id: number; title: string; categoryName: string; online: boolean; featured: boolean; hasModel: boolean; priced: boolean; noPriceIn: string | null; photo: string | null }
interface Media { fileId: number; url: string; alt: string | null; optionValue: string | null }
interface Detail { id: number; title: string; options: { name: string; values: string[] }[]; slug: string; online: boolean; featured: boolean; story: string | null; modelFileId: number | null; media: Media[]; mainPhoto: string | null }
const src = (url: string) => `/api/v1${url.replace(/\/\d+\.webp$/, '/160.webp')}`;

export function OnlineProducts() {
  const client = useQueryClient(), [open, setOpen] = useState<number | null>(null), [all, setAll] = useState<boolean | null>(null), done = () => client.invalidateQueries({ queryKey: ['online'] });
  const show = async (r: Row) => { try { await api.post('/online/products/publish', { productIds: [r.id], online: !r.online }); await done(); toast(r.online ? `${r.title} is hidden` : `${r.title} is online`); } catch (e) { toast(errorText(e), true); } };
  return <><ListPage<Row> title="Shown online" path="/online/products" byStore={false} search="Product or category" note="Choose what customers see, and give each piece its photos and words." onOpen={(r) => setOpen(r.id)}
    filters={[{ name: 'online', label: 'All products', options: [['yes', 'Online'], ['no', 'Hidden']] }]}
    actions={<><Button onClick={() => setAll(false)}>Hide all</Button><Button variant="primary" onClick={() => setAll(true)}>Show all online</Button></>}
    columns={[
      { key: 'title', header: 'Product', sort: 'title', cell: (r) => <span className="flex items-center gap-3">{r.photo ? <img src={src(r.photo)} alt="" className="size-10 rounded-md object-cover" /> : <span className="grid size-10 place-items-center rounded-md bg-sunken"><ImagePlus className="size-4 text-faint" aria-hidden /></span>}<button className="text-left font-semibold" onClick={() => setOpen(r.id)}>{r.title}</button></span> },
      { key: 'categoryName', header: 'Category', sort: 'categoryName', cell: (r) => r.categoryName },
      { key: 'has', header: 'Details', cell: (r) => <span className="flex flex-wrap gap-1.5">{!r.priced ? <Badge tone="bad">No price</Badge> : r.noPriceIn && <Badge tone="bad">No {r.noPriceIn} price</Badge>}{!r.photo && <Badge tone="warn">No photo</Badge>}{r.hasModel && <Badge tone="brand">3D</Badge>}{r.featured && <Badge tone="accent">Featured</Badge>}</span> },
      { key: 'online', header: 'Online', sort: 'online', align: 'right', cell: (r) => <Button size="sm" aria-pressed={r.online} variant={r.online ? 'primary' : 'secondary'} onClick={() => void show(r)}>{r.online ? 'Online' : 'Hidden'}</Button> },
    ]} />
    {open && <Edit id={open} onClose={() => setOpen(null)} onDone={() => { void done(); setOpen(null); }} />}
    {all !== null && <Ask title={all ? 'Show every product online' : 'Hide every product'} text={all ? 'All active products will be visible to customers.' : 'The online shop will be empty until you show products again.'} button={all ? 'Show all' : 'Hide all'} danger={!all} onClose={() => setAll(null)} onYes={async () => { await api.post('/online/products/publish', { all: true, online: all }); await done(); setAll(null); toast(all ? 'All products are online' : 'All products are hidden'); }} />}
  </>;
}
function Edit({ id, onClose, onDone }: { id: number; onClose: () => void; onDone: () => void }) {
  const q = useQuery({ queryKey: ['online', 'product', id], queryFn: () => api.get<Detail>(`/online/products/${id}`), gcTime: 0, staleTime: Infinity });
  return <Dialog open side size="lg" title={q.data?.title ?? 'Product'} onClose={onClose}><Load query={q}>{(p) => <Fields p={p} onDone={onDone} />}</Load></Dialog>;
}
function Fields({ p, onDone }: { p: Detail; onDone: () => void }) {
  const [media, set] = useState(p.media), [model, setModel] = useState(p.modelFileId), [online, setOnline] = useState(p.online), [featured, setFeatured] = useState(p.featured), [busy, setBusy] = useState(false);
  const colours = p.options.flatMap((o) => o.values);
  const send = async (file: File) => { const f = new FormData(); f.set('file', file); return api.post<{ id: number; url: string | null }>('/online/files', f); };
  const photos = async (files: FileList | null) => { setBusy(true); try { for (const file of files ?? []) { const r = await send(file), url = URL.createObjectURL(file); set((m) => [...m, { fileId: r.id, url, alt: null, optionValue: null }]); } } catch (e) { toast(errorText(e), true); } setBusy(false); };
  const threeD = async (file: File | undefined) => { if (!file) return; setBusy(true); try { setModel((await send(file)).id); toast('3D model uploaded. Save to keep it.'); } catch (e) { toast(errorText(e), true); } setBusy(false); };
  return <Form onSubmit={async (v) => { await api.patch(`/online/products/${p.id}`, { slug: v.slug, story: v.story || null, online, featured, modelFileId: model, media: media.map(({ fileId, alt, optionValue }) => ({ fileId, alt, optionValue })) }); toast('Saved'); onDone(); }}>{(saving) => <>
    <Check label="Show in the online shop" checked={online} onChange={(e) => setOnline(e.target.checked)} />
    <Check label="Feature on the front page" checked={featured} onChange={(e) => setFeatured(e.target.checked)} />
    <fieldset className="space-y-3"><legend className="font-semibold">Photos</legend>
      {media.length === 0 && <p className="text-xs text-faint">{p.mainPhoto ? 'The product’s main photo is shown until you add some here.' : 'No photos yet.'}</p>}
      {media.map((m, n) => <div key={`${m.fileId}-${n}`} className="flex flex-wrap items-center gap-3 rounded-lg border border-line p-2"><img src={m.url.startsWith('blob:') ? m.url : src(m.url)} alt="" className="size-16 rounded-md object-cover" />
        <Input className="min-w-40 flex-1" label="What the photo shows" optional value={m.alt ?? ''} maxLength={200} onChange={(e) => set(media.map((x, i) => (i === n ? { ...x, alt: e.target.value || null } : x)))} />
        {colours.length > 0 && <label className="text-xs font-semibold">For choice<select className="field mt-1" value={m.optionValue ?? ''} onChange={(e) => set(media.map((x, i) => (i === n ? { ...x, optionValue: e.target.value || null } : x)))}><option value="">All</option>{colours.map((c) => <option key={c}>{c}</option>)}</select></label>}
        <IconButton label={`Move photo ${n + 1} up`} icon={ArrowUp} disabled={n === 0} onClick={() => set(media.map((x, i) => (i === n - 1 ? media[n] : i === n ? media[n - 1] : x)))} /><IconButton label={`Remove photo ${n + 1}`} icon={Trash2} onClick={() => set(media.filter((_, i) => i !== n))} /></div>)}
      <label className="block text-sm font-semibold">Add photos<input type="file" accept="image/*" multiple disabled={busy} className="mt-1 block font-normal" onChange={(e) => { void photos(e.target.files); e.target.value = ''; }} /></label></fieldset>
    <TextArea label="About this piece" name="story" optional rows={5} maxLength={4000} defaultValue={p.story ?? ''} />
    <div><p className="mb-1.5 flex items-center gap-2 font-semibold"><Box className="size-4" aria-hidden />3D model{model && <Badge tone="good">Added</Badge>}</p><p className="mb-2 text-xs text-faint">Optional. One GLB file under 3 MB. Without it, customers see the photos.</p><div className="flex flex-wrap items-center gap-3"><input type="file" accept=".glb,model/gltf-binary" aria-label="Choose a 3D model" disabled={busy} onChange={(e) => void threeD(e.target.files?.[0])} />{model && <Button variant="quiet" onClick={() => setModel(null)}>Remove</Button>}</div></div>
    <Input label="Web address of this product" name="slug" required defaultValue={p.slug} maxLength={200} />
    <Button variant="primary" type="submit" busy={saving} disabled={busy}>Save</Button></>}</Form>;
}
